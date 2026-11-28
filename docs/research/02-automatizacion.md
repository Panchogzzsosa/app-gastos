# 02 - Automatización: lectura de notificaciones, parser y reglas contables

Fecha: 2026-11-27. Convención: **[V]** verificado en fuente, **[I]** inferido / conocimiento general no confirmado en esta investigación, **[?]** falta verificar en el dispositivo.
Nota: la búsqueda web dio poco material específico de HyperOS; buena parte de la sección 1 es práctica estándar de la comunidad Android (marcada [I]).

## 1. NotificationListenerService (NLS) en Android 14/15/16 y HyperOS

### Permiso y arranque
- Manifest: servicio con `android.permission.BIND_NOTIFICATION_LISTENER_SERVICE` e intent-filter `android.service.notification.NotificationListenerService`. No hay permiso runtime; el usuario lo activa en Ajustes > Acceso a notificaciones. [V, doc oficial]
- Apps instaladas por APK (sideload): desde Android 13 el acceso a notificaciones queda bloqueado por "Ajustes restringidos". Hay que ir a Info de la app > menú de 3 puntos > "Permitir ajustes restringidos" ANTES de activar el acceso. Android 15/16 endurecen esto para instaladores no-tienda. [I]
- El sistema vincula el servicio solo al arrancar el teléfono o al activar el permiso; se mantiene como servicio ligado (no es foreground service, no necesita notificación persistente). [I]

### Rebind y ciclo de vida
- `requestRebind(ComponentName)` es el único método seguro de llamar antes de `onListenerConnected()` o tras `onListenerDisconnected()`; no operar hasta recibir `onListenerConnected()`. [V, doc oficial]
- Patrón recomendado: en `onListenerDisconnected()` llamar `requestRebind(ComponentName(this, Cls::class.java))` (API 24+). [I]
- Truco de último recurso si el servicio queda "muerto" con permiso concedido: `PackageManager.setComponentEnabledSetting` DISABLED y luego ENABLED sobre el componente, lo que fuerza al sistema a revincular. [I]
- Un reporte (Android 8.1, OnePlus) indica que requestRebind no siempre revive un servicio muerto; en OEM agresivos puede fallar. [V, foro, caso aislado]
- Watchdog propio: WorkManager periódico (15 min) que comprueba si `NotificationManagerCompat.getEnabledListenerPackages()` contiene el paquete y si el servicio está conectado (flag estático actualizado en onListenerConnected/Disconnected); si no, mostrar notificación propia "Reactiva el acceso" y llamar requestRebind. [I]
- Perder eventos es inevitable cuando el proceso está muerto: la notificación se descarta del listener. Mitigación: al reconectar, llamar `getActiveNotifications()` para recuperar las que sigan en la barra, y reconciliar con un segundo canal (sección 5). [I]

### Batería, autostart y HyperOS/MIUI
- Las exenciones estándar de optimización de batería no vencen a los gestores propios del fabricante (app killers, autostart). [V, guía de terceros]
- Xiaomi ha cambiado varias veces paquete/clase de la actividad de Autostart; no hardcodear intents, solo abrir `ACTION_APPLICATION_DETAILS_SETTINGS` y guiar al usuario. [V, guía de terceros]
- Pasos en HyperOS (etiquetas pueden variar por versión [?]):
  1. Ajustes > Aplicaciones > Administrar aplicaciones > [App] > **Inicio automático** = ON.
  2. Misma pantalla > **Ahorro de batería** (Battery saver) > **Sin restricciones**.
  3. Ajustes > Batería > (menú) > ajustes de ahorro de energía de la app: "Sin restricciones"; desactivar "Ahorro de batería" global y modo "Ultra" si se usa.
  4. Abrir Recientes, mantener presionada la tarjeta de la app (o pulsar el candado) y **Bloquear** ("Lock") para que "limpiar todo" no la mate.
  5. Ajustes > Notificaciones y barra de estado (o Aplicaciones > Permisos > Permisos especiales) > **Acceso a notificaciones** > activar la app. Si aparece "ajuste restringido", permitirlo antes desde Info de la app.
  6. Ajustes > Aplicaciones > Permisos > Inicio automático / "Mostrar en pantalla de bloqueo" y "Mostrar notificaciones flotantes" opcionales.
  7. Desactivar "Optimización de memoria/Optimizar MIUI" en Opciones de desarrollador solo si persisten muertes (cambia por versión). [I]
