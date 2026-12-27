import json
import time

import httpx
import pytest
from fakes import FakeYahoo, series
from fastapi.testclient import TestClient

from lekka import facts, history, learn, rag
from lekka.news import News, make_item
from lekka.server import app, check_prices, take_results, visits
from lekka.state import State
from lekka.universe import INDEX_OF, STOCKS
from lekka.yahoo import Yahoo


@pytest.fixture(scope="module")
def site():
    history.FOLDER.mkdir(parents=True, exist_ok=True)
    prices = {s: series(i + 100, 900) for i, s in enumerate(list(STOCKS)[:36])}
    prices[INDEX_OF["IN"]] = series(1, 900)
    for s, d in prices.items():
        d.to_csv(history._file(s), index_label="date")
    learn.study(prices, say=lambda *_: None)
    fake = FakeYahoo()
    y = Yahoo(httpx.AsyncClient(transport=httpx.MockTransport(fake)), tries=1)
    st = State(y, News(httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(500)))))
    st.news.items = {x["id"]: x for x in [make_item("Reliance profit jumps", "https://a.in/1", "Mint", "Newspaper", time.time() - 50)]}
    st.news._tidy()
    app.state.st, app.state.quiet = st, True
    with TestClient(app) as c:
        c.st, c.fake = st, fake
        yield c


def test_pages_open(site):
    o = site.get("/api/overview.json").json()
    assert o["live"] is True and len(o["stocks"]) == 36 and o["score"]["range"] > 70
    assert site.get("/api/news.json").json()["stories"][0]["symbols"] == ["RELIANCE.NS"]
    assert site.get("/api/report.json").json()["exam"]["range"]["right"] > 70
    r = site.get("/")
    assert "Lekka" in r.text and "script-src" not in r.headers["content-security-policy"] and "default-src 'self'" in r.headers["content-security-policy"]
    assert "font-src 'self'" in r.headers["content-security-policy"] and site.get("/fonts/anek.woff2").status_code == 200
    d = site.get("/api/stock/TCS.NS.json").json()
    assert len(d["days"]) == len(d["closes"]) and d["guess"]["low"] < d["guess"]["high"] and len(d["story"]) >= 4


def test_nifty_part(site):
    n = site.get("/api/nifty.json").json()
    assert n["index"]["price"] > 0 and len(n["index"]["days"]) == len(n["index"]["closes"])
    assert "₹" not in json.dumps(n["index"])


def test_symbol_with_and_sign(site):
    assert site.get("/api/stock/M%26M.NS.json").json()["name"] == "Mahindra"


def test_any_company_in_the_world_gets_a_page_and_a_guess(site):
    assert any(x["symbol"] == "ZOHO.NS" for x in site.get("/api/search?q=zoho").json())
    d = site.get("/api/stock/ZOHO.NS.json").json()
    assert d["name"] == "ZOHO.NS Limited" and d["guess"]["low"] < d["guess"]["high"] and d["years"][-1]["year"] == "2026"
    assert site.get("/api/stock/NOPE.json").status_code == 404
    assert site.get("/api/stock/..%2f..%2fetc.json").status_code in (400, 404)
    assert site.get("/api/stock/<script>.json").status_code in (400, 404)


def test_newest_price_wins_and_only_changes_are_sent(site):
    st = site.st
    now = int(time.time()) + 100
    n, _ = st.news_since(0)
    assert st.set_quote("TCS.NS", {"price": 3000.0, "pct": 1.5, "time": now})
    assert not st.set_quote("TCS.NS", {"price": 1.0, "pct": 9, "time": now - 50})
    assert not st.set_quote("TCS.NS", {"price": 3000.0, "pct": 1.5, "time": now + 1})
    n2, rows = st.news_since(n)
    assert [r["s"] for r in rows] == ["TCS.NS"] and rows[0]["p"] == 3000.0
    assert st.news_since(n2)[1] == []
    row = next(r for r in site.get("/api/overview.json").json()["stocks"] if r["symbol"] == "TCS.NS")
    assert row["price"] == 3000.0 and row["day"] == 1.5


def test_a_new_day_forgets_yesterdays_high_and_low(site):
    st, t = site.st, int(time.time()) + 2000
    st.set_quote("WIPRO.NS", {"price": 100.0, "pct": 2.0, "time": t, "day_open": 98.0, "day_high": 101.0, "day_low": 97.0, "volume": 5000})
    st.set_quote("WIPRO.NS", {"price": 103.0, "pct": 5.0, "time": t + 1})
    q = st.quotes["WIPRO.NS"]
    assert q["day_high"] == 103.0 and q["day_low"] == 97.0 and q["volume"] == 5000 and round(q["chg"], 2) == 4.90
    st.set_quote("WIPRO.NS", {"price": 90.0, "pct": -1.0, "time": t + 86400})
    q = st.quotes["WIPRO.NS"]
    assert not {"day_open", "day_high", "day_low", "volume"} & set(q) and q["chg"] < 0


