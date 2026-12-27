"""Run this once a day:  python -m lekka.learn

1. Get the newest prices.
2. Check old guesses: were they right or wrong?
3. Take the practice exam again and look for mistakes.
4. Learn again from all the data, including those mistakes.
5. Make new guesses for the next 5 trading days and write them down BEFORE the
   result is known, so nobody (not even us) can change them later.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import json
import logging
import sys

import httpx
import joblib
import numpy as np
import pandas as pd

from . import config, flows, history, model
from .features import HORIZON, panel
from .universe import BOARD, INDEX_OF, STOCKS
from .yahoo import Yahoo

LEDGER = config.DATA / "ledger.csv"
COLUMNS = ["made_on", "symbol", "market", "price", "low", "high", "lean", "strength",
           "checked_on", "end_price", "inside", "lean_right"]


def save_json(name: str, obj) -> None:
    tmp = config.DATA / (name + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":"), default=_plain), "utf-8")
    tmp.replace(config.DATA / name)


def _plain(x):
    if isinstance(x, np.generic):
        return x.item()
    raise TypeError(type(x))


def load_json(name: str, default):
    try:
        return json.loads((config.DATA / name).read_text("utf-8"))
    except (OSError, ValueError):
        return default


def read_ledger() -> pd.DataFrame:
    if not LEDGER.exists():
        return pd.DataFrame(columns=COLUMNS)
    return pd.read_csv(LEDGER, dtype={"made_on": str, "checked_on": str})


def check_old(led: pd.DataFrame, prices: dict[str, pd.DataFrame]) -> pd.DataFrame:
    """Fill in what really happened for guesses that are 5 trading days old."""
    led = led.copy()
    led["checked_on"] = led.checked_on.astype(object)
    led["inside"] = led.inside.astype(object)
    led["lean_right"] = led.lean_right.astype(object)
    moves = {}
    for i in led.index[led.checked_on.isna()]:
        d = prices.get(led.at[i, "symbol"])
        if d is None:
            continue
        day = pd.Timestamp(led.at[i, "made_on"])
        if day not in d.index:
            continue
        at = d.index.get_loc(day) + HORIZON
        if at >= len(d):
            continue
        # use today's version of the start price, so a later stock split cannot fool us
        start, end = float(d.close.iloc[at - HORIZON]), float(d.close.iloc[at])
        moves[i] = end / start - 1
        scaled = float(led.at[i, "price"]) * end / start
        led.at[i, "end_price"] = round(scaled, 4)
        led.at[i, "checked_on"] = str(d.index[at].date())
        led.at[i, "inside"] = int(led.at[i, "low"] <= scaled <= led.at[i, "high"])
    if moves:
        m = pd.Series(moves)
        k = led.loc[m.index]
        beat = m - m.groupby([k.made_on, k.market]).transform("median")
        for i in m.index:
            if led.at[i, "lean"] != "unclear":
                led.at[i, "lean_right"] = int((led.at[i, "lean"] == "better") == (beat[i] > 0))
    return led


def add_new(led: pd.DataFrame, now: pd.DataFrame) -> pd.DataFrame:
    known = set(zip(led.made_on, led.symbol))
    rows = [dict(made_on=str(r.date.date()), symbol=r.symbol, market=r.market, price=round(r.close, 4),
                 low=round(r.low, 4), high=round(r.high, 4), lean=r.lean, strength=round(r.strength, 4))
            for r in now.itertuples() if (str(r.date.date()), r.symbol) not in known]
    if not rows:
        return led
    new = pd.DataFrame(rows).reindex(columns=COLUMNS)
    return new if led.empty else pd.concat([led.astype(object), new.astype(object)], ignore_index=True)


def score(ok: pd.Series, dates: pd.Series) -> dict:
    """Percent right, with an honest 'plus or minus'.

    Companies move together, so 58 guesses on one day are not 58 separate tests.
    We therefore measure the wobble between weeks, not between rows.
    """
    ok = ok.astype(float)
    if ok.empty:
        return {"right": None, "n": 0, "pm": None}
    weekly = ok.groupby(pd.to_datetime(dates).dt.to_period("W")).mean()
    pm = 1.96 * weekly.std() / np.sqrt(len(weekly)) if len(weekly) > 4 else None
    return {"right": round(ok.mean() * 100, 1), "n": int(len(ok)), "pm": None if pm is None else round(pm * 100, 1)}


def make_report(o: pd.DataFrame, votes: dict, widen: dict, led: pd.DataFrame) -> dict:
    k = o[o.future.notna()].copy()
    k["inside"] = (k.future >= k.low) & (k.future <= k.high)
    k["inside_fixed"] = (k.future >= k.low_fixed) & (k.future <= k.high_fixed)
    k["right"] = (k.strength > 0) == (k.beat > 0)
    k["right_equal"] = (k.equal > 0) == (k.beat > 0)
    clear = k[(k.strength > model.CLEAR) | (k.strength <= -model.CLEAR)]
    k["month"], k["year"] = k.date.dt.strftime("%Y-%m"), k.date.dt.year

    # Where did it go wrong, and why?
    k["swing"] = k.groupby("market").vol21.rank(pct=True).map(
        lambda v: "Calm companies" if v < 1 / 3 else "Normal companies" if v < 2 / 3 else "Jumpy companies")
    k["mood"] = np.where(k.m_r21 > 0.02, "Market going up", np.where(k.m_r21 < -0.02, "Market falling", "Market flat"))
    k["group"] = k.symbol.map(lambda s: STOCKS[s]["group"] if s in STOCKS else "Other")
    weak = []
    for title, col in (("How jumpy the company is", "swing"), ("What the market was doing", "mood"),
                       ("Kind of business (India)", "group")):
        part = k if col != "group" else k[k.market == "IN"]
        weak.append({"title": title, "rows": [
            {"name": n, "range": round(g.inside.mean() * 100, 1), "lean": round(g.right.mean() * 100, 1), "n": len(g)}
            for n, g in part.groupby(col)]})

    months = k.groupby("month").agg(range=("inside", "mean"), n=("inside", "size"))
    months["lean"] = clear.assign(month=clear.date.dt.strftime("%Y-%m")).groupby("month").right.mean()
    worst = months[months.n > 100].range.nsmallest(3)
    wide = k.groupby("month").width.mean()
    lessons = []
    for mth, v in worst.items():
        after = wide[wide.index > mth].head(2)
        grew = (after.max() / wide[mth] - 1) * 100 if len(after) else 0
        lessons.append({"month": mth, "range": round(v * 100), "wider": round(max(grew, 0), 1)})

    err = lambda col: (k.groupby("month")[col].mean() - (1 - model.MISS_GOAL)).abs().mean() * 100  # noqa: E731
    done = led[led.checked_on.notna()]
    leans = done[done.lean_right.notna()]
    waiting = led[led.checked_on.isna()]
    return {
        "made_at": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
        "exam": {
            "from": str(k.date.min().date()), "to": str(k.date.max().date()), "companies": int(k.symbol.nunique()),
            "range": score(k.inside, k.date), "range_goal": round((1 - model.MISS_GOAL) * 100),
            "range_width": round((k.high - k.low).mean() * 100, 1),
            "lean": score(clear.right, clear.date), "lean_all": score(k.right, k.date),
            "updown": {"computer": round((k.up_guess == (k.future > 0)).mean() * 100, 1),
                       "always_up": round((k.future > 0).mean() * 100, 1)},
            "years": [{"year": int(y), "range": round(g.inside.mean() * 100, 1),
                       "lean": round(clear[clear.date.dt.year == y].right.mean() * 100, 1)}
                      for y, g in k.groupby("year")],
            "months": [{"month": m, "range": round(r.range * 100, 1),
                        "lean": None if pd.isna(r.lean) else round(r.lean * 100, 1)} for m, r in months.iterrows()],
        },
        "learning": {
            "votes": [{"name": model.EXPERT_NAMES[e], "vote": round(votes[e] * 100, 1),
                       "right": round(((k[e] > 0) == (k.beat > 0)).mean() * 100, 1)} for e in model.EXPERTS],
            "widen": {m: round(v, 3) for m, v in widen.items()},
            "range_error_with": round(err("inside"), 2), "range_error_without": round(err("inside_fixed"), 2),
            "lean_with": round(k.right.mean() * 100, 2), "lean_without": round(k.right_equal.mean() * 100, 2),
            "lessons": lessons,
        },
        "mistakes": weak,
        "live": {
            "made": int(len(led)), "checked": int(len(done)),
            "first_day": None if led.empty else str(led.made_on.min()),
            "range": score(done.inside, done.checked_on), "lean": score(leans.lean_right, leans.checked_on),
            "waiting": int(len(waiting)),
        },
    }


def chance(report: dict) -> float:
    """How often a clear lean was right in the exam. Never shown as better than it was."""
    return report["exam"]["lean"]["right"] or 50.0


async def run(say=print) -> dict:
    yahoo = Yahoo()
    try:
        say("1/5 Getting prices")
        prices = await history.load_all(yahoo)
        say(f"     {len(prices)} price lists")
        profits = load_json("profits.json", {})
        if config.PRICE_SOURCE != "github":
            await refresh_profits(yahoo, profits)
            try:
                await flows.refresh(yahoo.http, flows.load())
            except (ConnectionError, ValueError, httpx.HTTPError) as e:
                say(f"     FII and DII not updated: {e}")
            try:  # keep the newest prices, so the website is never empty when it starts
                last = {**load_json("last_prices.json", {}), **await yahoo.quotes([s for s, *_ in BOARD] + list(STOCKS))}
                save_json("last_prices.json", {s: {**q, "open": False} for s, q in last.items()})
            except ConnectionError as e:
                say(f"     newest prices not saved: {e}")
    finally:
        await yahoo.close()
    save_json("profits.json", profits)
    return await asyncio.to_thread(study, prices, say)


async def refresh_profits(yahoo: Yahoo, profits: dict, max_days: int = 7) -> None:
    today = dt.date.today()
    old = [s for s in STOCKS if s not in profits
           or (today - dt.date.fromisoformat(profits[s]["checked"])).days >= max_days]

    async def one(s):
        rows = await yahoo.profit(s)
        if rows:
            profits[s] = {"checked": str(today), "years": rows}
    await asyncio.gather(*(one(s) for s in old), return_exceptions=True)


def study(prices: dict[str, pd.DataFrame], say=print) -> dict:
    parts = []
    for mk, group in history.by_market(prices).items():
        q = panel(group, prices.get(INDEX_OF[mk]))
        if not q.empty and q.symbol.nunique() >= 5:
            parts.append(q.assign(market=mk))
    if not parts:
        raise SystemExit("No price history. Check your internet connection and run again.")
    p = pd.concat(parts).sort_values(["date", "market", "symbol"]).reset_index(drop=True)

    say("2/5 Checking old guesses")
    led = check_old(read_ledger(), prices)
    say("3/5 Practice exam on past years")
    o, votes, widen = model.exam(p, config.EXAM_START, say=say)
    say("4/5 Learning again from everything")
    brain = model.train(p)
    brain.votes, brain.widen = votes, widen
    say("5/5 New guesses")
    now = model.guess(brain, p)
    led = add_new(led, now)
    led.to_csv(LEDGER, index=False)
    report = make_report(o, votes, widen, led)
    save_json("report.json", report)
    save_json("predictions.json", {
        "made_at": report["made_at"], "days": HORIZON, "lean_right": chance(report),
        "range_right": report["exam"]["range"]["right"],
        "learned_from": {"rows": brain.rows, "to": brain.trained_to},
        "items": {r.symbol: {"date": str(r.date.date()), "price": round(r.close, 4), "low": round(r.low, 4),
                             "high": round(r.high, 4), "lean": r.lean, "strength": round(float(r.strength), 4),
                             "why": r.why} for r in now.itertuples()},
    })
    tail = p[p.date >= p.date.max() - pd.Timedelta(days=20)]
    joblib.dump({"brain": brain, "tail": tail}, config.CACHE / "brain.joblib", compress=3)
    e = report["exam"]
    say(f"Done. Price range right {e['range']['right']}% (goal {e['range_goal']}%). "
        f"Lean right {e['lean']['right']}% (coin toss is 50%).")
    return report


if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING, format="%(name)s: %(message)s")
    asyncio.run(run())
    sys.exit(0)
