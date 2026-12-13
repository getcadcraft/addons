/* SPDX-License-Identifier: Apache-2.0 */
// SVG read and write, without a DOM. Shapes are {p (paths, not packed), f, s, t} as in shape.js; y is up in the
// drawing and down in SVG, so it is flipped on the way through.
import { node, ellipse, rect, transform, segment, segmentCount } from './curve.js';

const num = (v) => String(Math.round(v * 1e4) / 1e4 || 0);
export const escapeXml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ------------------------------------------------------------------ write
export function pathData(paths, flipY) {
  const pt = (x, y) => num(x) + ' ' + num(flipY - y);
  return paths.map((p) => {
    if (!p.nodes.length) return '';
    let d = 'M' + pt(p.nodes[0].x, p.nodes[0].y);
    for (let i = 0; i < segmentCount(p); i++) {
      const s = segment(p, i);
      if (s.line) { if (!(p.closed && i === p.nodes.length - 1)) d += 'L' + pt(...s.c[3]); } else d += 'C' + pt(...s.c[1]) + ' ' + pt(...s.c[2]) + ' ' + pt(...s.c[3]);
    }
    return d + (p.closed ? 'Z' : '');
  }).join('');
}

/** box {x0, y0, x1, y1} is the page; items: {p, f, s, t, clip?} or {text, x, y, h, rot, color}. unit 'mm' | 'in' | ''. */
export function writeSvg(items, box, unit = 'mm') {
  const w = box.x1 - box.x0 || 1, h = box.y1 - box.y0 || 1, flip = box.y1 + box.y0;
  const defs = [], body = [];
  let n = 0;
  const paint = (it) => {
    let fill = 'none';
    if (it.f?.c) fill = it.f.c;
    else if (it.f?.g) {
      const id = 'g' + (++n), stops = `<stop offset="0" stop-color="${it.f.c1}"/><stop offset="1" stop-color="${it.f.c2}"/>`;
      if (it.f.g === 'radial') defs.push(`<radialGradient id="${id}">${stops}</radialGradient>`);
      else {
        const a = (it.f.a || 0) * Math.PI / 180, x = Math.cos(a) / 2, y = -Math.sin(a) / 2;
        defs.push(`<linearGradient id="${id}" x1="${num(0.5 - x)}" y1="${num(0.5 - y)}" x2="${num(0.5 + x)}" y2="${num(0.5 + y)}">${stops}</linearGradient>`);
      }
      fill = `url(#${id})`;
    }
    const stroke = it.s ? ` stroke="${it.s.c}" stroke-width="${num(it.s.w > 0 ? it.s.w : Math.max(w, h) / 2000)}"` : ' stroke="none"';
    return ` fill="${fill}" fill-rule="evenodd"${stroke}${it.t ? ` opacity="${num(1 - it.t / 100)}"` : ''}`;
  };
  for (const it of items) {
    if (it.text !== undefined) {
      const y = flip - it.y;
      body.push(`<text x="${num(it.x)}" y="${num(y)}" font-size="${num(it.h / 0.7)}" fill="${it.color}"${it.rot ? ` transform="rotate(${num(-it.rot * 180 / Math.PI)} ${num(it.x)} ${num(y)})"` : ''}>${escapeXml(it.text)}</text>`);
      continue;
    }
    const d = pathData(it.p, flip);
    if (!it.clip) { body.push(`<path d="${d}"${paint(it)}/>`); continue; }
    const id = 'c' + (++n);
    defs.push(`<clipPath id="${id}"><path d="${d}" clip-rule="evenodd"/></clipPath>`);
    body.push(`<path d="${d}"${paint({ ...it, s: null })}/>`);
    body.push(`<g clip-path="url(#${id})">${it.clip.map((c) => `<path d="${pathData(c.p, flip)}"${paint(c)}/>`).join('')}</g>`);
    if (it.s) body.push(`<path d="${d}"${paint({ ...it, f: null })}/>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${num(w)}${unit}" height="${num(h)}${unit}" viewBox="${num(box.x0)} ${num(box.y0)} ${num(w)} ${num(h)}">\n`
    + (defs.length ? `<defs>${defs.join('')}</defs>\n` : '') + body.join('\n') + '\n</svg>\n';
}

// ------------------------------------------------------------------ read
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, k) => {
  if (k[0] !== '#') return ENT[k] ?? all;
  const code = k[1] === 'x' || k[1] === 'X' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
  return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
});

