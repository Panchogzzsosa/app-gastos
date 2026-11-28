# 03 - Dirección visual y sistema de diseño

App personal de finanzas (México) · WebView Android (Xiaomi POCO X8 Pro) · HTML/CSS/JS vanilla · todo empaquetado (sin CDN).
Referencia revisada: Forja (`app-gym/app/style.css`): fondo `#101112`, acento coral `#ff634c`, Inter + Saira empaquetadas, sin `backdrop-filter`, radios chicos, bordes de 1px. Esta app debe sentirse de la misma familia (oscura, sobria, bordes finos), pero con identidad propia: más calma, más aire, cifras como protagonista y vidrio ahumado como único recurso decorativo.

---

## 1. Concepto visual y dirección artística

**Concepto: "Tinta sobre vidrio ahumado".** Un escritorio nocturno: fondo de tinta casi negra con un matiz azul-verdoso, y encima unas pocas láminas de vidrio ahumado donde vive lo importante. El dinero se lee como tipografía editorial (grande, serena, con cifras tabulares), no como "widget".

Principios:
1. **Un protagonista por pantalla.** En Inicio es la cifra "te quedan". Todo lo demás es secundario y no compite (sin rejilla de tarjetas iguales).
2. **Jerarquía por tipografía y espacio, no por cajas.** Las listas son filas con separador fino, no tarjetas. Solo lo que flota (nav, sheets, hero) es superficie.
3. **El vidrio significa "capa".** Translúcido solo cuando algo está por encima de contenido que se desplaza (nav inferior, sheets, cabecera pegajosa). Lo que está en el flujo es opaco.
4. **Color con significado.** Fondo y texto casi monocromos; el color aparece solo para estado (ingreso, ahorro, alerta) y para la barra de avance.
5. **Una sola luz.** Un resplandor radial muy tenue, estático, detrás del hero (no gradientes por toda la app). Da profundidad al vidrio sin costo ni "look de plantilla".
6. **Tono de voz:** español de México, directo, sin jerga ("Te quedan", "Hoy llevas", "Sin categoría").

Qué evitar (explícito): grids de KPI idénticos, gradientes multicolor, sombras >8% de opacidad, radios >20px, iconos en círculos de color, glow neón, emojis como iconografía principal.

---

## 2. Paleta (tokens, AA)

Base: tinta fría. Texto: marfil cálido (no blanco puro, reduce vibración sobre negro). Contrastes calculados sobre `--bg #0D0F12`:

| Token | Valor | Uso | Contraste aprox. |
|---|---|---|---|
| `--text` | #ECE8E0 | texto principal | ~15:1 |
| `--text-2` | #A8A49C | secundario | ~7.5:1 |
| `--text-3` | #7E7B75 | terciario/etiquetas (>=14px) | ~4.6:1 (AA) |
| `--ingreso` | #6FD0A2 | ingresos | ~10:1 |
| `--ahorro` | #8FB6F2 | ahorro/metas | ~8.5:1 |
| `--atencion` | #F2B04E | ritmo alto, por vencer | ~10:1 |
| `--alerta` | #F4806A | excedido, error | ~7:1 |
| `--marca` | #CBB98F | acento de marca (arena/latón), barra neutra | ~9.5:1 |

Reglas semánticas:
- **Gasto NO es rojo.** Gastar es lo normal; el gasto se muestra en `--text`. El rojo/coral (`--alerta`) se reserva para "excedido" o error. Esto evita una pantalla roja permanente.
- **Ingreso** jade con prefijo "+". **Gasto** con signo "−" (U+2212) en texto normal. Nunca depender solo del color: siempre signo y etiqueta.
- **Ahorro/metas** azul claro. **Atención** ámbar (ritmo > plan, vence pronto, sin categoría). **Alerta** coral (sobregiro, fallo de captura).
- Texto sobre fills de color: usar `--on-color #0D0F12`.
- Categorías: paleta de 8 tonos apagados (mismo croma/luminosidad) para chips y gráficos; el color de categoría solo aparece como punto de 8px o segmento de gráfico, el texto sigue siendo `--text`.

### Bloque de tokens CSS (copiar)

