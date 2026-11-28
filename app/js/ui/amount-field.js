import { h, nextId } from './dom.js';
import { sanitizeAmountText, groupAmountText, amountTextToCents } from './format.js';
import { formatMXN } from '../core/money.js';

/**
 * Campo de monto con teclado numérico (inputmode=decimal) y formato MXN al teclear.
 * createAmountField({valueCents?, label='Importe', onChange?(cents|null), autofocus?})
 * -> {el, input, getCents(), setCents(c), focus()}
 */
export function createAmountField({ valueCents = null, label = 'Importe', onChange, autofocus = false } = {}) {
  const id = nextId('amt');
  const input = h('input', { class: 'amount-input', id, type: 'text', inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'done', placeholder: '0.00', 'aria-describedby': `${id}-fmt` });
  const fmt = h('span', { class: 'sr-only', id: `${id}-fmt`, 'aria-live': 'polite' });
  const el = h('div', { class: 'field' }, h('label', { for: id }, label),
    h('div', { class: 'amount-field' }, h('span', { class: 'cur', 'aria-hidden': 'true' }, '$'), input), fmt);
  let cents = null;
  function apply(raw, fire) {
    const clean = sanitizeAmountText(raw);
    input.value = groupAmountText(clean);
    cents = amountTextToCents(clean);
    fmt.textContent = cents === null ? '' : formatMXN(cents);
    if (fire && onChange) onChange(cents);
  }
  input.addEventListener('input', () => apply(input.value, true));
  input.addEventListener('blur', () => { if (cents !== null) input.value = (cents / 100).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); });
  input.addEventListener('focus', () => { if (cents !== null) input.value = groupAmountText(sanitizeAmountText(String(cents / 100))); });
  if (valueCents !== null) { apply(String(valueCents / 100), false); input.value = (valueCents / 100).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  if (autofocus) queueMicrotask(() => input.focus());
  return { el, input, getCents: () => cents, setCents: (c) => apply(c === null ? '' : String(c / 100), false), focus: () => input.focus() };
}
