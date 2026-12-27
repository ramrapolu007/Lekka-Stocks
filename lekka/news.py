"""Collects headlines from many newspapers, TV channels and websites (their public RSS feeds).

We keep only the headline, the time and the link. People read the full story on
the newspaper's own website, which is fair to the people who wrote it.
"""
from __future__ import annotations

import asyncio
import calendar
import datetime as dt
import hashlib
import html
import json
import logging
import re
import time

import feedparser
import httpx

from . import config
from .tone import read_tone
from .universe import STOCKS

log = logging.getLogger("lekka.news")

# name, kind, web address. If a feed stops working the website says so and carries on.
FEEDS = [
    ("Economic Times", "Newspaper", "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms"),
    ("Mint", "Newspaper", "https://www.livemint.com/rss/markets"),
    ("Business Standard", "Newspaper", "https://www.business-standard.com/rss/markets-106.rss"),
    ("Business Standard Companies", "Newspaper", "https://www.business-standard.com/rss/companies-101.rss"),
    ("Business Standard Economy", "Newspaper", "https://www.business-standard.com/rss/economy-102.rss"),
    ("The Hindu BusinessLine", "Newspaper", "https://www.thehindubusinessline.com/markets/feeder/default.rss"),
    ("CNBC TV18", "TV channel", "https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml"),
    ("NDTV Profit", "TV channel", "https://feeds.feedburner.com/ndtvprofit-latest"),
    ("Moneycontrol", "Website", "https://www.moneycontrol.com/rss/marketreports.xml"),
    ("CNBC", "TV channel", "https://www.cnbc.com/id/20409666/device/rss/rss.html"),
    ("BBC", "TV channel", "https://feeds.bbci.co.uk/news/business/rss.xml"),
    ("The Guardian", "Newspaper", "https://www.theguardian.com/uk/business/rss"),
    ("New York Times", "Newspaper", "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml"),
    ("MarketWatch", "Website", "https://feeds.content.dowjones.io/public/rss/mw_topstories"),
    ("Investing.com", "Website", "https://www.investing.com/rss/news_25.rss"),
]
if config.GOOGLE_NEWS:  # its rules allow personal, non-commercial use only, so it is off by default
    FEEDS.append(("Google News", "Collection",
                  "https://news.google.com/rss/search?q=nifty+OR+sensex+OR+%22stock+market%22+when:1h&hl=en-IN&gl=IN&ceid=IN:en"))

KEEP_DAYS = 4
# These papers mix money news with everything else. From them we keep only stories about markets, money or our companies.
GENERAL = {"BBC", "The Guardian", "New York Times", "MarketWatch", "NDTV Profit", "Moneycontrol", "Investing.com", "CNBC", "CNBC TV18"}
MONEY = re.compile(
    r"\b(stocks?|shares?|markets?|sensex|nifty|nasdaq|dow|ftse|nikkei|s&p|index|indices|ipo|sebi|rbi|fed|ecb|invest\w*|trad(?:e|ers?|ing)|rall(?:y|ies)|"
    r"bonds?|yields?|rupee|dollar|gold|silver|oil|crude|opec|bitcoin|crypto\w*|inflation|gdp|econom\w*|rate (?:cuts?|hikes?)|interest rates?|tariffs?|"
    r"profits?|earnings|revenue|sales|dividend|buyback|merger|acqui\w+|takeover|stake|banks?|funds?|fii|dii|crore|billion|budget|exports?|imports?)\b", re.I)
PERSONAL = re.compile(r"\b(my (?:husband|wife|mother|father|son|daughter|sister|brother|parents?|partner|ex)|i'm|i am|i have|i work|should i|do i|am i)\b", re.I)
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
STOP = set("the a an of to in on for and or as at by with from is are be after over amid says say its it this that "
           "will how why what who new india indian stock stocks share shares market markets today live updates".split())


def _patterns():
    out = []
    for s, c in STOCKS.items():
        names = [re.sub(r"\s*\(.*?\)", "", c["name"]), *c["aliases"]]
        exact, loose = [], []
        for n in names:
            # one short word such as "Visa", "Titan" or "Meta" must have a capital letter, or "visa rules" would match
            (loose if " " in n or len(n) > 8 else exact).append(re.escape(n))
        # very short ones ("sbi", "hal") must be in full capitals
        caps = {v for n in exact for v in ((n.upper(),) if len(n) <= 4 and n.islower() else
                                           (n if n[0].isupper() else n.title(), n.upper()))}
        bits = [rf"(?i:{'|'.join(loose)})"] if loose else []
        if caps:
            bits.append("|".join(sorted(caps)))
        out.append((s, re.compile(rf"(?<![\w&-])(?:{'|'.join(bits)})(?![\w&-])")))
    return out


PATTERNS = _patterns()
TRAPS = [  # words that look like one company but mean something else
    (re.compile(r"\b(H-?1B|Schengen|work|student|tourist|travel)\s+Visa\b", re.I), " "),
    (re.compile(r"\bAnand Mahindra\b"), " "),
    (re.compile(r"\bBSE\b(?! (?:Ltd|Limited|shares?|stock price)\b)"), " "),  # nearly always the exchange, not its share
    (re.compile(r"\bHyundai Motor(?! India)\b"), " "),
    (re.compile(r"\bReliance (Power|Infra(structure)?|Capital|Communications|Home)\b", re.I), " "),
    (re.compile(r"\bVisa (rules?|ban|fees?|curbs?|norms?)\b", re.I), " "),
    (re.compile(r"\bMahindra (Lifespaces?|Finance|Logistics|Holidays|University)\b", re.I), " "),
    (re.compile(r"\bBajaj (Housing|Electricals|Healthcare)\b", re.I), " "),
]


