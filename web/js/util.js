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
  if (cur === '') return num(x); // points of an index, not money
  const a = Math.abs(x), big = cur === 'INR' ? 1000 : 10000;
  const t = a.toLocaleString(cur === 'INR' ? 'en-IN' : 'en-US',
    a >= big ? { maximumFractionDigits: 0 } : { minimumFractionDigits: a % 1 ? 2 : 0, maximumFractionDigits: 2 });
  return (x < 0 ? '-' : '') + (SIGN[cur] ? SIGN[cur] + t : `${t} ${cur}`);
}
// A plain number for tables and price lists: always two digits after the point, so columns line up.
export const num = (x, cur = 'INR') => (x == null || !isFinite(x) ? '–' : x.toLocaleString(cur === 'USD' ? 'en-US' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(x) < 1 ? 4 : 2 }));
export const signed = (x, cur) => (x == null ? '–' : `${x > 0.004 ? '+' : x < -0.004 ? '−' : ''}${Math.abs(x).toLocaleString(cur === 'USD' ? 'en-US' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export const cash = (x, cur) => (SIGN[cur] ? SIGN[cur] + num(x, cur) : `${num(x, cur)}${cur ? ` ${cur}` : ''}`); // the exact price, ₹1,228.80
export function count(v, cur = 'INR') { // 12,34,567 -> 12.35 lakh, 12345678 -> 1.23 crore or 12.3 million
  if (!v) return '–';
  const [a, b, c] = cur === 'USD' ? [[1e9, 'bn'], [1e6, 'mn'], [1e3, 'k']] : [[1e7, 'crore'], [1e5, 'lakh'], [1e3, 'k']];
  const u = v >= a[0] ? a : v >= b[0] ? b : c, n = v / u[0];
  return `${n.toLocaleString('en-IN', { maximumFractionDigits: n < 10 ? 2 : n < 100 ? 1 : 0 })} ${u[1]}`;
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
