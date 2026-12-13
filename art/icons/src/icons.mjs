// The drawings of the Cupmark icon set (M14-T43, option A). One function per icon.
//
// Grid: 24 by 24, 2 pt clear on every side, stroke 1.5 pt, round caps and joins, outline style. Centre
// lines stay between 2.75 and 21.25 so the stroke stays inside the 2 pt margin (a test measures every
// exported path). Corner radius: 1.5 pt by default; the values really used are listed on the sheet.
// Space between two separate strokes, and inside a counter, is at least 1.5 pt (README lists the
// exceptions). Fills only for the bean, the star and bookmark "on" twins, play and stop.
// Order: the six coffee concepts first, then the rest (the order of docs/design/icon-system.md).

import { Path, circle, dot, fill, line, poly, rrect, solid, stroke } from './geometry.mjs';

const P = () => new Path();
const deg = (d) => (d * Math.PI) / 180;

/** The bean: a solid body tilted 35 degrees, split by an S-shaped crease 1.7 pt wide. */
function bean() {
  const rx = 7.2;
  const ry = 10.2;
  const tilt = 35;
  const gap = 1.7;
  const crease = (y) => 2.1 * Math.sin((Math.PI * y) / ry);
  const steps = 48;
  const ys = Array.from({ length: steps + 1 }, (_, i) => -ry + (2 * ry * i) / steps);
  const w = (y) => rx * Math.sqrt(Math.max(0, 1 - (y * y) / (ry * ry)));
  const rot = ([x, y]) => [
    12 + x * Math.cos(deg(tilt)) - y * Math.sin(deg(tilt)),
    12 + x * Math.sin(deg(tilt)) + y * Math.cos(deg(tilt)),
  ];
  const half = (sign) => {
    const edge = ys.map((y) => [sign * w(y), y]);
    const mid = ys.map((y) => {
      const c = crease(y) + (sign * gap) / 2;
      const lim = w(y);
      return [sign > 0 ? Math.min(c, lim) : Math.max(c, -lim), y];
    });
    const p = P();
    const pts = [...edge, ...mid.reverse()].map(rot);
    p.M(pts[0][0], pts[0][1]);
    for (const [x, y] of pts.slice(1)) p.L(x, y);
    return p.Z();
  };
  return [fill(half(-1)), fill(half(1))];
}

function cloud() {
  return P()
    .M(7.25, 19)
    .L(17, 19)
    .Q(21.25, 19, 21.25, 15)
    .Q(21.25, 11.5, 17.75, 11.1)
    .Q(17.2, 6, 12.25, 6)
    .Q(8.25, 6, 7.25, 10)
    .Q(2.75, 10.25, 2.75, 14.75)
    .Q(2.75, 19, 7.25, 19)
    .Z();
}

