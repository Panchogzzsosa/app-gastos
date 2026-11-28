# Seguridad y privacidad

Fecha: 2026-11-27. Alcance: app Android (WebView + JS vanilla) con captura de avisos de BBVA. Autor: agente de seguridad y respaldo.

## 1. Modelo de amenazas (breve y honesto)

**Qué se protege:** movimientos, saldos y avisos bancarios del usuario, frente a (a) apps o servidores externos, (b) alguien que tome el teléfono desbloqueado por un momento o lo mire por encima del hombro, (c) pérdida del teléfono.

**Qué NO se protege:** un teléfono con root/malware con privilegios, un atacante con acceso físico y tiempo (extracción forense del almacenamiento), ni al usuario contra sí mismo. La base de datos NO está cifrada en reposo.

| Medida | Qué da | Límite |
|---|---|---|
| Sin permiso `INTERNET` (AndroidManifest.xml:4) y CSP `connect-src 'none'` | Ningún dato sale por red desde la app; no hay nube que filtrar. | No impide que el usuario comparta un archivo a mano ni que otra app con permisos lea pantalla/accesibilidad. |
| Almacenamiento privado del app (`gastos.db`, `allowBackup=false`) | Otras apps no leen la base; no va a Google Backup ni `adb backup`. | En teléfono con root o desbloqueado por USB/forense se puede copiar. Desinstalar borra todo. |
| `FLAG_SECURE` (MainActivity.java:54) | Sin capturas ni miniatura en recientes; no se graba la pantalla. | No protege de una cámara externa. |
| Bloqueo biométrico/PIN (MainActivity.java:252-294) | Un tercero con el teléfono desbloqueado no abre la app (se re-pide tras 30 s). | Es una pantalla encima del WebView: protege la UI, no cifra los datos. Si no hay biometría ni PIN del sistema, se abre sin pedir nada (ver H-06). |
| SQLite sin cifrar en reposo | Decisión: SQLCipher/Keystore obligaría a añadir una librería nativa (el build es manual, sin Gradle) y la clave debería vivir en el mismo teléfono, así que contra un atacante con acceso al almacenamiento y al dispositivo desbloqueado aportaría poco. La defensa real es el cifrado de disco de Android (activo por defecto con bloqueo de pantalla). | Un volcado del almacenamiento de una app expone los datos. Mitigación futura posible: clave en Android Keystore con autenticación de usuario. |
| Respaldos cifrados (`app/js/backup/crypto.js`) | PBKDF2-SHA256 (600 000 iteraciones, mínimo exigido 310 000), sal de 16 bytes, AES-256-GCM, IV de 12 bytes nuevo por archivo, cabecera autenticada (AAD). Contraseña incorrecta o archivo alterado fallan con el mismo error. | La seguridad es la de la contraseña: si es débil, se puede adivinar sin conexión. El medidor orienta, no garantiza. El CSV NO va cifrado. |
| Filtro de OTP/claves (CaptureService.java:278-302) | Los avisos que parecen códigos de un solo uso no se guardan (solo un evento sin contenido). | Es heurístico (palabras clave + número suelto): puede dejar pasar o filtrar de más. |
| Retención del crudo (`purgeProcessed`, 90 días por omisión) | El texto original de los avisos no se acumula para siempre. | Solo borra filas ya procesadas; mientras tanto el texto crudo (con montos, últimos 4 dígitos y comercios) está sin cifrar en la base. |

**Respaldo cifrado y avisos crudos:** la casilla "incluir avisos crudos" está apagada por omisión porque el texto original es lo más sensible. Esos avisos se guardan solo como archivo histórico: el puente Java prohíbe reinsertarlos, así que **no se restauran**.

**Borrado:** "Borrar todos mis datos" vacía las tablas de JS en una transacción. Los avisos crudos, eventos del servicio, copias en `files/backups/` y preferencias nativas solo los puede borrar Java (ver peticiones al líder).

## 2. Auditoría del código actual

Método: lectura de `android/src/**`, `app/js/db`, `app/js/app`, `app/js/views`, `app/js/ui` y búsqueda de patrones (`innerHTML`, `console.*`, `Log.*`, SQL con plantillas, `href` dinámicos). No se ejecutó la app en un dispositivo ni se hizo fuzzing del validador SQL. Severidad: Alta / Media / Baja / Info.

### Hallazgos

