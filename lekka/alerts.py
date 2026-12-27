"""Decides what is important enough for the bell at the top right.

Prices change every second; most changes mean nothing. The bell rings only when:
* a company moves 3% or more in a day (again at 5%, 8% and 12%),
* a whole market moves 1% or more (one kind of business 2%), crypto 4%, gold and oil 2%, the rupee 0.5%,
* a price leaves the range the computer expected,
* there is strong news about a company we follow or about the whole market, or three papers carry the same story,
* new guesses are ready.
Each thing rings once, not every second.
"""
from __future__ import annotations

import datetime as dt
import json
import re
import time

from . import config
from .facts import currency_of, money
from .universe import BOARD, STOCKS

PLACE = {s: (n, p) for s, n, p in BOARD}
LEVELS = {"company": (3, 5, 8, 12), "market": (1, 2, 3, 5), "Crypto": (4, 7, 10, 15), "World": (2, 4, 6, 10), "Money": (0.5, 1, 2, 3),
          "Sector": (2, 3, 5, 8), "Fear": (15, 25, 40, 60)}
WHOLE = re.compile(r"\b(Sensex|Nifty|D-Street|Dalal Street|Wall Street|stock markets?|stocks|RBI|Fed|rate cuts?|rate hikes?|tariffs?|crude|budget)\b", re.I)
KEEP = 60


class Alerts:
    def __init__(self, save: bool = True):
        self.file = config.CACHE / "alerts.json" if save else None
        self.items: dict[str, dict] = {}   # key -> alert
        self.count = 0                     # goes up by one for each new alert
        try:
            if self.file:
                self.items = json.loads(self.file.read_text("utf-8"))
        except (OSError, ValueError):
            pass

    def add(self, key: str, kind: str, mood: str, title: str, text: str, link: str, when: float, level: float = 0) -> bool:
        old = self.items.get(key)
        if old and old["level"] >= level:
            return False  # already told
        self.count += 1
        self.items[key] = {"id": f"{key}:{level}", "kind": kind, "mood": mood, "title": title, "text": text,
                           "link": link, "time": int(when), "level": level}
        if len(self.items) > KEEP:
            for k in sorted(self.items, key=lambda k: self.items[k]["time"])[:-KEEP]:
                del self.items[k]
        if self.file:
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.items, ensure_ascii=False), "utf-8")
            tmp.replace(self.file)
        return True

    def newest(self) -> list[dict]:
        return sorted(self.items.values(), key=lambda a: -a["time"])

    def price(self, s: str, q: dict, guess: dict | None = None) -> None:
        pct, when = q.get("pct") or 0.0, q.get("time") or time.time()
        if s in STOCKS:
            name, levels, link, cur = STOCKS[s]["name"], LEVELS["company"], f"#stock-{s}", currency_of(s, q)
        elif s in PLACE:
            name, place = PLACE[s]
            levels, link, cur = LEVELS.get(place, LEVELS["market"]), "#top", ""
        else:
            return
        day = dt.datetime.fromtimestamp(when, dt.UTC).date()
        price = money(q["price"], cur) if cur else f"{q['price']:,.2f}"
        up, passed = pct > 0, [x for x in levels if abs(pct) >= x]
        if passed:
            self.add(f"{s}:{day}:{'up' if up else 'down'}", "price", "good" if up else "bad",
                     f"{name} is {'up' if up else 'down'} {abs(pct):.1f}%", f"Price now: {price}", link, when, passed[-1])
        if guess and guess["date"] < str(day) and not guess["low"] * 0.998 <= q["price"] <= guess["high"] * 1.002:  # clearly outside, not just touching
            above = q["price"] > guess["high"]
            self.add(f"{s}:{guess['date']}:range:{'above' if above else 'below'}", "range", "good" if above else "bad",
                     f"{name} went {'above' if above else 'below'} the expected range",
                     f"Price now: {price}. The computer expected {money(guess['low'], cur)} to {money(guess['high'], cur)}.", link, when)

    def news(self, stories: list[dict], max_age: float = 3 * 3600) -> None:
        for s in stories:
            strong = abs(s["score"])
            papers = 1 + len(s["also"])
            big = papers >= 3 or (strong >= 0.75 and s["symbols"]) or (strong >= 0.5 and WHOLE.search(s["title"]))
            if big and time.time() - s["time"] <= max_age:
                more = f"{s['source']} and {papers - 1} more" if papers > 1 else s["source"]
                self.add(f"news:{s['id']}", "news", s["tone"], s["title"], more, s["link"], s["time"])

    def big_money(self, row: dict) -> None:
        """Rings when foreign or Indian funds moved 5,000 crore or more in one day."""
        for key, who in (("fii", "Foreign funds (FII)"), ("dii", "Indian funds (DII)")):
            v = row[key]
            if abs(v) >= 5000:
                self.add(f"{key}:{row['date']}", "flow", "good" if v > 0 else "bad", f"{who} {'bought' if v > 0 else 'sold'} a lot",
                         f"{money(round(abs(v)), 'INR')} crore more {'bought than sold' if v > 0 else 'sold than bought'} in one day.", "#nifty", time.time())

    def ready(self, made_at: str, n: int) -> None:
        when = dt.datetime.fromisoformat(made_at).timestamp()
        self.add(f"guess:{made_at[:13]}", "guess", "neutral", "New guesses are ready", f"For the next 5 trading days, {n} companies.", "#next", when)
