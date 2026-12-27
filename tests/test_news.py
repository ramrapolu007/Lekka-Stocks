import time
from email.utils import formatdate

import httpx
import pytest

from lekka.news import News, about_money, companies_in, group_same_story, make_item, parse_feed
from lekka.tone import read_tone


@pytest.mark.parametrize("title,want", [
    ("Tech Mahindra bags order; Mahindra & Mahindra falls", ["TECHM.NS", "M&M.NS"]),
    ("H-1B visa rules hit IT stocks", []), ("Reliance Power hits upper circuit", []), ("Anand Mahindra writes a letter", []),
    ("RIL and L&T win orders, SBI Life waits", ["RELIANCE.NS", "LT.NS", "SBILIFE.NS"]),
    ("BSE Sensex falls 500 points", []), ("BSE shares jump, Tata Motors slips", ["BSE.NS", "TMCV.NS"]), ("Siemens Energy wins", ["ENRIN.NS"]),
    ("BEL, HAL rally on defence orders", ["BEL.NS", "HAL.NS"]), ("Let it all be well", []), ("Nvidia and Apple slip", ["NVDA", "AAPL"]),
])
def test_companies(title, want):
    assert companies_in(title) == want


@pytest.mark.parametrize("title,tone", [
    ("Infosys profit jumps 12%, beats estimates", "good"), ("Paytm loss narrows", "good"), ("Oil up 3% as war fears rise", "bad"),
    ("TCS shares slump after weak results", "bad"), ("Grasim to raise up to Rs 1,380 crore", "neutral"), ("Sensex fails to rise", "bad"),
    ("OMC debt may rise in FY27", "bad"), ("Board to meet on Friday", "neutral"),
])
def test_tone(title, tone):
    assert read_tone(title)["tone"] == tone


@pytest.mark.parametrize("title,keep", [
    ("How snacks are attempting a healthy makeover with a protein injection", False), ("Rail passengers urged to avoid Sunday travel", False),
    ("I have a $4,000-a-month income and $146,000 in debt. How do I dig myself out?", False),
    ("Wall Street stocks slip as oil jumps", True), ("Apple delays new phone", True), ("Fed minutes in focus", True)])
def test_general_papers_only_give_money_news(title, keep):
    assert about_money(make_item(title, "https://a/1", "The Guardian", "Newspaper", time.time())) is keep
    assert about_money(make_item(title, "https://a/1", "Mint", "Newspaper", time.time())) is True


def rss(items):
    return ('<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>' + "".join(
        f"<item><title>{t}</title><link>{u}</link><pubDate>{formatdate(w)}</pubDate></item>" for t, u, w in items) + "</channel></rss>").encode()


def test_feed_drops_old_and_unsafe_items_and_fixes_indian_time():
    now = time.time()
    got = parse_feed(rss([("Good &amp; new", "https://a.in/1", now - 60), ("Old", "https://a.in/2", now - 9 * 86400),
                          ("Bad link", "javascript:alert(1)", now), ("Indian clock", "https://a.in/3", now + 5.4 * 3600)]), "Mint", "Newspaper", now)
    assert [x["title"] for x in got] == ["Good & new", "Indian clock"]
    assert all(x["time"] <= now for x in got)


def test_same_story_becomes_one():
    now = time.time()
    a = make_item("Infosys wins $500 million deal from European bank", "https://a/1", "Mint", "Newspaper", now)
    b = make_item("Infosys wins deal worth $500 million from bank", "https://b/1", "CNBC", "TV channel", now - 500)
    c = make_item("Gold price falls to three month low", "https://c/1", "CNBC", "TV channel", now - 600)
    g = group_same_story([a, b, c])
    assert len(g) == 2 and g[0]["also"] == [{"source": "CNBC", "link": "https://b/1"}]


async def test_one_broken_newspaper_does_not_stop_the_rest():
    def answer(req):
        if "livemint" in req.url.host:
            return httpx.Response(500)
        if "economictimes" in req.url.host:
            return httpx.Response(200, text="<html>not a feed</html>")
        return httpx.Response(200, content=rss([(f"Stock market story from {req.url.host} {req.url.path}", f"https://{req.url.host}/1{req.url.path}", time.time())]))
    n = News(httpx.AsyncClient(transport=httpx.MockTransport(answer)))
    assert await n.refresh() > 5
    assert n.health["Mint"]["ok"] is False and n.health["Economic Times"]["ok"] is False and n.health["BBC"]["ok"] is True
    assert await n.refresh() == 0  # the same news is not added twice
