import os
import sys
import tempfile
from pathlib import Path

# tests never touch the real data folder and never use the internet
_tmp = Path(tempfile.mkdtemp())
os.environ.update(LEKKA_DATA=str(_tmp / "data"), LEKKA_CACHE=str(_tmp / "cache"), LEKKA_EXAM_START="2025-10-01", LEKKA_LEARN="0")
os.environ.pop("ANTHROPIC_API_KEY", None)
sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parent.parent)]
