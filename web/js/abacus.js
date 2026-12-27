// The abacus. Each wire is a kind of business, each bead is a company.
// Right of the bar = up, left of the bar = down. Beads slide when prices change.
import { calm, clamp } from './util.js';

const C = { up: '#0b6e43', down: '#c81e2b', flat: '#8a7490', sun: '#ffc629', ink: '#2a1033' };

// Keep beads in order and never on top of each other, moving each as little as possible.
export function spread(targets, gap, lo, hi) {
  const blocks = [];
  targets.forEach((t, i) => {
    let b = { sum: t - i * gap, n: 1 };
    while (blocks.length && blocks.at(-1).sum / blocks.at(-1).n > b.sum / b.n) {
      const a = blocks.pop();
      b = { sum: a.sum + b.sum, n: a.n + b.n };
    }
    blocks.push(b);
  });
  const last = (targets.length - 1) * gap;
  return blocks.flatMap((b) => Array(b.n).fill(clamp(b.sum / b.n, Math.min(lo, hi - last), hi - last))).map((y, i) => y + i * gap);
}
const nice = (x) => [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100, 150, 200].find((n) => n >= x) || 300;

export class Abacus {
  constructor(canvas, pick) {
    this.cv = canvas; this.g = canvas.getContext('2d'); this.pick = pick;
    this.beads = new Map(); this.key = 'day'; this.market = ''; this.dark = 0; this.box = null; this.over = null; this.running = false;
    this.onHover = () => {};
    new ResizeObserver(() => this.layout()).observe(canvas);
    canvas.addEventListener('pointermove', (e) => this.hover(e));
    canvas.addEventListener('pointerleave', () => { this.over = null; this.onHover(null); this.wake(); });
    canvas.addEventListener('click', (e) => { this.hover(e); if (this.over) this.pick(this.over.row.symbol); });
  }

  value(r) { return this.key === 'lean' ? (r.guess ? r.guess.strength * 100 : null) : r[this.key]; }

  set(rows, { key = this.key, market = this.market } = {}) {
    const fresh = market !== this.market || !this.beads.size;
    this.key = key; this.market = market; this.rows = rows;
    this.groups = [...new Set(this.rows.map((r) => r.group))];
    if (fresh) this.beads = new Map();
    this.layout();
  }

  // top and bottom are fractions of the canvas height: the frame grows while you scroll
  frame(top, bottom, dark, left = 0, right = 0) {
    this.box = { top, bottom, left, right }; this.dark = dark; this.layout();
  }

  layout() {
    if (!this.rows || !this.box) return;
    const r = this.cv.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    if (!r.width) return;
    if (this.cv.width !== Math.round(r.width * dpr) || this.cv.height !== Math.round(r.height * dpr)) {
      this.cv.width = Math.round(r.width * dpr); this.cv.height = Math.round(r.height * dpr);
    }
    this.dpr = dpr; this.w = r.width;
    const small = r.width < 760, pad = small ? 12 : Math.max(24, (r.width - 1320) / 2);
    const f = this.f = { x0: pad + this.box.left * r.width, x1: r.width - pad - this.box.right * r.width, y0: this.box.top * r.height, y1: this.box.bottom * r.height, t: small ? 9 : 14, small };
    f.lab = small ? 0 : Math.min(210, (f.x1 - f.x0) * 0.2);
    f.a = f.x0 + f.t + f.lab + 14; f.b = f.x1 - f.t - 14; f.foot = small ? 20 : 26;
    const n = this.groups.length, H = f.y1 - f.y0 - 2 * f.t - f.foot;
    f.row = H / n;
    const bh = clamp(f.row * (small ? 0.46 : 0.56), 9, 46);
    // the busiest half wire decides how wide a bead may be, so no bead is ever pushed over the middle bar
    const most = Math.max(1, ...this.groups.flatMap((g) => [0, 1].map((up) => this.rows.filter((x) => x.group === g && this.value(x) != null && (this.value(x) >= 0) == up).length)));
    f.bw = Math.min(bh * 0.62, (f.b - f.a) / 2 / (most + 0.6) - 2); f.bh = bh;
    const v = this.rows.map((x) => Math.abs(this.value(x) ?? 0)).sort((a, b) => a - b);
    f.max = this.key === 'lean' ? 50 : nice(v[Math.floor(v.length * 0.94)] || 1);
    const mid = (f.a + f.b) / 2, X = (val) => mid + clamp(val / f.max, -1, 1) * (f.b - f.a - f.bw * 2) / 2;
    f.mid = mid;
    this.groups.forEach((name, gi) => {
      const list = this.rows.filter((x) => x.group === name && this.value(x) != null).sort((a, b) => this.value(a) - this.value(b));
      const at = list.map((x) => X(this.value(x))), cut = list.filter((x) => this.value(x) < 0).length, half = f.bw / 2;
      const xs = [...spread(at.slice(0, cut), f.bw + 2, f.a + half, mid - half - 3), ...spread(at.slice(cut), f.bw + 2, mid + half + 3, f.b - half)];
      const y = f.y0 + f.t + f.row * (gi + (small ? 0.62 : 0.55));
      list.forEach((row, i) => {
        let b = this.beads.get(row.symbol);
        if (!b) { b = { x: this.value(row) >= 0 ? this.w + 60 + i * 24 : -60 - (list.length - i) * 24, v: 0 }; this.beads.set(row.symbol, b); }
        Object.assign(b, { row, tx: xs[i], y, end: i === 0 || i === list.length - 1, first: i === 0, alone: list.length < 2 });
        if (calm()) b.x = b.tx;
      });
    });
    this.wake();
  }

