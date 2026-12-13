/* SPDX-License-Identifier: Apache-2.0 */
// Area operations on closed paths, keeping curves. All edges are cut where they cross, each piece is kept when the
// result differs on its two sides, and pieces of the same cubic are joined back into one cubic segment.
import { flatten, segment, segmentCount, bezier, subCurve, node, STEPS } from './curve.js';

/** Paths (treated as closed) as edges; curved edges remember their cubic and parameter range. */
function edgesOf(paths) {
  const out = [];
  for (const p of paths) {
    const q = { closed: true, nodes: p.nodes };
    for (let i = 0; i < segmentCount(q); i++) {
      const s = segment(q, i);
      if (s.line) { out.push({ a: s.c[0], b: s.c[3], cur: null, t0: 0, t1: 1 }); continue; }
      let prev = s.c[0];
      for (let j = 1; j <= STEPS; j++) {
        const next = j === STEPS ? s.c[3] : bezier(s.c, j / STEPS);
        out.push({ a: prev, b: next, cur: s.c, t0: (j - 1) / STEPS, t1: j / STEPS });
        prev = next;
      }
    }
  }
  return out;
}
export const loopsOf = (paths) => paths.map((p) => flatten(p)).filter((l) => l.length > 2);

export function winding(loops, x, y) {
  let w = 0;
  for (const l of loops) {
    for (let i = 0, n = l.length; i < n; i++) {
      const a = l[i], b = l[(i + 1) % n], side = (b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1]);
      if (a[1] <= y) { if (b[1] > y && side > 0) w++; } else if (b[1] <= y && side < 0) w--;
    }
  }
  return w;
}
export const inside = (loops, x, y) => (winding(loops, x, y) & 1) !== 0;

/** edges + (x, y) → boolean → closed paths running with the result on their left. */
function arrange(edges, test) {
  if (!edges.length) return [];
  let size = 0;
  const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (const e of edges) for (const k of [0, 1]) { size = Math.max(size, Math.abs(e.a[k])); lo[k] = Math.min(lo[k], e.a[k]); hi[k] = Math.max(hi[k], e.a[k]); }
  const span = Math.max(hi[0] - lo[0], hi[1] - lo[1]) || 1;
  const eps = Math.max(span * 1e-7, size * 1e-12);

  const cuts = edges.map(() => [0, 1]);
  const boxes = edges.map((e) => [Math.min(e.a[0], e.b[0]) - eps, Math.min(e.a[1], e.b[1]) - eps, Math.max(e.a[0], e.b[0]) + eps, Math.max(e.a[1], e.b[1]) + eps]);
  const order = edges.map((_, i) => i).sort((i, j) => boxes[i][0] - boxes[j][0]);
  const project = (e, p) => {
    const dx = e.b[0] - e.a[0], dy = e.b[1] - e.a[1], l = dx * dx + dy * dy;
    if (!l) return null;
    const t = ((p[0] - e.a[0]) * dx + (p[1] - e.a[1]) * dy) / l;
    return t > 0 && t < 1 && Math.hypot(e.a[0] + t * dx - p[0], e.a[1] + t * dy - p[1]) <= eps ? t : null;
  };
  for (let x = 0; x < order.length; x++) {
    const i = order[x], p = edges[i];
    for (let y = x + 1; y < order.length; y++) {
      const j = order[y];
      if (boxes[j][0] > boxes[i][2]) break;
      if (boxes[j][1] > boxes[i][3] || boxes[j][3] < boxes[i][1]) continue;
      const q = edges[j];
      // an end of one lying on the other (this also handles collinear overlaps)
      for (const [e, k, pt] of [[p, i, q.a], [p, i, q.b], [q, j, p.a], [q, j, p.b]]) { const t = project(e, pt); if (t !== null) cuts[k].push(t); }
      const rx = p.b[0] - p.a[0], ry = p.b[1] - p.a[1], sx = q.b[0] - q.a[0], sy = q.b[1] - q.a[1], d = rx * sy - ry * sx;
      if (Math.abs(d) <= 1e-12 * Math.hypot(rx, ry) * Math.hypot(sx, sy)) continue;
      const qx = q.a[0] - p.a[0], qy = q.a[1] - p.a[1], t = (qx * sy - qy * sx) / d, u = (qx * ry - qy * rx) / d;
      if (t > 0 && t < 1 && u > 0 && u < 1) { cuts[i].push(t); cuts[j].push(u); }
    }
  }

  // points closer than a few eps are one vertex
  const grid = new Map(), points = [], cell = eps * 4;
  const vertex = (p) => {
    const gx = Math.floor(p[0] / cell), gy = Math.floor(p[1] / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const id of grid.get((gx + dx) + ',' + (gy + dy)) || []) if (Math.abs(points[id][0] - p[0]) <= cell && Math.abs(points[id][1] - p[1]) <= cell) return id;
    const id = points.push(p) - 1, key = gx + ',' + gy;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(id);
    return id;
  };
  const seen = new Set(), kept = [];
  edges.forEach((e, k) => {
    const ts = cuts[k].sort((a, b) => a - b);
    const at = (t) => [e.a[0] + (e.b[0] - e.a[0]) * t, e.a[1] + (e.b[1] - e.a[1]) * t];
    for (let i = 0; i + 1 < ts.length; i++) {
      const u = vertex(at(ts[i])), v = vertex(at(ts[i + 1]));
      if (u === v) continue;
      const key = u < v ? u + ':' + v : v + ':' + u;
      if (seen.has(key)) continue;
      seen.add(key);
      const a = points[u], b = points[v], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, o = eps * 3, nx = -dy / l * o, ny = dx / l * o;
      const left = test(mx + nx, my + ny), right = test(mx - nx, my - ny);
      if (left === right) continue;
      const t0 = e.t0 + (e.t1 - e.t0) * ts[i], t1 = e.t0 + (e.t1 - e.t0) * ts[i + 1];
      kept.push(left ? { u, v, cur: e.cur, t0, t1 } : { u: v, v: u, cur: e.cur, t0: t1, t1: t0 });
    }
  });

  const from = new Map();
  for (const e of kept) { if (!from.has(e.u)) from.set(e.u, []); from.get(e.u).push(e); }
  const used = new Set(), loops = [];
  const angle = (e) => Math.atan2(points[e.v][1] - points[e.u][1], points[e.v][0] - points[e.u][0]);
  const turn = (a, b) => { let d = angle(b) - angle(a); while (d <= -Math.PI) d += 2 * Math.PI; while (d > Math.PI) d -= 2 * Math.PI; return d; };
  for (const start of kept) {
    if (used.has(start)) continue;
    const loop = [];
    let e = start;
    while (e && !used.has(e)) {
      used.add(e);
      loop.push(e);
      const prev = e;
      e = (from.get(e.v) || []).filter((n) => !used.has(n)).sort((a, b) => turn(prev, b) - turn(prev, a))[0];
    }
    if (loop.length > 1 && loop.at(-1).v === loop[0].u) loops.push(loop);
  }
  return loops.map((l) => rebuild(l, points)).filter(Boolean);
}

