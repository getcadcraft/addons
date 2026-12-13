/* SPDX-License-Identifier: Apache-2.0 */
// Pure Bezier path math. A sub-path is { closed, pts, smooth }: pts = [anchor, handle, handle, anchor, …] (3n+1
// points, the control polygon of a cubic spline); smooth[i] is true when anchor i keeps its handles in line.

export const P = (x, y) => ({ x, y });
export const add = (a, b) => P(a.x + b.x, a.y + b.y);
export const sub = (a, b) => P(a.x - b.x, a.y - b.y);
export const mul = (a, k) => P(a.x * k, a.y * k);
export const lerp = (a, b, t) => P(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const copy = (p) => P(p.x, p.y);

export const segCount = (s) => (s.pts.length - 1) / 3;
export const segsOf = (s) => Array.from({ length: segCount(s) }, (_, i) => s.pts.slice(3 * i, 3 * i + 4));
export const lineSeg = (a, b) => [copy(a), lerp(a, b, 1 / 3), lerp(a, b, 2 / 3), copy(b)];
export function fromSegs(segs, closed, smooth) {
  const pts = [copy(segs[0][0])];
  for (const s of segs) pts.push(copy(s[1]), copy(s[2]), copy(s[3]));
  return { closed, pts, smooth: smooth ?? new Array(segs.length + 1).fill(false) };
}
export function polyline(points, closed) {
  const all = closed ? [...points, points[0]] : points;
  return fromSegs(all.slice(1).map((p, i) => lineSeg(all[i], p)), closed);
}

export function evalSeg([a, b, c, d], t) {
  const u = 1 - t, k0 = u * u * u, k1 = 3 * u * u * t, k2 = 3 * u * t * t, k3 = t * t * t;
  return P(k0 * a.x + k1 * b.x + k2 * c.x + k3 * d.x, k0 * a.y + k1 * b.y + k2 * c.y + k3 * d.y);
}
export function splitSeg([a, b, c, d], t) {
  const ab = lerp(a, b, t), bc = lerp(b, c, t), cd = lerp(c, d, t), abc = lerp(ab, bc, t), bcd = lerp(bc, cd, t), m = lerp(abc, bcd, t);
  return [[a, ab, abc, m], [m, bcd, cd, d]];
}
export const reverseSeg = (s) => [s[3], s[2], s[1], s[0]];

function distToLine(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}
export const flatness = (s) => Math.max(distToLine(s[1], s[0], s[3]), distToLine(s[2], s[0], s[3]));

export function flattenSeg(s, tol, out = [], depth = 0) {
  if (depth >= 12 || flatness(s) <= tol) { out.push(s[3]); return out; }
  const [l, r] = splitSeg(s, 0.5);
  flattenSeg(l, tol, out, depth + 1);
  return flattenSeg(r, tol, out, depth + 1);
}
export function flatten(s, tol) {
  const out = [s.pts[0]];
  for (const g of segsOf(s)) flattenSeg(g, tol, out);
  return out;
}
/** Box of some sub-paths: the curves themselves (tight) or the control polygons. */
export function bbox(subs, tight = true) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of subs) {
    let pts = s.pts;
    if (tight) { const b = bbox([s], false); pts = flatten(s, Math.max(b.w, b.h) / 4000 || 1e-9); }
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
/** Flat [x, y, …] rings for a hatch. */
export function loopsOf(subs, tol) {
  const b = bbox(subs, false), e = tol ?? (Math.max(b.w, b.h) / 2000 || 1e-6);
  return subs.map((s) => {
    const pts = flatten(s, e);
    if (pts.length > 1 && dist(pts[0], pts[pts.length - 1]) < 1e-9) pts.pop();
    return pts.flatMap((p) => [p.x, p.y]);
  }).filter((l) => l.length >= 6);
}
export function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p.x * q.y - q.x * p.y; }
  return a / 2;
}
/** Even-odd point in flattened rings ([[{x, y}]]). */
export function inRings(p, rings) {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[i], b = r[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + (b.x - a.x) * (p.y - a.y) / (b.y - a.y)) inside = !inside;
    }
  }
  return inside;
}

