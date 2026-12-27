"""Many years of daily prices, saved on disk so we only download what is new."""
from __future__ import annotations

import asyncio
import io
import logging
import time
from urllib.parse import quote

import pandas as pd

from . import config
from .features import clean_prices
from .universe import INDEX_OF, STOCKS, market_of
from .yahoo import Yahoo

log = logging.getLogger("lekka.history")
FOLDER = config.CACHE / "prices"
START = "2015-01-01"
# Free public price files, used when Yahoo is not reachable
NSE_FILES = "https://raw.githubusercontent.com/BennyThadikaran/eod2_data/main/daily/{}.csv"
US_FILES = "https://media.githubusercontent.com/media/Pubmarks/datasets/main/data/stocks/{}/ohlcv.csv"


def _file(symbol: str):
    return FOLDER / (quote(symbol, safe="") + ".csv")


def saved(symbol: str) -> pd.DataFrame:
    f = _file(symbol)
    if not f.exists():
        return pd.DataFrame()
    return pd.read_csv(f, index_col=0, parse_dates=True)


def merge(old: pd.DataFrame, new: pd.DataFrame) -> pd.DataFrame | None:
    """Join new days to old days. Returns None if the old prices no longer match
    (this happens after a stock split), which means: download everything again."""
    if old.empty or new.empty:
        return new if old.empty else old
    both = old.index.intersection(new.index)
    if len(both) == 0:
        return None
    if ((old.close[both] / new.close[both] - 1).abs() > 0.02).any():
        return None
    return pd.concat([old[old.index < new.index[0]], new])


async def from_github(yahoo: Yahoo, symbol: str) -> pd.DataFrame:
    if symbol == "^NSEI":
        url = NSE_FILES.format("nifty%2050")
    elif symbol.endswith(".NS"):
        url = NSE_FILES.format(quote(symbol[:-3].lower()))
    elif symbol.isalpha():
        url = US_FILES.format(symbol)
    else:
        return pd.DataFrame()
    r = await yahoo.http.get(url)
    if r.status_code != 200:
        return pd.DataFrame()
    df = pd.read_csv(io.StringIO(r.text), index_col=0)
    # "2026-12-24" and "2026-12-24 00:00:00-05:00" both become plain 2026-12-24
    df.index = pd.to_datetime(df.index.astype(str).str[:10], format="%Y-%m-%d")
    df.columns = [c.lower() for c in df.columns]
    return df


async def load(yahoo: Yahoo, symbol: str, max_age: float = 3600) -> pd.DataFrame:
    """Daily prices of one company, newest last. Empty if nobody has them."""
    f, old = _file(symbol), saved(symbol)
    if not old.empty and time.time() - f.stat().st_mtime < max_age:
        return old
    df = pd.DataFrame()
    if config.PRICE_SOURCE != "github":
        try:
            if not old.empty:
                fresh, _ = await yahoo.chart(symbol, "3mo")
                df = merge(old, clean_prices(fresh)) if not fresh.empty else old
            if df is None or df.empty:
                df, _ = await yahoo.chart(symbol, "10y")
        except ConnectionError as e:
            log.warning("%s: %s", symbol, e)
            df = pd.DataFrame()
    if df.empty:
        try:
            df = await from_github(yahoo, symbol)
        except Exception as e:  # network trouble must never stop the website
            log.warning("%s: GitHub price file failed: %s", symbol, e)
    if df.empty:
        return old
    df = clean_prices(df)
    df = df[df.index >= START]
    FOLDER.mkdir(parents=True, exist_ok=True)
    df.round(4).to_csv(f, index_label="date")
    return df


async def load_all(yahoo: Yahoo, max_age: float = 3600) -> dict[str, pd.DataFrame]:
    names = [*STOCKS, *INDEX_OF.values()]
    gate = asyncio.Semaphore(6)

    async def one(s):
        async with gate:
            return s, await load(yahoo, s, max_age)
    out = {}
    for res in await asyncio.gather(*(one(s) for s in names), return_exceptions=True):
        if isinstance(res, tuple) and not res[1].empty:
            out[res[0]] = res[1]
        elif isinstance(res, Exception):
            log.warning("history: %s", res)
    return out


def saved_all() -> dict[str, pd.DataFrame]:
    return {s: d for s in [*STOCKS, *INDEX_OF.values()] if not (d := saved(s)).empty}


def by_market(prices: dict[str, pd.DataFrame]) -> dict[str, dict[str, pd.DataFrame]]:
    out: dict[str, dict] = {}
    for s, d in prices.items():
        if s in STOCKS:
            out.setdefault(market_of(s), {})[s] = d
    return out
