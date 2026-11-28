import { assertKnown, requireInt } from './sql.js';

const SOURCES = ['user', 'learned', 'seed'];

const hydrate = (r) => {
  if (!r) return null;
  const { match_json, action_json, ...rest } = r;
  return { ...rest, match: JSON.parse(match_json), action: JSON.parse(action_json) };
};

export async function getRule(db, id) {
  return hydrate((await db.query('SELECT * FROM rules WHERE id = ?', [id]))[0]);
}

export async function listRules(db, { enabledOnly = false } = {}) {
  const rows = await db.query('SELECT * FROM rules WHERE (enabled = 1 OR ?) ORDER BY priority, id', [!enabledOnly]);
  return rows.map(hydrate);
}

/** match/action son objetos; se guardan como JSON. */
export async function createRule(db, { match, action, priority = 100, enabled = true, source = 'user' }) {
  if (!match || !action) throw new TypeError('createRule: match y action son obligatorios');
  if (!SOURCES.includes(source)) throw new RangeError(`source inválido: ${source}`);
  requireInt(priority, 'priority');
  const { lastId } = await db.exec(
    'INSERT INTO rules (priority, enabled, match_json, action_json, source, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [priority, enabled ? 1 : 0, JSON.stringify(match), JSON.stringify(action), source, Date.now()],
  );
  return getRule(db, lastId);
}

export async function updateRule(db, id, fields) {
  assertKnown(fields, ['match', 'action', 'priority', 'enabled', 'source'], 'updateRule');
  const sets = [];
  const params = [];
  const add = (col, v) => {
    sets.push(`${col} = ?`);
    params.push(v);
  };
  if (fields.match !== undefined) add('match_json', JSON.stringify(fields.match));
  if (fields.action !== undefined) add('action_json', JSON.stringify(fields.action));
  if (fields.priority !== undefined) add('priority', requireInt(fields.priority, 'priority'));
  if (fields.enabled !== undefined) add('enabled', fields.enabled ? 1 : 0);
  if (fields.source !== undefined) add('source', fields.source);
  if (sets.length) await db.exec(`UPDATE rules SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  return getRule(db, id);
}

export async function deleteRule(db, id) {
  await db.exec('DELETE FROM rules WHERE id = ?', [id]);
}

export async function recordRuleHit(db, id, ts = Date.now()) {
  await db.exec('UPDATE rules SET hits = hits + 1, last_hit_at = ? WHERE id = ?', [ts, id]);
}
