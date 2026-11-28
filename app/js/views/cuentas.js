// Cuentas: lista con saldos calculados, detalle, alias, conciliación de saldo y archivado.
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet } from '../ui/sheet.js';
import { createAmountField } from '../ui/amount-field.js';
import { createDayGroup } from '../ui/movement-row.js';
import { createEmptyState } from '../ui/states.js';
import { createSwitch } from '../ui/switch.js';
import { formatMXN } from '../core/money.js';
import { ACCOUNT_KIND_LABEL } from '../app/lib.js';
import { asyncView, textField, selectField, toast, failToast, confirmSheet, guarded } from './kit.js';

const KIND_OPTIONS = ['debit', 'checking', 'savings', 'credit', 'cash', 'investment', 'other'].map((k) => ({ value: k, label: ACCOUNT_KIND_LABEL[k] }));

/** Hoja para crear una cuenta nueva. */
export function openAccountForm(app, { onSaved } = {}) {
  const name = textField({ label: 'Nombre', placeholder: 'Ej. BBVA débito' });
  const kind = selectField({ label: 'Tipo', value: 'debit', options: KIND_OPTIONS, onChange: () => paint() });
  const bank = textField({ label: 'Banco (opcional)', placeholder: 'bbva' });
  const last4 = textField({ label: 'Últimos 4 dígitos', inputmode: 'numeric', maxlength: 6, placeholder: '1428' });
  const card = textField({ label: 'Últimos 4 de la tarjeta, si son otros', inputmode: 'numeric', maxlength: 6 });
  const balance = createAmountField({ label: 'Saldo actual' });
  const credit = h('div', { class: 'stack' });
  const limit = createAmountField({ label: 'Límite de crédito' });
  const cut = textField({ label: 'Día de corte (1-31)', inputmode: 'numeric', maxlength: 2 });
  const due = textField({ label: 'Día límite de pago (1-31)', inputmode: 'numeric', maxlength: 2 });
  function paint() {
    credit.textContent = '';
    balance.el.querySelector('label').textContent = kind.get() === 'credit' ? 'Lo que debes hoy' : 'Saldo actual';
    if (kind.get() === 'credit') credit.append(limit.el, cut.el, due.el);
  }
  paint();
  const save = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Crear cuenta');
  let s;
  guarded(save, async () => {
    try {
      const day = (t) => (t.get().trim() ? Number(t.get()) : null);
      const r = await app.services.createAccount({
        name: name.get(), kind: kind.get(), bank: bank.get().trim() || null, last4: last4.get(), extraLast4: card.get().trim() ? [card.get()] : [],
        balanceCents: balance.getCents() ?? 0, creditLimitCents: limit.getCents(), statementDay: day(cut), paymentDueDay: day(due),
      }, { now: app.now() });
      s.close('saved');
      toast(r.reassigned.assigned ? `Cuenta creada · ${r.reassigned.assigned} movimiento${r.reassigned.assigned === 1 ? '' : 's'} asignado${r.reassigned.assigned === 1 ? '' : 's'}` : 'Cuenta creada');
      if (onSaved) await onSaved(r.account); else await app.refresh();
    } catch (e) { failToast(e, 'No se pudo crear la cuenta. Revisa los datos.'); }
  });
  s = openSheet({ title: 'Nueva cuenta', detent: 'full', content: h('div', { class: 'stack' }, name.el, kind.el, bank.el, last4.el, card.el, balance.el, credit, save) });
}

