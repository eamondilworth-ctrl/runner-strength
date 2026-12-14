// Calendar days are plain 'YYYY-MM-DD' strings in Australia/Sydney.
// Arithmetic uses UTC midnight so daylight-saving changes never shift a day.

export const TIME_ZONE = 'Australia/Sydney';
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function todayInSydney(now = new Date()) {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const toUTC = (date) => { const [y, m, d] = date.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const fromUTC = (ms) => new Date(ms).toISOString().slice(0, 10);

export const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && fromUTC(toUTC(v)) === v;
export const addDays = (date, n) => fromUTC(toUTC(date) + n * 86400000);
export const dayIndex = (date) => (new Date(toUTC(date)).getUTCDay() + 6) % 7; // 0 = Monday
export const weekStartOf = (date) => addDays(date, -dayIndex(date));
export const weekDates = (start) => Array.from({ length: 7 }, (_, i) => addDays(start, i));
export const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 86400000);

export function formatDay(date, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  return new Date(toUTC(date)).toLocaleDateString('en-AU', { ...opts, timeZone: 'UTC' });
}

export function formatWeekRange(start) {
  const end = addDays(start, 6);
  const a = formatDay(start, { day: 'numeric', month: 'short' });
  const b = formatDay(end, { day: 'numeric', month: 'short', year: 'numeric' });
  return `${a} – ${b}`;
}

// One way to write a duration everywhere in the app: "45 min", "1 h", "1 h 22 min".
export function minutesText(min) {
  const m = Math.round(Number(min) || 0);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60); const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}
export const secondsText = (sec) => minutesText((Number(sec) || 0) / 60);
