// Numbers for the Overview tab: weekly running and strength totals and daily
// sleep / HRV / resting HR trends. Plain totals and averages, no scores.
import { addDays, weekStartOf } from './dates.js';

export const RUN_KEEP_DAYS = 371; // a year of daily run totals, for the weekly charts
export const WEEKS = 8;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// Daily run totals from Intervals: { 'YYYY-MM-DD': { n, km, sec, load } }.
// Days in [from, today] are replaced by what Intervals has now (a deleted run disappears);
// older days are kept so the weekly charts build up past the 8-week pull.
// `to` (default today) lets the one-off history backfill refresh an older window.
export function mergeRunDays(existing, slimActs, from, today, to = today) {
  const out = {};
  for (const [d, v] of Object.entries(existing || {})) if (d < from || d > to) out[d] = v;
  for (const a of slimActs || []) {
    if (!a?.date || a.date < from || a.date > to || a.date > today) continue;
    const r = out[a.date] || (out[a.date] = { n: 0, km: 0, sec: 0, load: 0 });
    r.n += 1; r.km = Math.round((r.km + num(a.km)) * 100) / 100; r.sec += num(a.seconds); r.load += num(a.load);
  }
  const keepFrom = addDays(today, -RUN_KEEP_DAYS);
  // Oldest first, always, so the same runs give the same saved text (a
  // reordered copy would look like a change and trigger a new backup).
  return Object.fromEntries(Object.keys(out).filter((d) => d >= keepFrom).sort().map((d) => [d, out[d]]));
}

// Runs per calendar month, oldest first, ending with this month.
export function runMonths(runDays, today, months = 12) {
  const y0 = Number(today.slice(0, 4)); const m0 = Number(today.slice(5, 7)) - 1;
  const out = Array.from({ length: months }, (_, i) => {
    const t = y0 * 12 + m0 - (months - 1 - i);
    const key = `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
    return { start: `${key}-01`, key, n: 0, km: 0, sec: 0, load: 0, longest: 0 };
  });
  const idx = new Map(out.map((m, i) => [m.key, i]));
  for (const [d, r] of Object.entries(runDays || {})) {
    const i = idx.get(d.slice(0, 7));
    if (i == null || d > today || !r) continue;
    const m = out[i];
    m.n += num(r.n); m.km += num(r.km); m.sec += num(r.sec); m.load += num(r.load);
    if (r.n === 1) m.longest = Math.max(m.longest, num(r.km));
  }
  for (const m of out) m.km = Math.round(m.km * 10) / 10;
  return out;
}

// Runs per week, oldest first, ending with this week.
export function runWeeks(runDays, today, weeks = WEEKS) {
  const first = addDays(weekStartOf(today), -(weeks - 1) * 7);
  return Array.from({ length: weeks }, (_, i) => {
    const start = addDays(first, i * 7);
    const w = { start, n: 0, km: 0, sec: 0, load: 0 };
    for (let d = 0; d < 7; d++) {
      const r = runDays?.[addDays(start, d)];
      if (!r) continue;
      w.n += r.n; w.km += num(r.km); w.sec += num(r.sec); w.load += num(r.load);
    }
    w.km = Math.round(w.km * 10) / 10;
    return w;
  });
}

// Longest single run in the last `days` days (only days with one run count exactly).
export function longestRun(runDays, today, days = 28) {
  let best = 0;
  for (let i = 0; i < days; i++) { const r = runDays?.[addDays(today, -i)]; if (r && r.n === 1) best = Math.max(best, num(r.km)); }
  return best;
}

// Strength sessions per week from the workout log ({ date: ISO, week, session })
// plus reps and sets logged for that session in setLog ('<week>-<session>-<exercise>').
export function strengthWeeks(log, setLog, today, weeks = WEEKS, toDay = (iso) => String(iso).slice(0, 10)) {
  const first = addDays(weekStartOf(today), -(weeks - 1) * 7);
  const out = Array.from({ length: weeks }, (_, i) => ({ start: addDays(first, i * 7), n: 0, sets: 0, reps: 0 }));
  for (const e of log || []) {
    if (!e?.date) continue;
    const day = toDay(e.date);
    const i = Math.floor((Date.parse(`${weekStartOf(day)}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / (7 * 86400000));
    if (i < 0 || i >= weeks) continue;
    out[i].n += 1;
    const t = setsFor(setLog, e.week, e.session);
    out[i].sets += t.sets; out[i].reps += t.reps;
  }
  return out;
}

export function setsFor(setLog, week, session) {
  let sets = 0; let reps = 0;
  const prefix = `${week}-${session}-`;
  for (const [k, list] of Object.entries(setLog || {})) {
    if (!k.startsWith(prefix)) continue;
    for (const s of list || []) { if (!s) continue; sets += 1; reps += num(s.reps); }
  }
  return { sets, reps };
}

// Daily values of one wellness key ('hrv' | 'rhr' | 'sleep') for the last `days` days, oldest first.
export function wellnessSeries(wellness, key, today, days = 28) {
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(today, i - days + 1);
    const v = wellness?.[date]?.[key];
    return { date, v: typeof v === 'number' && v > 0 ? v : null };
  });
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// Latest value, 7-day and whole-window averages (each needs at least 3 nights).
export function seriesSummary(series) {
  const have = series.filter((p) => p.v != null);
  const last = have[have.length - 1] || null;
  const recent = series.slice(-7).map((p) => p.v).filter((v) => v != null);
  return {
    last: last ? last.v : null,
    lastDate: last ? last.date : null,
    avg7: recent.length >= 3 ? mean(recent) : null,
    avgAll: have.length >= 3 ? mean(have.map((p) => p.v)) : null,
    count: have.length,
  };
}

// Recovery trend: each day's value, its 7-day average, and the usual range
// (mean ± 1 SD of the 28 nights before it, like Garmin's HRV baseline).
export const BASE_DAYS = 28;
const sd = (xs, m) => Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / xs.length);
const valsBetween = (wellness, key, from, to) => {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) { const v = wellness?.[d]?.[key]; if (typeof v === 'number' && v > 0) out.push(v); }
  return out;
};

export function avg7(wellness, key, date) {
  const v = valsBetween(wellness, key, addDays(date, -6), date);
  return v.length >= 3 ? mean(v) : null;
}

export function usualRange(wellness, key, date) {
  const v = valsBetween(wellness, key, addDays(date, -BASE_DAYS), addDays(date, -1));
  if (v.length < 10) return null;
  const m = mean(v);
  const half = Math.max(sd(v, m), m * 0.03); // never a band so thin every night falls outside it
  return { mean: m, lo: m - half, hi: m + half };
}

export function recoveryTrend(wellness, key, today, days = 28) {
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(today, i - days + 1);
    const raw = wellness?.[date]?.[key];
    const r = usualRange(wellness, key, date);
    return { date, v: typeof raw === 'number' && raw > 0 ? raw : null, avg: avg7(wellness, key, date), lo: r ? r.lo : null, hi: r ? r.hi : null };
  });
}

// Where the latest 7-day average sits against the usual range: 'below' | 'usual' | 'above' | null.
export function rangeStatus(point) {
  if (!point || point.avg == null || point.lo == null) return null;
  return point.avg < point.lo ? 'below' : point.avg > point.hi ? 'above' : 'usual';
}