  hover(e) {
    const r = this.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, d = 1e9;
    for (const b of this.beads.values()) {
      const dx = Math.abs(b.x - x), dy = Math.abs(b.y - y);
      if (dx < Math.max(14, this.f.bw * 0.7) && dy < Math.max(18, this.f.bh * 0.7) && dx + dy < d) { best = b; d = dx + dy; }
    }
    this.cv.style.cursor = best ? 'pointer' : '';
    if (best !== this.over) { this.over = best; this.onHover(best && { row: best.row, x: best.x, y: best.y - this.f.bh / 2, value: this.value(best.row) }); this.wake(); }
  }

  wake() { if (!this.running) { this.running = true; requestAnimationFrame(() => this.tick()); } }

  tick() {
    let moving = false;
    for (const b of this.beads.values()) {
      b.v = (b.v + (b.tx - b.x) * 0.045) * 0.74; b.x += b.v;
      if (Math.abs(b.v) + Math.abs(b.tx - b.x) > 0.15) moving = true; else { b.x = b.tx; b.v = 0; }
    }
    this.draw();
    this.running = moving;
    if (moving) requestAnimationFrame(() => this.tick());
  }

  draw() {
    const { g, f, dpr } = this;
    if (!f) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.cv.height);
    const wood = this.dark > 0.5 ? C.sun : C.ink, text = this.dark > 0.5 ? '#fff' : C.ink;
    const font = (px, w = 600, wd = 'normal') => { g.font = `${w} ${px}px "Anek", sans-serif`; try { g.fontStretch = wd; } catch { /* old browser */ } };
    // frame
    g.fillStyle = wood;
    const bar = (x, y, w, hh, r) => { g.beginPath(); g.roundRect(x, y, w, hh, r); g.fill(); };
    bar(f.x0, f.y0, f.x1 - f.x0, f.t, f.t / 2);
    bar(f.x0, f.y1 - f.foot - f.t, f.x1 - f.x0, f.t, f.t / 2);
    bar(f.x0, f.y0, f.t, f.y1 - f.foot - f.y0, f.t / 2);
    bar(f.x1 - f.t, f.y0, f.t, f.y1 - f.foot - f.y0, f.t / 2);
    // the bar in the middle = no change
    g.globalAlpha = 0.9; bar(f.mid - 2, f.y0, 4, f.y1 - f.foot - f.y0, 2); g.globalAlpha = 1;
    // wires and names
    g.textBaseline = 'middle';
    this.groups.forEach((name, i) => {
      const y = f.y0 + f.t + f.row * (i + (f.small ? 0.62 : 0.55));
      g.strokeStyle = wood; g.lineWidth = f.small ? 1.5 : 2.5; g.globalAlpha = 0.55;
      g.beginPath(); g.moveTo(f.small ? f.x0 + f.t : f.a - 14, y); g.lineTo(f.x1 - f.t, y); g.stroke(); g.globalAlpha = 1;
      g.fillStyle = text; g.textAlign = 'left';
      font(f.small ? 13 : clamp(f.row * 0.26, 14, 18), 600);
      if (f.small) g.fillText(name, f.x0 + f.t + 7, y - f.row * 0.42);
      else wrap(g, name, f.x0 + f.t + 16, y, f.lab - 20, 19);
    });
    // beads
    for (const b of this.beads.values()) if (b !== this.over) this.bead(b);
    // names of the two ends of each wire
    if (!f.small) {
      font(13, 600);
      for (const b of this.beads.values()) {
        if (!b.end || b.alone) continue;
        g.fillStyle = text; g.textAlign = b.first ? 'right' : 'left';
        const x = b.x + (b.first ? -1 : 1) * (f.bw / 2 + 7), label = b.row.name.replace(/ \(.*/, ''), w = g.measureText(label).width;
        const over = (x - f.mid) * (x + (b.first ? -w : w) - f.mid) < 0; // never write across the middle bar
        if (!over && (b.first ? x - w > f.a - 6 : x + w < f.b + 8)) g.fillText(label, x, b.y - Math.min(11, f.bh * 0.3));
      }
    }
    if (this.over) this.bead(this.over, 1.28);
    // scale
    g.fillStyle = text; font(f.small ? 13 : 15, 600);
    const y = f.y1 - f.foot / 2 + 3, u = this.key === 'lean' ? ['Weaker', 'Same as others', 'Stronger'] : [`−${f.max}%`, 'No change', `+${f.max}%`];
    g.textAlign = 'left'; g.fillText(u[0], f.a, y); g.textAlign = 'center'; g.fillText(u[1], f.mid, y); g.textAlign = 'right'; g.fillText(u[2], f.b, y);
  }

