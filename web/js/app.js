import { $, $$, h, s, money, cash, num, signed, count, pct, dir, clamp, day, ago, plural, mark, calm } from './util.js';
import { store, on, quote, loadOverview, loadNews, loadReport, loadAlerts, loadNifty, loadStock, loadToday, askPrices, goLive, search, ask } from './data.js';
import { Abacus } from './abacus.js';
import { priceChart, monthChart, flowChart, dayChart } from './charts.js';

const ui = { market: 'N50', span: 6, focus: '^NSEI', list: 'all', period: 'day', map: 'day', mapKind: 'heat', key: 'day', up: false, rows: false, find: '', group: '', when: 'all', tone: '', newsShown: 13, sort: 'better', all: false };
const IN = { day: 'on the last trading day', week: 'in one week', month: 'in one month', year: 'in one year' };
const rowsOf = (m = ui.market) => store.overview.stocks.filter((r) => (m === 'N50' ? r.nifty : r.market === m));
const by = (key, sign = -1) => (a, b) => sign * ((a[key] ?? -1e18) - (b[key] ?? -1e18));
const code = (sym) => sym.replace(/\.(NS|BO)$/, '');
const companies = (n) => `${n} ${n === 1 ? 'company' : 'companies'}`;

// one group of buttons where exactly one is pressed
function choose(id, attr, fn) {
  const box = $(id);
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    press(box, b);
    fn(b.dataset[attr]);
  });
}
const press = (box, b) => $$('button', box).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));

/* ---------- live numbers ----------
   Every price on the page is made by live(). When a new price arrives, refresh() finds
   all places that show this company and changes only those. */
const heatColour = (v, max) => {
  const t = clamp(Math.abs(v) / max) ** 0.75, to = v > 0 ? [10, 117, 68] : [200, 30, 43], c = [238, 232, 241].map((x, i) => Math.round(x + (to[i] - x) * (0.12 + 0.88 * t)));
  const light = [0.2126, 0.7152, 0.0722].reduce((a, w, i) => a + w * (c[i] / 255) ** 2.2, 0); // how bright the tile is decides the colour of its text
  return Math.abs(v) < 0.05 ? ['#e4dee8', '#2a1033'] : [`rgb(${c.join(' ')})`, light < 0.2 ? '#fff' : '#1d0a24'];
};
const tone = (e, v) => { for (const d of ['up', 'down', 'flat']) e.classList.toggle(`${d}-t`, dir(v ?? 0) === d); };
const plain = (e, v, cur) => { e.textContent = num(v, cur); };
const FIELD = {
  p: (e, q) => { e.textContent = num(q.price, q.currency); },
  m: (e, q) => { e.textContent = cash(q.price, q.currency); },
  c: (e, q) => { e.textContent = signed(q.chg, q.currency); tone(e, q.day); },
  d: (e, q) => { e.textContent = pct(q.day, 2); tone(e, q.day); },
  cd: (e, q) => { e.textContent = `${signed(q.chg, q.currency)} (${pct(q.day, 2)})`; tone(e, q.day); },
  pill: (e, q) => { e.textContent = pct(q.day, 2); e.className = `pill ${dir(q.day)}`; },
  o: (e, q) => plain(e, q.day_open, q.currency),
  h: (e, q) => plain(e, q.day_high, q.currency),
  l: (e, q) => plain(e, q.day_low, q.currency),
  pc: (e, q) => plain(e, q.chg == null ? null : q.price - q.chg, q.currency),
  v: (e, q) => { e.textContent = count(q.volume, q.currency); },
  val: (e, q) => { e.textContent = q.volume ? `${q.currency === 'USD' ? '$' : '₹'}${count(q.volume * q.price, q.currency)}` : '–'; },
  yr: (e, q) => { e.style.setProperty('--at', `${clamp((q.price - q.low) / Math.max(1e-9, q.high - q.low)) * 100}%`); },
  card: (e, q) => { e.classList.toggle('up', q.day > 0.05); e.classList.toggle('down', q.day < -0.05); },
  tile: (e, q) => { if (ui.map === 'day') { const [b, c] = heatColour(q.day, 3); e.style.background = b; e.style.color = c; $('.c', e).textContent = pct(q.day, 2); } },
  now: (e, q) => { const g = q.guess; if (g) e.style.left = `${clamp(50 + (q.price / g.price - 1) / e.dataset.span * 42, 1, 99)}%`; },
};
function live(sym, field, cls, tag = 'span', props = {}) {
  const e = h(tag, { ...props, class: cls, 'data-q': sym, 'data-f': field }), q = quote(sym);
  if (q) FIELD[field](e, q);
  return e;
}
const shown = new Map(); // last price we drew, to know if it went up or down
function refresh(changed) {
  for (const { s: sym, p } of changed) {
    const q = quote(sym), old = shown.get(sym);
    shown.set(sym, p);
    if (!q) continue;
    for (const e of document.querySelectorAll(`[data-q="${CSS.escape(sym)}"]`)) {
      FIELD[e.dataset.f](e, q);
      if ((e.dataset.f === 'p' || e.dataset.f === 'm') && old != null && old !== p) { e.classList.remove('tu', 'td'); void e.offsetWidth; e.classList.add(p > old ? 'tu' : 'td'); }
    }
  }
}

