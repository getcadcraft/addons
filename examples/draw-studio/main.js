/* SPDX-License-Identifier: Apache-2.0 */
/** Draw Studio: a vector drawing workflow for CadCraft paper space. Commands start with DS. */
import { makeCore } from './lib/core.js';
import { drawCommands } from './lib/draw-commands.js';
import { editCommands, readColor } from './lib/edit-commands.js';
import { files } from './lib/files.js';
import { panels } from './lib/panels.js';

export function activate(api) {
  const core = makeCore(api);
  const add = (name, aliases, fn, help, extra = {}) => api.commands.add(name, aliases, fn, { ...extra, help: () => help });
  drawCommands(core, add);
  editCommands(core, add);
  files(core);
  panels(core);

  const tool = (id, icon, command, label, title) => ({ id, icon, command, label, title });
  api.toolbar.group({ id: 'ds-draw', label: api.t('group.draw'), tools: [
    tool('ds-pick', 'bi-cursor', 'DSPICK', api.t('tool.pick'), api.t('pick.help')),
    tool('ds-text', 'bi-type', 'DSTEXT', api.t('tool.text'), api.t('text.help')),
    tool('ds-shape', 'bi-bezier2', 'DSSHAPE', api.t('tool.shape'), api.t('node.help')),
    tool('ds-bezier', 'bi-vector-pen', 'DSBEZIER', api.t('tool.bezier'), api.t('bezier.help')),
    tool('ds-freehand', 'bi-pencil', 'DSFREEHAND', api.t('tool.freehand'), api.t('freehand.help')),
    tool('ds-rect', 'bi-square', 'DSRECT', api.t('tool.rect'), api.t('rect.help')),
    tool('ds-ellipse', 'bi-circle', 'DSELLIPSE', api.t('tool.ellipse'), api.t('ellipse.help')),
    tool('ds-poly', 'bi-pentagon', 'DSPOLY', api.t('tool.poly'), api.t('poly.help')),
    tool('ds-star', 'bi-star', 'DSSTAR', api.t('tool.star'), api.t('star.help')),
  ] });
  api.toolbar.group({ id: 'ds-shaping', label: api.t('group.shaping'), tools: [
    tool('ds-weld', 'bi-union', 'DSWELD', api.t('tool.weld'), api.t('weld.help')),
    tool('ds-trim', 'bi-subtract', 'DSTRIM', api.t('tool.trim'), api.t('trim.help')),
    tool('ds-intersect', 'bi-intersect', 'DSINTERSECT', api.t('tool.intersect'), api.t('intersect.help')),
    tool('ds-clip', 'bi-bounding-box', 'DSCLIP', api.t('tool.clip'), api.t('clip.help')),
    tool('ds-contour', 'bi-record-circle', 'DSCONTOUR', api.t('tool.contour'), api.t('contour.help')),
    tool('ds-blend', 'bi-layers', 'DSBLEND', api.t('tool.blend'), api.t('blend.help')),
    tool('ds-gradient', 'bi-paint-bucket', 'DSGRADIENT', api.t('tool.gradient'), api.t('gradient.help')),
  ] });
  for (const [command, label] of [['DSMINUS', api.t('tool.minus')], ['DSCOMBINE', api.t('tool.combine')], ['DSBREAKAPART', api.t('tool.breakapart')], ['DSEXTRACT', api.t('tool.extract')],
    ['DSFILL', api.t('tool.fill')], ['DSOUTLINE', api.t('tool.outline')], ['DSTRANSPARENCY', api.t('tool.transparency')], ['DSCURVES', api.t('tool.curves')],
    ['DSREPEAT', api.t('tool.repeat')], ['DSPAGE', api.t('tool.page')], ['DSPAGEFRAME', api.t('tool.frame')]]) api.toolbar.menuItem({ group: 'ds-shaping', command, label });

  const data = (e) => api.objects.dataOf(e);
  const set = (e, patch) => {
    try { return api.objects.update(e, { ...data(e), ...patch }); } catch (err) {
      if (!/limit is/.test(String(err?.message))) throw err;
      api.print(api.t('err.too_big'));
      return e;
    }
  };
  const color = (v, dflt) => (v === null || v === undefined || v === '' ? null : readColor(v) ?? dflt);
  api.props.section({
    key: api.addon.id,
    label: api.t('props.section'),
    types: ['insert'],
    defs: (ents) => (ents.length && ents.every(core.isShape) ? [
      { key: 'fill', kind: 'color', label: api.t('props.fill'), get: (e) => data(e).f?.c ?? data(e).f?.c1 ?? null, set: (e, v) => { const c = color(v, data(e).f?.c); return set(e, { f: c ? { c } : null }); } },
      { key: 'outline', kind: 'color', label: api.t('props.outline'), get: (e) => data(e).s?.c ?? null, set: (e, v) => { const c = color(v, data(e).s?.c); return set(e, { s: c ? { c, w: data(e).s?.w || 0 } : null }); } },
      { key: 'width', kind: 'num', label: api.t('props.width'), get: (e) => data(e).s?.w ?? 0, set: (e, v) => set(e, { s: { c: data(e).s?.c || '#000000', w: Math.max(0, Number(v) || 0) } }) },
      { key: 'transparency', kind: 'int', label: api.t('props.transparency'), min: 0, get: (e) => data(e).t || 0, set: (e, v) => set(e, { t: Math.max(0, Math.min(90, Math.round(Number(v) || 0))) }) },
    ] : []),
  });
}
