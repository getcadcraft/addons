/* SPDX-License-Identifier: Apache-2.0 */
// Commands that make shapes: rectangle, ellipse, polygon, star, page frame, Bezier, freehand.
import { readColor } from './edit-commands.js';
import { pack, node, rect, ellipse, polygon, star, freehand, flatten } from './curve.js';

export function drawCommands(core, add) {
  const { api } = core;
  const ghost = (paths) => paths.map((p) => ({ type: 'poly', closed: p.closed, pts: flatten(p).map(([x, y]) => ({ x, y, b: 0 })) }));

  /** One new shape in the current style, as one undo step. */
  function place(c, label, paths, extra = {}) {
    const st = core.style();
    let made = null;
    core.edit(c, label, () => { made = c.doc.add(core.make({ p: pack(paths), f: paths.some((p) => p.closed) ? st.f : null, s: st.s, t: st.t, ...extra })); });
    return made;
  }

  add('DSRECT', ['DSR'], async (c) => {
    let r = api.storage.get('radius') || 0;
    let a;
    for (;;) {
      a = await c.point(api.t('rect.first', { r }), { options: [api.commands.option('R', api.t('opt.radius'))] });
      if (a?.option !== 'R') break;
      r = Math.max(0, Number(await c.number(api.t('rect.radius'), { default: r })) || 0);
      api.storage.set('radius', r);
    }
    if (!a) return;
    c.preview((cur) => ghost([rect(a, cur, r)]));
    const b = await c.point(api.t('rect.second'), { base: a });
    c.preview(null);
    if (b && a.x !== b.x && a.y !== b.y) place(c, 'DSRECT', [rect(a, b, r)]);
  }, api.t('rect.help'));

  const oval = (a, b) => ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2);
  add('DSELLIPSE', ['DSE'], async (c) => {
    const a = await c.point(api.t('rect.first_plain'));
    if (!a) return;
    c.preview((cur) => ghost([oval(a, cur)]));
    const b = await c.point(api.t('rect.second'), { base: a });
    c.preview(null);
    if (b && a.x !== b.x && a.y !== b.y) place(c, 'DSELLIPSE', [oval(a, b)]);
  }, api.t('ellipse.help'));

  const radial = (name, key, build, prompt, min) => async (c) => {
    const n = Math.max(min, Math.min(100, Math.round(Number(await c.number(prompt, { default: api.storage.get(key) || 5 })) || 5)));
    api.storage.set(key, n);
    const o = await c.point(api.t('ask.center'));
    if (!o) return;
    const shape = (q) => build(o.x, o.y, Math.hypot(q.x - o.x, q.y - o.y), n, Math.atan2(q.y - o.y, q.x - o.x));
    c.preview((cur) => ghost([shape(cur)]));
    const p = await c.point(api.t('ask.vertex'), { base: o });
    c.preview(null);
    if (p && (p.x !== o.x || p.y !== o.y)) place(c, name, [shape(p)]);
  };
  add('DSPOLY', [], radial('DSPOLY', 'sides', (x, y, r, n, a) => polygon(x, y, r, n, a), api.t('poly.sides'), 3), api.t('poly.help'));
  add('DSSTAR', [], radial('DSSTAR', 'points', (x, y, r, n, a) => star(x, y, r, n, 0.45, a), api.t('star.points'), 3), api.t('star.help'));

  add('DSTEXT', [], async (c) => {
    let h = api.storage.get('textHeight') || (c.doc.layout?.paper?.unit === 'in' ? 0.2 : 5);
    let ink = api.storage.get('textColor') || '#000000';
    const sample = (cur) => [{ type: 'text', x: cur.x, y: cur.y, h, rot: 0, s: api.t('text.sample'), ha: 'left', va: 'baseline', wf: 1 }];
    let at;
    for (;;) {
      c.preview(sample);
      at = await c.point(api.t('text.at', { h, color: ink }), { options: [api.commands.option('H', api.t('opt.height')), api.commands.option('C', api.t('opt.colour'))] });
      c.preview(null);
      if (!at?.option) break;
      if (at.option === 'H') h = Math.max(0.001, Number(await c.number(api.t('text.height'), { default: h })) || h);
      else { const got = readColor(await c.string(api.t('text.colour'), { default: ink })); if (got) ink = got; else c.print(api.t('err.color')); }
    }
    if (!at) return;
    api.storage.set('textHeight', h);
    api.storage.set('textColor', ink);
    const s = String(await c.string(api.t('text.ask')) ?? '').trim();
    if (s) core.edit(c, 'DSTEXT', () => c.doc.add({ type: 'text', x: at.x, y: at.y, h, rot: 0, s, ha: 'left', va: 'baseline', wf: 1, color: ink }));
  }, api.t('text.help'));


  add('DSPAGEFRAME', [], async (c) => {
    const paper = c.doc.layout?.paper;
    if (!paper) { c.print(api.t('err.need_layout')); return; }
    const x = paper.x0 || 0, y = paper.y0 || 0;
    core.edit(c, 'DSPAGEFRAME', () => {
      const st = core.style();
      const e = c.doc.add(core.make({ p: pack([rect({ x, y }, { x: x + paper.w, y: y + paper.h })]), f: st.f, s: st.s, t: st.t }));
      // the frame goes behind everything already on the sheet
      c.doc.reorder?.([e.id]);
    });
  }, api.t('frame.help'));

  // Bezier: click a node, then click where its outgoing handle ends (Enter = a corner), the stand-in for press and drag
  add('DSBEZIER', ['DSB'], async (c) => {
    const path = { closed: false, nodes: [] };
    for (;;) {
      const n = path.nodes.length;
      c.preview(n ? (cur) => ghost([{ closed: false, nodes: [...path.nodes, node(cur.x, cur.y)] }]) : null);
      const last = path.nodes.at(-1);
      const p = await c.point(api.t(n ? 'bezier.next' : 'bezier.first'), { base: last, none: n >= 2, options: n >= 2 ? [api.commands.option('C', api.t('opt.close'))] : [] });
      if (!p) break;
      if (p.option) { path.closed = true; break; }
      const q = node(p.x, p.y);
      c.preview((cur) => ghost([{ closed: false, nodes: [...path.nodes, node(p.x, p.y, [p.x - cur.x, p.y - cur.y], [cur.x - p.x, cur.y - p.y])] }]));
      const h = await c.point(api.t('bezier.handle'), { base: p, none: true });
      if (h && (h.x !== p.x || h.y !== p.y)) { q.o = [h.x - p.x, h.y - p.y]; q.i = [p.x - h.x, p.y - h.y]; q.k = 'y'; }
      path.nodes.push(q);
    }
    c.preview(null);
    if (path.nodes.length >= 2) place(c, 'DSBEZIER', [path]);
  }, api.t('bezier.help'));

  add('DSFREEHAND', ['DSF'], async (c) => {
    const start = await c.point(api.t('freehand.start'));
    if (!start) return;
    const pts = [[start.x, start.y]];
    const show = () => c.preview(() => [{ type: 'poly', closed: false, pts: pts.map(([x, y]) => ({ x, y, b: 0 })) }]);
    if (typeof c.raw === 'function') {
      // the pointer's way is followed until the next click
      api.print(api.t('freehand.stroke'));
      for (;;) {
        show();
        const ev = await c.raw({ track: true });
        if (ev?.point) pts.push([ev.point.x, ev.point.y]);
        if (ev?.type !== 'move') break;
      }
    } else {
      for (;;) {
        show();
        const p = await c.point(api.t('freehand.next'), { none: true, base: { x: pts.at(-1)[0], y: pts.at(-1)[1] } });
        if (!p) break;
        pts.push([p.x, p.y]);
      }
    }
    c.preview(null);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const size = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const path = freehand(pts, size / 200 || 0.1);
    if (path.nodes.length >= 2) place(c, 'DSFREEHAND', [path]);
  }, api.t('freehand.help'));
}