```css
:root{
  color-scheme: dark;

  /* superficies */
  --bg:        #0D0F12;
  --bg-raised: #14171C;   /* filas destacadas, inputs (opaco) */
  --surface:   #1A1E24;   /* cards/hero sin vidrio (fallback) */
  --line:      rgba(236,232,224,.08);
  --line-strong: rgba(236,232,224,.16);
  --glass:     rgba(26,30,36,.62);
  --glass-hi:  rgba(236,232,224,.07);   /* borde superior de luz */
  --scrim:     rgba(5,6,8,.55);

  /* texto */
  --text:   #ECE8E0;
  --text-2: #A8A49C;
  --text-3: #7E7B75;
  --on-color: #0D0F12;

  /* semánticos */
  --marca:    #CBB98F;
  --ingreso:  #6FD0A2;
  --ahorro:   #8FB6F2;
  --atencion: #F2B04E;
  --alerta:   #F4806A;
  --ingreso-bg:  rgba(111,208,162,.12);
  --ahorro-bg:   rgba(143,182,242,.12);
  --atencion-bg: rgba(242,176,78,.12);
  --alerta-bg:   rgba(244,128,106,.12);

  /* categorías (8, croma bajo) */
  --cat-1:#8FB6F2; --cat-2:#6FD0A2; --cat-3:#E3A16F; --cat-4:#B79CE8;
  --cat-5:#E58BA6; --cat-6:#7FCBD1; --cat-7:#D2C36F; --cat-8:#9AA3AF;

  /* tipografía */
  --f-ui: "Geist", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --f-display: "Fraunces", "Geist", Georgia, serif;
  --t-hero: clamp(3.25rem, 17vw, 4.5rem);   /* 52–72px */
  --t-title: 1.5rem;  --t-h: 1.125rem;  --t-body: 1rem;
  --t-small: .875rem; --t-micro: .75rem;
  --num: tabular-nums lining-nums;

  /* espacio (base 4) */
  --s1:4px; --s2:8px; --s3:12px; --s4:16px; --s5:24px; --s6:32px; --s7:48px; --s8:72px;
  --gutter: 20px;

  /* radios */
  --r-sm: 8px; --r-md: 14px; --r-lg: 20px; --r-pill: 999px;

  /* sombras (mínimas) */
  --shadow-sheet: 0 -8px 32px rgba(0,0,0,.35);
  --shadow-nav:   0 4px 16px rgba(0,0,0,.28);

  /* movimiento */
  --ease-out:  cubic-bezier(.22,1,.36,1);
  --ease-in:   cubic-bezier(.5,0,.75,0);
  --ease-io:   cubic-bezier(.65,0,.35,1);
  --d-fast:120ms; --d-base:200ms; --d-slow:320ms; --d-chart:700ms;

  /* safe areas */
  --sa-t: env(safe-area-inset-top, 0px);
  --sa-b: env(safe-area-inset-bottom, 0px);
  --sa-l: env(safe-area-inset-left, 0px);
  --sa-r: env(safe-area-inset-right, 0px);
  --nav-h: 64px;
}
@media (prefers-reduced-motion: reduce){
  :root{ --d-fast:0ms; --d-base:0ms; --d-slow:0ms; --d-chart:0ms; }
}
```

---

## 3. Sistema tipográfico

Fuentes OFL, empaquetadas en `assets/fonts/` como `woff2` variable, subset latín + latín-ext (acentos, ñ, ¿¡, €, −), con `font-display: swap`:
- **Geist** (OFL 1.1, Vercel): UI y cifras. Variable 100-900, tiene `tnum`. Alternativa equivalente: Inter (ya empaquetada en Forja, OFL), que reduce el peso total si se prefiere reutilizar.
- **Fraunces** (OFL, Undercase Type): solo para la cifra hero y títulos de pantalla; aporta el carácter editorial y premium. Usar eje `opsz` alto, `wght` 400-500, `SOFT` 0. Verificar al empaquetar que el subset conserve `tnum`; si no, la cifra hero usa Geist 300.
- Presupuesto de peso: Geist variable subset ≈ 40-60 KB, Fraunces subset ≈ 50-80 KB. Aceptable en local.

