/* SPDX-License-Identifier: Apache-2.0 */
// Pure curve geometry. A path is {closed, nodes}; a node is {x, y, i, o, k}: i / o are the incoming / outgoing
// control handles relative to the node ([dx, dy] or null), k is 'c' cusp, 's' smooth or 'y' symmetrical.

export const node = (x, y, i = null, o = null, k = 'c') => ({ x, y, i, o, k });
const K = 0.5522847498307936;
const round = (v) => Math.round(v * 1e4) / 1e4 || 0;

/** Compact arrays for storage, and back. */
export const pack = (paths) => paths.map((p) => ({ c: p.closed ? 1 : 0, n: p.nodes.map((n) => (!n.i && !n.o && n.k === 'c' ? [round(n.x), round(n.y)]
  : [round(n.x), round(n.y), ...(n.i ? n.i.map(round) : [0, 0]), ...(n.o ? n.o.map(round) : [0, 0]), n.k])) }));
const handle = (x, y) => (x || y ? [x, y] : null);
export const unpack = (packed) => packed.map((p) => ({ closed: !!p.c, nodes: p.n.map((a) => (a.length < 3 ? node(a[0], a[1]) : node(a[0], a[1], handle(a[2], a[3]), handle(a[4], a[5]), a[6]))) }));

export const segmentCount = (p) => (p.nodes.length < 2 ? 0 : p.closed ? p.nodes.length : p.nodes.length - 1);
/** Segment i as four control points, plus whether it is straight. */
export function segment(p, i) {
  const a = p.nodes[i], b = p.nodes[(i + 1) % p.nodes.length];
  const c = [[a.x, a.y], [a.x + (a.o?.[0] || 0), a.y + (a.o?.[1] || 0)], [b.x + (b.i?.[0] || 0), b.y + (b.i?.[1] || 0)], [b.x, b.y]];
  return { c, line: !a.o && !b.i };
}
export const bezier = (c, t) => {
  const u = 1 - t;
  return [0, 1].map((k) => u * u * u * c[0][k] + 3 * u * u * t * c[1][k] + 3 * u * t * t * c[2][k] + t * t * t * c[3][k]);
};
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export function split(c, t) {
  const a = lerp(c[0], c[1], t), b = lerp(c[1], c[2], t), d = lerp(c[2], c[3], t);
  const e = lerp(a, b, t), f = lerp(b, d, t), m = lerp(e, f, t);
  return [[c[0], a, e, m], [m, f, d, c[3]]];
}
/** The part of a cubic between two parameters; t0 > t1 gives it reversed. */
export function subCurve(c, t0, t1) {
  if (t0 > t1) return subCurve(c, t1, t0).slice().reverse();
  const right = t0 > 0 ? split(c, t0)[1] : c;
  return t1 < 1 ? split(right, (t1 - t0) / (1 - t0))[0] : right;
}

export const STEPS = 24;
/** A path as points [x, y]. A closed path does not repeat its first point. */
export function flatten(p, steps = STEPS) {
  if (!p.nodes.length) return [];
  const out = [[p.nodes[0].x, p.nodes[0].y]];
  for (let i = 0; i < segmentCount(p); i++) {
    const s = segment(p, i);
    const n = s.line ? 1 : steps;
    for (let j = 1; j <= n; j++) out.push(j === n ? s.c[3] : bezier(s.c, j / n));
  }
  if (p.closed && out.length > 1) out.pop();
  return out;
}

export function bounds(paths) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of paths) for (const [x, y] of flatten(p)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return x0 === Infinity ? { x0: 0, y0: 0, x1: 0, y1: 0 } : { x0, y0, x1, y1 };
}

/** Affine matrix [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f. */
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const linear = (m, h) => (h ? [m[0] * h[0] + m[2] * h[1], m[1] * h[0] + m[3] * h[1]] : null);
export const transform = (paths, m) => paths.map((p) => ({ closed: p.closed, nodes: p.nodes.map((n) => { const [x, y] = apply(m, n.x, n.y); return node(x, y, linear(m, n.i), linear(m, n.o), n.k); }) }));
export const translation = (x, y) => [1, 0, 0, 1, x, y];
/** The matrix of a block reference whose block has its base at (0, 0). */
export const insertMatrix = (e) => { const c = Math.cos(e.rot || 0), s = Math.sin(e.rot || 0), sx = e.sx ?? 1, sy = e.sy ?? 1; return [c * sx, s * sx, -s * sy, c * sy, e.x || 0, e.y || 0]; };

