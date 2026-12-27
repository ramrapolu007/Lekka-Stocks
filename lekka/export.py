"""Make a website of plain files that any free host can show (GitHub Pages):

    python -m lekka.export site

It shows the prices and news of the moment it was made. Second-by-second prices
need the live server (lekka.server).
"""
from __future__ import annotations

import asyncio
import json
import logging
import shutil
import sys
from pathlib import Path

import httpx

from . import config, history
from .server import check_prices
from .state import State


def write(path: Path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), "utf-8")


async def export(out: Path, online: bool = True, st: State | None = None) -> int:
    st = st or State()
    if online:
        st.prices.update(await history.load_all(st.yahoo, max_age=6 * 3600))
        for name, job in (("prices", check_prices(st)), ("news", st.news.refresh()), ("big money", st.refresh_flows(st.news.http))):
            try:
                await job
            except (ConnectionError, ValueError, httpx.HTTPError) as e:
                logging.warning("%s: %s", name, e)
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(config.WEB, out)
    page = st.overview(live=False)
    write(out / "api/overview.json", page)
    write(out / "api/nifty.json", st.nifty())
    write(out / "api/news.json", st.news_page())
    write(out / "api/report.json", st.report)
    write(out / "api/alerts.json", st.saved_alerts())
    write(out / "api/cards.json", st.cards())
    for r in page["stocks"]:
        write(out / f"api/stock/{r['symbol']}.json", await st.stock(r["symbol"]))
    await st.close()
    return len(page["stocks"])


if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING, format="%(name)s: %(message)s")
    target = Path(sys.argv[1] if len(sys.argv) > 1 else "site")
    n = asyncio.run(export(target, online="--offline" not in sys.argv))
    print(f"Wrote {target}/ with {n} companies")
