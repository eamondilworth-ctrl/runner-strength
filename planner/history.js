// Run history: a year of completed runs from Intervals.icu, for the Runs list
// in Workouts. Kept on this device only (its own localStorage key, never in the
// synced planner), as compact summaries; splits, map and charts load on demand
// when a run is opened.
//
// Coverage is one date range [from, to] that has been fetched with nothing
// missing. The routine check for runs refreshes the newest weeks; a one-off
// backfill then walks back in windows the Worker allows (it takes at most 62
// days a call) until a year is covered, and picks up where it stopped if the
// app is closed part way.
import { addDays } from './dates.js';

export const HISTORY_STORE_KEY = 'rs.runHistory.v1';
export const BACKFILL_DAYS = 365;   // how far back the one-off backfill goes
export const KEEP_DAYS = 371;       // matches RUN_KEEP_DAYS for the weekly charts
export const WINDOW_DAYS = 60;      // per request; the Worker allows up to 62

// v2: distances kept to two decimals (v1 had one), so v1 is fetched again.
export const emptyHistory = () => ({ v: 2, from: null, to: null, runs: {} });

export function readHistory(raw) {
  try {
    const h = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!h || h.v !== 2 || typeof h.runs !== 'object' || Array.isArray(h.runs)) return emptyHistory();
    return { v: 2, from: h.from || null, to: h.to || null, runs: h.runs };
  } catch { return emptyHistory(); }
}

// From a slimActivity: only what the list and the run pop-up need.
export function historyRun(a) {
  const r = { id: String(a.id), name: a.name || 'Run', date: a.date, start: a.start || null, km: a.km ?? null, seconds: a.seconds ?? null, pace: a.pace ?? null };
  for (const k of ['elapsed', 'avgHr', 'maxHr', 'elev', 'cadence', 'load', 'device']) if (a[k] != null) r[k] = a[k];
  return r;
}

// Replace what's stored for [from, to] with what Intervals has now (a deleted
// run disappears), keep the rest, drop anything over a year old.
export function mergeHistory(hist, slimActs, from, to, today) {
  const h = readHistory(hist);
  const runs = {};
  for (const [id, r] of Object.entries(h.runs)) if (r?.date && (r.date < from || r.date > to)) runs[id] = r;
  for (const a of slimActs || []) {
    if (!a?.id || !a.date || a.date < from || a.date > to || a.date > today) continue;
    runs[String(a.id)] = historyRun(a);
  }
  const keepFrom = addDays(today, -KEEP_DAYS);
  for (const [id, r] of Object.entries(runs)) if (r.date < keepFrom) delete runs[id];
  // Coverage: join the ranges when they touch; a newer range that doesn't
  // (the app wasn't opened for months) starts coverage again from there.
  let cFrom = from; let cTo = to;
  if (h.from && h.to && from <= addDays(h.to, 1) && to >= addDays(h.from, -1)) {
    cFrom = h.from < from ? h.from : from;
    cTo = h.to > to ? h.to : to;
  } else if (h.from && h.to && to < h.from) {
    cFrom = h.from; cTo = h.to; // an older window that doesn't touch: keep its runs, not its coverage
  }
  if (cFrom < keepFrom) cFrom = keepFrom;
  return { v: 2, from: cFrom, to: cTo, runs };
}

// The next older window to fetch, or null once a year is covered.
// Waits for the routine check to set the newest coverage first.
export function nextBackfillWindow(hist, today) {
  const h = readHistory(hist);
  if (!h.from) return null;
  const target = addDays(today, -BACKFILL_DAYS);
  if (h.from <= target) return null;
  const to = addDays(h.from, -1);
  const start = addDays(to, -(WINDOW_DAYS - 1));
  return { from: start < target ? target : start, to };
}

// How much of the year is in: 0..1.
export function backfillProgress(hist, today) {
  const h = readHistory(hist);
  if (!h.from) return 0;
  const target = addDays(today, -BACKFILL_DAYS);
  const span = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${target}T00:00:00Z`));
  const done = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${h.from > target ? h.from : target}T00:00:00Z`));
  return Math.max(0, Math.min(1, done / span));
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Newest month first; runs newest first within each.
export function monthGroups(hist) {
  const h = readHistory(hist);
  const by = new Map();
  for (const r of Object.values(h.runs)) {
    if (!r?.date) continue;
    const key = r.date.slice(0, 7);
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(r);
  }
  return [...by.keys()].sort().reverse().map((key) => {
    const runs = by.get(key).sort((a, b) => String(b.start || b.date).localeCompare(String(a.start || a.date)));
    return {
      key,
      label: `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`,
      runs,
      n: runs.length,
      km: Math.round(runs.reduce((s, r) => s + (r.km || 0), 0) * 10) / 10,
      sec: runs.reduce((s, r) => s + (r.seconds || 0), 0),
    };
  });
}