export function cuentasView(app) {
  return {
    title: 'Cuentas', tab: 'inicio',
    render() {
      let showArchived = false;
      const v = asyncView({
        load: () => app.services.loadAccounts({ includeArchived: showArchived }),
        build: (d, reload) => {
          const root = h('div', null, h('h1', { class: 't-title' }, 'Cuentas y tarjetas'),
            h('p', null, `Disponible: ${formatMXN(d.totals.disponibleCents)}`),
            d.totals.ahorroCents ? h('p', { class: 't-small' }, `En ahorro: ${formatMXN(d.totals.ahorroCents)}`) : null,
            d.totals.deudaCents ? h('p', { class: 't-small' }, `Deuda en tarjetas: ${formatMXN(d.totals.deudaCents)}`) : null);
          if (!d.accounts.length) root.append(createEmptyState({ message: 'Todavía no tienes cuentas.' }));
          root.append(h('ul', { class: 'mv-list' }, d.accounts.map((a) => h('li', null, h('a', { class: 'mv pressable', href: `#/cuentas/${a.id}` },
            h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, a.name),
              h('span', { class: 'mv-meta' }, h('span', null, a.kindLabel), a.last4 ? h('span', null, `· *${a.last4}`) : null, a.archived ? h('span', { class: 'tag' }, 'Archivada') : null)),
            h('span', { class: 'mv-amt' }, formatMXN(a.balance_cents)))))));
          root.append(h('div', { class: 'stack' },
            h('button', { class: 'btn btn--primary btn--block', type: 'button', onclick: () => openAccountForm(app, { onSaved: reload }) }, icon('plus', { size: 'sm' }), 'Agregar cuenta'),
            createSwitch({ label: 'Mostrar archivadas', checked: showArchived, onChange: (on) => { showArchived = on; reload(); } }).el));
          return root;
        },
      });
      return { el: v.el, destroy: v.destroy };
    },
  };
}

