# 01 - Investigación de mercado: apps de finanzas personales (enfoque México)

Fecha: 2026-11-27. Alcance: app personal, un solo usuario, Android, local-first, MXN.
Nota de confianza: las búsquedas web devolvieron sobre todo agregadores y páginas de vendors con afiliados; precios y detalles cambian seguido. Lo marcado "(a verificar)" proviene de conocimiento general y no se confirmó en esta sesión.

## 1. Resumen comparativo

| App | Enfoque | Automatización | Precio aprox. | Lo mejor | Lo peor |
|---|---|---|---|---|---|
| Monarch Money | Planeación de hogar/pareja | Sync bancario (Plaid/MX/Finicity), reglas, IA de categorización | ~US$99/año, sin plan gratis | Metas, patrimonio neto, proyecciones, reportes, compartir con pareja | Sin cobertura de bancos mexicanos; nube; caro |
| Copilot Money | Tracking automático, diseño | Categorización que aprende, recurrentes detectados | ~US$95/año | UX muy pulida, gráficas limpias, inversiones/cripto | Centrado en Apple/EE.UU.; poca planeación profunda |
| YNAB | Presupuesto base cero (sobres) | Importa transacciones, pero tú las aprobas | ~US$109/año | Método que cambia hábitos; metas por categoría; "Age of Money" | Curva de aprendizaje; sin gestor de suscripciones; requiere disciplina |
| Rocket Money | Suscripciones y facturas | Detecta recurrentes, cancelación y negociación (EE.UU.) | Gratis + premium variable | Gestor de suscripciones, alertas de cobros | Presupuestos básicos; modelo comercial agresivo; solo EE.UU. |
| Wallet (BudgetBakers) | Multi-cuenta, multi-moneda | Sync bancario en premium (Europa/EE.UU.); registro manual gratis | Freemium (~5 EUR/mes) | Cuentas, categorías, presupuestos, órdenes planeadas, reportes | UI densa; sync limitado fuera de su cobertura; recurrentes simples |
| Spendee | Principiantes, carteras compartidas | Sync limitado a ciertos bancos | Freemium | Interfaz simple y agradable, carteras compartidas | Funciones avanzadas limitadas; sync no universal |
| Quicken Simplifi | Flujo de efectivo "disponible para gastar" | Sync, recurrentes, watchlists | ~US$6/mes | "Spending plan" que muestra lo realmente libre tras recurrentes; barato | Solo EE.UU.; menos pulido; bienes raíces manual |
| Money Manager (varias apps con ese nombre; la más usada es de Realbyte) | Registro manual clásico | Manual, algo de exportar/respaldo | Freemium | Rápido, calendario de gastos, offline, estilo libreta | Estética datada; sin IA; limitado en deuda/proyección |

Apps en México (relevantes para gastos personales):
- Fintonic: aparece en casi todas las listas mexicanas (agrega cuentas y tarjetas, alertas de gasto excesivo). Su vigencia actual en México debe verificarse (a verificar).
- Finerio Connect: es más una capa de agregación bancaria (open banking/B2B) que una app para el usuario final (a verificar).
- Herramientas de bancos (BBVA México "control de gastos" con categorización por tarjeta y límites; similares en otros bancos) y Mercado Pago (alertas de vencimiento, "Meses sin Tarjeta"): solo ven su propio ecosistema.
- Toshl y Wallet se citan en listas mexicanas como opciones internacionales; ninguna fuente consultada confirma manejo de fecha de corte ni de MSI.
- Conclusión: no hay una app dominante, independiente y local-first que modele bien el ciclo de tarjeta mexicano. Esa es la brecha principal.

## 2. Análisis por app

**Monarch Money.** Funciones: presupuesto flexible o por categorías, metas con contribuciones por cuenta, patrimonio neto histórico, proyecciones de flujo (calendario de recurrentes y "forecast"), reportes personalizables, inversiones, compartir con pareja, reglas. Mejor: tablero único con patrimonio, flujo y metas; reportes tipo hoja. Peor: depende de agregadores sin cobertura en México; precio; datos en nube. Organización: pestañas Dashboard / Accounts / Transactions / Cash Flow / Budget / Recurring / Goals / Reports. IA: categorización y un asistente más reciente (a verificar).

