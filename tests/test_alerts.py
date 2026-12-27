import time

from lekka.alerts import Alerts
from lekka.news import make_item

G = {"date": "2026-12-23", "low": 95.0, "high": 105.0}


def test_rings_once_per_level_not_every_second():
    a, t = Alerts(save=False), 1798106887
    for p in (1.0, 2.9, 3.1, 3.3, 3.0, 4.9, 5.2, 4.0, 5.3):
        a.price("TCS.NS", {"price": 100 + p, "pct": p, "time": t})
    assert a.count == 2 and len(a.newest()) == 1 and a.newest()[0]["title"] == "TCS is up 5.2%"
    a.price("TCS.NS", {"price": 96, "pct": -4, "time": t})
    assert a.count == 3 and a.newest()[0]["mood"] in ("good", "bad")


def test_markets_and_range():
    a, t = Alerts(save=False), 1798106887
    a.price("^NSEI", {"price": 25280.4, "pct": -0.96, "time": t})
    a.price("BTC-USD", {"price": 50000, "pct": 3.0, "time": t})
    assert a.count == 0
    a.price("^NSEI", {"price": 25200, "pct": -1.2, "time": t})
    a.price("SBIN.NS", {"price": 104, "pct": 1, "time": t}, G)
    assert a.count == 1
    a.price("SBIN.NS", {"price": 106, "pct": 1.5, "time": t}, G)
    a.price("SBIN.NS", {"price": 107, "pct": 1.6, "time": t}, G)
    assert a.count == 2 and "above the expected range" in a.newest()[0]["title"] + a.newest()[1]["title"]


def test_only_strong_and_fresh_news():
    now = time.time()
    mk = lambda t, w=now, also=(): {**make_item(t, f"https://a.in/{t}", "Mint", "Newspaper", w), "also": list(also)}
    a = Alerts(save=False)
    a.news([mk("Infosys to meet on Friday"), mk("Infosys shares crash after fraud probe", now - 9 * 3600)])
    assert a.count == 0
    a.news([mk("Infosys shares crash after fraud probe"), mk("Board changes at a bank", also=[{"source": "A"}, {"source": "B"}])] * 2)
    assert a.count == 2


def test_remembers_after_a_restart():
    a = Alerts()
    a.price("ITC.NS", {"price": 1, "pct": 9, "time": 1798106887})
    b = Alerts()
    b.price("ITC.NS", {"price": 1, "pct": 9.1, "time": 1798106888})
    assert b.count == 0 and any("ITC" in x["title"] for x in b.newest())