Escala (móvil 412px de ancho CSS aprox.):
| Rol | Tamaño | Peso/fuente | Notas |
|---|---|---|---|
| Hero (restante) | 52-72px | Fraunces 400, lh 1 | `letter-spacing:-.02em`, centavos en 40% de tamaño y `--text-2` |
| Título de pantalla | 24px | Fraunces 500 | lh 1.15 |
| Encabezado de sección | 12px MAYÚSC. | Geist 600, tracking .08em, `--text-3` | etiquetas pequeñas |
| Importe en fila | 16px | Geist 500 `tnum` | alineado a la derecha |
| Cuerpo | 16px | Geist 400, lh 1.5 | |
| Secundario | 14px | Geist 400 `--text-2` | |
| Micro | 12px | Geist 500 | mínimo legible |

Reglas de dinero: `font-variant-numeric: tabular-nums lining-nums` en cualquier cifra; formato `Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'})`; centavos atenuados solo en el hero y totales; los importes en filas siempre alineados a la derecha en una columna de ancho mínimo para que los dígitos cuadren verticalmente. Texto mínimo 12px; zoom del sistema respetado con `rem`.

---

## 4. Espaciado y rejilla

- Base de 4px; escala `--s1..--s8`. Gutter lateral 20px (+ safe areas).
- **Una columna** con ritmo vertical variable, no rejilla de tarjetas: secciones separadas por 32-48px; dentro de una sección, filas de 56-64px con separador `--line`.
- Máximo dos columnas, y solo para datos pareados (p. ej. "Gastado / Presupuesto"), nunca 2x2 de tarjetas iguales.
- Objetivos táctiles >= 48x48px (filas 56px, chips 36px de alto con área de toque extendida a 48 con padding/pseudo-elemento).
- Radios: filas 0 (separadores), chips pill, hero y sheets 20px, inputs 14px. Nada por encima de 20px.
- Zona del pulgar: acciones primarias (agregar movimiento, confirmar) en la mitad inferior; título y datos en la superior.

---

## 5. Componentes

**Navegación inferior (5 destinos):** Inicio · Movimientos · (+) Capturar · Presupuestos · Más. Barra flotante, no pegada a los bordes: `margin: 0 12px calc(8px + var(--sa-b))`, alto 64px, radio 20px, `--glass` + `backdrop-filter: blur(16px) saturate(1.2)`, borde 1px `--glass-hi` arriba y `--line` el resto. Ítem activo: icono y etiqueta en `--text`, un punto de 4px en `--marca` debajo (no pastilla rellena). Inactivos `--text-3`. Botón central "+" opaco `--marca` con icono `--on-color` (única pieza de color sólido de la nav). "Más" abre una hoja con el resto (Cuentas, Suscripciones, Metas, Deudas, Reportes, Calendario, Asistente, Ajustes). Etiquetas siempre visibles. Iconos SVG inline de trazo 1.75px, 24px.

**Hojas modales / bottom sheets:** entran desde abajo, radio superior 20px, asa de 36x4px, `--glass` con blur 20px (con fallback opaco `--surface`), `--shadow-sheet`, scrim `--scrim` (sin blur en el scrim). Alturas: parcial (~45%), media (~70%), completa. Cierre por arrastre del asa, toque en scrim y botón físico atrás (gestionar con `history.pushState` o puente nativo). El teclado: la hoja se ajusta con `visualViewport`. Contenido scrollable dentro, con el asa y el título fijos. Máximo un nivel de sheet apilado.

**Lista de movimientos:** agrupada por día con cabecera ("Hoy", "Ayer", "Mar 24 nov") y subtotal del día a la derecha en `--text-3`. Fila 60px: punto de categoría 8px · comercio (500) + línea secundaria "Categoría · Cuenta" (`--text-2` 14px) · importe a la derecha. Ingreso en `--ingreso` con "+". Sin avatar circular de color. Estados de fila: *dudoso* (marca ámbar de 2px a la izquierda + etiqueta "Revisar"), *sin categoría* (punto hueco + "Sin categoría" en `--atencion`), *pendiente de confirmar*. Deslizar: izquierda = categorizar, derecha = ignorar/eliminar con deshacer (nunca acción destructiva sin deshacer). Virtualizar o paginar >200 filas; `content-visibility:auto` en grupos de día.

**Chips de categoría:** pill 36px, borde 1px `--line-strong`, fondo transparente, punto de color 8px + texto 14px. Seleccionado: fondo `--glass-hi` y borde `--text-2`. En el selector de categoría de captura: scroll horizontal con snap, las 5 más usadas primero.

