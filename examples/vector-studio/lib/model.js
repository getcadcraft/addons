/* SPDX-License-Identifier: Apache-2.0 */
// A vector object in the drawing: one spline per sub-path (the stroke) and one hatch (the fill), tied by a group.
import { loopsOf, affineBetween, transform, constrain, dist, copy, P, polyline, ellipse } from './geom.js';

const GROUP = 'CADCRAFT_GROUP';   // CadCraft's own group data, so a click picks the whole object
const GRAD = 'CADCRAFT_GRAD';     // CadCraft's own gradient data on a solid hatch

/** The most add-on data CadCraft keeps on one entity, in characters of JSON. */
export const MAX_DATA = 12000;
export const space = (doc) => doc.entities ?? doc.map;
export const newKey = () => Math.random().toString(36).slice(2, 10);
const meta = (api, e) => api.data.get(e) ?? null;

export const groupNames = (e) => (e.xd?.[GROUP] ?? []).filter((r) => r[0] === 1000 && r[1] && !String(r[1]).startsWith('=')).map((r) => r[1]);
export function withGroup(e, name) {
  const rows = (e.xd?.[GROUP] ?? []).filter((r) => !(r[0] === 1070 && r[1] === 0));
  return { ...e, xd: { ...(e.xd || {}), [GROUP]: [...rows, [1000, name], [1070, 1], [1000, '=']] } };
}
export function withoutGroup(e, name) {
  const rows = e.xd?.[GROUP] ?? [], out = [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][0] === 1000 && rows[i][1] === name) {
      if (rows[i + 1]?.[0] === 1070) i++;
      if (rows[i + 1]?.[0] === 1000 && String(rows[i + 1][1]).startsWith('=')) i++;
      continue;
    }
    out.push(rows[i]);
  }
  const xd = { ...e.xd };
  if (out.length) xd[GROUP] = out; else delete xd[GROUP];
  return { ...e, xd };
}
function gradRows(g) {
  const radial = g.type === 'radial';
  const text = JSON.stringify({ n: radial ? 'SPHERICAL' : 'LINEAR', a: radial ? 0 : g.angle, c: 1, o: 0, t: 1, c1: radial ? g.c2 : g.c1, c2: radial ? g.c1 : g.c2 });
  const rows = [];
  for (let i = 0; i < text.length; i += 200) rows.push([1000, text.slice(i, i + 200)]);
  return rows;
}
export function gradientOf(e) {
  try {
    const g = JSON.parse(e.xd[GRAD].map((r) => r[1]).join('')), radial = /SPHERICAL/.test(g.n);
    return { type: radial ? 'radial' : 'linear', c1: radial ? g.c2 : g.c1, c2: radial ? g.c1 : g.c2, angle: g.a || 0 };
  } catch { return null; }
}
const packPath = (subs) => subs.map((s) => ({ c: s.closed ? 1 : 0, s: s.smooth.map((v) => (v ? 's' : 'c')).join(''), p: s.pts.flatMap((p) => [+p.x.toFixed(5), +p.y.toFixed(5)]) }));
const unpackPath = (list) => list.map((s) => ({ closed: !!s.c, smooth: [...s.s].map((c) => c === 's'), pts: Array.from({ length: s.p.length / 2 }, (_, i) => P(s.p[2 * i], s.p[2 * i + 1])) }));

/** The spline of one sub-path: a clamped cubic with triple knots at every anchor, so it is the Bezier exactly. */
export function splineOf(s) {
  const n = (s.pts.length - 1) / 3, knots = [0, 0, 0, 0];
  for (let i = 1; i < n; i++) knots.push(i, i, i);
  knots.push(n, n, n, n);
  return { type: 'spline', degree: 3, closed: false, ctrl: s.pts.map(copy), knots };
}
const isCubic = (e) => e.type === 'spline' && e.degree === 3 && (e.ctrl.length - 1) % 3 === 0;
function subOfSpline(e, d) {
  const pts = e.ctrl.map(copy), n = (pts.length - 1) / 3;
  return { closed: d?.c === 1, pts, smooth: Array.from({ length: n + 1 }, (_, i) => d?.sm?.[i] === 's') };
}
const loopsFrom = (h) => h.loops.map((l) => polyline(Array.from({ length: l.length / 2 }, (_, i) => P(l[2 * i], l[2 * i + 1])), true));

