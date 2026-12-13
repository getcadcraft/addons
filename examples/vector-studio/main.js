/* SPDX-License-Identifier: Apache-2.0 */
/**
 * Vector Studio — a vector-art workflow for CadCraft sheets (add-on API 1.0). Objects are native splines and hatches.
 */
import { P, sub, dist, mul, add, bbox, move, rect, ellipse, polygon, fromSegs, lineSeg, nearest, nearestAnchor, loopsOf, addAnchor, deleteAnchor, convertAnchor, anchorCount } from './lib/geom.js';
import { boolean } from './lib/boolean.js';
import { parseColor, DEFAULT_SWATCHES } from './lib/color.js';
import { readSvg, writeSvg } from './lib/svg.js';
import { iconGrid } from './lib/grid.js';
import { space, newKey, addObject, readObject, subsOfPlain, follow, splineOf, withGroup, withoutGroup, groupNames, tooBig } from './lib/model.js';

const ARTBOARDS = [['a5', 148, 210], ['a4', 210, 297], ['a3', 297, 420], ['letter', 215.9, 279.4], ['tabloid', 279.4, 431.8], ['card', 89, 51], ['square', 200, 200], ['screen', 508, 285.75]];

/** Millimetres per drawing unit in the space being drawn in. */
function mmPerUnit(doc) {
  if (doc.layout?.paper) return doc.layout.paper.unit === 'in' ? 25.4 : 1;
  return { inches: 25.4, feet: 304.8, centimeters: 10, meters: 1000 }[String(doc.meta?.units || '')] ?? 1;
}

