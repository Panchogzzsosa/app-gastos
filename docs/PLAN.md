# Plan de evolución — app de finanzas personales (México, Android)

Fecha: 2026-11-27 · Estado: borrador para revisión independiente. Sustituye en lo que choque a `docs/superpowers/specs/2026-11-26-gastos-design.md` (las decisiones del usuario de ese documento siguen vigentes). Insumos: `docs/research/01-mercado.md`, `02-automatizacion.md`, `03-direccion-visual.md`.

## 1. Diagnóstico

**Lo que existe.** Solo documentación: diseño aprobado en conversación, mockup A elegido ("Cuánto me queda para gastar") y tres informes de investigación. **No hay código, repo git ni base de datos**: no hay nada que auditar ni que proteger de una reescritura.

**Referencia técnica reutilizable (Forja, `app-gym`).** ~870 líneas. Actividad Java mínima que sirve assets web a un WebView con un host virtual, compilada a mano (`aapt2` + `javac` + `d8` + `apksigner`, sin Gradle), almacenamiento en `localStorage`. Se reutiliza el patrón de build y de WebView seguro (sin acceso a archivos, solo host propio). **No** sirve `localStorage` aquí: el servicio de notificaciones debe escribir con la app cerrada.

**Riesgos técnicos.** (1) HyperOS mata servicios en segundo plano → huecos de captura. (2) BBVA cambia textos sin avisar. (3) Duplicados entre dos notificaciones de la misma compra. (4) Avisos sin comercio/fecha/cuenta ambiguos. (5) Sin capturas de varios tipos de aviso (transferencia saliente, pago de tarjeta, retiro, MSI, otros bancos). (6) Imposible probar en el Poco real desde este entorno: la verificación en dispositivo la hace el usuario.

**Funcionalidades faltantes:** todo. El alcance pedido es el de una app completa; se entrega por fases con valor en cada una.

## 2. Decisiones de arquitectura (mías, justificadas)

1. **Java = captura y almacenamiento; JavaScript = toda la lógica.** Un `NotificationListenerService` mínimo guarda el texto **crudo** de cada notificación de la lista blanca de paquetes en SQLite (muy robusto, casi nada que pueda fallar). El parseo, deduplicación, reglas, cálculos financieros y UI viven en JS. *Por qué:* una sola implementación de la lógica (sin duplicarla en Java), probable con `node --test` en el Mac con fixtures de textos reales, y re-procesable cuando mejore un parser (el crudo siempre queda). *Costo:* los movimientos se interpretan al abrir la app (y en un trabajo ligero al abrirla), no en el instante del aviso; aceptable porque el valor está en verlos. *Cambia* el diseño previo, que parseaba en el servicio.
2. **SQLite nativo compartido.** Un solo archivo en almacenamiento privado, modo WAL. Java crea `raw_notifications`; el resto del esquema lo crean migraciones versionadas en JS (`schema_migrations`). Puente `JavascriptInterface` genérico y estrecho: `db.query(sql, params)`, `db.exec(sql, params)`, `db.transaction([...])` con parámetros enlazados (nunca concatenar SQL), solo callable desde el host propio.
3. **Dinero en centavos enteros** (`Long`/`Number` entero), moneda explícita, nunca `float`. Redondeo documentado y probado.
4. **Event sourcing ligero:** `raw_notifications` inmutable + `movements` derivado y reconstruible; bitácora `movement_history` por cambio; `parser_version` por movimiento.
5. **Sin permiso `INTERNET` en v1.** Garantiza que ningún dato financiero sale del teléfono. Consecuencia: el asistente "IA" de v1 es un motor local determinista de consultas en lenguaje natural sobre la base (plantillas de intención: "cuánto gasté en X", "cuánto puedo gastar esta semana"), que **nunca inventa cifras** porque ejecuta SQL real. Un LLM en la nube queda documentado como extensión que requiere credencial y permiso explícito.
6. **Cifrado y acceso:** almacenamiento privado de la app, `allowBackup=false`, bloqueo biométrico/PIN al abrir, exportación respaldada manual cifrada con contraseña (AES-GCM, PBKDF2). SQLCipher descartado en v1 (requiere dependencia nativa que rompe el build sin Gradle); se documenta el riesgo residual (dispositivo con root/forense).
7. **Reglas contables** (de `02-automatizacion.md` §4): TDC = gasto al comprar + deuda; pago de TDC = transferencia a pasivo (no gasto); transferencias propias en dos patas con `transfer_group_id`; MSI = gasto total en la compra + plan de compromisos (llamada mía por defecto, ajustable); retiro de efectivo = transferencia a la cuenta Efectivo; devoluciones vinculadas; comisiones como categoría.
8. **Mes calendario con tope** ($20,000 por defecto = ingreso esperado − meta de ahorro, editable). Los ingresos son irregulares; el "queda" no depende de cuándo cobras.
9. **Calidad:** pruebas Node para dinero, fechas, parsers (golden files con los 3 textos reales), dedupe, transferencias, tarjeta/MSI, presupuestos. Pruebas Java no obligatorias (capa delgada); verificación manual de captura en dispositivo con lista de comprobación.

