# App de gastos automática (BBVA) — Diseño

Fecha: 2026-11-26 · Estado: borrador para aprobación

## Intención y por qué

El usuario gana ~$30,000 MXN al mes y siente que el dinero "desaparece" sin saber en qué se va; nunca logra ahorrar. Quiere ahorrar **$10,000 al mes** (a una cuenta de interés al 15% anual) y para eso necesita ver, sin esfuerzo, a dónde se va su dinero y cuánto le queda para gastar.
Registrar a mano no le sirve: la app debe **registrar sola** cada movimiento leyendo las notificaciones de la app BBVA México en su Android (Poco X8 Pro, HyperOS).

## Metas

- Registrar automáticamente cada gasto e ingreso a partir de las notificaciones de BBVA.
- Pantalla principal "Cuánto me queda" (mockup A elegido): lo que queda para gastar este mes, ritmo diario, barra de avance, gastos de hoy, aviso de gastos sin categoría.
- Categorizar con reglas por comercio; preguntar solo lo que no se puede inferir y aprender de la respuesta.
- Mostrar a dónde se fue el dinero (resumen por categoría y comercios que más pesan).
- Seguimiento de la meta de ahorro de $10,000/mes.

## No-metas (v1)

- Otros bancos, tarjetas de crédito/deuda, inversiones, presupuestos por categoría.
- Captura manual de efectivo (posible v2).
- Nube, cuentas de usuario, sincronización, multiusuario.
- Pantalla B ("mi ahorro primero") como pantalla principal; el desglose por categoría vive en una pantalla secundaria.

## Anti-metas (sería un fracaso aunque "funcione")

- Perder avisos en silencio (HyperOS mata apps en segundo plano).
- Contar la transferencia a ahorro como gasto.
- Que registrar o categorizar exija trabajo constante.
- Tono de sermón o contabilidad pesada.
- Que datos financieros salgan del teléfono.

## Restricciones

- Android del usuario (Poco X8 Pro, HyperOS), solo local, sin servidores.
- Construcción al estilo de Forja (`app-gym`): actividad Java mínima + interfaz HTML/JS en WebView, compilada con `aapt2`/`d8`/`apksigner` mediante un `build.sh`, sin Gradle.
- Se instala por APK propio; permiso especial "acceso a notificaciones".

## Enfoques considerados

- **A (elegido por el usuario): estilo Forja + servicio nativo.** Un NotificationListenerService en Java parsea y guarda en SQLite; UI en HTML/JS leyendo por JavascriptInterface. Reutiliza su flujo de compilación y diseño, todo local. Costo: el puente servicio↔UI es artesanal.
- B: Kotlin + Compose + Room. Más estándar y robusto, pero requiere Android Studio/Gradle, toolchain que no usa, y mucho más trabajo de interfaz.
- C: Flutter/React Native. Igual necesita código nativo para leer notificaciones; complejidad sin beneficio. Descartado.

## Decisiones del usuario

- Solo local, solo BBVA México, solo Android; v1 con gastos (ingresos se agregaron al ver el formato de abono, ver "Mis llamadas").
- Meta de ahorro: $10,000/mes, movidos a una cuenta de interés (los 10k salen de BBVA por transferencia).
- Ingresos irregulares: $5,000 cada semana + dos pagos de $5,000 en fechas no fijas durante el mes.
- Pantalla principal = opción A.

## Formatos de notificación conocidos (de capturas reales)

| Tipo | Título | Texto | Notas |
|---|---|---|---|
| Compra con tarjeta | "Compra con TDD" | `Compra con TDD en EBANX 1*SHEIN1 $184.71 24 noviembre 10:43h` | Trae comercio, monto, fecha y hora (sin año). |
| Cargo a cuenta | "Aviso de cargo en tu cuenta" | `Tienes un cargo a tu cuenta *1428 de $1,500.00. … 23 de noviembre de 2026, 17:42 h` | Sin comercio; fecha con año. |
| Abono a cuenta | "BBVA" | `Abono a tu cuenta *51428 de $500.00` | Sin comercio, sin concepto, **sin fecha** → usar hora de la notificación. |

- La cuenta se identifica por **los últimos 4 dígitos** (`1428`); `*51428` y `*1428` se tratan como la misma cuenta (suposición, pendiente de confirmar con el usuario).
- Aún **no se conoce** el formato del aviso de transferencia saliente (a la cuenta de ahorro) ni de pagos tipo SPEI/servicios. El parser debe ser una lista de tipos fácil de ampliar.

## Comportamiento

**Captura.** El servicio filtra por el paquete de la app BBVA México (nombre exacto por confirmar en el dispositivo), guarda **siempre el texto crudo**, intenta parsear, y deduplica (mismo texto + misma hora). Si el parseo falla, el movimiento queda como "sin interpretar", visible y editable, nunca descartado.

**Mes.** Mes calendario. Tope de gasto mensual por defecto $20,000 ($30,000 − $10,000), editable.

**Pantalla principal (A).** "Te quedan para gastar" = tope − gastos del mes; ritmo diario = lo que queda / días restantes; barra gastado vs tope; lista de movimientos de hoy; aviso "N gastos sin categoría" que lleva a categorizarlos. Línea secundaria de ingresos: "han entrado $X de ~$30,000".

**Categorías.** Lista inicial razonable (comida, transporte, ropa/Shein, suscripciones, servicios, salud, ocio, otros). Reglas por texto de comercio, editables. Un cargo/compra sin regla se pregunta una vez y se aprende por comercio (o por monto+cuenta en cargos sin comercio, p. ej. renta).

**Ingresos.** Cada abono se etiqueta una vez (sueldo / otro / traspaso propio); la app sugiere "sueldo" para montos parecidos a $5,000 y aprende. Los abonos no sueldo (p. ej. $500) no inflan el ingreso esperado.

**Ahorro.** La primera vez que el usuario marca un cargo como "ahorro", ese patrón (monto/cuenta/texto) se reconoce después y no cuenta como gasto; se suma a "ahorrado este mes" contra la meta de $10,000.

**Fiabilidad en HyperOS.** Pantalla de configuración inicial guiada: permiso de acceso a notificaciones, autoarranque y batería "sin restricciones". Indicador de salud: "Último aviso leído hace X"; si el servicio parece caído, avisarlo.

**Datos.** SQLite local, exportación/respaldo manual a JSON.

## Mis llamadas (no las aprobó el usuario; revisar)

- Incluir **abonos/ingresos desde v1** (el usuario había dicho "solo gastos por ahora" antes de enviar la captura de abono).
- Mes calendario con tope fijo, en lugar de mes de pago a pago.
- Identificar cuenta por últimos 4 dígitos.
- Tema oscuro como en el mockup; reutilizar tipografías/estilo de Forja.
- Etiquetado de ingresos con aprendizaje por monto.

## Pendientes para el constructor

- Nombre del paquete de BBVA México en el dispositivo.
- Formato de aviso de transferencia saliente a ahorro y de otros movimientos (SPEI, servicios); pedir capturas al usuario antes de cerrar el parser de ahorro.
- Esquema SQLite, mecanismo exacto del puente a la UI, nombre de la app y del paquete Java, identidad visual fina.
- Estrategia de categorización inicial (lista de reglas semilla).
