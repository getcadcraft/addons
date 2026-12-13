/* SPDX-License-Identifier: Apache-2.0 */
// The colour palette, the property bar and the object manager, as sections of the side panels.
import { unpack, bounds } from './curve.js';
import { moved, mapped } from './shape.js';
import { iconGrid } from './grid.js';

export const PALETTE = ['#000000', '#404040', '#808080', '#bfbfbf', '#ffffff', '#e6194b', '#f58231', '#ffe119', '#bfef45', '#3cb44b', '#42d4f4',
  '#4363d8', '#000075', '#911eb4', '#f032e6', '#9a6324', '#ffd8b1', '#800000', '#469990', '#dcbeff'];

export function panels(core) {
  const { api } = core;
  const refreshers = [];
  const made = [];   // what was put into the panels, with its listeners
  let queued = false, off = false, timer = null;
  const refresh = () => {
    if (queued || off || !refreshers.length) return;
    queued = true;
    timer = setTimeout(() => { queued = false; if (!off) for (const f of refreshers) { try { f(); } catch (err) { console.warn(err); } } }, 30);
  };
  api.drawing.afterChange(refresh);
  if (typeof api.onSelection === 'function') api.onSelection(refresh);
  const unlisten = api.doc?.on?.(refresh);
  api.onDeactivate(() => {
    off = true;
    clearTimeout(timer);
    refreshers.length = 0;
    for (const node of made.splice(0)) node.remove();
    if (typeof unlisten === 'function') unlisten();
  });

  const selected = () => api.selection().map((id) => core.read(api.doc.get(id))).filter(Boolean);
  const h = (el, tag, props = {}, ...kids) => {
    const n = el.ownerDocument.createElement(tag);
    Object.assign(n, props);
    n.append(...kids);
    return n;
  };
  const apply = (items, fn) => core.edit(null, 'DSSTYLE', () => { for (const it of items) api.doc.update(it.e.id, core.changed(it, fn(it.d))); });

  /** Left click = fill, right click = outline; with nothing selected it sets what new shapes get. */
  function paint(part, color) {
    const items = selected();
    // text has no outline to fill: a swatch gives its letters that colour
    const texts = color ? api.selection().map((id) => api.doc.get(id)).filter((e) => e && (e.type === 'text' || e.type === 'mtext')) : [];
    if (texts.length) { core.edit(null, 'DSSTYLE', () => { for (const e of texts) api.doc.update(e.id, { ...e, color }); }); api.redraw(); if (!items.length) return; }
    const value = (d) => {
      if (part === 'f') return { ...d, f: color ? { c: color } : null };
      return { ...d, s: color ? { c: color, w: d.s?.w || 0 } : null };
    };
    if (!items.length) { const st = core.style(), d = value(st); core.setStyle({ f: d.f, s: d.s }); api.print(api.t('style.default')); return; }
    apply(items, value);
    api.redraw();
  }

  // the ribbon layout does not show add-on toolbar groups: the panel carries every tool as an icon, in the order of a toolbox
  const GRID = [
    ['draw', 'pick:DSPICK:cursor shape:DSSHAPE:bezier2 freehand:DSFREEHAND:pencil bezier:DSBEZIER:vector-pen rect:DSRECT:square ellipse:DSELLIPSE:circle poly:DSPOLY:pentagon star:DSSTAR:star text:DSTEXT:type'],
    ['paint', 'fill:DSFILL:paint-bucket outline:DSOUTLINE:border-width gradient:DSGRADIENT:circle-half transparency:DSTRANSPARENCY:transparency'],
    ['shaping', 'weld:DSWELD:union trim:DSTRIM:scissors intersect:DSINTERSECT:intersect minus:DSMINUS:subtract combine:DSCOMBINE:exclude breakapart:DSBREAKAPART:columns-gap'],
    ['effects', 'contour:DSCONTOUR:record-circle blend:DSBLEND:layers clip:DSCLIP:bounding-box extract:DSEXTRACT:box-arrow-up curves:DSCURVES:bezier repeat:DSREPEAT:files'],
    ['page', 'page:DSPAGE:aspect-ratio frame:DSPAGEFRAME:border-outer'],
  ];
  api.ui.panelSection({ id: 'ds-tools', title: api.t('panel.tools'), side: 'right', render(el) {
    made.push(iconGrid(api, el, GRID.map(([caption, list]) => [api.t(`grid.${caption}`), list.split(' ').map((x) => {
      const [label, command, icon] = x.split(':');
      return [command, 'bi-' + icon, api.t(`tool.${label}`)];
    })])));
  } });

  api.ui.panelSection({ id: 'ds-palette', title: api.t('panel.palette'), side: 'right', render(el) {
    const row = h(el, 'div');
    row.style.cssText = 'display:flex;flex-wrap:wrap;gap:2px';
    for (const color of [null, ...PALETTE]) {
      const b = h(el, 'button', { type: 'button', title: api.t('panel.swatch', { color: color || api.t('panel.none') }), textContent: color ? '' : '✕' });
      b.setAttribute('aria-label', color || api.t('panel.none'));
      b.style.cssText = 'width:18px;height:18px;padding:0;border:1px solid #888;line-height:1;background:' + (color || 'transparent');
      b.addEventListener('click', () => paint('f', color));
      b.addEventListener('contextmenu', (ev) => { ev.preventDefault(); paint('s', color); });
      row.append(b);
    }
    const hint = h(el, 'small', { textContent: api.t('panel.palette_hint') });
    el.append(row, hint);
    made.push(row, hint);
  } });

  api.ui.panelSection({ id: 'ds-bar', title: api.t('panel.bar'), side: 'right', render(el) {
    const inputs = {};
    const grid = h(el, 'div');
    grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:4px';
    for (const [key, label] of [['x', api.t('bar.x')], ['y', api.t('bar.y')], ['w', api.t('bar.w')], ['h', api.t('bar.h')], ['a', api.t('bar.rotate')], ['o', api.t('bar.outline')]]) {
      const input = h(el, 'input', { type: 'number', step: 'any', className: 'form-control form-control-sm' });
      inputs[key] = input;
      input.addEventListener('change', () => change(key, Number(input.value)));
      grid.append(h(el, 'label', {}, label, input));
    }
    const box = () => { const items = selected(); return items.length ? { items, b: bounds(items.flatMap((it) => unpack(it.d.p))) } : null; };
    function change(key, v) {
      const cur = box();
      if (!cur || !Number.isFinite(v)) return;
      const { items, b } = cur, w = b.x1 - b.x0, ht = b.y1 - b.y0;
      if (key === 'x') apply(items, (d) => moved(d, v - b.x0, 0));
      else if (key === 'y') apply(items, (d) => moved(d, 0, v - b.y0));
      else if ((key === 'w' && v > 0 && w > 0) || (key === 'h' && v > 0 && ht > 0)) {
        const sx = key === 'w' ? v / w : 1, sy = key === 'h' ? v / ht : 1;
        apply(items, (d) => mapped(d, [sx, 0, 0, sy, b.x0 * (1 - sx), b.y0 * (1 - sy)]));
      } else if (key === 'a' && v) {
        const c = Math.cos(v * Math.PI / 180), s = Math.sin(v * Math.PI / 180), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
        apply(items, (d) => mapped(d, [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy]));
      } else if (key === 'o' && v >= 0) apply(items, (d) => ({ ...d, s: { c: d.s?.c || '#000000', w: v } }));
      api.redraw();
    }
    const show = () => {
      const cur = box(), num = (v) => String(Math.round(v * 1000) / 1000);
      for (const i of Object.values(inputs)) i.disabled = !cur;
      const b = cur?.b;
      inputs.x.value = b ? num(b.x0) : ''; inputs.y.value = b ? num(b.y0) : '';
      inputs.w.value = b ? num(b.x1 - b.x0) : ''; inputs.h.value = b ? num(b.y1 - b.y0) : '';
      inputs.a.value = b ? '0' : ''; inputs.o.value = cur ? num(cur.items[0].d.s?.w || 0) : '';
    };
    el.append(grid);
    made.push(grid);
    refreshers.push(show);
    show();
  } });

  api.ui.panelSection({ id: 'ds-objects', title: api.t('panel.objects'), side: 'right', render(el) {
    const list = h(el, 'div');
    list.style.cssText = 'max-height:220px;overflow:auto';
    // the sheet's own frame, title block and viewports are not art: they are neither listed nor stepped past
    const art = (e) => e.type !== 'viewport' && e.layer !== 'Title block' && e.layer !== 'Viewports';
    const move = (id, step) => {
      const shown = api.doc.all().filter(art).map((e) => e.id), other = shown[shown.indexOf(id) + step];
      if (other === undefined) return;
      const ids = api.doc.all().map((e) => e.id), i = ids.indexOf(id), j = ids.indexOf(other);
      [ids[i], ids[j]] = [ids[j], ids[i]];
      api.doc.change('DSORDER', () => api.doc.reorder(ids));
      api.redraw();
      refresh();
    };
    const names = {
      line: api.t('type.line'), poly: api.t('type.poly'), circle: api.t('type.circle'), arc: api.t('type.arc'), ellipse: api.t('type.ellipse'), spline: api.t('type.spline'),
      hatch: api.t('type.hatch'), text: api.t('type.text'), mtext: api.t('type.mtext'), insert: api.t('type.insert'), point: api.t('type.point'),
    };
    const describe = (e) => {
      if (e.type === 'text') return names.text + ': ' + String(e.s).slice(0, 24);
      if (!core.isShape(e)) return names[e.type] || api.t('objects.other');
      const d = api.objects.dataOf(e);
      if (!d) return api.t('shape.name');
      if (d.clip) return api.t('objects.clip', { n: d.clip.length });
      return api.t('objects.curve', { n: d.p.reduce((s, p) => s + p.n.length, 0) });
    };
    const show = () => {
      const sel = new Set(api.selection());
      const rows = api.doc.all().filter(art).slice(-300).reverse().map((e) => {
        const name = h(el, 'button', { type: 'button', textContent: describe(e), className: 'btn btn-sm text-start flex-grow-1' + (sel.has(e.id) ? ' btn-primary' : '') });
        name.addEventListener('click', (ev) => { api.select(ev.ctrlKey || ev.shiftKey ? [...new Set([...api.selection(), e.id])] : [e.id]); refresh(); });
        const up = h(el, 'button', { type: 'button', textContent: '▲', title: api.t('objects.up'), className: 'btn btn-sm' });
        const down = h(el, 'button', { type: 'button', textContent: '▼', title: api.t('objects.down'), className: 'btn btn-sm' });
        up.addEventListener('click', () => move(e.id, 1));
        down.addEventListener('click', () => move(e.id, -1));
        for (const b of [name, up, down]) if (!b.classList.contains('btn-primary')) b.style.color = 'inherit';
        const row = h(el, 'div', {}, name, up, down);
        row.style.display = 'flex';
        return row;
      });
      list.replaceChildren(...rows);
    };
    el.append(list);
    made.push(list);
    refreshers.push(show);
    show();
  } });
}
