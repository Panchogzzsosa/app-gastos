// DEMOSTRACIÓN: todos los datos de este archivo son de ejemplo, no reales.
import { h } from './dom.js';
import { createRouter } from './router.js';
import { createHeroAmount } from './hero-amount.js';
import { createProgressBar } from './progress.js';
import { createMovementRow, createDayGroup } from './movement-row.js';
import { createCategoryChip, createChipRow } from './chip.js';
import { createBottomNav } from './nav.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import { createEmptyState, createSkeleton, createErrorBand } from './states.js';
import { createReviewCard } from './review-card.js';
import { createCategoryBars, createDailyBars, createTrendLine } from './charts.js';
import { createMonthPicker } from './month-picker.js';
import { createSwitch } from './switch.js';
import { createAmountField } from './amount-field.js';
import { renderInicio } from './inicio-screen.js';
import { applyPrefs, prefersReducedMotion, _resetSeen } from './motion.js';

const DEMO = {
  year: 2026, month: 11, budgetCents: 2200000, spentCents: 1358000, daysTotal: 30, dayOfMonth: 21,
  committedCents: 206900, incomeInCents: 1800000, incomeExpectedCents: 3000000,
  todaySubtotalCents: -41200,
  todayRows: [
    { id: 'd1', merchant: 'Oxxo', category: { name: 'Despensa', colorIndex: 2 }, account: 'BBVA débito', amountCents: 8600, type: 'gasto', status: 'normal' },
    { id: 'd2', merchant: 'Uber', category: { name: 'Transporte', colorIndex: 1 }, account: 'Nu', amountCents: 12600, type: 'gasto', status: 'normal' },
    { id: 'd3', merchant: 'Cafebrería', account: 'Nu crédito', amountCents: 20000, type: 'gasto', status: 'sin_categoria' },
  ],
  uncategorized: { count: 4, cents: 124000 }, toReview: 2,
  upcoming: [{ label: 'Netflix', when: 'mañana', cents: 21900 }, { label: 'Tarjeta Nu', when: 'vie 29', cents: 185000 }],
};
const CATS = [
  { id: 'des', label: 'Despensa', colorIndex: 2 }, { id: 'com', label: 'Comida', colorIndex: 3 },
  { id: 'tra', label: 'Transporte', colorIndex: 1 }, { id: 'caf', label: 'Cafés', colorIndex: 5 }, { id: 'otr', label: 'Otra…', colorIndex: 8 },
];
const sec = (title, ...kids) => h('section', { class: 'sg-block' }, h('h2', { class: 't-title' }, title), ...kids);