// ------------------------------------------------------------------ primitive shapes
export function rect(a, b, r = 0) {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  r = Math.max(0, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2));
  if (!r) return { closed: true, nodes: [node(x0, y0), node(x1, y0), node(x1, y1), node(x0, y1)] };
  const h = r * K;
  return { closed: true, nodes: [
    node(x0 + r, y0, [-h, 0], null), node(x1 - r, y0, null, [h, 0]), node(x1, y0 + r, [0, -h], null), node(x1, y1 - r, null, [0, h]),
    node(x1 - r, y1, [h, 0], null), node(x0 + r, y1, null, [-h, 0]), node(x0, y1 - r, [0, h], null), node(x0, y0 + r, null, [0, -h]),
  ] };
}
export function ellipse(cx, cy, rx, ry) {
  const hx = rx * K, hy = ry * K;
  return { closed: true, nodes: [
    node(cx + rx, cy, [0, -hy], [0, hy], 'y'), node(cx, cy + ry, [hx, 0], [-hx, 0], 'y'),
    node(cx - rx, cy, [0, hy], [0, -hy], 'y'), node(cx, cy - ry, [-hx, 0], [hx, 0], 'y'),
  ] };
}
export function polygon(cx, cy, r, sides, start = Math.PI / 2) {
  return { closed: true, nodes: Array.from({ length: sides }, (_, i) => { const a = start + i * 2 * Math.PI / sides; return node(cx + r * Math.cos(a), cy + r * Math.sin(a)); }) };
}
export function star(cx, cy, r, points, inner = 0.45, start = Math.PI / 2) {
  return { closed: true, nodes: Array.from({ length: points * 2 }, (_, i) => { const a = start + i * Math.PI / points, q = i % 2 ? r * inner : r; return node(cx + q * Math.cos(a), cy + q * Math.sin(a)); }) };
}
/** A polyline with DXF bulges (b = tan of a quarter of the arc's angle) as a path with cubic arcs. */
export function fromBulge(pts, closed) {
  const nodes = pts.map((p) => node(p.x, p.y));
  const count = closed ? pts.length : pts.length - 1;
  const arcs = [];
  for (let i = 0; i < count; i++) {
    const b = pts[i].b || 0;
    if (!b) continue;
    const a = pts[i], z = pts[(i + 1) % pts.length];
    const dx = z.x - a.x, dy = z.y - a.y, k = (1 - b * b) / (4 * b);
    const cx = (a.x + z.x) / 2 - dy * k, cy = (a.y + z.y) / 2 + dx * k;
    arcs.push({ i, cx, cy, r: Math.hypot(a.x - cx, a.y - cy), a0: Math.atan2(a.y - cy, a.x - cx), theta: 4 * Math.atan(b) });
  }
  // from the last segment back, so earlier indices stay right as nodes are inserted
  for (const s of arcs.reverse()) {
    const n = Math.max(1, Math.ceil(Math.abs(s.theta) / (Math.PI / 2) - 1e-9)), step = s.theta / n, h = (4 / 3) * Math.tan(step / 4) * s.r;
    const tan = (a) => [-Math.sin(a) * h, Math.cos(a) * h];
    nodes[s.i].o = tan(s.a0);
    const end = tan(s.a0 + s.theta);
    nodes[(s.i + 1) % nodes.length].i = [-end[0], -end[1]];
    const mids = [];
    for (let j = 1; j < n; j++) { const a = s.a0 + step * j, v = tan(a); mids.push(node(s.cx + s.r * Math.cos(a), s.cy + s.r * Math.sin(a), [-v[0], -v[1]], v, 's')); }
    nodes.splice(s.i + 1, 0, ...mids);
  }
  return { closed: !!closed, nodes };
}

// ------------------------------------------------------------------ freehand
function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
export function simplify(pts, tol) {
  if (pts.length < 3) return pts.slice();
  let worst = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) { const d = distToSegment(pts[i], pts[0], pts[pts.length - 1]); if (d > worst) { worst = d; at = i; } }
  return worst <= tol ? [pts[0], pts[pts.length - 1]] : [...simplify(pts.slice(0, at + 1), tol).slice(0, -1), ...simplify(pts.slice(at), tol)];
}
/** Smooth curve through points; corners sharper than about 70 degrees stay sharp. */
export function smoothThrough(pts, closed = false) {
  const n = pts.length;
  return { closed, nodes: pts.map((p, i) => {
    const out = node(p[0], p[1]);
    if (!closed && (i === 0 || i === n - 1)) return out;
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]], lu = Math.hypot(...u), lv = Math.hypot(...v);
    const d = [b[0] - a[0], b[1] - a[1]], ld = Math.hypot(...d);
    if (!lu || !lv || !ld || (u[0] * v[0] + u[1] * v[1]) / (lu * lv) < 0.34) return out;
    out.i = [-d[0] / ld * lu / 3, -d[1] / ld * lu / 3];
    out.o = [d[0] / ld * lv / 3, d[1] / ld * lv / 3];
    out.k = 's';
    return out;
  }) };
}
/** Pointer samples [[x, y]…] → a smoothed path; it closes when the stroke ends where it began. */
export function freehand(points, tol) {
  const clean = points.filter((p, i) => !i || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 1e-9);
  const closed = clean.length > 3 && Math.hypot(clean[0][0] - clean.at(-1)[0], clean[0][1] - clean.at(-1)[1]) <= tol * 4;
  const s = simplify(clean, tol);
  if (closed && s.length > 3) s.pop();
  return smoothThrough(s, closed && s.length > 2);
}
