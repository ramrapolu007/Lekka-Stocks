import { $, $$, h, money, pct, dir, clamp, day, ago, plural, mark, calm } from './util.js';
import { store, on, loadOverview, loadNews, loadReport, loadAlerts, loadNifty, loadStock, goLive, search, ask } from './data.js';
import { Abacus } from './abacus.js';
import { priceChart, monthChart, flowChart } from './charts.js';

const ui = { market: 'N50', span: 6, period: 'day', when: 'all', tone: '', newsShown: 13, sort: 'better', all: false };
const IN = { day: 'on the last trading day', week: 'in one week', month: 'in one month', year: 'in one year' };
const rowsOf = (m = ui.market) => store.overview.stocks.filter((r) => (m === 'N50' ? r.nifty : r.market === m));
const country = () => (ui.market === 'N50' ? 'Nifty 50' : ui.market === 'IN' ? 'top Indian' : 'big American');
const by = (key, sign = -1) => (a, b) => sign * (a[key] - b[key]);
const moved = (v, d = 1) => h('b', { class: `${dir(v)}-t` }, mark(dir(v)), pct(v, d));

// one group of buttons where exactly one is pressed
function choose(id, attr, fn) {
  const box = $(id);
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $$('button', box).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    fn(b.dataset[attr]);
  });
}

/* ---------- the abacus and the story that slides past it ---------- */
const abacus = new Abacus($('#abacus'), openStock);
const STEPS = ['day', 'month', 'year', 'lean'];
abacus.onHover = (o) => {
  const t = $('#beadtip');
  t.hidden = !o;
  if (!o) return;
  const v = abacus.key === 'lean' ? [leanWord(o.row.guess)] : [moved(o.value, 2), ` ${IN[abacus.key]}`];
  t.replaceChildren(h('b', {}, o.row.name), h('span', { style: { display: 'flex', gap: '6px' } }, money(o.row.price, o.row.currency), h('span', { style: { display: 'inline-flex', gap: '6px' } }, v)));
  const w = $('#pin').clientWidth;
  t.style.left = `${clamp(o.x, 130, w - 130)}px`; t.style.top = `${Math.max(80, o.y)}px`;
};
const leanWord = (g) => (!g ? 'No guess yet' : g.lean === 'better' ? 'Likely stronger than others' : g.lean === 'worse' ? 'Likely weaker than others' : 'Cannot tell');
const listRow = (r, right) => h('li', {}, h('button', { class: 'row', type: 'button', onclick: () => openStock(r.symbol) }, h('span', {}, r.name), right));

function drawBoard() {
  $('#board').replaceChildren(...store.overview.board.map((b) => h('div', {}, h('b', {}, b.name),
    h('span', {}, b.price.toLocaleString(['India', 'Money'].includes(b.place) ? 'en-IN' : 'en-US', { maximumFractionDigits: b.price < 200 ? 2 : 0 })),
    h('span', { style: { display: 'inline-flex', gap: '5px', 'align-items': 'center', 'font-weight': '600' } }, mark(dir(b.day)), pct(b.day)))));
}

function headline() {
  const r = rowsOf(), up = r.filter((x) => x.day > 0).length, down = r.filter((x) => x.day < 0).length;
  if (ui.market === 'N50' && up !== down) { $('#headline').textContent = `${Math.max(up, down)} of the ${r.length} Nifty companies went ${up > down ? 'up' : 'down'}`; return; }
  const more = up > down ? `${up} of ${r.length} ${country()} companies went up` : up < down ? `${down} of ${r.length} ${country()} companies went down` : `${up} ${country()} companies went up and ${down} went down`;
  $('#headline').textContent = more;
}

