// Line charts drawn as SVG at their real size, with a value under the finger or mouse.
import { s, h, money, num, day, clamp } from './util.js';

function ticks(lo, hi, n = 4) {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw);
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}

// numbers beside the chart: no useless .00
const axis = (v, step, cur) => { const sign = { INR: '₹', USD: '$', GBP: '£', EUR: '€' }[cur] ?? ''; return sign + v.toLocaleString(cur === 'USD' ? 'en-US' : 'en-IN', { maximumFractionDigits: step < 1 ? 2 : step % 1 ? 1 : 0 }); };

// One trading day, from the first to the last minute the market is open. grow() adds the newest price.
export function dayChart(box, d) {
  const tip = h('div', { class: 'tip', hidden: true }), svg = s('svg', { class: 'chart', role: 'img', tabindex: '0' });
  box.replaceChildren(svg, tip);
  const T = [...d.times], Y = [...d.closes], clock = (t) => new Date(t * 1000).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: d.zone });
  let at = 0, show = () => {};
  const draw = () => {
    const W = box.clientWidth - parseFloat(getComputedStyle(box).paddingLeft) - parseFloat(getComputedStyle(box).paddingRight), H = W < 520 ? 260 : 320;
    if (W < 50) return;
    const m = { l: 2, r: 62, t: 14, b: 26 }, all = d.prev ? [...Y, d.prev] : Y, lo0 = Math.min(...all), hi0 = Math.max(...all), pad = (hi0 - lo0) * 0.07 || 1, lo = lo0 - pad, hi = hi0 + pad;
    const end = Math.max(d.end, T.at(-1)), x = (t) => m.l + (t - d.start) / Math.max(1, end - d.start) * (W - m.l - m.r), y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);
    const col = Y.at(-1) >= (d.prev ?? Y[0]) ? 'var(--leaf)' : 'var(--chilli)', tk = ticks(lo, hi), kids = [];
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H); svg.setAttribute('aria-label', `${d.name} on the last trading day: from ${num(Y[0])} to ${num(Y.at(-1))}.`);
    for (const v of tk) kids.push(s('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'grid' }), s('text', { x: W - m.r + 7, y: y(v) + 4, class: 'ax' }, axis(v, tk[1] - tk[0], d.currency)));
    const n = W < 520 ? 3 : 6;
    for (let i = 0; i <= n; i++) { const t = d.start + (end - d.start) * i / n; kids.push(s('text', { x: x(t), y: H - 6, class: 'ax', 'text-anchor': i === 0 ? 'start' : i === n ? 'end' : 'middle' }, clock(t))); }
    const path = Y.map((v, i) => `${i ? 'L' : 'M'}${x(T[i]).toFixed(1)} ${y(v).toFixed(1)}`).join('');
    kids.push(s('path', { d: `${path}L${x(T.at(-1))} ${H - m.b}L${x(T[0])} ${H - m.b}Z`, fill: col, opacity: '.09' }), s('path', { d: path, fill: 'none', stroke: col, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    if (d.prev) kids.push(s('line', { x1: m.l, x2: W - m.r, y1: y(d.prev), y2: y(d.prev), class: 'base' }), s('text', { x: W - m.r - 4, y: y(d.prev) - 6, class: 'ax strong', 'text-anchor': 'end' }, 'Close of the day before'));
    const line = s('line', { y1: m.t, y2: H - m.b, class: 'cross', visibility: 'hidden' }), dot = s('circle', { r: 4.5, fill: col, stroke: '#fff', 'stroke-width': 2, cx: x(T.at(-1)), cy: y(Y.at(-1)) });
    svg.replaceChildren(...kids, line, dot);
    const hide = () => { tip.hidden = true; line.setAttribute('visibility', 'hidden'); dot.setAttribute('cx', x(T.at(-1))); dot.setAttribute('cy', y(Y.at(-1))); };
    show = (i) => {
      at = clamp(i, 0, T.length - 1); const px = x(T[at]), py = y(Y[at]);
      line.setAttribute('x1', px); line.setAttribute('x2', px); line.setAttribute('visibility', 'visible'); dot.setAttribute('cx', px); dot.setAttribute('cy', py);
      tip.hidden = false; tip.replaceChildren(h('b', {}, money(Y[at], d.currency)), ` ${clock(T[at])}`); tip.style.left = `${clamp(px, 70, W - 70)}px`; tip.style.top = `${Math.max(0, py - 44)}px`;
    };
    if (!tip.hidden) show(at);
    svg.onpointermove = (e) => { const t = d.start + (e.clientX - svg.getBoundingClientRect().left - m.l) / (W - m.l - m.r) * (end - d.start); let b = 0; while (b < T.length - 1 && T[b] < t) b++; show(b); };
    svg.onpointerleave = hide; svg.onblur = hide;
    svg.onkeydown = (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); show(at + (e.key === 'ArrowLeft' ? -1 : 1)); } };
  };
  const ro = new ResizeObserver(draw);
  ro.observe(box);
  return { stop: () => ro.disconnect(), grow(p, t) {
    if (!t || t < T.at(-1) - 300) return true;
    if (t > d.end + 1800) return false; // a new trading day has started: this line is over
    if (t - T.at(-1) < 60) Y[Y.length - 1] = p; else { T.push(t); Y.push(p); }
    draw();
    return true;
  } };
}

export function priceChart(box, d, months) {
  const tip = h('div', { class: 'tip', hidden: true });
  const svg = s('svg', { class: 'chart', role: 'img', tabindex: '0' });
  box.replaceChildren(svg, tip);
  const draw = () => {
    const W = box.clientWidth - parseFloat(getComputedStyle(box).paddingLeft) - parseFloat(getComputedStyle(box).paddingRight), H = W < 520 ? 260 : 320;
    if (!W) return;
    const last = d.days.at(-1), from = new Date(last); from.setMonth(from.getMonth() - months);
    const i0 = Math.max(0, d.days.findIndex((x) => new Date(x) >= from)), X = d.days.slice(i0), Y = d.closes.slice(i0);
    const g = d.guess, m = { l: 8, r: 66, t: 14, b: 26 }, future = g ? clamp(W * 0.12, 46, 100) : 0;
    const all = g ? [...Y, g.low, g.high] : Y, lo0 = Math.min(...all), hi0 = Math.max(...all), pad = (hi0 - lo0) * 0.06 || 1, lo = lo0 - pad, hi = hi0 + pad;
    const t0 = +new Date(X[0]), t1 = +new Date(X.at(-1)), x = (t) => m.l + (t1 === t0 ? 0 : (+new Date(t) - t0) / (t1 - t0)) * (W - m.l - m.r - future);
    const y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b), up = Y.at(-1) >= Y[0], col = up ? 'var(--leaf)' : 'var(--chilli)';
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H);
    svg.setAttribute('aria-label', `Price of ${d.name} from ${day(X[0])} to ${day(last)}: from ${money(Y[0], d.currency)} to ${money(Y.at(-1), d.currency)}.`);
    const path = Y.map((v, i) => `${i ? 'L' : 'M'}${x(X[i]).toFixed(1)} ${y(v).toFixed(1)}`).join('');
    const ex = x(X.at(-1)), fx = ex + future, kids = [];
    const tk = ticks(lo, hi);
    for (const v of tk) kids.push(s('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'grid' }), s('text', { x: W - m.r + 8, y: y(v) + 4, class: 'ax' }, axis(v, tk[1] - tk[0], d.currency)));
    if (g) {
      kids.push(s('path', { d: `M${ex} ${y(Y.at(-1))}L${fx} ${y(g.high)}V${y(g.low)}Z`, class: 'cone' }),
        s('text', { x: fx - 4, y: y(g.high) - 6, class: 'ax strong', 'text-anchor': 'end' }, 'Next 5 days'));
    }
    kids.push(s('path', { d: `${path}L${ex} ${H - m.b}L${m.l} ${H - m.b}Z`, fill: col, opacity: '.09' }), s('path', { d: path, fill: 'none', stroke: col, 'stroke-width': 2.2, 'stroke-linejoin': 'round' }));
    kids.push(s('text', { x: m.l, y: H - 6, class: 'ax' }, day(X[0])), s('text', { x: ex, y: H - 6, class: 'ax', 'text-anchor': 'end' }, day(last)));
    const line = s('line', { y1: m.t, y2: H - m.b, class: 'cross', visibility: 'hidden' }), dot = s('circle', { r: 5, fill: col, stroke: '#fff', 'stroke-width': 2, visibility: 'hidden' });
    svg.replaceChildren(...kids, line, dot);
    let at = X.length - 1;
    const show = (i) => {
      at = clamp(i, 0, X.length - 1);
      const px = x(X[at]), py = y(Y[at]);
      line.setAttribute('x1', px); line.setAttribute('x2', px); dot.setAttribute('cx', px); dot.setAttribute('cy', py);
      line.setAttribute('visibility', 'visible'); dot.setAttribute('visibility', 'visible');
      tip.hidden = false; tip.replaceChildren(h('b', {}, money(Y[at], d.currency)), ` ${day(X[at])}`);
      tip.style.left = `${clamp(px, 70, W - 70)}px`; tip.style.top = `${Math.max(0, py - 48)}px`;
    };
    const hide = () => { tip.hidden = true; line.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); };
    svg.onpointermove = (e) => {
      const px = e.clientX - svg.getBoundingClientRect().left, t = t0 + (px - m.l) / (W - m.l - m.r - future) * (t1 - t0);
      let a = 0, b = X.length - 1;
      while (a < b) { const c = (a + b) >> 1; if (+new Date(X[c]) < t) a = c + 1; else b = c; }
      show(a);
    };
    svg.onpointerleave = hide; svg.onblur = hide;
    svg.onkeydown = (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); show(at + (e.key === 'ArrowLeft' ? -1 : 1)); } };
  };
  const ro = new ResizeObserver(draw);
  ro.observe(box);
  return () => ro.disconnect();
}

