"""Read prices, company search and yearly profit from Yahoo Finance's public endpoints."""
from __future__ import annotations

import asyncio
import datetime as dt
import logging
import re
import time

import httpx
import pandas as pd

log = logging.getLogger("lekka.yahoo")
HOSTS = ("https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com")
SYMBOL = re.compile(r"^[A-Za-z0-9^][A-Za-z0-9._\-=&^]{0,19}$")


class Yahoo:
    def __init__(self, client: httpx.AsyncClient | None = None, tries: int = 3):
        self.http = client or httpx.AsyncClient(
            timeout=20, follow_redirects=True,
            headers={"User-Agent": "Mozilla/5.0 (compatible; Lekka/1.0)", "Accept": "application/json"})
        self.tries = tries
        self.gate = asyncio.Semaphore(4)
        self.rest_until = 0.0  # when Yahoo says "too many requests" we stop asking for a while

    async def close(self):
        await self.http.aclose()

    async def get(self, path: str, **params) -> dict:
        if time.monotonic() < self.rest_until:
            raise ConnectionError("Yahoo asked us to slow down; waiting")
        last: Exception | None = None
        for n in range(self.tries):
            try:
                async with self.gate:
                    r = await self.http.get(HOSTS[n % 2] + path, params=params)
                if r.status_code == 404:
                    return {}
                if r.status_code == 429:
                    if n == self.tries - 1:
                        self.rest_until = time.monotonic() + 60
                    raise ConnectionError("Yahoo: too many requests")
                r.raise_for_status()
                return r.json()
            except (httpx.HTTPError, ConnectionError, ValueError) as e:
                last = e
                await asyncio.sleep(0.6 * 2 ** n)
        raise ConnectionError(f"Yahoo did not answer: {last}")

    async def quotes(self, symbols: list[str]) -> dict[str, dict]:
        """Newest price of many companies, 20 per request."""
        async def one(batch):
            j = await self.get("/v7/finance/spark", symbols=",".join(batch), range="1d", interval="1d")
            out = {}
            for row in (j.get("spark") or {}).get("result") or []:
                resp = row.get("response") or []
                q = read_meta(resp[0].get("meta") or {}) if resp else None
                if q:
                    out[row["symbol"]] = q
            return out
        batches = [symbols[i:i + 20] for i in range(0, len(symbols), 20)]
        got: dict[str, dict] = {}
        failed = 0
        for res in await asyncio.gather(*(one(b) for b in batches), return_exceptions=True):
            if isinstance(res, dict):
                got.update(res)
            else:
                failed += 1
                log.warning("quotes: %s", res)
        if batches and failed == len(batches):
            raise ConnectionError("No prices from Yahoo")
        return got

    async def chart(self, symbol: str, range_: str = "10y", interval: str = "1d") -> tuple[pd.DataFrame, dict]:
        j = await self.get(f"/v8/finance/chart/{symbol}", range=range_, interval=interval)
        res = (j.get("chart") or {}).get("result") or []
        if not res:
            return pd.DataFrame(), {}
        return read_chart(res[0], daily=interval == "1d"), res[0].get("meta") or {}

    async def search(self, text: str) -> list[dict]:
        j = await self.get("/v1/finance/search", q=text, quotesCount=8, newsCount=0)
        return [{"symbol": q["symbol"], "name": q.get("longname") or q.get("shortname") or q["symbol"],
                 "exchange": q.get("exchDisp") or q.get("exchange") or "", "kind": q.get("typeDisp") or ""}
                for q in j.get("quotes") or []
                if q.get("symbol") and q.get("quoteType") in ("EQUITY", "ETF", "INDEX", "CRYPTOCURRENCY")]

    async def profit(self, symbol: str) -> list[dict]:
        """Yearly profit (net income), oldest first."""
        now = int(time.time())
        j = await self.get(f"/ws/fundamentals-timeseries/v1/finance/timeseries/{symbol}",
                           symbol=symbol, type="annualNetIncome", period1=now - 6 * 31557600, period2=now)
        for res in (j.get("timeseries") or {}).get("result") or []:
            rows = [r for r in res.get("annualNetIncome") or [] if r]
            if rows:
                return [{"year": r["asOfDate"][:4], "profit": r["reportedValue"]["raw"],
                         "currency": r.get("currencyCode", "")} for r in rows]
        return []


def read_meta(m: dict) -> dict | None:
    price = m.get("regularMarketPrice")
    if not price:
        return None
    prev = m.get("chartPreviousClose") or m.get("previousClose")
    pct = m.get("regularMarketChangePercent")
    if pct is None and prev:
        pct = (price / prev - 1) * 100
    chg = m.get("fulldayChange") if m.get("fulldayPrice") == price else None
    now, reg = time.time(), (m.get("currentTradingPeriod") or {}).get("regular") or {}
    t = m.get("regularMarketTime") or 0
    # Open = inside trading hours AND a trade happened lately (this handles holidays too)
    is_open = bool(reg) and reg.get("start", 0) <= now <= reg.get("end", 0) and now - t < 3600
    return {"price": price, "pct": pct or 0.0, "time": t, "open": is_open, "chg": chg,
            "day_high": m.get("regularMarketDayHigh"), "day_low": m.get("regularMarketDayLow"), "volume": m.get("regularMarketVolume") or None,
            "currency": m.get("currency") or "", "name": m.get("longName") or m.get("shortName") or "",
            "high52": m.get("fiftyTwoWeekHigh"), "low52": m.get("fiftyTwoWeekLow"),
            "kind": m.get("instrumentType") or ""}


def read_chart(res: dict, daily: bool = True) -> pd.DataFrame:
    ts = res.get("timestamp") or []
    q = ((res.get("indicators") or {}).get("quote") or [{}])[0]
    if not ts or not q.get("close"):
        return pd.DataFrame()
    m = res.get("meta") or {}
    when = pd.to_datetime([t + (m.get("gmtoffset") or 0) for t in ts], unit="s")
    df = pd.DataFrame({k: q.get(k) for k in ("open", "high", "low", "close", "volume")}, index=when)
    if daily:
        df.index = df.index.normalize()
        # Today's bar is unfinished while the market is open. Do not learn from it.
        reg = (m.get("currentTradingPeriod") or {}).get("regular") or {}
        if reg and reg.get("start", 0) <= time.time() < reg.get("end", 0):
            today = pd.Timestamp(dt.datetime.fromtimestamp(reg["start"] + (m.get("gmtoffset") or 0), dt.UTC).date())
            df = df[df.index < today]
    df = df[df.close.notna()]
    return df[~df.index.duplicated(keep="last")]
