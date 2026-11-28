// Errores del módulo de respaldo. Los mensajes están pensados para mostrarse al usuario tal cual
// (en español, sin datos del contenido ni trazas internas).
export class BackupError extends Error {
  /**
   * code: no_crypto | weak_password | not_backup | unsupported_version | bad_password_or_corrupt |
   *       invalid_data | future_schema | too_large | prebackup_failed | busy | schema_drift | bad_mode
   */
  constructor(code, message) {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}
