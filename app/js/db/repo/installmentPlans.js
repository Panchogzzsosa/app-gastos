import { allocate } from '../../core/money.js';
import { installmentSchedule } from '../../ledger/cards.js';
import { addMonths, startOfLocalDay } from '../../ledger/time.js';
import { getAccount } from './accounts.js';
import { requireInt } from './sql.js';

const MODES = ['total_now', 'monthly'];

export async function getPlan(db, id) {
  return (await db.query('SELECT * FROM installment_plans WHERE id = ?', [id]))[0] ?? null;
}

export async function getPlanByMovement(db, movementId) {
  return (await db.query('SELECT * FROM installment_plans WHERE movement_id = ?', [movementId]))[0] ?? null;
}

function checkPlan(p) {
  requireInt(p.account_id, 'account_id', { min: 1 });
  requireInt(p.total_cents, 'total_cents', { min: 1 });
  requireInt(p.months, 'months', { min: 2 });
  requireInt(p.start_date, 'start_date');
  if (!MODES.includes(p.mode)) throw new RangeError(`mode inválido: ${p.mode}`);
}

/**
 * Plan MSI ligado a un movimiento (compra a meses). Toma cuenta, monto, comercio y fecha del movimiento,
 * crea el plan y marca `movements.installment_plan_id` en una sola transacción.
 */
export async function createPlanForMovement(db, movementId, { months, mode = 'total_now', merchant, now = Date.now() }) {
  const mv = (await db.query('SELECT * FROM movements WHERE id = ?', [movementId]))[0];
  if (!mv) throw new Error(`movimiento ${movementId} no existe`);
  if (mv.account_id == null) throw new Error('el movimiento no tiene cuenta: asigna una antes de crear el plan');
  if (mv.kind !== 'expense') throw new RangeError('solo un gasto puede convertirse en plan a meses');
  const plan = {
    account_id: mv.account_id, total_cents: mv.amount_cents, months, mode, start_date: mv.occurred_at,
  };
  checkPlan(plan);
  await db.transaction([
    {
      sql: `INSERT INTO installment_plans (account_id, merchant, total_cents, months, start_date, mode, movement_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [plan.account_id, merchant ?? mv.merchant_norm ?? mv.merchant_raw ?? null, plan.total_cents, months,
        plan.start_date, mode, movementId, now],
    },
    {
      sql: 'UPDATE movements SET installment_plan_id = (SELECT id FROM installment_plans WHERE movement_id = ?), updated_at = ? WHERE id = ?',
      params: [movementId, now, movementId],
    },
  ]);
  return getPlanByMovement(db, movementId);
}

/** Plan sin movimiento asociado (p. ej. capturado a mano). */
export async function createPlan(db, fields, { now = Date.now() } = {}) {
  const p = { mode: 'total_now', merchant: null, movement_id: null, ...fields };
  checkPlan(p);
  const { lastId } = await db.exec(
    `INSERT INTO installment_plans (account_id, merchant, total_cents, months, start_date, mode, movement_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.account_id, p.merchant, p.total_cents, p.months, p.start_date, p.mode, p.movement_id, now],
  );
  return getPlan(db, lastId);
}

export async function setPlanMode(db, id, mode) {
  if (!MODES.includes(mode)) throw new RangeError(`mode inválido: ${mode}`);
  await db.exec('UPDATE installment_plans SET mode = ? WHERE id = ?', [mode, id]);
  return getPlan(db, id);
}

export async function deletePlan(db, id) {
  await db.transaction([
    { sql: 'UPDATE movements SET installment_plan_id = NULL WHERE installment_plan_id = ?', params: [id] },
    { sql: 'DELETE FROM installment_plans WHERE id = ?', params: [id] },
  ]);
}

export function listPlansByAccount(db, accountId, { limit = 100, offset = 0 } = {}) {
  return db.query(
    'SELECT * FROM installment_plans WHERE account_id = ? ORDER BY start_date DESC, id DESC LIMIT ? OFFSET ?',
    [accountId, Math.min(Math.max(limit, 1), 200), Math.max(offset, 0)],
  );
}

export function listPlans(db, { mode = null, limit = 100, offset = 0 } = {}) {
  return db.query(
    'SELECT * FROM installment_plans WHERE (? IS NULL OR mode = ?) ORDER BY start_date DESC, id DESC LIMIT ? OFFSET ?',
    [mode, mode, Math.min(Math.max(limit, 1), 200), Math.max(offset, 0)],
  );
}

/**
 * Calendario de mensualidades. Con cuenta de crédito con corte y fecha límite usa el ciclo real
 * (ledger/cards.installmentSchedule); si faltan, cae a una mensualidad por mes desde la fecha de compra.
 */
export function planSchedule(plan, account) {
  if (account && account.statement_day && account.payment_due_day) return installmentSchedule(plan, account);
  return allocate(plan.total_cents, Array(plan.months).fill(1)).map((amountCents, i) => {
    const at = addMonths(startOfLocalDay(plan.start_date), i);
    return { n: i + 1, cutDate: at, dueDate: at, amountCents };
  });
}

/**
 * Avance del plan: facturadas (corte ya pasó), pagadas (fecha límite ya pasó) y pendientes.
 * paid* = mensualidades cuya fecha límite de pago ya llegó (el sistema no liga pagos a mensualidades).
 */
export async function installmentProgress(db, planId, { now = Date.now() } = {}) {
  const plan = await getPlan(db, planId);
  if (!plan) throw new Error(`plan ${planId} no existe`);
  const account = await getAccount(db, plan.account_id);
  const today = startOfLocalDay(now);
  const schedule = planSchedule(plan, account);
  const sum = (a) => a.reduce((s, i) => s + i.amountCents, 0);
  const paid = schedule.filter((i) => i.dueDate <= today);
  const billed = schedule.filter((i) => i.cutDate <= today);
  const pending = schedule.filter((i) => i.cutDate > today);
  return {
    plan_id: plan.id, months: plan.months, mode: plan.mode,
    paidCount: paid.length, paidCents: sum(paid),
    billedCount: billed.length, billedCents: sum(billed),
    pendingCount: pending.length, pendingCents: sum(pending),
    monthlyCents: schedule[0]?.amountCents ?? 0, next: pending[0] ?? null, schedule,
  };
}