/** The nearest place on a sub-path: { d, seg, t }. */
export function nearest(s, p) {
  let best = { d: Infinity, seg: 0, t: 0 };
  segsOf(s).forEach((g, i) => {
    let bt = 0, bd = Infinity;
    for (let k = 0; k <= 64; k++) { const d = dist(p, evalSeg(g, k / 64)); if (d < bd) { bd = d; bt = k / 64; } }
    for (let step = 1 / 64; step > 1e-10; step /= 2) {
      for (const t of [bt - step, bt + step]) if (t >= 0 && t <= 1) { const d = dist(p, evalSeg(g, t)); if (d < bd) { bd = d; bt = t; } }
    }
    if (bd < best.d) best = { d: bd, seg: i, t: bt };
  });
  return best;
}
export const anchorCount = (s) => (s.closed ? segCount(s) : segCount(s) + 1);
export function nearestAnchor(s, p) {
  let best = { i: 0, d: Infinity };
  for (let i = 0; i < anchorCount(s); i++) { const d = dist(s.pts[3 * i], p); if (d < best.d) best = { i, d }; }
  return best;
}
/** A new anchor on segment `seg` at t; the curve keeps its shape. */
export function addAnchor(s, seg, t) {
  const segs = segsOf(s);
  segs.splice(seg, 1, ...splitSeg(segs[seg], t));
  const smooth = s.smooth.slice();
  smooth.splice(seg + 1, 0, true);
  return fromSegs(segs, s.closed, smooth);
}
/** True when both handles lie on the chord. */
const straight = ([a, b, c, d]) => [b, c].every((p) => Math.abs((d.x - a.x) * (p.y - a.y) - (d.y - a.y) * (p.x - a.x)) <= 1e-6 * ((d.x - a.x) ** 2 + (d.y - a.y) ** 2));
/** The sub-path without anchor i (null when too little is left). The neighbours keep their outer handles; two straight sides become one straight side. */
export function deleteAnchor(s, i) {
  const segs = segsOf(s), n = segs.length;
  if (s.closed ? n <= 2 : n <= 1) return null;
  const smooth = s.smooth.slice(0, anchorCount(s));
  smooth.splice(i, 1);
  if (!s.closed && i === 0) segs.shift();
  else if (!s.closed && i === n) segs.pop();
  else {
    const a = (i - 1 + n) % n, b = i % n;
    const joined = straight(segs[a]) && straight(segs[b]) ? lineSeg(segs[a][0], segs[b][3]) : [segs[a][0], segs[a][1], segs[b][2], segs[b][3]];
    if (b === 0) { segs.pop(); segs[0] = joined; } else segs.splice(a, 2, joined);
  }
  if (s.closed) smooth.push(smooth[0]);
  return fromSegs(segs, s.closed, smooth);
}
/** Make anchor i smooth (handles in line, a third of the way to the neighbours) or a corner (handles pulled in). */
export function convertAnchor(s, i, smooth) {
  const out = { closed: s.closed, pts: s.pts.map(copy), smooth: s.smooth.slice() };
  const n = segCount(s), a = 3 * i, at = s.pts[a];
  const pi = a > 0 ? a - 1 : s.closed ? 3 * n - 1 : -1, ni = a < 3 * n ? a + 1 : s.closed ? 1 : -1;
  const prev = pi < 0 ? null : s.pts[pi - 2], next = ni < 0 ? null : s.pts[ni + 2];
  if (!smooth) {
    if (pi >= 0) out.pts[pi] = copy(at);
    if (ni >= 0) out.pts[ni] = copy(at);
  } else {
    const d = sub(next ?? at, prev ?? at), u = mul(d, 1 / (Math.hypot(d.x, d.y) || 1));
    if (pi >= 0) out.pts[pi] = sub(at, mul(u, dist(at, prev) / 3));
    if (ni >= 0) out.pts[ni] = add(at, mul(u, dist(at, next) / 3));
  }
  out.smooth[i] = !!smooth;
  if (s.closed && i === 0) out.smooth[n] = !!smooth;
  return out;
}
/** After one control point `k` was dragged from `from`: handles stay with their anchor; smooth handles stay in line. */
export function constrain(s, k, from) {
  const pts = s.pts.map(copy), last = pts.length - 1, to = pts[k], d = sub(to, from);
  const out = { closed: s.closed, pts, smooth: s.smooth };
  if (k % 3 === 0) {
    const hs = new Set();
    if (k > 0) hs.add(k - 1);
    if (k < last) hs.add(k + 1);
    if (s.closed && (k === 0 || k === last)) { hs.add(1); hs.add(last - 1); pts[0] = copy(to); pts[last] = copy(to); }
    for (const h of hs) pts[h] = add(pts[h], d);
    return out;
  }
  const a = k % 3 === 1 ? k - 1 : k + 1;
  let other = k % 3 === 1 ? a - 1 : a + 1;
  if (other < 0) other = s.closed ? last - 1 : -1;
  if (other > last) other = s.closed ? 1 : -1;
  if (other < 0 || !s.smooth[a / 3]) return out;
  const v = sub(pts[a], to), l = Math.hypot(v.x, v.y);
  if (l > 1e-12) pts[other] = add(pts[a], mul(v, dist(pts[a], pts[other]) / l));
  return out;
}

