"""Big money: how much foreign funds (FII) and Indian funds (DII) bought and sold each day.

The numbers are first published by the exchanges after 6 pm. NSE's own website does
not let servers read them, so we read the public table of quantsapp.com, at most once
an hour, only if its robots.txt allows it, and we link to it. Old days stay in
data/flows.json, so our own history grows.
"""
from __future__ import annotations

import datetime as dt
import html
import json
import logging
import re
from urllib.robotparser import RobotFileParser

import httpx

from . import config

log = logging.getLogger("lekka.flows")
PAGE = "https://www.quantsapp.com/fii-dii"
AGENT = "Lekka/1.0 (+https://github.com/ramrapolu007/Lekka-Stocks)"
ROW = re.compile(r"<tr[^>]*>(.*?)</tr>", re.S)
CELL = re.compile(r"<t[hd][^>]*>(.*?)</t[hd]>", re.S)
KEYS = ("fii_buy", "fii_sell", "fii", "dii_buy", "dii_sell", "dii")


def number(t: str) -> float | None:
    t = t.replace("−", "-").replace("–", "-").replace(",", "").replace("₹", "").replace("+", "").strip()
    try:
        return float(t)
    except ValueError:
        return None


def parse(page: str, today: dt.date | None = None) -> list[dict]:
    """Rows of the daily table, newest first. A row whose sums do not fit is thrown away."""
    today = today or dt.datetime.now(dt.UTC).date() + dt.timedelta(days=1)
    out = {}
    for r in ROW.findall(page):
        c = [html.unescape(re.sub(r"<[^>]+>", "", x)).strip() for x in CELL.findall(r)]
        if len(c) < 7 or not re.fullmatch(r"\d{1,2} [A-Z][a-z]{2} \d{4}", c[0]):
            continue
        day = dt.datetime.strptime(c[0], "%d %b %Y").date()
        v = [number(x) for x in c[1:7]]
        if None in v or day > today or min(v[0], v[1], v[3], v[4]) <= 0:
            continue
        if abs(v[0] - v[1] - v[2]) > 3 or abs(v[3] - v[4] - v[5]) > 3:  # bought minus sold must give the net
            continue
        out.setdefault(str(day), {"date": str(day), **dict(zip(KEYS, v))})
    return sorted(out.values(), key=lambda x: x["date"], reverse=True)


def load() -> list[dict]:
    try:
        return json.loads((config.DATA / "flows.json").read_text("utf-8"))
    except (OSError, ValueError):
        return []


async def refresh(http: httpx.AsyncClient, have: list[dict]) -> list[dict]:
    """Newest rows joined to the ones we already have. Raises if the page cannot be used."""
    head = {"User-Agent": AGENT}
    r = await http.get("https://www.quantsapp.com/robots.txt", headers=head, timeout=20, follow_redirects=True)
    rules = RobotFileParser()
    rules.parse(r.text.splitlines() if r.status_code == 200 else [])
    if not rules.can_fetch("Lekka", PAGE):
        raise ConnectionError("the FII/DII page does not want to be read by programs")
    r = await http.get(PAGE, headers=head, timeout=30, follow_redirects=True)
    r.raise_for_status()
    new = parse(r.text)
    if not new:
        raise ValueError("no FII/DII table found")
    rows = {x["date"]: x for x in have} | {x["date"]: x for x in new}
    rows = sorted(rows.values(), key=lambda x: x["date"], reverse=True)[:500]
    if rows != have:
        tmp = config.DATA / "flows.json.tmp"
        tmp.write_text("[\n" + ",\n".join(json.dumps(x) for x in rows) + "\n]\n", "utf-8")
        tmp.replace(config.DATA / "flows.json")
    return rows


def crore(v: float) -> str:
    from .facts import money
    return money(round(abs(v)), "INR") + " crore"


def say(rows: list[dict]) -> str:
    if not rows:
        return ""
    from .facts import nice_day
    x = rows[0]
    month = [r for r in rows if r["date"][:7] == x["date"][:7]]
    f, d = sum(r["fii"] for r in month), sum(r["dii"] for r in month)
    did = lambda v: "bought more than they sold, by" if v >= 0 else "sold more than they bought, by"
    return (f"On {nice_day(x['date'])}, foreign funds (FII) {did(x['fii'])} {crore(x['fii'])}. "
            f"Indian funds (DII) {did(x['dii'])} {crore(x['dii'])}. "
            f"In this month so far, foreign funds {did(f)} {crore(f)}, and Indian funds {did(d)} {crore(d)}.")
