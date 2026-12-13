/* SPDX-License-Identifier: Apache-2.0 */
// Node editing on paths (curve.js). Every function changes the paths it is given and returns true when it did something.
import { bezier, segment, segmentCount, split, node } from './curve.js';

export function nearestNode(paths, pt) {
  let best = null;
  paths.forEach((p, pi) => p.nodes.forEach((n, i) => { const d = Math.hypot(n.x - pt.x, n.y - pt.y); if (!best || d < best.d) best = { pi, i, d }; }));
  return best;
}
export function nearestSegment(paths, pt) {
  let best = null;
  paths.forEach((p, pi) => {
    for (let i = 0; i < segmentCount(p); i++) {
      const c = segment(p, i).c;
      for (let j = 0; j <= 100; j++) { const q = bezier(c, j / 100), d = Math.hypot(q[0] - pt.x, q[1] - pt.y); if (!best || d < best.d) best = { pi, i, t: j / 100, d }; }
    }
  });
  return best;
}
const rel = (q, n) => (Math.hypot(q[0] - n.x, q[1] - n.y) < 1e-9 ? null : [q[0] - n.x, q[1] - n.y]);

export function addNode(paths, { pi, i, t }) {
  const p = paths[pi], s = segment(p, i);
  t = Math.min(0.99, Math.max(0.01, t));
  const a = p.nodes[i], b = p.nodes[(i + 1) % p.nodes.length];
  if (s.line) p.nodes.splice(i + 1, 0, node(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
  else {
    const [l, r] = split(s.c, t);
    const m = node(l[3][0], l[3][1], null, null, 's');
    m.i = rel(l[2], m); m.o = rel(r[1], m);
    a.o = rel(l[1], a); b.i = rel(r[2], b);
    p.nodes.splice(i + 1, 0, m);
  }
  return true;
}
export function deleteNode(paths, { pi, i }) {
  const p = paths[pi];
  if (p.nodes.length <= 2) { if (paths.length < 2) return false; paths.splice(pi, 1); return true; }
  p.nodes.splice(i, 1);
  if (p.nodes.length < 3) p.closed = false;
  return true;
}
/** kind 'c' cusp, 's' smooth, 'y' symmetrical: the two handles are lined up (and, for 'y', made the same length). */
export function setKind(paths, { pi, i }, kind) {
  const n = paths[pi].nodes[i];
  n.k = kind;
  if (kind === 'c' || (!n.i && !n.o)) return true;
  const a = n.i || [-n.o[0], -n.o[1]], b = n.o || [-n.i[0], -n.i[1]];
  const la = Math.hypot(...a), lb = Math.hypot(...b);
  const d = [b[0] / lb - a[0] / la, b[1] / lb - a[1] / la], ld = Math.hypot(...d) || 1;
  const u = [d[0] / ld, d[1] / ld], mean = (la + lb) / 2;
  const na = kind === 'y' ? mean : la, nb = kind === 'y' ? mean : lb;
  n.i = [-u[0] * na, -u[1] * na];
  n.o = [u[0] * nb, u[1] * nb];
  return true;
}
/** The segment that starts at node i becomes straight. */
export function toLine(paths, { pi, i }) {
  const p = paths[pi];
  if (i >= segmentCount(p)) return false;
  const a = p.nodes[i], b = p.nodes[(i + 1) % p.nodes.length];
  a.o = null; b.i = null; a.k = 'c'; b.k = 'c';
  return true;
}
export function toCurve(paths, { pi, i }) {
  const p = paths[pi];
  if (i >= segmentCount(p)) return false;
  const a = p.nodes[i], b = p.nodes[(i + 1) % p.nodes.length];
  if (a.o || b.i) return false;
  a.o = [(b.x - a.x) / 3, (b.y - a.y) / 3];
  b.i = [(a.x - b.x) / 3, (a.y - b.y) / 3];
  return true;
}
/** Break the path at a node: a closed path opens there, an open one becomes two. */
export function breakAt(paths, { pi, i }) {
  const p = paths[pi];
  const copy = (n) => ({ ...n });
  if (p.closed) {
    const ring = [...p.nodes.slice(i), ...p.nodes.slice(0, i)].map(copy);
    const end = copy(ring[0]);
    ring[0].i = null; end.o = null;
    paths[pi] = { closed: false, nodes: [...ring, end] };
    return true;
  }
  if (i <= 0 || i >= p.nodes.length - 1) return false;
  const a = p.nodes.slice(0, i + 1).map(copy), b = p.nodes.slice(i).map(copy);
  a.at(-1).o = null; b[0].i = null;
  paths.splice(pi, 1, { closed: false, nodes: a }, { closed: false, nodes: b });
  return true;
}
export function close(paths, { pi }) {
  const p = paths[pi];
  if (p.closed || p.nodes.length < 2) return false;
  const a = p.nodes[0], b = p.nodes.at(-1);
  if (p.nodes.length > 2 && Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) { a.i = b.i; p.nodes.pop(); }
  p.closed = true;
  return true;
}
/** Drag a node ('n'), its incoming handle ('i') or outgoing handle ('o') to a point. */
export function drag(paths, type, pi, i, to) {
  const n = paths[pi]?.nodes[i];
  if (!n) return false;
  if (type === 'n') { n.x = to.x; n.y = to.y; return true; }
  const h = [to.x - n.x, to.y - n.y], other = type === 'i' ? 'o' : 'i';
  n[type] = h;
  if (n.k !== 'c' && n[other]) {
    const len = Math.hypot(...h), keep = n.k === 'y' ? len : Math.hypot(...n[other]);
    if (len) n[other] = [-h[0] / len * keep, -h[1] / len * keep];
  }
  return true;
}