/* ---------- my list ---------- */
let mine = [];
try { mine = JSON.parse(localStorage.getItem('lekka-mine') || '[]').filter((x) => typeof x === 'string'); } catch { /* storage is off: the list lasts until the page closes */ }
const starShape = () => s('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, s('path', { d: 'm12 3.2 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8Z' }));
function star(sym, name, words) {
  const on = mine.includes(sym);
  return h('button', { class: 'star', type: 'button', 'data-star': sym, 'aria-pressed': String(on), 'aria-label': `${name} in my list`, title: 'My list', onclick: (e) => {
    e.stopPropagation();
    mine = mine.includes(sym) ? mine.filter((x) => x !== sym) : [...mine, sym];
    try { localStorage.setItem('lekka-mine', JSON.stringify(mine)); } catch { /* fine */ }
    $$(`[data-star="${CSS.escape(sym)}"]`).forEach((b) => b.setAttribute('aria-pressed', String(mine.includes(sym))));
    if (ui.list === 'mine') drawWatch();
  } }, starShape(), words && 'My list');
}
const line = (r, a = 'p', b = 'cd', sub = code(r.symbol)) => h('button', { class: 'quote', type: 'button', onclick: () => openStock(r.symbol) }, h('b', {}, r.name), live(r.symbol, a, 'p'), h('small', {}, sub), typeof b === 'string' ? live(r.symbol, b, 'c') : b);
function drawWatch() {
  const list = ui.list === 'mine' ? mine.map((x) => store.rows.get(x)).filter(Boolean) : rowsOf();
  $('#watchlist').replaceChildren(...(list.length ? list.map((r) => h('li', {}, star(r.symbol, r.name), line(r))) : [h('li', { style: { padding: '16px', display: 'block' } }, 'Your list is empty. Press the star beside a company to keep it here.')]));
}

/* ---------- top of the page ---------- */
function headline() {
  const r = rowsOf(), up = r.filter((x) => x.day > 0).length, down = r.filter((x) => x.day < 0).length, who = ui.market === 'N50' ? 'Nifty' : ui.market === 'IN' ? 'top Indian' : 'big American';
  $('#headline').textContent = up > down ? `${up} of the ${r.length} ${who} companies went up` : up < down ? `${down} of the ${r.length} ${who} companies went down` : `${up} ${who} companies went up and ${down} went down`;
}
const WORLD = ['USA', 'UK', 'Germany', 'Japan', 'Hong Kong', 'China', 'Crypto', 'World', 'Money'];
function drawBoard() {
  const B = store.overview.board, india = B.filter((b) => !WORLD.includes(b.place));
  $('#cards').replaceChildren(...india.map((b) => { const e = h('button', { type: 'button', 'data-q': b.symbol, 'data-f': 'card', onclick: () => setFocus(b.symbol, true) }, h('b', {}, b.name), live(b.symbol, 'p', 'p'), live(b.symbol, 'cd', 'c')); FIELD.card(e, b); return e; }));
  $('#world').replaceChildren(...B.filter((b) => WORLD.includes(b.place)).map((b) => h('li', {}, h('button', { type: 'button', onclick: () => setFocus(b.symbol, true) }, h('span', {}, b.name), live(b.symbol, 'p', 'p'), live(b.symbol, 'd', 'c')))));
  $('#minis').replaceChildren(...['^NSEI', '^BSESN'].filter((x) => store.board.has(x)).map((x) => h('button', { type: 'button', onclick: () => setFocus(x, true) }, h('b', {}, store.board.get(x).name), h('span', { class: 'r' }, live(x, 'p', 'p'), live(x, 'cd', 'c')))));
}
function drawTicker() {
  const r = rowsOf(), one = (x, copy) => h('button', { type: 'button', ...(copy ? { tabindex: '-1', 'aria-hidden': 'true' } : {}), onclick: () => openStock(x.symbol) }, h('b', {}, x.name), live(x.symbol, 'p'), live(x.symbol, 'cd', 'c'));
  $('#tickrun').style.setProperty('--t', `${r.length * 4.5}s`);
  $('#tickrun').replaceChildren(...r.map((x) => one(x)), ...(calm() ? [] : r.map((x) => one(x, true))));
}
$('#tickstop').addEventListener('click', (e) => { const b = e.currentTarget, stop = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(stop)); $('#ticker').classList.toggle('stop', stop); });

function drawStats() {
  const r = rowsOf(), n = (f) => r.filter(f).length, up = n((x) => x.day > 0), down = n((x) => x.day < 0), same = r.length - up - down;
  const top = n((x) => x.price >= x.high * 0.98), low = n((x) => x.price <= x.low * 1.02), F = N50?.flows?.[0];
  const cell = (t, v, c) => h('div', {}, h('span', {}, t), h('b', { class: c }, String(v))), money2 = (v) => h('b', { class: v >= 0 ? 'up-t' : 'down-t' }, `${v >= 0 ? '+' : '−'}₹${Math.round(Math.abs(v)).toLocaleString('en-IN')} crore`);
  const jump = (key) => () => { ui.key = key; ui.up = key === 'low52'; ui.rows = false; drawTable(); $('#companies').scrollIntoView(); };
  $('#stats').replaceChildren(h('div', { class: 'statgrid' }, cell('Went up', up, 'up-t'), cell('Went down', down, 'down-t'), cell('No change', same, 'flat-t')),
    h('div', { class: 'breadth', 'aria-hidden': 'true' }, h('i', { class: 'u', style: { flex: up } }), h('i', { class: 'z', style: { flex: same } }), h('i', { class: 'd', style: { flex: down } })),
    h('div', { class: 'pairs' }, h('button', { type: 'button', onclick: jump('high52') }, h('span', {}, 'Near the highest price of the year'), h('b', { class: 'up-t' }, String(top))), h('button', { type: 'button', onclick: jump('low52') }, h('span', {}, 'Near the lowest price of the year'), h('b', { class: 'down-t' }, String(low))),
      F && h('div', {}, h('span', {}, `Foreign funds (FII), ${day(F.date, false)}`), money2(F.fii)), F && h('div', {}, h('span', {}, `Indian funds (DII), ${day(F.date, false)}`), money2(F.dii))));
}

/* ---------- status line and clock ---------- */
let linked = true;
function drawStatus() {
  const o = store.overview, st = $('#status'), rows = rowsOf(), last = rows.map((r) => r.date).sort().at(-1), anyOpen = o.live && rows.some((r) => r.open);
  let text;
  if (!o.live) text = `Saved copy. Prices from ${day(last)}.`;
  else if (!linked) text = 'Connection lost. Trying again…';
  else if (anyOpen) text = `Market is open. Live price ${o.price_at ? ago(o.price_at) : 'coming'}.`;
  else text = `${ui.market === 'US' ? 'American' : 'Indian'} market is closed. Prices from ${day(last)}.`;
  st.classList.toggle('on', Boolean(o.live && linked)); st.classList.toggle('open', Boolean(anyOpen && linked));
  if (st.dataset.t !== text) { st.dataset.t = text; st.replaceChildren(h('i', {}), h('span', {}, text)); }
  $('#clock').textContent = `${new Date().toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Kolkata' })} India time`;
}

/* ---------- a chart with buttons for the time, used for indexes and companies ---------- */
function chartFor(box, d) {
  let stop = null, now = null, turn = 0, again = 0;
  const end = () => { stop?.(); stop = null; now = null; };
  const me = { end, price(p, t) { if (now?.grow(p, t) === false && Date.now() - again > 60000) { again = Date.now(); me.show(0); } }, async show(months) {
    const my = ++turn;
    end();
    if (months) { stop = priceChart(box, d, months); return; }
    box.replaceChildren(h('p', { class: 'wait' }, 'Getting the prices of the day…'));
    try {
      const t = await loadToday(d.symbol);
      if (my !== turn) return;
      now = dayChart(box, { ...t, name: d.name, currency: d.currency }); stop = now.stop;
    } catch (e) { if (my === turn) box.replaceChildren(h('p', { class: 'wait' }, e.message)); }
  } };
  return me;
}