- La app BBVA también debe tener notificaciones activas, sin "silenciar" y sin ahorro de batería agresivo, o la notificación nunca se emite. Si BBVA usa canales con importancia baja o "ocultar contenido en pantalla de bloqueo", el listener igual recibe el texto completo (la redacción por privacidad aplica solo a la UI). [I]
- Android 15+: contenido sensible (p. ej. códigos OTP) se redacta para listeners sin `RECEIVE_SENSITIVE_NOTIFICATIONS`; los avisos de cargo no son OTP, pero hay que vigilar texto vacío/redactado. [I]
- Android 16: bundles/agrupación automática "adaptive notifications"; los listeners siguen viendo cada notificación individual, pero conviene ignorar `FLAG_GROUP_SUMMARY`. [I]

### Agrupadas, actualizadas, repetidas
- Una actualización de notificación vuelve a disparar `onNotificationPosted` con la misma `sbn.key` (y puede variar `postTime` o no). Reposts idénticos son comunes. [I]
- Ignorar `notification.flags & FLAG_GROUP_SUMMARY`. Si el texto es "N mensajes nuevos", leer `EXTRA_TEXT_LINES`/`EXTRA_MESSAGES`.
- Llamar `onNotificationRemoved` NO debe borrar movimientos; solo registrar.

### Campos a leer (guardar siempre el crudo)
`sbn.packageName`, `sbn.key`, `sbn.id`, `sbn.tag`, `sbn.postTime`, `sbn.user`, `notification.when`, `notification.category`, `notification.channelId`, `notification.flags`, extras: `EXTRA_TITLE`, `EXTRA_TITLE_BIG`, `EXTRA_TEXT`, `EXTRA_BIG_TEXT`, `EXTRA_SUB_TEXT`, `EXTRA_SUMMARY_TEXT`, `EXTRA_INFO_TEXT`, `EXTRA_TEXT_LINES`, `EXTRA_MESSAGES`. Preferir `bigText` si existe, si no `text`. Guardar `rawTitle`, `rawText`, `rawBigText`, `rawSubText` literalmente (cifrado local) para poder re-parsear cuando se mejore el parser.

## 2. Paquetes y formatos de notificación

| App | Paquete | Estado |
|---|---|---|
| BBVA México | `com.bancomer.mbanking` | **[V]** (Play Store, Exodus Privacy, AppGoblin) |
| Mercado Libre | `com.mercadolibre` | [I] alta confianza |
| Mercado Pago | `com.mercadopago.wallet` | [I] alta confianza |
| Rappi (Rappi Card/Rappi) | `com.grability.rappi` | [I] media |
| Nu México, Banorte, Santander, HSBC, Banamex/Citi, Hey Banco, Spin/OXXO, Klar, Stori | no verificado | **[?]** |

La búsqueda no confirmó los demás IDs. Método de verificación: abrir la ficha en play.google.com y leer `?id=`; o con ADB: `adb shell pm list packages | grep -i -E "banorte|santander|hsbc|nu|klar|stori|hey|spin|banamex|citi"`. Recomendación: **modo descubrimiento** en la app (debug): registrar paquete + título de toda notificación de apps de una lista de palabras clave financieras, para que el usuario confirme qué paquetes escuchar. Por seguridad/privacidad, la lista blanca de paquetes debe ser explícita; ignorar todo lo demás sin leerlo.

Formatos de otros bancos: no se encontraron ejemplos públicos fiables. No inventar regex; pedir capturas (sección 6). Patrón general inferido: título con tipo de evento + texto con monto con `$`, últimos 4 dígitos de tarjeta/cuenta, comercio y a veces fecha.

## 3. Diseño del parser

### Arquitectura
```
NLS -> RawNotification(store) -> Normalizer -> ParserRegistry -> ParsedCandidate[] -> Deduper -> Classifier(rules) -> Ledger | ReviewQueue
```
- `ParserRegistry`: lista de `NotificationParser` por (paquete, patrón de título). Interfaz: `canHandle(raw): Boolean`, `parse(raw): ParsedCandidate?`, `id`, `version`. Orden por especificidad.
- Un parser nuevo = una clase + fixtures de prueba (textos reales). Suite de tests de golden files obligatoria.
- `ParsedCandidate`: `bank`, `kind` (CARGO_TARJETA_DEBITO, CARGO_CUENTA, ABONO, TRANSFER_OUT, TRANSFER_IN, PAGO_TDC, RETIRO_ATM, DESCONOCIDO), `amountMinor` (Long, centavos), `currency` (default MXN), `merchantRaw`, `accountHint` (últimos 4), `occurredAt` (con `dateConfidence`), `parserId`, `confidence` 0..1, `fieldsMissing[]`.

