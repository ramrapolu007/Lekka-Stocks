"""The learning part.

Lekka answers two questions about the next 5 trading days:

1. RANGE  "Between which two prices will it probably stay?"
          Goal: right 8 times out of 10. This works well, because calm stocks
          tend to stay calm and jumpy stocks tend to stay jumpy.
2. LEAN   "Will it do better or worse than most other companies?"
          This is very hard. The honest score is only a little above a coin toss,
          so the website shows a lean only for the strongest cases and always
          prints the real score next to it.

How it learns from its own mistakes:
* RANGE: when too many prices fall outside the range, the range gets wider; when
  too few do, it gets narrower (adaptive conformal prediction).
* LEAN: five "experts" vote. Experts that were right lately get a bigger vote.
"""
from __future__ import annotations

import warnings
from dataclasses import dataclass, field

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from .features import CLUES, FAMILY, HORIZON, PLAIN

OWN = [c for c in CLUES if not c.startswith("m_") and c != "breadth"]
SWING = ["vol5", "vol21", "vol63", "m_vol"]
EXPERTS = ["simple_maths", "decision_trees", "neural_network", "long_trend", "bounce_back"]
EXPERT_NAMES = {
    "simple_maths": "Simple maths (logistic regression)",
    "decision_trees": "Decision trees (gradient boosting)",
    "neural_network": "Neural network (deep learning)",
    "long_trend": "Rule: past winners keep winning",
    "bounce_back": "Rule: what fell fast bounces back",
}
MISS_GOAL = 0.20       # 2 out of 10 prices may land outside the range
WIDEN_SPEED = 0.03     # how fast the range reacts to its own misses
VOTE_SPEED = 25.0      # how strongly recent results change the votes
VOTE_MEMORY = 250      # look at about one year of results when setting votes
CLEAR = 0.30           # show a lean only for the top 20% and bottom 20%


def ranked(p: pd.DataFrame) -> pd.DataFrame:
    """Compare every clue with the other companies of the same market and day (-0.5 to 0.5)."""
    return p.groupby([p.market, p.date])[OWN].rank(pct=True).sub(0.5).fillna(0.0)


def beat_most(p: pd.DataFrame) -> pd.Series:
    """How much better than the middle company it did over the next 5 days."""
    return p.future - p.groupby([p.market, p.date]).future.transform("median")


def day_rank(p: pd.DataFrame, score: np.ndarray) -> np.ndarray:
    s = pd.Series(np.asarray(score, float), index=p.index)
    return s.groupby([p.market, p.date]).rank(pct=True).sub(0.5).to_numpy()


@dataclass
class Brain:
    """Everything that was learned from the past."""
    maths: object = None
    trees: object = None
    net: object = None
    swing: object = None
    lo: float = -1.2
    hi: float = 1.3
    votes: dict = field(default_factory=lambda: {e: 1 / len(EXPERTS) for e in EXPERTS})
    widen: dict = field(default_factory=dict)
    trained_to: str = ""
    rows: int = 0

    def size(self, p: pd.DataFrame) -> np.ndarray:
        """Expected size of a normal 5-day move."""
        base = p[SWING].to_numpy() * np.sqrt(HORIZON)
        floor = 0.35 * p["vol63"].to_numpy() * np.sqrt(HORIZON)
        return np.maximum(self.swing.predict(base), np.maximum(floor, 1e-4))

    def expert_scores(self, p: pd.DataFrame, r: pd.DataFrame) -> dict[str, np.ndarray]:
        x = r.to_numpy()
        return {
            "simple_maths": self.maths.predict_proba(x)[:, 1],
            "decision_trees": self.trees.predict_proba(x)[:, 1],
            "neural_network": self.net.predict_proba(x)[:, 1],
            "long_trend": r["mom12"].to_numpy(),
            "bounce_back": -r["r5"].to_numpy(),
        }


