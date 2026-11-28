// "Respaldo y datos": exportar cifrado, CSV, restaurar y borrar todo. Todo texto entra por textContent (h()).
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet } from '../ui/sheet.js';
import { db as defaultDb } from '../db/bridge.js';
import { createEncryptedBackup, openEncryptedBackup, restoreEncryptedBackup } from '../backup/service.js';
import { exportMovementsCsv } from '../backup/export.js';
import { passwordStrength } from '../backup/password.js';
import { saveBackupFile, saveTextFile, readPickedFile } from '../backup/files.js';
import { wipeAllData, WIPE_PHRASE } from '../backup/wipe.js';
import { toast, failToast, textField, guarded } from './kit.js';

const section = (title, ...kids) => h('section', { class: 'section' }, h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, title)), h('div', { class: 'stack' }, ...kids));
const checkbox = (label) => {
  const input = h('input', { type: 'checkbox' });
  return { input, el: h('label', { class: 'field' }, input, ' ', label) };
};
const fmtDate = (ms) => (ms ? new Date(ms).toLocaleDateString('es-MX', { year: 'numeric', month: 'long', day: 'numeric' }) : '—');
const userMessage = (e, fallback) => (e && (e.name === 'BackupError' || e.name === 'RangeError') ? e.message : fallback);

