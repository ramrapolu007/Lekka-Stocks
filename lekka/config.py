"""Settings. Every setting can be changed with an environment variable (see .env.example)."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.getenv("LEKKA_DATA", ROOT / "data"))      # small files, saved in Git
CACHE = Path(os.getenv("LEKKA_CACHE", ROOT / "cache"))   # big files, never saved in Git
WEB = ROOT / "web"

# "auto": Yahoo first, free GitHub price files if Yahoo fails. "github": only the GitHub files.
PRICE_SOURCE = os.getenv("LEKKA_PRICES", "auto")
QUOTE_SECONDS = float(os.getenv("LEKKA_QUOTE_SECONDS", "15"))   # full price check, besides the live stream
NEWS_SECONDS = float(os.getenv("LEKKA_NEWS_SECONDS", "60"))
LEARN = os.getenv("LEKKA_LEARN", "1") == "1"                    # let the server retrain itself every day
# When this server does not learn by itself, it takes the newest results from here (GitHub learns every day)
RESULTS = os.getenv("LEKKA_RESULTS", "https://raw.githubusercontent.com/ramrapolu007/Lekka-Stocks/main/data/")
EXAM_START = os.getenv("LEKKA_EXAM_START", "2021-01-01")
GOOGLE_NEWS = os.getenv("LEKKA_GOOGLE_NEWS", "0") == "1"        # personal, non-commercial use only
AI_KEY = os.getenv("ANTHROPIC_API_KEY", "")                     # optional: nicer answers in "Ask"
AI_MODEL = os.getenv("LEKKA_AI_MODEL", "claude-haiku-5-5")

for _d in (DATA, CACHE):
    _d.mkdir(parents=True, exist_ok=True)
