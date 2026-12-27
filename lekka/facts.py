"""Turns numbers into short, simple English sentences and into the JSON the website reads."""
from __future__ import annotations

import datetime as dt

import numpy as np
import pandas as pd

from .universe import BOARD, STOCKS, market_of

SIGN = {"INR": "₹", "USD": "$", "GBP": "£", "GBp": "p", "EUR": "€", "JPY": "¥"}


def money(x: float, currency: str) -> str:
    x = float(x)
    if currency == "INR":  # Indian style commas: 1,23,456
        whole, dec = (f"{abs(x):.0f}", "00") if abs(x) >= 999.5 else f"{abs(x):.2f}".split(".")
        if len(whole) > 3:
            head, tail = whole[:-3], whole[-3:]
            parts = []
            while head:
                parts.insert(0, head[-2:])
                head = head[:-2]
            whole = ",".join(parts) + "," + tail
        text = whole if dec == "00" else f"{whole}.{dec}"
    else:
        text = f"{abs(x):,.0f}" if abs(x) >= 10000 else f"{abs(x):,.2f}"
    s = SIGN.get(currency, "")
    if currency == "":  # points of an index, not money
        return f"{x:,.0f}"
    return ("-" if x < 0 else "") + (s + text if s else f"{text} {currency}".strip())


def big_money(x: float, currency: str) -> str:
    sign, a = "-" if x < 0 else "", abs(x)
    if currency == "INR":
        crore = a / 1e7
        return f"{sign}₹{crore / 1e5:.2f} lakh crore" if crore >= 1e5 else f"{sign}{money(round(crore), 'INR')} crore"
    s = SIGN.get(currency, currency + " ")
    return f"{sign}{s}{a / 1e9:,.1f} billion" if a >= 1e9 else f"{sign}{s}{a / 1e6:,.0f} million"


def currency_of(symbol: str, quote: dict | None) -> str:
    if symbol.startswith("^") or (quote or {}).get("kind") == "INDEX":
        return ""  # points of an index, not money
    return (quote or {}).get("currency") or ("INR" if market_of(symbol) == "IN" else "USD")


def changes(closes: pd.Series, price: float, live_day: bool) -> dict:
    """Percent change over 1 day, 1 week, 1 month, 1 year. `live_day`: price is newer than the last close."""
    out = {}
    for key, n in (("day", 1), ("week", 5), ("month", 21), ("year", 250)):
        back = n if live_day else n + 1
        out[key] = round((price / closes.iloc[-back] - 1) * 100, 2) if len(closes) >= back else None
    return out


def profit_state(p: dict | None) -> dict | None:
    """Is the business earning more or less than last year?"""
    rows = (p or {}).get("years") or []
    if not rows:
        return None
    now, cur = rows[-1]["profit"], rows[-1]["currency"]
    out = {"years": rows, "currency": cur, "now": big_money(now, cur), "state": "loss" if now < 0 else "same", "pct": None}
    if len(rows) > 1:
        prev = rows[-2]["profit"]
        if now >= 0 and prev > 0:
            pct = (now / prev - 1) * 100
            out["pct"] = round(pct, 1)
            out["state"] = "growing" if pct > 3 else "shrinking" if pct < -3 else "same"
        elif now >= 0 > prev:
            out["state"] = "growing"
    return out


