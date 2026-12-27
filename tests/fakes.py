"""A pretend Yahoo. The shapes are copied from real Yahoo answers (27 Dec 2026)."""
import time

import httpx
import numpy as np
import pandas as pd


def series(seed: int, n: int = 700, end: str = "2026-12-24") -> pd.DataFrame:
    r = np.random.default_rng(seed)
    days = pd.bdate_range(end=end, periods=n)
    c = 100 * np.exp(np.cumsum(r.normal(0.0003, 0.015, n)))
    o = c * (1 + r.normal(0, 0.004, n))
    return pd.DataFrame({"open": o, "high": np.maximum(o, c) * 1.006, "low": np.minimum(o, c) * 0.994, "close": c,
                         "volume": r.integers(1e5, 1e6, n).astype(float)}, index=days)


def meta(symbol, price=1228.8, pct=-0.502, start=None, end=None, t=1798106887):
    return {"currency": "INR", "symbol": symbol, "instrumentType": "EQUITY", "regularMarketTime": t, "gmtoffset": 19800,
            "regularMarketPrice": price, "regularMarketChangePercent": pct, "longName": f"{symbol} Limited",
            "chartPreviousClose": 1235.0, "currentTradingPeriod": {"regular": {"start": start or 1798083900, "end": end or 1798106400}}}


class FakeYahoo:
    def __init__(self):
        self.price, self.fail, self.calls = 1228.8, False, 0

    def __call__(self, req: httpx.Request) -> httpx.Response:
        self.calls += 1
        if self.fail:
            return httpx.Response(429)
        p, q = req.url.path, req.url.params
        if "/finance/spark" in p:
            return httpx.Response(200, json={"spark": {"result": [
                {"symbol": s, "response": [{"meta": meta(s, self.price, t=int(time.time()))}]} for s in q["symbols"].split(",")], "error": None}})
        if "/finance/chart/" in p:
            sym = p.rsplit("/", 1)[1]
            if sym == "NOPE":
                return httpx.Response(404, json={"chart": {"result": None}})
            d = series(sum(map(ord, sym)))
            ts = [int(x.timestamp()) + 13500 for x in d.index]
            return httpx.Response(200, json={"chart": {"result": [{"meta": meta(sym), "timestamp": ts, "indicators": {
                "quote": [{k: d[k].tolist() for k in d}]}}], "error": None}})
        if "/finance/search" in p:
            return httpx.Response(200, json={"quotes": [{"symbol": "ZOHO.NS", "longname": "Zoho Limited", "exchDisp": "NSE", "quoteType": "EQUITY", "typeDisp": "Equity"}]})
        if "timeseries" in p:
            return httpx.Response(200, json={"timeseries": {"result": [{"annualNetIncome": [
                {"asOfDate": "2025-03-31", "currencyCode": "INR", "reportedValue": {"raw": 6.9648e11}},
                {"asOfDate": "2026-03-31", "currencyCode": "INR", "reportedValue": {"raw": 8.0775e11}}]}], "error": None}})
        return httpx.Response(404)
