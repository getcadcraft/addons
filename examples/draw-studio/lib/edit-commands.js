/* SPDX-License-Identifier: Apache-2.0 */
// Commands that work on shapes: pick, nodes, shaping, fills and outlines, clipping, contour, blend, copies, page.
import { pack, unpack, bounds, flatten } from './curve.js';
import * as nodes from './nodes.js';
import { combine, area } from './boolean.js';
import { offset, blend, mixColor } from './effects.js';
import { moved } from './shape.js';
import { parseColor } from './svg.js';

const closedOf = (d) => unpack(d.p).filter((p) => p.closed && p.nodes.length > 1);
/** '#rrggbb', a colour name, r,g,b → '#rrggbb'; NONE → null; anything else → undefined. */
export function readColor(text) {
  const s = String(text ?? '').trim().toLowerCase();
  if (s === 'none' || s === 'n') return null;
  const rgb = /^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/.exec(s);
  return parseColor(rgb ? 'rgb(' + rgb.slice(1).join(',') + ')' : s) ?? undefined;
}

export function editCommands(core, add) {
  const { api } = core;
  const keyword = async (c, prompt, list, dflt) => {
    const r = await c.keyword(prompt, { options: list.map(([k, label]) => api.commands.option(k, label)), default: dflt });
    return String(r?.option ?? r ?? dflt).toUpperCase();
  };
  const askColor = async (c, prompt, dflt) => {
    const got = readColor(await c.string(prompt, { default: dflt }));
    if (got === undefined) c.print(api.t('err.color'));
    return got;
  };
  /** New data for each item, one undo step. */
  const restyle = (c, label, items, fn) => core.edit(c, label, () => { for (const it of items) c.doc.update(it.e.id, core.changed(it, fn(it.d))); });

  /** The topmost filled shape whose fill covers a point (even-odd, so a hole is not the shape). */
  function filledAt(doc, at) {
    const covers = (it) => closedOf(it.d).reduce((inside, path) => {
      const pts = flatten(path);
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if ((yi > at.y) !== (yj > at.y) && at.x < ((xj - xi) * (at.y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    }, false);
    return doc.all().filter((e) => core.isShape(e) && (doc.editable?.(e) ?? true)).map((e) => core.read(e))
      .filter((it) => it && (it.d.f || it.d.clip) && covers(it)).pop() || null;
  }
  // CadCraft picks a block reference by its drawn lines only, and add-ons cannot change that: this tool takes a click inside the fill
  add('DSPICK', [], async (c) => {
    let items = api.selection().map((id) => core.read(c.doc.get(id))).filter(Boolean);
    if (!items.length) {
      const at = await c.point(api.t('pick.ask'), { none: true });
      if (!at) return;
      const hit = filledAt(c.doc, at);
      if (!hit) { c.print(api.t('pick.none')); return; }
      items = [hit];
    }
    const b = bounds(items.flatMap((it) => unpack(it.d.p)));
    api.select(items.map((it) => it.e.id));
    c.print(api.t('pick.info', { n: items.length, w: (b.x1 - b.x0).toFixed(3), h: (b.y1 - b.y0).toFixed(3), x: b.x0.toFixed(3), y: b.y0.toFixed(3) }));
  }, api.t('pick.help'), { keepSelection: true });

  // ---- the Shape tool
  const OPS = {
    A: { run: (p, at) => nodes.addNode(p, nodes.nearestSegment(p, at)) },
    D: { run: (p, at) => nodes.deleteNode(p, nodes.nearestNode(p, at)) },
    C: { run: (p, at) => nodes.setKind(p, nodes.nearestNode(p, at), 'c') },
    S: { run: (p, at) => nodes.setKind(p, nodes.nearestNode(p, at), 's') },
    Y: { run: (p, at) => nodes.setKind(p, nodes.nearestNode(p, at), 'y') },
    L: { run: (p, at) => nodes.toLine(p, nodes.nearestSegment(p, at)) },
    U: { run: (p, at) => nodes.toCurve(p, nodes.nearestSegment(p, at)) },
    B: { run: (p, at) => nodes.breakAt(p, nodes.nearestNode(p, at)) },
    O: { run: (p, at) => nodes.close(p, nodes.nearestNode(p, at)) },
  };
  add('DSSHAPE', ['DSS'], async (c) => {
    let item = await core.pickOne(c);
    if (!item) return;
    const list = [['A', api.t('node.add')], ['D', api.t('node.delete')], ['C', api.t('node.cusp')], ['S', api.t('node.smooth')], ['Y', api.t('node.symmetric')],
      ['L', api.t('node.line')], ['U', api.t('node.curve')], ['B', api.t('node.break')], ['O', api.t('node.close')], ['X', api.t('node.exit')]];
    for (;;) {
      api.select([item.e.id]);
      const k = await keyword(c, api.t('node.ask'), list, 'X');
      if (!OPS[k]) break;
      const at = await c.point(api.t('node.where'), { none: true });
      if (!at) continue;
      const paths = unpack(item.d.p);
      if (!OPS[k].run(paths, at)) { c.print(api.t('node.cannot')); continue; }
      const id = item.e.id;
      if (!core.edit(c, 'DSSHAPE', () => c.doc.update(id, core.changed(item, { ...item.d, p: pack(paths) })))) continue;
      item = core.read(c.doc.get(id));
    }
  }, api.t('node.help'));

  add('DSCURVES', [], async (c) => {
    const items = (await core.pickShapes(c)).filter((it) => !it.shape);
    if (restyle(c, 'DSCURVES', items, (d) => d)) c.print(api.t('curves.done', { n: items.length }));
  }, api.t('curves.help'));

  // ---- shaping
  /** Weld, trim and intersect: the object picked last is the target and gives the result its look. */
  const shaping = (name, run) => async (c) => {
    const items = (await core.pickShapes(c, api.t('shaping.ask'))).filter((it) => closedOf(it.d).length);
    if (items.length < 2) { c.print(api.t('err.two_closed')); return; }
    const target = items.at(-1), others = items.slice(0, -1);
    if (!run(c, target, others, items)) c.print(api.t('shaping.empty', { name }));
  };
  add('DSWELD', [], shaping('DSWELD', (c, target, others) => {
    let acc = closedOf(target.d);
    for (const o of others) acc = combine('union', acc, closedOf(o.d));
    if (!acc.length) return false;
    core.edit(c, 'DSWELD', () => {
      c.doc.update(target.e.id, core.changed(target, { ...target.d, p: pack(acc) }));
      for (const o of others) c.doc.remove(o.e.id);
    });
    return true;
  }), api.t('weld.help'));
  add('DSTRIM', [], shaping('DSTRIM', (c, target, others) => {
    let acc = closedOf(target.d);
    for (const o of others) acc = combine('subtract', acc, closedOf(o.d));
    if (!acc.length) return false;
    core.edit(c, 'DSTRIM', () => c.doc.update(target.e.id, core.changed(target, { ...target.d, p: pack(acc) })));
    return true;
  }), api.t('trim.help'));
  add('DSINTERSECT', [], shaping('DSINTERSECT', (c, target, others) => {
    let acc = closedOf(target.d);
    for (const o of others) acc = combine('intersect', acc, closedOf(o.d));
    if (!acc.length || area(acc) < 1e-9) return false;
    core.edit(c, 'DSINTERSECT', () => c.doc.add(core.make({ ...target.d, clip: undefined, p: pack(acc) }, { layer: target.e.layer })));
    return true;
  }), api.t('intersect.help'));
  add('DSMINUS', [], shaping('DSMINUS', (c, target, others, items) => {
    const sorted = core.inDrawOrder(c.doc, items), front = sorted.at(-1);
    let acc = closedOf(front.d);
    for (const o of sorted.slice(0, -1)) acc = combine('subtract', acc, closedOf(o.d));
    if (!acc.length) return false;
    core.edit(c, 'DSMINUS', () => {
      c.doc.update(front.e.id, core.changed(front, { ...front.d, p: pack(acc) }));
      for (const o of sorted.slice(0, -1)) c.doc.remove(o.e.id);
    });
    return true;
  }), api.t('minus.help'));

  add('DSCOMBINE', [], async (c) => {
    const items = await core.pickShapes(c);
    if (items.length < 2) { c.print(api.t('err.two')); return; }
    const target = items.at(-1);
    core.edit(c, 'DSCOMBINE', () => {
      c.doc.update(target.e.id, core.changed(target, { ...target.d, p: items.flatMap((it) => it.d.p) }));
      for (const o of items.slice(0, -1)) c.doc.remove(o.e.id);
    });
  }, api.t('combine.help'));
  add('DSBREAKAPART', [], async (c) => {
    const items = (await core.pickShapes(c)).filter((it) => it.d.p.length > 1 && !it.d.clip);
    core.edit(c, 'DSBREAKAPART', () => {
      for (const it of items) {
        for (const p of it.d.p) c.doc.add(core.make({ ...it.d, p: [p] }, { layer: it.e.layer }));
        c.doc.remove(it.e.id);
      }
    });
  }, api.t('breakapart.help'));

  // ---- fill, outline, transparency
  add('DSFILL', [], async (c) => {
    const items = await core.pickShapes(c);
    const col = await askColor(c, api.t('fill.ask'), '#ff0000');
    if (col === undefined) return;
    const f = col ? { c: col } : null;
    if (!items.length) { core.setStyle({ f }); c.print(api.t('style.default')); return; }
    restyle(c, 'DSFILL', items, (d) => ({ ...d, f }));
  }, api.t('fill.help'));
  add('DSOUTLINE', [], async (c) => {
    const items = await core.pickShapes(c);
    const col = await askColor(c, api.t('outline.ask'), '#000000');
    if (col === undefined) return;
    const s = col ? { c: col, w: Math.max(0, Number(await c.number(api.t('outline.width'), { default: core.style().s?.w || 0 })) || 0) } : null;
    if (!items.length) { core.setStyle({ s }); c.print(api.t('style.default')); return; }
    restyle(c, 'DSOUTLINE', items, (d) => ({ ...d, s }));
  }, api.t('outline.help'));
  add('DSGRADIENT', [], async (c) => {
    const items = await core.pickShapes(c);
    if (!items.length) return;
    const g = (await keyword(c, api.t('gradient.type'), [['L', api.t('gradient.linear')], ['R', api.t('gradient.radial')]], 'L')) === 'R' ? 'radial' : 'linear';
    const c1 = await askColor(c, api.t('gradient.from'), '#000000');
    const c2 = await askColor(c, api.t('gradient.to'), '#ffffff');
    if (!c1 || !c2) return;
    const a = g === 'linear' ? Number(await c.number(api.t('gradient.angle'), { default: 0 })) || 0 : 0;
    const n = Math.max(2, Math.min(64, Math.round(Number(await c.number(api.t('gradient.steps'), { default: 24 })) || 24)));
    restyle(c, 'DSGRADIENT', items, (d) => ({ ...d, f: { g, c1, c2, a, n } }));
  }, api.t('gradient.help'));
  add('DSTRANSPARENCY', [], async (c) => {
    const items = await core.pickShapes(c);
    if (!items.length) return;
    const t = Math.round(Math.max(0, Math.min(90, Number(await c.number(api.t('transparency.ask'), { default: 50 })) || 0)));
    restyle(c, 'DSTRANSPARENCY', items, (d) => ({ ...d, t }));
  }, api.t('transparency.help'));

  // ---- clip to frame
  add('DSCLIP', [], async (c) => {
    const items = await core.pickShapes(c, api.t('clip.contents'));
    if (!items.length) return;
    api.select([]);
    const frame = await core.pickOne(c, api.t('clip.frame'));
    if (!frame) return;
    if (!closedOf(frame.d).length || items.some((it) => it.e.id === frame.e.id)) { c.print(api.t('clip.bad_frame')); return; }
    const inner = core.inDrawOrder(c.doc, items);
    const clip = [...(frame.d.clip || []), ...inner.flatMap((it) => [{ p: it.d.p, f: it.d.f, s: it.d.s, t: it.d.t }, ...(it.d.clip || [])])];
    core.edit(c, 'DSCLIP', () => {
      c.doc.update(frame.e.id, core.changed(frame, { ...frame.d, clip }));
      for (const it of inner) c.doc.remove(it.e.id);
    });
  }, api.t('clip.help'));
  add('DSEXTRACT', [], async (c) => {
    const frame = await core.pickOne(c, api.t('clip.pick'));
    if (!frame) return;
    if (!frame.d.clip?.length) { c.print(api.t('clip.none')); return; }
    const { clip, ...rest } = frame.d;
    core.edit(c, 'DSEXTRACT', () => {
      c.doc.update(frame.e.id, core.changed(frame, rest));
      for (const d of clip) c.doc.add(core.make(d, { layer: frame.e.layer }));
    });
  }, api.t('clip.extract_help'));

  // ---- contour and blend
  add('DSCONTOUR', [], async (c) => {
    const item = await core.pickOne(c);
    if (!item || !closedOf(item.d).length) { if (item) c.print(api.t('err.closed')); return; }
    const inward = (await keyword(c, api.t('contour.side'), [['O', api.t('contour.outside')], ['I', api.t('contour.inside')]], 'O')) === 'I';
    const steps = Math.max(1, Math.min(50, Math.round(Number(await c.number(api.t('contour.steps'), { default: 3 })) || 3)));
    const gap = Math.abs(Number(await c.distance(api.t('contour.offset'), { default: 2 })) || 0);
    if (!gap) return;
    const corners = { R: 'round', M: 'miter', B: 'bevel' }[await keyword(c, api.t('contour.corners'), [['R', api.t('contour.round')], ['M', api.t('contour.miter')], ['B', api.t('contour.bevel')]], 'R')] || 'round';
    const base = closedOf(item.d), fill = item.d.f?.c || item.d.f?.c1 || null;
    const rings = [];
    for (let i = 1; i <= steps; i++) {
      const paths = offset(base, (inward ? -1 : 1) * gap * i, corners);
      if (!paths.length) break;
      rings.push({ p: pack(paths), f: fill ? { c: mixColor(fill, '#ffffff', i / steps) } : null, s: item.d.s, t: item.d.t });
    }
    if (!rings.length) { c.print(api.t('contour.nothing')); return; }
    const done = core.edit(c, 'DSCONTOUR', () => {
      const ids = rings.map((d) => c.doc.add(core.make(d, { layer: item.e.layer })).id);
      // outward rings lie behind the object, largest first; inward ones on top of it
      if (!inward && c.doc.reorder) {
        const rest = c.doc.all().map((e) => e.id).filter((id) => !ids.includes(id));
        rest.splice(rest.indexOf(item.e.id), 0, ...ids.slice().reverse());
        c.doc.reorder(rest);
      }
    });
    if (done) c.print(api.t('contour.done', { n: rings.length }));
  }, api.t('contour.help'));

  add('DSBLEND', [], async (c) => {
    const items = await core.pickShapes(c, api.t('blend.ask'));
    if (items.length !== 2) { c.print(api.t('blend.two')); return; }
    const [a, b] = items;
    const steps = Math.max(1, Math.min(200, Math.round(Number(await c.number(api.t('blend.steps'), { default: 20 })) || 20)));
    const between = blend(unpack(a.d.p), unpack(b.d.p), steps);
    const solid = (f) => f?.c || f?.c1 || null;
    core.edit(c, 'DSBLEND', () => {
      const ids = between.map((paths, k) => {
        const t = (k + 1) / (steps + 1);
        const fa = solid(a.d.f), fb = solid(b.d.f), sa = a.d.s, sb = b.d.s;
        const f = fa || fb ? { c: mixColor(fa || fb, fb || fa, t) } : null;
        const s = sa || sb ? { c: mixColor((sa || sb).c, (sb || sa).c, t), w: (sa?.w || 0) * (1 - t) + (sb?.w || 0) * t } : null;
        return c.doc.add(core.make({ p: pack(paths), f, s, t: Math.round((a.d.t || 0) * (1 - t) + (b.d.t || 0) * t) }, { layer: a.e.layer })).id;
      });
      // the second object ends up on top of the steps
      if (c.doc.reorder) {
        const rest = c.doc.all().map((e) => e.id).filter((id) => !ids.includes(id) && id !== b.e.id);
        rest.splice(rest.indexOf(a.e.id) + 1, 0, ...ids, b.e.id);
        c.doc.reorder(rest);
      }
    });
  }, api.t('blend.help'));

  // ---- step and repeat
  add('DSREPEAT', [], async (c) => {
    const items = await core.pickShapes(c);
    if (!items.length) return;
    const n = Math.max(1, Math.min(500, Math.round(Number(await c.number(api.t('repeat.copies'), { default: 1 })) || 1)));
    const b = bounds(items.flatMap((it) => unpack(it.d.p)));
    const dx = Number(await c.number(api.t('repeat.dx'), { default: Math.round((b.x1 - b.x0) * 1.1 * 1000) / 1000 })) || 0;
    const dy = Number(await c.number(api.t('repeat.dy'), { default: 0 })) || 0;
    core.edit(c, 'DSREPEAT', () => {
      for (let i = 1; i <= n; i++) for (const it of core.inDrawOrder(c.doc, items)) c.doc.add(core.make(moved(it.d, dx * i, dy * i), { layer: it.e.layer }));
    });
  }, api.t('repeat.help'));

  // ---- page setup
  const PAGES = { 1: [210, 297], 2: [297, 420], 3: [148, 210], 4: [215.9, 279.4], 5: [279.4, 431.8] };
  add('DSPAGE', [], async (c) => {
    const layout = c.doc.layout;
    if (!layout) { c.print(api.t('err.need_layout')); return; }
    const size = await keyword(c, api.t('page.size'), [['1', api.t('page.a4')], ['2', api.t('page.a3')], ['3', api.t('page.a5')], ['4', api.t('page.letter')], ['5', api.t('page.tabloid')], ['6', api.t('page.custom')]], '1');
    const unit = layout.paper.unit === 'in' ? 25.4 : 1;
    let w, h;
    if (PAGES[size]) {
      const land = (await keyword(c, api.t('page.orientation'), [['P', api.t('page.portrait')], ['L', api.t('page.landscape')]], 'P')) === 'L';
      [w, h] = PAGES[size].map((v) => v / unit);
      if (land) [w, h] = [h, w];
    } else {
      w = Number(await c.number(api.t('page.width'), { default: layout.paper.w }));
      h = Number(await c.number(api.t('page.height'), { default: layout.paper.h }));
    }
    if (!(w > 0 && h > 0)) return;
    const paper = { ...layout.paper, w, h };
    delete paper.key;   // no longer one of CadCraft's named sheet sizes
    core.edit(c, 'DSPAGE', () => c.doc.setLayouts(c.doc.layouts.map((l) => (l === layout ? { ...l, paper } : l))));
    c.doc.setSpace?.(c.doc.layouts.find((l) => l.name === layout.name));
    api.redraw();
  }, api.t('page.help'));
}
