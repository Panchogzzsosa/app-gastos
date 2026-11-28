// Asistente local: lista cerrada de intenciones; cada respuesta cita la consulta que la produjo.
import { h, clear } from '../ui/dom.js';
import { openSheet } from '../ui/sheet.js';
import { dateTimeLabel } from '../app/lib.js';
import { textField, failToast, guarded } from './kit.js';
import { SUGGESTIONS } from '../ledger/assistant.js';

/** Texto de la consulta citada (sin inventar: solo lo que devuelve answerQuestion). */
export function describeQuery(q) {
  if (!q) return null;
  const parts = [`intención ${q.intent}`];
  if (q.fn) parts.push(`función ${q.fn}`);
  if (q.range) parts.push(`del ${dateTimeLabel(q.range.start)} al ${dateTimeLabel(q.range.end - 1)}`);
  return `Consulta: ${parts.join(' · ')}`;
}

export function openAssistant(app) {
  const out = h('div', { class: 'stack', 'aria-live': 'polite' });
  const q = textField({ label: 'Pregunta', placeholder: '¿Cuánto gasté en comida este mes?' });
  const ask = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Preguntar');
  async function run(text) {
    try {
      const r = await app.services.ask(text, { now: app.now() });
      clear(out);
      out.append(h('p', null, r.answer));
      if (r.suggestions) out.append(h('ul', { class: 'stack' }, r.suggestions.map((t) => h('li', null, h('button', { class: 'link-btn', type: 'button', onclick: () => { q.set(t); run(t); } }, t)))));
      const cite = describeQuery(r.queryUsed);
      if (cite) out.append(h('p', { class: 't-small' }, cite));
    } catch (e) { failToast(e, 'No pude responder esa pregunta.'); }
  }
  guarded(ask, () => run(q.get()));
  q.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ask.click(); } });
  return openSheet({
    title: 'Asistente', detent: 'full',
    content: h('div', { class: 'stack' }, h('p', { class: 't-small' }, 'Responde con tus datos de este teléfono. No usa internet y nunca inventa cifras.'), q.el, ask, out,
      h('p', { class: 't-label' }, 'Prueba con'),
      h('ul', { class: 'stack' }, SUGGESTIONS.map((t) => h('li', null, h('button', { class: 'link-btn', type: 'button', onclick: () => { q.set(t); run(t); } }, t))))),
  });
}
