// A tiny geometry kit for the icon drawings (M14-T43). No dependencies.
//
// A drawing is a list of shapes. A shape is a path (flattened to points) that is stroked,
// filled, or both. `outline()` turns every stroke into filled capsules (one per segment, all
// with the same winding), so the exported SVG holds one filled path and no stroke at all.

export const STROKE = 1.5;
const R = STROKE / 2;
const FLATNESS = 0.015; // largest distance of a flattened curve from the true curve, in pt

const rad = (deg) => (deg * Math.PI) / 180;

/** A path builder. Angles are degrees in SVG space: 0 is +x, 90 is down (clockwise on screen). */
export class Path {
  constructor() {
    this.subpaths = [];
    this.cur = null;
  }
  M(x, y) {
    this.cur = { pts: [[x, y]], closed: false };
    this.subpaths.push(this.cur);
    return this;
  }
  L(x, y) {
    this.cur.pts.push([x, y]);
    return this;
  }
  Q(cx, cy, x, y) {
    const [x0, y0] = this.cur.pts[this.cur.pts.length - 1];
    const n = stepsFor(Math.hypot(cx - x0, cy - y0) + Math.hypot(x - cx, y - cy));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      this.cur.pts.push([u * u * x0 + 2 * u * t * cx + t * t * x, u * u * y0 + 2 * u * t * cy + t * t * y]);
    }
    return this;
  }
  C(c1x, c1y, c2x, c2y, x, y) {
    const [x0, y0] = this.cur.pts[this.cur.pts.length - 1];
    const len = Math.hypot(c1x - x0, c1y - y0) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(x - c2x, y - c2y);
    const n = stepsFor(len);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      this.cur.pts.push([
        u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x,
        u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y,
      ]);
    }
    return this;
  }
  /** Elliptical arc by centre, from angle a0 to a1 (either direction); joins the current point with a line. */
  A(cx, cy, rx, ry, a0, a1, rot = 0) {
    const span = Math.abs(a1 - a0);
    const r = Math.max(rx, ry, 0.5);
    const n = Math.max(2, Math.ceil(rad(span) / (2 * Math.acos(Math.max(0, 1 - FLATNESS / r)))));
    const cr = Math.cos(rad(rot));
    const sr = Math.sin(rad(rot));
    for (let i = 0; i <= n; i++) {
      const a = rad(a0 + ((a1 - a0) * i) / n);
      const px = rx * Math.cos(a);
      const py = ry * Math.sin(a);
      const pt = [cx + px * cr - py * sr, cy + px * sr + py * cr];
      if (!this.cur) this.M(pt[0], pt[1]);
      else this.cur.pts.push(pt);
    }
    return this;
  }
  Z() {
    this.cur.closed = true;
    return this;
  }
}

function stepsFor(controlLength) {
  return Math.max(6, Math.ceil(Math.sqrt(controlLength) * 5));
}

/** A polyline with rounded corners (radius r, shrunk where a side is short). */
export function poly(points, r = 1.5, closed = false) {
  const p = new Path();
  const n = points.length;
  const corner = (i) => {
    const a = points[(i - 1 + n) % n];
    const v = points[i];
    const b = points[(i + 1) % n];
    const la = Math.hypot(a[0] - v[0], a[1] - v[1]);
    const lb = Math.hypot(b[0] - v[0], b[1] - v[1]);
    const t = Math.min(r, la / 2, lb / 2);
    return {
      v,
      from: [v[0] + ((a[0] - v[0]) / la) * t, v[1] + ((a[1] - v[1]) / la) * t],
      to: [v[0] + ((b[0] - v[0]) / lb) * t, v[1] + ((b[1] - v[1]) / lb) * t],
    };
  };
  if (closed) {
    const first = corner(0);
    p.M(first.to[0], first.to[1]);
    for (let i = 1; i <= n; i++) {
      const c = corner(i % n);
      p.L(c.from[0], c.from[1]).Q(c.v[0], c.v[1], c.to[0], c.to[1]);
    }
    p.Z();
  } else {
    p.M(points[0][0], points[0][1]);
    for (let i = 1; i < n - 1; i++) {
      const c = corner(i);
      p.L(c.from[0], c.from[1]).Q(c.v[0], c.v[1], c.to[0], c.to[1]);
    }
    p.L(points[n - 1][0], points[n - 1][1]);
  }
  return p;
}

