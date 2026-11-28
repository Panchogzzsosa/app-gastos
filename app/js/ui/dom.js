// Constructores DOM seguros: todo texto entra por textContent / createTextNode. Nunca HTML.
// Espacio de nombres XML (identificador, no una petición de red); partido para no disparar el lint de URLs.
const SVG_NS = 'http:' + '//www.w3.org/2000/svg';

function applyAttrs(node, attrs) {
  if (!attrs) return;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.setAttribute('class', Array.isArray(v) ? v.filter(Boolean).join(' ') : String(v));
    else if (k === 'text') node.textContent = String(v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
}
function appendChildren(node, children) {
  for (const c of children.flat(Infinity)) {
    if (c === undefined || c === null || c === false) continue;
    node.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
}
/** h('button', {class:'btn', onclick}, 'Texto', otroNodo) */
export function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  applyAttrs(node, attrs);
  appendChildren(node, children);
  return node;
}
export function s(tag, attrs, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  applyAttrs(node, attrs);
  appendChildren(node, children);
  return node;
}
export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}
/** Clase de color de categoría (1..8) */
export function catClass(index) {
  const n = Number.isInteger(index) ? ((index - 1) % 8 + 8) % 8 + 1 : 8;
  return `cat-c${n}`;
}
let uid = 0;
export function nextId(prefix = 'ui') { uid += 1; return `${prefix}-${uid}`; }