export function backupView(app) {
  return {
    title: 'Respaldo y datos', tab: 'inicio',
    render() {
      const db = app.db || defaultDb;
      const native = app.native || null;
      const root = h('div', null, h('a', { class: 'link-btn', href: '#/ajustes' }, icon('chevronLeft', { size: 'sm' }), 'Ajustes'), h('h1', { class: 't-title' }, 'Respaldo y datos'));
      if (!native && !app.db) {
        root.append(h('p', { class: 'band' }, 'El respaldo solo está disponible en la app instalada en el teléfono.'));
        return { el: root };
      }

      // ---- Exportar cifrado ----
      const pw = textField({ label: 'Contraseña del respaldo', type: 'password' });
      const pw2 = textField({ label: 'Repite la contraseña', type: 'password' });
      const meter = h('meter', { min: 0, max: 4, value: 0, 'aria-label': 'Fortaleza de la contraseña' });
      const meterText = h('p', { class: 't-small', 'aria-live': 'polite' }, 'Usa una frase larga. Si la olvidas, el respaldo no se puede abrir.');
      pw.input.addEventListener('input', () => {
        const s = passwordStrength(pw.get());
        meter.value = s.score;
        meterText.textContent = `Fortaleza: ${s.label}. ${s.tips.join(' ')}`;
      });
      const raw = checkbox('Incluir avisos crudos (texto original de las notificaciones; más sensible)');
      const exBtn = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Exportar respaldo cifrado');
      const exOut = h('p', { class: 't-small', 'aria-live': 'polite' });
      guarded(exBtn, async () => {
        exOut.textContent = '';
        const s = passwordStrength(pw.get());
        if (!s.ok) return failToast(new RangeError('La contraseña es muy débil. Usa al menos 8 caracteres y una frase menos común.'));
        if (pw.get() !== pw2.get()) return failToast(new RangeError('Las contraseñas no coinciden.'));
        try {
          exOut.textContent = 'Cifrando… puede tardar unos segundos.';
          const r = await createEncryptedBackup(db, pw.get(), { includeRaw: raw.input.checked });
          const saved = await saveBackupFile(r.fileName, r.bytes);
          if (!saved.ok) { exOut.textContent = saved.message; return failToast(new RangeError(saved.message)); }
          const warn = r.integrityProblems.length ? ' Aviso: algunos datos tienen inconsistencias y podrían no restaurarse.' : '';
          exOut.textContent = `Respaldo guardado: ${r.fileName}.${warn}`;
          toast('Respaldo cifrado guardado');
          pw.input.value = ''; pw2.input.value = '';
        } catch (e) { exOut.textContent = ''; failToast(e, userMessage(e, 'No se pudo crear el respaldo.')); }
      });

      // ---- CSV ----
      const csvBtn = h('button', { class: 'btn btn--block', type: 'button' }, 'Exportar movimientos a CSV');
      const csvOut = h('p', { class: 't-small', 'aria-live': 'polite' });
      guarded(csvBtn, async () => {
        try {
          const csv = await exportMovementsCsv(db);
          const d = new Date();
          const name = `gastos-movimientos-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.csv`;
          const r = await saveTextFile(name, csv);
          csvOut.textContent = r.ok ? `CSV guardado: ${name}. No va cifrado: guárdalo en un lugar seguro.` : r.message;
          if (r.ok) toast('CSV guardado'); else failToast(new RangeError(r.message));
        } catch (e) { failToast(e, 'No se pudo exportar el CSV.'); }
      });

      // ---- Restaurar ----
      const file = h('input', { type: 'file', class: 'input', 'aria-label': 'Archivo de respaldo', accept: '.gastosbak,application/octet-stream' });
      const rpw = textField({ label: 'Contraseña del respaldo', type: 'password' });
      const preview = h('div', { class: 'stack', 'aria-live': 'polite' });
      const confirm = checkbox('Entiendo que esto REEMPLAZA todos mis datos actuales (antes se hace un respaldo automático en el teléfono).');
      const reviewBtn = h('button', { class: 'btn btn--block', type: 'button' }, 'Revisar respaldo');
      const restoreBtn = h('button', { class: 'btn btn--danger btn--block', type: 'button', disabled: true }, 'Restaurar');
      let bytes = null;
      const reset = () => { bytes = null; restoreBtn.disabled = true; confirm.input.checked = false; preview.replaceChildren(); };
      file.addEventListener('change', reset);
      confirm.input.addEventListener('change', () => { restoreBtn.disabled = !(bytes && confirm.input.checked); });
      guarded(reviewBtn, async () => {
        reset();
        try {
          bytes = await readPickedFile(file.files && file.files[0]);
          const { preview: p } = await openEncryptedBackup(bytes, rpw.get());
          preview.append(h('p', null, `Respaldo del ${fmtDate(p.exportedAt)}: ${p.movements} movimientos, ${p.accounts} cuentas, ${p.categories} categorías.`),
            h('p', { class: 't-small' }, `Movimientos entre ${fmtDate(p.firstMovementAt)} y ${fmtDate(p.lastMovementAt)}.${p.hasRaw ? ' Incluye avisos crudos (no se restauran).' : ''}`));
          toast('Respaldo válido');
        } catch (e) { bytes = null; preview.replaceChildren(); failToast(e, userMessage(e, 'No se pudo abrir el respaldo.')); }
      });
      guarded(restoreBtn, async () => {
        if (!bytes || !confirm.input.checked) return;
        try {
          const r = await restoreEncryptedBackup(db, bytes, rpw.get());
          rpw.input.value = ''; reset();
          toast(r.preBackup ? 'Datos restaurados. Respaldo previo guardado en el teléfono.' : 'Datos restaurados');
          await app.refresh();
        } catch (e) { failToast(e, userMessage(e, 'No se pudo restaurar. No se cambió nada.')); }
      });

      // ---- Borrar todo (doble confirmación escrita) ----
      const wipeBtn = h('button', { class: 'btn btn--danger btn--block', type: 'button' }, 'Borrar todos mis datos');
      wipeBtn.addEventListener('click', () => {
        const typed = textField({ label: `Para confirmar escribe ${WIPE_PHRASE}` });
        const go = h('button', { class: 'btn btn--danger btn--block', type: 'button', disabled: true }, 'Borrar definitivamente');
        typed.input.addEventListener('input', () => { go.disabled = typed.get().trim() !== WIPE_PHRASE; });
        const sheet = openSheet({
          title: '¿Borrar todos tus datos?', detent: 'half',
          content: h('div', { class: 'stack' },
            h('p', null, 'Se borrarán movimientos, cuentas, categorías, reglas, presupuestos, metas, deudas y ajustes. La app volverá a la bienvenida.'),
            h('p', null, 'No se puede deshacer. Si no tienes un respaldo cifrado guardado, perderás todo.'),
            typed.el, go),
        });
        guarded(go, async () => {
          if (typed.get().trim() !== WIPE_PHRASE) return;
          try {
            const r = await wipeAllData(db, { native });
            sheet.close('done');
            toast(r.nativeWiped === false ? 'Datos borrados; los avisos crudos del teléfono no se pudieron borrar.' : 'Datos borrados');
            app.go('#/bienvenida');
            setTimeout(() => location.reload(), 600);
          } catch (e) { failToast(e, 'No se pudo borrar. No se cambió nada.'); }
        });
      });

      root.append(
        section('Respaldo cifrado', h('p', { class: 't-small' }, 'Se cifra con tu contraseña (AES-256). Guárdalo fuera del teléfono: la app no tiene internet y desinstalarla borra todo.'),
          pw.el, pw2.el, meter, meterText, raw.el, exBtn, exOut),
        section('Hoja de cálculo', h('p', { class: 't-small' }, 'Movimientos en CSV para Excel. El archivo no va cifrado.'), csvBtn, csvOut),
        section('Restaurar desde un archivo', file, rpw.el, reviewBtn, preview, confirm.el, restoreBtn),
        section('Zona de peligro', wipeBtn));
      return { el: root };
    },
  };
}

export const backupRoutes = (app) => ({ '/ajustes/respaldo': backupView(app) });