## 3. Producto por módulos y prioridad

P0 (núcleo, fases 1–3): captura de notificaciones BBVA y cola de revisión; cuentas y tarjetas (débito, crédito con corte/límite/pago sin intereses); movimientos con búsqueda, filtros, edición, división, notas, etiquetas, historial; categorías y reglas aprendibles; captura manual rápida; Inicio "Cuánto me queda"; ingresos y ahorro; presupuestos por categoría; recurrentes/suscripciones; bloqueo; respaldo.
P1 (fase 4): calendario financiero; metas; deudas con simulador; reportes y patrimonio neto; proyección 30/60/90 días; MSI completo; importación CSV/estado de cuenta.
P2 (fase 5): asistente local de consultas; insights automáticos; detección de gastos inusuales; recordatorios locales.
Fuera: agregadores bancarios (inviables/no locales), otros bancos hasta tener capturas, multi-moneda, nube.

## 4. Estructura y contratos (para evitar choques entre agentes)

```
app-gastos/
  android/            AndroidManifest.xml, build.sh, res/, src/mx/gastos/app/*.java   [Agente Android]
  app/
    index.html, css/  tokens.css, base.css, components.css               [Agente UI]
    js/core/          money.js, dates.js, ids.js                         [Agente Lógica]
    js/db/            bridge.js, migrations/NNNN_*.sql|js, repo/*.js     [Agente Datos]
    js/parsers/       registry.js, bbva_*.js, normalizer.js              [Agente Automatización]
    js/ledger/        dedupe.js, rules.js, transfers.js, cards.js, budgets.js, recurring.js, goals.js, debts.js, forecast.js, assistant.js  [Agente Lógica]
    js/ui/ + views/   router.js, componentes, una vista por archivo      [Agente UI]
  tests/              *.test.js (node --test) + fixtures/                 [dueño del módulo probado]
```
Reglas: un agente = un directorio; contratos por escrito antes de tocar código: (a) **esquema SQL** (Datos publica `docs/contracts/schema.md` primero), (b) **API de puente Java↔JS**, (c) **interfaz `NotificationParser`** y `ParsedCandidate` (`02-automatizacion.md` §3), (d) **API de repositorio** que usa la UI (funciones puras que devuelven objetos planos). Nadie cambia un contrato sin pasar por el líder.

## 5. Fases y entregables

- **F0 Cimientos:** repo git, `build.sh` (derivado de Forja), actividad con WebView seguro, SQLite + puente, migraciones, arnés de pruebas Node, `.gitignore`. *Aceptación:* APK compila y abre una pantalla que lee/escribe en la DB; `node --test` corre.
- **F1 Captura:** `NotificationListenerService` (lista blanca `com.bancomer.mbanking`), `onListenerConnected/Disconnected` + `requestRebind`, deduplicación técnica, tabla de salud ("último aviso leído hace X"), pantalla de configuración guiada (permiso, autostart, batería HyperOS); parsers BBVA para los 3 formatos con golden tests; normalización de comercio. *Aceptación:* los 3 textos reales producen exactamente los candidatos esperados; texto desconocido → "sin interpretar" visible, nunca descartado.
- **F2 Libro contable:** cuentas, categorías semilla, movimientos, motor de reglas (explicable, reversible), cola de revisión con umbrales de confianza (≥0.80 auto, 0.50–0.80 pendiente, <0.50 solo revisión), dedupe semántica, transferencias propias, pago de TDC sin doble conteo, historial de cambios. *Aceptación:* suite de pruebas contable en verde, incluidos los casos "compra con TDC + pago de TDC = un gasto" y "traspaso propio ≠ gasto".
- **F3 Experiencia principal:** sistema de diseño (tokens, tipografía empaquetada Geist/Fraunces o Inter, vidrio solo en nav/sheets/cabecera, animaciones con `prefers-reduced-motion` y toggle propio), Inicio (mockup A), Movimientos, captura rápida, revisión de movimiento dudoso, Ajustes. *Aceptación:* todas las vistas con estados vacío/carga/error; sin botones muertos; 60 fps razonables en Poco (verificación manual).
- **F4 Planeación:** presupuestos, recurrentes y suscripciones, metas, deudas, calendario, reportes, patrimonio, proyección, MSI y ciclo de tarjeta completo.
- **F5 Inteligencia y robustez:** asistente local, insights/inusuales, bloqueo biométrico/PIN, respaldo cifrado, importación CSV, recordatorios locales.
- **F6 Cierre:** auditoría de seguridad, QA de flujos completos, revisión de rendimiento y accesibilidad, documentación.