/** A small XML reader: {tag, attrs, children}. Comments, declarations and text are skipped. */
export function parseXml(text) {
  const root = { tag: '', attrs: {}, children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[?!][^>]*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  for (const m of String(text).matchAll(re)) {
    if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
    if (!m[2]) continue;
    const el = { tag: m[2].replace(/^svg:/, ''), attrs: {}, children: [] };
    for (const a of m[3].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) el.attrs[a[1]] = decode(a[2] ?? a[3]);
    stack.at(-1).children.push(el);
    if (!m[4]) stack.push(el);
  }
  return root;
}

const NAMED = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', lime: '#00ff00', blue: '#0000ff', yellow: '#ffff00', cyan: '#00ffff', aqua: '#00ffff', magenta: '#ff00ff', fuchsia: '#ff00ff', gray: '#808080', grey: '#808080', silver: '#c0c0c0', maroon: '#800000', olive: '#808000', navy: '#000080', purple: '#800080', teal: '#008080', orange: '#ffa500', pink: '#ffc0cb', brown: '#a52a2a', gold: '#ffd700' };
export function parseColor(s) {
  s = String(s ?? '').trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return '#' + [...s.slice(1)].map((c) => c + c).join('');
  const m = /^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)/.exec(s);
  if (m) return '#' + m.slice(1).map((v) => Math.max(0, Math.min(255, Math.round(v.endsWith('%') ? parseFloat(v) * 2.55 : +v))).toString(16).padStart(2, '0')).join('');
  return NAMED[s] ?? null;
}

const IDENTITY = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export function parseTransform(s) {
  let m = IDENTITY;
  for (const t of String(s ?? '').matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const a = t[2].trim().split(/[\s,]+/).map(Number);
    let n = IDENTITY;
    if (t[1] === 'matrix' && a.length === 6) n = a;
    else if (t[1] === 'translate') n = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
    else if (t[1] === 'scale') n = [a[0], 0, 0, a[1] ?? a[0], 0, 0];
    else if (t[1] === 'rotate') {
      const c = Math.cos(a[0] * Math.PI / 180), q = Math.sin(a[0] * Math.PI / 180), x = a[1] || 0, y = a[2] || 0;
      n = [c, q, -q, c, x - c * x + q * y, y - q * x - c * y];
    } else if (t[1] === 'skewX') n = [1, 0, Math.tan(a[0] * Math.PI / 180), 1, 0, 0];
    else if (t[1] === 'skewY') n = [1, Math.tan(a[0] * Math.PI / 180), 0, 1, 0, 0];
    m = mul(m, n);
  }
  return m;
}

/** An SVG elliptical arc as cubic control points [[c1, c2, end]…]. */
function arc(x0, y0, rx, ry, rotation, large, sweep, x, y) {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry || (x === x0 && y === y0)) return [[[x0, y0], [x, y], [x, y]]];
  const phi = rotation * Math.PI / 180, c = Math.cos(phi), s = Math.sin(phi);
  const dx = (x0 - x) / 2, dy = (y0 - y) / 2, px = c * dx + s * dy, py = -s * dx + c * dy;
  const grow = Math.sqrt(Math.max(1, px * px / (rx * rx) + py * py / (ry * ry)));
  rx *= grow; ry *= grow;
  const den = rx * rx * py * py + ry * ry * px * px;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - den) / den));
  const qx = k * rx * py / ry, qy = -k * ry * px / rx;
  const cx = c * qx - s * qy + (x0 + x) / 2, cy = s * qx + c * qy + (y0 + y) / 2;
  const a0 = Math.atan2((py - qy) / ry, (px - qx) / rx);
  let d = Math.atan2((-py - qy) / ry, (-px - qx) / rx) - a0;
  if (sweep && d < 0) d += 2 * Math.PI; else if (!sweep && d > 0) d -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(d) / (Math.PI / 2) - 1e-9)), step = d / n, h = (4 / 3) * Math.tan(step / 4);
  const at = (a) => [cx + rx * Math.cos(a) * c - ry * Math.sin(a) * s, cy + rx * Math.cos(a) * s + ry * Math.sin(a) * c];
  const tan = (a) => [-rx * Math.sin(a) * c - ry * Math.cos(a) * s, -rx * Math.sin(a) * s + ry * Math.cos(a) * c];
  return Array.from({ length: n }, (_, i) => {
    const u = a0 + step * i, v = u + step, p = at(u), q = i === n - 1 ? [x, y] : at(v), tu = tan(u), tv = tan(v);
    return [[p[0] + h * tu[0], p[1] + h * tu[1]], [q[0] - h * tv[0], q[1] - h * tv[1]], q];
  });
}

