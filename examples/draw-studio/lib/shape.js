/* SPDX-License-Identifier: Apache-2.0 */
// What a shape object draws, and reading CadCraft entities as shapes. Pure.
// data: {p: packed paths, f: fill | null, s: outline | null, t: transparency 0-90, name?, clip?: [data…]}
// fill: {c} or {g: 'linear' | 'radial', c1, c2, a, n}; outline: {c, w} (w = 0 is a hairline).
import { unpack, pack, flatten, fromBulge, ellipse, insertMatrix, transform, bounds, translation, node } from './curve.js';
import { combine } from './boolean.js';
import { gradientBands, clipOutline } from './effects.js';

export const flatLoops = (paths) => paths.map((p) => flatten(p).flat()).filter((l) => l.length >= 6);
const poly = (pts, closed, style, tr) => ({ type: 'poly', closed, pts: pts.map(([x, y]) => ({ x, y, b: 0 })), color: style.c, ...(style.w > 0 ? { w: style.w } : {}), ...(tr ? { tr } : {}) });
const hatch = (loops, color, tr) => ({ type: 'hatch', solid: true, loops, color, ...(tr ? { tr } : {}) });

function fills(paths, fill, tr) {
  const closed = paths.filter((p) => p.closed && p.nodes.length > 1);
  if (!fill || !closed.length) return [];
  if (fill.g) return gradientBands(closed, fill).map((b) => hatch(flatLoops(b.paths), b.color, tr)).filter((h) => h.loops.length);
  const loops = flatLoops(closed);
  return loops.length ? [hatch(loops, fill.c, tr)] : [];
}
const outlines = (paths, style, tr) => (style ? paths.map((p) => ({ p, pts: flatten(p) })).filter((x) => x.pts.length > 1).map((x) => poly(x.pts, x.p.closed, style, tr)) : []);

/** The entities a shape object is drawn as. */
export function draw(d) {
  const paths = unpack(d.p);
  const out = [...fills(paths, d.f, d.t)];
  if (d.clip) {
    const frame = paths.filter((p) => p.closed);
    for (const c of d.clip) {
      const cp = unpack(c.p);
      const closed = cp.filter((p) => p.closed && p.nodes.length > 1);
      if (c.f && closed.length) out.push(...fills(combine('intersect', closed, frame), c.f.g ? { c: c.f.c1 } : c.f, c.t));
      if (c.s) for (const p of cp) for (const r of clipOutline(p, frame)) if (r.pts.length > 1) out.push(poly(r.pts, r.closed, c.s, c.t));
    }
  }
  out.push(...outlines(paths, d.s, d.t));
  // an object with neither fill nor outline is still shown, so it can be picked
  if (!out.length) out.push(...outlines(paths, { c: '#808080', w: 0 }, 60));
  return out;
}

/** A CadCraft entity that is not a shape object → paths in drawing coordinates, or null. */
export function entityPaths(e) {
  if (e.type === 'line') return [{ closed: false, nodes: [node(e.x1, e.y1), node(e.x2, e.y2)] }];
  if (e.type === 'poly' && e.pts?.length > 1) return [fromBulge(e.pts, e.closed)];
  if (e.type === 'circle') return [ellipse(e.cx, e.cy, e.r, e.r)];
  if (e.type === 'arc') {
    const sweep = ((e.a1 - e.a0) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI;
    const p = (a) => ({ x: e.cx + e.r * Math.cos(a), y: e.cy + e.r * Math.sin(a) });
    return [fromBulge([{ ...p(e.a0), b: Math.tan(sweep / 4) }, { ...p(e.a0 + sweep), b: 0 }], false)];
  }
  if (e.type === 'ellipse') {
    if (Math.abs(Math.abs((e.t1 ?? 2 * Math.PI) - (e.t0 ?? 0)) - 2 * Math.PI) > 1e-6) return null;
    const rx = Math.hypot(e.mx, e.my), a = Math.atan2(e.my, e.mx), c = Math.cos(a), s = Math.sin(a);
    return transform([ellipse(0, 0, rx, rx * e.ratio)], [c, s, -s, c, e.cx, e.cy]);
  }
  return null;
}

const mapData = (d, m) => ({ ...d, p: pack(transform(unpack(d.p), m)), ...(d.clip ? { clip: d.clip.map((c) => mapData(c, m)) } : {}) });
/** A shape object's data moved into drawing coordinates through its block reference. */
export const toWorld = (e, d) => mapData(d, insertMatrix(e));
/** Data in drawing coordinates → {x, y, data} with the data relative to its lower-left corner. */
export function toLocal(d) {
  const b = bounds(unpack(d.p));
  return { x: b.x0, y: b.y0, data: mapData(d, translation(-b.x0, -b.y0)) };
}
/** Data moved by (dx, dy). */
export const moved = (d, dx, dy) => mapData(d, translation(dx, dy));
/** Data scaled / turned about a point. */
export const mapped = mapData;
