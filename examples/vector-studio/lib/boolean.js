/* SPDX-License-Identifier: Apache-2.0 */
// Boolean operations on closed Bezier shapes. Curves are cut where the two shapes meet and the kept pieces are joined,
// so results stay Bezier. A shape is a list of sub-paths; its own rings must not cross each other or themselves.
import { P, add, sub, mul, dist, evalSeg, splitSeg, reverseSeg, flatness, flattenSeg, segsOf, lineSeg, fromSegs, bbox, signedArea, inRings, nearest } from './geom.js';

const boxOf = (s) => ({ x0: Math.min(s[0].x, s[1].x, s[2].x, s[3].x), y0: Math.min(s[0].y, s[1].y, s[2].y, s[3].y), x1: Math.max(s[0].x, s[1].x, s[2].x, s[3].x), y1: Math.max(s[0].y, s[1].y, s[2].y, s[3].y) });
const apart = (a, b, e) => a.x0 > b.x1 + e || b.x0 > a.x1 + e || a.y0 > b.y1 + e || b.y0 > a.y1 + e;

function intersect(a, b, eps) {
  const out = [];
  let budget = 6000;   // overlapping curves would recurse without end; their ends are found by projection instead
  const half = (c, lo, hi, flat) => { if (flat) return [[c, lo, hi]]; const [l, r] = splitSeg(c, 0.5), m = (lo + hi) / 2; return [[l, lo, m], [r, m, hi]]; };
  const walk = (s, t0, t1, r, u0, u1, depth) => {
    if (apart(boxOf(s), boxOf(r), eps) || budget-- <= 0) return;
    const fs = flatness(s) <= eps || depth > 30, fr = flatness(r) <= eps || depth > 30;
    if (fs && fr) {
      const d1 = sub(s[3], s[0]), d2 = sub(r[3], r[0]), den = d1.x * d2.y - d1.y * d2.x;
      if (Math.abs(den) <= 1e-9 * Math.hypot(d1.x, d1.y) * Math.hypot(d2.x, d2.y)) return;
      const w = sub(r[0], s[0]), x = (w.x * d2.y - w.y * d2.x) / den, y = (w.x * d1.y - w.y * d1.x) / den;
      if (x >= -1e-6 && x <= 1 + 1e-6 && y >= -1e-6 && y <= 1 + 1e-6) {
        // a straight piece is not always evenly spaced along its parameter: find the parameter nearest the crossing
        const at = evalSeg([s[0], add(s[0], mul(d1, 1 / 3)), add(s[0], mul(d1, 2 / 3)), s[3]], x);
        out.push([t0 + (t1 - t0) * nearest({ pts: s }, at).t, u0 + (u1 - u0) * nearest({ pts: r }, at).t]);
      }
      return;
    }
    for (const [c, l, h] of half(s, t0, t1, fs)) for (const [d, m, n] of half(r, u0, u1, fr)) walk(c, l, h, d, m, n, depth + 1);
  };
  walk(a, 0, 1, b, 0, 1, 0);
  return out;
}
const ring = (segs, tol) => { const out = [segs[0][0]]; for (const s of segs) flattenSeg(s, tol, out); out.pop(); return out; };

/** Rings as segment lists, outer rings counter-clockwise, holes clockwise. */
function orient(shape, tol) {
  const rings = shape.map((s) => {
    const segs = segsOf(s), a = s.pts[0], z = s.pts[s.pts.length - 1];
    if (dist(a, z) > tol) segs.push(lineSeg(z, a));
    return segs;
  }).filter((g) => g.length);
  const flat = rings.map((g) => ring(g, tol));
  return rings.map((g, i) => {
    const probe = evalSeg(g[0], 0.5);
    const depth = flat.filter((f, j) => j !== i && inRings(probe, [f])).length;
    return (signedArea(flat[i]) > 0) === (depth % 2 === 0) ? g : g.slice().reverse().map(reverseSeg);
  });
}
function cut(seg, ts) {
  const out = [];
  let rest = seg, done = 0;
  for (const t of ts) { const [l, r] = splitSeg(rest, (t - done) / (1 - done)); out.push(l); rest = r; done = t; }
  out.push(rest);
  return out;
}