### Puntaje de confianza (sugerido)
Base 0.5 si el regex del parser coincide completo; +0.15 monto parseado y > 0; +0.10 cuenta/tarjeta identificada y mapeada a cuenta del usuario; +0.10 fecha explícita completa; +0.10 comercio presente; +0.05 coincide con regla de usuario; -0.2 si falta tipo (cargo/abono ambiguo); -0.3 si solo se halla un monto por heurística genérica (parser fallback); -0.1 si fecha inferida. Umbrales: >=0.80 auto-registrar; 0.50-0.80 registrar como "pendiente de confirmar" (cuenta en saldo, marcado); <0.50 solo cola de revisión; sin monto = nunca movimiento, solo log.

### Deduplicación
- Clave 1 (técnica): `(package, sbn.key, hash(title+text+bigText))` - ignora reposts idénticos.
- Clave 2 (actualización): misma `sbn.key` con texto distinto -> tratar como versión nueva: si monto y tipo coinciden, actualizar el movimiento (enriquecer comercio/fecha); si difieren, crear nuevo y marcar para revisión.
- Clave 3 (semántica, entre vías): `fingerprint = (bank, accountLast4, kind, amountMinor)` dentro de ventana de ±10 min (comercio normalizado como desempate). Casos: "Compra con TDD" y "Aviso de cargo en tu cuenta" podrían describir la misma compra de $184.71 por dos notificaciones; se funden en un movimiento con `sources[]`, conservando el comercio de la primera y la hora más precisa. Ojo: los avisos de cargo con monto redondo (p. ej. $1,500.00) también pueden ser un retiro/transferencia sin compra asociada; fundir solo si tipo compatible.
- Falsos positivos de dedupe: dos compras iguales del mismo monto en minutos (p. ej. café). Mitigar: ventana corta para fusión automática (2 min) y mayor (10 min) solo con coincidencia de comercio; lo demás a revisión.

### Reconciliación
- Importar CSV/PDF/OFX del banco mensual (sección 5) y emparejar contra movimientos de notificaciones: match por monto exacto + fecha ±2 días + últimos 4. Estados: `confirmado` (hay en estado de cuenta), `solo_notificacion`, `solo_estado_cuenta` (notificación perdida -> crear movimiento), `discrepancia`.
- Saldo: si la notificación trae saldo (BBVA no en los 3 formatos conocidos), comparar con saldo calculado.

### Cola de revisión
Elementos: confianza baja, tipo desconocido, cuenta no mapeada, posible duplicado, fecha inferida, comercio nuevo sin regla, monto atípico (> N desviaciones). Acciones: confirmar, editar, marcar como duplicado de X, marcar como transferencia propia, "crear regla a partir de esto".

### Reglas aprendibles por usuario
Modelo: `Rule {id, priority, enabled, match: {bank?, accountLast4?, kind?, merchantRegex|equals|contains?, descriptionContains?, amountMin?, amountMax?, amountEquals?, weekday?}, action: {setCategory, setMerchantName, setDescription, setAccount, setKind (p. ej. TRANSFER_PROPIA), ignore, tags, confidenceBoost}, source: 'user'|'learned', hits, lastHitAt}`.
Aprendizaje: al corregir un movimiento, ofrecer "aplicar siempre para este comercio normalizado" (normalizar: mayúsculas, quitar prefijos de procesadores `EBANX 1*`, `MP*`, `PAYPAL *`, `CLIP MX*`, `STP`, números de sucursal, acentos). Sugerir regla tras 2 correcciones iguales. Reglas explicables (mostrar por qué se clasificó) y reversibles. Evaluación: orden por prioridad, la más específica gana.

## 4. Reglas contables

