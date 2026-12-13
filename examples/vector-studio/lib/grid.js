/* SPDX-License-Identifier: Apache-2.0 */
// A compact icon grid for a side panel. CadCraft itself marks a button that carries data-cmd as pressed while that command runs.
const CSS = '.ao-grid{margin:0 0 4px}.ao-grid small{display:block;opacity:.75;margin:4px 0 2px}'
  + '.ao-grid div{display:flex;flex-wrap:wrap;gap:3px}'
  + '.ao-grid button{width:30px;height:28px;padding:0;font-size:15px;line-height:1;background:transparent;color:inherit;border:1px solid rgba(128,128,128,.5);border-radius:4px}'
  + '.ao-grid button:hover{border-color:currentColor}'
  + '.ao-grid button[aria-pressed="true"]{background:var(--bs-primary,#0d6efd);border-color:var(--bs-primary,#0d6efd);color:#fff}';

/** groups: [[caption, [[command, icon, label, help]]]] → the node put into el (remove it on switch-off). */
export function iconGrid(api, el, groups) {
  const d = el.ownerDocument;
  const make = (tag, props) => Object.assign(d.createElement(tag), props);
  const box = make('div', { className: 'ao-grid' });
  box.append(make('style', { textContent: CSS }));
  for (const [caption, tools] of groups) {
    const row = make('div', {});
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', caption);
    for (const [command, icon, label, help] of tools) {
      const b = make('button', { type: 'button', title: help && help !== label ? label + ': ' + help : label });
      b.setAttribute('aria-label', label);
      b.setAttribute('data-cmd', command);
      b.setAttribute('aria-pressed', 'false');
      const i = make('i', { className: 'bi ' + icon });
      i.setAttribute('aria-hidden', 'true');
      b.append(i);
      b.addEventListener('click', () => { api.commands.run(command)?.catch?.(() => {}); });
      row.append(b);
    }
    box.append(make('small', { textContent: caption }), row);
  }
  el.append(box);
  return box;
}