**Copilot Money.** Funciones: categorización con aprendizaje, "recurrentes" con calendario, presupuesto por categoría con rollover, inversiones y cripto, gráficas muy legibles. Mejor: diseño y velocidad de revisión de transacciones (bandeja "por revisar"). Peor: menos herramientas de planeación y deuda; ecosistema Apple.

**YNAB.** Funciones: "dale trabajo a cada peso", objetivos por categoría (mensual, fecha objetivo), manejo explícito de tarjetas de crédito (el dinero gastado con tarjeta se aparta en una categoría de pago), reglas de conciliación. Mejor: filosofía y manejo de crédito (es la referencia conceptual para la fecha de pago). Peor: onboarding pesado, vocabulario propio, sin proyección patrimonial.

**Rocket Money.** Funciones: detección de suscripciones, alertas de cobro, cancelación asistida y negociación (solo EE.UU.), presupuestos simples, "smart savings". Mejor: la vista de suscripciones (lista, próximo cobro, monto anual). Peor: presupuesto flojo y prácticas comerciales cuestionadas.

**Wallet (BudgetBakers).** Funciones: múltiples cuentas y monedas, presupuestos con periodos, "pagos planeados" y recurrentes, metas, reportes, importación CSV, etiquetas y lugares. Mejor: amplitud y soporte offline/manual; funciona razonablemente sin sync bancario. Peor: sobrecarga visual y fricción en captura.

**Spendee.** Funciones: carteras compartidas, categorías con iconos, presupuestos por categoría/periodo, gráficas sencillas. Mejor: simplicidad. Peor: poca profundidad.

**Quicken Simplifi.** Funciones: "Spending Plan" (ingreso menos recurrentes y metas = disponible para gastar), watchlists, proyección de saldo, informes. Mejor: la idea de "dinero realmente disponible" es muy útil. Peor: solo mercado estadounidense.

**Money Manager.** Funciones: captura veloz tipo libreta, calendario mensual con totales por día, cuentas, respaldo/restauración. Mejor: calendario y velocidad. Peor: análisis y planeación pobres.

## 3. Patrones transversales por tema

- Gastos/ingresos inteligentes: categorización automática con reglas por comercio, "bandeja por revisar", split de transacciones, etiquetas, transferencias entre cuentas excluidas de gasto. Las apps buenas permiten captura en menos de 5 segundos.
- Presupuestos: tres escuelas: por categoría con rollover (Copilot/Monarch), base cero (YNAB), "disponible para gastar" (Simplifi). Para una persona sola, el modelo híbrido (presupuesto por categoría + disponible hoy) es el más usable.
- Cuentas y tarjetas: la mayoría trata la tarjeta como una cuenta con saldo negativo y no entiende ciclo de facturación. YNAB es el único con modelo conceptual claro de pago de tarjeta.
- Suscripciones y recurrentes: detección automática + calendario + total anual (Rocket Money, Copilot, Monarch). Pocas distinguen "pago fijo" de "variable".
- Metas de ahorro: barra de progreso + aporte sugerido/mes (Monarch, YNAB). Pocas ligan meta con fecha y flujo real.
- Deudas: casi nadie simula avalancha/bola de nieve de forma nativa; es una oportunidad.
- Flujo de efectivo y proyecciones: Monarch y Simplifi proyectan saldo con recurrentes. Ninguna modela fechas de corte ni MSI.
- Patrimonio neto: Monarch/Copilot, con cuentas e inversiones; curva histórica es el gráfico estrella.
- Hábitos: rachas, recordatorios, revisión semanal (poco explotado); YNAB lo hace por método.
- Reportes: por categoría, comercio, tendencia, ingresos vs. gastos; exportar CSV.
- Calendario financiero: Money Manager (gastos por día), Copilot/Monarch (recurrentes por fecha). Falta calendario unificado con corte/límite de pago/MSI.
- IA: hoy mayormente categorización y chatbots de preguntas sobre datos (a verificar la madurez en cada app). Casi todas procesan en la nube; para una app local-first, la IA es oportunidad y reto de privacidad.

## 4. Enfoque México: cómo funciona realmente