export function monthChart(box, months, goal) {
  const tip = h('div', { class: 'tip', hidden: true }), svg = s('svg', { class: 'chart', role: 'img', 'aria-label': `Share of price ranges that were right, month by month. The goal is ${goal} out of 100.` });
  box.replaceChildren(svg, tip);
  const draw = () => {
    const W = box.clientWidth, H = W < 520 ? 230 : 290;
    if (!W) return;
    const m = { l: 4, r: 66, t: 12, b: 26 }, bw = (W - m.l - m.r) / months.length, lo = Math.min(50, Math.floor(Math.min(...months.map((x) => x.range)) / 10) * 10);
    const y = (v) => m.t + (1 - (v - lo) / (100 - lo)) * (H - m.t - m.b), kids = [];
    for (const v of [lo, goal, 100]) kids.push(s('text', { x: W - m.r + 8, y: y(v) + 5, class: v === goal ? 'ax strong' : 'ax' }, v === goal ? `Goal ${v}` : String(v)));
    months.forEach((k, i) => {
      const x = m.l + i * bw + bw / 2, miss = k.range < goal - 8;
      kids.push(s('line', { x1: x, x2: x, y1: y(goal), y2: y(k.range), class: miss ? 'stem bad' : 'stem' }), s('circle', { cx: x, cy: y(k.range), r: clamp(bw * 0.36, 2.5, 6), class: miss ? 'pt bad' : 'pt' }));
      if (k.month.endsWith('-01')) kids.push(s('text', { x, y: H - 6, class: 'ax', 'text-anchor': i < 2 ? 'start' : 'middle' }, k.month.slice(0, 4)));
    });
    kids.push(s('line', { x1: m.l, x2: W - m.r, y1: y(goal), y2: y(goal), class: 'goal' }));
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H); svg.replaceChildren(...kids);
    svg.onpointermove = (e) => {
      const i = clamp(Math.floor((e.clientX - svg.getBoundingClientRect().left - m.l) / bw), 0, months.length - 1), k = months[i];
      tip.hidden = false; tip.replaceChildren(h('b', {}, `${Math.round(k.range)} of 100 right`), ` ${new Date(`${k.month}-15`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}`);
      tip.style.left = `${clamp(m.l + i * bw, 90, W - 90)}px`; tip.style.top = `${Math.max(0, y(k.range) - 52)}px`;
    };
    svg.onpointerleave = () => { tip.hidden = true; };
  };
  new ResizeObserver(draw).observe(box);
}