function drawSlides() {
  const r = rowsOf(), n = innerHeight < 720 || innerWidth < 760 ? 2 : 3;
  const m = r.filter((x) => x.month != null).sort(by('month')), y = r.filter((x) => x.year != null).sort(by('year'));
  if (m.length > 5) {
    const up = m.filter((x) => x.month > 0).length;
    $('#s-month').replaceChildren(h('h2', {}, 'Now look at one month'),
      h('p', {}, `${up} went up, ${m.length - up} went down. One day can fool you. One month shows more.`),
      h('ul', {}, m.slice(0, n).map((x) => listRow(x, moved(x.month))), m.slice(-n).map((x) => listRow(x, moved(x.month)))));
  }
  if (y.length > 5) {
    const base = y[0].currency === 'INR' ? 1000 : 100, val = (x) => h('b', {}, money(Math.round(base * (1 + x.year / 100)), x.currency));
    $('#s-year').replaceChildren(h('h2', {}, `If you put ${money(base, y[0].currency)} one year ago`),
      h('p', {}, 'This is what you would have today. Same money, very different ends.'),
      h('ul', {}, y.slice(0, n).map((x) => listRow(x, val(x))), y.slice(-n).map((x) => listRow(x, val(x)))));
  }
  const g = r.filter((x) => x.guess).sort((a, b) => b.guess.strength - a.guess.strength), sc = store.overview.score;
  if (g.length && sc) {
    const w = (x) => h('b', { class: x.guess.strength > 0 ? 'up-t' : 'down-t' }, mark(x.guess.strength > 0 ? 'up' : 'down'), x.guess.strength > 0 ? 'Stronger' : 'Weaker');
    $('#s-lean').replaceChildren(h('h2', {}, 'What the computer thinks'),
      h('p', {}, `For the next 5 days it leans this way. But it is right only ${Math.round(sc.lean)} times out of 100, so do not trust it alone.`),
      h('ul', {}, g.slice(0, n).map((x) => listRow(x, w(x))), g.slice(-n).map((x) => listRow(x, w(x)))));
  } else {
    $('#s-lean').replaceChildren(h('h2', {}, 'The computer is still learning'), h('p', {}, 'The first time, it reads ten years of prices. This takes a few minutes. Come back soon.'));
  }
}

const mix = (a, b, t) => `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * t)).join(' ')})`;
const ease = (t) => t * t * (3 - 2 * t);
let step = -1;
const moving = [];
function onScroll() {
  const stage = $('#stage'), pin = $('#pin'), H = pin.offsetHeight, max = stage.offsetHeight - H, y = clamp(-stage.getBoundingClientRect().top + $('#bar').offsetHeight, 0, max);
  if (stage.getBoundingClientRect().bottom > -200) {
    const p = (y / max) * 3.35, k = Math.min(3, Math.floor(p + 0.45)), small = pin.clientWidth < 760;
    const grow = ease(clamp(p / 0.55));
    const hero = $('#hero'), top0 = (hero.offsetTop + hero.offsetHeight + (small ? 12 : 18)) / H;
    hero.style.transform = `translateX(${-grow * 110}%)`; hero.style.visibility = grow > 0.99 ? 'hidden' : '';
    // which slide is on screen, and how far in from its side
    let L = 0, R = 0;
    for (const a of $$('.slide')) {
      const i = +a.dataset.step, d = p - i, inn = ease(clamp((d + 0.5) / 0.32)), out = i === 3 ? 0 : ease(clamp((d - 0.22) / 0.28)), v = inn * (1 - out);
      const side = a.dataset.side === 'right' ? 1 : -1;
      a.style.setProperty('--x', `${side * (1 - v) * 112}%`); a.style.visibility = v > 0.01 ? 'visible' : 'hidden';
      if (!small && v > 0) { const w = (a.offsetWidth - 10) / pin.clientWidth * v; if (side > 0) R = Math.max(R, w); else L = Math.max(L, w); }
    }
    const dark = ease(clamp((p - 2.35) / 0.4));
    pin.style.setProperty('--stagebg', mix([255, 198, 41], [42, 16, 51], dark)); pin.style.setProperty('--stageink', dark > 0.5 ? '#fff' : '#2a1033');
    const slide = small && p > 0.5 ? Math.max(...$$('.slide').map((a) => (a.style.visibility === 'visible' ? a.offsetHeight : 0))) : 0;
    const bottom = small ? (H - 56 - (slide && slide + 16) * grow) / H : (H - 62) / H;
    abacus.frame(top0 + ((small ? 44 : 56) / H - top0) * grow, Math.max(bottom, 0.36), dark, L, R);
    if (STEPS[k] !== step) { step = STEPS[k]; abacus.over = null; $('#beadtip').hidden = true; abacus.set(rowsOf(), { key: step, market: ui.market }); }
    pin.classList.toggle('dark', dark > 0.5);
  }
  // everything else comes in from its own side, exactly as far as you scroll
  const vh = innerHeight, reduce = calm();
  for (const m of moving) {
    const r = m.el.parentElement.getBoundingClientRect(), t = reduce ? 1 : ease(clamp((vh * 0.98 - (r.top + m.off)) / (vh * m.span)));
    if (t !== m.t) { m.t = t; m.el.style.transform = t === 1 ? '' : `translate3d(${(m.left ? -1 : 1) * (1 - t) * m.dist}vw,0,0)`; }
  }
}
function watch(el, span = 0.42, dist = null) {
  moving.push({ el, left: el.dataset.from === 'left', off: el.offsetTop - (el.parentElement === el.offsetParent ? 0 : el.parentElement.offsetTop), span, dist: dist ?? (el.classList.contains('half') ? 50 : 26), t: -1 });
}
let queued = false;
const soon = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; onScroll(); }); } };