export function cuentaDetalleView(app) {
  return {
    title: 'Cuenta', tab: 'inicio',
    render(ctx) {
      const id = Number(ctx.params.id);
      const svc = app.services;
      const v = asyncView({
        load: () => svc.loadAccountDetail(id, { now: app.now() }),
        build: (d, reload) => {
          if (!d) return createEmptyState({ message: 'Esa cuenta no existe.', actionLabel: 'Ver cuentas', onAction: () => app.go('#/cuentas') });
          const a = d.account;
          const isCredit = a.kind === 'credit';
          const root = h('div', null,
            h('a', { class: 'link-btn', href: '#/cuentas' }, icon('chevronLeft', { size: 'sm' }), 'Cuentas'),
            h('h1', { class: 't-title' }, a.name),
            h('p', { class: 'review-amount' }, formatMXN(a.balance_cents)),
            h('p', { class: 't-small' }, `${a.kindLabel}${a.last4 ? ` · *${a.last4}` : ''}${a.archived ? ' · Archivada' : ''}`),
            isCredit && a.credit_limit_cents ? h('p', { class: 't-small' }, `Límite ${formatMXN(a.credit_limit_cents)} · usado ${formatMXN(Math.max(0, -a.balance_cents))}${a.statement_day ? ` · corte día ${a.statement_day}` : ''}${a.payment_due_day ? ` · pago día ${a.payment_due_day}` : ''}` ) : null);

          // alias
          const alias = h('section', { class: 'section' }, h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, 'Dígitos con los que aparece')),
            d.aliases.length ? h('ul', { class: 'mv-list' }, d.aliases.map((al) => h('li', { class: 'mv' },
              h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, `*${al.last4}`), h('span', { class: 'mv-meta' }, al.label || 'Alias')),
              h('button', { class: 'link-btn', type: 'button', 'aria-label': `Quitar alias ${al.last4}`, onclick: async () => { try { await svc.removeAlias(al.id); await reload(); } catch (e) { failToast(e); } } }, 'Quitar'))))
              : h('p', { class: 't-small' }, 'Sin alias. Agrega los últimos dígitos de la tarjeta si son distintos a los de la cuenta.'));
          const aliasInput = textField({ label: 'Nuevos dígitos', inputmode: 'numeric', maxlength: 6, placeholder: '5678' });
          const addBtn = h('button', { class: 'btn', type: 'button' }, 'Agregar alias');
          guarded(addBtn, async () => {
            try {
              if (!aliasInput.get().trim()) throw new RangeError('Escribe los dígitos.');
              const r = await svc.addAlias(id, aliasInput.get());
              toast(r.reassigned.assigned ? `Alias agregado · ${r.reassigned.assigned} movimiento(s) asignado(s)` : 'Alias agregado');
              await reload();
            } catch (e) { failToast(e, 'No se pudo agregar el alias.'); }
          });
          alias.append(aliasInput.el, addBtn);

          // movimientos
          const mv = h('section', { class: 'section' }, h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, 'Movimientos recientes'), h('span', { class: 'sub' }, `${d.total} en total`)));
          if (!d.groups.length) mv.append(createEmptyState({ message: 'Esta cuenta aún no tiene movimientos.' }));
          for (const g of d.groups) mv.append(createDayGroup({ label: g.label, subtotalCents: g.subtotalCents, rows: g.rows.map((r) => ({ ...r, onSelect: (mid) => app.openDetail(mid, { onChanged: reload }) })) }));

          const acts = h('div', { class: 'stack' },
            h('button', { class: 'btn', type: 'button', onclick: () => reconcileSheet(a, reload) }, 'Conciliar saldo'),
            h('button', { class: 'btn', type: 'button', onclick: () => editSheet(a, reload) }, 'Editar cuenta'),
            a.archived
              ? h('button', { class: 'btn', type: 'button', onclick: async () => { try { await svc.archiveAccount(id, false); toast('Cuenta restaurada'); await reload(); } catch (e) { failToast(e); } } }, 'Restaurar cuenta')
              : h('button', { class: 'btn btn--danger', type: 'button', onclick: () => confirmSheet({ title: 'Archivar cuenta', message: `¿Archivar «${a.name}»? Sus movimientos se conservan y puedes restaurarla.`, confirmLabel: 'Archivar', onConfirm: async () => { try { await svc.archiveAccount(id, true); toast('Cuenta archivada'); app.go('#/cuentas'); } catch (e) { failToast(e); } } }) }, 'Archivar cuenta'));
          root.append(acts, alias, mv);
          return root;
        },
      });
      return { el: v.el, destroy: v.destroy };

      function reconcileSheet(a, reload) {
        const credit = a.kind === 'credit';
        const real = createAmountField({ label: credit ? 'Lo que debes según el banco' : 'Saldo real según el banco', autofocus: true });
        const preview = h('p', { class: 't-small', 'aria-live': 'polite' }, `La app calcula ${formatMXN(a.balance_cents)}.`);
        real.input.addEventListener('input', () => {
          const c = real.getCents();
          if (c == null) { preview.textContent = `La app calcula ${formatMXN(a.balance_cents)}.`; return; }
          const diff = (credit ? -c : c) - a.balance_cents;
          preview.textContent = diff === 0 ? 'Coincide: no hace falta ajuste.' : `Diferencia: ${diff > 0 ? '+' : '−'}${formatMXN(Math.abs(diff))}. Se creará un ajuste que no cuenta como gasto.`;
        });
        const btn = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Conciliar');
        let s;
        guarded(btn, async () => {
          try {
            const c = real.getCents();
            if (c == null) throw new RangeError('Escribe el saldo real.');
            const r = await svc.reconcile(id, credit ? -c : c, { now: app.now() });
            s.close('done');
            toast(r.adjusted ? `Ajuste de ${formatMXN(Math.abs(r.diffCents))} creado` : 'El saldo ya coincidía');
            await reload();
          } catch (e) { failToast(e); }
        });
        s = openSheet({ title: 'Conciliar saldo', detent: 'half', content: h('div', { class: 'stack' }, real.el, preview, btn) });
      }
      function editSheet(a, reload) {
        const name = textField({ label: 'Nombre', value: a.name });
        const last4 = textField({ label: 'Últimos 4 dígitos', value: a.last4 || '', inputmode: 'numeric', maxlength: 6 });
        const limit = createAmountField({ label: 'Límite de crédito', valueCents: a.credit_limit_cents ?? null });
        const cut = textField({ label: 'Día de corte', value: a.statement_day ?? '', inputmode: 'numeric', maxlength: 2 });
        const due = textField({ label: 'Día límite de pago', value: a.payment_due_day ?? '', inputmode: 'numeric', maxlength: 2 });
        const btn = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Guardar');
        let s;
        guarded(btn, async () => {
          try {
            const day = (t) => (String(t.get()).trim() ? Number(t.get()) : null);
            const f = { name: name.get().trim(), last4: last4.get().trim() || null };
            if (!f.name) throw new RangeError('El nombre no puede quedar vacío.');
            if (a.kind === 'credit') Object.assign(f, { credit_limit_cents: limit.getCents(), statement_day: day(cut), payment_due_day: day(due) });
            await svc.saveAccount(id, f); s.close('done'); toast('Cuenta actualizada'); await reload();
          } catch (e) { failToast(e, 'No se pudo guardar. Revisa los datos.'); }
        });
        s = openSheet({ title: 'Editar cuenta', detent: 'full', content: h('div', { class: 'stack' }, name.el, last4.el, a.kind === 'credit' ? h('div', { class: 'stack' }, limit.el, cut.el, due.el) : null, btn) });
      }
    },
  };
}