- **Transferencia entre cuentas propias**: dos patas (cargo en A, abono en B) con mismo monto, ventana ±1 día (SPEI casi inmediato). Se vinculan con `transferGroupId`, no cuentan como gasto ni ingreso. Detección: beneficiario/CLABE/últimos dígitos coincide con cuenta propia, o par automático cargo+abono. Si solo se ve una pata (otro banco sin notificación), marcar "posible transferencia propia" -> revisión.
- **Gasto con TDC vs pago de TDC**: el gasto se registra al momento de la compra (en la categoría), aumentando la deuda de la tarjeta (pasivo). El **pago de la tarjeta** desde cuenta de débito es transferencia a pasivo: reduce efectivo y deuda, **no es gasto**. Evita doble conteo etiquetando `kind=PAGO_TDC`. Los intereses y comisiones de la tarjeta sí son gasto (categoría "Intereses/Comisiones").
- **Tarjeta de débito** (TDD, caso "Compra con TDD"): gasto directo contra la cuenta; si además llega "Aviso de cargo" por el mismo monto, es duplicado (ver dedupe).
- **MSI (meses sin intereses)**: la compra completa se registra una vez por fecha de compra (flujo de devengo) o se reparte en mensualidades según modo elegido. Recomendado para uso personal: registrar el gasto total al comprar y llevar un calendario de "compromisos MSI" (mensualidades pendientes) como pasivo; los cargos mensuales del estado de cuenta se vinculan a ese plan para NO contar de nuevo. Dos vistas: devengado (compra) y flujo (mensualidad). Las notificaciones normalmente solo muestran la compra; las mensualidades vienen del estado de cuenta.
- **Devoluciones/reversos**: un abono con comercio igual a un cargo previo (monto igual o menor, ventana 1-30 días) se vincula como `refundOf` y neta la categoría. Reversos de autorización (cargo y abono casi inmediatos, mismo monto) se anulan mutuamente (`status=reversado`). Devolución parcial: vincular con saldo restante.
- **Comisiones** (manejo de cuenta, ATM, SPEI saliente, anualidad): movimiento propio, categoría "Comisiones bancarias", vinculado opcionalmente al movimiento que lo originó. IVA de comisiones: registrar junto o como línea separada.
- **Retiro de efectivo**: transferencia a cuenta "Efectivo" (no gasto hasta que se gaste efectivo manual), o gasto "Efectivo sin clasificar" según preferencia.
- Montos siempre en centavos enteros, signo por `direction`, moneda explícita; compras en USD pueden venir en MXN (la notificación muestra MXN).

## 5. Integraciones bancarias en México

| Opción | Disponibilidad real | Costo / requisitos | Veredicto personal |
|---|---|---|---|
| Open Finance (Ley Fintech, CNBV/Banxico) | Marco legal existe, pero las disposiciones secundarias para datos transaccionales e iniciación de pagos siguen pendientes; no hay API pública para consumidores. [V: Chambers 2026, OpenBankingTracker] | n/a | No viable hoy |
| Belvo | Agregador B2B enfocado en fintechs y crédito; sandbox gratis; producción por contrato. [V parcial] No encontré precios publicados. | Contrato empresa, KYC | No para uso personal |
| Fintoc | Aprobado como IFPE en México. [V] Precios no encontrados. | Cuenta empresa | Poco práctico |
| Finerio Connect | Agregador mexicano; precios no encontrados. | Contrato | Poco práctico |
| Prometeo | "Contactar ventas" (Capterra). [V] | Contrato | Poco práctico |
| SPEI / CoDi | Rieles de pago, no feeds de lectura de movimientos para el usuario. [I] | n/a | No aplica para lectura |
| Correos de notificación bancaria (Gmail/IMAP) | BBVA y otros envían correos de aviso. Segundo canal de captura para reconciliar. [I] | Requiere acceso a correo (OAuth local) | Opcional, medio esfuerzo, plantillas frágiles |
| Estado de cuenta PDF | Mensual, completo (MSI, comisiones, intereses). Parseo local de texto del PDF (PDFBox/pdfium). [I] | Esfuerzo de parser por banco; PDFs con contraseña | **Recomendado** como reconciliación |
| CSV/OFX | Algunos bancos permiten exportar movimientos (BBVA web: descarga de movimientos). [?] | Manual | **Recomendado** como complemento |

**Recomendación (uso personal, 100% local)**: (1) notificaciones como captura en tiempo real; (2) importación mensual de estado de cuenta PDF y/o CSV para reconciliar y cubrir huecos; (3) captura manual rápida (widget/atajo) para efectivo y lo no notificado; (4) correo como tercer canal solo si se justifica. No usar agregadores comerciales: requieren credenciales bancarias en terceros, contrato y costo, e incumplen el objetivo local.

## 6. Especificación del parser

