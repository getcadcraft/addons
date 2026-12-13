/* SPDX-License-Identifier: Apache-2.0 */
import { P, rect, ellipse, polyline, loopsOf, signedArea, addAnchor, deleteAnchor, convertAnchor, constrain, nearest, evalSeg, segsOf, affineBetween, bbox, dist } from '../lib/geom.js';
import { boolean } from '../lib/boolean.js';
import { readSvg, writeSvg, parsePathData } from '../lib/svg.js';
import { parseColor } from '../lib/color.js';

const ringsOf = (subs) => loopsOf(subs, 1e-3).map((l) => Array.from({ length: l.length / 2 }, (_, i) => P(l[2 * i], l[2 * i + 1])));
const inside = (p, rings) => rings.reduce((n, r) => {
  let v = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i].y > p.y) !== (r[j].y > p.y) && p.x < r[i].x + (r[j].x - r[i].x) * (p.y - r[i].y) / (r[j].y - r[i].y)) v = !v;
  return v ? !n : n;
}, false);
/** Compare a result with the set rule on a grid of sample points. */
function agrees(a, b, op) {
  const out = ringsOf(boolean(a, b, op)), A = ringsOf(a), B = ringsOf(b), box = bbox([...a, ...b]);
  let bad = 0;
  for (let i = 0; i < 61; i++) for (let j = 0; j < 61; j++) {
    const p = P(box.x0 + box.w * (i + 0.5137) / 61, box.y0 + box.h * (j + 0.4871) / 61), x = inside(p, A), y = inside(p, B);
    const want = op === 'unite' ? x || y : op === 'intersect' ? x && y : op === 'minus' ? x && !y : x !== y;
    if (inside(p, out) !== want) bad++;
  }
  return bad <= 4;
}