const strokeData = (key, s, i) => ({ v: 1, o: key, r: 's', i, c: s.closed ? 1 : 0, sm: s.smooth.map((v) => (v ? 's' : 'c')).join('') });
const hasStroke = (o) => !!o.stroke && o.stroke !== 'none';
const loopsFor = (o) => ((o.fill && o.fill !== 'none') || o.gradient ? loopsOf(o.subs) : []);
const fillData = (key, o) => ({ v: 1, o: key, r: 'f', ...(hasStroke(o) ? {} : { path: packPath(o.subs) }) });
const long = (data) => JSON.stringify(data).length > MAX_DATA;

/** Would this object need more add-on data than CadCraft keeps? Ask before anything is removed. */
export function tooBig(o) {
  const key = '00000000';   // as long as a real key
  if (hasStroke(o)) return o.subs.some((s, i) => long(strokeData(key, s, i)));
  return loopsFor(o).length > 0 && long(fillData(key, o));
}

/**
 * Add a vector object, inside doc.change. o = { subs, fill, gradient, stroke, lw, tr, layer }.
 * A fill of 'none' makes no hatch; a stroke of 'none' makes no splines (the path then rides on the hatch).
 */
export function addObject(api, doc, o, extraGroups = []) {
  if (tooBig(o)) throw new Error('vector object data is over the limit of ' + MAX_DATA + ' characters');   // callers check first
  const key = newKey(), name = '*VS' + key.toUpperCase();
  const base = { ...(o.layer !== undefined ? { layer: o.layer } : {}), ...(o.tr ? { tr: o.tr } : {}) };
  const loops = loopsFor(o);
  const group = (e) => [name, ...extraGroups].reduce(withGroup, e);
  const out = [];
  if (loops.length) {
    const e = { ...base, type: 'hatch', solid: true, loops, color: o.gradient ? o.gradient.c1 : o.fill };
    if (o.gradient) e.xd = { [GRAD]: gradRows(o.gradient) };
    out.push(doc.add(group(api.data.set(e, fillData(key, o)))));
  }
  if (hasStroke(o)) o.subs.forEach((s, i) => {
    const e = { ...base, ...splineOf(s), color: o.stroke, ...(o.lw !== undefined ? { lw: o.lw } : {}) };
    out.push(doc.add(group(api.data.set(e, strokeData(key, s, i)))));
  });
  return out;
}

export function membersOf(api, doc, e) {
  const d = meta(api, e);
  if (!d) return [e];
  const names = new Set(groupNames(e));
  return [...space(doc).values()].filter((x) => meta(api, x)?.o === d.o && groupNames(x).some((n) => names.has(n)));
}

/** The vector object an entity belongs to, or null. */
export function readObject(api, doc, e) {
  if (!meta(api, e)) return null;
  const members = membersOf(api, doc, e);
  const strokes = members.filter((m) => meta(api, m).r === 's' && isCubic(m)).sort((a, b) => meta(api, a).i - meta(api, b).i);
  const fill = members.find((m) => meta(api, m).r === 'f') ?? null;
  let subs;
  if (strokes.length) subs = strokes.map((m) => subOfSpline(m, meta(api, m)));
  else if (fill && meta(api, fill).path) subs = unpackPath(meta(api, fill).path);
  else if (fill) subs = loopsFrom(fill);
  else return null;
  const first = strokes[0] ?? fill;
  return {
    members, subs, ids: members.map((m) => m.id), key: meta(api, first).o,
    fill: fill ? fill.color : 'none', gradient: fill ? gradientOf(fill) : null,
    stroke: strokes.length ? strokes[0].color : 'none', lw: strokes[0]?.lw, tr: first.tr, layer: first.layer,
    groups: groupNames(first).filter((n) => !n.startsWith('*VS')),
  };
}

