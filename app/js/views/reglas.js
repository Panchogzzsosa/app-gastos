// Reglas de categorías: lista explicada, editar, activar/desactivar y eliminar.
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet } from '../ui/sheet.js';
import { createEmptyState } from '../ui/states.js';
import { createSwitch } from '../ui/switch.js';
import { asyncView, selectField, textField, toast, failToast, confirmSheet, guarded } from './kit.js';

export function reglasView(app) {
  return {
    title: 'Reglas', tab: 'inicio',
    render() {
      const svc = app.services;
      const v = asyncView({
        load: () => svc.listRules(),
        build: (d, reload) => {
          const root = h('div', null, h('a', { class: 'link-btn', href: '#/ajustes' }, icon('chevronLeft', { size: 'sm' }), 'Ajustes'),
            h('h1', { class: 't-title' }, 'Reglas'),
            h('p', { class: 't-small' }, 'Una regla clasifica sola los movimientos nuevos. Cada cambio queda en el historial del movimiento y puedes desactivarla cuando quieras.'));
          if (!d.rules.length) root.append(createEmptyState({ message: 'Aún no hay reglas. Se crean desde la revisión de un movimiento o tras corregir dos veces el mismo comercio.', actionLabel: 'Ir a revisión', onAction: () => app.go('#/revision') }));
          root.append(h('ul', { class: 'stack' }, d.rules.map((r) => {
            const sw = createSwitch({ label: r.sentence, hint: `${r.sourceLabel} · ${r.hits} aplicación${r.hits === 1 ? '' : 'es'}`, checked: !!r.enabled, onChange: async (on) => { try { await svc.setRuleEnabled(r.id, on); toast(on ? 'Regla activada' : 'Regla desactivada'); } catch (e) { failToast(e); } } });
            return h('li', { class: 'stack' }, sw.el, h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => edit(r, d, reload) }, icon('edit', { size: 'sm' }), 'Editar'));
          })));
          return root;
        },
      });
      return { el: v.el, destroy: v.destroy };

      function edit(r, d, reload) {
        const m = r.match;
        const hasMerchant = m.merchantEquals !== undefined || m.merchantContains !== undefined;
        const merchant = textField({ label: 'Comercio', value: m.merchantEquals ?? m.merchantContains ?? '' });
        const cat = selectField({ label: 'Categoría', value: r.action.setCategoryId ?? '', options: [{ value: '', label: 'Elige una' }, ...d.categories.map((c) => ({ value: c.id, label: c.name }))] });
        const save = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Guardar');
        let s;
        guarded(save, async () => {
          try {
            if (cat.get() === '') throw new RangeError('Elige una categoría.');
            await svc.updateRuleCategory(r.id, Number(cat.get()), hasMerchant ? merchant.get() : undefined);
            s.close('done'); toast('Regla actualizada'); await reload();
          } catch (e) { failToast(e); }
        });
        s = openSheet({
          title: 'Editar regla', detent: 'half',
          content: h('div', { class: 'stack' }, h('p', { class: 't-small' }, r.sentence), hasMerchant ? merchant.el : null, cat.el, save,
            h('button', { class: 'btn btn--danger', type: 'button', onclick: () => { s.close('delete'); confirmSheet({ title: 'Eliminar regla', message: 'Los movimientos ya clasificados no cambian.', onConfirm: async () => { try { await svc.deleteRule(r.id); toast('Regla eliminada'); await reload(); } catch (e) { failToast(e); } } }); } }, 'Eliminar regla')),
        });
      }
    },
  };
}
