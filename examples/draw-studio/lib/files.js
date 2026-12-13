/* SPDX-License-Identifier: Apache-2.0 */
// SVG import and export.
import { pack, unpack, bounds, node } from './curve.js';
import { readSvg, writeSvg } from './svg.js';

export function files(core) {
  const { api } = core;

  api.files.importer({
    id: 'ds-svg-in',
    label: api.t('svg.import'),
    extensions: ['svg'],
    async read(file) {
      const paper = api.doc.layout?.paper;
      const { shapes, skipped } = readSvg(await file.text(), paper?.unit === 'in' ? 'in' : 'mm');
      const entities = [];
      let big = 0;
      for (const s of shapes) {
        const d = { p: pack(s.p), f: s.f, s: s.s, t: s.t };
        // the page's lower-left corner lands on the sheet's
        if (paper) d.p = d.p.map((p) => ({ ...p, n: p.n.map((v) => v.map((x, i) => (i === 0 ? x + (paper.x0 || 0) : i === 1 ? x + (paper.y0 || 0) : x))) }));
        try { entities.push(core.make(d)); } catch (err) { if (!/limit is/.test(String(err?.message))) throw err; big++; }
      }
      const left = Object.entries(skipped).map(([tag, n]) => tag + ' × ' + n).join(', ');
      if (left) api.print(api.t('svg.skipped', { list: left }));
      if (big) api.print(api.t('svg.too_big', { n: big }));
      return { entities };
    },
  });

  api.files.exporter({
    id: 'ds-svg-out',
    label: api.t('svg.export'),
    extension: 'svg',
    mime: 'image/svg+xml',
    write(doc) {
      const items = [];
      // with art on the sheet, only the art is written (not the title block and other drafting lines)
      const artOnly = doc.all().some((e) => core.isShape(e));
      for (const e of doc.all()) {
        if (artOnly && !core.isShape(e)) continue;
        const color = typeof e.color === 'string' ? e.color : '#000000';
        if (e.type === 'text') { items.push({ text: e.s, x: e.x, y: e.y, h: e.h, rot: e.rot || 0, color }); continue; }
        if (e.type === 'hatch') {
          const p = e.loops.map((l) => ({ closed: true, nodes: Array.from({ length: l.length / 2 }, (_, i) => node(l[2 * i], l[2 * i + 1])) }));
          items.push({ p, f: { c: color }, s: null, t: e.tr || 0 });
          continue;
        }
        const it = core.read(e);
        if (it) items.push({ p: unpack(it.d.p), f: it.d.f, s: it.d.s, t: it.d.t, ...(it.d.clip ? { clip: it.d.clip.map((c) => ({ p: unpack(c.p), f: c.f, s: c.s, t: c.t })) } : {}) });
      }
      const paper = doc.layout?.paper;
      const box = paper ? { x0: paper.x0 || 0, y0: paper.y0 || 0, x1: (paper.x0 || 0) + paper.w, y1: (paper.y0 || 0) + paper.h }
        : bounds(items.flatMap((i) => i.p || [{ closed: false, nodes: [node(i.x, i.y), node(i.x + i.h, i.y + i.h)] }]));
      return writeSvg(items, box, paper?.unit === 'in' ? 'in' : 'mm');
    },
  });
}
