const hydrate = (r) => {
  if (!r) return null;
  const { reasons_json, ...rest } = r;
  return { ...rest, reasons: JSON.parse(reasons_json) };
};

export async function getReviewItem(db, id) {
  return hydrate((await db.query('SELECT * FROM review_items WHERE id = ?', [id]))[0]);
}

/** reasons: arreglo de códigos/objetos serializables (ver parser.md). */
export async function openReviewItem(db, { movement_id, reasons, opened_at = Date.now() }) {
  if (!Array.isArray(reasons) || !reasons.length) throw new TypeError('openReviewItem: reasons requerido');
  const { lastId } = await db.exec(
    'INSERT INTO review_items (movement_id, reasons_json, opened_at) VALUES (?, ?, ?)',
    [movement_id, JSON.stringify(reasons), opened_at],
  );
  return getReviewItem(db, lastId);
}

export async function listReviewItems(db, { resolved = false, limit = 50, offset = 0 } = {}) {
  const rows = await db.query(
    `SELECT * FROM review_items WHERE (resolved_at IS NOT NULL) = ? ORDER BY opened_at DESC, id DESC LIMIT ? OFFSET ?`,
    [resolved, Math.min(Math.max(limit, 1), 500), offset],
  );
  return rows.map(hydrate);
}

export async function countOpenReviewItems(db) {
  return (await db.query('SELECT COUNT(*) AS n FROM review_items WHERE resolved_at IS NULL'))[0].n;
}

export async function reviewItemsForMovement(db, movementId) {
  return (await db.query('SELECT * FROM review_items WHERE movement_id = ? ORDER BY id', [movementId])).map(hydrate);
}

export async function resolveReviewItem(db, id, resolution, resolved_at = Date.now()) {
  await db.exec('UPDATE review_items SET resolved_at = ?, resolution = ? WHERE id = ? AND resolved_at IS NULL', [
    resolved_at,
    resolution,
    id,
  ]);
  return getReviewItem(db, id);
}
