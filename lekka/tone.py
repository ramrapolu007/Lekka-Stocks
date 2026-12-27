"""Reads a headline and decides: good news, bad news, or neither (simple NLP).

It is a word-list reader made for money news. It understands turns such as
"loss narrows" (good) and "fails to rise" (bad), and it can always show WHICH
words made it decide, so nobody has to trust it blindly.
"""
import re

GOOD = {
    3: "soar soars soared surge surges surged skyrocket skyrockets blockbuster multibagger",
    2: """beat beats jump jumps jumped rally rallies rallied gain gains gained rise rises rose climb climbs climbed
          win wins won bags bagged upgrade upgrades upgraded record outperform outperforms profit profitable boost
          boosts boosted strong stronger robust recover recovers recovery rebound rebounds rebounded approve approves
          approved approval bullish optimism truce growth grew grow grows expands expansion""",
    1: "higher buy buys buyback dividend bonus partnership positive growing green order",
}
BAD = {
    3: "crash crashes crashed plunge plunges plunged tank tanks tanked bankrupt bankruptcy fraud scam collapse collapses collapsed bloodbath",
    2: """fall falls fell drop drops dropped slump slumps slumped slide slides slid sink sinks sank tumble tumbles
          tumbled lose loses lost loss losses miss misses missed downgrade downgrades downgraded weak weaker decline
          declines declined probe penalty fine fined lawsuit sue sues sued ban banned bans layoff layoffs default
          defaults bearish fear fears selloff recall recalls strike halt halts war disrupt crisis""",
    1: "lower cut cuts warn warns warning concern concerns risk risks delay delays delayed red sell sells selling pressure cautious volatile",
}
WORDS = {w: v for v, s in GOOD.items() for w in s.split()} | {w: -v for v, s in BAD.items() for w in s.split()}
NOT = {"not", "no", "never", "without", "fails", "fail", "failed", "unlikely", "denies", "deny"}
SHRINK = {"narrow", "narrows", "narrowed", "shrink", "shrinks", "ease", "eases", "eased", "easing", "trims",
          "trimmed", "reduces", "reduced", "recoups", "erases", "reverses", "pares"}
BADTHING = {"loss", "losses", "fear", "fears", "concern", "concerns", "pressure", "risk", "risks", "crisis", "debt", "inflation", "unemployment"}
RISE = {"rise", "rises", "rose", "jump", "jumps", "jumped", "surge", "surges", "surged", "climb", "climbs", "grew", "grow", "grows", "soar", "soars", "strong", "growing", "higher"}
NEUTRAL = ("record date", "stop loss", "stop-loss", "profit booking", "high court", "stocks to buy", "buy or sell",
           "rate cut", "rate cuts", "52-week", "all you need", "stock market holiday", "loss of life", "how to")
WORD = re.compile(r"[a-z][a-z'&-]*")


def read_tone(text: str) -> dict:
    t = text.lower().replace("’", "'")
    for n in NEUTRAL:
        t = t.replace(n, " _ ")
    if "rate cut" in text.lower():
        t += " boost"  # cheaper loans are normally good for shares
    # "up 3%" is good and "down 3%" is bad, but "scale up" and "raise up to" say nothing
    t = re.sub(r"\bup (?:by )?[\d.]+ ?%", " rises ", t)
    t = re.sub(r"\bdown (?:by )?[\d.]+ ?%", " falls ", t)
    tokens = WORD.findall(t)
    total, seen = 0.0, []
    for i, w in enumerate(tokens):
        v = WORDS.get(w, 0)
        if not v:
            continue
        near = tokens[max(0, i - 3):i]
        after = tokens[i + 1:i + 3]
        if w in BADTHING and (SHRINK & set(near + after) or {"cut", "cuts"} & set(near)):
            v = 2
        elif w in ("cut", "cuts") and BADTHING & set(after):
            continue
        elif v > 0 and w in RISE and BADTHING & set(near):
            v = -v  # "debt may rise" is bad news
        elif NOT & set(near):
            v = -v * 0.8
        total += v
        seen.append(w)
    s = max(-1.0, min(1.0, total / 4))
    label = "good" if s >= 0.25 else "bad" if s <= -0.25 else "neutral"
    return {"tone": label, "score": round(s, 2), "words": list(dict.fromkeys(seen))[:4]}
