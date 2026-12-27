"""Turn raw daily prices into clues ("features") the model can learn from.

Golden rule: a clue for day T may only use prices up to the close of day T.
tests/test_features.py proves this by changing the future and checking that
no clue in the past moves.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

HORIZON = 5  # we guess the price 5 trading days ahead (about one week)

CLUES = [
    "r1", "r2", "r5", "r10", "r21", "r63", "r126", "mom12",
    "vol5", "vol21", "vol63", "volshift", "rsi", "ma10", "ma20", "ma50", "ma200",
    "high52", "low52", "volume", "range", "closepos", "gap",
    "m_r1", "m_r5", "m_r21", "m_vol", "m_ma50", "m_ma200", "breadth",
    "rel5", "rel21", "rel63", "rank5", "rank21", "rank63", "rankvol",
]

# What each clue means in simple words: (text if the clue is high, text if low)
PLAIN = {
    "short": ("The price jumped in the last few days", "The price dropped in the last few days"),
    "month": ("The price has been going up for about a month", "The price has been going down for about a month"),
    "long": ("The price has been strong over many months", "The price has been weak over many months"),
    "swing": ("The price is jumping around more than usual", "The price is calmer than usual"),
    "place": ("The price is close to its highest point of the year", "The price is far below its highest point of the year"),
    "volume": ("More people than usual are trading it", "Fewer people than usual are trading it"),
    "day": ("It finished near the top of its price range that day", "It finished near the bottom of its price range that day"),
    "market": ("The whole market has been going up", "The whole market has been going down"),
    "rival": ("It is doing better than other companies", "It is doing worse than other companies"),
}
FAMILY = {
    "r1": "short", "r2": "short", "r5": "short", "r10": "short", "rsi": "short", "ma10": "short", "gap": "short",
    "r21": "month", "ma20": "month", "ma50": "month",
    "r63": "long", "r126": "long", "mom12": "long", "ma200": "long",
    "vol5": "swing", "vol21": "swing", "vol63": "swing", "volshift": "swing", "rankvol": "swing", "range": "swing",
    "high52": "place", "low52": "place", "volume": "volume", "closepos": "day",
    "m_r1": "market", "m_r5": "market", "m_r21": "market", "m_vol": "swing", "m_ma50": "market",
    "m_ma200": "market", "breadth": "market",
    "rel5": "rival", "rel21": "rival", "rel63": "rival", "rank5": "rival", "rank21": "rival", "rank63": "rival",
}


def clean_prices(df: pd.DataFrame) -> pd.DataFrame:
    """Sort, remove duplicate days and broken rows."""
    df = df[["open", "high", "low", "close", "volume"]].astype(float)
    df = df[~df.index.duplicated(keep="last")].sort_index()
    df = df[(df.close > 0) & df.close.notna()]
    for c in ("open", "high", "low"):
        df[c] = df[c].where(df[c] > 0).fillna(df.close)
    df["high"] = df[["open", "high", "low", "close"]].max(axis=1)
    df["low"] = df[["open", "high", "low", "close"]].min(axis=1)
    df["volume"] = df.volume.fillna(0).clip(lower=0)
    return df


def rsi(close: pd.Series, n: int = 14) -> pd.Series:
    d = close.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, min_periods=n).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, min_periods=n).mean()
    total = up + dn
    return (100 * up / total.where(total > 0)).fillna(50).where(up.notna())


def own_clues(df: pd.DataFrame) -> pd.DataFrame:
    """Clues that come from one company's own prices."""
    c, h, lo, v = df.close, df.high, df.low, df.volume
    lc = np.log(c)
    r = lc.diff().clip(-0.35, 0.35)  # a bigger one-day move is nearly always a split or a data error
    lp = r.fillna(0).cumsum()
    f = pd.DataFrame(index=df.index)
    for n in (1, 2, 5, 10, 21, 63, 126):
        f[f"r{n}"] = lp.diff(n)
    f["mom12"] = lp.shift(21) - lp.shift(252)
    f["vol5"], f["vol21"], f["vol63"] = (r.rolling(n).std() for n in (5, 21, 63))
    f["volshift"] = f.vol5 / f.vol63.replace(0, np.nan)
    f["rsi"] = rsi(np.exp(lp)) / 100 - 0.5
    scale = f.vol63.replace(0, np.nan)
    for n in (10, 20, 50, 200):
        f[f"ma{n}"] = (lp - lp.rolling(n).mean()) / (scale * np.sqrt(n))
    f["high52"] = lp - lp.rolling(252, min_periods=200).max()
    f["low52"] = lp - lp.rolling(252, min_periods=200).min()
    f["volume"] = np.log1p(v.rolling(5).mean()) - np.log1p(v.rolling(60).mean())
    span = (h - lo).where(h > lo)
    f["range"] = np.log(h / lo).rolling(5).mean() / scale
    f["closepos"] = ((c - lo) / span - 0.5).fillna(0)
    f["gap"] = (np.log(df.open / c.shift(1)).clip(-0.2, 0.2) / scale)
    return f


def panel(prices: dict[str, pd.DataFrame], index: pd.DataFrame | None = None) -> pd.DataFrame:
    """All clues for all companies of ONE market, plus what really happened next.

    Returns one row per (date, symbol). `future` is empty for the newest days
    because those five days have not happened yet.
    """
    parts = []
    for sym, raw in prices.items():
        df = clean_prices(raw)
        if len(df) < 260:
            continue
        f = own_clues(df)
        step = np.log(df.close).diff().clip(-0.35, 0.35).fillna(0).cumsum()
        f["future"] = np.expm1(step.shift(-HORIZON) - step)
        f["close"] = df.close
        f["symbol"] = sym
        parts.append(f)
    if not parts:
        return pd.DataFrame(columns=CLUES + ["future", "close", "symbol"])
    p = pd.concat(parts)
    p.index.name = "date"

    by_day = p.groupby(level=0)
    if index is not None and len(index) > 260:
        m = own_clues(clean_prices(index))
        mk = pd.DataFrame({"m_r1": m.r1, "m_r5": m.r5, "m_r21": m.r21, "m_vol": m.vol21,
                           "m_ma50": m.ma50, "m_ma200": m.ma200})
        mk63 = m.r63
    else:  # no index file: use the average company instead
        a = by_day[["r1", "r5", "r21", "vol21", "ma50", "ma200", "r63"]].mean()
        mk = a.rename(columns={"r1": "m_r1", "r5": "m_r5", "r21": "m_r21", "vol21": "m_vol",
                               "ma50": "m_ma50", "ma200": "m_ma200"}).drop(columns="r63")
        mk63 = a.r63
    mk = mk.assign(_m63=mk63)
    p = p.join(mk, how="left")
    p["breadth"] = by_day["ma50"].transform(lambda x: (x > 0).mean())
    p["rel5"], p["rel21"], p["rel63"] = p.r5 - p.m_r5, p.r21 - p.m_r21, p.r63 - p._m63
    for n in (5, 21, 63):
        p[f"rank{n}"] = by_day[f"r{n}"].rank(pct=True) - 0.5
    p["rankvol"] = by_day["vol21"].rank(pct=True) - 0.5
    p = p.drop(columns="_m63").replace([np.inf, -np.inf], np.nan)
    need = [c for c in CLUES if c not in ("volume",)]
    p = p.dropna(subset=need)
    p["volume"] = p.volume.fillna(0)
    return p.reset_index().sort_values(["date", "symbol"]).reset_index(drop=True)