/* ---------- index in the middle, and big money ---------- */
let N50 = null, view = null, focusTurn = 0, focusData = null;
const facts = (sym, all) => h('dl', { class: 'facts' }, [['Open', 'o'], ['High', 'h'], ['Low', 'l'], ['Close before', 'pc'], ...(all ? [['Shares traded', 'v']] : [])].map(([t, f]) => h('div', {}, h('dt', {}, t), live(sym, f, '', 'dd'))));
function drawFocus() {
  const b = store.board.get(ui.focus);
  if (!b) return;
  if (focusData?.symbol === ui.focus) for (const k of ['day_open', 'day_high', 'day_low']) b[k] ??= focusData[k];
  const main = ['^NSEI', '^BSESN', '^NSEBANK'].filter((x) => store.board.has(x) && (store.overview.live || x === '^NSEI'));
  $('#pickindex').replaceChildren(...[...new Set([...main, ui.focus])].map((x) => h('button', { type: 'button', 'aria-pressed': String(x === ui.focus), onclick: () => setFocus(x) }, store.board.get(x).name)));
  $('#fhead').replaceChildren(h('div', {}, h('h2', {}, b.name), live(b.symbol, 'p', 'lvl'), ' ', live(b.symbol, 'cd', 'c')), facts(b.symbol));
  drawFocusTime();
}
function drawFocusTime() {
  const b = store.board.get(ui.focus);
  $('#asof').textContent = b.time ? `${b.open ? 'Live' : 'Closed'}, ${new Date(b.time * 1000).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}` : '';
}
async function setFocus(sym, jump) {
  if (!store.overview.live && sym !== '^NSEI') { $('#asof').textContent = 'Only Nifty 50 has a chart in this saved copy.'; if (jump) $('#nifty').scrollIntoView({ block: 'center' }); return; }
  const my = ++focusTurn;
  ui.focus = sym; drawFocus();
  if (jump) $('#nifty').scrollIntoView({ block: innerWidth < 860 ? 'start' : 'center' });
  view?.end(); view = null;
  $('#nchart').replaceChildren(h('p', { class: 'wait' }, 'Getting the chart…'));
  try {
    const d = sym === '^NSEI' && N50?.index ? { ...N50.index } : await loadStock(sym);
    if (my !== focusTurn) return;
    const b = store.board.get(sym);
    focusData = { ...d, symbol: sym };
    drawFocus();
    view = chartFor($('#nchart'), { ...d, symbol: sym, name: b.name, currency: '' }); view.show(ui.span);
  } catch (e) { if (my === focusTurn) $('#nchart').replaceChildren(h('p', { class: 'wait' }, e.message)); }
}
choose('#nspan', 'n', (m) => { ui.span = +m; view?.show(ui.span); });

async function drawNifty() {
  N50 = await loadNifty();
  drawStats();
  const F = N50.flows; $('#flows').hidden = !F.length;
  if (!F.length) return;
  const last = F[0], month = F.filter((d) => d.date.slice(0, 7) === last.date.slice(0, 7)), max = Math.max(...F.flatMap((d) => [Math.abs(d.fii), Math.abs(d.dii)]));
  const mname = new Date(`${last.date.slice(0, 7)}-15`).toLocaleDateString('en-GB', { month: 'long' });
  $('#flowcols').replaceChildren(...[['fii', 'Foreign funds (FII)', 'left'], ['dii', 'Indian funds (DII)', 'right']].map(([k, title, from]) => {
    const v = last[k], sum = month.reduce((a, d) => a + d[k], 0), box = h('div', { class: 'chartbox' });
    flowChart(box, F, k, max, title);
    return h('div', { class: 'pane flow', 'data-from': from }, h('h3', {}, title), h('p', { class: `amt ${v >= 0 ? 'up' : 'down'}-t` }, mark(v >= 0 ? 'up' : 'down'), money(Math.round(Math.abs(v))), h('small', {}, 'crore')),
      h('p', { class: 'did' }, `${v >= 0 ? 'Bought more than they sold' : 'Sold more than they bought'}, ${day(last.date)}`),
      h('p', { class: 'mon' }, `${mname} so far: ${money(Math.round(Math.abs(sum)))} crore more ${sum >= 0 ? 'bought' : 'sold'}`), box);
  }));
  const n = (v) => Math.round(v).toLocaleString('en-IN'), net = (v) => h('td', { class: v >= 0 ? 'up-t' : 'down-t' }, `${v > 0 ? '+' : v < 0 ? '−' : ''}${n(Math.abs(v))}`);
  $('#flowtable').replaceChildren(h('thead', {}, h('tr', {}, ['Day (₹ crore)', 'FII bought', 'FII sold', 'FII net', 'DII bought', 'DII sold', 'DII net'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, F.map((d) => h('tr', {}, h('td', { style: { 'white-space': 'nowrap' } }, day(d.date)), h('td', {}, n(d.fii_buy)), h('td', {}, n(d.fii_sell)), net(d.fii), h('td', {}, n(d.dii_buy)), h('td', {}, n(d.dii_sell)), net(d.dii)))));
  $('#flowsrc').replaceChildren('First numbers of the exchanges, new every working day after 6 pm. Read from ', h('a', { href: N50.flows_from, target: '_blank', rel: 'noopener noreferrer' }, 'Quantsapp'), '.');
  slideIn($('#flowcols'));
}

/* ---------- panels come in from their side while you scroll ---------- */
const moving = [];
const ease = (t) => t * t * (3 - 2 * t);
function onScroll() {
  const vh = innerHeight;
  for (const m of moving) {
    const t = calm() ? 1 : ease(clamp((vh - m.el.parentElement.getBoundingClientRect().top) / (vh * 0.3)));
    if (t !== m.t) { m.t = t; m.el.style.transform = t === 1 ? '' : `translate3d(${(m.left ? -1 : 1) * (1 - t) * 14}vw,0,0)`; }
  }
  const line = $('#bar').getBoundingClientRect().bottom + 90, links = $$('#nav a');
  let cur = links[0];
  for (const a of links.slice(1)) { const t = $(a.hash); if (t && !t.hidden && t.getBoundingClientRect().top < line) cur = a; }
  if (scrollY + vh > document.documentElement.scrollHeight - 60) cur = links.at(-1);
  if (cur.getAttribute('aria-current') !== 'true') {
    links.forEach((a) => a.setAttribute('aria-current', String(a === cur)));
    const n = $('#nav'); n.scrollTo({ left: cur.offsetLeft - n.offsetLeft - n.clientWidth / 2 + cur.offsetWidth / 2, behavior: calm() ? 'auto' : 'smooth' });
  }
}
function slideIn(box) {
  for (let i = moving.length; i--;) if (!moving[i].el.isConnected) moving.splice(i, 1);
  $$('[data-from]', box).forEach((el) => { if (!moving.some((m) => m.el === el)) moving.push({ el, left: el.dataset.from === 'left', t: -1 }); });
  soon();
}
let queued = false;
const soon = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; onScroll(); }); } };

/* ---------- market movers ---------- */
function drawMoves() {
  const k = ui.period, r = rowsOf(), has = r.filter((x) => x[k] != null), up = has.filter((x) => x[k] > 0).sort(by(k)), down = has.filter((x) => x[k] < 0).sort(by(k, 1));
  const busy = r.filter((x) => x.volume).sort((a, b) => b.volume * b.price - a.volume * a.price);
  const right = (x) => (k === 'day' ? 'cd' : h('span', { class: `c ${dir(x[k])}-t` }, pct(x[k], 1)));
  const none = (t) => [h('li', { class: 'none' }, t)];
  $('#uphead').replaceChildren(mark('up'), 'Top gainers'); $('#downhead').replaceChildren(mark('down'), 'Top losers');
  $('#uplist').replaceChildren(...(up.length ? up.slice(0, 6).map((x) => h('li', {}, line(x, 'p', right(x)))) : none(`No company went up ${IN[k]}.`)));
  $('#downlist').replaceChildren(...(down.length ? down.slice(0, 6).map((x) => h('li', {}, line(x, 'p', right(x)))) : none(`No company went down ${IN[k]}.`)));
  $('#busylist').replaceChildren(...(busy.length ? busy.slice(0, 6).map((x) => h('li', {}, line(x, 'val', 'd', 'Money traded in one day'))) : none('The numbers will come when the market opens.')));
}