// Bars above the line = bought more, below = sold more. Both charts use the same height for the same money.
export function flowChart(box, rows, key, max, name) {
  const tip = h('div', { class: 'tip', hidden: true }), svg = s('svg', { class: 'chart', role: 'img', 'aria-label': `${name}, day by day. The same numbers are in the table below.` });
  box.replaceChildren(svg, tip);
  const days = [...rows].reverse();
  const draw = () => {
    const W = box.clientWidth, H = W < 520 ? 200 : 240;
    if (!W) return;
    const m = { l: 0, r: 0, t: 8, b: 24 }, mid = m.t + (H - m.t - m.b) / 2, bw = (W - m.l - m.r) / days.length, y = (v) => Math.abs(v) / max * (H - m.t - m.b) / 2, kids = [];
    days.forEach((d, i) => {
      const v = d[key], hh = Math.max(1.5, y(v)), x = m.l + i * bw + 1;
      kids.push(s('rect', { x, y: v >= 0 ? mid - hh : mid, width: Math.max(2, bw - 2), height: hh, rx: Math.min(3, bw / 4), class: v >= 0 ? 'barup' : 'bardn' }));
    });
    kids.push(s('line', { x1: 0, x2: W, y1: mid, y2: mid, class: 'zero' }), s('text', { x: 0, y: H - 5, class: 'ax' }, day(days[0].date, false)), s('text', { x: W, y: H - 5, class: 'ax', 'text-anchor': 'end' }, day(days.at(-1).date, false)));
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H); svg.replaceChildren(...kids);
    svg.onpointermove = (e) => {
      const i = clamp(Math.floor((e.clientX - svg.getBoundingClientRect().left) / bw), 0, days.length - 1), d = days[i], v = d[key];
      tip.hidden = false; tip.replaceChildren(h('b', {}, `${v >= 0 ? 'Bought' : 'Sold'} ${money(Math.round(Math.abs(v)))} crore more`), ` ${day(d.date)}`);
      tip.style.left = `${clamp(i * bw + bw / 2, 130, W - 130)}px`; tip.style.top = `${v >= 0 ? Math.max(0, mid - y(v) - 42) : mid - 42}px`;
    };
    svg.onpointerleave = () => { tip.hidden = true; };
  };
  new ResizeObserver(draw).observe(box);
}
