# QA en dispositivo: Poco X8 Pro (HyperOS)

Lista de comprobacion manual. Marca cada punto; anota cualquier desviacion con captura de pantalla. Las etiquetas de ajustes de HyperOS cambian por version: si no encuentras un texto, busca la funcion equivalente.

Preparacion (en el Mac, con el SDK): `GASTOS_KEYSTORE=... android/build.sh` (o `--debug` para depurar con `chrome://inspect`). Usa SIEMPRE el mismo keystore: otra firma no actualiza la app y borra los datos.

## 1. Instalacion y "Configuracion restringida"
- [ ] Copiar el APK al telefono e instalarlo (permitir "instalar apps desconocidas" para el origen). Si HyperOS muestra un analisis de seguridad, continuar.
- [ ] Abrir la app una vez. Debe mostrar la pantalla de inicio sin errores y sin pedir permisos de red.
- [ ] Android 13+ bloquea el acceso a notificaciones de apps instaladas por APK ("Ajuste restringido"). Antes de activar el acceso: Ajustes > Aplicaciones > Administrar aplicaciones > Gastos > menu de tres puntos (arriba a la derecha) > **Permitir ajustes restringidos** (confirmar con huella/PIN). Android 15/16 pueden exigirlo tambien tras actualizar el APK.
- [ ] Si el menu de tres puntos no aparece: intentar activar el acceso una vez (saldra el aviso de ajuste restringido) y volver a Info de la app.

## 2. Acceso a notificaciones
- [ ] Desde la app, el boton de configuracion abre Ajustes > Acceso a notificaciones. Activar "Gastos".
- [ ] Volver a la app: el estado debe pasar a "activo" (`enabledInSettings = true`) y registrar un evento `connected`.
- [ ] Verificar el paquete de BBVA: `adb shell pm list packages | grep -i bancomer` debe dar `com.bancomer.mbanking`. Si es otro, anadirlo en `meta.package_allowlist` (JSON o lista separada por comas).

## 3. Autostart, bateria y "bloquear en recientes"
- [ ] Boton de autostart: abre Seguridad > Inicio automatico (o, si no resuelve, Info de la app). Activar **Inicio automatico** para Gastos.
- [ ] Boton de bateria: abre la lista de optimizacion; en Info de la app > Ahorro de bateria elegir **Sin restricciones**.
- [ ] Ajustes > Bateria: desactivar modos de ahorro agresivos para Gastos y para BBVA (BBVA tampoco debe estar restringida o su aviso no se emite).
- [ ] Recientes: mantener pulsada la tarjeta de Gastos > icono del candado (**Bloquear**). Comprobar que "limpiar todo" no la cierra.
- [ ] En Info de BBVA: notificaciones activadas, sin silenciar.

## 4. Captura por tipo de aviso
Para cada tipo, provocar o esperar el aviso real, y despues abrir la app y revisar `raw_notifications` / "sin interpretar". Marca el resultado.
- [ ] Compra con tarjeta de debito (formato conocido): fila nueva con titulo/texto, `redacted=0`.
- [ ] Compra con tarjeta de credito.
- [ ] Transferencia saliente / SPEI enviado.
- [ ] Abono / SPEI recibido.
- [ ] Pago de tarjeta de credito.
- [ ] Retiro en cajero.
- [ ] MSI, compra en USD, domiciliacion, devolucion, comision (cuando existan).
- [ ] Aviso repetido (mismo texto dos veces): no duplica la fila si es la misma notificacion; dos compras identicas distintas SI se conservan (distinto `post_time`).
- [ ] Con la app cerrada (deslizada fuera de recientes, estando bloqueada en recientes): llega un aviso y aparece al abrir la app. Con la pantalla bloqueada tambien.
- [ ] Aviso con contenido oculto (Ajustes > Notificaciones > en pantalla de bloqueo: ocultar contenido): comprobar si llega con texto o como `redacted=1`.
- [ ] Una notificacion de otra app (no en lista blanca) NO deja fila.

## 5. Reinicio y rebind
- [ ] Reiniciar el telefono, NO abrir Gastos, esperar 2 minutos, provocar un aviso de BBVA, abrir Gastos: el aviso esta y hay un evento `connected` posterior al arranque.
- [ ] Con permiso activo, forzar parada (Info de la app > Forzar detencion), provocar un aviso. Anotar si el servicio se revincula solo (en muchos telefonos tras forzar detencion NO se revincula hasta abrir la app: esperado; la app debe mostrar el aviso de salud).
- [ ] Revisar `listener_events`: pares `disconnected` + `rebind` cuando el sistema desconecta el servicio.
- [ ] Al conectar, avisos aun presentes en la barra se recuperan (dejar un aviso de BBVA sin descartar, forzar desconexion/reconexion y comprobar que no se duplica).

## 6. Apagado y huecos
- [ ] Apagar el telefono 10 minutos; generar una compra durante ese lapso; encender. El aviso no llegara al telefono (huecos inevitables): la app debe mostrar "ultimo aviso leido hace X" coherente y permitir captura manual.
- [ ] Con el modo avion / sin datos: la captura sigue funcionando (todo es local).

