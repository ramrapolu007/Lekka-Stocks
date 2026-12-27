"""The live website.  Start it with:  uvicorn lekka.server:app"""
from __future__ import annotations

import asyncio
import contextlib
import datetime as dt
import json
import logging
import sys
import time
from collections import defaultdict, deque

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.datastructures import MutableHeaders

from . import config, history
from .state import State
from .universe import BOARD, STOCKS
from .yahoo import SYMBOL

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("yfinance").setLevel(logging.CRITICAL)  # it prints a page of text each time the network blinks
log = logging.getLogger("lekka")
FOLLOW = [s for s, *_ in BOARD] + list(STOCKS)


async def forever(name: str, job, seconds: float):
    """Run a job again and again. An error is written down and never stops the website."""
    while True:
        try:
            await job()
        except asyncio.CancelledError:
            raise
        except Exception as e:
            log.warning("%s: %s", name, e)
        await asyncio.sleep(seconds)


async def check_prices(st: State):
    for s, q in (await st.yahoo.quotes(FOLLOW)).items():
        st.set_quote(s, q)


async def check_news(st: State):
    await st.news.refresh()
    st.alerts.news(st.news.stories)


async def live_stream(st: State):
    """Yahoo's live stream sends a message each time a price changes."""
    import yfinance as yf

    def on(m: dict):
        s = m.get("id")
        if s in FOLLOW and m.get("price"):
            st.set_quote(s, {"price": round(float(m["price"]), 4), "pct": m.get("change_percent"),
                             "time": int(m.get("time") or time.time() * 1000) // 1000,
                             "chg": m.get("change"), "day_open": m.get("open_price") or None, "day_high": m.get("day_high") or None,
                             "day_low": m.get("day_low") or None, "volume": int(m.get("day_volume") or 0) or None,
                             # 1 = normal trading hours. Anything else: the full price check decides.
                             "open": True if m.get("market_hours") == 1 else None})
    ws = yf.AsyncWebSocket(verbose=False)
    try:
        await ws.subscribe(FOLLOW)
        await ws.listen(on)
    finally:
        await ws.close()


async def load_history(st: State):
    got = await history.load_all(st.yahoo, max_age=3 * 3600)
    st.prices.update(got)


async def learn_daily(st: State):
    """Learn once a day in a separate process, so the website stays fast."""
    made = st.predictions.get("made_at")
    age = 1e9 if not made else (dt.datetime.now(dt.UTC) - dt.datetime.fromisoformat(made)).total_seconds()
    if age < 20 * 3600 and st.mind is not None:
        return
    log.info("learning started")
    p = await asyncio.create_subprocess_exec(sys.executable, "-m", "lekka.learn", cwd=config.ROOT)
    try:
        code = await p.wait()
    except asyncio.CancelledError:
        p.terminate()
        raise
    if code:
        raise RuntimeError(f"learning stopped with code {code}")
    st.prices.update(await asyncio.to_thread(history.saved_all))
    st.reload()
    if st.predictions.get("made_at"):
        st.alerts.ready(st.predictions["made_at"], len(st.predictions["items"]))
    log.info("learning finished")


async def take_results(st: State, http: httpx.AsyncClient) -> bool:
    """Copy the results of GitHub's daily learning, if they are newer than ours."""
    async def get(name):
        r = await http.get(config.RESULTS + name, timeout=30, follow_redirects=True)
        r.raise_for_status()
        return r
    fresh = await get("predictions.json")
    made = dt.datetime.fromisoformat(fresh.json()["made_at"])
    ours = st.predictions.get("made_at")
    if ours and made <= dt.datetime.fromisoformat(ours):
        return False
    files = {n: (await get(n)) for n in ("report.json", "profits.json", "ledger.csv")}
    for n in ("report.json", "profits.json"):
        files[n].json()  # a broken download stops here, before any file is changed
    for n, r in {**files, "predictions.json": fresh}.items():
        tmp = config.DATA / (n + ".tmp")
        tmp.write_bytes(r.content)
        tmp.replace(config.DATA / n)
    st.reload()
    st.alerts.ready(st.predictions["made_at"], len(st.predictions["items"]))
    log.info("new results taken from GitHub")
    return True


@contextlib.asynccontextmanager
async def life(app: FastAPI):
    st = app.state.st = getattr(app.state, "st", None) or State()
    app.state.http = httpx.AsyncClient()
    jobs = []
    if not getattr(app.state, "quiet", False):
        jobs = [forever("prices", lambda: check_prices(st), config.QUOTE_SECONDS),
                forever("stream", lambda: live_stream(st), 5),
                forever("news", lambda: check_news(st), config.NEWS_SECONDS),
                forever("big money", lambda: st.refresh_flows(app.state.http), 3600),
                forever("history", lambda: load_history(st), 3600)]
        if config.LEARN:
            jobs.append(forever("learning", lambda: learn_daily(st), 1800))
        elif config.RESULTS:
            jobs.append(forever("results", lambda: take_results(st, app.state.http), 1800))
    tasks = [asyncio.create_task(j) for j in jobs]
    yield
    for t in tasks:
        t.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
    await app.state.http.aclose()
    await st.close()


