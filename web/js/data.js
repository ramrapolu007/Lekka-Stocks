// Gets the data. Works in two ways with the same files:
//  * live server   -> prices arrive every second through /api/stream
//  * plain files   -> a saved copy (GitHub Pages)
import { pct, money } from './util.js';

export const store = { overview: null, news: null, report: null, rows: new Map(), extra: new Map() };
// The newest price of anything: a company, an index, or a company somebody just searched for.
export const quote = (sym) => store.rows.get(sym) ?? store.board?.get(sym) ?? store.extra.get(sym);
const listeners = {};
export const on = (name, fn) => (listeners[name] ??= []).push(fn);
const tell = (name, x) => (listeners[name] || []).forEach((f) => f(x));

async function get(path) {
  const r = await fetch(`api/${path}`);
  if (!r.ok) {
    let why = '';
    try { why = (await r.json()).detail; } catch { /* no message in the answer */ }
    const e = new Error(typeof why === 'string' && why ? why : 'This did not load. Try again in a minute.');
    e.status = r.status;
    throw e;
  }
  return r.json();
}

export async function loadOverview() {
  const o = await get('overview.json');
  store.overview = o;
  store.rows = new Map(o.stocks.map((r) => [r.symbol, r]));
  store.board = new Map(o.board.map((b) => [b.symbol, Object.assign(b, { currency: '' })]));
  tell('overview', o);
  return o;
}
export const loadNews = async () => { store.news = await get('news.json'); tell('news', store.news); return store.news; };
export const loadNifty = () => get('nifty.json');
export const loadToday = (sym) => get(`today/${encodeURIComponent(sym)}.json`);
export const loadAlerts = () => get('alerts.json');
export const loadReport = async () => { store.report = await get('report.json'); return store.report; };
export const loadStock = (sym) => get(`stock/${encodeURIComponent(sym)}.json`);

function put(r, q) {
  Object.assign(r, { price: q.p, day: q.d, open: q.o, time: q.t, chg: q.c ?? r.chg, day_open: q.op ?? r.day_open, day_high: q.h ?? r.day_high, day_low: q.l ?? r.day_low, volume: q.v ?? r.volume });
  if (r.high && q.p > r.high) r.high = q.p;
  if (r.low && q.p < r.low) r.low = q.p;
}
// Companies outside our list are not in the live stream, so their prices are asked for.
export async function askPrices(symbols) {
  const want = symbols.filter((x) => !store.rows.has(x) && !store.board.has(x)).slice(0, 12);
  if (!want.length || !store.overview.live) return;
  const r = await fetch(`api/quotes?s=${want.map(encodeURIComponent).join(',')}`);
  if (!r.ok) return;
  const got = await r.json();
  for (const q of got) { const x = store.extra.get(q.s) ?? { symbol: q.s, currency: q.cur }; put(x, q); store.extra.set(q.s, x); }
  tell('prices', got);
}

export function goLive() {
  if (!store.overview?.live || !window.EventSource) return;
  const es = new EventSource('api/stream');
  es.addEventListener('prices', (e) => {
    const changed = JSON.parse(e.data);
    for (const q of changed) {
      const r = quote(q.s);
      if (r) put(r, q);
    }
    store.overview.price_at = Math.floor(Date.now() / 1000);
    tell('prices', changed);
  });
  es.addEventListener('beat', (e) => {
    store.overview.price_at = JSON.parse(e.data).price_at ?? store.overview.price_at;
    tell('link', true);
  });
  es.addEventListener('alert', () => tell('alert'));
  es.addEventListener('news', () => loadNews().catch(() => {}));
  let before = false; // after a lost connection, ask for what was missed
  es.onopen = () => { tell('link', true); if (before) { tell('alert'); loadOverview().catch(() => {}); } before = true; };
  es.onerror = () => tell('link', false); // the browser connects again by itself
  // week, month and year numbers and the guesses change slowly: refresh them every 5 minutes
  setInterval(() => loadOverview().catch(() => {}), 300000);
}

export async function search(q) {
  if (store.overview?.live) {
    const r = await fetch(`api/search?q=${encodeURIComponent(q)}`);
    if (r.ok) return r.json();
  }
  const w = q.trim().toLowerCase();
  return store.overview.stocks
    .filter((r) => r.name.toLowerCase().includes(w) || r.symbol.toLowerCase().startsWith(w) || r.group.toLowerCase().includes(w))
    .sort((a, b) => b.name.toLowerCase().startsWith(w) - a.name.toLowerCase().startsWith(w))
    .slice(0, 8).map((r) => ({ symbol: r.symbol, name: r.name, exchange: r.market === 'IN' ? 'India' : 'USA', kind: 'Company' }));
}

