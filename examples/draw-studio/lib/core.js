/* SPDX-License-Identifier: Apache-2.0 */
// Between the pure shape data and the drawing: reading objects, adding and replacing them.
import { pack, unpack } from './curve.js';
import { draw, entityPaths, toWorld, toLocal } from './shape.js';
import { drag } from './nodes.js';

/** The most data CadCraft keeps on one object, in characters of JSON. */
export const MAX_DATA = 12000;
export const DEFAULT_STYLE = { f: null, s: { c: '#000000', w: 0 }, t: 0 };

export function makeCore(api) {
  let warned = false;   // one message for a drag, not one per pointer move
  api.objects.define('shape', {
    version: 1,
    name: api.t('shape.name'),
    draw,
    grips(d) {
      const out = [];
      unpack(d.p).forEach((p, pi) => p.nodes.forEach((n, i) => {
        out.push({ x: n.x, y: n.y, key: 'n.' + pi + '.' + i });
        for (const h of ['i', 'o']) if (n[h]) out.push({ x: n.x + n[h][0], y: n.y + n[h][1], key: h + '.' + pi + '.' + i });
      }));
      return out;
    },
    gripMove(d, key, to) {
      const [type, pi, i] = String(key).split('.');
      const paths = unpack(d.p);
      if (drag(paths, type, Number(pi), Number(i), to)) {
        const p = pack(paths);
        if (JSON.stringify({ ...d, p }).length <= MAX_DATA) { d.p = p; warned = false; }
        else if (!warned) { warned = true; api.print(api.t('err.too_big')); }
      }
      return d;
    },
  });

  const isShape = (e) => api.objects.is(e, 'shape');
  const style = () => ({ ...DEFAULT_STYLE, ...(api.storage.get('style') || {}) });
  const setStyle = (patch) => api.storage.set('style', { ...style(), ...patch });

  /** An entity → {e, d} with d in drawing coordinates, or null when it is not something with an outline. */
  function read(e) {
    if (!e) return null;
    if (isShape(e)) { const d = api.objects.dataOf(e); return d ? { e, d: toWorld(e, d), shape: true } : null; }
    const paths = entityPaths(e);
    if (!paths) return null;
    const s = typeof e.color === 'string' ? { c: e.color, w: e.w || 0 } : { c: '#000000', w: e.w || 0 };
    return { e, d: { p: pack(paths), f: null, s, t: 0 }, shape: false };
  }

  /** Data in drawing coordinates → an entity to add. Throws when it is too big for one object. */
  function make(d, keep = {}) {
    const { x, y, data } = toLocal(d);
    return { ...api.objects.create('shape', data, keep), x, y };
  }
  /** `item` (from read) with new data, in place: same object, same spot in the draw order. */
  function changed(item, d) {
    const { x, y, data } = toLocal(d);
    const e = item.e;
    if (item.shape) return { ...api.objects.update(e, data), x, y, rot: 0, sx: 1, sy: 1 };
    const made = api.objects.create('shape', data, { layer: e.layer });
    return { ...made, x, y, ...(e.key ? { key: e.key } : {}) };
  }

  /** Run edits as one undo step; a shape too large for CadCraft's object data is reported, not half done. */
  function edit(c, label, fn) {
    try { (c?.doc || api.doc).change(label, fn); return true; } catch (err) {
      if (!/limit is/.test(String(err?.message))) throw err;
      api.print(api.t('err.too_big'));
      return false;
    }
  }

  /** The objects a command works on, in the order picked (the last one is the target). */
  async function pickShapes(c, prompt) {
    const got = await c.select(prompt || api.t('ask.objects'));
    return [...(got || [])].map((id) => read(c.doc.get(typeof id === 'object' ? id.id : id))).filter(Boolean);
  }
  async function pickOne(c, prompt) {
    const hit = await c.entity(prompt || api.t('ask.object'));
    const item = hit && read(c.doc.get(hit.id));
    if (hit && !item) c.print(api.t('err.not_a_shape'));
    return item || null;
  }

  /** Items sorted back to front. */
  function inDrawOrder(doc, items) {
    const order = new Map(doc.all().map((e, i) => [e.id, i]));
    return items.slice().sort((a, b) => order.get(a.e.id) - order.get(b.e.id));
  }

  return { api, isShape, style, setStyle, read, make, changed, edit, pickShapes, pickOne, inDrawOrder };
}
