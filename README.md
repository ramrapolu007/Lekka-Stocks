# Lekka (లెక్క)

Share markets in simple words: live prices, headlines from many newspapers and TV channels, and honest computer guesses for the next 5 trading days, with their real score printed next to them.

## Start it on your computer

You need Python 3.13.

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn lekka.server:app --port 8000
```

Open http://localhost:8000. On the first start it downloads ten years of prices and learns from them. This takes a few minutes. The website works while it learns.

## Put it on GitHub

```bash
git init -b main
git add .
git commit -m "Lekka"
git remote add origin https://github.com/ramrapolu007/Lekka-Stocks.git
git push -u origin main
```

Then, in the repository on GitHub:

1. **Settings → Pages → Source: GitHub Actions**
2. **Actions → Update → Run workflow** (only the first time)

After that, GitHub works by itself:

| When | What happens |
|---|---|
| Every push | All tests run |
| Every working day after the Indian and the American market close | Checks old guesses, learns again, writes the results to `data/`, commits them |
| About every 30 minutes on working days | Fresh prices and news on your free GitHub Pages website |

If you also run Lekka on your own computer, it changes the same files in `data/`. Before `git pull`, run `git checkout data`. Or set `LEKKA_LEARN=0` on your computer and let GitHub do the learning.

## Where the prices come from

Prices of companies and indexes arrive through Yahoo's live stream and are sent to the browser every second (`/api/stream`). A full check of all prices runs every 15 seconds. Companies outside the list are asked for every 5 seconds while somebody looks at them (`/api/quotes`). The line of one day has a point every 5 minutes (`/api/today`), and new prices are added to it live. In the page, every price is made by `live()` in `web/js/app.js`, so all places change together.

## Nifty 50 and big money

The website follows all companies of the Nifty 50 and Nifty Next 50 (the Nifty 100), plus big American companies. When NSE changes the list in March and September, change `lekka/universe.py`.

FII (foreign funds) and DII (Indian funds) numbers come from the public table on [Quantsapp](https://www.quantsapp.com/fii-dii), at most once an hour, because NSE's website does not let servers read them. If that page changes or says no, the website keeps showing the last good numbers. For a business, use a licensed source: `lekka/flows.py` is the only file to change.

## The bell

The bell at the top right shows a red number when something important happens. It rings once for each thing: a company moves 3% or more in a day (again at 5%, 8%, 12%), a whole market moves 1% or more, a price leaves the range the computer expected, strong news, or new guesses. Change the limits in `lekka/alerts.py`.

## Two ways to run it

| | GitHub Pages (free) | Live server |
|---|---|---|
| Prices | Saved copy, about 30 minutes old | Changes are sent to the page every second |
| News | Saved copy | Asked every minute |
| Search | The companies in `lekka/universe.py` | Any company in the world |
| Start | The steps above | `uvicorn` or the `Dockerfile` on any host that runs Docker |

### Free live server on Render

`render.yaml` sets up a free live server: on render.com choose **New → Blueprint** and pick this repository. The free plan goes to sleep after 15 minutes without visitors and needs about one minute to wake up. While somebody has the page open it stays awake and prices change every second. GitHub does the daily learning, and the server looks for new results every 30 minutes. To put new code online, press **Manual Deploy** on Render, or connect your GitHub account there so that it happens after each push.

A bell can only ring while the server is awake.

## What it uses, and why

| Part | Tool | Why this one |
|---|---|---|
| Prices | Yahoo Finance's public pages and live stream (`yfinance`) | Free, no key, India, America, crypto, gold and world markets in one place |
| Backup prices | Free NSE and US day files on GitHub | Learning still works on days when Yahoo does not answer |
| News | RSS feeds of 15 newspapers, TV channels and websites | RSS is what newspapers publish for this purpose. We keep only headline, time and link |
| Good or bad news (NLP) | A money-news word reader in `tone.py` | Fast, and it can show which words made it decide |
| Server | FastAPI with server-sent events | One open line per visitor, only changed prices are sent, browsers reconnect by themselves |
| Learning | scikit-learn: logistic regression, gradient boosted trees, a neural network, and two simple rules | Different kinds of helpers make different mistakes. Runs on a free GitHub computer with no graphics card |
| Learning from mistakes | Adaptive conformal ranges, and votes that move to the helpers that were right | Both react to checked results only |
| Ask (RAG) | Every fact becomes a small card. TF-IDF and LSA find the best cards, the answer is built from them and shows them | Answers come from stored facts, so it does not make up numbers |
| Website | Plain HTML, CSS and JavaScript, no framework | No build step to break, loads fast on cheap phones |

Optional: set `ANTHROPIC_API_KEY` and Claude writes the "Ask" answers, still only from the cards.

## How good are the guesses?

Tested on 138 companies from January 2021 to December 2026. The model learned from the past, guessed the next 6 months, was checked, and moved on (walk-forward test). It never saw an answer before guessing.

| Question | Right | Compare with |
|---|---|---|
| Between which two prices will it be after 5 trading days? | **80.0%** (±0.9) | The goal is 80% |
| Will it do better or worse than most other companies? (strongest 40% of guesses) | **51.3%** (±0.9) | A coin toss is 50% |
| Will it go up or down? | 52.5% | Always saying "up" gives 53.2%, so Lekka does not show this guess |

- The range is useful. It tells you how big a normal move is.
- The lean is weak. After the cost of buying and selling, nobody should expect to earn from it.
- Learning from mistakes helped the range: the average monthly miss from the goal went from 3.9 to 3.6 points. Moving the votes between helpers did not help the lean.
- We could only test companies that are big today. Companies that failed are missing, so real life may be a little harder.

`data/ledger.csv` is the real record. Every guess is written there before its 5 days are over and is never changed. Git keeps the date of each one.

## What it does not do

- **It cannot make exchanges faster.** Prices move only while a market is open. Yahoo may send some prices late. For a guaranteed tick by tick NSE feed you need a broker or data vendor account. `set_quote()` in `lekka/state.py` is the one place where such a feed plugs in.
- **News does not change the guesses.** There is no free archive of old headlines with exact times, so this could not be tested honestly.
- **It does not read full articles or watch TV.** It reads the headlines that newspapers and channels publish.

## Before you open it to the public

- **India:** SEBI asks people who publish research or recommendations on shares to be registered as Research Analysts. Lekka shows guesses about companies. Ask a lawyer or a SEBI-registered person before you make it public or take money for it.
- **Data rules:** Yahoo and the newspapers have their own rules, and many allow only personal use. For a business you need a paid data licence.

## Where things are

```
lekka/universe.py   the companies we follow (add yours here)
lekka/yahoo.py      reads prices          lekka/history.py   ten years of day prices
lekka/news.py       reads newspapers      lekka/tone.py      good or bad news
lekka/features.py   clues from prices     lekka/model.py     learning and guessing
lekka/learn.py      the daily routine     lekka/rag.py       Ask Lekka
lekka/facts.py      numbers to sentences  lekka/state.py     everything in memory
lekka/flows.py      FII and DII           lekka/alerts.py    what rings the bell
lekka/export.py     free static website
lekka/server.py     live website
web/                what people see       data/              guesses, results and scores
```

Tests: `pip install -r requirements-dev.txt`, then `python -m pytest` and `npm test`.