| ID | Sev. | Dónde | Hallazgo | Recomendación |
|---|---|---|---|---|
| H-01 | Media | android/.../DbBridge.java:630-637 | El validador solo bloquea DDL si un token es EXACTAMENTE `raw_notifications`/`listener_events`. `DROP TRIGGER raw_notifications_no_update` (nombre distinto) pasa, y desactiva la protección append-only. El adaptador de pruebas sí lo bloquea (`tests/helpers/testdb.js`, regex `drop trigger`): hay discrepancia Java/pruebas. Exige JS comprometido, pero la protección es la razón de ser del trigger. | Rechazar todo `DROP/CREATE/ALTER TRIGGER`, `DROP/CREATE INDEX` y cualquier DDL con tokens que contengan `raw_notifications`/`listener_events` como prefijo; añadir caso a las pruebas de paridad. |
| H-02 | Media | DbBridge.java:461 (`PROTECTED`) | La tabla `meta` no está protegida: JS (o XSS) puede escribir `package_allowlist` y hacer que CaptureService guarde notificaciones de CUALQUIER app (mensajes, OTP de otras apps), o `retention_days`. | Proteger `meta` contra escritura desde el puente; que JS use métodos dedicados con validación. |
| H-03 | Media | ajustes.js:47-50, DbBridge.java:153-173, migrate.js:40 | "Crear respaldo ahora" copia la base SIN cifrar a `files/backups/` (privado, inaccesible para el usuario, sin rotación) y muestra la ruta. Da falsa sensación de respaldo (desinstalar lo borra) y acumula copias de datos sensibles. `migrate` también crea una copia por migración. | Rotar (conservar p. ej. 3), y reemplazar el botón por el flujo de `#/ajustes/respaldo` (cifrado y guardado fuera de la app). |
| H-04 | Media | MainActivity.java:125-154 | Sin `WebChromeClient.onShowFileChooser`, `<input type=file>` no hace nada en el WebView: no se puede restaurar. Sin `DownloadListener`/`saveFile`, no se puede guardar un respaldo (funcional, no de seguridad, pero deja al usuario sin respaldo real). | Ver "Peticiones al líder". |
| H-05 | Media | DbBridge (todas las `@JavascriptInterface`), bridge.md "Adenda" | El puente se expone en todos los frames (limitación del framework). La mitigación (CSP `frame-src 'none'`, bloqueo de HTML a subframes, MainActivity.java:171) es correcta pero depende de que NUNCA haya XSS: con XSS el atacante lee/borra toda la base y desactiva el bloqueo. | Mantener el lint estático (`tests/views/lint-static.test.js`); añadir `base-uri 'none'; form-action 'none'` a la CSP (H-09). |
| H-06 | Baja | MainActivity.java:257-262 | Con el bloqueo activado, si el sistema no tiene biometría ni credencial inscrita, `authenticate()` desbloquea sin pedir nada (falla abierto). | Avisar en Ajustes al activar el bloqueo si no hay credencial; o exigirla. |
| H-07 | Baja | DbBridge.java:236-244 | `setLockEnabled(false)` lo puede llamar cualquier JS sin autenticación. | Pedir autenticación para desactivarlo (o aceptar el riesgo, ya cubierto por H-05). |
| H-08 | Baja | DbBridge.java:429-445, 169 | `fail()` devuelve `t.getMessage()` crudo (puede incluir SQL y rutas) y `backupDb` devuelve la ruta absoluta. Solo lo ve el WebView propio, pero se muestra en pantalla/errores. | Mensajes genéricos por código; no exponer rutas. |
| H-09 | Baja | MainActivity.java:35-36 | La CSP no define `base-uri` ni `form-action` (no heredan de `default-src`). | Añadir `base-uri 'none'; form-action 'none'`. |
| H-10 | Baja | CaptureService.java:278-302 | Filtro de OTP heurístico: un código sin palabra clave cercana, o con palabras no listadas, se guarda. El texto crudo queda sin cifrar hasta la retención. | Aceptado; documentar al usuario. Considerar guardar el crudo redactado tras procesarlo. |
| H-11 | Baja | app/js/views/plan-calendario.js:23 | `href: e.href` viene de datos calculados; hoy son rutas internas `#/...`. Si algún día un href incluyera texto del usuario, `javascript:` sería un vector (la CSP lo bloquea sin `unsafe-inline`). | Validar que `href` empiece con `#/` en `dom.js`. |
| H-12 | Info | app/js/db/repo/sql.js:12,20; movements.js:114; rules.js:45 | Hay SQL armado con plantillas, pero los nombres de columna/tabla salen de listas blancas (`assertKnown`, constantes) y los valores van siempre como parámetros. No se encontró inyección SQL. | Mantener `assertKnown` en cualquier repo nuevo. |
| H-13 | Info | `app/js`, `android/src` | Sin `console.*`, `Log.*` ni `printStackTrace`: no se escriben datos sensibles en logs. `innerHTML`/`eval`/`document.write` prohibidos por lint. Los errores globales no muestran detalle (boot.js:25-33). | Mantener. |
| H-14 | Info | MainActivity.java:119-124,136-142 | WebView bien cerrado: sin acceso a archivos ni contenido, solo HTTPS del host propio, navegación externa bloqueada, depuración solo si el APK es debug, `FLAG_SECURE`, mixed content bloqueado. | Mantener. |
| H-15 | Info | boot.js:36-66, services.js | Carreras: `processAndRefresh` tiene candado local (`busy`); las escrituras múltiples de repos van en `db.transaction`. La exportación lee tabla por tabla (sin instantánea global): el respaldo se valida después y `integrity_problems` avisa si algo quedó inconsistente. No se auditó a fondo la concurrencia entre `processPending` y la UI. | Si se desea instantánea exacta, un método Java `exportSnapshot`. |
| H-16 | Info | Manifiesto | `CaptureService` exportado pero protegido con `BIND_NOTIFICATION_LISTENER_SERVICE` (solo el sistema); `MainActivity` exportada solo como launcher; sin permisos peligrosos; `usesCleartextTraffic=false`. | Mantener. |

### Validación de entradas (JS)
`setSetting`, `requireCents`, `requireInt` y `assertKnown` validan tipos y rangos; las vistas usan `textContent` vía `h()`. El módulo de respaldo valida con una lista blanca de columnas (`backup/spec.js`), tipos, enums, claves únicas y foráneas, partes que suman el total, JSON interno y topes de tamaño; un respaldo malicioso (aunque venga cifrado con una contraseña conocida) no puede insertar columnas, tablas ni valores fuera del esquema, y todo se escribe con parámetros enlazados en una sola transacción.

### Manejo de contraseñas y secretos
La contraseña del respaldo no se guarda, no se registra y se normaliza a NFC; los campos se vacían tras usarse (limitación: las cadenas JS no se pueden borrar de memoria con certeza). No hay secretos en el código.

## 3. Peticiones al líder (cambios fuera de mi propiedad)
Ver el informe final: métodos Java `saveFile`, selector de archivos, `wipeNativeData`, rotación de respaldos, y las correcciones H-01/H-02.