/* ---------- status line ---------- */
let linked = true;
function drawStatus() {
  const o = store.overview, st = $('#status'), dates = rowsOf().map((r) => r.date).sort(), last = dates.at(-1), anyOpen = o.live && rowsOf().some((r) => r.open);
  let text;
  if (!o.live) text = `Saved copy. Prices from ${day(last)}.`;
  else if (!linked) text = 'Connection lost. Trying again…';
  else if (anyOpen) text = `Live. Last price ${o.price_at ? ago(o.price_at) : 'coming'}.`;
  else text = `${ui.market === 'US' ? 'American' : 'Indian'} market is closed now. Prices from ${day(last)}.`;
  if (innerWidth < 760) text = !o.live ? `Saved copy, ${day(last, false)}` : !linked ? 'Trying again…' : anyOpen ? 'Live' : `Closed. Prices of ${day(last, false)}`;
  st.classList.toggle('on', Boolean(o.live && linked));
  if (st.dataset.t !== text) { st.dataset.t = text; st.replaceChildren(h('i', {}), h('span', {}, text)); }
}

/* ---------- nifty and big money ---------- */
let N50 = null, stopN = null;
const drawLevel = () => {
  const x = N50?.index, r = rowsOf('N50'), up = r.filter((q) => q.day > 0).length, down = r.filter((q) => q.day < 0).length;
  if (!x) return;
  const b = store.overview.live && store.overview.board.find((q) => q.symbol === '^NSEI'), price = b ? b.price : x.price, ch = b ? b.day : x.day;
  const cell = (t, v) => [h('dt', {}, t), h('dd', { class: `${dir(v ?? 0)}-t` }, mark(dir(v ?? 0)), pct(v))];
  $('#nhead').replaceChildren(h('h2', {}, 'Nifty 50'), h('p', { class: 'lvl' }, money(price, '')), h('p', { class: `chg ${dir(ch)}-t` }, mark(dir(ch)), `${pct(ch, 2)} ${IN.day}`),
    h('p', { class: 'txt' }, `One number for 50 of India’s biggest companies. ${up} of them went up and ${down} went down. In the last year it was between ${money(x.low, '')} and ${money(x.high, '')}.`),
    h('dl', {}, cell('1 week', x.week), cell('1 month', x.month), cell('1 year', x.year)));
};
async function drawNifty() {
  N50 = await loadNifty();
  $('#nifty').hidden = !N50.index && !N50.flows.length;
  drawLevel();
  stopN?.(); stopN = N50.index ? priceChart($('#nchart'), { name: 'Nifty 50', ...N50.index }, ui.span) : null;
  const F = N50.flows; $('#flows').hidden = !F.length;
  if (F.length) {
    const last = F[0], month = F.filter((d) => d.date.slice(0, 7) === last.date.slice(0, 7)), max = Math.max(...F.flatMap((d) => [Math.abs(d.fii), Math.abs(d.dii)]));
    const mname = new Date(`${last.date.slice(0, 7)}-15`).toLocaleDateString('en-GB', { month: 'long' });
    $('#flowcols').replaceChildren(...[['fii', 'Foreign funds (FII)', 'left'], ['dii', 'Indian funds (DII)', 'right']].map(([k, title, from]) => {
      const v = last[k], sum = month.reduce((a, d) => a + d[k], 0), box = h('div', { class: 'chartbox' });
      flowChart(box, F, k, max, title);
      return h('div', { class: 'flow', 'data-from': from }, h('h3', {}, title), h('p', { class: `amt ${v >= 0 ? 'up' : 'down'}-t` }, mark(v >= 0 ? 'up' : 'down'), money(Math.round(Math.abs(v))), h('small', {}, 'crore')),
        h('p', { class: 'did' }, `${v >= 0 ? 'Bought more than they sold' : 'Sold more than they bought'}, ${day(last.date)}`),
        h('p', { class: 'mon' }, `${mname} so far: ${money(Math.round(Math.abs(sum)))} crore more ${sum >= 0 ? 'bought' : 'sold'}`), box);
    }));
    const n = (v) => Math.round(v).toLocaleString('en-IN'), net = (v) => h('td', { class: v >= 0 ? 'up-t' : 'down-t' }, `${v > 0 ? '+' : v < 0 ? '−' : ''}${n(Math.abs(v))}`);
    $('#flowtable').replaceChildren(h('thead', {}, h('tr', {}, ['Day (₹ crore)', 'FII bought', 'FII sold', 'FII net', 'DII bought', 'DII sold', 'DII net'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, F.map((d) => h('tr', {}, h('td', { style: { 'white-space': 'nowrap' } }, day(d.date)), h('td', {}, n(d.fii_buy)), h('td', {}, n(d.fii_sell)), net(d.fii), h('td', {}, n(d.dii_buy)), h('td', {}, n(d.dii_sell)), net(d.dii)))));
    $('#flowsrc').replaceChildren('First numbers of the exchanges, new every working day after 6 pm. Read from ', h('a', { href: N50.flows_from, target: '_blank', rel: 'noopener noreferrer' }, 'Quantsapp'), '.');
    for (let i = moving.length; i--;) if (!moving[i].el.isConnected) moving.splice(i, 1);
    $$('[data-from]', $('#flowcols')).forEach((e) => watch(e));
  }
  for (const m of moving) m.t = -1;
  soon();
}
choose('#nspan', 'n', (m) => { ui.span = +m; if (N50?.index) { stopN?.(); stopN = priceChart($('#nchart'), { name: 'Nifty 50', ...N50.index }, ui.span); } });

/* ---------- up and down ---------- */
function drawMoves() {
  const k = ui.period, r = rowsOf().filter((x) => x[k] != null), up = r.filter((x) => x[k] > 0).sort(by(k)), down = r.filter((x) => x[k] < 0).sort(by(k, 1));
  const max = Math.max(0.1, Math.abs(up[0]?.[k] ?? 0), Math.abs(down[0]?.[k] ?? 0));
  const line = (x) => h('li', {}, h('button', { type: 'button', onclick: () => openStock(x.symbol) }, h('span', { class: 'n' }, x.name), h('span', { class: 'v' }, pct(x[k])),
    h('span', { class: 'bara' }, h('i', { style: { width: `${Math.max(1.5, Math.abs(x[k]) / max * 100)}%` } })), h('span', { class: 'p' }, money(x.price, x.currency))));
  $('#uphead').textContent = `${plural(up.length, 'company').replace('companys', 'companies')} went up`;
  $('#downhead').textContent = `${plural(down.length, 'company').replace('companys', 'companies')} went down`;
  $('#uplist').replaceChildren(...(up.length ? up.slice(0, 8).map(line) : [h('li', { class: 'none' }, `No company went up ${IN[k]}.`)]));
  $('#downlist').replaceChildren(...(down.length ? down.slice(0, 8).map(line) : [h('li', { class: 'none' }, `No company went down ${IN[k]}.`)]));
}

/* ---------- profit ---------- */
function drawEarn() {
  const r = rowsOf().filter((x) => x.profit), box = $('#earncols');
  $('#earn').hidden = r.length < 3;
  if (r.length < 3) return;
  const part = (title, list, m, cls, from) => h('div', { 'data-from': from }, h('h3', { class: cls }, mark(m), title),
    list.length ? h('ul', {}, list.slice(0, 9).map((x) => h('li', {}, h('button', { class: 'row', type: 'button', onclick: () => openStock(x.symbol) }, h('span', {}, x.name, h('small', {}, `${x.profit.state === 'loss' ? 'Lost' : 'Earned'} ${x.profit.now.replace('-', '')}`)), h('b', {}, x.profit.pct == null ? '' : pct(x.profit.pct, 0)))))) : h('p', { class: 'empty' }, 'No company here right now.'));
  const grow = r.filter((x) => x.profit.state === 'growing').sort((a, b) => (b.profit.pct ?? 999) - (a.profit.pct ?? 999));
  const less = r.filter((x) => ['shrinking', 'same'].includes(x.profit.state)).sort((a, b) => a.profit.pct - b.profit.pct);
  box.replaceChildren(part('Earning more', grow, 'up', 'up-t', 'left'), part('Earning less, or the same', less, 'flat', '', 'right'), part('Losing money', r.filter((x) => x.profit.state === 'loss'), 'down', 'down-t', 'right'));
  for (let i = moving.length; i--;) if (!moving[i].el.isConnected) moving.splice(i, 1);
  $$('[data-from]', box).forEach((e) => watch(e));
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
      (n.symbols || []).filter((x) => store.rows.has(x)).map((x) => { const r = store.rows.get(x); return h('button', { type: 'button', onclick: () => openStock(x) }, `${r.name} ${pct(r.day)}`); })));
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
  L.textContent = `The yellow bar shows where the price will probably stay. In tests this was right ${Math.round(sc.range)} times out of 100. The white bead is the price now.`;
  const wide = (x) => (x.guess.high - x.guess.low) / x.guess.price;
  const sort = { better: (a, b) => b.guess.strength - a.guess.strength, worse: (a, b) => a.guess.strength - b.guess.strength, calm: (a, b) => wide(a) - wide(b), jumpy: (a, b) => wide(b) - wide(a) }[ui.sort];
  const span = Math.max(...r.map((x) => Math.max(Math.abs(x.guess.high / x.guess.price - 1), Math.abs(x.guess.low / x.guess.price - 1), Math.abs(x.price / x.guess.price - 1)))) * 1.04;
  const X = (v, g) => 50 + (v / g.price - 1) / span * 42;
  $('#guesses').replaceChildren(...r.sort(sort).slice(0, ui.all ? 999 : 8).map((x) => {
    const g = x.guess, a = X(g.low, g), b = X(g.high, g), m = g.lean === 'better' ? 'up' : g.lean === 'worse' ? 'down' : 'flat';
    return h('li', {}, h('button', { type: 'button', onclick: () => openStock(x.symbol) },
      h('span', { class: 'n' }, x.name, h('small', {}, `Now ${money(x.price, x.currency)}`)),
      h('span', { class: 'rail', 'aria-label': `Probably between ${money(g.low, x.currency)} and ${money(g.high, x.currency)}` }, h('span', { class: 'wire' }), h('span', { class: 'band', style: { left: `${a}%`, right: `${100 - b}%` } }), h('span', { class: 'now', style: { left: `${clamp(X(x.price, g), 1, 99)}%` } }),
        h('em', { style: { left: `max(34px,${Math.min(a, 38)}%)` } }, money(g.low, x.currency)), h('em', { style: { left: `min(calc(100% - 34px),${Math.max(b, 62)}%)` } }, money(g.high, x.currency))),
      h('span', { class: 'w' }, h('b', {}, mark(m), leanWord(g)), h('small', {}, `Guess made on ${day(g.date)}`))));
  }));
  $('#moreguess').textContent = ui.all ? 'Show fewer' : `Show all ${r.length} companies`;
}

