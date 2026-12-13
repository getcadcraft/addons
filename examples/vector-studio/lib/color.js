/* SPDX-License-Identifier: Apache-2.0 */
const NAMES = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', lime: '#00ff00', blue: '#0000ff', yellow: '#ffff00', cyan: '#00ffff', magenta: '#ff00ff', orange: '#ffa500', purple: '#800080', gray: '#808080', grey: '#808080', silver: '#c0c0c0', navy: '#000080', teal: '#008080', maroon: '#800000', olive: '#808000', pink: '#ffc0cb', brown: '#a52a2a' };
const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
/** '#rrggbb', 'none', or null when the text is not a colour. */
export function parseColor(text) {
  const s = String(text ?? '').trim().toLowerCase();
  if (s === 'none' || s === 'transparent') return 'none';
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return '#' + [...s.slice(1)].map((c) => c + c).join('');
  if (Object.hasOwn(NAMES, s)) return NAMES[s];
  const m = /^(?:rgba?\()?\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)/.exec(s);
  if (m) return '#' + m.slice(1).map((v) => hex2(v.endsWith('%') ? parseFloat(v) * 2.55 : +v)).join('');
  return null;
}
export const DEFAULT_SWATCHES = ['#000000', '#ffffff', '#808080', '#d7263d', '#f46036', '#f9c80e', '#2e933c', '#1b998b', '#1c77c3', '#2e294e', '#8f3985', '#a4633a'];