### Normalización
- Texto: `NFKC`, reemplazar ` ` por espacio, colapsar espacios, conservar mayúsculas para el comercio. Quitar el sufijo ". Esta información te ayuda..." solo para extracción, no del crudo.
- Monto: regex `\$\s?(?<amt>\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)`. Normalizar: quitar comas, `BigDecimal` -> centavos `Long` (`1,500.00` -> 150000; `184.71` -> 18471). Rechazar monto 0 o con formato de coma decimal europeo salvo parser específico. Si hay varios montos, usar el que sigue a "de " o al comercio según parser, nunca el primero a ciegas.
- Meses: mapa `enero..diciembre` -> 1..12 (también abreviaturas `ene, feb, mar, abr, may, jun, jul, ago, sep|sept, oct, nov, dic`), comparar sin acentos y en minúsculas.
- Hora: `(\d{1,2}):(\d{2})\s?h` con zona `America/Mexico_City` (hoy sin DST desde 2022 [I]; usar tzdata del sistema de todos modos).
- Cuenta: `\*(\d{4,5})` -> conservar solo los últimos 4 (`*51428` -> `1428`). OJO: en "Abono" aparece `*51428` (5 dígitos) vs `*1428` en el cargo; tratar `*5` como probable prefijo/typo del banco y comparar por últimos 4; marcar `accountHintRaw`.

### Fecha sin año (formato 1)
Combinar día+mes con año de `postTime`; si el resultado cae más de ~7 días en el futuro respecto a `postTime`, restar un año (cruce de año nuevo). Si la diferencia con `postTime` es mayor a 2 días, bajar confianza de fecha. Respaldo: si la notificación se procesa con retraso, `postTime` puede ser posterior a la hora impresa; la hora impresa manda para `occurredAt`, `postTime` para `capturedAt`.

### Formato 1: título "Compra con TDD"
Texto: `Compra con TDD en EBANX 1*SHEIN1 $184.71 24 noviembre 10:43h`
```
^Compra con (?<medio>TDD|TDC)\s+en\s+(?<comercio>.+?)\s+\$(?<monto>[\d,]+(?:\.\d{2})?)\s+(?<dia>\d{1,2})\s+(?<mes>[a-záéíóú]+)\s+(?<hh>\d{1,2}):(?<mm>\d{2})\s?h$
```
-> kind `CARGO_TARJETA` (medio TDD=débito; TDC=crédito si existiera [?]), comercio crudo `EBANX 1*SHEIN1`, comercio normalizado `SHEIN` (regla: quitar prefijo procesador `EBANX 1*` y sufijo numérico). Cuenta: no viene; mapear TDD -> cuenta de débito por defecto del banco o pedir última cifra [?]. Confianza típica 0.85 (sin cuenta -0.0 pero sin últimos 4: usar 0.8).

### Formato 2: título "Aviso de cargo en tu cuenta"
Texto: `Tienes un cargo a tu cuenta *1428 de $1,500.00. Esta información te ayuda ... Abre para más detalles. 23 de noviembre de 2026, 17:42 h`
```
^Tienes un cargo a tu cuenta \*(?<cta>\d{4,5}) de \$(?<monto>[\d,]+(?:\.\d{2})?)\..*?(?<dia>\d{1,2}) de (?<mes>[a-záéíóú]+) de (?<anio>\d{4}),\s+(?<hh>\d{1,2}):(?<mm>\d{2}) ?h\s*$   (modo DOTALL)
```
-> kind `CARGO_CUENTA` (sin comercio: puede ser compra, transferencia, retiro, domiciliación). Confianza 0.7 sin comercio; es el candidato típico a duplicado de un Formato 1 o a transferencia propia. Fecha completa: dateConfidence alta. Nota: el ejemplo muestra "2026" y la fecha actual es nov-2026, coherente.

### Formato 3: título "BBVA"
Texto: `Abono a tu cuenta *51428 de $500.00`
```
^Abono a tu cuenta \*(?<cta>\d{4,6}) de \$(?<monto>[\d,]+(?:\.\d{2})?)\s*$
```
-> kind `ABONO`, sin fecha (usar `postTime`, dateConfidence media), sin concepto (origen desconocido: nómina, transferencia propia, devolución). Confianza 0.6 -> registrar pendiente; sugerir regla por monto/hora.
Parser fallback (último en la lista): detecta `cargo|compra|pago|retiro|abono|depósito|transferencia` + monto; confianza máx 0.45, siempre a revisión.

