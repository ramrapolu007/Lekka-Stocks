import datetime as dt

import httpx
import pytest

from lekka import flows

ROW = "<tr><th scope='row'>{}</th>" + "<td>{}</td>" * 6 + "<td>25,309.80 −0.75%</td></tr>"
GOOD = ROW.format("24 Dec 2026", "7,177", "9,032", "−1,855", "14,493", "12,282", "+2,211")
PAGE = ("<table><tr><th>Latest session<span>24 Dec 2026</span></th><td>−1,855</td><td>+2,211</td></tr>" + GOOD
        + ROW.format("23 Dec 2026", "10,368", "10,354", "+14.3", "12,905", "12,745", "+161")
        + ROW.format("22 Dec 2026", "100", "50", "+900", "10", "5", "+5")      # sums do not fit
        + ROW.format("21 Dec 2026", "—", "50", "+900", "10", "5", "+5")        # a number is missing
        + ROW.format("1 Jan 2030", "100", "50", "+50", "10", "5", "+5") + "</table>")
TODAY = dt.date(2026, 12, 27)


def test_reads_good_rows_and_drops_bad_ones():
    r = flows.parse(PAGE, TODAY)
    assert [x["date"] for x in r] == ["2026-12-24", "2026-12-23"]
    assert r[0] == {"date": "2026-12-24", "fii_buy": 7177, "fii_sell": 9032, "fii": -1855, "dii_buy": 14493, "dii_sell": 12282, "dii": 2211}
    assert "foreign funds (FII) sold more than they bought, by ₹1,855 crore" in flows.say(r)


def web(robots, page=PAGE, code=200):
    return httpx.AsyncClient(transport=httpx.MockTransport(
        lambda q: httpx.Response(200, text=robots) if q.url.path == "/robots.txt" else httpx.Response(code, text=page)))


async def test_keeps_old_days_and_obeys_robots(monkeypatch):
    old = [{"date": "2026-12-10", "fii": 1.0, "dii": 1.0}]
    monkeypatch.setattr(flows, "parse", lambda p, t=None, f=flows.parse: f(p, TODAY))
    got = await flows.refresh(web("User-agent: badbot\nDisallow: /"), old)
    assert [x["date"] for x in got] == ["2026-12-24", "2026-12-23", "2026-12-10"] and flows.load() == got
    with pytest.raises(ConnectionError):
        await flows.refresh(web("User-agent: *\nDisallow: /fii-dii"), old)
    with pytest.raises(ValueError):
        await flows.refresh(web("", "<html>nothing</html>"), old)
    with pytest.raises(httpx.HTTPStatusError):
        await flows.refresh(web("", code=403), old)
