/* SPDX-License-Identifier: Apache-2.0 */
// The stand-in keeps no add-on data and has no draw order or grips; give it those parts for these tests.
import { follow } from '../lib/model.js';

export default async function (t) {
  const APP = 'CC_TEST';
  t.api.data = {
    get: (e) => (e.xd?.[APP] ? JSON.parse(e.xd[APP][0][1]) : null),
    set: (e, v) => ({ ...e, xd: { ...(e.xd || {}), [APP]: [[1000, JSON.stringify(v)]] } }),
  };
  const doc = t.doc;
  doc.reorder = function (ids) { const all = new Map(this.map); this.map.clear(); for (const id of ids) if (all.has(id)) this.map.set(id, all.get(id)); for (const [id, e] of all) this.map.set(id, e); };
  const run = async (name, inputs) => { await t.command(name, inputs); };
  const all = () => [...doc.map.values()];
  const clear = () => doc.map.clear();
  const ids = () => new Set(doc.map.keys());
  const of = (type) => all().filter((e) => e.type === type);
  const P = (x, y) => ({ x, y });

  t.ok(t.registered.commands.length === 27 && t.registered.commands.every((n) => n.startsWith('VS')), '27 commands, all VS');
  await run('VSTEXT', [P(1, 1), 'two words']);
  t.ok(of('text').length === 1 && of('text')[0].s === 'two words' && of('text')[0].h === 5, 'text is a CadCraft text entity');
  await run('VSFILL', [ids(), 'red']);
  t.ok(of('text')[0].color === '#ff0000', 'fill colours the letters');
  clear();
  await run('VSRECT', [P(0, 0), P(10, 10)]);
  t.ok(of('hatch').length === 1 && of('spline').length === 1, 'a rectangle is a fill and a spline');
  const s = of('spline')[0];
  t.ok(s.ctrl.length === 13 && s.knots.length === s.ctrl.length + 4, 'the spline is a valid cubic');
  await run('VSELLIPSE', [P(10, 10), P(15, 15)]);
  await run('VSUNITE', [ids()]);
  t.ok(of('hatch').length === 1 && of('spline').length === 1, 'unite leaves one object');
  await run('VSFILL', [ids(), 'red']);
  t.ok(of('hatch')[0].color === '#ff0000', 'fill colour');
  await run('VSSTROKE', [ids(), 'none']);
  t.ok(of('spline').length === 0 && of('hatch').length === 1, 'no stroke keeps the fill');
  await run('VSSTROKE', [ids(), '#0000ff', 0.5]);
  t.ok(of('spline')[0].color === '#0000ff' && of('spline')[0].lw === 50, 'the stroke comes back from the stored path');
  await run('VSGRADIENT', [ids(), { option: 'L' }, 'white', 'black', 90]);
  t.ok(of('hatch')[0].xd.CADCRAFT_GRAD[0][1].includes('LINEAR'), 'gradient data on the hatch');
  await run('VSOPACITY', [ids(), 40]);
  t.ok(all().every((e) => e.tr === 60), 'opacity is transparency');

  const hatchBefore = of('hatch')[0].loops[0].slice();
  const spline = of('spline')[0];
  doc.change('grip', () => { const ctrl = spline.ctrl.map((p, i) => (i === 3 ? { x: p.x + 4, y: p.y - 4 } : p)); doc.update(spline.id, { ...spline, ctrl }); follow(t.api, doc, doc.pending.ops); });
  t.ok(JSON.stringify(of('hatch')[0].loops[0]) !== JSON.stringify(hatchBefore), 'the fill follows a dragged anchor');

  const file = await t.exporter('vs-svg-out').write(doc);
  t.ok(file.includes('<path') && file.includes('linearGradient'), 'SVG export');
  const got = await t.importer('vs-svg-in').read({ name: 'a.svg', text: async () => file });
  t.ok(got.entities.length === 2 && got.entities.some((e) => e.type === 'spline') && got.entities.every((e) => e.id === undefined), 'SVG import');

  clear();
  await run('VSRECT', [P(0, 0), P(4, 4)]);
  await run('VSRECT', [P(10, 1), P(12, 3)]);
  await run('VSRECT', [P(30, 8), P(34, 12)]);
  const left = () => of('spline').map((e) => Math.min(...e.ctrl.map((p) => p.x))).sort((a, b) => a - b);
  await run('VSDISTRIBUTE', [ids(), { option: 'H' }]);
  t.ok(Math.abs(left()[1] - 16) < 1e-6, 'distribute spaces the centres');
  await run('VSALIGN', [ids(), { option: 'L' }]);
  t.ok(left().every((x) => Math.abs(x) < 1e-6), 'align left');
  const first = of('hatch')[0].id;
  await run('VSARRANGE', [new Set([first]), { option: 'F' }]);
  t.ok([...doc.map.values()].slice(-2).some((e) => e.id === first), 'bring to front moves the whole object');
  await run('VSGROUP', [ids()]);
  t.ok(all().every((e) => e.xd.CADCRAFT_GROUP.filter((r) => r[1] === 1).length === 2), 'group adds a second group');
  await run('VSUNGROUP', [ids()]);
  t.ok(all().every((e) => e.xd.CADCRAFT_GROUP.filter((r) => r[1] === 1).length === 1), 'ungroup keeps each object whole');

  clear();
  await run('VSPEN', [P(0, 0), P(10, 0), { option: 'H' }, P(14, 4), P(10, 10), { option: 'C' }]);
  t.ok(of('spline').length === 1 && of('spline')[0].ctrl.length === 10 && of('hatch').length === 1, 'pen: a closed path with a handle');
  const pick = () => ({ id: of('spline')[0].id, point: P(0, 0) });
  await run('VSADDANCHOR', [{ id: of('spline')[0].id, point: P(5, 0) }]);
  t.ok(of('spline')[0].ctrl.length === 13, 'add anchor');
  await run('VSDELANCHOR', [pick()]);
  t.ok(of('spline')[0].ctrl.length === 10, 'delete anchor');
  await run('VSCONVERTANCHOR', [pick()]);
  t.ok(of('spline').length === 1, 'convert anchor');

  clear();
  await run('VSRECT', [P(0, 0), P(4, 4)]);
  await run('VSSTROKE', [ids(), 'none']);
  await run('VSFILL', [ids(), 'none']);
  await run('VSSTROKE', [new Set(), '#000000', 0.25]);
  await run('VSFILL', [new Set(), '#d9d9d9']);
  t.ok(of('hatch').length === 1, 'an edit never makes an object vanish');
  clear();
  await run('VSPEN', [P(0, 0), P(10, 0), null]);
  t.ok(of('spline').length === 1 && of('hatch').length === 0, 'an open path has no fill');
  clear();
  await run('VSPOLYGON', [6, P(0, 0), P(5, 0)]);
  await run('VSSTAR', [5, 0.5, P(0, 0), P(3, 0)]);
  await run('VSMINUSFRONT', [ids()]);
  t.ok(of('spline').length === 2 && of('hatch')[0].loops.length === 2, 'minus front makes a hole');
  clear();
  doc.change('x', () => doc.add({ type: 'poly', closed: true, pts: [{ x: 0, y: 0, b: 1 }, { x: 10, y: 0, b: 1 }] }));
  await run('VSCONVERT', [ids()]);
  t.ok(of('poly').length === 0 && of('spline').length === 1 && Math.abs(Math.max(...of('spline')[0].ctrl.map((p) => p.y)) - 5) < 1e-6, 'convert a polyline with arcs');
  clear();
  await run('VSARTBOARD', [{ option: '2' }, { option: 'P' }, null]);
  t.ok(of('poly')[0].pts[2].x === 210 && of('poly')[0].pts[2].y === 297, 'an A4 artboard');
  t.ok(t.exporter('vs-svg-out').write(doc) === null, 'the artboard frame is not exported');

  // more data than CadCraft keeps on one entity: refused with a message, nothing lost
  const said = [], print = t.api.print;
  t.api.print = (s) => said.push(s);
  const many = Array.from({ length: 900 }, (_, i) => ({ x: i + 0.12345, y: (i % 2) * 7.54321, b: 0 }));
  clear();
  doc.change('x', () => doc.add({ type: 'poly', closed: true, pts: many }));
  await run('VSSTROKE', [new Set(), 'none']);
  await run('VSCONVERT', [ids()]);
  t.ok(all().length === 1 && of('poly').length === 1 && said.some((s) => /too much detail/.test(s)), 'too detailed to keep: not converted, and said so');
  await run('VSSTROKE', [new Set(), '#000000', 0.25]);
  await run('VSCONVERT', [ids()]);
  t.ok(of('spline').length === 1 && of('hatch').length === 1, 'with a stroke the same outline fits');
  said.length = 0;
  await run('VSSTROKE', [ids(), 'none']);
  t.ok(of('spline').length === 1 && of('hatch').length === 1 && said.some((s) => /nothing was changed/.test(s)), 'removing the stroke is refused when the path would not fit');
  t.api.print = print;
  clear();
}
