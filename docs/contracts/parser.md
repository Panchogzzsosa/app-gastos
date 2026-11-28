# Contrato: parsers, procesador y reglas

Solo el líder edita. **Agente Automatización** posee `app/js/parsers/**` y sus tests/fixtures. **Agente Lógica** posee `app/js/ledger/**`. Detalle de investigación: `docs/research/02-automatizacion.md`.

## Entrada: `RawNotification`
Fila de `raw_notifications` como objeto: `{id, package, sbn_key, post_time, received_at, title, text, big_text, sub_text, redacted}`. El crudo nunca se modifica.

## Interfaz `NotificationParser` (módulo ES por parser, registrado en `parsers/registry.js`)
```js
export default {
  id: 'bbva.compra_tdd', version: 1, packages: ['com.bancomer.mbanking'],
  canHandle(raw) -> boolean,           // barato, por paquete + título/patrón
  parse(raw) -> ParsedCandidate | null // puro, sin I/O, sin Date.now(): usa raw.post_time
}
```
`registry.parseRaw(raw) -> {candidate, parserId} | {candidate:null, reason}`: prueba parsers por especificidad; el último es un `fallback` (confianza máx 0.45). Contenido `redacted` → `reason:'redacted'`.

## `ParsedCandidate`
```
{ bank:'bbva', kind: 'CARGO_TARJETA'|'CARGO_CUENTA'|'ABONO'|'TRANSFER_OUT'|'TRANSFER_IN'|'PAGO_TDC'|'RETIRO_ATM'|'DESCONOCIDO',
  direction:'in'|'out', amountCents:int>0, currency:'MXN',
  merchantRaw:string|null, merchantNorm:string|null,
  accountLast4:string|null, accountHintRaw:string|null,
  occurredAt:ms, dateConfidence:'high'|'medium'|'low', capturedAt:ms,
  parserId, parserVersion, confidence:0..1, fieldsMissing:string[] }
```
Año ausente: usar año de `post_time` (zona `America/Mexico_City`); si la fecha resulta > 7 días posterior a `post_time`, restar un año. Fecha totalmente ausente (abono) → `occurredAt = post_time`, `dateConfidence='medium'`. Cuenta: `*(\d{4,6})` → últimos 4. Montos: `parseAmountToCents` de `core/money.js`.

## Confianza y umbrales (procesador, en `ledger/`)
Puntaje según `02-automatizacion.md` §3. ≥0.80 → `status='confirmed'`; 0.50–0.80 → `'pending'` (cuenta en saldos, marcado); <0.50 → solo `review_items`, sin saldo; sin monto → nunca movimiento (`process_status='failed'`, visible en "sin interpretar").

## Procesador `ledger/processor.js`
`processPending({db, now, limit})` toma `raw_notifications` con `processed_at IS NULL` en orden de `post_time`, para cada una: parsear → resolver cuenta (por `account_aliases`/last4) → dedupe → reglas → insertar movimiento (con `raw_id` UNIQUE, idempotente) + `movement_sources` + `review_items` si aplica + `movement_history` → marcar `processed_at/process_status`. Todo el lote de una notificación en una transacción. Candado: una sola ejecución a la vez. Reprocesar el mismo crudo no duplica nada.

## Dedupe (`ledger/dedupe.js`)
- Técnica: la garantiza el `UNIQUE` de `raw_notifications`.
- Semántica: fusiona solo si **tipos distintos** (`CARGO_TARJETA` + `CARGO_CUENTA`), misma cuenta (o una sin cuenta), mismo monto y |Δt| ≤ 10 min (comercio igual permite hasta 10 min; sin comercio coincidente solo 2 min). Dos avisos del **mismo** tipo y monto NO se fusionan (dos cafés de $30). Ante duda: ambos se conservan y se abre `review_items` con razón `possible_duplicate`.

## Reglas (`ledger/rules.js`)
`match_json`: `{bank?, accountLast4?, kind?, merchantEquals?, merchantContains?, merchantRegex?, descriptionContains?, amountMin?, amountMax?, amountEquals?}`. `action_json`: `{setCategoryId?, setMerchantNorm?, setKind?, setIncomeType?, setIsSaving?, setAccountId?, ignore?, addTags?}`. Gana mayor `priority`, luego la más específica (más claves en match). Cada aplicación registra `movement_history(actor='rule')` y `hits++`. Aprendizaje: al corregir categoría, ofrecer regla por `merchant_norm`; sugerir tras 2 correcciones iguales. Siempre explicable ("clasificado por regla #id") y reversible.

## Normalización de comercio
Mayúsculas, sin acentos, quitar prefijos de procesador (`EBANX 1*`, `MP*`, `PAYPAL *`, `CLIP MX*`, `STP`), sufijo numérico pegado y espacios múltiples. `EBANX 1*SHEIN1` → `SHEIN`.

## Fixtures y pruebas obligatorias (Automatización)
`tests/fixtures/bbva/*.json` con `{raw, expected}`. Mínimo: los 3 formatos reales (textos exactos en `02-automatizacion.md` §6), variantes con año nuevo (diciembre→enero), monto con miles, monto sin centavos, texto desconocido (→fallback/`DESCONOCIDO`), contenido redactado, texto con `<img onerror=…>` (debe pasar como texto, sin romper). Un parser nuevo = clase + fixtures.

## Adenda (líder, 2026-11-27) tras la entrega de parsers
- **Un `CARGO_CUENTA` o `ABONO` sin comercio NUNCA pasa a `confirmed` automáticamente**, aunque el puntaje (+0.10 por cuenta mapeada) supere 0.80: se limita a `pending` y se abre `review_items` (`reasons: ['no_merchant']`). Motivo: puede ser compra duplicada de un aviso de tarjeta, retiro, transferencia propia o ahorro.
- El procesador llama `isSensitive(raw)` **antes** de guardar texto/crear nada (el contrato de captura ya lo filtra en Java; JS lo repite como segunda barrera) → `process_status='ignored'`.
- `capturedAt = raw.post_time`.
- Los parsers devuelven `parseRaw(raw)` con `reason` ∈ `redacted|package_not_allowed|sensitive|empty|invalid_raw|unparsed`. `redacted`/`unparsed` → fila "sin interpretar" visible (`process_status='failed'`); `sensitive`/`package_not_allowed` → `ignored`.
- `CARGO_TARJETA` (TDD/TDC) no distingue débito de crédito: la cuenta se resuelve por alias; si no hay, queda `account_id NULL` + revisión `account_unmapped`.
