"""Everything the website shows, kept in memory. The live server and the free
static website (GitHub Pages) both build their pages from this one place."""
from __future__ import annotations

import asyncio
import logging
import time

import joblib
import pandas as pd

from . import config, facts, flows, history, learn, model, rag
from .alerts import Alerts
from .features import panel
from .news import News
from .universe import BOARD, INDEX_OF, STOCKS, market_of
from .yahoo import SYMBOL, Yahoo

log = logging.getLogger("lekka.state")
PLACE = {s for s, *_ in BOARD}
FOLLOWED = PLACE | set(STOCKS)
DAY_ONLY = ("day_open", "day_high", "day_low", "volume")


def _day(q: dict) -> int:
    return int(q.get("time") or 0) // 86400  # Indian and American trading hours both stay inside one UTC day


class State:
    def __init__(self, yahoo: Yahoo | None = None, news: News | None = None):
        self.yahoo, self.news = yahoo or Yahoo(), news or News()
        self.prices: dict[str, pd.DataFrame] = history.saved_all()
        self.quotes: dict[str, dict] = {}
        self.changed: dict[str, int] = {}   # symbol -> number of its newest change
        self.count = 0
        self.last_price_at = 0.0
        self.alerts = Alerts()
        self.extra: dict[str, tuple[float, pd.DataFrame]] = {}  # searched companies outside our list
        self.library: tuple[tuple, rag.Library] | None = None
        self.asked: dict[str, float] = {}   # when we last asked for the price of a company outside our list
        self.days: dict[str, tuple[float, dict]] = {}
        self.reload()

    def reload(self):
        """Read the newest results of the daily learning."""
        self.predictions = learn.load_json("predictions.json", {"items": {}})
        self.report = learn.load_json("report.json", None)
        self.profits = learn.load_json("profits.json", {})
        self.quotes = {**learn.load_json("last_prices.json", {}), **self.quotes}
        self.ledger = learn.read_ledger()
        self.flows = flows.load()
        try:
            self.mind = joblib.load(config.CACHE / "brain.joblib")
        except Exception as e:  # missing, or made by another version: guesses for searched companies wait for the next learning
            log.info("no saved brain: %s", type(e).__name__)
            self.mind = None

    # ---- live prices -------------------------------------------------------
    def set_quote(self, s: str, q: dict) -> bool:
        old = self.quotes.get(s)
        if old and (q.get("time") or 0) < (old.get("time") or 0):
            if q.get("open") is False and old.get("open"):  # but "the market has closed" is always news
                self.quotes[s] = {**old, "open": False}
                self.count += 1
                self.changed[s] = self.count
            return False  # an older price must never replace a newer one
        if old and _day(q) != _day(old):  # a new trading day: yesterday's open, high, low and volume are over
            old = {k: v for k, v in old.items() if k not in DAY_ONLY}
        new = {**(old or {}), **{k: v for k, v in q.items() if v is not None}}
        if q.get("chg") is None:
            new["chg"] = new["price"] - new["price"] / (1 + (new.get("pct") or 0) / 100)
        for k, better in (("day_high", max), ("day_low", min)):
            if new.get(k):
                new[k] = better(new[k], new["price"])
        self.last_price_at = time.time()
        if old and old.get("price") == new["price"] and old.get("open") == new.get("open"):
            self.quotes[s] = new
            return False
        self.quotes[s] = new
        self.count += 1
        self.changed[s] = self.count
        self.alerts.price(s, new, self.predictions["items"].get(s))
        return True

    def news_since(self, n: int) -> tuple[int, list[dict]]:
        out = []
        for s, c in self.changed.items():
            if c > n:
                q = self.quotes[s]
                out.append(self.small(s, q))
        return self.count, out

    @staticmethod
    def small(s: str, q: dict) -> dict:
        """One price for the browser, with short names because it is sent every second."""
        out = {"s": s, "p": q["price"], "d": round(q.get("pct") or 0, 2), "t": q.get("time"), "o": bool(q.get("open")),
               "c": q.get("chg"), "op": q.get("day_open"), "h": q.get("day_high"), "l": q.get("day_low"), "v": q.get("volume")}
        return {k: round(v, 4) if isinstance(v, float) else v for k, v in out.items() if v is not None}

    async def live_quotes(self, symbols: list[str]) -> list[dict]:
        """Newest price of any company in the world. Asks Yahoo again only when ours is more than 5 seconds old."""
        now = time.time()
        old = [s for s in symbols if s not in FOLLOWED and now - self.asked.get(s, 0) > 5]
        if old:
            self.asked.update(dict.fromkeys(old, now))
            if len(self.asked) > 1000:
                self.asked = dict(list(self.asked.items())[-300:])
            for s, q in (await self.yahoo.quotes(old)).items():
                self.set_quote(s, q)
        return [{**self.small(s, self.quotes[s]), "cur": "" if s in PLACE else facts.currency_of(s, self.quotes[s])}
                for s in symbols if s in self.quotes]

    async def today(self, symbol: str) -> dict | None:
        """The line of the last trading day, one point every 5 minutes."""
        got = self.days.get(symbol)
        if got and time.time() - got[0] < 45:
            return got[1]
        d, m = await self.yahoo.chart(symbol, "1d", "5m")
        if d.empty:
            return None
        off, reg = m.get("gmtoffset") or 0, (m.get("currentTradingPeriod") or {}).get("regular") or {}
        t = [int(x.timestamp()) - off for x in d.index]
        start = reg.get("start") if reg.get("start", 0) <= t[0] < reg.get("end", 0) else t[0]
        end = reg.get("end") if start == reg.get("start") else t[-1]
        out = facts.nan_safe({"symbol": symbol, "times": t, "closes": [round(float(x), 4) for x in d.close], "zone": m.get("exchangeTimezoneName") or "UTC",
                              "start": start, "end": max(end, t[-1]), "prev": m.get("previousClose") or m.get("chartPreviousClose")})
        if len(self.days) > 100:
            self.days.pop(min(self.days, key=lambda k: self.days[k][0]))
        self.days[symbol] = (time.time(), out)
        return out

    # ---- pages -------------------------------------------------------------
    def mood(self, symbol: str) -> str | None:
        st = self.news.about(symbol, 10)
        if not st:
            return None
        s = sum(x["score"] for x in st)
        return "good" if s > 0.3 else "bad" if s < -0.3 else "neutral"

    def rows(self) -> list[dict]:
        out = []
        for s in STOCKS:
            d = self.prices.get(s)
            if d is not None and not d.empty:
                r = facts.stock_row(s, d, self.quotes.get(s), self.predictions["items"].get(s), self.profits.get(s), self.mood(s))
                if r:
                    out.append(r)
        return out

    def overview(self, live: bool) -> dict:
        rows = self.rows()
        return facts.nan_safe({
            "live": live, "made_at": int(time.time()), "price_at": int(self.last_price_at) or None,
            "headline": facts.headline(rows), "board": facts.board_rows(self.quotes), "stocks": rows,
            "learning": self.report is None, "score": None if not self.report else {
                "range": self.report["exam"]["range"]["right"], "lean": self.report["exam"]["lean"]["right"]}})

    def nifty(self) -> dict:
        """The Nifty 50 page part: the index, its companies, and big money (FII and DII)."""
        d, q = self.prices.get("^NSEI"), self.quotes.get("^NSEI")
        out = {"flows": self.flows[:30], "flows_say": flows.say(self.flows), "flows_from": flows.PAGE, "index": None}
        if d is not None and len(d) > 1:
            r = facts.stock_row("^NSEI", d, q, None, None)
            x = facts.stock_detail(r, d.close, None, None, [], [], None)
            keep = ("price", "date", "day", "week", "month", "year", "high", "low", "days", "closes", "chg", "day_open", "day_high", "day_low", "symbol")
            out["index"] = {"name": "Nifty 50", "currency": "", **{k: x[k] for k in keep}}
        return facts.nan_safe(out)

    async def refresh_flows(self, http) -> None:
        new = await flows.refresh(http, self.flows)
        if new and self.flows and new[0]["date"] > self.flows[0]["date"]:
            self.alerts.big_money(new[0])
        self.flows = new

    def news_page(self) -> dict:
        return {"made_at": int(time.time()), "stories": self.news.stories[:300], "feeds": list(self.news.health.values())}

    def saved_alerts(self) -> list[dict]:
        """The bell for a saved copy: what was important at the moment it was made."""
        a = Alerts(save=False)
        for r in self.rows():
            q = self.quotes.get(r["symbol"]) or {}
            when = q.get("time") if q.get("price") == r["price"] else pd.Timestamp(r["date"] + " 21:00", tz="UTC").timestamp()
            a.price(r["symbol"], {"price": r["price"], "pct": r["day"], "time": when, "currency": r["currency"]}, self.predictions["items"].get(r["symbol"]))
        for s, q in self.quotes.items():
            if s not in STOCKS:
                a.price(s, q)
        a.news(self.news.stories, max_age=3 * 86400)
        if self.predictions.get("made_at"):
            a.ready(self.predictions["made_at"], len(self.predictions["items"]))
        return a.newest()

    async def closes(self, symbol: str) -> pd.DataFrame:
        if symbol in STOCKS or symbol in INDEX_OF.values():
            d = self.prices.get(symbol)
            if d is None or d.empty:
                d = self.prices[symbol] = await history.load(self.yahoo, symbol)
            return d
        got = self.extra.get(symbol)
        if got and time.time() - got[0] < 3600:
            return got[1]
        d, _ = await self.yahoo.chart(symbol, "5y")
        if len(self.extra) > 200:
            self.extra.pop(min(self.extra, key=lambda k: self.extra[k][0]))
        self.extra[symbol] = (time.time(), d)
        return d

    async def stock(self, symbol: str) -> dict | None:
        if not SYMBOL.match(symbol):
            return None
        d = await self.closes(symbol)
        if d is None or len(d) < 2:
            return None
        ours = symbol in STOCKS
        if not ours and symbol not in self.quotes:
            for s, q in (await self.yahoo.quotes([symbol])).items():
                self.set_quote(s, q)
        if not ours and symbol not in self.profits:
            try:
                rows = await self.yahoo.profit(symbol)
            except ConnectionError:
                rows = []
            if rows:
                self.profits[symbol] = {"checked": time.strftime("%Y-%m-%d"), "years": rows}
        g = self.predictions["items"].get(symbol)
        if g is None:
            g = await asyncio.to_thread(self.guess_other, symbol, d)
        pr = self.profits.get(symbol)
        row = facts.stock_row(symbol, d, self.quotes.get(symbol), g, pr, self.mood(symbol))
        return facts.nan_safe(facts.stock_detail(row, d.close, g, pr, self.news.about(symbol),
                                                 facts.past_guesses(self.ledger, symbol), self.report))

    def guess_other(self, symbol: str, d: pd.DataFrame) -> dict | None:
        """A guess for any company in the world, compared with the companies we follow in the same market."""
        kind = (self.quotes.get(symbol) or {}).get("kind", "EQUITY")
        if self.mind is None or len(d) < 260 or kind not in ("EQUITY", "ETF"):
            return None
        mk = market_of(symbol)
        tail = self.mind["tail"]
        tail = tail[tail.market == mk]
        idx = self.prices.get(INDEX_OF[mk])
        mine = panel({symbol: d.iloc[-420:]}, None if idx is None else idx.iloc[-420:])
        if tail.empty or mine.empty:
            return None
        day = min(mine.date.max(), tail.date.max())
        mine, near = mine[mine.date == day], tail[tail.date == day]
        if mine.empty or near.empty:
            return None
        p = pd.concat([near, mine.assign(market=mk)], ignore_index=True)
        g = model.guess(self.mind["brain"], p)
        r = g[g.symbol == symbol].iloc[0]
        return {"date": str(r.date.date()), "price": round(r.close, 4), "low": round(r.low, 4), "high": round(r.high, 4),
                "lean": r.lean, "strength": round(float(r.strength), 4), "why": r.why}

    async def search(self, q: str) -> list[dict]:
        ql = q.strip().lower()
        ours = []
        for s, c in STOCKS.items():
            words = [c["name"].lower(), s.lower(), *c["aliases"]]
            if any(w.startswith(ql) or f" {ql}" in f" {w}" for w in words):
                ours.append({"symbol": s, "name": c["name"], "exchange": "India" if c["market"] == "IN" else "USA", "kind": "Company"})
        if len(ql) < 2:
            return ours[:8]
        try:
            world = await self.yahoo.search(q)
        except ConnectionError:
            world = []
        have = {o["symbol"] for o in ours}
        return (ours[:6] + [w for w in world if w["symbol"] not in have and SYMBOL.match(w["symbol"])])[:10]

    def cards(self) -> list[dict]:
        return rag.make_cards(self.rows(), self.news.stories, self.report, facts.say) + rag.market_cards(self.nifty())

    async def ask(self, q: str, http) -> dict:
        key = (len(self.news.items), self.predictions.get("made_at"), int(time.time() // 300))
        if self.library is None or self.library[0] != key:
            self.library = (key, await asyncio.to_thread(lambda: rag.Library(self.cards())))
        lib = self.library[1]
        cards = lib.search(q, boost=set(rag.find_companies(q)))
        rows = {r["symbol"]: r for r in self.rows()}
        plain = rag.write_answer(q, cards, rows, self.news.stories, self.report, facts.say, lib.cards)
        return await rag.ai_answer(q, cards, plain, http) or plain

    async def close(self):
        await self.yahoo.close()
        await self.news.close()
