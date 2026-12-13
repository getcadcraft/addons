/* SPDX-License-Identifier: Apache-2.0 */
// SVG read and write, without a DOM. Coordinates come out with y up.
import { P, add, sub, mul, dist, compose, transform, lineSeg, fromSegs, rect, ellipse, polyline, bbox, segsOf } from './geom.js';
import { parseColor } from './color.js';

function arcToSegs(p0, rx, ry, phi, large, sweep, p1) {
  if (dist(p0, p1) < 1e-12) return [];
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry) return [lineSeg(p0, p1)];
  const c = Math.cos(phi), s = Math.sin(phi), hx = (p0.x - p1.x) / 2, hy = (p0.y - p1.y) / 2;
  const x = c * hx + s * hy, y = -s * hx + c * hy;
  const l = x * x / (rx * rx) + y * y / (ry * ry);
  if (l > 1) { rx *= Math.sqrt(l); ry *= Math.sqrt(l); }
  const num = rx * rx * ry * ry - rx * rx * y * y - ry * ry * x * x, den = rx * rx * y * y + ry * ry * x * x;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cx1 = k * rx * y / ry, cy1 = -k * ry * x / rx;
  const cx = c * cx1 - s * cy1 + (p0.x + p1.x) / 2, cy = s * cx1 + c * cy1 + (p0.y + p1.y) / 2;
  const a0 = Math.atan2((y - cy1) / ry, (x - cx1) / rx);
  let da = Math.atan2((-y - cy1) / ry, (-x - cx1) / rx) - a0;
  if (sweep && da < 0) da += 2 * Math.PI;
  if (!sweep && da > 0) da -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(da) / (Math.PI / 2) - 1e-9)), step = da / n, h = 4 / 3 * Math.tan(step / 4);
  const at = (a) => P(cx + rx * Math.cos(a) * c - ry * Math.sin(a) * s, cy + rx * Math.cos(a) * s + ry * Math.sin(a) * c);
  const der = (a) => P(-rx * Math.sin(a) * c - ry * Math.cos(a) * s, -rx * Math.sin(a) * s + ry * Math.cos(a) * c);
  return Array.from({ length: n }, (_, i) => {
    const u = a0 + i * step, v = u + step, A = i === 0 ? p0 : at(u), B = i === n - 1 ? p1 : at(v);
    return [A, add(A, mul(der(u), h)), sub(B, mul(der(v), h)), B];
  });
}

/** A path's d attribute → sub-paths (SVG coordinates, y down). Stops at the first thing it cannot read. */
export function parsePathData(d) {
  const src = String(d ?? '');
  let i = 0;
  const skip = () => { while (i < src.length && /[\s,]/.test(src[i])) i++; };
  const num = () => {
    skip();
    const m = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i, i + 64));
    if (!m) throw new Error('number');
    i += m[0].length;
    return +m[0];
  };
  const flag = () => { skip(); const ch = src[i++]; if (ch !== '0' && ch !== '1') throw new Error('flag'); return ch === '1'; };
  const out = [];
  let segs = [], cur = P(0, 0), start = P(0, 0), lastC = null, lastQ = null, cmd = '';
  const flush = (closed) => {
    if (segs.length) {
      if (closed && dist(cur, start) > 1e-9) segs.push(lineSeg(cur, start));
      out.push(fromSegs(segs, closed));
    }
    segs = [];
  };
  try {
    for (;;) {
      skip();
      if (i >= src.length) break;
      if (/[A-Za-z]/.test(src[i])) cmd = src[i++];
      else if (!cmd || cmd === 'z' || cmd === 'Z') break;
      const C = cmd.toUpperCase(), rel = cmd !== C;
      const pt = () => { const x = num(), y = num(); return rel ? P(cur.x + x, cur.y + y) : P(x, y); };
      let c2 = null, q = null;
      if (C === 'M') { flush(false); cur = pt(); start = cur; cmd = rel ? 'l' : 'L'; }
      else if (C === 'Z') { flush(true); cur = start; }
      else if (C === 'L' || C === 'H' || C === 'V') {
        let p;
        if (C === 'L') p = pt();
        else if (C === 'H') { const x = num(); p = P(rel ? cur.x + x : x, cur.y); }
        else { const y = num(); p = P(cur.x, rel ? cur.y + y : y); }
        segs.push(lineSeg(cur, p)); cur = p;
      } else if (C === 'C' || C === 'S') {
        const c1 = C === 'C' ? pt() : lastC ? sub(mul(cur, 2), lastC) : cur;
        c2 = pt();
        const p = pt();
        segs.push([cur, c1, c2, p]); cur = p;
      } else if (C === 'Q' || C === 'T') {
        q = C === 'Q' ? pt() : lastQ ? sub(mul(cur, 2), lastQ) : cur;
        const p = pt();
        segs.push([cur, add(cur, mul(sub(q, cur), 2 / 3)), add(p, mul(sub(q, p), 2 / 3)), p]); cur = p;
      } else if (C === 'A') {
        const rx = num(), ry = num(), phi = num() * Math.PI / 180, large = flag(), sweep = flag(), p = pt();
        segs.push(...arcToSegs(cur, rx, ry, phi, large, sweep, p)); cur = p;
      } else break;
      lastC = c2; lastQ = q;
    }
  } catch { /* keep what was read */ }
  flush(false);
  return out;
}

