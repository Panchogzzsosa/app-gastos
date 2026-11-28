# Registro de avance

Actualizado: 2026-11-27. Pruebas: `npm test` → 344 pasan, 0 fallan.

## Hecho y verificado
- Investigación: mercado, automatización/Android, dirección visual (`docs/research/`). Plan revisado por un revisor independiente (`docs/PLAN.md` §8).
- Contratos: `docs/contracts/{schema,bridge,parser}.md` (con adendas).
- Parsers BBVA (3 formatos reales + fallback + filtro de OTP): verificados con los textos reales de las capturas.
- Base de datos: migraciones 0001 (núcleo) y 0002 (planeación), repos, estadísticas, compromisos; adaptador de pruebas sobre `node:sqlite`.
- Lógica financiera: resumen "cuánto me queda", dedupe, reglas, transferencias, tarjetas/MSI, presupuestos, recurrentes, pronóstico, metas, deudas, anomalías, asistente local, procesador (idempotente, probado de punta a punta con los 3 avisos reales).
- Sistema de diseño y componentes (`app/css`, `app/js/ui`, `app/styleguide.html`).
- Android: el código Java compila (SDK 35 + JDK 17 instalados con Homebrew); `build.sh` genera un APK firmado (v3) cuyo manifiesto se verificó: sin permisos de red, servicio de notificaciones declarado, `allowBackup=false`, `targetSdk 35`.

## Actualización (2026-11-27, tarde)
- Pruebas: `npm test` → 583 pasan, 0 fallan.
- Integradas y verificadas en navegador con SQLite real (arnés de desarrollo, fuera del repo): Inicio, Movimientos, Revisión, Cuentas, Ajustes, Presupuestos por categoría, Suscripciones, Calendario, Tarjetas/MSI, Metas, Deudas, Patrimonio, Reportes, Proyección, Asistente local y Respaldo/datos. Las 16 rutas cargan sin errores.
- Defectos encontrados al verlas y corregidos: botón "Filtros" y etiqueta "Presupuestos" que se partían; fila de categorías desalineada; cumplimiento de presupuesto que contaba meses sin datos; Reportes abría en "año completo" por un valor por defecto mal usado (`month = null`).
- Auditoría de seguridad (`docs/SEGURIDAD.md`) y su cierre nativo: validador SQL endurecido (SqlGuard), `meta` protegida, bloqueo sin credencial ya no abre en silencio, `saveFile`/`wipeNativeData`/selector de archivos, CSP más estricta. El APK de release no es depurable y no declara ningún permiso.

## Pendiente
- Probar en el Poco X8 Pro real (`docs/QA-dispositivo.md`): captura de notificaciones con HyperOS, biometría, guardar/restaurar archivos, rendimiento del vidrio. NADA de esto se pudo verificar sin dispositivo.
- Crear el keystore propio de esta app (fuera del repo) y generar el APK firmado definitivo.
- Capturas de BBVA que faltan: transferencia a ahorro, pago de tarjeta, retiro, SPEI, domiciliación, devolución, comisión, MSI, USD; otros bancos.
- Modo demostración (`?demo=1`) solo cubre las pantallas principales; planeación/analítica requieren base de datos real.
- Pendiente de decidir: primer commit del repositorio (no se ha hecho ninguno).