/** A loop of edge pieces → a path: runs of one cubic become one segment, collinear straight pieces one line. */
function rebuild(loop, points) {
  const joins = (p, q) => {
    if (p.cur !== q.cur) return false;
    if (p.cur) return Math.abs(p.t1 - q.t0) < 1e-6 && (p.t1 - p.t0) * (q.t1 - q.t0) > 0;
    const a = points[p.u], b = points[p.v], c = points[q.v];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const dot = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]);
    return dot > 0 && Math.abs(cross) <= 1e-7 * Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]);
  };
  let first = 0;
  while (first < loop.length && joins(loop[(first - 1 + loop.length) % loop.length], loop[first])) first++;
  const ring = first < loop.length ? [...loop.slice(first), ...loop.slice(0, first)] : loop;
  const runs = [];
  for (const e of ring) {
    const last = runs.at(-1);
    if (last && joins(last.tail, e)) { last.tail = e; last.v = e.v; last.t1 = e.t1; } else runs.push({ u: e.u, v: e.v, cur: e.cur, t0: e.t0, t1: e.t1, tail: e });
  }
  if (runs.length < 3 && !runs.some((r) => r.cur)) return null;
  const nodes = runs.map((r) => node(points[r.u][0], points[r.u][1]));
  runs.forEach((r, i) => {
    if (!r.cur) return;
    const c = subCurve(r.cur, r.t0, r.t1), a = nodes[i], b = nodes[(i + 1) % nodes.length];
    a.o = [c[1][0] - c[0][0], c[1][1] - c[0][1]];
    b.i = [c[2][0] - c[3][0], c[2][1] - c[3][1]];
  });
  return { closed: true, nodes };
}

const OPS = { union: (a, b) => a || b, intersect: (a, b) => a && b, subtract: (a, b) => a && !b };
/** a (op) b, each a list of closed paths filled even-odd → closed paths (a hole is a path of its own). */
export function combine(op, a, b) {
  const la = loopsOf(a), lb = loopsOf(b), f = OPS[op];
  return arrange([...edgesOf(a), ...edgesOf(b)], (x, y) => f(inside(la, x, y), inside(lb, x, y)));
}
/** The area a raw outline winds round positively (used for offsets). */
export function positive(paths) {
  const loops = loopsOf(paths);
  return arrange(edgesOf(paths), (x, y) => winding(loops, x, y) > 0);
}
/** Even-odd area of closed paths. */
export function area(paths) {
  const loops = loopsOf(paths);
  let total = 0;
  loops.forEach((l, i) => {
    let a = 0;
    for (let k = 0; k < l.length; k++) a += l[k][0] * l[(k + 1) % l.length][1] - l[(k + 1) % l.length][0] * l[k][1];
    const depth = loops.filter((o, j) => j !== i && inside([o], (l[0][0] + l[1][0]) / 2, (l[0][1] + l[1][1]) / 2)).length;
    total += (depth % 2 ? -1 : 1) * Math.abs(a / 2);
  });
  return total;
}
