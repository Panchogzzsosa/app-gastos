// Meses en zona de negocio America/Mexico_City, calculados en JS (nunca en SQL).
export const TZ = 'America/Mexico_City';

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

function localParts(epoch) {
  const p = {};
  for (const { type, value } of fmt.formatToParts(new Date(epoch))) p[type] = Number(value);
  return p;
}

// Desfase local-UTC en ms en ese instante (cubre el horario de verano histórico de México).
function offsetMs(epoch) {
  const p = localParts(epoch);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(epoch / 1000) * 1000;
}

/** Epoch UTC (ms) de una fecha-hora de pared en America/Mexico_City. */
export function localToEpoch(year, month, day = 1, hour = 0, minute = 0, second = 0) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  return guess - offsetMs(guess - offsetMs(guess));
}

/** Rango semiabierto [start, end) del mes local. month: 1-12. */
export function monthRange(year, month) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`mes inválido: ${year}-${month}`);
  }
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return { start: localToEpoch(year, month), end: localToEpoch(nextYear, nextMonth) };
}

/** Año/mes local al que pertenece un instante. */
export function monthOf(epoch) {
  const { year, month } = localParts(epoch);
  return { year, month };
}

export function currentMonthRange(now = Date.now()) {
  const { year, month } = monthOf(now);
  return { year, month, ...monthRange(year, month) };
}

/** Día calendario local {year, month, day} de un instante. */
export function localDay(epoch) {
  const { year, month, day } = localParts(epoch);
  return { year, month, day };
}

/** 'YYYY-MM-DD' local de un instante. */
export function dayKey(epoch) {
  const { year, month, day } = localParts(epoch);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Medianoche local (epoch) del día que contiene `epoch`. */
export function startOfDay(epoch) {
  const { year, month, day } = localParts(epoch);
  return localToEpoch(year, month, day);
}

/** Medianoche local del día siguiente. */
export function nextDayStart(epoch) {
  const { year, month, day } = localParts(epoch);
  return localToEpoch(year, month, day + 1);
}