/** The d attribute of a path → paths, in SVG coordinates. */
export function parsePathData(d) {
  const s = String(d ?? '');
  let at = 0;
  const skip = () => { while (at < s.length && /[\s,]/.test(s[at])) at++; };
  const number = () => { skip(); const m = /^[-+]?(\d*\.\d+|\d+\.?)([eE][-+]?\d+)?/.exec(s.slice(at, at + 64)); if (!m) throw new Error('path'); at += m[0].length; return Number(m[0]); };
  const flag = () => { skip(); if (s[at] !== '0' && s[at] !== '1') throw new Error('path'); return Number(s[at++]); };
  const more = () => { skip(); return at < s.length && /[-+.\d]/.test(s[at]); };
  const paths = [];
  let cur = null, x = 0, y = 0, sx = 0, sy = 0, cubic = null, quad = null, cmd = '';
  const start = () => { if (!cur) { cur = { closed: false, nodes: [node(x, y)] }; paths.push(cur); } };
  const lineTo = (nx, ny) => { start(); cur.nodes.push(node(nx, ny)); x = nx; y = ny; };
  const curveTo = (c1, c2, end) => {
    start();
    const a = cur.nodes.at(-1), b = node(end[0], end[1]);
    if (c1[0] !== a.x || c1[1] !== a.y) a.o = [c1[0] - a.x, c1[1] - a.y];
    if (c2[0] !== b.x || c2[1] !== b.y) b.i = [c2[0] - b.x, c2[1] - b.y];
    cur.nodes.push(b); x = end[0]; y = end[1];
  };
  const finish = () => {
    if (!cur) return;
    const a = cur.nodes[0], b = cur.nodes.at(-1);
    if (cur.nodes.length > 2 && Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) { a.i = b.i; cur.nodes.pop(); }
    cur.closed = true; cur = null;
  };
  try {
    for (;;) {
      skip();
      if (at >= s.length) break;
      if (/[a-z]/i.test(s[at])) cmd = s[at++];
      else if (!cmd || cmd === 'Z' || cmd === 'z') break;
      const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
      const pair = () => { const a = number(), b = number(); return rel ? [x + a, y + b] : [a, b]; };
      let nextCubic = null, nextQuad = null;
      if (C === 'Z') { finish(); x = sx; y = sy; }
      else if (C === 'M') { [x, y] = pair(); sx = x; sy = y; cur = null; start(); cmd = rel ? 'l' : 'L'; }
      else if (C === 'L') { do lineTo(...pair()); while (more()); }
      else if (C === 'H') { do { const v = number(); lineTo(rel ? x + v : v, y); } while (more()); }
      else if (C === 'V') { do { const v = number(); lineTo(x, rel ? y + v : v); } while (more()); }
      else if (C === 'C') { do { const a = pair(), b = pair(), e = pair(); curveTo(a, b, e); nextCubic = b; } while (more()); }
      else if (C === 'S') { let last = cubic; do { const a = last ? [2 * x - last[0], 2 * y - last[1]] : [x, y], b = pair(), e = pair(); curveTo(a, b, e); last = b; nextCubic = b; } while (more()); }
      else if (C === 'Q' || C === 'T') {
        let last = quad;
        do {
          const q = C === 'Q' ? pair() : last ? [2 * x - last[0], 2 * y - last[1]] : [x, y], e = pair();
          curveTo([x + 2 / 3 * (q[0] - x), y + 2 / 3 * (q[1] - y)], [e[0] + 2 / 3 * (q[0] - e[0]), e[1] + 2 / 3 * (q[1] - e[1])], e);
          last = q; nextQuad = q;
        } while (more());
      } else if (C === 'A') {
        do { const rx = number(), ry = number(), rot = number(), large = flag(), sweep = flag(), end = pair(); for (const c of arc(x, y, rx, ry, rot, large, sweep, end[0], end[1])) curveTo(...c); } while (more());
      } else break;
      cubic = nextCubic; quad = nextQuad;
    }
  } catch { /* as SVG asks: keep what was read before the bad part */ }
  return paths.filter((p) => p.nodes.length > 1);
}

const UNIT_MM = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, '': 25.4 / 96 };
const length = (v) => { const m = /^\s*([\d.]+(?:e-?\d+)?)\s*(mm|cm|in|pt|pc|px)?\s*$/i.exec(String(v ?? '')); return m ? { n: parseFloat(m[1]), u: (m[2] || '').toLowerCase() } : null; };