const K = 0.5522847498307936;
export function ellipse(cx, cy, rx, ry) {
  const q = (x, y) => P(cx + x * rx, cy + y * ry);
  return { closed: true, smooth: [true, true, true, true, true], pts: [
    q(1, 0), q(1, K), q(K, 1), q(0, 1), q(-K, 1), q(-1, K), q(-1, 0), q(-1, -K), q(-K, -1), q(0, -1), q(K, -1), q(1, -K), q(1, 0)] };
}
export function rect(x0, y0, x1, y1, r = 0) {
  const a = Math.min(x0, x1), b = Math.max(x0, x1), c = Math.min(y0, y1), d = Math.max(y0, y1);
  r = Math.max(0, Math.min(r || 0, (b - a) / 2, (d - c) / 2));
  if (!r) return polyline([P(a, c), P(b, c), P(b, d), P(a, d)], true);
  const k = r * (1 - K), segs = [];
  const line = (p, q) => { if (dist(p, q) > 1e-9) segs.push(lineSeg(p, q)); };
  line(P(a + r, c), P(b - r, c)); segs.push([P(b - r, c), P(b - k, c), P(b, c + k), P(b, c + r)]);
  line(P(b, c + r), P(b, d - r)); segs.push([P(b, d - r), P(b, d - k), P(b - k, d), P(b - r, d)]);
  line(P(b - r, d), P(a + r, d)); segs.push([P(a + r, d), P(a + k, d), P(a, d - k), P(a, d - r)]);
  line(P(a, d - r), P(a, c + r)); segs.push([P(a, c + r), P(a, c + k), P(a + k, c), P(a + r, c)]);
  return fromSegs(segs, true);
}
export function polygon(cx, cy, r, n, rot = Math.PI / 2, inner = null) {
  const pts = [], m = inner === null ? n : 2 * n;
  for (let i = 0; i < m; i++) { const rr = inner !== null && i % 2 ? inner : r, a = rot + i * 2 * Math.PI / m; pts.push(P(cx + rr * Math.cos(a), cy + rr * Math.sin(a))); }
  return polyline(pts, true);
}
/** Affine [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f. */
export const apply = (m, p) => P(m[0] * p.x + m[2] * p.y + m[4], m[1] * p.x + m[3] * p.y + m[5]);
export const compose = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const transform = (s, m) => ({ closed: s.closed, smooth: s.smooth.slice(), pts: s.pts.map((p) => apply(m, p)) });
export const move = (s, dx, dy) => transform(s, [1, 0, 0, 1, dx, dy]);
/** The affine that takes flat ring `a` to flat ring `b` (same length), or null when there is none. */
export function affineBetween(a, b) {
  if (a.length !== b.length || a.length < 6) return null;
  const pt = (l, i) => P(l[2 * i], l[2 * i + 1]), n = a.length / 2, p0 = pt(a, 0);
  let i1 = 0, i2 = 0, best = 0;
  for (let i = 1; i < n; i++) if (dist(p0, pt(a, i)) > best) { best = dist(p0, pt(a, i)); i1 = i; }
  const span = best, u = sub(pt(a, i1), p0);
  best = 0;
  for (let i = 1; i < n; i++) { const v = sub(pt(a, i), p0), c = Math.abs(u.x * v.y - u.y * v.x); if (c > best) { best = c; i2 = i; } }
  if (!best) return null;
  const v = sub(pt(a, i2), p0), q0 = pt(b, 0), U = sub(pt(b, i1), q0), V = sub(pt(b, i2), q0), det = u.x * v.y - u.y * v.x;
  const m = [(U.x * v.y - V.x * u.y) / det, (U.y * v.y - V.y * u.y) / det, (V.x * u.x - U.x * v.x) / det, (V.y * u.x - U.y * v.x) / det, 0, 0];
  m[4] = q0.x - m[0] * p0.x - m[2] * p0.y;
  m[5] = q0.y - m[1] * p0.x - m[3] * p0.y;
  for (let i = 0; i < n; i++) if (dist(apply(m, pt(a, i)), pt(b, i)) > span * 1e-5) return null;
  return m;
}
