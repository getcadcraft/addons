/* SPDX-License-Identifier: Apache-2.0 */
// Contour (offset), blend, gradient bands and clipped outlines. Pure geometry.
import { flatten, node, bounds, polygon } from './curve.js';
import { combine, positive, inside, loopsOf } from './boolean.js';

function signedArea(l) {
  let a = 0;
  for (let i = 0; i < l.length; i++) a += l[i][0] * l[(i + 1) % l.length][1] - l[(i + 1) % l.length][0] * l[i][1];
  return a / 2;
}
function distToLoops(loops, p) {
  let best = Infinity;
  for (const l of loops) for (let i = 0; i < l.length; i++) {
    const a = l[i], b = l[(i + 1) % l.length], dx = b[0] - a[0], dy = b[1] - a[1], q = dx * dx + dy * dy;
    const t = q ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / q)) : 0;
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
  }
  return best;
}

/** The outline moved d outwards (d > 0) or inwards (d < 0). corners: 'round' | 'miter' | 'bevel'. The result is polygonal. */
export function offset(paths, d, corners = 'round') {
  const loops = paths.map((p) => flatten(p, 16)).filter((l) => l.length > 2);
  if (!d || !loops.length) return [];
  const raw = loops.map((src, li) => {
    const hole = loops.filter((o, j) => j !== li && inside([o], src[0][0], src[0][1])).length % 2 === 1;
    const l = (signedArea(src) > 0) === !hole ? src : src.slice().reverse();
    const n = l.length, out = [];
    const normal = (i) => { const a = l[i], b = l[(i + 1) % n], k = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / k, -(b[0] - a[0]) / k]; };
    for (let i = 0; i < n; i++) {
      const p = l[i], n0 = normal((i - 1 + n) % n), n1 = normal(i);
      const cross = n0[0] * n1[1] - n0[1] * n1[0], dot = n0[0] * n1[0] + n0[1] * n1[1];
      const at = (m, k = d) => [p[0] + m[0] * k, p[1] + m[1] * k];
      if (Math.abs(cross) < 1e-9 && dot > 0) out.push(at(n1));
      else if (cross * d < 0) out.push(at(n0), p, at(n1));
      else if (corners === 'miter' && 1 + dot > 0.12) out.push(at([n0[0] + n1[0], n0[1] + n1[1]], d / (1 + dot)));
      else if (corners === 'round') {
        const a0 = Math.atan2(n0[1], n0[0]), sweep = Math.atan2(cross, dot), steps = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 16)));
        for (let j = 0; j <= steps; j++) { const a = a0 + sweep * j / steps; out.push(at([Math.cos(a), Math.sin(a)])); }
      } else out.push(at(n0), at(n1));
    }
    return { closed: true, nodes: out.map((q) => node(q[0], q[1])) };
  });
  // a loop that turned itself inside out (inset past the middle) lies closer than d to the original: drop it
  const tol = Math.abs(d) * 0.98;
  return positive(raw).filter((p) => p.nodes.every((v) => distToLoops(loops, [v.x, v.y]) >= tol));
}

const mix = (a, b, t) => a + (b - a) * t;
export function mixColor(a, b, t) {
  const c = (s, i) => parseInt(s.slice(1 + i * 2, 3 + i * 2), 16);
  return '#' + [0, 1, 2].map((i) => Math.round(mix(c(a, i), c(b, i), t)).toString(16).padStart(2, '0')).join('');
}

/** n points evenly spaced along a path, as a polygonal path. */
function resample(p, n) {
  const pts = flatten(p);
  if (p.closed) pts.push(pts[0]);
  const len = [0];
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = len.at(-1), out = [];
  for (let k = 0, i = 1; k < n; k++) {
    const s = total * k / (p.closed ? n : n - 1);
    while (i < pts.length - 1 && len[i] < s) i++;
    const t = (s - len[i - 1]) / (len[i] - len[i - 1] || 1);
    out.push([mix(pts[i - 1][0], pts[i][0], t), mix(pts[i - 1][1], pts[i][1], t)]);
  }
  return { closed: p.closed, nodes: out.map((q) => node(q[0], q[1])) };
}