  bead(b, k = 1) {
    const { g, f } = this, w = f.bw * k, hh = f.bh * k, v = this.value(b.row) ?? 0;
    const lim = this.key === 'lean' ? 30 : 0.05, col = v > lim ? C.up : v < -lim ? C.down : C.flat;
    g.save(); g.translate(b.x, b.y);
    if (this.key === 'lean' && Math.abs(v) <= lim) g.globalAlpha = 0.75;
    // two cones joined at the middle, like a real abacus bead
    g.beginPath(); g.moveTo(-w * 0.17, -hh / 2); g.lineTo(w * 0.17, -hh / 2); g.quadraticCurveTo(w * 0.3, -hh * 0.14, w / 2, 0);
    g.quadraticCurveTo(w * 0.3, hh * 0.14, w * 0.17, hh / 2); g.lineTo(-w * 0.17, hh / 2); g.quadraticCurveTo(-w * 0.3, hh * 0.14, -w / 2, 0);
    g.quadraticCurveTo(-w * 0.3, -hh * 0.14, -w * 0.17, -hh / 2); g.closePath();
    g.fillStyle = col; g.fill(); g.clip();
    g.fillStyle = 'rgba(255,255,255,.2)'; g.fillRect(-w * 0.12, -hh / 2, w * 0.13, hh);
    g.fillStyle = 'rgba(20,0,25,.2)'; g.fillRect(w * 0.2, -hh / 2, w * 0.4, hh);
    g.restore();
  }
}

function wrap(g, text, x, y, max, lh) {
  const lines = [''];
  for (const w of text.split(' ')) {
    const t = lines.at(-1) ? `${lines.at(-1)} ${w}` : w;
    if (g.measureText(t).width > max && lines.at(-1)) lines.push(w); else lines[lines.length - 1] = t;
  }
  lines.forEach((l, i) => g.fillText(l, x, y + (i - (lines.length - 1) / 2) * lh));
}