## 7. Filtro de OTP / claves
- [ ] Provocar un aviso de BBVA con clave de un solo uso o codigo de verificacion (ejemplo: pedir un codigo al iniciar sesion). Resultado esperado: NO hay fila en `raw_notifications` con ese texto; hay un evento `filtered_otp` con detalle = paquete, sin contenido.
- [ ] Verificar que un aviso de compra normal que contiene "terminacion 1234" y monto NO se filtra.
- [ ] Verificar que un SPEI con "clave de rastreo" NO se filtra por error.
- [ ] Anotar falsos positivos: texto exacto del aviso legitimo descartado, para ajustar el filtro.

## 8. FLAG_SECURE y privacidad
- [ ] Captura de pantalla dentro de la app: el sistema la bloquea ("no se permite tomar capturas").
- [ ] Recientes: la miniatura de Gastos aparece en negro.
- [ ] Grabacion de pantalla: la app aparece en negro.
- [ ] `adb shell dumpsys package mx.gastos.app | grep -i permission`: sin `INTERNET`.
- [ ] Build release: `chrome://inspect` NO lista el WebView. Build `--debug`: si lo lista.

## 9. Bloqueo biometrico
- [ ] Activar el bloqueo en Ajustes de la app (llama a `GastosDB.setLockEnabled(true)`). Cerrar y abrir la app: pide huella/rostro o PIN del telefono.
- [ ] Cancelar el dialogo: la pantalla "Gastos bloqueado" sigue; el boton "Desbloquear" reabre el dialogo; Atras manda la app a segundo plano.
- [ ] Ir a otra app < 30 s y volver: NO pide desbloqueo. Estar fuera > 30 s y volver: SI lo pide.
- [ ] Bloquear y desbloquear la pantalla del telefono dentro de la app (> 30 s): pide desbloqueo al volver.
- [ ] Desactivar el bloqueo: deja de pedirlo.
- [ ] Rotar el telefono y cambiar tamano de fuente (200 %) con la app desbloqueada: no pide desbloqueo ni pierde estado.
- [ ] Intentar activar el bloqueo sin PIN/huella en el telefono: el puente lo rechaza (`forbidden`); la UI debe explicar que primero se configura un bloqueo de pantalla.
- [ ] Con el bloqueo activo, quitar el PIN de pantalla del telefono y abrir Gastos: aparece el aviso "bloqueo activado pero sin credencial" con el boton "Abrir ajustes de seguridad", y NO se puede continuar. Volver a poner un PIN y pulsar "Desbloquear" funciona.
- [ ] Desactivar el bloqueo desde Ajustes pide huella/PIN antes de aplicarse; cancelar el dialogo deja el bloqueo activo.

## 9b. Archivos, respaldos y borrado nativo
- [ ] Guardar respaldo: el selector del sistema se abre, se elige carpeta/nombre y el archivo aparece (verificar con Archivos). Cancelar el selector devuelve `cancelled` sin error visible.
- [ ] Restaurar: el campo de archivo abre el selector (ACTION_OPEN_DOCUMENT) y entrega el archivo elegido a la UI.
- [ ] Crear respaldo local varias veces (5+): en `files/backups/` quedan solo las 3 copias mas recientes (`adb shell run-as mx.gastos.app ls files/backups`, solo build debug).
- [ ] "Borrar todos mis datos": tras terminar, `raw_notifications` y `listener_events` estan vacias, `files/backups/` no existe, el bloqueo queda desactivado, y el trigger append-only sigue activo (un `UPDATE raw_notifications SET title='x'` desde el puente sigue rechazado).

## 10. WebView / seguridad de la UI
- [ ] Un comercio con texto `<img src=x onerror=alert(1)>` se ve como texto literal.
- [ ] Ningun enlace externo abre navegador ni navega dentro de la app.
- [ ] Barra de estado y de navegacion oscuras y transparentes; el contenido respeta muesca y gestos (variables `--safe-*`).
- [ ] Teclado abierto: el campo enfocado queda visible (la vista se encoge al teclado).

## 11. Tiempos objetivo (cronometro propio)
- [ ] Arranque en frio hasta Inicio con datos < 1.5 s (con 5 000 movimientos).
- [ ] Aviso recibido -> fila en `raw_notifications` < 2 s (verificar por `received_at - post_time`).
- [ ] Abrir la app con 50 avisos sin procesar: procesarlos y mostrar movimientos < 2 s.
- [ ] Desplazamiento de la lista de movimientos fluido (sin tirones visibles) en 60 Hz y 120 Hz.
- [ ] `backupDb()` con la base real < 1 s; el archivo abre con SQLite (`sqlite3 gastos-<ts>.db .tables`).
- [ ] Tras 24 h sin abrir la app: sin huecos en `listener_events` (sin `disconnected` sin su `connected` posterior).
