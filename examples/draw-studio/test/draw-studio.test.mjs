/* SPDX-License-Identifier: Apache-2.0 */
import * as C from '../lib/curve.js';
import * as N from '../lib/nodes.js';
import { combine, area } from '../lib/boolean.js';
import { offset, blend, gradientBands, clipOutline } from '../lib/effects.js';
import { parsePathData, readSvg, writeSvg, parseColor } from '../lib/svg.js';
import { draw } from '../lib/shape.js';

export default async function (t) {
  const near = (a, b, tol, name) => t.ok(Math.abs(a - b) <= tol, name + ' (' + a + ' vs ' + b + ')');
  const sq = (x, y, s) => [C.rect({ x, y }, { x: x + s, y: y + s })];
  const circle = (x, y, r) => [C.ellipse(x, y, r, r)];

  // curves
  near(area(circle(0, 0, 10)), Math.PI * 100, 1.2, 'circle area');
  t.ok(C.unpack(C.pack(circle(1, 2, 3)))[0].nodes.length === 4, 'pack and unpack');
  const bulge = C.fromBulge([{ x: -1, y: 0, b: 1 }, { x: 1, y: 0, b: 1 }], true);
  near(area([bulge]), Math.PI, 0.02, 'bulged polyline is a circle');
  t.ok(C.freehand([[0, 0], [1, 0.001], [2, 0], [3, 0.001], [4, 0]], 0.1).nodes.length === 2, 'freehand simplifies a straight stroke');

  // booleans: exact areas
  near(area(combine('union', sq(0, 0, 10), sq(5, 5, 10))), 175, 1e-4, 'union of squares');
  near(area(combine('intersect', sq(0, 0, 10), sq(5, 5, 10))), 25, 1e-4, 'intersection of squares');
  near(area(combine('subtract', sq(0, 0, 10), sq(5, 5, 10))), 75, 1e-4, 'difference of squares');
  near(area(combine('union', sq(0, 0, 10), sq(10, 0, 10))), 200, 1e-4, 'shared edge union');
  t.ok(combine('union', sq(0, 0, 10), sq(10, 0, 10))[0].nodes.length === 4, 'shared edge union is one rectangle');
  near(area(combine('union', sq(0, 0, 10), sq(0, 0, 10))), 100, 1e-4, 'identical squares');
  t.ok(combine('subtract', sq(0, 0, 10), sq(0, 0, 10)).length === 0, 'a shape minus itself is empty');
  const holed = combine('subtract', sq(0, 0, 10), sq(3, 3, 4));
  t.ok(holed.length === 2, 'a hole is a second path');
  near(area(holed), 84, 1e-4, 'holed area');
  near(area(combine('union', holed, sq(3, 3, 4))), 100, 1e-4, 'filling the hole');
  near(area(combine('intersect', sq(0, 0, 10), sq(20, 20, 5))), 0, 0, 'no overlap');
  const lens = combine('intersect', circle(0, 0, 10), circle(10, 0, 10));
  near(area(lens), 100 * (2 * Math.PI / 3 - Math.sqrt(3) / 2), 0.8, 'lens of two circles');
  t.ok(lens.length === 1 && lens[0].nodes.length <= 6 && lens[0].nodes.some((n) => n.o), 'booleans keep curves as curves');
  const weld = combine('union', circle(0, 0, 10), circle(8, 3, 10));
  t.ok(weld.length === 1 && weld[0].nodes.length <= 10, 'welded circles stay a few nodes');

  // offset
  near(area(offset(sq(0, 0, 10), 2, 'miter')), 196, 1e-3, 'mitred outset');
  near(area(offset(sq(0, 0, 10), 2, 'round')), 100 + 80 + Math.PI * 4, 0.1, 'round outset');
  near(area(offset(sq(0, 0, 10), -2)), 36, 1e-3, 'inset');
  t.ok(offset(sq(0, 0, 10), -6).length === 0, 'inset past the middle is empty');
  near(area(offset(holed, 1, 'miter')), 144 - 4, 1e-3, 'outset grows the outline and shrinks the hole');

  // blend, gradient, clip
  const mid = blend(sq(0, 0, 10), sq(20, 0, 20), 1)[0];
  near(area(mid), 225, 1e-3, 'halfway blend');
  t.ok(blend(sq(0, 0, 10), circle(30, 0, 5), 3).length === 3, 'blend of different shapes');
  const bands = gradientBands(sq(0, 0, 10), { g: 'linear', c1: '#000000', c2: '#ffffff', a: 0, n: 5 });
  t.ok(bands.length === 5 && bands[0].color === '#000000' && bands[4].color === '#ffffff', 'linear bands');
  near(area(bands[4].paths), 20, 1e-3, 'the last band is a fifth');
  const run = clipOutline({ closed: false, nodes: [C.node(-5, 5), C.node(15, 5)] }, sq(0, 0, 10));
  t.ok(run.length === 1 && Math.abs(run[0].pts[0][0]) < 1e-9 && Math.abs(run[0].pts.at(-1)[0] - 10) < 1e-9, 'outline clipped to the frame');

  // nodes
  let p = circle(0, 0, 10);
  N.addNode(p, N.nearestSegment(p, { x: 7, y: 7 }));
  t.ok(p[0].nodes.length === 5, 'add node');
  near(area(p), Math.PI * 100, 1.2, 'adding a node keeps the shape');
  N.deleteNode(p, { pi: 0, i: 1 });
  t.ok(p[0].nodes.length === 4, 'delete node');
  N.breakAt(p, { pi: 0, i: 2 });
  t.ok(!p[0].closed && p[0].nodes.length === 5, 'break a closed path');
  N.close(p, { pi: 0 });
  t.ok(p[0].closed && p[0].nodes.length === 4, 'close it again');
  N.toLine(p, { pi: 0, i: 0 });
  t.ok(!p[0].nodes[0].o && !p[0].nodes[1].i, 'to line');
  N.toCurve(p, { pi: 0, i: 0 });
  t.ok(!!p[0].nodes[0].o, 'to curve');
  p = circle(0, 0, 10);
  N.drag(p, 'o', 0, 0, { x: 15, y: 0 });
  t.ok(p[0].nodes[0].i[0] < 0 && Math.abs(p[0].nodes[0].i[1]) < 1e-9, 'a symmetrical node mirrors its other handle');

  // SVG
  t.ok(parseColor('#f00') === '#ff0000' && parseColor('rgb(0,128,255)') === '#0080ff', 'colours');
  const pd = parsePathData('M0 0 h10 v10 h-10 z M20 20 q5 5 10 0 t10 0 a5 5 0 0 1 5 5 C1,1 2,2 3,3 S4 4 5 5');
  t.ok(pd.length === 2 && pd[0].closed && pd[0].nodes.length === 4, 'path data');
  t.ok(parsePathData('M0 0 L 10 0 L oops').length === 1, 'bad data keeps the good part');
  const got = readSvg('<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 200 100"><!-- x --><g transform="translate(10,10)"><rect width="20" height="20" style="fill:red;stroke:#000;stroke-width:2"/></g><circle cx="100" cy="50" r="10"/><text>hi</text></svg>');
  const bb = C.bounds(got.shapes[0].p);
  t.ok(got.shapes.length === 2 && got.skipped.text === 1 && Math.abs(bb.x0 - 5) < 1e-9 && Math.abs(bb.y1 - 45) < 1e-9 && got.shapes[0].f.c === '#ff0000' && got.shapes[0].s.w === 1, 'SVG read: units, transform, y up');
  const out = writeSvg([{ p: circle(20, 20, 10), f: { g: 'linear', c1: '#000000', c2: '#ffffff', a: 90 }, s: { c: '#ff0000', w: 1 }, t: 20 }], { x0: 0, y0: 0, x1: 100, y1: 50 });
  const back = readSvg(out).shapes[0];
  near(area(back.p), area(circle(20, 20, 10)), 0.01, 'SVG round trip keeps the area');
  t.ok(back.f.g === 'linear' && back.f.a === 90 && back.s.c === '#ff0000' && back.t === 20 && Math.abs(C.bounds(back.p).y0 - 10) < 1e-3, 'SVG round trip keeps gradient, outline, position');

  // drawing
  const ents = draw({ p: C.pack(sq(0, 0, 10)), f: { c: '#00ff00' }, s: { c: '#000000', w: 1 }, t: 0 });
  t.ok(ents[0].type === 'hatch' && ents[0].solid && ents[1].type === 'poly' && ents[1].w === 1, 'fill then outline');

  // ---------------------------------------------------------------- the commands, against the stand-in
  const { api, doc } = t;
  const data = (e) => api.objects.dataOf(e);
  const clear = () => doc.change('clear', () => { for (const e of doc.all()) doc.remove(e.id); });
  const cmd = async (name, inputs) => t.command(name, inputs);
  const rectAt = async (x, y, s) => (await cmd('DSRECT', [{ x, y }, { x: x + s, y: y + s }]))[0];
  const worldArea = (id) => area(C.transform(C.unpack(data(doc.get(id)).p), C.insertMatrix(doc.get(id))));

  t.ok(t.registered.commands.every((n) => n.startsWith('DS')), 'every command starts with DS');
  let a = await rectAt(0, 0, 10);
  t.ok(a && a.x === 0 && data(a).s.c === '#000000' && data(a).f === null, 'DSRECT: no fill, black hairline');
  t.ok(t.draw(a).some((e) => e.type === 'poly' && e.closed), 'it draws its outline');
  const g = t.gripMove(a, 'n.0.2', { x: 20, y: 20 });
  t.ok(C.unpack(g.p)[0].nodes[2].x === 20, 'a node grip moves its node');
  t.ok((await cmd('DSELLIPSE', [{ x: 0, y: 0 }, { x: 4, y: 2 }])).length === 1, 'DSELLIPSE');
  t.ok((await cmd('DSPOLY', [6, { x: 0, y: 0 }, { x: 5, y: 0 }])).length === 1, 'DSPOLY');
  t.ok((await cmd('DSSTAR', [5, { x: 0, y: 0 }, { x: 5, y: 0 }])).length === 1, 'DSSTAR');
  const [bz] = await cmd('DSBEZIER', [{ x: 0, y: 0 }, null, { x: 10, y: 0 }, { x: 10, y: 5 }, { option: 'C' }]);
  t.ok(bz && data(bz).p[0].c === 1 && data(bz).p[0].n[1].length === 7, 'DSBEZIER with a handle, closed');
  t.ok((await cmd('DSFREEHAND', [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 0 }, null])).length === 1, 'DSFREEHAND by points');

  clear();
  a = await rectAt(0, 0, 10);
  let b = await rectAt(5, 5, 10);
  await cmd('DSWELD', [[b.id, a.id]]);
  t.ok(doc.count() === 1 && doc.get(a.id), 'DSWELD leaves the target');
  near(worldArea(a.id), 175, 1e-3, 'weld area');
  b = await rectAt(0, 0, 5);
  await cmd('DSTRIM', [[b.id, a.id]]);
  t.ok(doc.count() === 2, 'DSTRIM keeps the cutter');
  near(worldArea(a.id), 150, 1e-3, 'trim area');
  const [i] = await cmd('DSINTERSECT', [[a.id, (await rectAt(5, 5, 100)).id]]);
  near(worldArea(i.id), 100, 1e-3, 'intersect area');

  clear();
  a = await rectAt(0, 0, 10);
  await cmd('DSFILL', [[a.id], '255,0,0']);
  t.ok(data(doc.get(a.id)).f.c === '#ff0000', 'DSFILL');
  await cmd('DSOUTLINE', [[a.id], 'blue', 0.5]);
  t.ok(data(doc.get(a.id)).s.w === 0.5, 'DSOUTLINE');
  await cmd('DSGRADIENT', [[a.id], 'L', '#000000', '#ffffff', 0, 4]);
  t.ok(t.draw(doc.get(a.id)).filter((e) => e.type === 'hatch').length === 4, 'DSGRADIENT draws bands');
  await cmd('DSTRANSPARENCY', [[a.id], 40]);
  t.ok(data(doc.get(a.id)).t === 40, 'DSTRANSPARENCY');
  await cmd('DSSHAPE', [{ id: a.id }, 'A', { x: 5, y: 0 }, 'X']);
  t.ok(data(doc.get(a.id)).p[0].n.length === 5, 'DSSHAPE adds a node');
  const f = t.props(doc.get(a.id));
  t.ok(f.length === 4 && data(f[1].set(doc.get(a.id), '#00ff00')).s.c === '#00ff00', 'Properties');

  const inner = await rectAt(5, 5, 10);
  await cmd('DSCLIP', [[inner.id], { id: a.id }]);
  t.ok(doc.count() === 1 && data(doc.get(a.id)).clip.length === 1, 'DSCLIP takes the contents in');
  const svg = t.exporter('ds-svg-out').write(doc);
  t.ok(svg.includes('<clipPath') && svg.includes('<linearGradient'), 'export: clip path and gradient');
  await cmd('DSEXTRACT', [{ id: a.id }]);
  t.ok(doc.count() === 2 && !data(doc.get(a.id)).clip, 'DSEXTRACT');

  clear();
  a = await rectAt(0, 0, 10);
  b = await rectAt(5, 5, 10);
  await cmd('DSMINUS', [[a.id, b.id]]);
  t.ok(doc.count() === 1 && doc.get(b.id), 'DSMINUS leaves the front object');
  near(worldArea(b.id), 75, 1e-3, 'front minus back area');
  clear();
  a = await rectAt(0, 0, 10);
  t.ok((await cmd('DSCONTOUR', [{ id: a.id }, 'O', 3, 2, 'M'])).length === 3, 'DSCONTOUR');
  clear();
  a = await rectAt(0, 0, 10);
  b = await rectAt(40, 0, 10);
  t.ok((await cmd('DSBLEND', [[a.id, b.id], 4])).length === 4, 'DSBLEND');
  clear();
  a = await rectAt(0, 0, 10);
  const copies = await cmd('DSREPEAT', [[a.id], 3, 12, 0]);
  t.ok(copies.length === 3 && copies[2].x === 36, 'DSREPEAT');
  await cmd('DSCOMBINE', [[a.id, copies[0].id]]);
  t.ok(data(doc.get(copies[0].id)).p.length === 2, 'DSCOMBINE');
  t.ok((await cmd('DSBREAKAPART', [[copies[0].id]])).length === 2, 'DSBREAKAPART');
  let circ;
  doc.change('setup', () => { circ = doc.add({ type: 'circle', cx: 0, cy: 0, r: 5 }); });
  await cmd('DSCURVES', [[circ.id]]);
  t.ok(api.objects.is(doc.get(circ.id), 'shape'), 'DSCURVES converts in place');

  // page, on a stand-in layout
  clear();
  const layout = { name: 'Layout1', paper: { w: 297, h: 210, unit: 'mm', x0: 0, y0: 0 }, entities: new Map() };
  doc.layouts = [layout];
  Object.defineProperty(doc, 'layout', { configurable: true, get: () => doc.layouts[0] });
  doc.setLayouts = (l) => { doc.layouts = l; };
  await cmd('DSPAGE', ['2', 'L']);
  t.ok(doc.layouts[0].paper.w === 420 && doc.layouts[0].paper.h === 297, 'DSPAGE: A3 landscape');
  t.ok((await cmd('DSPAGEFRAME', [])).length === 1, 'DSPAGEFRAME');
  const made = await t.importer('ds-svg-in').read({ text: async () => out });
  t.ok(made.entities.length === 1 && api.objects.is(made.entities[0], 'shape'), 'SVG import makes shapes');
  delete doc.layout;
  clear();

  // more data than CadCraft keeps on one object: refused with a message, nothing changed
  const said = [], print = api.print;
  api.print = (s) => said.push(s);
  const many = Array.from({ length: 2000 }, (_, i) => ({ x: i + 0.12345, y: (i % 2) * 7.54321, b: 0 }));
  let big;
  doc.change('setup', () => { big = doc.add({ type: 'poly', closed: true, pts: many }); });
  await cmd('DSCURVES', [[big.id]]);
  t.ok(doc.count() === 1 && doc.get(big.id).type === 'poly' && said.some((s) => /too many nodes/.test(s)), 'too big: left as it was, and said so');
  t.ok(!said.some((s) => /converted/.test(s)), 'and not reported as converted');
  api.print = print;
  clear();
}
