# Contrato: puente Java ↔ JS (`window.GastosDB`)

Solo el líder edita. Implementa Java: **Agente Android** (`DbBridge.java`). Implementa el cliente JS: **Agente Datos** (`app/js/db/bridge.js`). Las pruebas Node usan un *adaptador de prueba* con la misma firma sobre `node:sqlite`.

## Modelo
Una sola base `gastos.db` en almacenamiento privado, abierta por UN `SQLiteOpenHelper` singleton (creado en `GastosApp extends Application`), WAL + `busy_timeout=5000`. Servicio y WebView comparten ese helper. Único escritor de tablas de JS = JS; el servicio solo `INSERT`a en `raw_notifications`/`listener_events`.

## API Java (`@JavascriptInterface`, todas síncronas, devuelven JSON string)
Todas reciben `paramsJson` = arreglo JSON de valores tipados: número entero→`bindLong`, número decimal→`bindDouble`, string→`bindString`, `null`→`bindNull`, booleano→0/1. **Nunca** se interpolan valores en el SQL.

| Método | Entrada | Salida |
|---|---|---|
| `query(sql, paramsJson)` | un `SELECT` | `{"ok":true,"rows":[{col:val,…}],"truncated":false}` (máx **2000** filas; si excede, `truncated:true`) |
| `exec(sql, paramsJson)` | un `INSERT/UPDATE/DELETE/CREATE…` | `{"ok":true,"changes":n,"lastId":n}` |
| `transaction(stmtsJson)` | `[{"sql":"…","params":[…]},…]` | `{"ok":true,"results":[{changes,lastId},…]}`; todo o nada |
| `queryBatch(stmtsJson)` | `[{"sql":"SELECT…","params":[…]},…]` | `{"ok":true,"results":[{rows,truncated},…]}` (una sola llamada para el Inicio) |
| `backupDb()` | — | copia consistente del archivo a `files/backups/gastos-<ts>.db`; `{"ok":true,"path":…}` |
| `listenerStatus()` | — | `{"enabledInSettings":bool,"lastConnectedAt":n,"lastDisconnectedAt":n,"lastPostedAt":n}` |
| `openNotificationAccessSettings()` | — | abre ajustes de acceso a notificaciones |
| `openBatterySettings()` / `openAutostartSettings()` | — | abre la pantalla correspondiente con fallback a ajustes de la app |

Errores: `{"ok":false,"error":"<código>","message":"…"}`; códigos: `bad_sql`, `forbidden`, `constraint`, `io`.

## Lista de rechazo (Java valida antes de ejecutar)
Rechaza (`forbidden`): múltiples sentencias (`;` fuera de literal), `ATTACH`, `DETACH`, `PRAGMA` (excepto los internos del helper), `load_extension`, `VACUUM INTO`, cualquier `UPDATE/DELETE/DROP/ALTER` sobre `raw_notifications`/`listener_events` salvo `UPDATE raw_notifications SET processed_at=?, process_status=? WHERE id=?`. `query/queryBatch` solo aceptan sentencias que empiecen con `SELECT` o `WITH`.

## Cliente JS (`app/js/db/bridge.js`)
Exporta `db.query/exec/transaction/queryBatch(sql, params)` que parsean el JSON y lanzan `DbError` ante `ok:false`. En pruebas se inyecta un adaptador con `setBridge(adapter)`. Paginación obligatoria en repos (`LIMIT/OFFSET`), nunca `SELECT *` sin límite sobre movimientos.

## Seguridad del WebView (lo cumple `MainActivity`)
`setAllowFileAccess(false)`, `setAllowContentAccess(false)`, solo host virtual propio por HTTPS, `shouldOverrideUrlLoading` bloquea todo lo demás, `setWebContentsDebuggingEnabled` solo con bandera debug, el objeto puente solo se inyecta en el frame principal, `FLAG_SECURE`, sin `INTERNET`. La UI usa `textContent` (nunca `innerHTML` con datos) y CSP `default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; frame-src 'none'; object-src 'none'; connect-src 'none'`.

## Manifiesto (lo mantiene el líder)
Permisos: ninguno de red. `POST_NOTIFICATIONS` solo cuando existan recordatorios. Servicio `.CaptureService` con `android.permission.BIND_NOTIFICATION_LISTENER_SERVICE` y filtro `android.service.notification.NotificationListenerService`. `allowBackup=false`. `minSdk 30`, `targetSdk 35`.

## Adenda (líder, 2026-11-27) tras la entrega de Android
Métodos añadidos: `setLockEnabled(bool)` y `isLockEnabled()` → `{"ok":true,"enabled":bool}` (valor en SharedPreferences privadas; JS llama `setLockEnabled` al cambiar `settings.lock_enabled`). `listenerStatus()` incluye además `connectedNow`. `openXxxSettings()` → `{"ok":true,"opened":"autostart|battery|notification_access|app_details"}`. `transaction` rechaza `SELECT` con `bad_sql`. `PRAGMA user_version` queda fijo en 1 (lo usa `SQLiteOpenHelper`; JS no lo toca). El puente se expone en todos los frames (limitación del framework sin androidx); se mitiga con `frame-src 'none'` y bloqueo de HTML a subframes. La cabecera CSP la añade Java: la UI no puede usar `style=""` inline ni `fetch`.

## Adenda 2 (líder, 2026-11-27) tras la auditoría de seguridad
`SqlGuard.java` (validador puro, 79 casos en `android/test/`): solo permite `CREATE TABLE`, `CREATE [UNIQUE] INDEX` y `ALTER TABLE … ADD COLUMN` sobre tablas de JS; prohíbe cualquier mención de `trigger`, `DROP`, `ANALYZE`, `REINDEX`, vistas y tablas temporales; `meta` y `listener_events` son solo lectura desde el puente. Métodos nuevos: `saveFile(fileName, mimeType, base64Data)` (respuesta `{ok,pending,token}` y callback `window.__gastosSaveDone(token,{ok}|{ok:false,error})`), `wipeNativeData()` (JS debe vaciar antes sus propias tablas por la FK de `movements.raw_id`), y `onShowFileChooser` en el WebView. `backupDb()` devuelve `{ok,name}` (sin ruta) y conserva 3 copias. Los mensajes de error son genéricos: la UI no depende de `message`. `setLockEnabled(true)` falla con `forbidden` si no hay credencial de pantalla; `setLockEnabled(false)` exige autenticación. CSP incluye `base-uri 'none'; form-action 'none'`.
