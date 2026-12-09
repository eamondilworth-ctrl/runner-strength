// Sleep, HRV and resting heart rate from Intervals.icu's wellness data (Garmin
// syncs them there). Kept as plain numbers per date, no scores of our own.
// Intervals files Garmin's sleep under the morning you woke up, so the run's
// own date holds the night before it.

import { addDays } from './dates.js';

export const WELLNESS_DAYS = 56; // how much the app asks for each time (the Worker allows 62)
export const KEEP_DAYS = 182; // how much it keeps, for the trends on the Overview tab
export const BASELINE_DAYS = 7;

const n = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

// days: the Worker's [{ date, sleepSecs, sleepScore, hrv, restingHR }].
// Returns { 'YYYY-MM-DD': { sleep, score, hrv, rhr } } with only the last KEEP_DAYS kept.
export function mergeWellness(existing, days, today) {
  const out = { ...(existing || {}) };
  for (const d of days || []) {
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d.date || '')) continue;
    const rec = { sleep: n(d.sleepSecs), score: n(d.sleepScore), hrv: n(d.hrv), rhr: n(d.restingHR) };
    if (n(d.bodyBattery) != null) rec.bb = n(d.bodyBattery); // Garmin Body Battery high, only when Intervals has it
    if (n(d.bodyBatteryLow) != null) rec.bbLow = n(d.bodyBatteryLow); // and the day's low so far
    if (rec.sleep == null && rec.hrv == null && rec.rhr == null && rec.bb == null) delete out[d.date];
    else out[d.date] = rec;
  }
  if (today) { const from = addDays(today, -KEEP_DAYS); for (const k of Object.keys(out)) if (k < from) delete out[k]; }
  return out;
}

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// The run day's values plus the average of the BASELINE_DAYS days before it.
// Returns null when there's nothing for that day.
export function wellnessFor(wellness, date) {
  const day = wellness?.[date];
  if (!day) return null;
  const prev = [];
  for (let i = 1; i <= BASELINE_DAYS; i++) { const w = wellness[addDays(date, -i)]; if (w) prev.push(w); }
  const base = (key) => { const v = prev.map((w) => w[key]).filter((x) => x != null); return v.length >= 3 ? avg(v) : null; };
  return {
    sleep: day.sleep ?? null, score: day.score ?? null, hrv: day.hrv ?? null, rhr: day.rhr ?? null,
    ...(day.bb != null ? { bb: day.bb } : {}),
    ...(day.bbLow != null ? { bbLow: day.bbLow } : {}),
    avg: { sleep: base('sleep'), hrv: base('hrv') != null ? Math.round(base('hrv')) : null, rhr: base('rhr') != null ? Math.round(base('rhr')) : null, ...(base('bb') != null ? { bb: Math.round(base('bb')) } : {}) },
  };
}

export const sleepText = (sec) => { if (!sec) return '–'; const m = Math.round(sec / 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };

// Plain-text lines for the run export.
export function wellnessLines(w) {
  if (!w) return [];
  const L = [];
  const b = w.avg || {};
  if (w.sleep) L.push(`- Sleep last night: ${sleepText(w.sleep)}${w.score ? `, Garmin sleep score ${Math.round(w.score)}` : ''}${b.sleep ? ` (previous 7-day avg ${sleepText(b.sleep)})` : ''}`);
  if (w.hrv) L.push(`- Overnight HRV (rMSSD): ${Math.round(w.hrv)} ms${b.hrv ? ` (previous 7-day avg ${b.hrv} ms)` : ''}`);
  if (w.rhr) L.push(`- Resting HR: ${Math.round(w.rhr)} bpm${b.rhr ? ` (previous 7-day avg ${b.rhr} bpm)` : ''}`);
  if (w.bb) L.push(`- Garmin Body Battery: high ${Math.round(w.bb)}${w.bbLow ? `, low so far ${Math.round(w.bbLow)}` : ''}${b.bb ? ` (previous 7-day avg high ${b.bb})` : ''}`);
  return L;
}
