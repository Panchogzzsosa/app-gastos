// Asistente local a pantalla completa: historial de la sesión, preguntas sugeridas y cita de la consulta usada.
// Solo lee tus datos; no usa internet, no inventa cifras y no ejecuta operaciones.
import { h } from '../ui/dom.js';
import { announce } from '../ui/a11y.js';
import { backLink, pageHead, note } from './insights-ui.js';
import { textField, guarded } from './kit.js';

// Historial por sesión (vive mientras la app esté abierta; no se guarda en disco).
const sessions = new WeakMap();

export function asistenteView(app) {
  return {
    title: 'Asistente', tab: 'inicio',
    render() {
      const history = sessions.get(app) ?? sessions.set(app, []).get(app);
      const log = h('ol', { class: 'ins-chat', 'aria-label': 'Conversación', 'aria-live': 'polite' });
      const suggestionsBox = h('div', { class: 'ins-stack' });
      const q = textField({ label: 'Tu pregunta', placeholder: '¿Cuánto gasté en comida este mes?', maxlength: 300 });
      const ask = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Preguntar');
      let alive = true;

      const chip = (text) => h('button', { class: 'chip', type: 'button', onclick: () => { q.set(text); run(text); } }, text);
      const turnEl = (t) => {
        const li = h('li', { class: 'ins-turn' }, h('p', { class: 'ins-q' }, h('span', { class: 'sr-only' }, 'Tú: '), t.question));
        const a = h('div', { class: 'ins-a' }, h('span', { class: 'sr-only' }, 'Asistente: '), h('p', null, t.answer));
        if (t.citation && t.citation.length) a.append(h('details', { class: 'ins-cite' }, h('summary', null, 'Consulta usada'), h('ul', null, t.citation.map((l) => h('li', null, l)))));
        if (t.suggestions && t.suggestions.length) a.append(h('div', { class: 'ins-chips' }, t.suggestions.map(chip)));
        li.append(a);
        return li;
      };
      const paint = () => { log.replaceChildren(...history.map(turnEl)); };
      async function run(text) {
        const question = String(text || '').trim();
        if (!question) { announce('Escribe una pregunta.'); return; }
        let turn;
        try {
          const r = await app.insights.ask(question, { now: app.now() });
          turn = { question, answer: r.answer, citation: r.citation, suggestions: r.understood ? null : r.suggestions };
        } catch { turn = { question, answer: 'No pude responder esa pregunta. Tus datos siguen intactos.', citation: [], suggestions: null }; }
        if (!alive) return;
        history.push(turn); paint(); q.set('');
        log.lastElementChild?.scrollIntoView?.({ block: 'nearest' });
        announce(turn.answer);
      }
      guarded(ask, () => run(q.get()));
      q.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ask.click(); } });

      app.insights.suggestions().forEach((t) => suggestionsBox.append(chip(t)));
      paint();
      const el = h('div', { class: 'ins-assistant' }, backLink('#/inicio', 'Inicio'), pageHead('Asistente', 'Responde con los datos de este teléfono. Sin internet; nunca inventa cifras ni cambia nada.'),
        log, h('div', { class: 'ins-ask' }, q.el, ask),
        h('section', { class: 'section' }, h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, 'Prueba con')), h('div', { class: 'ins-chips ins-chips--wrap' }, ...suggestionsBox.childNodes)),
        history.length ? note('El historial vive solo mientras la app está abierta.') : null);
      return { el, destroy: () => { alive = false; } };
    },
  };
}