Conceptos que las apps globales no modelan:
- Fecha de corte: día en que cierra el ciclo; compras hasta ese día entran en el estado de cuenta.
- Fecha límite de pago: normalmente ~20 días naturales después del corte (varía por banco; confirmar por tarjeta).
- Pago mínimo vs. pago para no generar intereses: el segundo es el saldo del periodo (incluye mensualidades MSI del mes); pagar solo el mínimo genera intereses sobre el saldo y suele implicar una amortización larguísima.
- MSI (meses sin intereses): una compra a 12 MSI no es un gasto de un mes: son 12 cargos que consumen límite de crédito por el total y entran al "pago para no generar intereses" mes a mes. Cualquier app debe registrar compra total, plazo, mensualidad, mes inicial y saldo pendiente.
- SPEI y transferencias: ingresos/egresos entre cuentas propias (no son gasto) vs. a terceros (sí). CLABE como identificador de cuenta.
- Domiciliaciones: cargos recurrentes en cuenta o tarjeta (Netflix, gimnasio, luz, seguros); fecha y monto pueden variar.
- Otros: aguinaldo (dic), PTU (mayo), quincenas (días 15 y último), ISR/declaración anual, tarjetas departamentales, cuenta de nómina, efectivo (alto uso), tandas/ahorros informales, tarjetas de débito vs. crédito, IVA en compras.
- Sin sync bancario confiable y público para el usuario individual (el open banking mexicano aún es limitado, a verificar), la entrada manual/rápida y la importación de estados de cuenta (CSV/PDF) son centrales. Una app 100% local descarta sync en la nube, lo que refuerza este diseño.

## 5. Mejores ideas a adoptar

1. "Disponible para gastar" de Simplifi: ingreso del periodo menos recurrentes, pagos de tarjeta próximos y metas.
2. Modelo de pago de tarjeta de YNAB: lo gastado con crédito se aparta automáticamente para su pago.
3. Bandeja "por revisar" y categorización con reglas aprendidas (Copilot).
4. Vista de suscripciones con total mensual/anual y próximo cobro (Rocket Money).
5. Patrimonio neto con curva histórica (Monarch/Copilot).
6. Calendario de gastos por día (Money Manager) + calendario de recurrentes (Monarch).
7. Metas con aporte sugerido y fecha (Monarch/YNAB).
8. Captura rápida estilo libreta (Money Manager) con widget/atajo.
9. Reglas simples y transparentes (si comercio contiene X, categoría Y).
10. Reportes exportables en CSV y respaldo local cifrado.

## 6. Funcionalidades priorizadas

Esfuerzo: S (días), M (1-2 semanas), L (varias semanas).

### P0 (núcleo)
| Función | Justificación | Esfuerzo |
|---|---|---|
| Captura rápida de gasto/ingreso/transferencia (monto, categoría, cuenta, nota, fecha) en <5 s | Sin buena captura nada funciona; no hay sync bancario | S |
| Cuentas: efectivo, débito, nómina, ahorro, crédito (MXN) con saldo | Base de todo el modelo | S |
| Tarjeta de crédito con fecha de corte, fecha límite, límite, saldo y pago para no generar intereses | Diferenciador central en México; evita intereses | M |
| MSI: compra a plazos con mensualidad, mes inicial, saldo pendiente y límite comprometido | Distorsiona presupuesto si se trata como gasto único | M |
| Categorías + reglas simples de autocategorización | Reduce fricción diaria | S |
| Presupuesto mensual por categoría (con ciclo por quincena opcional) | Función esperada | M |
| Pagos recurrentes y domiciliaciones (frecuencia, monto estimado/fijo) | Base de proyecciones y suscripciones | M |
| Recordatorios locales: corte, límite de pago, domiciliaciones | Valor inmediato, 100% offline | S |
| Respaldo/exportación cifrada local (CSV/JSON) | Local-first: el usuario es dueño del dato y no tiene nube de respaldo | S |
| Bloqueo biométrico/PIN | Datos financieros sensibles | S |