function star(R, cy) {
  const pts = [];
  const r = R * 0.47;
  for (let i = 0; i < 10; i++) {
    const a = deg(-90 + i * 36);
    const rr = i % 2 === 0 ? R : r;
    pts.push([12 + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  return poly(pts, 1.1, true);
}

export const ICONS = {
  // ---- the six coffee concepts ----
  IconBean: bean,

  // A drum roaster seen from the side: hopper on top, drum, exhaust pipe, two feet.
  IconRoasterMark: () => [
    stroke(rrect(3.5, 8.5, 13, 9, 3)),
    stroke(poly([[5.5, 3.75], [14.5, 3.75], [11.75, 8.5], [8.25, 8.5]], 1.2, true)),
    stroke(line(16.5, 12.25, 21, 12.25)),
    stroke(line(7, 17.5, 7, 21)),
    stroke(line(13, 17.5, 13, 21)),
    stroke(line(3.5, 21, 16.5, 21)),
  ],

  // A pour-over dripper over a cup, and a plus: add a brew.
  IconAddBrew: () => [
    stroke(poly([[3.25, 3.75], [12, 3.75], [10, 10.25], [5.25, 10.25]], 1.2, true)),
    stroke(line(3.5, 13.25, 11.75, 13.25)),
    stroke(P().M(4.75, 13.25).L(4.75, 15.5).Q(4.75, 20.5, 7.6, 20.5).Q(10.5, 20.5, 10.5, 15.5).L(10.5, 13.25)),
    stroke(line(17.75, 4.25, 17.75, 9.75)),
    stroke(line(15, 7, 20.5, 7)),
  ],

  // A small cup on a saucer, and the lens of a camera above its handle: a photographed brew.
  IconCupShot: () => [
    stroke(P().M(3.25, 9.5).L(12, 9.5).L(12, 12.5).Q(12, 17.5, 7.6, 17.5).Q(3.25, 17.5, 3.25, 12.5).Z()),
    stroke(P().M(12, 11.75).L(14.5, 11.75).Q(16.5, 11.75, 16.5, 13.5).Q(16.5, 15.25, 14.5, 15.25).L(11.9, 15.25)),
    stroke(line(5.5, 4.5, 5.5, 6.5)),
    stroke(line(9.5, 4.5, 9.5, 6.5)),
    stroke(circle(18, 5.75, 3)),
    stroke(dot(18, 5.75)),
    stroke(line(3, 21, 13, 21)),
  ],

  // A plain cup with a handle on a saucer, two curls of steam: a coffee house (M14-T53, owner 2026-12-10).
  // No lens, so it never reads as the Brew Shot.
  IconCoffeeHouse: () => [
    stroke(P().M(4, 9.5).L(16, 9.5).L(16, 12.5).Q(16, 17.5, 10, 17.5).Q(4, 17.5, 4, 12.5).Z()),
    stroke(P().M(16, 11).L(18, 11).Q(20.75, 11, 20.75, 13.25).Q(20.75, 15.5, 18, 15.5).L(15.2, 15.5)),
    stroke(P().M(8, 6.5).C(6.75, 5.5, 9.25, 4.25, 8, 3)),
    stroke(P().M(12, 6.5).C(10.75, 5.5, 13.25, 4.25, 12, 3)),
    stroke(line(3, 20.5, 17, 20.5)),
  ],

  // Corner brackets and a scan line: read a bag.
  IconScan: () => [
    stroke(poly([[3.25, 8.5], [3.25, 3.25], [8.5, 3.25]], 2)),
    stroke(poly([[15.5, 3.25], [20.75, 3.25], [20.75, 8.5]], 2)),
    stroke(poly([[20.75, 15.5], [20.75, 20.75], [15.5, 20.75]], 2)),
    stroke(poly([[8.5, 20.75], [3.25, 20.75], [3.25, 15.5]], 2)),
    stroke(line(7, 12, 17, 12)),
  ],

  // A photograph: frame, hill line and sun.
  IconGallery: () => [
    stroke(rrect(3, 4.25, 18, 15.5, 2.75)),
    stroke(poly([[3, 16.5], [8.75, 11.25], [13.5, 16], [15.75, 13.75], [21, 16.5]], 1)),
    stroke(circle(16, 9.25, 1.5)),
  ],

  // ---- the rest ----
  IconBookmarkFill: () => [solid(poly([[6.75, 4.5], [17.25, 4.5], [17.25, 19.75], [12, 15.5], [6.75, 19.75]], 1.1, true))],

  IconClear: () => [
    stroke(circle(12, 12, 9.25)),
    stroke(line(8.75, 8.75, 15.25, 15.25)),
    stroke(line(15.25, 8.75, 8.75, 15.25)),
  ],

  IconClock: () => [
    stroke(circle(12, 12, 9.25)),
    stroke(poly([[12, 6.5], [12, 12], [15.75, 14.25]], 1)),
  ],

  IconCloudIssue: () => [
    stroke(cloud()),
    stroke(line(12, 9.5, 12, 12.5)),
    stroke(dot(12, 15.75)),
  ],

  IconCloudSlash: () => [stroke(cloud()), stroke(line(4.25, 3.75, 19.75, 20.25))],

  IconDeleteAccount: () => [
    stroke(circle(9, 8.25, 3.5)),
    stroke(P().M(3.25, 20.5).L(3.25, 19.5).Q(3.25, 14.75, 9, 14.75).Q(13.5, 14.75, 14.75, 17.5)),
    stroke(line(16.25, 3.5, 21.25, 8.5)),
    stroke(line(21.25, 3.5, 16.25, 8.5)),
  ],

  IconGroup: () => [
    stroke(circle(9, 8, 3.25)),
    stroke(P().M(3, 20.5).L(3, 19).Q(3, 14.5, 9, 14.5).Q(15, 14.5, 15, 19).L(15, 20.5)),
    stroke(P().M(15.75, 4.75).Q(18.25, 4.5, 19, 6.75).Q(19.75, 9.5, 17.25, 10.75)),
    stroke(P().M(18.25, 14.75).Q(21.25, 15.5, 21.25, 19).L(21.25, 20.5)),
  ],

  // A raised hand: four fingers 3.25 pt wide (1.75 pt between the lines of a finger), one outline, three dividers.
  IconHand: () => [
    stroke(poly([[5.5, 8.5], [8.75, 8.5], [8.75, 5.25], [12, 5.25], [12, 3.75], [15.25, 3.75], [15.25, 5.5], [18.5, 5.5], [18.5, 16], [14.5, 20.75], [9.5, 20.75], [5.5, 16]], 1.5, true)),
    stroke(line(8.75, 8.5, 8.75, 12.5)),
    stroke(line(12, 5.25, 12, 12.5)),
    stroke(line(15.25, 5.5, 15.25, 12.5)),
  ],

  IconHourglass: () => [
    stroke(line(5.5, 3.5, 18.5, 3.5)),
    stroke(line(5.5, 20.5, 18.5, 20.5)),
    stroke(P().M(7.25, 3.5).C(7.25, 8, 10.5, 10.5, 12, 12).C(13.5, 10.5, 16.75, 8, 16.75, 3.5)),
    stroke(P().M(7.25, 20.5).C(7.25, 16, 10.5, 13.5, 12, 12).C(13.5, 13.5, 16.75, 16, 16.75, 20.5)),
  ],

  IconList: () => [
    stroke(dot(4.25, 6)),
    stroke(dot(4.25, 12)),
    stroke(dot(4.25, 18)),
    stroke(line(9, 6, 20.75, 6)),
    stroke(line(9, 12, 20.75, 12)),
    stroke(line(9, 18, 20.75, 18)),
  ],

  IconLock: () => [
    stroke(rrect(4.75, 10.5, 14.5, 10.25, 2.75)),
    stroke(P().M(8, 10.5).L(8, 7.75).A(12, 7.75, 4, 4, 180, 360).L(16, 10.5)),
    stroke(line(12, 14.75, 12, 17.25)),
  ],

  IconPlay: () => [solid(poly([[7.5, 5.25], [19, 12], [7.5, 18.75]], 1.6, true))],

  // Counter-clockwise arrow: reset the timer.
  IconReset: () => {
    const cx = 12;
    const cy = 12;
    const r = 8;
    const head = -135;
    const tail = head + 300;
    const tip = [cx + r * Math.cos(deg(head)), cy + r * Math.sin(deg(head))];
    const dir = [Math.sin(deg(head)), -Math.cos(deg(head))];
    const arm = (a) => {
      const c = Math.cos(deg(a));
      const s = Math.sin(deg(a));
      const bx = -dir[0] * 3.5;
      const by = -dir[1] * 3.5;
      return [tip[0] + bx * c - by * s, tip[1] + bx * s + by * c];
    };
    return [
      stroke(P().A(cx, cy, r, r, tail, head)),
      stroke(P().M(...arm(-38)).L(tip[0], tip[1]).L(...arm(38))),
    ];
  },

  // A scalloped seal with a check mark: verified.
  IconSeal: () => {
    const p = P();
    const n = 160;
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * 2 * Math.PI;
      const rr = 8.5 + 0.75 * Math.cos(8 * t);
      const x = 12 + rr * Math.cos(t);
      const y = 12 + rr * Math.sin(t);
      if (i === 0) p.M(x, y);
      else p.L(x, y);
    }
    p.Z();
    return [stroke(p), stroke(poly([[8.25, 12.25], [11, 15], [15.75, 9.5]], 1))];
  },

  // A cog with eight teeth and a hub.
  IconSettings: () => {
    const pts = [];
    const teeth = 8;
    for (let i = 0; i < teeth; i++) {
      const base = (i / teeth) * 360 - 90;
      const half = 360 / teeth / 2;
      for (const [off, rr] of [[-half * 0.92, 7.1], [-half * 0.42, 9.3], [half * 0.42, 9.3], [half * 0.92, 7.1]]) {
        const a = deg(base + off);
        pts.push([12 + rr * Math.cos(a), 12 + rr * Math.sin(a)]);
      }
    }
    return [stroke(poly(pts, 0.9, true)), stroke(circle(12, 12, 2.9))];
  },

  IconShare: () => [
    stroke(line(12, 14.5, 12, 3.5)),
    stroke(poly([[8, 7.25], [12, 3.25], [16, 7.25]], 0.8)),
    stroke(P().M(8.5, 10.5).L(7, 10.5).Q(4.75, 10.5, 4.75, 12.75).L(4.75, 18.5).Q(4.75, 20.75, 7, 20.75).L(17, 20.75).Q(19.25, 20.75, 19.25, 18.5).L(19.25, 12.75).Q(19.25, 10.5, 17, 10.5).L(15.5, 10.5)),
  ],

  IconSignOut: () => [
    stroke(P().M(10, 3.5).L(6, 3.5).Q(4, 3.5, 4, 5.5).L(4, 18.5).Q(4, 20.5, 6, 20.5).L(10, 20.5)),
    stroke(line(9.5, 12, 20.5, 12)),
    stroke(poly([[16.75, 8.25], [20.5, 12], [16.75, 15.75]], 0.8)),
  ],

  IconStar: () => [stroke(star(9.6, 12.6))],
  IconStarFill: () => [solid(star(9.6, 12.8))],

  // A line chart on two axes.
  IconStatistics: () => [
    stroke(poly([[3.5, 3.5], [3.5, 20.5], [20.5, 20.5]], 1.2)),
    stroke(poly([[7.5, 15.5], [11.25, 10.5], [14.25, 13.25], [19.25, 6.5]], 1)),
  ],

  IconStop: () => [solid(rrect(5.5, 5.5, 13, 13, 2.2))],

  IconTrash: () => [
    stroke(line(3.75, 6.5, 20.25, 6.5)),
    stroke(poly([[9, 6.5], [9, 3.5], [15, 3.5], [15, 6.5]], 1)),
    stroke(poly([[5.75, 6.5], [6.75, 19], [8, 20.75], [16, 20.75], [17.25, 19], [18.25, 6.5]], 1.2)),
    stroke(line(10.25, 10.5, 10.25, 16.5)),
    stroke(line(13.75, 10.5, 13.75, 16.5)),
  ],

  IconWarning: () => [
    stroke(poly([[12, 3.5], [21, 19.5], [3, 19.5]], 2, true)),
    stroke(line(12, 9.25, 12, 12.5)),
    stroke(dot(12, 16)),
  ],
};

export const ORDER = Object.keys(ICONS);
