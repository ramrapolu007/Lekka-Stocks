import numpy as np
import pandas as pd
import pytest
from fakes import series

from lekka import history, learn, model
from lekka.features import CLUES, HORIZON, panel


@pytest.fixture(scope="module")
def prices():
    return {f"S{i}": series(i) for i in range(12)}


def test_clues_never_look_into_the_future(prices):
    """Change every price after a day. No clue up to that day may move."""
    cut = prices["S0"].index[-40]
    other = {}
    for s, d in prices.items():
        d = d.copy()
        d.loc[d.index > cut, ["open", "high", "low", "close"]] *= 1.7
        d.loc[d.index > cut, "volume"] *= 9
        other[s] = d
    a, b = panel(prices, prices["S1"]), panel(other, other["S1"])
    a, b = a[a.date <= cut].reset_index(drop=True), b[b.date <= cut].reset_index(drop=True)
    assert len(a) > 1000
    pd.testing.assert_frame_equal(a[["date", "symbol", *CLUES]], b[["date", "symbol", *CLUES]])


def test_future_column_is_the_real_move(prices):
    p = panel(prices)
    d = prices["S3"].close
    row = p[(p.symbol == "S3") & (p.date == d.index[-30])].iloc[0]
    assert row.future == pytest.approx(d.iloc[-30 + HORIZON] / d.iloc[-30] - 1, rel=1e-6)
    assert p[p.date == d.index[-1]].future.isna().all()


def test_range_width_uses_only_known_results():
    days = pd.bdate_range("2025-01-01", periods=60)
    p = pd.DataFrame({"market": "IN", "date": np.repeat(days, 10)})
    z = np.random.default_rng(1).normal(size=600)
    w1, _ = model.adapt_width(p, z, -1.28, 1.28, {})
    z2 = z.copy()
    z2[300:] = 50.0  # disaster from day 30 on
    w2, k = model.adapt_width(p, z2, -1.28, 1.28, {})
    assert np.array_equal(w1[: 10 * (30 + HORIZON)], w2[: 10 * (30 + HORIZON)])  # cannot react before the results are in
    assert w2[-1] > w1[-1] * 1.5 and k["IN"] > 1.5  # and then it does get wider


def test_votes_move_to_the_better_helper():
    n = 4000
    r = np.random.default_rng(2)
    beat = r.normal(size=n)
    h = pd.DataFrame({"date": np.repeat(pd.bdate_range("2025-01-01", periods=n // 10), 10), "beat": beat,
                      **{e: r.uniform(-.5, .5, n) for e in model.EXPERTS}})
    h["bounce_back"] = np.where(r.random(n) < 0.6, np.sign(beat), -np.sign(beat)) * 0.4
    v = model.set_votes(h)
    assert max(v, key=v.get) == "bounce_back" and sum(v.values()) == pytest.approx(1, abs=0.001) and min(v.values()) > 0


def test_old_guess_is_checked_after_five_days_and_survives_a_split():
    d = series(5)
    day = d.index[-HORIZON - 1]
    start, end = d.close.iloc[-HORIZON - 1], d.close.iloc[-1]
    row = dict.fromkeys(learn.COLUMNS) | {"made_on": str(day.date()), "symbol": "A.NS", "market": "IN", "price": start,
                                          "low": start * 0.5, "high": start * 1.5, "lean": "better", "strength": 0.4}
    led = pd.DataFrame([row, row | {"symbol": "B.NS", "lean": "worse", "low": start * 1.9, "high": start * 2}])
    split = d.copy()
    split[["open", "high", "low", "close"]] /= 10  # the company split its shares 10 to 1
    out = learn.check_old(led, {"A.NS": split, "B.NS": d})
    assert list(out.inside) == [1, 0]
    assert out.end_price[0] == pytest.approx(end, rel=1e-4)
    early = learn.check_old(led.assign(made_on=str(d.index[-3].date())), {"A.NS": d, "B.NS": d})
    assert early.checked_on.isna().all()


def test_a_guess_is_written_once_and_never_changed():
    now = pd.DataFrame([{"date": pd.Timestamp("2026-12-24"), "symbol": "A.NS", "market": "IN", "close": 10.0, "low": 9.0, "high": 11.0, "lean": "better", "strength": .4}])
    led = learn.add_new(pd.DataFrame(columns=learn.COLUMNS), now)
    again = learn.add_new(led, now.assign(low=1.0))
    assert len(again) == 1 and again.low[0] == 9.0


def test_split_in_new_prices_forces_a_full_download():
    d = series(3)
    new = d.iloc[-60:].copy()
    assert len(history.merge(d.iloc[:-5], new)) == len(d)
    assert history.merge(d.iloc[:-5], new / 2) is None


def test_whole_learning_run_with_random_prices_shows_no_magic():
    """Prices here are pure luck, so an honest exam must find about 50% and 80%."""
    from lekka.universe import INDEX_OF, STOCKS
    prices = {s: series(i + 100, 900) for i, s in enumerate(list(STOCKS)[:30])}
    prices[INDEX_OF["IN"]] = series(1, 900)
    rep = learn.study(prices, say=lambda *_: None)
    e = rep["exam"]
    assert 74 < e["range"]["right"] < 86
    assert 42 < e["lean"]["right"] < 58
    assert rep["live"]["made"] == 30 and rep["live"]["checked"] == 0
    p = learn.load_json("predictions.json", {})["items"]
    assert len(p) == 30 and all(x["low"] < x["price"] < x["high"] for x in p.values())