def train(p: pd.DataFrame, step: int = 3) -> Brain:
    """Learn from rows whose 5-day result is already known."""
    p = p[p.future.notna()]
    days = np.sort(p.date.unique())[::-1][::step]  # neighbours overlap, so use every 3rd day
    p = p[p.date.isin(days)]
    if len(p) < 500:
        raise ValueError(f"Not enough price history to learn from ({len(p)} rows)")
    r, y = ranked(p), (beat_most(p) > 0).astype(int).to_numpy()
    x = r.to_numpy()
    b = Brain(trained_to=str(pd.Timestamp(p.date.max()).date()), rows=len(p))
    leaf = max(20, min(600, len(p) // 60))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        b.maths = make_pipeline(StandardScaler(), LogisticRegression(C=0.01)).fit(x, y)
        b.trees = HistGradientBoostingClassifier(max_iter=80, learning_rate=0.04, max_leaf_nodes=8,
                                                 min_samples_leaf=leaf, l2_regularization=10,
                                                 random_state=1).fit(x, y)
        b.net = make_pipeline(StandardScaler(), MLPClassifier(
            (32, 16), alpha=3.0, batch_size=min(512, len(p) // 4), early_stopping=True,
            max_iter=25, random_state=1)).fit(x, y)
    move = p.future.abs().to_numpy()
    cap = np.quantile(move, 0.995)
    b.swing = LinearRegression(positive=True).fit(p[SWING].to_numpy() * np.sqrt(HORIZON), np.minimum(move, cap))
    z = p.future.to_numpy() / b.size(p)
    b.lo, b.hi = np.quantile(z, MISS_GOAL / 2), np.quantile(z, 1 - MISS_GOAL / 2)
    return b


def set_votes(history: pd.DataFrame) -> dict[str, float]:
    """Give a bigger vote to experts that were right during the last year of results."""
    if history.empty:
        return {e: 1 / len(EXPERTS) for e in EXPERTS}
    recent = history[history.date.isin(np.sort(history.date.unique())[-VOTE_MEMORY:])]
    sign = np.where(recent.beat > 0, 1, -1)
    edge = np.array([(recent[e].to_numpy() * sign).mean() for e in EXPERTS])
    w = np.exp(VOTE_SPEED * (edge - edge.max()))
    w = 0.1 / len(EXPERTS) + 0.9 * w / w.sum()  # nobody is ever fully ignored
    return dict(zip(EXPERTS, (w / w.sum()).round(4).tolist()))


def adapt_width(p: pd.DataFrame, z: np.ndarray, lo: float, hi: float, start: dict[str, float]):
    """Walk day by day. Widen or narrow the range using only results already known that day."""
    width = np.empty(len(p))
    k_now = dict(start)
    pos = {k: np.asarray(v) for k, v in p.groupby(["market", "date"]).indices.items()}
    order = sorted(pos)
    waiting: dict[str, list] = {}
    for market, day in order:
        k = k_now.get(market, 1.0)
        q = waiting.setdefault(market, [])
        if len(q) >= HORIZON:  # the guess made 5 days ago can be checked today
            missed = q.pop(0)
            if missed is not None:
                k = float(np.clip(k * np.exp(WIDEN_SPEED * (missed - MISS_GOAL)), 0.5, 2.5))
                k_now[market] = k
        idx = pos[(market, day)]
        width[idx] = k
        zi = z[idx]
        zi = zi[~np.isnan(zi)]
        q.append(float(np.mean((zi < lo * k) | (zi > hi * k))) if len(zi) else None)
    return width, k_now


def exam(p: pd.DataFrame, start: str, fold_days: int = 126, say=lambda *_: None) -> tuple[pd.DataFrame, dict, dict]:
    """The practice exam (walk-forward test).

    Learn from the past, guess the next 6 months, check, move forward, repeat.
    The model never sees a day before it has to guess it.
    """
    days = np.sort(p.date.unique())
    first = int(np.searchsorted(days, np.datetime64(start)))
    done, history, widen = [], pd.DataFrame(), {}
    for a in range(first, len(days), fold_days):
        end = days[a + fold_days] if a + fold_days < len(days) else days[-1] + np.timedelta64(1, "D")
        test = p[(p.date >= days[a]) & (p.date < end)].reset_index(drop=True)
        # stop HORIZON days early so no training answer reaches into the test period
        past = p[p.date < days[max(a - HORIZON, 0)]]
        if past.date.nunique() < 250 or test.empty:
            continue
        b = train(past)
        votes = set_votes(history)
        r = ranked(test)
        s = b.expert_scores(test, r)
        o = test[["date", "symbol", "market", "future", "close", "vol21", "m_r21"]].copy()
        for e in EXPERTS:
            o[e] = day_rank(test, s[e])
        o["strength"] = day_rank(test, sum(votes[e] * o[e] for e in EXPERTS))
        o["equal"] = day_rank(test, sum(o[e] for e in EXPERTS))
        o["beat"] = beat_most(test)
        size = b.size(test)
        z = test.future.to_numpy() / size
        o["width"], widen = adapt_width(test, z, b.lo, b.hi, widen)
        o["low"], o["high"] = b.lo * o.width * size, b.hi * o.width * size
        o["low_fixed"], o["high_fixed"] = b.lo * size, b.hi * size
        for e in EXPERTS:
            o[f"vote_{e}"] = votes[e]
        # The plain "up or down" question, kept as an honest side test
        ux = past[past.date.isin(np.sort(past.date.unique())[::-1][::3])]
        up = make_pipeline(StandardScaler(), LogisticRegression(C=0.01)).fit(ux[CLUES], ux.future > 0)
        o["up_guess"] = up.predict(test[CLUES])
        done.append(o)
        history = pd.concat([history, o[o.future.notna() & (o.date <= days[min(a + fold_days, len(days)) - 1 - HORIZON])]])
        say(f"  exam {str(days[a])[:10]}  learned from {b.rows} rows")
    if not done:
        raise ValueError("Not enough history for a practice exam")
    return pd.concat(done, ignore_index=True), set_votes(history), widen


def why(row: pd.Series, better: bool, coef: dict[str, float]) -> list[str]:
    """The two biggest reasons behind a lean, in plain words."""
    total: dict[str, float] = {}
    value: dict[str, float] = {}
    for c in OWN:
        push = coef[c] * row[c]
        fam = FAMILY[c]
        total[fam] = total.get(fam, 0) + push
        value[fam] = value.get(fam, 0) + (row[c] if fam != "place" else row[c] / 2)
    ok = [f for f, v in total.items() if (v > 0) == better]
    ok.sort(key=lambda f: -abs(total[f]))
    return [PLAIN[f][0 if value[f] >= 0 else 1] for f in ok[:2]]


def guess(b: Brain, p: pd.DataFrame) -> pd.DataFrame:
    """Guesses for the newest day of each company."""
    newest = p.groupby("market").date.transform("max")
    now = p[p.date == newest].reset_index(drop=True)
    r = ranked(now)
    s = b.expert_scores(now, r)
    votes = {e: day_rank(now, s[e]) for e in EXPERTS}
    now["strength"] = day_rank(now, sum(b.votes[e] * votes[e] for e in EXPERTS))
    size = b.size(now)
    k = now.market.map(lambda m: b.widen.get(m, 1.0)).to_numpy()
    now["low"] = now.close * (1 + b.lo * k * size)
    now["high"] = now.close * (1 + b.hi * k * size)
    now["lean"] = np.where(now.strength > CLEAR, "better", np.where(now.strength <= -CLEAR, "worse", "unclear"))
    std, lr = b.maths.steps[0][1], b.maths.steps[1][1]
    coef = dict(zip(OWN, lr.coef_[0] / std.scale_))
    now["why"] = [why(r.loc[i], now.strength[i] > 0, coef) for i in now.index]
    return now