export async function ask(q) {
  if (store.overview?.live) {
    const r = await fetch('api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q }) });
    if (r.status === 429) throw new Error('Too many questions. Please wait one minute.');
    if (!r.ok) throw new Error('No answer came back. Try again in a minute.');
    return r.json();
  }
  return askSaved(q);
}

// The same idea as the server (search first, answer second), small enough to run in the browser.
let cards = null;
const words = (t) => t.toLowerCase().match(/[a-z0-9&]{2,}/g) || [];
const COMMON = new Set('the is are of to in on for and what which how why does do me about tell it this that my your can will be a an at with from was were has have'.split(' '));
async function askSaved(q) {
  cards ??= await get('cards.json');
  const want = words(q).filter((w) => !COMMON.has(w)), n = cards.length;
  const has = (re) => re.test(q.toLowerCase());
  const df = Object.fromEntries(want.map((w) => [w, cards.filter((c) => words(c.title + ' ' + c.text).includes(w)).length]));
  const score = (c) => {
    const t = words(c.title), b = words(c.text);
    return want.reduce((s, w) => {
      const f = 3 * t.filter((x) => x === w).length + b.filter((x) => x === w).length;
      return s + (f ? Math.log(1 + n / (1 + df[w])) * f * 2.2 / (f + 1.2 * (0.4 + 0.6 * (t.length + b.length) / 60)) : 0);
    }, 0);
  };
  const best = cards.map((c) => ({ c, v: score(c) })).filter((x) => x.v > 1.2).sort((a, b) => b.v - a.v).map((x) => x.c);
  const pack = (lines, src) => ({ lines, sources: src, written_by: 'Lekka' });
  const src = (c) => ({ title: c.source ? `${c.source}: ${c.title}` : c.title, link: c.link });

  const firm = best.find((c) => c.kind === 'company' && words(c.title).some((w) => want.includes(w) && w.length > 2 && !['bank', 'motors', 'motor', 'india', 'tech', 'power', 'finance', 'life'].includes(w)));
  if (firm) {
    const news = cards.filter((c) => c.kind === 'news' && c.symbols.includes(firm.symbols[0])).slice(0, 3);
    return pack([...firm.text.split(/(?<=[a-z)%\d]\.) (?=[A-Z])/), ...news.map((x) => `News: ${x.title} (${x.source}).`)], [firm, ...news].map(src));
  }
  const of = (k) => cards.find((x) => x.kind === k);
  if (has(/\b(fii|dii|fpi|foreign (fund|invest)\w*|big money)/) && of('flow')) { const w = has(/what is|what are|meaning/) && cards.find((x) => x.title.includes('What is FII')), c = of('flow'); return pack([...(w ? [w.text] : []), c.text], [src(c)]); }
  if (has(/nifty/) && !has(/what is|meaning|explain/) && of('market')) { const c = of('market'); return pack([c.text], [src(c)]); }
  if (has(/accura|correct|trust|score|mistake|how right/)) { const c = cards.find((x) => x.kind === 'score'); return pack([c.text], [src(c)]); }
  if (has(/what is|what are|meaning|explain|when does|when is/)) { const c = best.find((x) => x.kind === 'word'); if (c) return pack([c.text], [src(c)]); }
  const us = has(/usa|\bus\b|america/), rows = store.overview.stocks.filter((r) => r.market === (us ? 'US' : 'IN'));
  if (has(/best|buy|suggest|predict|next|tomorrow|invest|expect/)) {
    const g = rows.filter((r) => r.guess).sort((a, b) => b.guess.strength - a.guess.strength).slice(0, 3);
    return pack(['Nobody can know the best share for tomorrow, not even a computer. These are the strongest leans right now:',
      ...g.map((r) => `${r.name}: likely between ${money(r.guess.low, r.currency)} and ${money(r.guess.high, r.currency)} in 5 trading days.`),
      `Such leans were right only ${Math.round(store.overview.score.lean)} times out of 100 in tests. This is not advice to buy.`],
    [...g.map((r) => ({ title: `${r.name} guess`, link: `#stock-${r.symbol}` })), { title: "Lekka's score", link: '#score' }]);
  }
  if (has(/grow|gain|winner|top|rise|rose|up\b|los|fell|fall|down|worst/)) {
    const bad = has(/los|fell|fall|down|worst|drop/), key = has(/year/) ? 'year' : has(/month/) ? 'month' : has(/week/) ? 'week' : 'day';
    const g = rows.filter((r) => r[key] != null).sort((a, b) => (bad ? 1 : -1) * (a[key] - b[key])).slice(0, 5);
    return pack([`${bad ? 'Biggest falls' : 'Biggest rises'} ${key === 'day' ? 'on the last trading day' : `in one ${key}`} (${us ? 'America' : 'India'}):`,
      ...g.map((r) => `${r.name} ${pct(r[key])}`)], g.map((r) => ({ title: `${r.name} prices`, link: `#stock-${r.symbol}` })));
  }
  let news = best.filter((c) => c.kind === 'news').slice(0, 5);
  if (!news.length && has(/news|latest|happen|hour/)) news = cards.filter((c) => c.kind === 'news').slice(0, 5);
  if (news.length) return pack(['Here is what the newspapers say:', ...news.map((c) => `${c.title} (${c.source})`)], news.map(src));
  if (best[0]) return pack([best[0].text], [src(best[0])]);
  return pack(['Lekka has nothing about this. Try a company name, or ask: which companies went up this week?'], []);
}