**Gráficos sin librerías (SVG/CSS a mano):**
- *Barra de avance del mes*: `<div>` de 6px con `transform: scaleX()` (origen izquierdo), no animar `width`. Marcador vertical fino del "día de hoy" sobre la barra (ritmo esperado) para que se vea si va adelante o atrás del plan. Color: `--marca`/neutral normal; `--atencion` si el gasto supera el ritmo; `--alerta` si excede el presupuesto.
- *Gasto diario*: barras SVG finas (ancho 6-8px, radio 2px), la barra de hoy resaltada, línea punteada de "ritmo diario permitido".
- *Por categoría*: barras horizontales ordenadas (preferibles a pastel/donut: más legibles y comparables); si se quiere un anillo, un solo donut simple con `stroke-dasharray`.
- *Tendencia/sparkline*: `<path>` con `stroke-dashoffset` para el trazo; sin áreas rellenas con gradiente (a lo sumo relleno plano al 8%).
- Todo con `role="img"` y `aria-label` resumido + tabla/lista accesible equivalente; sin tooltips flotantes: toque en un elemento = detalle en una línea fija bajo el gráfico.

---

## 6. Superficies y `backdrop-filter` en Chromium WebView/Android

**Receta de vidrio** (nav, sheets, cabecera pegajosa):
```css
.glass{
  background: var(--glass);
  border: 1px solid var(--line);
  border-top-color: var(--glass-hi);
}
@supports (backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)){
  .glass{ -webkit-backdrop-filter: blur(16px) saturate(1.2);
          backdrop-filter: blur(16px) saturate(1.2); }
}
.no-glass .glass{ background: var(--surface); } /* fallback / ahorro de energía */
```
Costo y límites:
- `backdrop-filter` obliga a la GPU a rasterizar lo que hay detrás y aplicar un desenfoque gaussiano por fotograma cuando el fondo cambia (scroll). El costo crece con **área x radio de blur x frecuencia de repintado**. En un SoC de gama alta como el del POCO X8 Pro es manejable, pero en WebView (sin el compositor "completo" de Chrome, y a veces con aceleración de hardware desactivada en la `WebView` si no se habilita) puede degradar a tirones o pantalla negra.
- **Presupuesto:** máximo **2 superficies con blur visibles a la vez** (nav + 1 sheet o cabecera). Nunca blur en filas de lista, tarjetas repetidas ni en cada elemento del hero. **Blur <= 20px**, nunca >24px. Áreas grandes (sheet a pantalla completa): reducir a blur 12px o pasar a fondo opaco.
- No animar `backdrop-filter` ni el `blur()` (animar solo `transform` y `opacity` de la capa). Al abrir un sheet, aplicar el blur ya fijo y animar la traslación.
- Evitar `backdrop-filter` sobre elementos con `will-change` innecesario o anidados dentro de otro elemento con filtro/opacidad (rompe el efecto o crea capas extra). El elemento con blur debe ser hermano, no hijo, del contenido que desenfoca.
- Alta opacidad del tinte (`--glass` ~62%) garantiza **legibilidad aunque falle el blur**: el diseño nunca depende del desenfoque para el contraste.
- **Fallbacks:** (1) `@supports` como arriba; (2) clase `.no-glass` en `<html>` que sustituye por `--surface` opaco: activar si el usuario lo elige en Ajustes ("Efectos reducidos"), si `prefers-reduced-transparency: reduce` coincide, si el modo ahorro de energía está activo (cuando el puente nativo lo informe) o si una medición de fps de las primeras interacciones baja de ~45 fps sostenidos; (3) en `WebView` verificar en dispositivo real `setLayerType`/aceleración por hardware activada.
- Resto de la app: superficies **opacas** (`--bg-raised`, `--surface`); la profundidad se logra con bordes de 1px, el borde superior más claro (simula luz) y el resplandor radial estático del hero (un `radial-gradient` en `body::before`, `position:fixed`, `opacity:.5`, sin animar).
- Probar con Chrome DevTools remoto (`chrome://inspect`) en el teléfono, con el panel Rendering > Frame rendering stats y Paint flashing.

---

## 7. Sistema de animaciones

Principio: **cada movimiento explica algo** (de dónde viene un panel, qué cambió, que una acción se guardó). Solo `transform` y `opacity` (compositor); nunca animar `width/height/top/left/box-shadow`.