function swatches() {
  const names = ['bg', 'bg-raised', 'surface', 'text', 'text-2', 'text-3', 'marca', 'ingreso', 'ahorro', 'atencion', 'alerta', 'cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'cat-6', 'cat-7', 'cat-8'];
  return h('div', { class: 'sg-swatches' }, names.map((n) => h('div', { class: 'sg-swatch', 'data-t': n }, h('i'), `--${n}`)));
}

function guide() {
  const root = h('div', null, h('h1', { class: 't-title' }, 'Guía de estilo'),
    h('p', { class: 't-small' }, 'Tinta sobre vidrio ahumado. Todo lo que ves aquí usa datos de demostración.'));
  root.append(sec('Color', swatches()));
  root.append(sec('Tipografía',
    h('p', { class: 'hero-amount' }, '$8,420', h('span', { class: 'dec' }, '.50')),
    h('p', { class: 't-title' }, 'Título de pantalla (Fraunces 500)'),
    h('p', { class: 't-label' }, 'Encabezado de sección'),
    h('p', null, 'Cuerpo en Geist 400. Cifras tabulares: 1,111.11 / 8,888.88'),
    h('p', { class: 't-small' }, 'Secundario 14px · ¿Cuánto te queda, mamá? ñandú áéíóú')));
  root.append(sec('Botones',
    h('div', { class: 'sg-row' },
      h('button', { class: 'btn btn--primary', type: 'button' }, 'Guardar'),
      h('button', { class: 'btn', type: 'button' }, 'Editar'),
      h('button', { class: 'btn btn--ghost', type: 'button' }, 'Cancelar'),
      h('button', { class: 'btn btn--danger', type: 'button' }, 'Eliminar'))));
  const hero = createHeroAmount({ cents: 842050 });
  const heroPending = createHeroAmount({ cents: null });
  root.append(sec('Cifra grande animada', hero.el,
    h('div', { class: 'sg-row' },
      h('button', { class: 'btn', type: 'button', onclick: () => { hero.set(hero.get() - 18000); hero.flashDelta(-18000); } }, 'Registrar gasto de $180'),
      h('button', { class: 'btn', type: 'button', onclick: () => hero.set(842050) }, 'Restablecer')),
    h('p', { class: 't-small' }, 'Estado de carga:'), heroPending.el));
  const pb = createProgressBar({ value: 0.62, marker: 0.7, label: 'Demo: avance' });
  root.append(sec('Barra de progreso',
    pb.el,
    h('div', { class: 'sg-row' },
      h('button', { class: 'btn', type: 'button', onclick: () => pb.set(0.45, 0.7) }, 'Por debajo del plan'),
      h('button', { class: 'btn', type: 'button', onclick: () => pb.set(0.85, 0.7) }, 'Sobre el plan'),
      h('button', { class: 'btn', type: 'button', onclick: () => pb.set(1.2, 0.7) }, 'Excedido'))));
  root.append(sec('Filas de movimiento',
    createDayGroup({ label: 'Hoy', subtotalCents: -41200, rows: [
      { id: 'a', merchant: 'Oxxo', category: { name: 'Despensa', colorIndex: 2 }, account: 'BBVA débito', time: '14:32', amountCents: 8600, type: 'gasto', status: 'normal', onSelect: () => showToast({ message: 'Fila tocada (demo)' }) },
      { id: 'b', merchant: 'Cafebrería', account: 'Nu crédito', amountCents: 20000, type: 'gasto', status: 'sin_categoria' },
      { id: 'c', merchant: 'Cargo desconocido', category: { name: 'Otros', colorIndex: 8 }, account: 'Nu', amountCents: 55000, type: 'gasto', status: 'dudoso' },
      { id: 'd', merchant: 'Depósito pendiente', category: { name: 'Ingresos', colorIndex: 2 }, amountCents: 150000, type: 'ingreso', status: 'pendiente' },
    ] }),
    createDayGroup({ label: 'Ayer', subtotalCents: -33000, rows: [
      { id: 'e', merchant: 'Sueldo quincena', category: { name: 'Sueldo', colorIndex: 2 }, account: 'BBVA débito', amountCents: 1800000, type: 'ingreso', status: 'normal' },
    ] })));
  root.append(sec('Chips',
    h('div', { class: 'sg-row' }, createCategoryChip({ label: 'Despensa', colorIndex: 2, selected: true }), createCategoryChip({ label: 'Comida', colorIndex: 3 })),
    createChipRow({ items: CATS, selectedId: 'des' }).el));
  root.append(sec('Gráficos',
    createCategoryBars({ title: 'Demo: gasto por categoría', items: [
      { id: 1, label: 'Despensa', valueCents: 540000, colorIndex: 2 }, { id: 2, label: 'Transporte', valueCents: 310000, colorIndex: 1 },
      { id: 3, label: 'Comida', valueCents: 270000, colorIndex: 3 }, { id: 4, label: 'Suscripciones', valueCents: 98000, colorIndex: 4 }], onSelect: () => {} }).el,
    createDailyBars({ title: 'Demo: gasto diario', days: Array.from({ length: 21 }, (_, i) => ({ label: `${i + 1}`, cents: [0, 8000, 12000, 56000, 9000, 14000, 30000][i % 7] + i * 700 })), todayIndex: 20, paceCents: 93500 }).el,
    createTrendLine({ title: 'Demo: tendencia 6 meses', points: [['jun', 1900000], ['jul', 2100000], ['ago', 1750000], ['sep', 2300000], ['oct', 2050000], ['nov', 1358000]].map(([label, cents]) => ({ label, cents })) }).el));
  const mp = createMonthPicker({ year: 2026, month: 11, max: { year: 2026, month: 12 } });
  const sw = createSwitch({ label: 'Efectos reducidos', hint: 'Sin vidrio, fondo opaco', onChange: (v) => applyPrefs({ noGlass: v }) });
  const amt = createAmountField({ valueCents: 123456 });
  root.append(sec('Selector de mes', mp.el), sec('Switch', sw.el, createSwitch({ label: 'Avisar de cargos duplicados', checked: true }).el),
    sec('Campo de monto', amt.el));
  root.append(sec('Estados',
    createEmptyState({ message: 'Aún no hay movimientos este mes.', actionLabel: 'Agregar el primero' }),
    createSkeleton({ kind: 'hero' }), createSkeleton({ kind: 'rows', count: 2 }),
    h('div', { class: 'sg-row' }, createErrorBand({ message: 'No se pudo leer la captura. Tus datos siguen aquí.', onAction: () => {} }))));
  const reviewBtn = h('button', { class: 'btn', type: 'button', onclick: () => {
    const card = createReviewCard({ merchant: 'Cafebrería', amountCents: 20000, meta: 'Hoy 14:32 · Nu crédito', reason: 'Se parece a un cargo de hace 2 h: ¿duplicado?',
      categories: CATS, suggestedId: 'caf', position: { index: 1, total: 3 },
      onConfirm: () => { s.close(); showToast({ message: 'Guardado', actionLabel: 'Deshacer' }); }, onEdit: () => {}, onDuplicate: () => s.close(), onCreateRule: () => {} });
    const s = openSheet({ title: 'Revisar', content: card.el, detent: 'half' });
  } }, 'Abrir revisión');
  root.append(sec('Sheets y avisos',
    h('div', { class: 'sg-row' },
      h('button', { class: 'btn', type: 'button', onclick: () => {
        const f = createAmountField({ autofocus: true });
        openSheet({ title: 'Nuevo movimiento', detent: 'half', content: h('div', { class: 'stack' }, f.el, createChipRow({ items: CATS }).el, h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Guardar')) });
      } }, 'Abrir captura'),
      reviewBtn,
      h('button', { class: 'btn', type: 'button', onclick: () => showToast({ message: 'Guardado', actionLabel: 'Deshacer' }) }, 'Toast con deshacer'),
      h('button', { class: 'btn', type: 'button', onclick: () => showToast({ message: 'No se pudo guardar', kind: 'error' }) }, 'Toast de error'))));
  root.append(h('div', { class: 'sg-fill' }, 'Contenido de relleno para ver el vidrio de la navegación al desplazar.'));
  return root;
}

const routes = {
  '/guia': { title: 'Guía de estilo', tab: 'inicio', render: () => ({ el: guide() }) },
  '/inicio': { title: 'Inicio (demo)', tab: 'inicio', render: () => ({ el: renderInicio(DEMO, { onReview: () => showToast({ message: 'Abriría la cola de revisión' }), onSelectMovement: () => {} }).el }) },
  '/movimientos': { title: 'Movimientos (demo)', tab: 'movimientos', render: () => ({ el: h('div', null, h('h1', { class: 't-title' }, 'Movimientos'), createEmptyState({ message: 'Vista de ejemplo para probar la transición.' })) }) },
  '/movimientos/:id': { title: 'Detalle (demo)', tab: 'movimientos', render: (ctx) => ({ el: h('div', null, h('h1', { class: 't-title' }, `Detalle ${ctx.params.id}`), h('a', { class: 'link-btn', href: '#/movimientos' }, 'Volver')) }) },
  '/presupuestos': { title: 'Presupuestos (demo)', tab: 'presupuestos', render: () => ({ el: h('div', null, h('h1', { class: 't-title' }, 'Presupuestos'), createEmptyState({ message: 'Vista de ejemplo.' })) }) },
};

function controls() {
  const mk = (label, on) => { const b = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false' }, label); b.addEventListener('click', () => { const v = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(v)); on(v); }); return b; };
  return h('div', { class: 'sg-bar', role: 'group', 'aria-label': 'Controles de la guía' },
    h('a', { class: 'chip', href: '#/guia' }, 'Guía'), h('a', { class: 'chip', href: '#/inicio' }, 'Inicio (demo)'), h('a', { class: 'chip', href: '#/movimientos/42' }, 'Ruta hija'),
    mk('Movimiento reducido', (v) => { applyPrefs({ reduceMotion: v }); _resetSeen(); }),
    mk('Sin vidrio', (v) => applyPrefs({ noGlass: v })),
    mk('Tema claro', (v) => applyPrefs({ theme: v ? 'light' : 'dark' })),
    mk('Fuente 130%', (v) => applyPrefs({ fontScale: v ? 1.3 : 1 })),
    mk('Fuente 200%', (v) => applyPrefs({ fontScale: v ? 2 : 1 })));
}

const host = document.getElementById('app');
document.querySelector('main').before(controls());
const nav = createBottomNav({
  active: 'inicio',
  onCapture: () => { nav.setCaptureOpen(true); const f = createAmountField({ autofocus: true }); openSheet({ title: 'Nuevo movimiento', detent: 'half', content: h('div', null, f.el), onClose: () => nav.setCaptureOpen(false) }); },
  onMore: () => openSheet({ title: 'Más', detent: 'partial', content: h('ul', { class: 'mv-list' }, ['Cuentas y tarjetas', 'Suscripciones', 'Metas', 'Deudas', 'Reportes', 'Calendario', 'Asistente', 'Ajustes'].map((t) => h('li', null, h('a', { class: 'mv', href: '#/guia' }, h('span', { class: 'mv-name' }, t))))) }),
  moreBadge: true,
});
document.body.appendChild(nav.el);
const router = createRouter({ outlet: host, routes, notFound: '/inicio', appName: 'Gastos', onChange: (ctx) => nav.setActive(ctx.route.tab) });
router.start();
if (prefersReducedMotion()) document.documentElement.setAttribute('data-reduce-motion', '');