/** op: 'unite' | 'intersect' | 'minus' (a − b) | 'exclude'. Returns closed sub-paths (empty when nothing is left). */
export function boolean(a, b, op) {
  if (op === 'exclude') return [...boolean(a, b, 'minus'), ...boolean(b, a, 'minus')];
  const rule = { unite: [['out', 'same'], ['out']], intersect: [['in', 'same'], ['in']], minus: [['out', 'opposite'], ['in']] }[op];
  if (!rule) throw new Error('boolean: unknown operation');
  const bb = bbox([...a, ...b], false), size = Math.max(bb.w, bb.h) || 1;
  const eps = size * 1e-6, tol = size * 2e-5, on = size * 5e-5, weld = size * 2e-4;
  const A = orient(a, tol), B = orient(b, tol);
  const sa = A.flat(), sb = B.flat();
  const ta = sa.map(() => []), tb = sb.map(() => []);
  sa.forEach((s, i) => sb.forEach((r, j) => { for (const [t, u] of intersect(s, r, eps)) { ta[i].push(t); tb[j].push(u); } }));
  // anchors of one shape lying on the other (touching corners, shared edges)
  const project = (from, to, ts) => to.forEach((s, i) => {
    const bs = boxOf(s);
    for (const r of from) for (const p of [r[0], r[3]]) {
      if (p.x < bs.x0 - on || p.x > bs.x1 + on || p.y < bs.y0 - on || p.y > bs.y1 + on) continue;
      const n = nearest({ pts: s }, p);
      if (n.d <= on) ts[i].push(n.t);
    }
  });
  project(sb, sa, ta); project(sa, sb, tb);
  const pieces = (segs, ts) => segs.flatMap((s, i) => {
    const keep = [];
    for (const t of ts[i].sort((x, y) => x - y)) {
      const p = evalSeg(s, t);
      if (dist(p, s[0]) <= weld || dist(p, s[3]) <= weld) continue;
      if (keep.length && dist(p, evalSeg(s, keep[keep.length - 1])) <= weld) continue;
      keep.push(t);
    }
    return cut(s, keep);
  });
  const pa = pieces(sa, ta), pb = pieces(sb, tb);
  const fa = A.map((g) => ring(g, tol)), fb = B.map((g) => ring(g, tol));
  const where = (s, others, rings) => {
    const m = evalSeg(s, 0.5);
    for (const o of others) {
      const bo = boxOf(o);
      if (m.x < bo.x0 - on || m.x > bo.x1 + on || m.y < bo.y0 - on || m.y > bo.y1 + on) continue;
      const n = nearest({ pts: o }, m);
      if (n.d > on) continue;
      const d1 = sub(evalSeg(s, 0.51), evalSeg(s, 0.49)), d2 = sub(evalSeg(o, Math.min(1, n.t + 0.01)), evalSeg(o, Math.max(0, n.t - 0.01)));
      return d1.x * d2.x + d1.y * d2.y >= 0 ? 'same' : 'opposite';
    }
    return inRings(m, rings) ? 'in' : 'out';
  };
  const kept = [
    ...pa.filter((s) => rule[0].includes(where(s, pb, fb))),
    ...pb.filter((s) => rule[1].includes(where(s, pa, fa))).map((s) => (op === 'minus' ? reverseSeg(s) : s)),
  ];
  // join end to start
  const used = new Array(kept.length).fill(false), out = [];
  for (let i = 0; i < kept.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const chain = [kept[i]];
    let end = kept[i][3];
    while (chain.length === 1 || dist(end, chain[0][0]) > weld) {
      let best = -1, bd = weld;
      kept.forEach((s, j) => { if (!used[j] && dist(s[0], end) <= bd) { best = j; bd = dist(s[0], end); } });
      if (best < 0) break;
      used[best] = true;
      const s = kept[best], d = sub(end, s[0]);
      chain.push([P(end.x, end.y), add(s[1], d), s[2], s[3]]);
      end = s[3];
    }
    if (dist(end, chain[0][0]) > weld) continue;   // an open leftover
    const last = chain[chain.length - 1], first = chain[0][0];
    chain[chain.length - 1] = [last[0], last[1], add(last[2], sub(first, last[3])), P(first.x, first.y)];
    if (Math.abs(signedArea(ring(chain, tol))) > size * size * 1e-7) out.push(fromSegs(chain, true));
  }
  return out;
}