/** The `steps` in-between shapes from path list a to path list b (ends not included). */
export function blend(a, b, steps) {
  // node for node only between outlines of the same make-up: a rectangle and an ellipse have 4 nodes each, but paired they twist
  const same = a.length === b.length && a.every((p, i) => p.closed === b[i].closed && p.nodes.length === b[i].nodes.length
    && p.nodes.every((n, j) => !n.i === !b[i].nodes[j].i && !n.o === !b[i].nodes[j].o));
  let pa = a, pb = b;
  if (!same) {
    pa = [resample(a[0], 64)];
    pb = [resample(b[0], 64)];
    if (pa[0].closed && pb[0].closed) {
      if (Math.sign(signedArea(flatten(pa[0]))) !== Math.sign(signedArea(flatten(pb[0])))) pb[0].nodes.reverse();
      // start the second outline at the point that keeps the in-betweens from twisting
      const mid = (p) => { const q = bounds([p]); return [(q.x0 + q.x1) / 2, (q.y0 + q.y1) / 2]; };
      const ca = mid(pa[0]), cb = mid(pb[0]), n = pb[0].nodes.length;
      let best = 0, score = Infinity;
      for (let s = 0; s < n; s++) {
        let sum = 0;
        for (let i = 0; i < n; i++) { const u = pa[0].nodes[i], v = pb[0].nodes[(i + s) % n]; sum += (u.x - ca[0] - v.x + cb[0]) ** 2 + (u.y - ca[1] - v.y + cb[1]) ** 2; }
        if (sum < score) { score = sum; best = s; }
      }
      pb[0].nodes = [...pb[0].nodes.slice(best), ...pb[0].nodes.slice(0, best)];
    }
  }
  const h = (u, v, t) => (u || v ? [mix(u?.[0] || 0, v?.[0] || 0, t), mix(u?.[1] || 0, v?.[1] || 0, t)] : null);
  return Array.from({ length: steps }, (_, k) => {
    const t = (k + 1) / (steps + 1);
    return pa.map((p, pi) => ({ closed: p.closed && pb[pi].closed, nodes: p.nodes.map((u, i) => { const v = pb[pi].nodes[i]; return node(mix(u.x, v.x, t), mix(u.y, v.y, t), h(u.i, v.i, t), h(u.o, v.o, t), u.k); }) }));
  });
}

/** A gradient as flat colour bands clipped to the shape → [{color, paths}]. fill = {g: 'linear' | 'radial', c1, c2, a (degrees), n}. */
export function gradientBands(paths, fill) {
  const n = Math.max(2, Math.min(64, fill.n || 24)), box = bounds(paths);
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2, reach = Math.hypot(box.x1 - box.x0, box.y1 - box.y0) / 2 || 1;
  const a = (fill.a || 0) * Math.PI / 180, u = [Math.cos(a), Math.sin(a)], v = [-u[1], u[0]];
  let lo = -reach, hi = reach;
  if (fill.g !== 'radial') {
    const s = loopsOf(paths).flat().map((p) => (p[0] - cx) * u[0] + (p[1] - cy) * u[1]);
    if (s.length) { lo = Math.min(...s); hi = Math.max(...s); }
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    let clip = null;
    // each band reaches to the far end and is painted over by the next: no hairline gaps between bands
    if (i && fill.g === 'radial') clip = [polygon(cx, cy, reach * 1.01 * (1 - i / n), 48)];
    else if (i) {
      const s = lo + (hi - lo) * i / n, far = hi + reach, w = reach * 2;
      const q = (d, e) => node(cx + u[0] * d + v[0] * e, cy + u[1] * d + v[1] * e);
      clip = [{ closed: true, nodes: [q(s, -w), q(far, -w), q(far, w), q(s, w)] }];
    }
    const band = clip ? combine('intersect', paths, clip) : paths;
    // radial runs from the centre (c1) out to the edge (c2)
    const t = i / (n - 1);
    if (band.length) out.push({ color: mixColor(fill.c1, fill.c2, fill.g === 'radial' ? 1 - t : t), paths: band });
  }
  return out;
}

/** The parts of a path's outline that lie inside the frame → [{pts: [[x, y]…], closed}]. */
export function clipOutline(path, frame) {
  const f = loopsOf(frame), pts = flatten(path);
  if (path.closed && pts.length) pts.push(pts[0]);
  const runs = [];
  let run = [], cut = false;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], ts = [0, 1];
    const rx = b[0] - a[0], ry = b[1] - a[1];
    for (const l of f) for (let k = 0; k < l.length; k++) {
      const c = l[k], d = l[(k + 1) % l.length];
      const sx = d[0] - c[0], sy = d[1] - c[1], den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den, s = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
      if (t > 0 && t < 1 && s >= 0 && s <= 1) ts.push(t);
    }
    ts.sort((x, y) => x - y);
    const p = (t) => [a[0] + rx * t, a[1] + ry * t];
    for (let k = 0; k + 1 < ts.length; k++) {
      const m = p((ts[k] + ts[k + 1]) / 2);
      if (inside(f, m[0], m[1])) { if (!run.length) run.push(p(ts[k])); run.push(p(ts[k + 1])); }
      else { cut = true; if (run.length) { runs.push(run); run = []; } }
    }
  }
  if (run.length) runs.push(run);
  return runs.map((r) => ({ pts: !cut && path.closed ? r.slice(0, -1) : r, closed: !cut && path.closed }));
}
