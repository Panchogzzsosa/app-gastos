// Hoja de detalle de un movimiento: editar, dividir, historial, origen y aviso crudo, ahorro, transferencia, eliminar.
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet } from '../ui/sheet.js';
import { createChipRow } from '../ui/chip.js';
import { createAmountField } from '../ui/amount-field.js';
import { createSwitch } from '../ui/switch.js';
import { formatMXN } from '../core/money.js';
import { SOURCE_LABEL, STATUS_LABEL, KIND_LABEL, INCOME_TYPE_LABEL, dateTimeLabel, merchantLabel } from '../app/lib.js';
import { textField, selectField, toast, failToast, confirmSheet, guarded } from './kit.js';

const section = (title, ...kids) => h('section', { class: 'section' }, h('div', { class: 'section-h' }, h('h3', { class: 't-label' }, title)), ...kids);

export async function openMovementDetail(app, id, { onChanged } = {}) {
  const svc = app.services;
  let d;
  try { d = await svc.getMovementDetail(id); } catch { return failToast(null, 'No se pudo abrir el movimiento.'); }
  if (!d) return toast('Ese movimiento ya no existe.', 'error');
  const m = d.movement;
  const changed = async () => { if (onChanged) await onChanged(); else await app.refresh(); };
  let sheet;
  const done = async (msg, extra) => { sheet.close('done'); toast(msg, 'info', extra); await changed(); };

  const editable = m.status !== 'reversed';
  const isExpenseLike = m.kind === 'expense' || m.kind === 'refund';

  // --- encabezado
  const head = h('div', null,
    h('p', { class: 'review-merchant' }, merchantLabel(m)),
    h('p', { class: 'review-amount' }, `${m.direction === 'in' ? '+' : '−'}${formatMXN(m.amount_cents)}`),
    h('p', { class: 't-small' }, `${d.when} · ${d.account ? d.account.name : 'Sin cuenta'}`),
    h('p', { class: 't-small' }, `${KIND_LABEL[m.kind] || m.kind}${m.income_type ? ` · ${INCOME_TYPE_LABEL[m.income_type] || m.income_type}` : ''} · ${STATUS_LABEL[m.status] || m.status}${m.is_saving ? ' · Ahorro' : ''}`));
  const reasons = d.openReasons.length ? h('div', { class: 'review-reason' }, icon('alert'), h('p', null, 'Está en la cola de revisión. Resuélvelo desde Revisión o confirma editando.')) : null;

  // --- edición
  const merchant = textField({ label: 'Comercio', value: m.merchant_norm || m.merchant_raw || '' });
  const notes = textField({ label: 'Notas', value: m.notes || '' });
  const accountSel = selectField({ label: 'Cuenta', value: m.account_id ?? '', options: [{ value: '', label: 'Sin cuenta' }, ...d.accounts.map((a) => ({ value: a.id, label: a.name }))] });
  const amount = createAmountField({ valueCents: m.amount_cents, label: 'Importe' });
  let categoryId = m.category_id;
  const cats = createChipRow({ items: d.expenseCategories, selectedId: categoryId, label: 'Categoría', wrap: true, onChange: (v) => { categoryId = v; } });
  const tagsText = textField({ label: 'Etiquetas (separadas por coma)', value: m.tags.map((t) => t.name).join(', ') });
  const saveBtn = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Guardar cambios');
  guarded(saveBtn, async () => {
    try {
      const ch = { merchant: merchant.get(), notes: notes.get(), accountId: accountSel.get() === '' ? null : Number(accountSel.get()) };
      if (isExpenseLike && !m.has_splits) ch.categoryId = categoryId ?? null;
      if (!m.has_splits && amount.getCents() != null) ch.amountCents = amount.getCents();
      const r = await svc.editMovement(id, ch);
      await svc.setTags(id, tagsText.get().split(','));
      await done('Guardado', r.suggestion ? {
        durationMs: 8000, actionLabel: 'Crear regla',
        onAction: async () => { try { await svc.createLearnedRule(r.suggestion); toast(`Regla creada: ${r.suggestion.match.merchantEquals} → ${r.suggestion.categoryName}`); } catch (e) { failToast(e); } },
      } : undefined);
    } catch (e) { failToast(e); }
  });
  const edit = editable ? section('Editar', h('div', { class: 'stack' }, merchant.el, isExpenseLike && !m.has_splits ? h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Categoría'), cats.el) : null,
    !m.has_splits ? amount.el : null, notes.el, tagsText.el, accountSel.el, saveBtn)) : null;

  // --- acciones
  const actions = [];
  if (editable) {
    if (m.kind === 'expense' && !m.has_splits) actions.push(h('button', { class: 'btn', type: 'button', onclick: () => splitEditor() }, 'Dividir en partes'));
    if (m.has_splits) actions.push(h('button', { class: 'btn', type: 'button', onclick: async () => { try { await svc.unsplitMovement(id); await done('División quitada'); } catch (e) { failToast(e); } } }, 'Quitar división'));
    if (m.kind === 'expense' || m.kind === 'transfer' || m.kind === 'card_payment') {
      const sw = createSwitch({ label: 'Cuenta como ahorro', hint: 'Sale del gasto del mes y suma a lo ahorrado', checked: !!m.is_saving, onChange: async (v) => { try { await svc.editMovement(id, { isSaving: v }); toast(v ? 'Marcado como ahorro' : 'Ya no cuenta como ahorro'); await changed(); } catch (e) { failToast(e); } } });
      actions.push(sw.el);
    }
    if (m.kind !== 'transfer' && m.kind !== 'card_payment' && m.kind !== 'adjustment') actions.push(h('button', { class: 'btn', type: 'button', onclick: () => transferEditor() }, 'Es transferencia propia'));
    actions.push(h('button', { class: 'btn btn--danger', type: 'button', onclick: () => askDelete() }, 'Eliminar'));
  } else {
    actions.push(h('button', { class: 'btn btn--primary', type: 'button', onclick: async () => { try { await svc.restore({ items: [{ id, prevStatus: 'confirmed' }], reviewIds: [] }); await done('Movimiento restaurado'); } catch (e) { failToast(e); } } }, 'Restaurar'));
  }

  function askDelete() {
    sheet.close('delete');
    confirmSheet({
      title: 'Eliminar movimiento', message: `¿Eliminar «${merchantLabel(m)}» por ${formatMXN(m.amount_cents)}? Podrás deshacerlo.`,
      onConfirm: async () => {
        try {
          const undo = await svc.softDelete(id);
          toast('Movimiento eliminado', 'info', { actionLabel: 'Deshacer', onAction: async () => { try { await svc.restore(undo); await changed(); } catch (e) { failToast(e); } } });
          await changed();
        } catch (e) { failToast(e); }
      },
    });
  }
  function transferEditor() {
    const other = selectField({ label: m.direction === 'out' ? 'Cuenta que recibió el dinero' : 'Cuenta de la que salió', value: '', options: [{ value: '', label: 'No la registro' }, ...d.accounts.filter((a) => a.id !== m.account_id).map((a) => ({ value: a.id, label: a.name }))] });
    const s2 = openSheet({
      title: 'Transferencia propia', detent: 'half',
      content: h('div', { class: 'stack' }, h('p', null, 'No cuenta como gasto ni ingreso. Si eliges la otra cuenta, se crea la pata contraria.'), other.el,
        h('button', { class: 'btn btn--primary btn--block', type: 'button', onclick: async () => {
          try { await svc.markOwnTransfer(id, { otherAccountId: other.get() === '' ? null : Number(other.get()) }); s2.close('done'); toast('Marcado como transferencia propia'); await changed(); } catch (e) { failToast(e); }
        } }, 'Confirmar')),
    });
  }
  function splitEditor() {
    const rows = [];
    const total = m.amount_cents;
    const remaining = h('p', { class: 't-small', 'aria-live': 'polite' });
    const box = h('div', { class: 'stack' });
    const sum = () => rows.reduce((t, r) => t + (r.amount.getCents() || 0), 0);
    const paint = () => { const left = total - sum(); remaining.textContent = left === 0 ? 'Las partes suman el total.' : `Faltan ${formatMXN(left)} por repartir.`; };
    const addRow = (cents) => {
      const amountF = createAmountField({ valueCents: cents, label: `Parte ${rows.length + 1}`, onChange: paint });
      const sel = selectField({ label: 'Categoría', value: '', options: [{ value: '', label: 'Sin categoría' }, ...d.splitCategories.map((c) => ({ value: c.id, label: c.name }))] });
      rows.push({ amount: amountF, sel });
      box.append(h('div', { class: 'stack' }, amountF.el, sel.el));
      paint();
    };
    addRow(Math.ceil(total / 2)); addRow(total - Math.ceil(total / 2));
    const s3 = openSheet({
      title: 'Dividir en partes', detent: 'full',
      content: h('div', { class: 'stack' }, h('p', null, `Total: ${formatMXN(total)}`), box, remaining,
        h('button', { class: 'btn', type: 'button', onclick: () => addRow(Math.max(0, total - sum())) }, 'Agregar parte'),
        h('button', { class: 'btn btn--primary btn--block', type: 'button', onclick: async () => {
          try {
            const parts = rows.map((r) => ({ category_id: r.sel.get() === '' ? null : Number(r.sel.get()), amount_cents: r.amount.getCents() || 0 }));
            if (parts.some((p) => p.amount_cents <= 0)) throw new RangeError('Cada parte debe tener un importe mayor a cero.');
            if (sum() !== total) throw new RangeError(`Las partes deben sumar ${formatMXN(total)}.`);
            await svc.splitMovement(id, parts); s3.close('done'); toast('Movimiento dividido'); await changed();
          } catch (e) { failToast(e); }
        } }, 'Guardar división')),
    });
  }

  // --- origen, aviso crudo e historial
  const origin = section('Origen', h('p', null, SOURCE_LABEL[m.source] || m.source),
    m.parser_id ? h('p', { class: 't-small' }, `Lector: ${m.parser_id} v${m.parser_version ?? '?'}${m.confidence != null ? ` · confianza ${Math.round(m.confidence * 100)} %` : ''}`) : null,
    ...d.sources.map((r) => h('div', { class: 'notice' },
      h('p', { class: 't-small' }, `Aviso original · ${dateTimeLabel(r.post_time)}`),
      r.title ? h('p', { class: 'mv-name' }, r.title) : null,
      r.text ? h('p', null, r.text) : null,
      r.big_text && r.big_text !== r.text ? h('p', { class: 't-small' }, r.big_text) : null)),
    ...d.legs.map((l) => h('p', { class: 't-small' }, `Pata enlazada: ${l.accountName} · ${l.direction === 'in' ? '+' : '−'}${formatMXN(l.amountCents)}`)));
  const hist = section('Historial de cambios', d.history.length ? h('ul', { class: 'mv-list' }, d.history.map((x) => h('li', { class: 't-small' }, x.text))) : h('p', { class: 't-small' }, 'Sin cambios registrados.'));

  const body = h('div', { class: 'stack' }, head, reasons, edit, section('Acciones', h('div', { class: 'stack' }, ...actions)), origin, hist);
  sheet = openSheet({ title: 'Detalle del movimiento', content: body, detent: 'full' });
  return sheet;
}