def test_live_price_of_any_company_and_the_line_of_today(site):
    visits.clear()
    a = site.get("/api/quotes?s=ZOHO.NS,TCS.NS,<bad>").json()
    assert {x["s"] for x in a} == {"ZOHO.NS", "TCS.NS"} and a[0]["p"] == 1228.8 and a[0]["cur"] == "INR"
    n = site.fake.calls
    site.get("/api/quotes?s=ZOHO.NS")
    assert site.fake.calls == n  # asked a moment ago, so Yahoo is left alone
    d = site.get("/api/today/^NSEI.json").json()
    assert len(d["times"]) == len(d["closes"]) and d["start"] <= d["times"][0] and d["times"][-1] <= d["end"] and d["prev"] > 0
    assert site.get("/api/today/NOPE.json").status_code == 404
    row = site.get("/api/overview.json").json()["stocks"][0]
    assert row["day_low"] <= row["price"] <= row["day_high"] and row["volume"] > 0


def test_market_close_is_seen_even_with_an_older_time(site):
    st, t = site.st, int(time.time()) + 900
    st.set_quote("INFY.NS", {"price": 50.0, "pct": 1, "time": t, "open": True})
    n = st.count
    st.set_quote("INFY.NS", {"price": 49.0, "pct": 0.5, "time": t - 30, "open": False})
    assert st.quotes["INFY.NS"]["open"] is False and st.quotes["INFY.NS"]["price"] == 50.0
    assert st.news_since(n)[1][0]["o"] is False


async def test_takes_newer_results_from_github_and_ignores_old_or_broken_ones(site):
    st, was = site.st, site.st.predictions
    made, broken = {"at": "2020-01-01T00:00:00+00:00"}, {"yes": False}

    def answer(req):
        name = req.url.path.rsplit("/", 1)[1]
        if name == "predictions.json":
            return httpx.Response(200, json={**was, "made_at": made["at"]})
        if name == "report.json" and broken["yes"]:
            return httpx.Response(200, text="<html>oops")
        return httpx.Response(200, content=(learn.config.DATA / name).read_bytes() if name != "profits.json" else b"{}")
    http = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    assert await take_results(st, http) is False and st.predictions == was
    made["at"], broken["yes"] = "2099-01-01T00:00:00+00:00", True
    with pytest.raises(ValueError):
        await take_results(st, http)
    assert learn.load_json("predictions.json", {})["made_at"] == was["made_at"]
    broken["yes"] = False
    assert await take_results(st, http) is True and st.predictions["made_at"] == made["at"]
    learn.save_json("predictions.json", was)
    st.reload()


async def test_yahoo_down_keeps_the_old_prices():
    fake = FakeYahoo()
    st = State(Yahoo(httpx.AsyncClient(transport=httpx.MockTransport(fake)), tries=1))
    await check_prices(st)
    before = dict(st.quotes)
    fake.fail = True
    with pytest.raises(ConnectionError):
        await check_prices(st)
    assert st.quotes == before and len(before) >= 90
    calls = fake.calls
    with pytest.raises(ConnectionError):
        await check_prices(st)
    assert fake.calls == calls  # told to slow down, so we really do


@pytest.mark.parametrize("q,part", [
    ("what is nifty 50", "50 big companies"), ("which companies went up this week", "Biggest rises in one week"),
    ("who lost the most this year", "Biggest falls in one year"), ("tell me about reliance", "One share of Reliance"),
    ("how is nifty today", "Nifty 50 is at"), ("what is fii and dii", "Indian funds: mutual funds"),
    ("best stock to buy tomorrow", "Nobody can know"), ("how accurate are you", "coin toss"), ("zzz qqq", "Lekka has nothing")])
def test_ask(site, q, part):
    visits.clear()
    a = site.post("/api/ask", json={"q": q}).json()
    assert part in " ".join(a["lines"]), a


def test_ask_limits(site):
    visits.clear()
    assert site.post("/api/ask", json={"q": "x" * 301}).status_code == 422
    assert [site.post("/api/ask", json={"q": "what is ipo"}).status_code for _ in range(16)][-1] == 429
    visits.clear()


async def test_ai_answer_is_optional(monkeypatch):
    plain = {"lines": ["TCS costs 10."], "sources": [], "written_by": "Lekka"}
    seen = {}

    def answer(req):
        seen.update(json.loads(req.content), key=req.headers["x-api-key"])
        return httpx.Response(200, json={"content": [{"type": "text", "text": "TCS costs ten."}]})
    http = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    assert await rag.ai_answer("q", [], plain, http) is None
    monkeypatch.setattr("lekka.config.AI_KEY", "test-key")
    a = await rag.ai_answer("tcs?", [], plain, http)
    assert a["lines"] == ["TCS costs ten."] and "TCS costs 10." in seen["messages"][0]["content"]
    broken = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(500)))
    assert await rag.ai_answer("tcs?", [], plain, broken) is None


def test_money():
    assert facts.money(123456.7, "INR") == "₹1,23,457" and facts.money(1228.8, "INR") == "₹1,229"
    assert facts.money(182.13, "INR") == "₹182.13" and facts.money(999.7, "INR") == "₹1,000" and facts.money(345.67, "USD") == "$345.67"
    assert facts.big_money(8.0775e11, "INR") == "₹80,775 crore" and facts.big_money(-2.3919e10, "INR") == "-₹2,392 crore"