### Modelo de eventos (event sourcing local)
- `NotificationReceived {rawId, pkg, key, postTime, title, text, bigText, subText, receivedAt}`
- `NotificationParsed {rawId, parserId, parserVersion, candidate, confidence}`
- `ParseFailed {rawId, reason}`
- `MovementCreated {movId, candidate, sources[]}` / `MovementMerged {movId, rawId}` / `MovementUpdated {movId, patch}`
- `DuplicateSuspected {movIdA, movIdB, score}` / `DuplicateResolved {..., decision}`
- `ReviewItemOpened {movId, reasons[]}` / `ReviewResolved {movId, action}`
- `TransferLinked {groupId, legs[]}`, `RefundLinked {refundMovId, originalMovId}`
- `RuleCreated/RuleApplied/RuleDisabled`
- `StatementImported {fileHash, bank, period}` / `Reconciled {movId, statementLineId, status}`
- `ListenerConnected/Disconnected {ts}` (para auditar huecos de captura)
Derivar el estado (movimientos, saldos) por proyección; reprocesar crudo al mejorar parsers (`parserVersion`).

## 7. Riesgos y datos faltantes

Riesgos: (1) HyperOS mata el servicio -> huecos de captura; mitigar con watchdog + reconciliación mensual. (2) BBVA cambia textos sin aviso -> parser deja de coincidir; alertar si hay notificaciones del paquete sin parsear (tasa de fallos). (3) Duplicados entre vías y falsos duplicados. (4) Sin cuenta en el Formato 1 ni comercio en 2/3 -> clasificación ambigua. (5) Cuenta `*51428` vs `*1428` (5 vs 4 dígitos). (6) Privacidad: el crudo contiene datos financieros; cifrar con Keystore, sin permiso INTERNET en el módulo de captura idealmente, excluir de backups en la nube. (7) Android 15/16: ajustes restringidos y redacción de contenido sensible. (8) Fecha sin año en cruce de año. (9) Notificaciones de otras apps pueden contener datos que no se necesitan: lista blanca estricta.

Capturas/datos que pedir al usuario:
1. Capturas de TODAS las variantes de notificación BBVA: compra TDC, compra TDD en línea y en terminal, retiro ATM, SPEI enviado/recibido, pago de TDC, domiciliación, devolución, comisión, MSI, USD (tachar números sensibles).
2. Para cada banco/app adicional que use: ejemplo de cargo, abono, transferencia y pago de tarjeta + el paquete (`adb shell pm list packages`).
3. Una exportación (CSV/PDF) de un mes de estado de cuenta BBVA, con datos sensibles recortados, para diseñar el importador.
4. Qué cuentas/tarjetas tiene y sus últimos 4 (TDD, TDC, cuentas), y si `*51428` es realmente `*1428`.
5. Versión exacta de HyperOS y comportamiento observado (¿se pierde la captura tras reiniciar o bloquear?).
6. Preferencia MSI (devengado vs flujo) y tratamiento del efectivo.
7. Si se instalará por APK (ajustes restringidos) o por tienda.

## Fuentes
- https://developer.android.com/reference/android/service/notification/NotificationListenerService
- https://gist.github.com/xinghui/b2ddd8cffe55c4b62f5d8846d5545bf9
- https://www.mintlify.com/ivangonzalezg/react-native-background-guardian/concepts/oem-restrictions
- https://coldfusion-example.blogspot.com/2026/02/programmatically-requesting-autostart.html
- https://kiwix.lema.org/stackoverflow.com_en_all_2023-11/questions/47145722/how-to-deal-with-huawei-s-and-xiaomi-s-battery-optimizations
- https://reports.exodus-privacy.eu.org/en/reports/570242
- https://appgoblin.info/apps/com.bancomer.mbanking
- https://www.bbva.mx/personas/apps/bbva2.html
- https://chambers.com/practice-guides/guides/fintech-2026/mexico/trends-and-developments
- https://openbankingtracker.com/blog/open-banking-in-mexico-eight-years-of-promise-still-waiting-on-the-regulations
- https://openbankingtracker.com/regulation/mexico-open-finance
- https://belvo.com/plans-and-pricing/
- https://support.belvo.com/hc/en-us/articles/360005806958-How-much-does-Belvo-cost
- https://www.capterra.com/p/265740/Prometeo/
- https://www.cbinsights.com/compare/belvo-vs-finerio-connect