## 6. Qué requiere al usuario / no se puede activar solo

- Instalar el APK y conceder acceso a notificaciones + autostart/batería en HyperOS (guía dentro de la app).
- **Capturas pendientes** (sin ellas esos parsers no se escriben): transferencia saliente a ahorro, pago de tarjeta de crédito, retiro en cajero, SPEI recibido/enviado, domiciliación, devolución, comisión, MSI, compra en USD; cuentas y últimos 4 dígitos; si `*51428` = `*1428`; muestra de estado de cuenta (para el importador); otros bancos y sus paquetes.
- Pruebas reales en dispositivo y mediciones de rendimiento del efecto de cristal.
- LLM en la nube (opcional): credencial y permiso `INTERNET`, fuera de v1.
- Firma del APK: keystore del usuario (como en Forja); no se versionan secretos.

## 7. Gestión del avance

Registro vivo en `docs/PROGRESS.md` (tareas hechas/pendientes, agentes, dependencias, problemas, decisiones, pruebas). El líder revisa cada entrega de subagente (lee el diff, ejecuta pruebas) antes de integrarla; no se acepta trabajo incompleto ni botones sin función.

---

## 8. Enmiendas tras la revisión independiente (v2) — mandan sobre las secciones anteriores

**Arquitectura / F0**
- **Esquema (bloqueante 1):** Java posee SOLO `raw_notifications` y `meta` (`CREATE TABLE IF NOT EXISTS` en un `SQLiteOpenHelper` singleton creado en una clase `Application`). JS posee todo lo demás vía tabla `schema_migrations` (sin usar `PRAGMA user_version`). El build genera `app/js/db/migrations/index.js` con la lista ordenada (el WebView no lista directorios). Cada migración corre en transacción tras copiar el archivo de la DB; si el APK es más viejo que el esquema, la app se niega a abrir la DB.
- **Puente (bloqueante 2):** `query/exec/transaction/queryBatch` con **parámetros tipados** (Long/Double/String/null, nunca todo-TEXT). Java rechaza multi-sentencia, `ATTACH`, `PRAGMA`, `load_extension` y todo `UPDATE/DELETE/DROP` sobre `raw_notifications` (más trigger append-only salvo columnas de procesamiento). Paginación obligatoria con tope de filas. UI solo con `textContent` (nunca `innerHTML` con datos), CSP estricta, sin iframes, navegación bloqueada fuera del host propio, depuración de WebView solo en debug. Prueba de aceptación: comercio `<img onerror=…>` se ve como texto.
- **Concurrencia (bloqueante 3):** un solo helper singleton; WAL + `busy_timeout`; único escritor de `movements` = JS; el servicio solo inserta en `raw_notifications`. Procesamiento idempotente: `raw.processed_at`, `UNIQUE(raw_id)` en movimientos y candado para un solo procesador a la vez.
- **Build/pruebas (bloqueante 6):** `build.sh` compila todos los `.java` (`find`), variables `GASTOS_*`, `versionCode/versionName`, mismo keystore siempre (si cambia, no actualiza y se pierden datos), `minSdk 30`/`targetSdk 35`, BiometricPrompt del framework (sin androidx), solo `app/` entra al APK, fuentes y gráficos propios (SVG), sin CDN. Pruebas Node corren las mismas consultas con `node:sqlite` (o `better-sqlite3`) limitadas a sintaxis soportada por el SQLite de Android 11 (sin `RETURNING` ni funciones nuevas).
- **Contratos F0.0:** el líder escribe `docs/contracts/{schema,bridge,parser,repo-api}.md` antes de lanzar agentes en paralelo y es el único que los edita. Archivos sin agente dueño (líder): `index.html`, `AndroidManifest.xml`, `package.json`, `docs/PROGRESS.md`, contratos.