| Propósito | Duración | Easing |
|---|---|---|
| Feedback de toque (press) | 120ms | `--ease-out`, escala .97 / opacidad .8 |
| Cambio de chip/toggle/filtro | 200ms | `--ease-out` |
| Entrada de sheet | 320ms | `--ease-out` (traslación Y 100% a 0) |
| Salida de sheet | 200ms | `--ease-in` |
| Transición entre vistas | 200ms salida + 280ms entrada | `--ease-io` |
| Gráficos que se construyen | 700ms, escalonado 30ms/elemento (máx. 400ms de retraso total) | `--ease-out` |
| Conteo de cifra (hero) | 600ms | `--ease-out` |

- **Entre vistas:** las pestañas de la nav al mismo nivel usan fundido corto + desplazamiento Y de 8px (no deslizamiento lateral, para no sugerir jerarquía falsa). Navegación hijo (Movimientos > Detalle) = deslizamiento horizontal 24px + fundido. Usar la View Transitions API si el WebView la soporta (Chromium >=111), con fallback a clases CSS.
- **Gráficos:** barras crecen con `scaleY` desde la base, la barra de avance con `scaleX`, los trazos con `stroke-dashoffset`. Solo se animan **la primera vez que aparecen en la sesión** o cuando cambia el dato (ahí la transición va del valor anterior al nuevo), no cada visita.
- **Cifra hero:** al guardar un gasto, el número "baja" con conteo corto de 600ms y un destello de color del delta (el "−$180" aparece 1s bajo la cifra y se desvanece). Funcional: confirma el efecto del gasto.
- **Microinteracciones:** botón "+" gira 45° al abrir la hoja de captura; check dibujado (`stroke-dashoffset`, 240ms) al guardar; fila nueva entra con fundido+altura vía `grid-template-rows 0fr>1fr`; "deshacer" en toast de 5s con barra de cuenta atrás por `scaleX`; háptica corta (`navigator.vibrate(10)`) en confirmar.
- **Carga:** esqueleto con pulso de opacidad .5-.9 (1.2s), no shimmer por gradiente.
- **`prefers-reduced-motion: reduce`:** durations a 0 (token `--d-*`), sin conteo de cifra (valor final directo), gráficos aparecen ya construidos, sin desplazamientos (solo cambios de opacidad instantáneos o 80ms), sin vibración animada. Ofrecer además interruptor propio "Reducir movimiento" en Ajustes (la preferencia del sistema Android a veces no llega al WebView).
- Presupuesto: nada que bloquee la interacción >320ms; las animaciones son interrumpibles (un toque cancela y salta al estado final).

---

## 8. Estados

- **Vacío:** una frase y una acción; sin ilustraciones. Ej. Movimientos: "Aún no hay movimientos este mes." + botón "Agregar el primero" / "Importar de notificaciones". Metas: línea que explica el valor ("Ponle nombre y fecha a lo que quieres juntar."). Icono lineal de 32px en `--text-3`.
- **Carga:** esqueletos con las mismas dimensiones que el contenido (sin saltos de layout); si <300ms no mostrar nada. El hero muestra "-- --" en `--text-3`, nunca "$0".
- **Error:** banda en línea (no modal) con `--alerta-bg`, borde izquierdo 2px `--alerta`, mensaje humano + una acción ("Reintentar", "Ver detalle"). Datos locales previos siguen visibles. Errores de captura van a "Salud de captura".
- **Confirmación:** toast inferior (encima de la nav) de 4-5s: "Guardado · Deshacer". Cifras y filas reaccionan (ver 7). Acciones destructivas: sheet de confirmación con el nombre del elemento y botón en `--alerta`; preferir "deshacer" sobre diálogos.
- **Revisión de movimiento dudoso** (captura automática con baja confianza, posible duplicado, comercio nuevo, importe atípico): fila con marca ámbar + etiqueta "Revisar". Al tocar abre una hoja con: importe y comercio editables, **por qué se marcó** en una línea ("Se parece a un cargo de hace 2 h: ¿duplicado?"), categoría sugerida con chips alternativos, y tres acciones: **Confirmar** (primaria), **Editar**, **Descartar**. Un contador "3 por revisar" en Inicio abre una cola que se recorre una a una (deslizar para avanzar). Las sugerencias de IA se rotulan "Sugerida" y nunca se aplican sin dejar rastro revertible.
- **Sin categoría:** aviso persistente pero no alarmante en Inicio ("4 gastos sin categoría · $1,240"), con acción "Categorizar" que abre la cola.