/** SVG text → {shapes: [{p, f, s, t}], skipped: {tag: count}} with y up, sized in millimetres ('mm') or inches ('in'). */
export function readSvg(text, unit = 'mm') {
  const root = parseXml(text).children.find((c) => c.tag === 'svg');
  if (!root) throw new Error('not an SVG file');
  const vb = (root.attrs.viewBox || '').trim().split(/[\s,]+/).map(Number);
  const wl = length(root.attrs.width), hl = length(root.attrs.height);
  const box = vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0 ? vb : [0, 0, wl?.n || 0, hl?.n || 300];
  const mmPerUnit = wl && box[2] > 0 ? wl.n * UNIT_MM[wl.u] / box[2] : UNIT_MM.px;
  const k = mmPerUnit / (unit === 'in' ? 25.4 : 1);
  const page = [k, 0, 0, -k, -box[0] * k, (box[1] + box[3]) * k];

  const gradients = new Map(), shapes = [], skipped = {};
  const styleOf = (el) => {
    const out = {};
    for (const key of ['fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stop-color', 'display']) if (el.attrs[key] !== undefined) out[key] = el.attrs[key];
    for (const part of String(el.attrs.style || '').split(';')) { const i = part.indexOf(':'); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
    return out;
  };
  const collect = (el) => {
    if ((el.tag === 'linearGradient' || el.tag === 'radialGradient') && el.attrs.id) gradients.set(el.attrs.id, el);
    el.children.forEach(collect);
  };
  collect(root);
  const gradientOf = (id) => {
    const el = gradients.get(id);
    if (!el) return null;
    const href = String(el.attrs.href || el.attrs['xlink:href'] || '').slice(1);
    const stops = (el.children.length ? el : gradients.get(href) || el).children.filter((c) => c.tag === 'stop').map((c) => parseColor(styleOf(c)['stop-color'] ?? 'black') || '#000000');
    if (!stops.length) return null;
    const v = (key, d) => (el.attrs[key] !== undefined ? parseFloat(el.attrs[key]) / (String(el.attrs[key]).endsWith('%') ? 100 : 1) : d);
    const radial = el.tag === 'radialGradient';
    return { g: radial ? 'radial' : 'linear', c1: stops[0], c2: stops.at(-1), a: radial ? 0 : Math.round(Math.atan2(v('y1', 0) - v('y2', 0), v('x2', 1) - v('x1', 0)) * 180 / Math.PI), n: 24 };
  };
  const walk = (el, m, inherited) => {
    const st = { ...inherited, ...styleOf(el) };
    if (st.display === 'none') return;
    const opacity = (inherited.alpha ?? 1) * (st.opacity !== undefined && el.attrs && styleOf(el).opacity !== undefined ? parseFloat(st.opacity) : 1);
    st.alpha = Number.isFinite(opacity) ? opacity : 1;
    delete st.opacity;
    const mm = mul(m, parseTransform(el.attrs.transform));
    const a = (key) => parseFloat(el.attrs[key]) || 0;
    let paths = null;
    if (el.tag === 'svg' || el.tag === 'g' || el.tag === 'a' || el.tag === 'switch') { el.children.forEach((c) => walk(c, mm, st)); return; }
    if (['defs', 'clipPath', 'mask', 'symbol', 'marker', 'pattern', 'linearGradient', 'radialGradient', 'title', 'desc', 'metadata', 'style'].includes(el.tag) || el.tag.includes(':')) return;
    if (el.tag === 'path') paths = parsePathData(el.attrs.d);
    else if (el.tag === 'rect' && a('width') > 0 && a('height') > 0) paths = [rect({ x: a('x'), y: a('y') }, { x: a('x') + a('width'), y: a('y') + a('height') }, a('rx') || a('ry'))];
    else if (el.tag === 'circle' && a('r') > 0) paths = [ellipse(a('cx'), a('cy'), a('r'), a('r'))];
    else if (el.tag === 'ellipse' && a('rx') > 0 && a('ry') > 0) paths = [ellipse(a('cx'), a('cy'), a('rx'), a('ry'))];
    else if (el.tag === 'line') paths = [{ closed: false, nodes: [node(a('x1'), a('y1')), node(a('x2'), a('y2'))] }];
    else if (el.tag === 'polyline' || el.tag === 'polygon') {
      const v = String(el.attrs.points || '').trim().split(/[\s,]+/).map(Number);
      const nodes = [];
      for (let i = 0; i + 1 < v.length; i += 2) if (Number.isFinite(v[i]) && Number.isFinite(v[i + 1])) nodes.push(node(v[i], v[i + 1]));
      if (nodes.length > 1) paths = [{ closed: el.tag === 'polygon', nodes }];
    }
    if (!paths?.length) { skipped[el.tag] = (skipped[el.tag] || 0) + 1; return; }
    const url = /url\(\s*['"]?#([^'")]+)/.exec(st.fill || '');
    const colour = parseColor(st.fill ?? 'black');
    const f = url ? gradientOf(url[1]) : colour ? { c: colour } : null;
    const stroke = parseColor(st.stroke);
    const det = Math.sqrt(Math.abs(mm[0] * mm[3] - mm[1] * mm[2]));
    const s = stroke ? { c: stroke, w: (parseFloat(st['stroke-width'] ?? 1) || 0) * det } : null;
    const alpha = st.alpha * (st['fill-opacity'] !== undefined && !s ? parseFloat(st['fill-opacity']) : 1);
    shapes.push({ p: transform(paths, mm), f, s, t: Number.isFinite(alpha) ? Math.round(Math.max(0, Math.min(0.9, 1 - alpha)) * 100) : 0 });
  };
  walk(root, page, {});
  return { shapes, skipped };
}