export default async function (t) {
  const shapes = {
    'overlapping squares': [[rect(0, 0, 10, 10)], [rect(5, 5, 15, 15)]],
    'squares sharing part of an edge': [[rect(0, 0, 10, 10)], [rect(10, 2, 20, 8)]],
    'squares with collinear edges': [[rect(0, 0, 10, 10)], [rect(5, 0, 15, 10)]],
    'two circles': [[ellipse(0, 0, 10, 10)], [ellipse(12, 3, 8, 8)]],
    'circle through a square': [[rect(-8, -8, 8, 8)], [ellipse(0, 0, 10, 10)]],
    'one inside the other': [[rect(0, 0, 20, 20)], [ellipse(10, 10, 4, 4)]],
    'apart': [[rect(0, 0, 2, 2)], [rect(5, 5, 7, 7)]],
    'identical': [[ellipse(0, 0, 5, 5)], [ellipse(0, 0, 5, 5)]],
    'ring and bar': [[ellipse(0, 0, 10, 10), ellipse(0, 0, 5, 5)], [rect(-12, -2, 12, 2)]],
    'star and circle': [[polyline([P(0, 10), P(3, 2), P(10, 2), P(4, -3), P(7, -10), P(0, -5), P(-7, -10), P(-4, -3), P(-10, 2), P(-3, 2)], true)], [ellipse(1, 1, 6, 6)]],
  };
  for (const [name, [a, b]] of Object.entries(shapes)) for (const op of ['unite', 'intersect', 'minus', 'exclude']) t.ok(agrees(a, b, op), name + ': ' + op);
  t.ok(boolean([rect(0, 0, 2, 2)], [rect(5, 5, 7, 7)], 'intersect').length === 0, 'no overlap intersects to nothing');
  t.ok(boolean([ellipse(0, 0, 10, 10)], [ellipse(12, 0, 8, 8)], 'unite')[0].pts.some((p) => p.y > 5), 'the result keeps curves');

  const c = ellipse(0, 0, 10, 10), more = addAnchor(c, 0, 0.3);
  t.ok(segsOf(more).length === 5 && Math.abs(nearest(more, evalSeg(segsOf(c)[0], 0.7)).d) < 1e-6, 'adding an anchor keeps the curve');
  t.ok(segsOf(deleteAnchor(more, 1)).length === 4 && segsOf(deleteAnchor(c, 0)).length === 3, 'deleting an anchor removes one segment');
  t.ok(deleteAnchor(polyline([P(0, 0), P(1, 0)], false), 0) === null, 'a two-point path cannot lose one');
  const corner = convertAnchor(c, 1, false);
  t.ok(dist(corner.pts[2], corner.pts[3]) === 0 && dist(corner.pts[4], corner.pts[3]) === 0, 'corner pulls handles in');
  const smooth = convertAnchor(rect(0, 0, 10, 10), 1, true);
  t.ok(Math.abs((smooth.pts[2].x - 10) * (smooth.pts[4].y) - (smooth.pts[2].y) * (smooth.pts[4].x - 10)) < 1e-9, 'smooth puts handles in line');
  const dragged = { closed: true, smooth: c.smooth, pts: c.pts.map((p, i) => (i === 3 ? P(1, 12) : p)) };
  const held = constrain(dragged, 3, c.pts[3]);
  t.ok(Math.abs(held.pts[2].y - 12) < 1e-9 && Math.abs(held.pts[4].y - 12) < 1e-9, 'handles travel with their anchor');
  const h = constrain({ closed: true, smooth: c.smooth, pts: c.pts.map((p, i) => (i === 4 ? P(-5, 15) : p)) }, 4, c.pts[4]);
  t.ok(Math.abs((h.pts[2].x) * (h.pts[4].y - 10) - (h.pts[2].y - 10) * (h.pts[4].x)) < 1e-9 && h.pts[2].x > 0, 'the opposite handle stays in line');
  t.ok(affineBetween([0, 0, 1, 0, 0, 1], [5, 5, 5, 6, 4, 5])?.[1] === 1, 'a turn and move is found');

  t.ok(parseColor('#F00') === '#ff0000' && parseColor('rgb(0, 128, 255)') === '#0080ff' && parseColor('x') === null, 'colours');

  const d = parsePathData('M0 0h10v10H0z m 20,0 c0,5 10,5 10,0 s10-5 10 0 q5 5 10 0 t10 0 A5 5 0 0 1 70 0');
  t.ok(d.length === 2 && d[0].closed && segsOf(d[0]).length === 4 && !d[1].closed && segsOf(d[1]).length >= 5, 'path data: relative, smooth, quadratic and arc commands');
  t.ok(dist(parsePathData('M10 0A10 10 0 0 1 -10 0').map((s) => evalSeg(segsOf(s)[0], 1))[0], P(0, 10)) < 1e-6, 'an arc is split at quarter turns');
  t.ok(parsePathData('M0 0 L10 10 L oops').length === 1, 'bad data keeps what was read');

  const got = readSvg(`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50">
    <defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="red"/><stop offset="1" style="stop-color:#00f"/></linearGradient></defs>
    <style>.k { fill: #00ff00; stroke: black; stroke-width: 2 }</style>
    <g transform="translate(10 5)"><rect class="k" width="20" height="10"/><circle cx="40" cy="10" r="5" fill="url(#a)" opacity="0.5"/></g><text>hi</text></svg>`);
  t.ok(got.shapes.length === 2 && got.skipped.text === 1, 'two shapes read, text reported');
  const [r, circle] = got.shapes, rb = bbox(r.subs);
  t.ok(Math.abs(rb.x0 - 10) < 1e-6 && Math.abs(rb.y0 - 35) < 1e-6 && Math.abs(rb.h - 10) < 1e-6, 'millimetres, y up');
  t.ok(r.fill === '#00ff00' && r.stroke === '#000000' && r.width === 2, 'class styles');
  t.ok(circle.gradient.c1 === '#ff0000' && circle.gradient.c2 === '#0000ff' && Math.abs(circle.gradient.angle + Math.PI / 2) < 1e-6 && circle.opacity === 0.5, 'gradient and opacity');
  const back = readSvg(writeSvg(got.shapes, 1));
  t.ok(back.shapes.length === 2 && Math.abs(bbox(back.shapes[0].subs).w - 20) < 1e-3 && back.shapes[1].gradient.c2 === '#0000ff', 'SVG written and read again');
  t.ok(Math.abs(back.shapes[1].gradient.angle + Math.PI / 2) < 1e-3, 'the gradient direction survives');
  t.ok(Math.abs(Math.abs(signedArea(ringsOf(back.shapes[0].subs)[0])) - 200) < 1e-3, 'area survives');
}