---

## 9. Responsive y safe areas (POCO X8 Pro)

- Pantalla ~6.5-6.8" tipo AMOLED con perforación; ancho CSS típico 393-412px, DPR ~2.6-3. Diseñar a 360px como mínimo y verificar 412 y 430; sin scroll horizontal.
- `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`. Aplicar `padding-top: max(var(--sa-t), 12px)` en la cabecera; `padding-bottom` de contenido = `calc(var(--nav-h) + 24px + var(--sa-b))` para que nada quede bajo la nav. La nav flotante respeta `--sa-b` (barra de gestos). En el WebView, confirmar que el contenedor nativo usa edge-to-edge o, si no, que `env()` devuelve 0 y no duplicar márgenes.
- Fondo `--bg` pintado también en el contenedor nativo y en `<html>` (evita destello blanco al arrancar); `meta theme-color` y barra de estado nativa en `#0D0F12`. AMOLED: el negro profundo ahorra batería, pero evitar negro `#000` puro para el fondo (se ven "arrastres" al hacer scroll); `#0D0F12` es suficiente.
- Orientación vertical bloqueada. Altura de teclado: usar `visualViewport` para subir sheets/inputs; campo de importe con `inputmode="decimal"`.
- Rendimiento: 120 Hz posible; mantener animaciones en compositor para no perder fotogramas. Evitar `100vh` (usar `100dvh`). Gestos laterales de Android: no colocar elementos arrastrables a <16px de los bordes izquierdo/derecho (gesto atrás).
- Tamaño de fuente del sistema: layout debe tolerar 130% sin romper (hero con `clamp`, filas con `min-height` y no altura fija).

---

## 10. Mapa de pantallas y navegación

```
Barra inferior: [Inicio] [Movimientos] [ + ] [Presupuestos] [Más]
Más (hoja): Cuentas y tarjetas · Suscripciones · Metas · Deudas · Reportes · Calendario · Asistente · Ajustes
```
Atajos: el "+" abre hoja de captura (importe primero, teclado numérico abierto). Asistente IA también accesible con un botón discreto en la cabecera de Inicio. "Salud de captura" vive en Ajustes y muestra un punto de estado en "Más" si hay fallas.

| Pantalla | Jerarquía (de más a menos importante) |
|---|---|
| **Inicio** | 1) Te quedan $X (hero) 2) ritmo diario permitido y barra con marcador de hoy 3) gastos de hoy 4) aviso sin categoría / por revisar 5) próximos pagos (2-3) |
| **Movimientos** | 1) búsqueda + filtros en chips 2) total del periodo 3) lista por día 4) filtros avanzados en sheet |
| **Presupuestos** | 1) resumen del mes (gastado / total) 2) categorías ordenadas por riesgo con barra y restante 3) editar/crear |
| **Cuentas y tarjetas** | 1) saldo total y por cuenta 2) tarjetas con corte/pago y uso de línea 3) conciliación |
| **Suscripciones** | 1) costo mensual total 2) próximos cobros 3) lista con "cancelar/pausar" recordatorio 4) detectadas por revisar |
| **Metas** | 1) meta activa principal con avance 2) aportes sugeridos 3) otras metas |
| **Deudas** | 1) deuda total y pago mínimo del mes 2) ruta (avalancha/bola de nieve) 3) lista por tasa |
| **Reportes** | 1) selector de periodo 2) gasto por categoría (barras) 3) tendencia 4) comparativa vs. mes anterior 5) exportar |
| **Calendario** | 1) mes con puntos en días con pagos/cobros 2) agenda del día seleccionado 3) saldo proyectado |
| **Asistente IA** | 1) campo de pregunta + sugerencias 2) respuesta con cifras citadas y filas enlazadas 3) acciones propuestas (crear regla, categorizar) con confirmación |
| **Ajustes / Salud de captura** | 1) estado de captura (permiso de notificaciones, última captura, tasa de reconocimiento) con semáforo 2) cola de movimientos dudosos 3) reglas de categorías 4) respaldo/exportar, efectos reducidos, movimiento, privacidad |