export function activate(api) {
  const style = { fill: '#d9d9d9', stroke: '#000000', lw: undefined, ...(api.storage.get('style') || {}) };
  const saveStyle = () => api.storage.set('style', style);
  const swatches = () => api.storage.get('swatches') || DEFAULT_SWATCHES;
  const opt = (key, id) => api.commands.option(key, api.t(id));
  const key = (r) => r?.option ?? r;
  const shows = (o) => (!!o.stroke && o.stroke !== 'none') || ((!!o.gradient || o.fill !== 'none') && loopsOf(o.subs).length > 0);
  const styled = (subs, over = {}) => {
    const o = { subs, fill: style.fill, stroke: style.stroke, lw: style.lw, ...over };
    return shows(o) ? o : { ...o, stroke: '#000000' };   // never make something that cannot be seen
  };

  api.drawing.afterChange((doc, ops) => follow(api, doc, ops));

  /** False, with a message, when an object would need more data than CadCraft keeps. */
  function fits(o) {
    if (!tooBig(o)) return true;
    api.print(api.t('msg.tooBig'));
    return false;
  }

  // ---------------------------------------------------------------- picking and rewriting objects
  /** The vector objects among some ids, bottom of the draw order first. */
  function objectsAt(doc, ids) {
    const want = new Set(ids), seen = new Set(), out = [];
    for (const [id, e] of space(doc)) {
      if (!want.has(id) || seen.has(id)) continue;
      const o = readObject(api, doc, e);
      if (!o) continue;
      o.ids.forEach((i) => seen.add(i));
      out.push(o);
    }
    return out;
  }
  async function pickObjects(c, min = 1) {
    const list = objectsAt(c.doc, await c.select(api.t('ask.select')) || []);
    if (list.length >= min) return list;
    c.print(api.t('msg.need', { n: min }));
    return null;
  }
  /** Replace an object's entities, keeping its place in the draw order. Inside doc.change. */
  function rewrite(doc, o, next) {
    if (!shows({ ...o, ...next })) { api.print(api.t('msg.invisible')); return []; }
    if (!fits({ ...o, ...next })) return [];
    const order = [...space(doc).keys()], at = order.findIndex((id) => o.ids.includes(id));
    o.ids.forEach((id) => doc.remove(id));
    const made = addObject(api, doc, { ...o, ...next }, o.groups);
    if (at >= 0 && doc.reorder) {
      const ids = order.filter((id) => !o.ids.includes(id));
      ids.splice(order.slice(0, at).filter((id) => !o.ids.includes(id)).length, 0, ...made.map((e) => e.id));
      doc.reorder(ids);
    }
    return made;
  }
  const make = (c, label, o) => fits(o) && c.doc.change(label, () => addObject(api, c.doc, o));
  const cmd = (name, fn, extra = {}) => api.commands.add(name, [], fn, { ...extra, help: () => api.t(`help.${name}`) });
  async function number(c, prompt, fallback, min, max) {
    const v = await c.number(api.t(prompt), { default: fallback });
    return Math.max(min, Math.min(max, Number.isFinite(+v) && v !== null && v !== '' ? +v : fallback));
  }
  async function color(c, prompt, fallback) {
    const got = parseColor(await c.string(api.t(prompt), { default: fallback }));
    if (got === null) c.print(api.t('msg.colour'));
    return got;
  }

  // ---------------------------------------------------------------- pen and shapes
  cmd('VSPEN', async (c) => {
    const anchors = [];   // { p, out: handle or null, smooth }
    let smoothMode = false;
    const build = (list, closed) => {
      const all = closed ? [...list, list[0]] : list;
      const auto = (i) => {
        const n = list.length, prev = closed || i > 0 ? list[(i - 1 + n) % n].p : list[i].p, next = closed || i < n - 1 ? list[(i + 1) % n].p : list[i].p;
        return mul(sub(next, prev), 1 / 6);
      };
      const handle = list.map((a, i) => (a.out ? sub(a.out, a.p) : a.smooth ? auto(i) : null));
      const segs = all.slice(1).map((b, i) => {
        const a = all[i], ha = handle[i], hb = handle[(i + 1) % list.length], s = lineSeg(a.p, b.p);
        if (ha) s[1] = add(a.p, ha);
        if (hb) s[2] = sub(b.p, hb);
        return s;
      });
      const flags = list.map((a) => !!(a.out || a.smooth));
      return fromSegs(segs, closed, closed ? [...flags, flags[0]] : flags);
    };
    anchors.push({ p: await c.point(api.t('ask.pen.start')), out: null, smooth: false });
    let closed = false;
    for (;;) {
      c.preview?.((cur) => [splineOf(build([...anchors, { p: cur, out: null, smooth: smoothMode }], false))]);
      const r = await c.point(api.t(smoothMode ? 'ask.pen.nextSmooth' : 'ask.pen.next'), {
        base: anchors[anchors.length - 1].p, none: true,
        options: [opt('H', 'opt.handle'), opt('S', 'opt.smooth'), opt('U', 'opt.undo'), opt('C', 'opt.close')],
      });
      if (!r) break;
      if (r.option === 'S') { smoothMode = !smoothMode; anchors[anchors.length - 1].smooth = smoothMode; continue; }
      if (r.option === 'U') { if (anchors.length > 1) anchors.pop(); continue; }
      if (r.option === 'C') { if (anchors.length > 1) { closed = true; break; } continue; }
      if (r.option === 'H') {
        const last = anchors[anchors.length - 1];
        c.preview?.((cur) => [{ type: 'line', x1: 2 * last.p.x - cur.x, y1: 2 * last.p.y - cur.y, x2: cur.x, y2: cur.y }]);
        const h = await c.point(api.t('ask.pen.handle'), { base: last.p, none: true });
        last.out = h || null;
        continue;
      }
      anchors.push({ p: r, out: null, smooth: smoothMode });
    }
    c.preview?.(null);
    if (anchors.length < 2) return;
    make(c, 'VSPEN', styled([build(anchors, closed)], closed ? {} : { fill: 'none', stroke: style.stroke === 'none' ? '#000000' : style.stroke }));
  });

  cmd('VSRECT', async (c) => {
    let r = 0, a = await c.point(api.t('ask.rect.first'), { options: [opt('R', 'opt.radius')] });
    while (a.option) {
      r = await number(c, 'ask.rect.radius', r, 0, 1e9);
      a = await c.point(api.t('ask.rect.first'), { options: [opt('R', 'opt.radius')] });
    }
    c.preview?.((cur) => [splineOf(rect(a.x, a.y, cur.x, cur.y, r))]);
    const b = await c.point(api.t('ask.rect.second'), { base: a });
    if (Math.abs(b.x - a.x) > 1e-9 && Math.abs(b.y - a.y) > 1e-9) make(c, 'VSRECT', styled([rect(a.x, a.y, b.x, b.y, r)]));
  });
  cmd('VSELLIPSE', async (c) => {
    const o = await c.point(api.t('ask.center'));
    const shape = (p) => ellipse(o.x, o.y, Math.abs(p.x - o.x), Math.abs(p.y - o.y));
    c.preview?.((cur) => [splineOf(shape(cur))]);
    let p = await c.point(api.t('ask.ellipse.corner'), { base: o, options: [opt('C', 'opt.circle')] });
    if (p.option) {
      c.preview?.((cur) => [splineOf(ellipse(o.x, o.y, dist(o, cur), dist(o, cur)))]);
      const q = await c.point(api.t('ask.radiusPoint'), { base: o }), r = dist(o, q);
      p = P(o.x + r, o.y + r);
    }
    if (Math.abs(p.x - o.x) > 1e-9 && Math.abs(p.y - o.y) > 1e-9) make(c, 'VSELLIPSE', styled([shape(p)]));
  });
  async function radial(c, name, star) {
    const n = Math.round(await number(c, star ? 'ask.star.points' : 'ask.polygon.sides', star ? 5 : 6, 3, 100));
    const inner = star ? await number(c, 'ask.star.inner', 0.45, 0.05, 0.95) : null;
    const o = await c.point(api.t('ask.center'));
    const shape = (p) => { const r = dist(o, p); return polygon(o.x, o.y, r, n, Math.atan2(p.y - o.y, p.x - o.x), star ? r * inner : null); };
    c.preview?.((cur) => [splineOf(shape(cur))]);
    const p = await c.point(api.t('ask.radiusPoint'), { base: o });
    if (dist(o, p) > 1e-9) make(c, name, styled([shape(p)]));
  }
  cmd('VSPOLYGON', (c) => radial(c, 'VSPOLYGON', false));
  cmd('VSSTAR', (c) => radial(c, 'VSSTAR', true));

  // ---------------------------------------------------------------- selection and text
  cmd('VSSELECT', async (c) => { c.print(api.t('msg.select')); }, { keepSelection: true });   // ends whatever tool was running

  cmd('VSTEXT', async (c) => {
    let h = api.storage.get('textHeight') || +(5 / mmPerUnit(c.doc)).toFixed(3);
    let ink = api.storage.get('textColor') || '#000000';
    const sample = (cur) => [{ type: 'text', x: cur.x, y: cur.y, h, rot: 0, s: api.t('text.sample'), ha: 'left', va: 'baseline', wf: 1 }];
    let at;
    for (;;) {
      c.preview?.(sample);
      at = await c.point(api.t('ask.text.at', { h, color: ink }), { options: [opt('H', 'opt.height'), opt('C', 'opt.colour')] });
      c.preview?.(null);
      if (!at.option) break;
      if (at.option === 'H') h = await number(c, 'ask.text.height', h, 0.001, 1e6);
      else { const got = await color(c, 'ask.text.colour', ink); if (got && got !== 'none') ink = got; }
    }
    api.storage.set('textHeight', h);
    api.storage.set('textColor', ink);
    const s = String(await c.string(api.t('ask.text')) ?? '').trim();
    if (s) c.doc.change('VSTEXT', () => c.doc.add({ type: 'text', x: at.x, y: at.y, h, rot: 0, s, ha: 'left', va: 'baseline', wf: 1, color: ink }));
  });

  cmd('VSCONVERT', async (c) => {
    const ids = [...await c.select(api.t('ask.select'))];
    let n = 0, big = 0;
    c.doc.change('VSCONVERT', () => {
      for (const id of ids) {
        const e = c.doc.get(id);
        if (!e || readObject(api, c.doc, e)) continue;
        const subs = subsOfPlain(e);
        if (!subs) continue;
        const open = !subs.every((s) => s.closed);
        const made = styled(subs, { layer: e.layer, ...(open ? { fill: 'none', stroke: style.stroke === 'none' ? '#000000' : style.stroke } : {}) });
        if (tooBig(made)) { big++; continue; }   // the original stays
        addObject(api, c.doc, made);
        c.doc.remove(id);
        n++;
      }
    });
    c.print(api.t('msg.converted', { n }));
    if (big) c.print(api.t('msg.tooBigSome', { n: big }));
  });

  // ---------------------------------------------------------------- direct selection and anchors
  cmd('VSDIRECT', async (c) => {
    const pick = await c.entity(api.t('ask.path'));
    const o = readObject(api, c.doc, c.doc.get(pick.id));
    if (!o) return c.print(api.t('msg.notPath'));
    const strokes = o.members.filter((e) => e.type === 'spline').map((e) => e.id);
    if (!strokes.length) return c.print(api.t('msg.noStroke'));
    api.select(strokes);
    api.redraw?.();   // grips show at once
    c.print(api.t('msg.direct'));
  }, { keepSelection: true });   // otherwise CadCraft clears the selection when a command ends
  async function anchorEdit(c, name, prompt, edit) {
    const pick = await c.entity(api.t(prompt));
    const o = readObject(api, c.doc, c.doc.get(pick.id));
    if (!o) return c.print(api.t('msg.notPath'));
    let best = 0, d = Infinity;
    o.subs.forEach((s, i) => { const n = nearest(s, pick.point); if (n.d < d) { d = n.d; best = i; } });
    const next = await edit(o.subs[best], pick.point);
    if (!next) return c.print(api.t('msg.tooShort'));
    c.doc.change(name, () => rewrite(c.doc, o, { subs: o.subs.map((s, i) => (i === best ? next : s)) }));
  }
  cmd('VSADDANCHOR', (c) => anchorEdit(c, 'VSADDANCHOR', 'ask.addAnchor', (s, p) => { const n = nearest(s, p); return addAnchor(s, n.seg, Math.max(0.001, Math.min(0.999, n.t))); }));
  cmd('VSDELANCHOR', (c) => anchorEdit(c, 'VSDELANCHOR', 'ask.delAnchor', (s, p) => deleteAnchor(s, nearestAnchor(s, p).i)));
  cmd('VSCONVERTANCHOR', (c) => anchorEdit(c, 'VSCONVERTANCHOR', 'ask.convertAnchor', (s, p) => {
    const i = nearestAnchor(s, p).i % anchorCount(s);
    return convertAnchor(s, i, !s.smooth[i]);
  }));

  // ---------------------------------------------------------------- appearance
  /** Change the look of objects; with none picked it sets the look of the next ones. */
  function restyle(doc, label, ids, patch) {
    const list = objectsAt(doc, ids);
    const made = [];
    if (list.length) doc.change(label, () => list.forEach((o) => made.push(...rewrite(doc, o, patch))));
    if (made.length) api.select(made.map((e) => e.id));
    return list.length;
  }
  function setPaint(which, value, ids) {
    style[which] = value; saveStyle();
    // text has no path: the fill colour is the colour of its letters
    const texts = which === 'fill' && value !== 'none' ? [...ids].map((id) => api.doc.get(id)).filter((e) => e && (e.type === 'text' || e.type === 'mtext')) : [];
    if (texts.length) api.doc.change('VSFILL', () => texts.forEach((e) => api.doc.update(e.id, { ...e, color: value })));
    return restyle(api.doc, which === 'fill' ? 'VSFILL' : 'VSSTROKE', ids, which === 'fill' ? { fill: value, gradient: null } : { stroke: value });
  }
  cmd('VSFILL', async (c) => {
    const ids = [...await c.select(api.t('ask.select'))];
    const v = await color(c, 'ask.fill', style.fill);
    if (v) setPaint('fill', v, ids);
  });
  cmd('VSSTROKE', async (c) => {
    const ids = [...await c.select(api.t('ask.select'))];
    const v = await color(c, 'ask.stroke', style.stroke);
    if (!v) return;
    let lw;
    if (v !== 'none') {
      const mm = await number(c, 'ask.width', (style.lw ?? 25) / 100, 0, 2.11);
      lw = Math.round(mm * 100); style.lw = lw;
    }
    style.stroke = v; saveStyle();
    restyle(c.doc, 'VSSTROKE', ids, { stroke: v, ...(lw !== undefined ? { lw } : {}) });
  });
  cmd('VSGRADIENT', async (c) => {
    const list = await pickObjects(c);
    if (!list) return;
    const kind = key(await c.keyword(api.t('ask.gradient'), { options: [opt('L', 'opt.linear'), opt('R', 'opt.radial')], default: 'L' }));
    const c1 = await color(c, 'ask.color1', '#ffffff'), c2 = c1 && await color(c, 'ask.color2', '#000000');
    if (!c1 || !c2 || c1 === 'none' || c2 === 'none') return;
    const angle = kind === 'R' ? 0 : await number(c, 'ask.angle', 0, -360, 360) * Math.PI / 180;
    c.doc.change('VSGRADIENT', () => list.forEach((o) => rewrite(c.doc, o, { gradient: { type: kind === 'R' ? 'radial' : 'linear', c1, c2, angle }, fill: c1 })));
  });
  cmd('VSOPACITY', async (c) => {
    const list = await pickObjects(c);
    if (!list) return;
    const pct = await number(c, 'ask.opacity', 100, 10, 100);
    c.doc.change('VSOPACITY', () => list.forEach((o) => rewrite(c.doc, o, { tr: Math.round(100 - pct) })));
  });
  cmd('VSSWATCH', async (c) => {
    const v = await color(c, 'ask.swatch', style.fill === 'none' ? '#000000' : style.fill);
    if (!v || v === 'none') return;
    api.storage.set('swatches', [...new Set([...swatches(), v])].slice(-48));
    drawSwatches();
    c.print(api.t('msg.swatch', { color: v }));
  });

  // ---------------------------------------------------------------- combine paths
  async function combine(c, name, op) {
    const list = await pickObjects(c, 2);
    if (!list) return;
    const [bottom, top] = [list[0], list[list.length - 1]];
    const subs = list.slice(1).reduce((acc, o) => boolean(acc, o.subs, op), bottom.subs);
    if (!subs.length) return c.print(api.t('msg.empty'));
    const look = op === 'minus' ? bottom : top;
    const next = { subs, fill: look.fill, gradient: look.gradient, stroke: look.stroke, lw: look.lw, tr: look.tr };
    // checked before the other objects are removed
    if (!shows({ ...bottom, ...next })) return c.print(api.t('msg.invisible'));
    if (!fits({ ...bottom, ...next })) return;
    c.doc.change(name, () => {
      list.slice(1).forEach((o) => o.ids.forEach((id) => c.doc.remove(id)));
      rewrite(c.doc, bottom, next);
    });
  }
  cmd('VSUNITE', (c) => combine(c, 'VSUNITE', 'unite'));
  cmd('VSMINUSFRONT', (c) => combine(c, 'VSMINUSFRONT', 'minus'));
  cmd('VSINTERSECT', (c) => combine(c, 'VSINTERSECT', 'intersect'));
  cmd('VSEXCLUDE', (c) => combine(c, 'VSEXCLUDE', 'exclude'));

  // ---------------------------------------------------------------- arrange, align, group
  cmd('VSARRANGE', async (c) => {
    const list = await pickObjects(c);
    if (!list || !c.doc.reorder) return;
    const how = key(await c.keyword(api.t('ask.arrange'), { options: [opt('F', 'opt.front'), opt('B', 'opt.back'), opt('O', 'opt.forward'), opt('A', 'opt.backward')], default: 'F' }));
    const mine = new Set(list.flatMap((o) => o.ids));
    const layers = new Set([...mine].map((id) => c.doc.get(id)?.layer));
    // the draw order as whole objects
    const units = [], done = new Set();
    for (const [id, e] of space(c.doc)) {
      if (done.has(id)) continue;
      const o = readObject(api, c.doc, e), ids = o?.ids ?? [id];
      const unit = [...space(c.doc).keys()].filter((x) => ids.includes(x));
      unit.forEach((x) => done.add(x));
      // one step passes art, not the title block's lines: vector objects and whatever shares a layer with the picked ones
      units.push({ ids: unit, sel: unit.some((x) => mine.has(x)), counts: !!o || layers.has(e.layer) });
    }
    if (how === 'F') units.sort((a, b) => a.sel - b.sel);
    else if (how === 'B') units.sort((a, b) => b.sel - a.sel);
    else {
      const step = how === 'O' ? 1 : -1, picked = units.filter((u) => u.sel);
      for (const u of step > 0 ? picked.reverse() : picked) {
        const i = units.indexOf(u);
        let j = i + step;
        while (units[j] && !units[j].sel && !units[j].counts) j += step;
        if (units[j] && !units[j].sel) { units.splice(i, 1); units.splice(j, 0, u); }
      }
    }
    c.doc.change('VSARRANGE', () => c.doc.reorder(units.flatMap((u) => u.ids)));
  });

  /** Objects picked, gathered into units: members of one group align as one. */
  function unitsOf(list) {
    const units = new Map();
    for (const o of list) {
      const id = o.groups[0] ?? o.key;
      if (!units.has(id)) units.set(id, []);
      units.get(id).push(o);
    }
    return [...units.values()].map((objs) => ({ objs, box: bbox(objs.flatMap((o) => o.subs)) }));
  }
  const shift = (doc, unit, dx, dy) => {
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return;
    unit.objs.forEach((o) => rewrite(doc, o, { subs: o.subs.map((s) => move(s, dx, dy)), gradient: o.gradient }));
  };
  const artboard = (doc) => [...space(doc).values()].filter((e) => api.data.get(e)?.r === 'a').pop() ?? null;
  cmd('VSALIGN', async (c) => {
    const list = await pickObjects(c);
    if (!list) return;
    const how = key(await c.keyword(api.t('ask.align'), { options: [opt('L', 'opt.left'), opt('C', 'opt.center'), opt('R', 'opt.right'), opt('T', 'opt.top'), opt('M', 'opt.middle'), opt('B', 'opt.bottom')], default: 'L' }));
    const units = unitsOf(list), board = artboard(c.doc);
    let toBoard = units.length < 2;
    if (!toBoard && board) toBoard = key(await c.keyword(api.t('ask.alignTo'), { options: [opt('S', 'opt.selection'), opt('A', 'opt.artboard')], default: 'S' })) === 'A';
    if (toBoard && !board) return c.print(api.t('msg.noArtboard'));
    const ref = toBoard ? bbox(subsOfPlain(board)) : bbox(list.flatMap((o) => o.subs));
    c.doc.change('VSALIGN', () => units.forEach((u) => {
      const b = u.box;
      const dx = how === 'L' ? ref.x0 - b.x0 : how === 'C' ? ref.cx - b.cx : how === 'R' ? ref.x1 - b.x1 : 0;
      const dy = how === 'B' ? ref.y0 - b.y0 : how === 'M' ? ref.cy - b.cy : how === 'T' ? ref.y1 - b.y1 : 0;
      shift(c.doc, u, dx, dy);
    }));
  });
  cmd('VSDISTRIBUTE', async (c) => {
    const list = await pickObjects(c, 3);
    if (!list) return;
    const way = key(await c.keyword(api.t('ask.distribute'), { options: [opt('H', 'opt.horizontal'), opt('V', 'opt.vertical')], default: 'H' }));
    const at = way === 'V' ? 'cy' : 'cx';
    const units = unitsOf(list).sort((a, b) => a.box[at] - b.box[at]);
    if (units.length < 3) return c.print(api.t('msg.need', { n: 3 }));
    const first = units[0].box[at], step = (units[units.length - 1].box[at] - first) / (units.length - 1);
    c.doc.change('VSDISTRIBUTE', () => units.forEach((u, i) => { const d = first + i * step - u.box[at]; shift(c.doc, u, way === 'V' ? 0 : d, way === 'V' ? d : 0); }));
  });
  cmd('VSGROUP', async (c) => {
    const list = await pickObjects(c, 2);
    if (!list) return;
    const name = '*G' + newKey().toUpperCase();
    c.doc.change('VSGROUP', () => list.flatMap((o) => o.ids).forEach((id) => c.doc.update(id, withGroup(c.doc.get(id), name))));
    c.print(api.t('msg.grouped', { n: list.length }));
  });
  cmd('VSUNGROUP', async (c) => {
    const list = await pickObjects(c);
    if (!list) return;
    // only groups that hold more than one object: a copied object is itself held by a group, which must stay
    const names = new Set(list.flatMap((o) => o.groups).filter((name) => {
      const heads = [...space(c.doc).values()].filter((e) => groupNames(e).includes(name)).map((e) => api.data.get(e));
      return heads.filter((d) => d?.r === 'f').length > 1 || heads.filter((d) => d?.r === 's' && d.i === 0).length > 1;
    }));
    c.doc.change('VSUNGROUP', () => {
      for (const [id, e] of [...space(c.doc)]) {
        const next = [...names].reduce(withoutGroup, e);
        if ((e.xd?.CADCRAFT_GROUP?.length ?? 0) !== (next.xd?.CADCRAFT_GROUP?.length ?? 0)) c.doc.update(id, next);
      }
    });
  });

  // ---------------------------------------------------------------- artboard
  cmd('VSARTBOARD', async (c) => {
    const options = ARTBOARDS.map(([id], i) => opt(String(i + 1), 'board.' + id));
    const pick = Number(key(await c.keyword(api.t('ask.artboard'), { options: [...options, opt('C', 'opt.custom')], default: '2' })));
    let w, h;
    const mm = mmPerUnit(c.doc);
    if (ARTBOARDS[pick - 1]) [, w, h] = ARTBOARDS[pick - 1];
    else { w = await number(c, 'ask.width.mm', 200, 1, 1e6); h = await number(c, 'ask.height.mm', 200, 1, 1e6); }
    if (key(await c.keyword(api.t('ask.orient'), { options: [opt('P', 'opt.asListed'), opt('T', 'opt.turned')], default: 'P' })) === 'T') [w, h] = [h, w];
    const at = await c.point(api.t('ask.artboard.at'), { none: true }) || P(0, 0);
    const [x, y] = [w / mm, h / mm];
    const layer = api.t('layer.artboard');
    c.doc.change('VSARTBOARD', () => {
      if (c.doc.addLayer && !c.doc.layers.has(layer)) c.doc.addLayer({ name: layer, color: 8, plot: false });
      const e = { type: 'poly', closed: true, layer, pts: [[0, 0], [x, 0], [x, y], [0, y]].map(([u, v]) => ({ x: at.x + u, y: at.y + v, b: 0 })) };
      c.doc.add(api.data.set(e, { v: 1, r: 'a' }));
    });
  });

  // ---------------------------------------------------------------- toolbar and swatches
  const tool = (id, command, icon) => ({ id, label: api.t(`tool.${id}`), icon, title: api.t(`help.${command}`), command });
  api.toolbar.group({ id: 'vs-draw', label: api.t('group.draw'), tools: [
    tool('vs-select', 'VSSELECT', 'bi-cursor'), tool('vs-direct', 'VSDIRECT', 'bi-cursor-fill'), tool('vs-pen', 'VSPEN', 'bi-vector-pen'), tool('vs-text', 'VSTEXT', 'bi-type'), tool('vs-rect', 'VSRECT', 'bi-square'),
    tool('vs-ellipse', 'VSELLIPSE', 'bi-circle'), tool('vs-polygon', 'VSPOLYGON', 'bi-hexagon'), tool('vs-star', 'VSSTAR', 'bi-star'),
    tool('vs-artboard', 'VSARTBOARD', 'bi-file-earmark')] });
  api.toolbar.group({ id: 'vs-edit', label: api.t('group.edit'), tools: [
    tool('vs-fill', 'VSFILL', 'bi-paint-bucket'), tool('vs-stroke', 'VSSTROKE', 'bi-border-width'), tool('vs-gradient', 'VSGRADIENT', 'bi-circle-half'),
    tool('vs-unite', 'VSUNITE', 'bi-union'), tool('vs-minus', 'VSMINUSFRONT', 'bi-subtract'), tool('vs-intersect', 'VSINTERSECT', 'bi-intersect'),
    tool('vs-exclude', 'VSEXCLUDE', 'bi-exclude'), tool('vs-align', 'VSALIGN', 'bi-align-start'), tool('vs-arrange', 'VSARRANGE', 'bi-layers')] });
  for (const name of ['VSCONVERT', 'VSADDANCHOR', 'VSDELANCHOR', 'VSCONVERTANCHOR', 'VSOPACITY', 'VSSWATCH', 'VSDISTRIBUTE', 'VSGROUP', 'VSUNGROUP']) {
    api.toolbar.menuItem({ group: 'vs-edit', command: name, label: api.t(`menu.${name}`) });
  }

  let swatchBox = null;
  const panelNodes = [];   // what was put into the panel, with its listeners
  function drawSwatches() {
    if (!swatchBox) return;
    const d = swatchBox.ownerDocument;
    swatchBox.textContent = '';
    for (const [which, label] of [['fill', 'panel.fill'], ['stroke', 'panel.stroke']]) {
      const h = d.createElement('div');
      h.textContent = api.t(label) + ': ' + (style[which] === 'none' ? api.t('panel.none') : style[which]);
      const row = d.createElement('div');
      row.style.cssText = 'display:flex;flex-wrap:wrap;gap:3px;margin:3px 0 8px';
      for (const v of ['none', ...swatches()]) {
        const b = d.createElement('button');
        b.type = 'button';
        b.title = v === 'none' ? api.t('panel.none') : v;
        b.setAttribute('aria-label', api.t(label) + ' ' + b.title);
        b.style.cssText = 'width:20px;height:20px;padding:0;border:1px solid currentColor;background:' + (v === 'none' ? 'transparent' : v);
        if (v === 'none') b.textContent = '/';
        b.addEventListener('click', () => { setPaint(which, v, api.selection()); drawSwatches(); });
        row.append(b);
      }
      swatchBox.append(h, row);
    }
  }
  // the ribbon layout does not show add-on toolbar groups: the panel carries every tool as an icon, in the order of work
  const GRID = [
    ['draw', 'VSSELECT:cursor VSDIRECT:cursor-fill VSPEN:vector-pen VSADDANCHOR:node-plus VSDELANCHOR:node-minus VSCONVERTANCHOR:bezier2'],
    ['shapes', 'VSTEXT:type VSRECT:square VSELLIPSE:circle VSPOLYGON:hexagon VSSTAR:star VSARTBOARD:file-earmark VSCONVERT:bezier'],
    ['colour', 'VSFILL:paint-bucket VSSTROKE:border-width VSGRADIENT:circle-half VSOPACITY:transparency VSSWATCH:bookmark-plus'],
    ['path', 'VSUNITE:union VSMINUSFRONT:subtract VSINTERSECT:intersect VSEXCLUDE:exclude'],
    ['arrange', 'VSALIGN:align-start VSDISTRIBUTE:distribute-horizontal VSARRANGE:layers VSGROUP:collection VSUNGROUP:grid-3x3-gap'],
  ];
  const MENU = ['VSCONVERT', 'VSADDANCHOR', 'VSDELANCHOR', 'VSCONVERTANCHOR', 'VSOPACITY', 'VSSWATCH', 'VSDISTRIBUTE', 'VSGROUP', 'VSUNGROUP'];
  const labelOf = (name) => api.t(MENU.includes(name) ? `menu.${name}` : name === 'VSMINUSFRONT' ? 'tool.vs-minus' : `tool.vs-${name.slice(2).toLowerCase()}`);
  const groups = () => GRID.map(([caption, list]) => [api.t(`grid.${caption}`), list.split(' ').map((x) => {
    const [name, icon] = x.split(':');
    return [name, 'bi-' + icon, labelOf(name), api.t(`help.${name}`)];
  })]);

  api.ui.panelSection({ id: 'vs-swatches', title: api.t('panel.title'), render: (el) => {
    panelNodes.push(iconGrid(api, el, groups()));
    swatchBox = el.ownerDocument.createElement('div');
    el.append(swatchBox);
    panelNodes.push(swatchBox);
    drawSwatches();
  } });
  api.onDeactivate(() => { for (const node of panelNodes.splice(0)) node.remove(); swatchBox = null; });

  // ---------------------------------------------------------------- SVG
  api.files.importer({
    id: 'vs-svg-in', label: api.t('svg.label'), extensions: ['.svg'],
    async read(file) {
      const got = readSvg(await file.text());
      const k = 1 / mmPerUnit(api.doc), entities = [];
      let big = 0;
      const collect = { add: (e) => { const x = { ...e, id: -entities.length - 1 }; entities.push(x); return x; } };
      for (const s of got.shapes) {
        const tr = Math.min(90, Math.round((1 - s.opacity) * 100));
        const lw = Math.max(0, Math.min(211, Math.round(s.width * 100)));
        const o = { subs: s.subs.map((x) => ({ ...x, pts: x.pts.map((p) => mul(p, k)) })), fill: s.fill, gradient: s.gradient, stroke: s.stroke, lw, tr };
        if (tooBig(o)) { big++; continue; }
        addObject(api, collect, o);
      }
      const skipped = Object.entries(got.skipped).map(([tag, n]) => tag + ' ' + n).join(', ');
      if (skipped) api.print(api.t('msg.skipped', { list: skipped }));
      if (big) api.print(api.t('msg.tooBigSome', { n: big }));
      return { entities: entities.map(({ id, ...e }) => e) };
    },
  });
  api.files.exporter({
    id: 'vs-svg-out', label: api.t('svg.label'), extension: '.svg', mime: 'image/svg+xml',
    write(doc) {
      const shapes = [], seen = new Set(), mm = mmPerUnit(doc);
      // with art on the sheet, only the art is written (not the title block and other drafting lines)
      const artOnly = [...space(doc).values()].some((e) => api.data.get(e)?.r !== 'a' && readObject(api, doc, e));
      for (const [id, e] of space(doc)) {
        if (seen.has(id) || api.data.get(e)?.r === 'a') continue;
        const o = readObject(api, doc, e);
        if (o) {
          o.ids.forEach((i) => seen.add(i));
          shapes.push({ subs: o.subs, fill: o.fill, gradient: o.gradient, stroke: o.stroke, width: o.lw > 0 ? o.lw / 100 : 0.25, opacity: 1 - (Number(o.tr) || 0) / 100 });
          continue;
        }
        const subs = !artOnly && subsOfPlain(e);
        if (!subs) continue;
        const own = typeof e.color === 'string' ? e.color : '#000000', filled = e.type === 'hatch';
        shapes.push({ subs, fill: filled ? own : 'none', stroke: filled ? 'none' : own, width: 0.25, opacity: 1 });
      }
      if (!shapes.length) { api.print(api.t('msg.nothing')); return null; }
      return writeSvg(shapes, mm);
    },
  });
}