/* ---------- table of companies ---------- */
const COLS = [['name', 'Company'], ['price', 'Price'], ['chg', 'Change', 1], ['day', 'Change %'], ['day_open', 'Open', 1], ['day_high', 'High', 1], ['day_low', 'Low', 1], ['volume', 'Shares traded', 1], ['high52', 'Lowest and highest in 1 year', 1], ['month', '1 month', 1], [null, 'Last 30 days', 1]];
const sortValue = { high52: (r) => r.price / r.high, low52: (r) => r.price / r.low, name: (r) => r.name.toLowerCase() };
function spark(r) {
  const v = [...r.spark, r.price], a = Math.min(...v), b = Math.max(...v), p = v.map((x, i) => `${i ? 'L' : 'M'}${(i / (v.length - 1) * 90 + 1).toFixed(1)} ${(27 - (x - a) / (b - a || 1) * 24).toFixed(1)}`).join('');
  return s('svg', { viewBox: '0 0 92 30', class: 'spark', 'aria-hidden': 'true' }, s('path', { d: p, stroke: v.at(-1) >= v[0] ? 'var(--leaf)' : 'var(--chilli)' }));
}
function drawTable() {
  const all = rowsOf(), groups = [...new Set(all.map((r) => r.group))].sort(), g = $('#tgroup');
  if (!groups.includes(ui.group)) ui.group = '';
  g.replaceChildren(h('option', { value: '' }, 'All kinds of business'), ...groups.map((x) => h('option', { value: x, selected: x === ui.group }, x)));
  const f = ui.find.trim().toLowerCase(), get = sortValue[ui.key] || ((r) => r[ui.key]);
  const list = all.filter((r) => (!ui.group || r.group === ui.group) && (!f || r.name.toLowerCase().includes(f) || r.symbol.toLowerCase().includes(f)))
    .sort((a, b) => { const x = get(a), y = get(b); return x == null ? 1 : y == null ? -1 : (x < y ? -1 : x > y ? 1 : 0) * (ui.up ? 1 : -1); });
  $('#tabletitle').textContent = `${ui.market === 'N50' ? 'Nifty 50' : ui.market === 'IN' ? 'Top Indian' : 'American'} companies, prices in ${ui.market === 'US' ? 'dollars' : 'rupees'}`;
  const active = (k) => k === ui.key || (k === 'high52' && ui.key === 'low52');
  $('#table').replaceChildren(h('thead', {}, h('tr', {}, COLS.map(([k, t, wide]) => h('th', { scope: 'col', class: wide && 'xs', 'aria-sort': k && active(k) ? (ui.up ? 'ascending' : 'descending') : null },
    k ? h('button', { type: 'button', 'data-k': k, onclick: () => { ui.up = active(k) ? !ui.up : k === 'name'; ui.key = k; drawTable(); $(`#table [data-k="${k}"]`)?.focus(); } }, t, active(k) && mark(ui.up ? 'up' : 'down')) : t)))),
  h('tbody', {}, (ui.rows || f ? list : list.slice(0, 15)).map((r) => { const q = r.symbol, td = (x, c) => h('td', { class: c }, x); return h('tr', {},
    td(h('div', { class: 'co' }, star(q, r.name), h('button', { type: 'button', onclick: () => openStock(q) }, h('b', {}, r.name), h('small', {}, code(q))))),
    td(live(q, 'p', 'p')), td(live(q, 'c', ''), 'xs'), td(live(q, 'pill')), td(live(q, 'o'), 'xs'), td(live(q, 'h'), 'xs'), td(live(q, 'l'), 'xs'), td(live(q, 'v'), 'xs'),
    td(h('span', { class: 'yr' }, live(q, 'yr', '', 'i'), h('span', {}, h('span', {}, num(r.low, r.currency)), h('span', {}, num(r.high, r.currency)))), 'xs'),
    td(h('span', { class: `${dir(r.month ?? 0)}-t` }, pct(r.month, 1)), 'xs'), td(spark(r), 'xs')); }),
  !list.length && h('tr', {}, h('td', { colspan: '11' }, 'No company found. Try another word.'))));
  const m = $('#moretable'); m.hidden = Boolean(f) || list.length <= 15; m.textContent = ui.rows ? 'Show fewer' : `Show all ${companies(list.length)}`;
}
$('#tfind').addEventListener('input', (e) => { ui.find = e.target.value; drawTable(); });
$('#tgroup').addEventListener('change', (e) => { ui.group = e.target.value; drawTable(); });
$('#moretable').addEventListener('click', () => { ui.rows = !ui.rows; drawTable(); });