---

## Wireframes (3 pantallas clave)

### A) Inicio - "Cuánto me queda para gastar"
```
┌──────────────────────────────────────┐
│ (safe-top)                           │
│ Noviembre            [Asistente ✦] ⚙ │  <- Fraunces 24, discreto
│                                      │
│ TE QUEDAN                            │  <- micro, --text-3, mayúsc.
│ $8,420.50                            │  <- hero Fraunces 64, centavos pequeños
│ de $22,000 · quedan 9 días           │  <- --text-2
│                                      │
│ ▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░▏░░░░░░░░░░░░  │  <- barra 6px; ▏ = marcador "hoy"
│ Gastaste $13,580       Plan hoy 62%  │
│                                      │
│ Puedes gastar ≈ $935 al día          │  <- ritmo diario (--marca)
│ Vas $210 por debajo del plan  (jade) │     o "por encima" (ámbar)
│                                      │
│ ── Hoy ───────────────  −$412.00 ── │  <- cabecera de sección + subtotal
│ •  Oxxo                 −$86.00     │
│    Despensa · BBVA débito            │
│ •  Uber                 −$126.00    │
│    Transporte · Nu                   │
│ ○  Cafebrería           −$200.00    │
│    Sin categoría   (ámbar)           │
│                                      │
│ ┌──────────────────────────────────┐ │  <- aviso (única "caja" con color)
│ │ 4 gastos sin categoría · $1,240  │ │
│ │ 2 por revisar        [Revisar ›] │ │
│ └──────────────────────────────────┘ │
│                                      │
│ ── Próximos pagos ───────────────── │
│ Netflix · mañana         −$219.00   │
│ Tarjeta Nu · vie 29      −$1,850.00 │
│                                      │
│  ╭────────────────────────────────╮  │
│  │ Inicio  Mov.   (+)  Presup. Más│  │  <- nav flotante vidrio
│  ╰────────────────────────────────╯  │
└──────────────────────────────────────┘
```
Notas: el resplandor radial tenue está detrás del hero; no hay tarjeta alrededor de la cifra. Tocar la cifra alterna "Te quedan / Gastado / Ingresos del mes".

### B) Captura rápida (hoja desde "+")
```
┌──────────────────────────────────────┐
│ (contenido de Inicio, oscurecido)    │
├──────────────────────────────────────┤  <- sheet vidrio, radio 20
│              ───                     │  <- asa
│  Nuevo movimiento     [Gasto|Ingreso]│
│                                      │
│            $ 0.00                    │  <- importe grande, foco, teclado decimal
│                                      │
│  Comercio o nota  [__________]       │
│  ● Despensa ○ Comida ○ Transp. ... → │  <- chips con scroll, más usadas primero
│  Cuenta: BBVA débito ▾   Hoy ▾       │
│                                      │
│  [        Guardar        ]  (--marca)│  <- 56px, texto --on-color
└──────────────────────────────────────┘
```

### C) Revisar movimiento dudoso (hoja)
```
┌──────────────────────────────────────┐
│              ───                     │
│  Revisar (1 de 3)                    │
│                                      │
│  ⚠ Se parece a un cargo de hace 2 h  │  <- motivo en --atencion-bg
│                                      │
│  Cafebrería                          │
│  −$200.00                            │  <- editable al tocar
│  Hoy 14:32 · Nu crédito              │
│                                      │
│  Categoría sugerida (Sugerida)       │
│  [● Cafés] [Comida] [Otra… ]         │
│                                      │
│  [ Confirmar ]  [ Editar ] [Descartar]│
│        ← deslizar para el siguiente → │
└──────────────────────────────────────┘
```

---

## Checklist de implementación
1. Empaquetar Geist (+ Fraunces opcional) en `woff2` subset; precargar con `<link rel="preload" as="font" crossorigin>` local.
2. Copiar el bloque de tokens; prohibir valores literales de color fuera de él.
3. Un componente `.glass` único, con `@supports` y clase `.no-glass`.
4. Medir en el POCO real: fps al hacer scroll con nav de vidrio y con sheet abierto; si <55 fps, bajar blur a 12px o usar fallback opaco.
5. Auditar contraste (AA) de `--text-3` y de los fondos tintados semánticos con una herramienta antes de congelar la paleta.
