// Captura rápida (hoja desde "+"): importe primero, tipo, cuenta, categoría, nota y fecha.
import { h, clear } from '../ui/dom.js';
import { openSheet } from '../ui/sheet.js';
import { createAmountField } from '../ui/amount-field.js';
import { createChipRow } from '../ui/chip.js';
import { createSwitch } from '../ui/switch.js';
import { dateInputValue, dateFromInput } from '../app/lib.js';
import { textField, selectField, segmented, toast, failToast, guarded } from './kit.js';

export async function openCapture(app, { onSaved } = {}) {
  const svc = app.services;
  let o;
  try { o = await svc.captureOptions(); } catch { return failToast(null, 'No se pudo abrir la captura.'); }
  if (!o.accounts.length) { toast('Primero crea una cuenta.', 'error'); return app.go('#/cuentas'); }
  let type = 'expense';
  let categoryId = null;
  let incomeType = 'salary';
  const now = app.now();

  const amount = createAmountField({ autofocus: true, label: 'Importe' });
  const kind = segmented({ label: 'Tipo de movimiento', items: [{ id: 'expense', label: 'Gasto' }, { id: 'income', label: 'Ingreso' }, { id: 'transfer', label: 'Transferencia' }], value: 'expense', onChange: (v) => { type = v; paint(); } });
  const note = textField({ label: 'Comercio o nota', placeholder: 'Ej. Tacos, Nómina' });
  const account = selectField({ label: 'Cuenta', value: o.defaultAccountId, options: o.accounts.map((a) => ({ value: a.id, label: a.name })) });
  const toAccount = selectField({ label: 'A la cuenta', value: (o.accounts.find((a) => a.id !== o.defaultAccountId) || o.accounts[0]).id, options: o.accounts.map((a) => ({ value: a.id, label: a.name })) });
  const date = textField({ label: 'Fecha', type: 'date', value: dateInputValue(now) });
  const saving = createSwitch({ label: 'Es ahorro', hint: 'Cuenta como dinero ahorrado, no como gasto' });
  const extra = h('div', { class: 'stack' });
  const save = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Guardar');

  function paint() {
    clear(extra);
    account.el.querySelector('label').textContent = type === 'transfer' ? 'De la cuenta' : 'Cuenta';
    if (type === 'expense') {
      const chips = createChipRow({ items: o.expenseCategories, selectedId: categoryId, label: 'Categoría', onChange: (v) => { categoryId = v; } });
      extra.append(h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Categoría'), chips.el));
    } else if (type === 'income') {
      const chips = createChipRow({ items: o.incomeTypes, selectedId: incomeType, label: 'Tipo de ingreso', onChange: (v) => { incomeType = v; } });
      extra.append(h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Tipo de ingreso'), chips.el));
    } else {
      extra.append(toAccount.el, saving.el);
    }
  }
  paint();

  let sheet;
  guarded(save, async () => {
    try {
      const cents = amount.getCents();
      if (!cents) throw new RangeError('Escribe el importe.');
      const input = { type, amountCents: cents, accountId: Number(account.get()), text: note.get(), occurredAt: dateFromInput(date.get(), now), categoryId, incomeType, toAccountId: Number(toAccount.get()), isSaving: saving.get() };
      const created = await svc.createManual(input, { now });
      const ids = created.out ? [created.out.id] : [created.id];
      sheet.close('saved');
      toast('Guardado', 'info', { actionLabel: 'Deshacer', onAction: async () => { try { for (const id of ids) { await svc.softDelete(id); } await app.refresh(); } catch (e) { failToast(e); } } });
      if (onSaved) await onSaved(created); else await app.refresh();
    } catch (e) { failToast(e); }
  });

  sheet = openSheet({
    title: 'Nuevo movimiento', detent: 'full', onClose: () => app.nav && app.nav.setCaptureOpen(false),
    content: h('div', { class: 'stack' }, kind.el, amount.el, note.el, extra, account.el, date.el, save),
  });
  return sheet;
}