def stock_row(symbol: str, days: pd.DataFrame, quote: dict | None, guess: dict | None,
              profit: dict | None, mood: str | None = None) -> dict | None:
    if days is None or len(days) < 2:
        return None
    closes = days.close
    info = STOCKS.get(symbol, {})
    last_day = closes.index[-1]
    price, live_day, when = float(closes.iloc[-1]), False, str(last_day.date())
    pct, bar = None, {}
    if quote and quote.get("price"):
        qday = pd.Timestamp(dt.datetime.fromtimestamp(quote.get("time") or 0, dt.UTC).date())
        if qday >= last_day:
            price, live_day, when = quote["price"], qday > last_day, str(qday.date())
            pct, bar = quote.get("pct"), quote
    ch = changes(closes, price, live_day)
    if pct is not None:
        ch["day"] = round(pct, 2)
    year = closes.iloc[-250:]
    hi, lo = max(float(year.max()), price), min(float(year.min()), price)
    daily = closes.pct_change().iloc[-63:].abs().mean() * 100
    pr = profit_state(profit)
    full = days.iloc[-1]  # open, high, low and volume of the finished day, when the live price does not bring them
    last = {} if live_day else {f"day_{k}": float(full[k]) for k in ("open", "high", "low") if k in days} | (
        {"volume": float(full["volume"])} if "volume" in days else {})
    today = {k: bar.get(k) or last.get(k) or None for k in ("day_open", "day_high", "day_low", "volume")}
    if bar.get("high52") and bar.get("low52"):  # highest and lowest during the day, as the exchanges count it
        hi, lo = max(bar["high52"], price), min(bar["low52"], price)
    change = bar.get("chg")
    if change is None:
        change = price - price / (1 + (ch["day"] or 0) / 100)
    row = {"symbol": symbol, "name": info.get("name") or (quote or {}).get("name") or symbol,
           "group": info.get("group", ""), "market": info.get("market") or market_of(symbol),
           "currency": currency_of(symbol, quote), "price": round(price, 4), "date": when, **ch,
           "high": round(hi, 2), "low": round(lo, 2), "swing": round(float(daily), 2),
           "spark": [round(float(x), 2) for x in closes.iloc[-30:]],
           "profit": None if not pr else {"state": pr["state"], "pct": pr["pct"], "now": pr["now"]}, "mood": mood,
           "nifty": bool(info.get("nifty")), "open": bool((quote or {}).get("open")),
           "chg": round(change, 4), **{k: None if v is None else round(v, 2) for k, v in today.items()}}
    if guess:
        row["guess"] = {k: guess[k] for k in ("date", "price", "low", "high", "lean", "strength")}
    return row


def risk(swing: float) -> tuple[str, str]:
    if swing < 1.0:
        return "Calm", "It usually moves only a little each day."
    if swing < 1.7:
        return "Normal", "It moves about as much as most big companies."
    return "Jumpy", "It moves a lot. You can win fast or lose fast."


def say(row: dict, report: dict | None = None) -> list[str]:
    """The story of one company in short sentences that anyone can read."""
    c, n, out = row["currency"], row["name"], []
    m = lambda x: money(x, c)  # noqa: E731
    way = lambda v: "went up" if v > 0.05 else "went down" if v < -0.05 else "did not move much"  # noqa: E731
    d = row["day"] or 0
    out.append(f"One share of {n} costs {m(row['price'])}. On the last trading day it {way(d)}"
               + (f" by {abs(d):.1f}%." if abs(d) > 0.05 else "."))
    if row.get("year") is not None:
        out.append(f"If you put {m(1000)} in it one year ago, you would have {m(round(1000 * (1 + row['year'] / 100)))} now.")
    span = row["high"] - row["low"]
    if span > 0:
        pos = (row["price"] - row["low"]) / span
        word = "near its highest" if pos > 0.8 else "near its lowest" if pos < 0.2 else "in the middle of its"
        out.append(f"The price is {word} {'range' if 0.2 <= pos <= 0.8 else 'price'} of the last year "
                   f"({m(row['low'])} to {m(row['high'])}).")
    pr = row.get("profit")
    if pr:
        out.append({"growing": f"The company earned {pr['now']} last year" + (f", {pr['pct']:.0f}% more than the year before." if pr["pct"] else ", after a loss the year before."),
                    "shrinking": f"The company earned {pr['now']} last year, {abs(pr['pct'] or 0):.0f}% less than the year before.",
                    "same": f"The company earned {pr['now']} last year, about the same as the year before.",
                    "loss": f"The company lost {pr['now'].lstrip('-')} last year. It is spending more than it earns."}[pr["state"]])
    name, text = risk(row["swing"])
    out.append(f"Risk: {name.lower()}. {text} On a usual day it moves {row['swing']:.1f}%.")
    g = row.get("guess")
    if g:
        right = ((report or {}).get("exam") or {}).get("range", {}).get("right") or 80
        out.append(f"For the 5 trading days after {nice_day(g['date'])}, the computer expects a price between {m(g['low'])} and "
                   f"{m(g['high'])}. In tests this was right about {round(right / 10)} times out of 10.")
    return out