/** An ordinary CadCraft entity as sub-paths, or null. */
export function subsOfPlain(e) {
  if (e.type === 'line') return [polyline([P(e.x1, e.y1), P(e.x2, e.y2)], false)];
  if (e.type === 'circle') return [ellipse(e.cx, e.cy, e.r, e.r)];
  if (e.type === 'hatch') return loopsFrom(e);
  if (e.type === 'spline' && isCubic(e) && !e.weights) {
    const k = e.knots, n = (e.ctrl.length - 1) / 3;
    for (let i = 0; i < n - 1; i++) if (k[4 + 3 * i] !== k[6 + 3 * i]) return null;
    const s = subOfSpline(e, null);
    s.closed = dist(s.pts[0], s.pts[s.pts.length - 1]) < 1e-9;
    return [s];
  }
  if (e.type !== 'poly' || e.pts.length < 2) return null;
  const parts = [], n = e.closed ? e.pts.length : e.pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = e.pts[i], b = e.pts[(i + 1) % e.pts.length], bulge = a.b || 0, c = dist(a, b);
    if (c < 1e-12) continue;
    if (!bulge) { parts.push(polyline([P(a.x, a.y), P(b.x, b.y)], false).pts); continue; }
    const sweep = 4 * Math.atan(bulge), r = c / (2 * Math.sin(sweep / 2)), R = Math.abs(r);
    const h = r * Math.cos(sweep / 2), cx = (a.x + b.x) / 2 - (b.y - a.y) / c * h, cy = (a.y + b.y) / 2 + (b.x - a.x) / c * h;
    const m = Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9), step = sweep / m, k = 4 / 3 * Math.tan(step / 4), a0 = Math.atan2(a.y - cy, a.x - cx);
    const at = (t) => P(cx + R * Math.cos(t), cy + R * Math.sin(t));
    for (let j = 0; j < m; j++) {
      const u = a0 + j * step, v = u + step, A = at(u), B = at(v);
      parts.push([A, P(A.x - k * R * Math.sin(u), A.y + k * R * Math.cos(u)), P(B.x + k * R * Math.sin(v), B.y - k * R * Math.cos(v)), B]);
    }
  }
  if (!parts.length) return null;
  const pts = [parts[0][0]];
  for (const g of parts) pts.push(g[1], g[2], g[3]);
  return [{ closed: !!e.closed, pts, smooth: new Array(parts.length + 1).fill(false) }];
}

/** Inside a change: keep fill and stroke together after grips, MOVE, ROTATE and the like. */
export function follow(api, doc, ops) {
  const todo = new Map();
  for (const op of ops.slice()) {
    if (!op.before || !op.after || !op.map) continue;
    const d = meta(api, op.after);
    if (!d) continue;
    const key = d.o + '|' + groupNames(op.after).join();
    if (!todo.has(key)) todo.set(key, { map: op.map, strokes: [], fill: null });
    if (d.r === 'f') todo.get(key).fill = op; else todo.get(key).strokes.push(op);
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const { map, strokes, fill } of todo.values()) {
    const moved = strokes.filter((op) => isCubic(op.after) && !same(op.before.ctrl, op.after.ctrl));
    if (moved.length) {
      for (const op of moved) {
        if (op.before.ctrl.length !== op.after.ctrl.length) continue;
        const changed = op.after.ctrl.map((p, i) => (dist(p, op.before.ctrl[i]) > 1e-9 ? i : -1)).filter((i) => i >= 0);
        if (changed.length !== 1) continue;
        const s = constrain(subOfSpline(op.after, meta(api, op.after)), changed[0], op.before.ctrl[changed[0]]);
        doc.update(op.id, { ...map.get(op.id), ctrl: s.pts }, map);
      }
      const members = membersOf(api, { entities: map }, map.get(moved[0].id));
      const hatch = members.find((m) => meta(api, m).r === 'f');
      if (hatch) {
        const subs = members.filter((m) => meta(api, m).r === 's').sort((a, b) => meta(api, a).i - meta(api, b).i).map((m) => subOfSpline(m, meta(api, m)));
        doc.update(hatch.id, { ...hatch, loops: loopsOf(subs) }, map);
      }
    } else if (fill && !strokes.length && !same(fill.before.loops, fill.after.loops)) {
      // the fill moved alone: take the stored path (or the strokes) with it
      const m = fill.before.loops.length === fill.after.loops.length ? affineBetween(fill.before.loops[0], fill.after.loops[0]) : null;
      if (!m) continue;
      const d = meta(api, fill.after);
      if (d.path) {
        const { path, ...rest } = d, next = { ...rest, path: packPath(unpackPath(path).map((s) => transform(s, m))) };
        const keep = !long(next);
        if (!keep) api.print(api.t('msg.pathLost'));
        doc.update(fill.id, api.data.set(map.get(fill.id), keep ? next : rest), map);
      }
      for (const x of membersOf(api, { entities: map }, fill.after)) if (meta(api, x).r === 's') doc.update(x.id, { ...x, ctrl: transform(subOfSpline(x, null), m).pts }, map);
    }
  }
}