def companies_in(text: str) -> list[str]:
    for bad, instead in TRAPS:
        text = bad.sub(instead, text)
    # find longest names first so "Tech Mahindra" is not also counted as "Mahindra"
    hits = [(m.start(), m.end(), s) for s, p in PATTERNS for m in p.finditer(text)]
    hits.sort(key=lambda h: (h[0] - h[1], h[0]))
    used, out = [], []
    for a, b, s in hits:
        if any(a < y and x < b for x, y in used):
            continue
        used.append((a, b))
        out.append((a, s))
    return list(dict.fromkeys(s for _, s in sorted(out)))[:5]


def about_money(item: dict) -> bool:
    if item["source"] not in GENERAL:
        return True
    t = item["title"].replace("’", "'")
    return not PERSONAL.search(t) and bool(item["symbols"] or MONEY.search(t))


def key_words(title: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]{3,}", title.lower()) if w not in STOP}


def make_item(title: str, link: str, source: str, kind: str, when: float, extra: str = "") -> dict:
    title = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", title))).strip()
    tone = read_tone(title)
    return {"id": hashlib.sha1((link or title).encode()).hexdigest()[:12], "title": title[:220], "link": link,
            "source": source, "kind": kind, "time": int(when), "symbols": companies_in(title), **tone}


def parse_feed(raw: bytes | str, source: str, kind: str, now: float | None = None) -> list[dict]:
    now = now or time.time()
    out = []
    for e in feedparser.parse(raw).entries[:60]:
        title, link = e.get("title"), e.get("link", "")
        if not title or not link.startswith(("https://", "http://")):
            continue
        t = e.get("published_parsed") or e.get("updated_parsed")
        when = calendar.timegm(t) if t else now
        name = source
        if source == "Google News" and " - " in title:
            title, name = title.rsplit(" - ", 1)
        if when > now + 6 * 3600 or when < now - KEEP_DAYS * 86400:
            continue
        # some Indian feeds print Indian time but call it GMT; a story cannot come from the future
        if when > now + 300:
            when = when - 19800 if when - 19800 <= now else now
        item = make_item(title, link, name, kind, when)
        if about_money(item):
            out.append(item)
    return out


def group_same_story(items: list[dict]) -> list[dict]:
    """The same story in five newspapers becomes one story with five names."""
    groups: list[dict] = []
    for it in sorted(items, key=lambda x: -x["time"]):
        words = key_words(it["title"])
        for g in groups:
            if abs(g["time"] - it["time"]) > 86400:
                continue
            both = len(words & g["_w"])
            if both >= 3 and both / max(1, min(len(words), len(g["_w"]))) >= 0.6:
                if all(it["source"] != o["source"] for o in g["also"]) and it["source"] != g["source"]:
                    g["also"].append({"source": it["source"], "link": it["link"]})
                g["symbols"] = list(dict.fromkeys(g["symbols"] + it["symbols"]))[:5]
                break
        else:
            groups.append({**it, "also": [], "_w": words})
    return [{k: v for k, v in g.items() if k != "_w"} for g in groups]


class News:
    def __init__(self, client: httpx.AsyncClient | None = None):
        self.http = client or httpx.AsyncClient(timeout=20, follow_redirects=True,
                                                headers={"User-Agent": "Lekka/1.0 (news reader; +RSS)"})
        self.file = config.CACHE / "news.json"
        self.items: dict[str, dict] = {}
        self.health: dict[str, dict] = {n: {"name": n, "kind": k, "ok": None, "count": 0, "checked": None}
                                        for n, k, _ in FEEDS}
        self.tags: dict[str, dict] = {}
        self.stories: list[dict] = []
        try:
            for it in json.loads(self.file.read_text("utf-8")):
                self.items[it["id"]] = it
            self._tidy()
        except (OSError, ValueError, KeyError):
            pass

    async def close(self):
        await self.http.aclose()

    async def _one(self, name: str, kind: str, url: str) -> int:
        h = self.health[name]
        h["checked"] = int(time.time())
        try:
            r = await self.http.get(url, headers=self.tags.get(name, {}))
            if r.status_code == 304:
                h["ok"] = True
                return 0
            r.raise_for_status()
            rows = parse_feed(r.content, name, kind)
            if not rows and not feedparser.parse(r.content).entries:
                raise ValueError("the feed is empty")
        except (httpx.HTTPError, ValueError) as e:
            h["ok"] = False
            log.warning("%s: %s", name, e)
            return 0
        self.tags[name] = {k: v for k, v in (("If-None-Match", r.headers.get("etag")),
                                             ("If-Modified-Since", r.headers.get("last-modified"))) if v}
        h["ok"], h["count"] = True, len(rows)
        new = [x for x in rows if x["id"] not in self.items]
        for x in new:
            self.items[x["id"]] = x
        return len(new)

    async def refresh(self) -> int:
        """Ask every feed for news. One broken feed never stops the others."""
        got = await asyncio.gather(*(self._one(*f) for f in FEEDS))
        self._tidy()
        if sum(got):
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps(list(self.items.values()), ensure_ascii=False), "utf-8")
            tmp.replace(self.file)
        return sum(got)

    def _tidy(self):
        limit = time.time() - KEEP_DAYS * 86400
        self.items = {k: v for k, v in self.items.items() if v["time"] > limit}
        self.stories = group_same_story(list(self.items.values()))

    def about(self, symbol: str, n: int = 8) -> list[dict]:
        return [s for s in self.stories if symbol in s["symbols"]][:n]