/* ---------- heat map and abacus ---------- */
const abacus = new Abacus($('#abacus'), openStock);
abacus.onHover = (o) => {
  const t = $('#beadtip');
  t.hidden = !o;
  if (!o) return;
  t.replaceChildren(h('b', {}, o.row.name), h('span', {}, `${money(o.row.price, o.row.currency)}, ${pct(o.value, 2)} ${IN[abacus.key]}`));
  const w = $('#beadbox').clientWidth;
  t.style.left = `${clamp(o.x, 130, w - 130)}px`; t.style.top = `${Math.max(60, o.y)}px`;
};
const leanWord = (g) => (!g ? 'No guess yet' : g.lean === 'better' ? 'Likely stronger than others' : g.lean === 'worse' ? 'Likely weaker than others' : 'Cannot tell');
const MAX = { day: 3, week: 6, month: 12, year: 40 };
function drawMap() {
  const r = rowsOf(), k = ui.map, heat = ui.mapKind === 'heat', groups = [...new Set(r.map((x) => x.group))].map((g) => [g, r.filter((x) => x.group === g).sort(by(k))]).sort((a, b) => b[1].length - a[1].length);
  $('#heat').hidden = !heat; $('#beadbox').hidden = heat;
  $('#mapnote').textContent = heat ? `Green went up, red went down ${IN[k]}. A stronger colour means a bigger move.` : `Every bead is one company. Beads on the right went up, beads on the left went down ${IN[k]}.`;
  if (!heat) { abacus.frame(0.02, 0.985, 0); abacus.set(r, { key: k, market: ui.market }); return; }
  $('#heat').replaceChildren(...groups.map(([g, list]) => h('section', { style: { '--w': list.length > 9 ? 6 : list.length > 5 ? 4 : 3 } }, h('h3', {}, g), h('div', {}, list.map((x) => {
    const [b, c] = heatColour(x[k] ?? 0, MAX[k]);
    return h('button', { class: 'tile', type: 'button', 'data-q': x.symbol, 'data-f': 'tile', title: x.name, style: { background: b, color: c }, onclick: () => openStock(x.symbol) }, h('b', {}, x.name.replace(/ \(.*/, '')), h('span', { class: 'c' }, pct(x[k], k === 'day' ? 2 : 1)), live(x.symbol, 'p'));
  })))));
}
choose('#mapkind', 'k', (k) => { ui.mapKind = k; drawMap(); });
choose('#mapspan', 'p', (p) => { ui.map = p; drawMap(); });

/* ---------- profit ---------- */
function drawEarn() {
  const r = rowsOf().filter((x) => x.profit), box = $('#earncols');
  $('#earn').hidden = r.length < 3;
  if (r.length < 3) return;
  const part = (title, list, m, cls, from) => h('div', { class: 'pane', 'data-from': from }, h('h3', { class: cls }, mark(m), title),
    list.length ? h('ul', {}, list.slice(0, 7).map((x) => h('li', {}, h('button', { class: 'row', type: 'button', onclick: () => openStock(x.symbol) }, h('span', {}, x.name, h('small', {}, `${x.profit.state === 'loss' ? 'Lost' : 'Earned'} ${x.profit.now.replace('-', '')}`)), h('span', { class: 'p' }, live(x.symbol, 'm'), live(x.symbol, 'd', '', 'small')), h('b', { class: 'g' }, x.profit.pct == null ? '' : pct(x.profit.pct, 0)))))) : h('p', { class: 'empty', style: { padding: '16px' } }, 'No company here right now.'));
  const grow = r.filter((x) => x.profit.state === 'growing').sort((a, b) => (b.profit.pct ?? 999) - (a.profit.pct ?? 999));
  const less = r.filter((x) => ['shrinking', 'same'].includes(x.profit.state)).sort((a, b) => a.profit.pct - b.profit.pct);
  box.replaceChildren(part('Earning more', grow, 'up', 'up-t', 'left'), part('Earning less, or the same', less, 'flat', '', 'right'), part('Losing money', r.filter((x) => x.profit.state === 'loss'), 'down', 'down-t', 'right'));
  slideIn(box);
}

/* ---------- news ---------- */
const seen = new Set();
const TONE = { good: 'Good news', bad: 'Bad news', neutral: 'Plain news' };
function story(n, first, fresh) {
  const link = /^https?:\/\//.test(n.link) ? n.link : null, also = n.also || [];
  return h('article', { class: `story${first ? ' first' : ''}${fresh ? ' new' : ''}` },
    h('h3', {}, link ? h('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, n.title) : n.title),
    h('div', { class: 'meta' }, h('span', { class: `t ${n.tone === 'good' ? 'up-t' : n.tone === 'bad' ? 'down-t' : ''}`, title: n.words?.length ? `Decided from the words: ${n.words.join(', ')}` : 'No strong good or bad words in this headline' }, mark(n.tone === 'neutral' ? 'flat' : n.tone), TONE[n.tone]),
      h('span', {}, n.source), h('time', { datetime: new Date(n.time * 1000).toISOString() }, ago(n.time)),
      also.length > 0 && h('span', {}, `Also in ${also.map((a) => a.source).join(', ')}`),
      (n.symbols || []).filter((x) => store.rows.has(x)).map((x) => { const r = store.rows.get(x); return h('button', { type: 'button', onclick: () => openStock(x) }, r.name, live(x, 'p'), live(x, 'd')); })));
}
function drawNews() {
  const N = store.news;
  if (!N) return;
  const now = Date.now() / 1000, age = { hour: 3600, day: 86400, all: 1e9 }[ui.when];
  const list = N.stories.filter((n) => now - n.time < age && (!ui.tone || n.tone === ui.tone)), had = seen.size > 0;
  $('#newstitle').textContent = ui.when === 'hour' ? 'News from the last hour' : ui.when === 'day' ? 'News from the last 24 hours' : 'What the newspapers say';
  $('#stories').replaceChildren(...(list.length ? list.slice(0, ui.newsShown).map((n, i) => story(n, i === 0, had && !seen.has(n.id)))
    : [h('p', { class: 'empty' }, N.stories.length ? `No ${ui.tone ? `${ui.tone} ` : ''}news in this time. Choose “All” to see older news.` : 'Lekka is asking the newspapers now. News will appear here in a minute.')]));
  N.stories.forEach((n) => seen.add(n.id));
  $('#morenews').hidden = list.length <= ui.newsShown;
  const ok = N.feeds.filter((f) => f.ok).length, asked = N.feeds.some((f) => f.ok != null);
  $('#feedsum').textContent = asked ? `Where the news comes from: ${ok} of ${N.feeds.length} sources working` : `Where the news comes from: ${N.feeds.length} sources`;
  $('#feedlist').replaceChildren(...N.feeds.map((f) => h('li', {}, h('span', {}, h('b', {}, f.name), ` ${f.kind}`), h('span', {}, f.ok == null ? 'Not checked yet' : f.ok ? 'Working' : 'Not answering'))));
}

/* ---------- next 5 days ---------- */
function drawNext() {
  const r = rowsOf().filter((x) => x.guess), sc = store.overview.score, L = $('#nextlead');
  $('#moreguess').hidden = !r.length;
  if (!r.length || !sc) { L.textContent = 'The computer is still learning from old prices. Guesses will appear here when it is ready.'; $('#guesses').replaceChildren(); return; }
  L.textContent = `The yellow bar shows where the price will probably stay. In tests this was right ${Math.round(sc.range)} times out of 100. The dark line is the price now, and it moves live.`;
  const wide = (x) => (x.guess.high - x.guess.low) / x.guess.price;
  const sort = { better: (a, b) => b.guess.strength - a.guess.strength, worse: (a, b) => a.guess.strength - b.guess.strength, calm: (a, b) => wide(a) - wide(b), jumpy: (a, b) => wide(b) - wide(a) }[ui.sort];
  const span = Math.max(...r.map((x) => Math.max(Math.abs(x.guess.high / x.guess.price - 1), Math.abs(x.guess.low / x.guess.price - 1), Math.abs(x.price / x.guess.price - 1)))) * 1.04;
  const X = (v, g) => 50 + (v / g.price - 1) / span * 42;
  $('#guesses').replaceChildren(...r.sort(sort).slice(0, ui.all ? 999 : 8).map((x) => {
    const g = x.guess, a = X(g.low, g), b = X(g.high, g), m = g.lean === 'better' ? 'up' : g.lean === 'worse' ? 'down' : 'flat';
    return h('li', {}, h('button', { type: 'button', onclick: () => openStock(x.symbol) },
      h('span', { class: 'n' }, x.name, h('small', {}, 'Now ', live(x.symbol, 'm'), ' ', live(x.symbol, 'd'))),
      h('span', { class: 'rail', 'aria-label': `Probably between ${money(g.low, x.currency)} and ${money(g.high, x.currency)}` }, h('span', { class: 'wire' }), h('span', { class: 'band', style: { left: `${a}%`, right: `${100 - b}%` } }), live(x.symbol, 'now', 'now', 'span', { 'data-span': span }),
        h('em', { style: { left: `max(34px,${Math.min(a, 38)}%)` } }, money(g.low, x.currency)), h('em', { style: { left: `min(calc(100% - 34px),${Math.max(b, 62)}%)` } }, money(g.high, x.currency))),
      h('span', { class: 'w' }, h('b', {}, mark(m), leanWord(g)), h('small', {}, `Guess made on ${day(g.date)}`))));
  }));
  $('#moreguess').textContent = ui.all ? 'Show fewer' : `Show all ${companies(r.length)}`;
}

/* ---------- score ---------- */
function drawScore() {
  const R = store.report, box = $('#scorebody');
  if (!R) { box.replaceChildren(h('h2', {}, 'How often is the computer right?'), h('p', { class: 'note' }, 'It is taking its first exam now. The score will be here in a few minutes.')); return; }
  const e = R.exam, beads = (n) => h('div', { class: 'beads', 'aria-hidden': 'true' }, Array.from({ length: 100 }, (_, i) => h('i', { class: i < n ? '' : 'no' })));
  const big = (v) => h('p', { class: 'bigno' }, String(Math.round(v)), h('span', {}, 'right out of 100'));
  const table = (m) => h('table', { style: { 'margin-top': '26px' } }, h('caption', {}, m.title), h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', { scope: 'col' }, 'Range right'), h('th', { scope: 'col' }, 'Lean right'))), h('tbody', {}, m.rows.map((x) => h('tr', {}, h('td', {}, x.name), h('td', {}, `${Math.round(x.range)}%`), h('td', {}, `${Math.round(x.lean)}%`)))));
  const L = R.learning, live = R.live, month = (m) => new Date(`${m}-15`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const lv = live.checked ? `It has written down ${live.made.toLocaleString('en-IN')} guesses since ${day(live.first_day)}, before the result was known. ${live.checked.toLocaleString('en-IN')} are checked: the price range was right ${live.range.right} times out of 100${live.lean.right != null ? `, and the lean ${live.lean.right} out of 100` : ''}.`
    : `It has written down its first ${live.made} guesses, from the prices of ${day(live.first_day)}. Each one is checked after 5 trading days, and the result will be shown here, good or bad.`;
  box.replaceChildren(
    h('h2', {}, 'How often is the computer right?'),
    h('p', { class: 'note' }, `We gave it an exam on old prices from ${day(e.from)} to ${day(e.to)}. It never saw the answers before guessing. We could only test companies that are big today, so real life may be a little harder.`),
    h('div', { class: 'counts' },
      h('div', { class: 'pane count', 'data-from': 'left' }, h('h3', {}, 'Between which two prices will it stay?'), big(e.range.right), beads(Math.round(e.range.right)), h('p', {}, `This is useful. The goal is ${e.range_goal} out of 100, and it stays close to that every year.`)),
      h('div', { class: 'pane count', 'data-from': 'right' }, h('h3', {}, 'Will it do better or worse than other companies?'), big(e.lean.right), beads(Math.round(e.lean.right)), h('p', {}, 'This is weak. Tossing a coin gives 50. Be careful with anyone who promises you 90.'))),
    h('div', { class: 'panel', 'data-from': 'left' }, h('h3', {}, 'The price range, month by month'), h('p', {}, 'Each dot is one month. Red dots are bad months, when prices jumped more than the computer expected.'), h('div', { class: 'chartbox', id: 'months' })),
    h('div', { class: 'panel duo', 'data-from': 'right' },
      h('div', {}, h('h3', {}, 'Its worst months, and what it learned'), h('ul', { class: 'lessons' }, L.lessons.map((x) => h('li', {}, h('b', {}, `${month(x.month)}: only ${x.range} of 100 right`), `Prices jumped more than usual. After that, it made its ranges up to ${Math.round(x.wider)}% wider.`)),
        h('li', {}, h('b', {}, 'Does this learning help?'), `Yes, a little. Its monthly miss from the goal fell from ${L.range_error_without.toFixed(1)} to ${L.range_error_with.toFixed(1)} points. For “better or worse”, learning ${L.lean_with - L.lean_without > 0.1 ? 'helped a little' : 'did not help'}.`)), R.mistakes[1] && table(R.mistakes[1])),
      h('div', {}, h('h3', {}, 'Where it makes mistakes'), [R.mistakes[2], R.mistakes[0]].filter(Boolean).map(table))),
    h('div', { class: 'panel duo', 'data-from': 'left' },
      h('div', {}, h('h3', {}, 'Why there is no “up or down” guess'), h('p', { style: { 'margin-top': '10px' } }, `We tested it. The computer was right ${e.updown.computer} times out of 100. But a person who says “up” every time was right ${e.updown.always_up} times. So that guess is worth nothing, and we do not show it.`)),
      h('div', {}, h('h3', {}, 'Who votes'), h('p', { style: { margin: '10px 0' } }, 'Five helpers vote on every company. Helpers that were right lately get a bigger vote.'), h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Helper'), h('th', { scope: 'col' }, 'Vote'), h('th', { scope: 'col' }, 'Right'))), h('tbody', {}, L.votes.map((v) => h('tr', {}, h('td', {}, v.name), h('td', {}, `${Math.round(v.vote)}%`), h('td', {}, `${v.right.toFixed(1)}%`))))))),
    h('div', { class: 'live-rec' }, h('h3', {}, 'The real record'), h('p', {}, lv)));
  monthChart($('#months'), e.months, e.range_goal);
  slideIn(box);
}

/* ---------- one company ---------- */
const sheet = $('#sheet');
let chartView = null, current = null, asking = 0;
export function openStock(sym) { const want = `#stock-${sym}`; if (decodeURIComponent(location.hash) === want) showStock(sym); else location.hash = want; }
async function showStock(sym) {
  current = sym;
  const row = store.rows.get(sym), body = $('#sheetbody'), shut = () => h('div', { class: 'btns' }, row && star(sym, row.name, true), h('button', { class: 'x', type: 'button', onclick: () => sheet.close() }, 'Close'));
  clearInterval(asking);
  body.replaceChildren(h('div', { class: 'top' }, shut(), h('h2', {}, row?.name || sym)), h('p', { class: 'loading' }, 'Getting the prices…'));
  if (finder.open) finder.close();
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  let d;
  try { d = await loadStock(sym); } catch (e) {
    if (current === sym) body.replaceChildren(h('div', { class: 'top' }, shut(), h('h2', {}, row?.name || sym)), h('p', { class: 'loading' }, e.status === 404 && !store.overview.live ? 'This company is not in the saved copy.' : e.message));
    return;
  }
  if (current !== sym) return;
  chartView?.end();
  // a company outside our list gets its own live price, asked every 5 seconds while it is open
  if (!quote(sym)) store.extra.set(sym, { symbol: sym, name: d.name, ...Object.fromEntries(['price', 'day', 'chg', 'currency', 'day_open', 'day_high', 'day_low', 'volume', 'high', 'low', 'open'].map((k) => [k, d[k]])) });
  if (store.overview.live && !store.rows.has(sym) && !store.board.has(sym)) asking = setInterval(() => { if (!document.hidden) askPrices([sym]).catch(() => {}); }, 5000);
  const g = d.guess, chart = h('div', { class: 'chartbox' }), spans = [...(store.overview.live ? [[0, '1 day']] : []), [1, '1 month'], [6, '6 months'], [12, '1 year'], [60, '5 years']];
  const pick = h('div', { class: 'switch', role: 'group', 'aria-label': 'Time' }, spans.map(([m, t]) => h('button', { type: 'button', 'aria-pressed': String(m === 6), onclick: (e) => { press(pick, e.currentTarget); chartView.show(m); } }, t)));
  const yrs = d.years || [], top = Math.max(1, ...yrs.map((y) => Math.abs(y.profit)));
  const short = (v, c) => (c === 'INR' ? `₹${Math.round(v / 1e7).toLocaleString('en-IN')} cr` : `$${(v / 1e9).toFixed(1)} bn`);
  body.replaceChildren(
    h('div', { class: 'top' }, shut(), h('h2', {}, d.name), h('p', { class: 'g' }, [d.group, code(d.symbol)].filter(Boolean).join(', ')), h('div', { class: 'cost' }, live(sym, 'm', 'p'), live(sym, 'cd', 'c'), h('span', { class: 'flat-t' }, d.open ? 'Live' : `Closed, ${day(d.date)}`)), facts(sym, true)),
    h('div', { class: 'inner' },
      h('section', {}, pick, chart),
      h('section', {}, h('h3', {}, 'In simple words'), h('ul', { class: 'tell' }, d.story.map((t) => h('li', {}, t)))),
      g ? h('section', { class: 'box' }, h('h3', {}, 'The next 5 trading days'), h('p', { class: 'rng' }, `${money(g.low, d.currency)} to ${money(g.high, d.currency)}`), h('p', {}, d.lean_text), g.lean !== 'unclear' && g.why?.length ? [h('p', {}, h('b', {}, 'Why it leans this way')), h('ul', {}, g.why.map((w) => h('li', {}, w)))] : null, h('p', {}, 'This is a computer guess, not advice.'))
        : h('section', { class: 'box' }, h('h3', {}, 'No guess for this one'), h('p', {}, 'The computer guesses only for the companies in Lekka’s own list, and only after one year of daily prices. The live price, chart and profit are still here.')),
      yrs.length > 1 && h('section', {}, h('h3', {}, 'Profit each year'), h('div', { class: 'years' }, yrs.map((y) => h('div', { class: y.profit < 0 ? 'neg' : '' }, h('b', {}, short(y.profit, y.currency)), h('i', { style: { height: `${Math.abs(y.profit) / top * 72}%` } }), h('span', {}, y.year))))),
      h('section', {}, h('h3', {}, 'News about it'), d.news.length ? d.news.map((n) => story(n)) : h('p', {}, 'No headline about this company in the last 4 days.')),
      d.past?.length > 0 && h('section', {}, h('h3', {}, 'Old guesses, checked'), h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Made on'), h('th', { scope: 'col' }, 'Range'), h('th', { scope: 'col' }, 'Result'))), h('tbody', {}, d.past.map((p) => h('tr', {}, h('td', {}, day(p.made_on)), h('td', {}, `${money(p.low, d.currency)} to ${money(p.high, d.currency)}`), h('td', {}, p.inside == null ? 'Waiting' : p.inside ? `Right, ${money(p.end_price, d.currency)}` : `Wrong, ${money(p.end_price, d.currency)}`))))))));
  chartView = chartFor(chart, d); chartView.show(6);
}
sheet.addEventListener('close', () => { chartView?.end(); chartView = null; clearInterval(asking); current = null; if (location.hash.startsWith('#stock-')) history.replaceState(null, '', location.pathname + location.search); });
sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
function route() {
  const m = decodeURIComponent(location.hash).match(/^#stock-(.+)$/);
  if (m) showStock(m[1]); else if (sheet.open) sheet.close();
}

/* ---------- find ---------- */
const finder = $('#finder'), fq = $('#findq'), found = $('#found');
let hits = [], sel = 0, turn = 0;
function drawFound(msg) {
  fq.setAttribute('aria-expanded', String(hits.length > 0));
  found.replaceChildren(...(hits.length ? hits.map((x, i) => h('li', { role: 'option', id: `f${i}`, 'aria-selected': String(i === sel), onclick: () => go(x) }, h('b', {}, x.name), live(x.symbol, 'm', 'p'), h('small', {}, `${code(x.symbol)}, ${x.exchange}`), live(x.symbol, 'cd', 'c'))) : [h('li', { class: 'msg' }, msg)]));
  if (hits.length) fq.setAttribute('aria-activedescendant', `f${sel}`); else fq.removeAttribute('aria-activedescendant');
}
const go = (x) => { finder.close(); openStock(x.symbol); };
let wait;
setInterval(() => { if (finder.open && !document.hidden) askPrices(hits.map((x) => x.symbol)).catch(() => {}); }, 5000);
function lookup() {
  const q = fq.value.trim(), mine = ++turn;
  clearTimeout(wait);
  if (!q) { hits = rowsOf().slice().sort((a, b) => Math.abs(b.day) - Math.abs(a.day)).slice(0, 6).map((r) => ({ symbol: r.symbol, name: r.name, exchange: r.group })); sel = 0; drawFound(''); return; }
  wait = setTimeout(async () => {
    let r = [];
    try { r = await search(q); } catch { /* shown as no result */ }
    if (mine !== turn) return;
    hits = r; sel = 0;
    askPrices(r.map((x) => x.symbol)).catch(() => {}); // refresh() fills them in
    drawFound(store.overview.live ? `No company found for “${q}”. Check the spelling.` : `“${q}” is not in this saved copy. The live site can find any company in the world.`);
  }, store.overview.live ? 180 : 0);
}
$('#openfind').addEventListener('click', () => { finder.showModal(); fq.value = ''; lookup(); fq.focus(); });
fq.addEventListener('input', lookup);
fq.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); finder.close(); }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (hits.length) { sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; drawFound(''); } }
  if (e.key === 'Enter') { e.preventDefault(); if (hits[sel]) go(hits[sel]); }
});
finder.addEventListener('click', (e) => { if (e.target === finder) finder.close(); });
addEventListener('keydown', (e) => { if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName) && !document.querySelector('dialog[open]')) { e.preventDefault(); $('#openfind').click(); } });

/* ---------- ask ---------- */
$('#tries').replaceChildren(...['Which companies went up this month?', 'Tell me about Reliance', 'How right are the guesses?', 'What is Nifty 50?', 'What is the latest news?'].map((t) => h('button', { type: 'button', onclick: () => put(t) }, t)));
async function put(q) {
  const A = $('#answers'), b = $('#askform button'), box = h('div', { class: 'qa' }, h('h3', {}, q), h('p', {}, 'Looking…'));
  A.append(box); A.scrollTop = A.scrollHeight; b.disabled = true;
  try {
    const a = await ask(q);
    box.replaceChildren(h('h3', {}, q), ...a.lines.map((l) => h('p', {}, l)), a.sources.length ? h('ul', { class: 'src' }, h('li', {}, `Written by ${a.written_by}. Looked in:`), a.sources.map((x) => h('li', {}, /^(https?:\/\/|#)/.test(x.link || '') ? h('a', { href: x.link, ...(x.link[0] === '#' ? {} : { target: '_blank', rel: 'noopener noreferrer' }) }, x.title) : x.title))) : '');
  } catch (e) { box.replaceChildren(h('h3', {}, q), h('p', {}, e.message)); }
  b.disabled = false; A.scrollTop = box.offsetTop - A.offsetTop;
}
$('#askform').addEventListener('submit', (e) => { e.preventDefault(); const i = $('#askq'), q = i.value.trim(); if (q.length > 1) { i.value = ''; put(q); } });

/* ---------- the bell ---------- */
const bell = $('#bell'), panel = $('#alerts'), toast = $('#toast'), title = document.title;
let list = [], old = new Set(), first = true, bye, told = 0;
try { old = new Set(JSON.parse(localStorage.getItem('lekka-seen') || '[]')); } catch { /* storage is off: everything counts as new */ }
function alertRow(a, fresh) {
  const out = /^https?:\/\//.test(a.link), m = a.mood === 'neutral' ? 'flat' : a.mood;
  return h('a', { class: `alert${fresh ? ' fresh' : ''}`, href: out || a.link[0] === '#' ? a.link : '#top', ...(out ? { target: '_blank', rel: 'noopener noreferrer' } : {}), onclick: () => { openBell(false); toast.hidden = true; } },
    h('i', { class: m === 'good' ? 'up-t' : m === 'bad' ? 'down-t' : '' }, mark(m)), h('b', {}, a.title), h('span', {}, `${a.text}${/[.!?]$/.test(a.text) ? '' : '.'} ${ago(a.time).replace(/^j/, 'J')}`));
}
function badge() {
  const n = list.filter((a) => !old.has(a.id)).length, b = $('#bellno');
  b.hidden = !n; b.textContent = n > 9 ? '9+' : n;
  bell.setAttribute('aria-label', n ? `Important updates, ${n} new` : 'Important updates');
  document.title = n && store.overview?.live ? `(${n}) ${title}` : title;
}
function openBell(open) {
  if (panel.hidden === !open) return;
  panel.hidden = !open; bell.setAttribute('aria-expanded', String(open));
  if (!open) return;
  toast.hidden = true;
  $('#alertlist').replaceChildren(...(list.length ? list.slice(0, 30).map((a) => h('li', {}, alertRow(a, !old.has(a.id)))) : [h('li', { style: { padding: '12px 0' } }, 'Nothing big has happened yet. You will see it here when it does.')]));
  list.forEach((a) => old.add(a.id));
  try { localStorage.setItem('lekka-seen', JSON.stringify([...old].slice(-200))); } catch { /* only forgotten after a reload */ }
  badge();
}
async function drawAlerts() {
  const had = new Set(list.map((a) => a.id));
  list = await loadAlerts();
  const fresh = list.filter((a) => !had.has(a.id) && !old.has(a.id));
  if (!first && fresh.length) {
    bell.classList.remove('ring'); void bell.offsetWidth; bell.classList.add('ring');
    if (panel.hidden && Date.now() - told > 20000) { // on a wild day the bell counts, but the corner stays calm
      told = Date.now();
      toast.replaceChildren(alertRow(fresh[0])); toast.hidden = false;
      clearTimeout(bye); bye = setTimeout(() => { toast.hidden = true; }, 7000);
    }
  }
  first = false;
  if (!panel.hidden) { panel.hidden = true; openBell(true); } else badge();
}
bell.addEventListener('click', () => openBell(panel.hidden));
document.addEventListener('pointerdown', (e) => { if (!panel.hidden && !panel.contains(e.target) && !bell.contains(e.target)) openBell(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { openBell(false); bell.focus(); } });

/* ---------- start ---------- */
function drawAll() { headline(); drawBoard(); drawTicker(); drawWatch(); drawFocus(); drawStats(); drawMoves(); drawTable(); drawMap(); drawEarn(); drawNext(); drawStatus(); soon(); }
const busy = (id) => $(id).contains(document.activeElement) || $(id).matches(':hover');
choose('#market', 'm', (m) => { ui.market = m; ui.rows = ui.all = false; drawAll(); });
choose('#listwhich', 'l', (l) => { ui.list = l; drawWatch(); });
choose('#period', 'p', (p) => { ui.period = p; drawMoves(); });
choose('#when', 'w', (w) => { ui.when = w; ui.newsShown = 13; drawNews(); });
choose('#tone', 't', (t) => { ui.tone = t; ui.newsShown = 13; drawNews(); });
choose('#sortnext', 's', (x) => { ui.sort = x; drawNext(); });
$('#morenews').addEventListener('click', () => { ui.newsShown += 12; drawNews(); });
$('#moreguess').addEventListener('click', () => { ui.all = !ui.all; drawNext(); });

try {
  await loadOverview();
  // a server that has just started needs a little time to collect the prices
  while (!store.overview.stocks.length) {
    $('#headline').textContent = 'Collecting the prices…'; $('#lead').textContent = 'The website has just woken up. This takes about one minute.';
    await new Promise((r) => setTimeout(r, 3000));
    await loadOverview().catch(() => {});
  }
  $('#lead').textContent = 'Press any company to see its chart, its story in simple words, and its news.';
  if (store.overview.live) { ui.span = 0; press($('#nspan'), $('#nspan [data-n="0"]')); } else $('#nspan [data-n="0"]').hidden = true;
  slideIn(document);
  drawAll();
  for (const r of [...store.overview.stocks, ...store.overview.board]) shown.set(r.symbol, r.price);
  // every 5 minutes the whole list comes again: draw it, but never under somebody's finger
  on('overview', () => { headline(); drawBoard(); drawTicker(); drawStats(); drawStatus(); drawFocus(); if (!busy('#watch')) drawWatch(); if (!busy('#companies')) drawTable(); if (!busy('#map')) drawMap(); if (!busy('#earn')) drawEarn(); if (!busy('#next')) drawNext(); });
  let pending = false, sorted = 0;
  on('prices', (changed) => {
    refresh(changed);
    for (const q of changed) { if (q.s === ui.focus) { view?.price(q.p, q.t); drawFocusTime(); } if (q.s === current) chartView?.price(q.p, q.t); }
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false; headline(); drawStats(); drawStatus(); if (ui.mapKind === 'beads') abacus.layout();
      if (ui.period === 'day' && Date.now() - sorted > 5000 && !busy('#moves')) { sorted = Date.now(); drawMoves(); }
    });
  });
  on('link', (ok) => { linked = ok; drawStatus(); });
  on('news', drawNews);
  addEventListener('scroll', soon, { passive: true });
  addEventListener('resize', () => { for (const m of moving) m.t = -1; soon(); });
  addEventListener('hashchange', route);
  route();
  goLive();
  setInterval(drawStatus, 1000);
  setInterval(() => { if (!busy('#news')) drawNews(); }, 60000);
  loadNews().catch(() => { $('#stories').replaceChildren(h('p', { class: 'empty' }, 'The news did not load. Refresh the page to try again.')); });
  loadReport().then(drawScore, drawScore);
  drawNifty().catch(() => {}).then(() => setFocus('^NSEI'));
  if (store.overview.live) setInterval(() => drawNifty().catch(() => {}), 900000);
  drawAlerts().catch(() => {});
  on('alert', () => drawAlerts().catch(() => {}));
} catch (e) {
  $('#headline').textContent = 'The prices did not load'; $('#lead').textContent = 'Check your internet and refresh the page.';
  console.error(e);
}