export function parseTransform(s) {
  let m = [1, 0, 0, 1, 0, 0];
  for (const [, name, args] of String(s ?? '').matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const v = args.trim().split(/[\s,]+/).map(Number);
    let n = null;
    if (name === 'matrix' && v.length === 6) n = v;
    else if (name === 'translate') n = [1, 0, 0, 1, v[0], v[1] || 0];
    else if (name === 'scale') n = [v[0], 0, 0, v[1] ?? v[0], 0, 0];
    else if (name === 'rotate') {
      const a = v[0] * Math.PI / 180, c = Math.cos(a), si = Math.sin(a), x = v[1] || 0, y = v[2] || 0;
      n = [c, si, -si, c, x - c * x + si * y, y - si * x - c * y];
    } else if (name === 'skewX') n = [1, 0, Math.tan(v[0] * Math.PI / 180), 1, 0, 0];
    else if (name === 'skewY') n = [1, Math.tan(v[0] * Math.PI / 180), 0, 1, 0, 0];
    if (n && n.every(Number.isFinite)) m = compose(m, n);
  }
  return m;
}

/** A small XML reader: → { tag, attrs, kids, text }. */
export function parseXml(text) {
  const root = { tag: '#root', attrs: {}, kids: [], text: '' };
  const stack = [root];
  const src = String(text).replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?[^>]*>/gi, '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (a, b) => b.replace(/</g, ' '));
  const re = /<(\/)?([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/)?>|([^<]+)|</g;
  const unescape = (s) => s.replace(/&(lt|gt|quot|apos|amp);/g, (a, k) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[k]);
  for (const m of src.matchAll(re)) {
    const top = stack[stack.length - 1];
    if (m[5] !== undefined) { top.text += m[5]; continue; }
    if (!m[2]) continue;
    const tag = m[2].replace(/^svg:/, '');
    if (m[1]) { const k = stack.map((n) => n.tag).lastIndexOf(tag); if (k > 0) stack.length = k; continue; }
    const attrs = {};
    for (const a of m[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = unescape(a[2] ?? a[3]);
    const node = { tag, attrs, kids: [], text: '' };
    top.kids.push(node);
    if (!m[4] && stack.length < 200) stack.push(node);
  }
  return root;
}

const MM_PER = { '': 25.4 / 96, px: 25.4 / 96, mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6 };
const len = (s) => { const m = /^\s*([\d.eE+-]+)\s*(px|mm|cm|in|pt|pc)?\s*$/.exec(s ?? ''); return m ? +m[1] * MM_PER[m[2] || ''] : null; };
const decls = (s) => Object.fromEntries(String(s ?? '').split(';').map((d) => d.split(':').map((x) => x.trim())).filter((d) => d.length === 2));
const PROPS = ['fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'display', 'visibility', 'color'];

/**
 * SVG text → { shapes: [{ subs, fill, gradient?: {type, c1, c2, angle, stops}, stroke, width (mm), opacity }],
 * size: {w, h} (mm), skipped: {tag: n} }. Coordinates in millimetres, the page's lower-left at 0,0.
 */
export function readSvg(text) {
  const doc = parseXml(text);
  const svg = doc.kids.find((n) => n.tag === 'svg');
  if (!svg) throw new Error('not an SVG file');
  const vb = (svg.attrs.viewBox || '').trim().split(/[\s,]+/).map(Number);
  const hasVb = vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0;
  const W = len(svg.attrs.width) ?? (hasVb ? vb[2] * MM_PER.px : 300 * MM_PER.px);
  const H = len(svg.attrs.height) ?? (hasVb ? vb[3] * MM_PER.px : 150 * MM_PER.px);
  const k = hasVb ? Math.min(W / vb[2], H / vb[3]) : MM_PER.px;
  const root = compose([1, 0, 0, -1, 0, H], hasVb ? [k, 0, 0, k, -vb[0] * k, -vb[1] * k] : [k, 0, 0, k, 0, 0]);

  const ids = new Map(), rules = new Map();
  const index = (n) => {
    if (n.attrs.id) ids.set(n.attrs.id, n);
    if (n.tag === 'style') for (const m of n.text.matchAll(/([^{}]+)\{([^}]*)\}/g)) for (const sel of m[1].split(',')) rules.set(sel.trim(), { ...rules.get(sel.trim()), ...decls(m[2]) });
    n.kids.forEach(index);
  };
  index(svg);
  const styleOf = (n, inherited) => {
    const own = {};
    for (const p of PROPS) if (n.attrs[p] !== undefined) own[p] = n.attrs[p];
    Object.assign(own, rules.get(n.tag));
    for (const c of (n.attrs.class || '').split(/\s+/)) if (c) Object.assign(own, rules.get('.' + c));
    if (n.attrs.id) Object.assign(own, rules.get('#' + n.attrs.id));
    Object.assign(own, decls(n.attrs.style));
    const out = { ...inherited };
    for (const [p, v] of Object.entries(own)) if (v !== 'inherit') out[p] = v;
    out.opacity = (inherited.opacity ?? 1) * (own.opacity !== undefined ? +own.opacity : 1);
    return out;
  };
  const gradient = (id, m) => {
    const n = ids.get(id);
    if (!n || !/Gradient$/.test(n.tag)) return null;
    const radial = n.tag === 'radialGradient', a = n.attrs;
    let stops = n.kids.filter((s) => s.tag === 'stop');
    for (let hop = 0, ref = n; !stops.length && hop < 8; hop++) {
      ref = ids.get((ref.attrs.href || ref.attrs['xlink:href'] || '').slice(1));
      if (!ref) break;
      stops = ref.kids.filter((s) => s.tag === 'stop');
    }
    if (!stops.length) return null;
    const color = (s) => parseColor(decls(s.attrs.style)['stop-color'] ?? s.attrs['stop-color'] ?? 'black') || '#000000';
    const frac = (v, d) => (v === undefined ? d : String(v).endsWith('%') ? parseFloat(v) / 100 : +v);
    let angle = 0;
    if (!radial) {
      const g = compose(m, parseTransform(a.gradientTransform));
      const v = P(frac(a.x2, 1) - frac(a.x1, 0), frac(a.y2, 0) - frac(a.y1, 0));
      angle = Math.atan2(g[1] * v.x + g[3] * v.y, g[0] * v.x + g[2] * v.y);
    }
    return { type: radial ? 'radial' : 'linear', c1: color(stops[0]), c2: color(stops[stops.length - 1]), angle, stops: stops.length };
  };

  const shapes = [], skipped = {};
  const n0 = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
  const visit = (n, matrix, inherited, depth) => {
    if (depth > 40 || shapes.length > 20000) return;
    const a = n.attrs;
    const m = a.transform ? compose(matrix, parseTransform(a.transform)) : matrix;
    const st = styleOf(n, inherited);
    if (st.display === 'none') return;
    let subs = null;
    switch (n.tag) {
      case 'svg': case 'g': case 'a': case 'switch': n.kids.forEach((c) => visit(c, m, st, depth + 1)); return;
      case 'defs': case 'style': case 'title': case 'desc': case 'metadata': case 'linearGradient': case 'radialGradient': case 'symbol': case 'marker': return;
      case 'use': {
        const ref = ids.get((a.href || a['xlink:href'] || '').slice(1));
        if (ref) visit(ref, compose(m, [1, 0, 0, 1, n0(a.x), n0(a.y)]), st, depth + 1);
        return;
      }
      case 'path': subs = parsePathData(a.d); break;
      case 'rect': if (n0(a.width) > 0 && n0(a.height) > 0) subs = [rect(n0(a.x), n0(a.y), n0(a.x) + n0(a.width), n0(a.y) + n0(a.height), n0(a.rx ?? a.ry))]; break;
      case 'circle': if (n0(a.r) > 0) subs = [ellipse(n0(a.cx), n0(a.cy), n0(a.r), n0(a.r))]; break;
      case 'ellipse': if (n0(a.rx) > 0 && n0(a.ry) > 0) subs = [ellipse(n0(a.cx), n0(a.cy), n0(a.rx), n0(a.ry))]; break;
      case 'line': subs = [polyline([P(n0(a.x1), n0(a.y1)), P(n0(a.x2), n0(a.y2))], false)]; break;
      case 'polyline': case 'polygon': {
        const v = (a.points || '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite), pts = [];
        for (let i = 0; i + 1 < v.length; i += 2) pts.push(P(v[i], v[i + 1]));
        if (pts.length > 1) subs = [polyline(pts, n.tag === 'polygon')];
        break;
      }
      default: skipped[n.tag] = (skipped[n.tag] || 0) + 1; return;
    }
    if (!subs || !subs.length || st.visibility === 'hidden') return;
    const paint = (v) => (v === 'currentColor' ? parseColor(st.color) || '#000000' : parseColor(v) || 'none');
    const url = /url\(\s*["']?#([^"')]+)/.exec(st.fill || '');
    const grad = url && n.tag !== 'line' ? gradient(url[1], m) : null;
    const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    shapes.push({
      subs: subs.map((s) => transform(s, m)),
      fill: n.tag === 'line' ? 'none' : grad ? grad.c1 : url ? 'none' : paint(st.fill ?? 'black'),
      ...(grad ? { gradient: grad } : {}),
      stroke: paint(st.stroke ?? 'none'),
      width: n0(st['stroke-width'] ?? 1) * scale,
      opacity: Math.max(0, Math.min(1, st.opacity * (st['fill-opacity'] !== undefined ? +st['fill-opacity'] : 1))),
    });
  };
  visit(svg, root, {}, 0);
  return { shapes, size: { w: W, h: H }, skipped };
}

const f = (v) => +v.toFixed(4);
export function pathData(subs, flip = 0) {
  const q = (p) => f(p.x) + ' ' + f(flip - p.y);
  return subs.map((s) => 'M' + q(s.pts[0]) + segsOf(s).map((g) => 'C' + q(g[1]) + ' ' + q(g[2]) + ' ' + q(g[3])).join('') + (s.closed ? 'Z' : '')).join('');
}
/** Shapes (drawing units, y up; width in mm) → SVG text. `mm` = millimetres per drawing unit. */
export function writeSvg(shapes, mm = 1) {
  const all = shapes.flatMap((s) => s.subs);
  const b = all.length ? bbox(all) : { x0: 0, y0: 0, y1: 1, w: 1, h: 1 };
  const w = b.w || 1, h = b.h || 1, flip = b.y1 + b.y0, defs = [];
  const body = shapes.map((s, i) => {
    let fill = s.fill || 'none';
    if (s.gradient) {
      const g = s.gradient, id = 'g' + i, stops = `<stop offset="0" stop-color="${g.c1}"/><stop offset="1" stop-color="${g.c2}"/>`;
      if (g.type === 'radial') defs.push(`<radialGradient id="${id}">${stops}</radialGradient>`);
      else {
        const c = Math.cos(g.angle), si = -Math.sin(g.angle), bs = bbox(s.subs), half = (Math.abs(c) * bs.w + Math.abs(si) * bs.h) / 2, cy = flip - bs.cy;
        defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f(bs.cx - c * half)}" y1="${f(cy - si * half)}" x2="${f(bs.cx + c * half)}" y2="${f(cy + si * half)}">${stops}</linearGradient>`);
      }
      fill = `url(#${id})`;
    }
    const stroke = s.stroke && s.stroke !== 'none' ? ` stroke="${s.stroke}" stroke-width="${f((s.width || 0.25) / mm)}"` : '';
    const op = s.opacity < 1 ? ` opacity="${f(s.opacity)}"` : '';
    return `  <path d="${pathData(s.subs, flip)}" fill="${fill}" fill-rule="evenodd"${stroke}${op}/>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${f(w * mm)}mm" height="${f(h * mm)}mm" viewBox="${f(b.x0)} ${f(b.y0)} ${f(w)} ${f(h)}">\n${defs.length ? `  <defs>${defs.join('')}</defs>\n` : ''}${body.join('\n')}\n</svg>\n`;
}