export function line(x1, y1, x2, y2) {
  return new Path().M(x1, y1).L(x2, y2);
}
export function circle(cx, cy, r) {
  return new Path().A(cx, cy, r, r, 0, 360).Z();
}
export function ellipse(cx, cy, rx, ry, rot = 0) {
  return new Path().A(cx, cy, rx, ry, 0, 360, rot).Z();
}
export function rrect(x, y, w, h, r) {
  return poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], r, true);
}
/** A dot: a stroke of no length, so it is as wide as the stroke. */
export function dot(x, y) {
  return new Path().M(x, y).L(x + 0.001, y);
}

/** Shapes. */
export const stroke = (p) => ({ p, stroke: true, fill: false });
export const fill = (p) => ({ p, stroke: false, fill: true });
/** A filled shape whose outline is also stroked, which rounds its corners by the stroke radius. */
export const solid = (p) => ({ p, stroke: true, fill: true });

const f = (n) => {
  const s = (Math.round(n * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '');
  return s === '-0' || s === '' ? '0' : s;
};

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

function dedupe(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) out.push(p);
  }
  if (out.length > 1) {
    const a = out[0];
    const b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) out.pop();
  }
  return out;
}

/** One segment with round caps as a closed path: two lines and two half circles, clockwise on screen. */
function capsule([x1, y1], [x2, y2]) {
  let dx = x2 - x1;
  let dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) {
    dx = 1;
    dy = 0;
  } else {
    dx /= len;
    dy /= len;
  }
  const nx = dy * R;
  const ny = -dx * R;
  const a1 = [x1 + nx, y1 + ny];
  const b1 = [x2 + nx, y2 + ny];
  const b2 = [x2 - nx, y2 - ny];
  const a2 = [x1 - nx, y1 - ny];
  const r = f(R);
  return `M${f(a1[0])} ${f(a1[1])}L${f(b1[0])} ${f(b1[1])}A${r} ${r} 0 0 1 ${f(b2[0])} ${f(b2[1])}L${f(a2[0])} ${f(a2[1])}A${r} ${r} 0 0 1 ${f(a1[0])} ${f(a1[1])}Z`;
}

/**
 * Turn shapes into one SVG path string of filled shapes, no strokes. Every capsule and every
 * polygon is clockwise on screen, so the default non-zero fill rule gives their union.
 */
export function outline(shapes) {
  const parts = [];
  for (const s of shapes) {
    for (const sp of s.p.subpaths) {
      let pts = dedupe(sp.pts);
      if (s.fill && pts.length >= 3) {
        if (signedArea(pts) < 0) pts = pts.slice().reverse();
        parts.push(`M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z`);
      }
      if (s.stroke) {
        const segs = [];
        for (let i = 0; i < pts.length - 1; i++) segs.push([pts[i], pts[i + 1]]);
        if (pts.length >= 3 && (sp.closed || s.fill)) segs.push([pts[pts.length - 1], pts[0]]);
        if (segs.length === 0) segs.push([sp.pts[0], sp.pts[sp.pts.length - 1]]);
        for (const [a, b] of segs) parts.push(capsule(a, b));
      }
    }
  }
  return parts.join('');
}

/** The exported SVG: 24 by 24, one path, black, no stroke, no gradient, no opacity, no raster, no text. */
export function toSvg(name, shapes) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><title>${name}</title><path fill="#000" d="${outline(shapes)}"/></svg>\n`;
}