def nice_day(s: str) -> str:
    d = dt.date.fromisoformat(s)
    return f"{d.day} {d:%b %Y}"


def lean_text(g: dict, report: dict) -> str:
    r = report["exam"]["lean"]["right"]
    if g["lean"] == "unclear":
        return "The computer cannot tell if it will do better or worse than other companies. That is an honest answer."
    word = "better" if g["lean"] == "better" else "worse"
    return (f"The computer leans towards {word} than most other companies. Be careful: such leans were right only "
            f"{r:.0f} times out of 100. A coin toss is right 50 times.")


def stock_detail(row: dict, closes: pd.Series, guess: dict | None, profit: dict | None, news: list[dict],
                 past: list[dict], report: dict | None) -> dict:
    s = closes.iloc[-1250:]
    # daily for the last year, weekly before that: small file, same picture
    old, new = s.iloc[:-260].iloc[::5], s.iloc[-260:]
    s = pd.concat([old, new])
    if row["date"] > str(s.index[-1].date()):  # add the newest price, so the line ends today
        s.loc[pd.Timestamp(row["date"])] = row["price"]
    out = {**row, "days": [d.strftime("%Y-%m-%d") for d in s.index], "closes": [round(float(x), 2) for x in s],
           "story": say(row, report), "risk": risk(row["swing"])[0], "years": (profit or {}).get("years") or [],
           "news": news, "past": past}
    if guess:
        out["guess"] = guess
        if report:
            out["lean_text"] = lean_text(guess, report)
    return out


def past_guesses(ledger: pd.DataFrame, symbol: str, n: int = 10) -> list[dict]:
    if ledger is None or ledger.empty:
        return []
    k = ledger[ledger.symbol == symbol].tail(n).iloc[::-1]
    return [{"made_on": r.made_on, "low": r.low, "high": r.high, "lean": r.lean,
             "checked_on": None if pd.isna(r.checked_on) else r.checked_on,
             "end_price": None if pd.isna(r.end_price) else float(r.end_price),
             "inside": None if pd.isna(r.inside) else int(r.inside)} for r in k.itertuples()]


def board_rows(quotes: dict[str, dict]) -> list[dict]:
    out = []
    for s, n, place in BOARD:
        q = quotes.get(s)
        if q:
            out.append({"symbol": s, "name": n, "place": place, "price": q["price"], "day": round(q.get("pct") or 0, 2),
                        "time": q.get("time"), "open": bool(q.get("open")), "chg": round(q.get("chg") if q.get("chg") is not None else q["price"] - q["price"] / (1 + (q.get("pct") or 0) / 100), 4),
                        "day_high": q.get("day_high"), "day_low": q.get("day_low")})
    return out


def headline(rows: list[dict]) -> str:
    """The first sentence of the website, written from today's numbers."""
    r = [x for x in rows if x["market"] == "IN" and x["day"] is not None]
    if not r:
        return "All big companies, in simple words"
    up = sum(x["day"] > 0 for x in r)
    down = sum(x["day"] < 0 for x in r)
    if up == down:
        return f"{up} big Indian companies went up and {down} went down"
    return (f"{up} of {len(r)} big Indian companies went up" if up > down
            else f"{down} of {len(r)} big Indian companies went down")


def nan_safe(o):
    """JSON has no NaN. Replace with null."""
    if isinstance(o, dict):
        return {k: nan_safe(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [nan_safe(v) for v in o]
    if isinstance(o, np.generic):
        o = o.item()
    if isinstance(o, float) and not np.isfinite(o):
        return None
    return o
