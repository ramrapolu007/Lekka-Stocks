// Small helpers used everywhere.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// Build an element. Text always goes in as text, never as HTML, so a headline can never run code.
export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') for (const [a, b] of Object.entries(v)) e.style.setProperty(a, b);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(3).filter((k) => k != null && k !== false));
  return e;
}
const NS = 'http://www.w3.org/2000/svg';
export function s(tag, props = {}, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) if (v != null) e.setAttribute(k, v);
  e.append(...kids.flat(3).filter((k) => k != null && k !== false));
  return e;
}

const SIGN = { INR: '₹', USD: '$', GBP: '£', EUR: '€', JPY: '¥' };
export function money(x, cur = 'INR') {
  if (x == null || !isFinite(x)) return 'not known';
  if (cur === '') return Math.round(x).toLocaleString('en-IN'); // points of an index, not money
  const a = Math.abs(x), big = cur === 'INR' ? 1000 : 10000;
  const t = a.toLocaleString(cur === 'INR' ? 'en-IN' : 'en-US',
    a >= big ? { maximumFractionDigits: 0 } : { minimumFractionDigits: a % 1 ? 2 : 0, maximumFractionDigits: 2 });
  return (x < 0 ? '-' : '') + (SIGN[cur] ? SIGN[cur] + t : `${t} ${cur}`);
}
export const pct = (v, d = 1) => {
  if (v == null) return '–';
  const t = Math.abs(v).toFixed(d);
  return `${Number(t) === 0 ? '' : v > 0 ? '+' : '−'}${t}%`;
};
export const dir = (v) => (v > 0.05 ? 'up' : v < -0.05 ? 'down' : 'flat');
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function day(iso, year = true) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });
}
export function ago(t) {
  const x = Math.max(0, Date.now() / 1000 - t);
  if (x < 60) return 'just now';
  if (x < 3600) return plural(Math.floor(x / 60), 'minute') + ' ago';
  if (x < 86400) return plural(Math.floor(x / 3600), 'hour') + ' ago';
  return plural(Math.floor(x / 86400), 'day') + ' ago';
}
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Arrow shapes, so good and bad never depend on colour alone.
export function mark(d) {
  const p = d === 'up' || d === 'good' ? 'M6 1 11.5 11H.5Z' : d === 'down' || d === 'bad' ? 'M6 11 .5 1h11Z' : 'M1 4.5h10v3H1Z';
  return s('svg', { viewBox: '0 0 12 12', class: 'mark', 'aria-hidden': 'true' }, s('path', { d: p, fill: 'currentColor' }));
}