app = FastAPI(title="Lekka", lifespan=life, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(GZipMiddleware, minimum_size=1000)
visits: dict[str, deque] = defaultdict(deque)


def slow_down(request: Request, per_minute: int):
    """A simple limit so one visitor cannot overload the site."""
    if len(visits) > 5000:
        visits.clear()
    # behind Render every visitor has the address of Render's proxy; this header has the real one
    who = request.headers.get("cf-connecting-ip") or (request.client.host if request.client else "?")
    q, now = visits[f"{who}:{per_minute}"], time.time()
    while q and q[0] < now - 60:
        q.popleft()
    if len(q) >= per_minute:
        raise HTTPException(429, "Too many requests. Please wait one minute.")
    q.append(now)


class SafeHeaders:
    """Adds safety headers. Written without BaseHTTPMiddleware, which logs an error each time a visitor closes the live stream."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        async def with_headers(message):
            if message["type"] == "http.response.start":
                h = MutableHeaders(scope=message)
                h["X-Content-Type-Options"] = "nosniff"
                h["Referrer-Policy"] = "strict-origin-when-cross-origin"
                h["Content-Security-Policy"] = (
                    "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                    "font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'")
                h["Cache-Control"] = "no-store" if scope["path"].startswith("/api/") else "no-cache"  # no-cache: ask first, so a new design shows at once
            await send(message)
        await self.app(scope, receive, with_headers if scope["type"] == "http" else send)


app.add_middleware(SafeHeaders)


@app.get("/api/overview.json")
def overview(request: Request):
    return JSONResponse(request.app.state.st.overview(live=True))


@app.get("/api/news.json")
def news(request: Request):
    return request.app.state.st.news_page()


@app.get("/api/nifty.json")
def nifty(request: Request):
    return JSONResponse(request.app.state.st.nifty())


@app.get("/api/alerts.json")
def alerts(request: Request):
    return request.app.state.st.alerts.newest()


@app.get("/api/report.json")
def report(request: Request):
    r = request.app.state.st.report
    if r is None:
        raise HTTPException(503, "Lekka is still learning. This takes a few minutes the first time.")
    return r


@app.get("/api/stock/{symbol}.json")
async def stock(symbol: str, request: Request):
    if not SYMBOL.match(symbol):
        raise HTTPException(400, "This is not a company code.")
    if symbol not in STOCKS:
        slow_down(request, 20)
    try:
        d = await request.app.state.st.stock(symbol)
    except ConnectionError:
        raise HTTPException(503, "The price website did not answer. Try again in one minute.") from None
    if d is None:
        raise HTTPException(404, "No prices found for this company.")
    return JSONResponse(d)


@app.get("/api/today/{symbol}.json")
async def today(symbol: str, request: Request):
    if not SYMBOL.match(symbol):
        raise HTTPException(400, "This is not a company code.")
    slow_down(request, 60)
    try:
        d = await request.app.state.st.today(symbol)
    except ConnectionError:
        raise HTTPException(503, "The price website did not answer. Try again in one minute.") from None
    if d is None:
        raise HTTPException(404, "No prices for the last trading day.")
    return JSONResponse(d)


@app.get("/api/quotes")
async def quotes(s: str, request: Request):
    """Live prices for companies outside our list, for example in the search box."""
    slow_down(request, 61)
    want = [x for x in s.split(",")[:12] if SYMBOL.match(x)]
    try:
        return JSONResponse(await request.app.state.st.live_quotes(want))
    except ConnectionError:
        raise HTTPException(503, "The price website did not answer. Try again in one minute.") from None


@app.get("/api/search")
async def search(q: str, request: Request):
    slow_down(request, 90)
    return await request.app.state.st.search(q[:60]) if q.strip() else []


class Question(BaseModel):
    q: str = Field(min_length=2, max_length=300)


@app.post("/api/ask")
async def ask(body: Question, request: Request):
    slow_down(request, 15)
    return await request.app.state.st.ask(body.q, request.app.state.http)


@app.get("/api/health")
def health(request: Request):
    st = request.app.state.st
    return {"ok": True, "price_age_seconds": round(time.time() - st.last_price_at) if st.last_price_at else None,
            "companies": len(st.prices), "news": len(st.news.items), "learned": st.predictions.get("made_at"),
            "feeds_working": sum(bool(h["ok"]) for h in st.news.health.values())}


@app.get("/api/stream")
async def stream(request: Request):
    """Every second: send the prices that changed. The browser needs no reload."""
    st = request.app.state.st

    async def send():
        seen, rang, beat, top = st.count, st.alerts.count, 0, st.news.stories[0]["id"] if st.news.stories else ""
        yield "retry: 3000\n\n"
        while not await request.is_disconnected():
            seen, rows = st.news_since(seen)
            first = st.news.stories[0]["id"] if st.news.stories else ""
            if rows:
                yield f"event: prices\ndata: {json.dumps(rows)}\n\n"
            if st.alerts.count != rang:
                rang = st.alerts.count
                yield "event: alert\ndata: {}\n\n"
            if first != top:
                top = first
                yield "event: news\ndata: {}\n\n"
            beat += 1
            if beat % 5 == 0:
                yield f"event: beat\ndata: {json.dumps({'price_at': int(st.last_price_at) or None})}\n\n"
            await asyncio.sleep(1)
    return StreamingResponse(send(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})


app.mount("/", StaticFiles(directory=config.WEB, html=True), name="web")