/* ---------- score ---------- */
function drawScore() {
  const R = store.report, box = $('#scorebody');
  if (!R) { box.replaceChildren(h('h2', {}, 'How often is the computer right?'), h('p', { class: 'lead' }, 'It is taking its first exam now. The score will be here in a few minutes.')); return; }
  const e = R.exam, beads = (n) => h('div', { class: 'beads', 'aria-hidden': 'true' }, Array.from({ length: 100 }, (_, i) => h('i', { class: i < n ? '' : 'no' })));
  const big = (v) => h('p', { class: 'bigno' }, String(Math.round(v)), h('span', {}, 'right out of 100'));
  const table = (m) => h('table', { style: { 'margin-top': '26px' } }, h('caption', {}, m.title), h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', { scope: 'col' }, 'Range right'), h('th', { scope: 'col' }, 'Lean right'))), h('tbody', {}, m.rows.map((x) => h('tr', {}, h('td', {}, x.name), h('td', {}, `${Math.round(x.range)}%`), h('td', {}, `${Math.round(x.lean)}%`)))));
  const L = R.learning, live = R.live, month = (m) => new Date(`${m}-15`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const lv = live.checked ? `It has written down ${live.made.toLocaleString('en-IN')} guesses since ${day(live.first_day)}, before the result was known. ${live.checked.toLocaleString('en-IN')} are checked: the price range was right ${live.range.right} times out of 100${live.lean.right != null ? `, and the lean ${live.lean.right} out of 100` : ''}.`
    : `It has written down its first ${live.made} guesses, from the prices of ${day(live.first_day)}. Each one is checked after 5 trading days, and the result will be shown here, good or bad.`;
  box.replaceChildren(
    h('h2', { 'data-from': 'left' }, 'How often is the computer right?'),
    h('p', { class: 'lead', 'data-from': 'right', style: { 'margin-top': '18px' } }, `We gave it an exam on old prices from ${day(e.from)} to ${day(e.to)}. It never saw the answers before guessing. We could only test companies that are big today, so real life may be a little harder.`),
    h('div', { class: 'counts' },
      h('div', { class: 'count', 'data-from': 'left' }, h('h3', {}, 'Between which two prices will it stay?'), big(e.range.right), beads(Math.round(e.range.right)), h('p', {}, `This is useful. The goal is ${e.range_goal} out of 100, and it stays close to that every year.`)),
      h('div', { class: 'count', 'data-from': 'right' }, h('h3', {}, 'Will it do better or worse than other companies?'), big(e.lean.right), beads(Math.round(e.lean.right)), h('p', {}, 'This is weak. Tossing a coin gives 50. Be careful with anyone who promises you 90.'))),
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
  for (let i = moving.length; i--;) if (!moving[i].el.isConnected) moving.splice(i, 1);
  $$('[data-from]', box).forEach((x) => watch(x, 0.4, 22));
  soon();
}

/* ---------- one company ---------- */
const sheet = $('#sheet');
let stop = null, current = null;
export function openStock(sym) { const want = `#stock-${sym}`; if (decodeURIComponent(location.hash) === want) showStock(sym); else location.hash = want; }
async function showStock(sym) {
  current = sym;
  const body = $('#sheetbody'), shut = () => h('button', { class: 'x', type: 'button', onclick: () => sheet.close() }, 'Close');
  const row = store.rows.get(sym);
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
  stop?.();
  const g = d.guess, chart = h('div', { class: 'chartbox' }), spans = [[1, '1 month'], [6, '6 months'], [12, '1 year'], [60, '5 years']];
  const pick = h('div', { class: 'switch', role: 'group', 'aria-label': 'Time', style: { 'margin-bottom': '14px' } }, spans.map(([m, t]) => h('button', { type: 'button', 'aria-pressed': String(m === 6), onclick: (e) => { $$('button', pick).forEach((b) => b.setAttribute('aria-pressed', String(b === e.target))); stop?.(); stop = priceChart(chart, d, m); } }, t)));
  const yrs = d.years || [], top = Math.max(1, ...yrs.map((y) => Math.abs(y.profit)));
  const short = (v, c) => (c === 'INR' ? `₹${Math.round(v / 1e7).toLocaleString('en-IN')} cr` : `$${(v / 1e9).toFixed(1)} bn`);
  body.replaceChildren(
    h('div', { class: 'top' }, shut(), h('h2', {}, d.name), h('p', { class: 'g' }, [d.group, d.symbol].filter(Boolean).join(', ')), h('div', { class: 'cost' }, h('b', { id: 'sprice' }, money(d.price, d.currency)), h('span', { id: 'sday' }, mark(dir(d.day)), `${pct(d.day)} ${IN.day}`))),
    h('div', { class: 'inner' },
      h('section', {}, pick, chart),
      h('section', {}, h('h3', {}, 'In simple words'), h('ul', { class: 'tell' }, d.story.map((t) => h('li', {}, t)))),
      g ? h('section', { class: 'box' }, h('h3', {}, 'The next 5 trading days'), h('p', { class: 'rng' }, `${money(g.low, d.currency)} to ${money(g.high, d.currency)}`), h('p', {}, d.lean_text), g.lean !== 'unclear' && g.why?.length ? [h('p', {}, h('b', {}, 'Why it leans this way')), h('ul', {}, g.why.map((w) => h('li', {}, w)))] : null, h('p', {}, 'This is a computer guess, not advice.'))
        : h('section', { class: 'box' }, h('h3', {}, 'No guess for this one'), h('p', {}, 'The computer needs at least one year of daily prices, and it only guesses for companies and funds.')),
      yrs.length > 1 && h('section', {}, h('h3', {}, 'Profit each year'), h('div', { class: 'years' }, yrs.map((y) => h('div', { class: y.profit < 0 ? 'neg' : '' }, h('b', {}, short(y.profit, y.currency)), h('i', { style: { height: `${Math.abs(y.profit) / top * 72}%` } }), h('span', {}, y.year))))),
      h('section', {}, h('h3', {}, 'News about it'), d.news.length ? d.news.map((n) => story(n)) : h('p', {}, 'No headline about this company in the last 4 days.')),
      d.past?.length > 0 && h('section', {}, h('h3', {}, 'Old guesses, checked'), h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Made on'), h('th', { scope: 'col' }, 'Range'), h('th', { scope: 'col' }, 'Result'))), h('tbody', {}, d.past.map((p) => h('tr', {}, h('td', {}, day(p.made_on)), h('td', {}, `${money(p.low, d.currency)} to ${money(p.high, d.currency)}`), h('td', {}, p.inside == null ? 'Waiting' : p.inside ? `Right, ${money(p.end_price, d.currency)}` : `Wrong, ${money(p.end_price, d.currency)}`))))))));
  stop = priceChart(chart, d, 6);
}
sheet.addEventListener('close', () => { stop?.(); stop = null; current = null; if (location.hash.startsWith('#stock-')) history.replaceState(null, '', location.pathname + location.search); });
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
  found.replaceChildren(...(hits.length ? hits.map((x, i) => h('li', { role: 'option', id: `f${i}`, 'aria-selected': String(i === sel), onclick: () => go(x) }, h('b', {}, x.name), h('span', {}, x.exchange))) : [h('li', { class: 'msg' }, msg)]));
  if (hits.length) fq.setAttribute('aria-activedescendant', `f${sel}`); else fq.removeAttribute('aria-activedescendant');
}
const go = (x) => { finder.close(); openStock(x.symbol); };
let wait;
function lookup() {
  const q = fq.value.trim(), mine = ++turn;
  clearTimeout(wait);
  if (!q) { hits = rowsOf().slice().sort((a, b) => Math.abs(b.day) - Math.abs(a.day)).slice(0, 6).map((r) => ({ symbol: r.symbol, name: r.name, exchange: pct(r.day) })); sel = 0; drawFound(''); return; }
  wait = setTimeout(async () => {
    let r = [];
    try { r = await search(q); } catch { /* shown as no result */ }
    if (mine !== turn) return;
    hits = r; sel = 0;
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
let list = [], old = new Set(), first = true, bye;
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
    if (panel.hidden) {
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
function drawAll() { headline(); drawBoard(); drawSlides(); drawMoves(); drawEarn(); drawNext(); drawStatus(); abacus.set(rowsOf(), { key: step === -1 ? 'day' : step, market: ui.market }); soon(); }
choose('#market', 'm', (m) => { ui.market = m; drawAll(); });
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
  $('#lead').textContent = 'Every bead is one company. Beads on the right went up. Beads on the left went down.';
  $$('[data-from]').forEach((e) => { if (!e.closest('#earncols, #flowcols')) watch(e, e.classList.contains('half') ? 0.6 : 0.42); });
  drawAll();
  on('overview', drawAll);
  let pending = false;
  on('prices', (changed) => {
    const open = changed.find((q) => q.s === current);
    if (open && $('#sprice')) { const r = store.rows.get(current); $('#sprice').textContent = money(open.p, r?.currency); $('#sday').replaceChildren(mark(dir(open.d)), `${pct(open.d)} ${IN.day}`); }
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false; headline(); drawBoard(); drawStatus(); drawLevel(); abacus.layout();
      if (ui.period === 'day' && !$('#moves').contains(document.activeElement)) drawMoves();
    });
  });
  on('link', (ok) => { linked = ok; drawStatus(); });
  on('news', drawNews);
  addEventListener('scroll', soon, { passive: true });
  addEventListener('resize', () => { for (const m of moving) m.t = -1; soon(); });
  addEventListener('hashchange', route);
  document.fonts?.ready.then(() => { abacus.wake(); soon(); });
  route();
  goLive();
  setInterval(() => { drawStatus(); }, 1000);
  setInterval(() => { if (!$('#news').contains(document.activeElement)) drawNews(); }, 60000);
  loadNews().catch(() => { $('#stories').replaceChildren(h('p', { class: 'empty' }, 'The news did not load. Refresh the page to try again.')); });
  loadReport().then(drawScore, drawScore);
  drawNifty().catch(() => {});
  if (store.overview.live) setInterval(() => drawNifty().catch(() => {}), 900000);
  drawAlerts().catch(() => {});
  on('alert', () => drawAlerts().catch(() => {}));
} catch (e) {
  $('#headline').textContent = 'The prices did not load'; $('#lead').textContent = 'Check your internet and refresh the page.';
  console.error(e);
}