**Captura / F1 (bloqueante 4)**
- Lista blanca de paquetes + **filtro de OTP/claves/códigos** (no se guarda su texto); contenido redactado por Android 15 se guarda marcado "sin interpretar"; leer `EXTRA_TITLE/TEXT/BIG_TEXT/SUB_TEXT`; clave técnica `sbn.key + postTime + hash`; al conectar, `getActiveNotifications()` para recuperar pendientes; recorte a ~4 KB y límite de tasa; **retención** del crudo procesado (p. ej. 90 días, configurable); `FLAG_SECURE` desde F0; salud = timestamps de conectado/desconectado + verificación de `enabled_notification_listeners` al abrir.
- **Alertas en segundo plano (bloqueante 5): decisión mía — v1 NO avisa con la app cerrada.** El estado "te queda/presupuesto" se calcula al abrir. Los recordatorios de corte/límite de pago y domiciliaciones, si se implementan, usarán alarmas por hora (`AlarmManager`/`JobScheduler`) con permiso `POST_NOTIFICATIONS`, sin parsear en Java. Se evita duplicar lógica.

**Dominio financiero / F2 (bloqueantes 7 + importantes)**
- Cuentas con `opening_balance_cents` y `opening_date`; movimiento especial de **ajuste de conciliación**; pantalla de conciliación de saldo en F2.
- Dedupe semántica: solo fusionan avisos de **tipos distintos** para el mismo hecho (misma cuenta y monto, ventana corta); dos compras idénticas del mismo tipo se conservan (caso de prueba "dos cafés de $30").
- Fechas: guardar `occurred_at` (epoch UTC + zona `America/Mexico_City`) y `captured_at`; inferencia de año con cuidado en diciembre/enero; mes calculado en zona local (un cargo 23:59 con aviso 00:01 cae en el mes correcto).
- MSI: por plan, modo "total ahora" o "mensualidad"; el Inicio usa uno solo, sin doble conteo; intereses y comisiones de tarjeta = gasto; pago mínimo/parcial = transferencia a pasivo por el monto real.
- Ingresos: tipos sueldo / reembolso (resta gasto) / préstamo / otro; abono sin etiquetar = "por clasificar", fuera de ingresos y ahorro, visible en Inicio.
- Ahorro: la cuenta de interés es cuenta con saldo manual/conciliado; los intereses son proyección, no movimiento; "ahorrado" cuenta transferencias marcadas como ahorro; el Inicio muestra **saldo disponible junto al tope** (el tope es presupuesto, no saldo) y una línea **"comprometido próximo"** (recurrentes + MSI + pagos de tarjeta) que alimenta "te queda".
- Reparto/prorrateo determinista (método del mayor resto) con invariantes en pruebas: partes = total; saldos = inicial + movimientos con signo; transferencias suman cero; pagar TDC no cambia el gasto del mes; reprocesar el crudo es idempotente.
- Moneda: se guarda moneda original y monto cargado en MXN, sin conversión propia.
- Convención de tasas: nominal mensual = anual/12; CAT solo informativo.

**Seguridad y accesibilidad antes (importantes 17, 19):** bloqueo biométrico/PIN y respaldo manual simple pasan a **F3**; accesibilidad (AA, objetivos 48 dp, fuente 200 %, TalkBack, color nunca único indicador, reducción de movimiento + interruptor propio, sin blur en listas largas) es criterio de aceptación desde F3.

**Aceptación verificable (importante 18):** recorrido manual listado en `docs/QA-dispositivo.md`; script que falla ante `onclick`/botones sin handler; fixtures con nombre por parser; medición objetiva (p. ej. procesar 500 crudos en < 2 s en Node; en el Poco, cronómetro del usuario).

**Otros:** paquete BBVA `com.bancomer.mbanking` = verificado en tiendas, **confirmar en el dispositivo** (`adb shell pm list packages`); tipografía decidida: **Geist (UI y cifras tabulares) + Fraunces (solo cifra grande/títulos)**, Inter como respaldo; importador CSV/estado de cuenta fuera de F5 hasta tener muestra; asistente local con lista cerrada de intenciones y cada respuesta citando su consulta; actualización de APK sobre instalación previa: mismo paquete y firma, migraciones, el servicio se revincula; el diseño del 2026-11-26 queda superado en lo que choque (tarjetas, presupuestos y efectivo manual ahora SÍ entran).