### P1
| Función | Justificación | Esfuerzo |
|---|---|---|
| "Disponible para gastar" y proyección de saldo a 30/60/90 días (recurrentes + pagos de tarjeta + MSI) | Responde "¿me alcanza?"; ninguna app lo hace con corte/MSI | M |
| Calendario financiero unificado (cortes, límites, cobros, ingresos, quincena) | Visual y accionable | M |
| Vista de suscripciones con total anual y detección por repetición | Ahorro tangible | M |
| Metas de ahorro con fecha y aporte sugerido | Motivación y planeación | M |
| Deudas: simulador avalancha/bola de nieve, costo de pagar solo el mínimo | Poco cubierto y útil con tarjetas mexicanas | M |
| Patrimonio neto con histórico | Panorama completo | S |
| Reportes: por categoría, tendencia mensual, ingresos vs. gastos | Entender hábitos | M |
| Importar CSV/estado de cuenta de bancos mexicanos | Compensa la falta de sync | L |
| Widget y notificación de captura rápida | Reduce fricción | S |
| Split de transacciones y etiquetas | Casos reales (súper, restaurantes) | S |

### P2
| Función | Justificación | Esfuerzo |
|---|---|---|
| Asistente IA local/en dispositivo: preguntas en lenguaje natural ("¿cuánto gasté en comida?"), captura por texto/voz | Diferenciador; privacidad si es on-device | L |
| OCR de tickets y de estados de cuenta en el dispositivo | Reduce captura manual | L |
| Hábitos: rachas, revisión semanal, retos de ahorro | Retención | M |
| Insights automáticos (gasto inusual, interés evitable, MSI próximos a terminar) | Valor percibido alto | M |
| Aguinaldo/PTU/ISR: planeador de ingresos extraordinarios | Específico de México | S |
| Multi-moneda (USD) y tipo de cambio manual | Viajes/dólares | M |
| Lectura de notificaciones bancarias (con permiso) para sugerir registros | Casi-sync sin nube; frágil por formato | L |
| Temas, widgets avanzados, exportación a hoja de cálculo | Pulido | S |

## 7. Oportunidades de diferenciación

1. Motor de tarjeta mexicana: ciclo de corte, límite de pago, pago mínimo vs. sin intereses, MSI y compromiso de límite. Ninguna app global lo ofrece de forma nativa.
2. Privacidad real: sin cuenta, sin nube, sin agregadores; datos cifrados en el dispositivo. Contraste con apps que dependen de Plaid-like.
3. "Cuánto puedo gastar hoy" honesto: descuenta pagos de tarjeta, MSI y domiciliaciones futuros, con calendario de quincenas.
4. Simulador de deuda y costo real de MSI/mínimo, en pesos y con lenguaje claro en español de México.
5. IA on-device para captura natural ("gasté 350 en tacos con la Nu") y consultas, sin enviar datos a servidores.
6. Captura sin fricción para economía con alto efectivo (widget, voz, atajos), pensada para quien no tiene sync bancario.
7. Localización profunda: quincenas, aguinaldo, PTU, SPEI, CLABE, bancos y tarjetas locales, formato de fecha/moneda.
8. Sencillez deliberada de un solo usuario: menos configuración que Monarch/YNAB, más profundidad que Spendee/Money Manager.

Riesgos a vigilar: mantenimiento de reglas por banco (cortes cambian), dependencia de captura manual (adherencia), IA local en Android de gama media, y no tener respaldo en nube (mitigar con exportación cifrada programada).

## Fuentes
- https://www.copilot.money/compare/
- https://www.wallstreetsurvivor.com/rocket-money-vs-monarch/
- https://rocketmoney.com/learn/personal-finance/monarch-money-vs-rocket-money
- https://www.rocketmoney.com/learn/personal-finance/rocket-money-vs-copilot
- https://www.thepennyhoarder.com/budgeting/best-budgeting-apps/
- https://www.engadget.com/best-budgeting-apps-120036303.html
- https://money.com/land/best-budgeting-apps/
- https://useorigin.com/resources/blog/copilot-vs-monarch-which-is-better-for-your-financial-life
- https://www.finder.com/uk/budgeting/wallet-budgetbakers-review
- https://getfinny.app/blog/wallet-budgetbakers-review-2026
- https://www.capterra.com/p/238829/Spendee/
- https://getfinny.app/blog/best-money-manager-apps-2026
- https://www.elimparcial.com/dinero/2025/02/26/las-mejores-aplicaciones-financieras-para-optimizar-tu-presupuesto-en-2025/
- https://www.bbva.com/es/mx/salud-financiera/una-herramienta-que-facilita-al-cliente-el-control-de-sus-gastos/
- https://www.mercadopago.com.mx/blog/finanzas-personales
- https://apps.apple.com/MX/app/id921590251 (Toshl)
