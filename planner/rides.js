// Bike rides from Intervals.icu (Garmin -> Intervals), tracked as exercise:
// shown on the day they happened, in Workouts > Rides and in the Overview
// totals. Never planned, sent or graded, and kept apart from running stats.
//
// Kept on this device only (its own localStorage key, like run history), as
// compact summaries. Coverage works like run history: the routine check fills
// the newest weeks, a one-off backfill walks back a year in windows.
import { addDays, weekStartOf } from './dates.js';

export const RIDE_STORE_KEY = 'rs.rides.v1';
export const RIDE_WORKER = 9;   // Worker version that returns rides
export const BACKFILL_DAYS = 365;
export const KEEP_DAYS = 371;
export const WINDOW_DAYS = 60;

// Ride, VirtualRide, GravelRide, MountainBikeRide, EBikeRide, EMountainBikeRide...
export const isRideType = (t) => typeof t === 'string' && /ride$/i.test(t);
export const indoorRide = (r) => /virtual/i.test(r?.type || '');

export const emptyRides = () => ({ v: 1, from: null, to: null, rides: {} });

export function readRides(raw) {
  try {
    const h = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!h || h.v !== 1 || typeof h.rides !== 'object' || !h.rides || Array.isArray(h.rides)) return emptyRides();
    return { v: 1, from: h.from || null, to: h.to || null, rides: h.rides };
  } catch { return emptyRides(); }
}

const round = (x, dp) => Math.round(x * 10 ** dp) / 10 ** dp;

// From a raw Intervals activity (or the Worker's trimmed copy).
export function slimRide(a) {
  const seconds = a.moving_time || a.elapsed_time || null;
  const r = {
    id: String(a.id),
    name: a.name || 'Ride',
    type: a.type || 'Ride',
    date: String(a.start_date_local || '').slice(0, 10),
    start: a.start_date_local || null,
    km: a.distance ? round(a.distance / 1000, 2) : null,
    seconds,
  };
  if (a.distance && seconds) r.speed = round((a.distance / 1000) / (seconds / 3600), 1);
  const add = (k, v) => { if (v != null && v !== 0 && Number.isFinite(v)) r[k] = v; };
  add('elapsed', a.elapsed_time || null);
  add('avgHr', a.average_heartrate ? Math.round(a.average_heartrate) : null);
  add('maxHr', a.max_heartrate ? Math.round(a.max_heartrate) : null);
  add('elev', a.total_elevation_gain != null ? Math.round(a.total_elevation_gain) : null);
  add('watts', a.average_watts ? Math.round(a.average_watts) : null);
  add('calories', a.calories ? Math.round(a.calories) : null);
  add('load', a.icu_training_load != null ? Math.round(a.icu_training_load) : null);
  if (a.device_name) r.device = String(a.device_name).slice(0, 60);
  return r;
}

// Replace what's stored for [from, to] with what Intervals has now (a deleted
// ride disappears), keep the rest, drop anything over a year old.
export function mergeRides(store, activities, from, to, today, ignored = []) {
  const h = readRides(store);
  const skip = new Set((ignored || []).map(String));
  const rides = {};
  for (const [id, r] of Object.entries(h.rides)) if (r?.date && (r.date < from || r.date > to)) rides[id] = r;
  for (const a of activities || []) {
    if (!a || !isRideType(a.type) || a.id == null || !a.start_date_local) continue;
    const r = slimRide(a);
    if (!r.seconds || r.date < from || r.date > to || r.date > today || skip.has(r.id)) continue;
    rides[r.id] = r;
  }
  const keepFrom = addDays(today, -KEEP_DAYS);
  for (const [id, r] of Object.entries(rides)) if (r.date < keepFrom) delete rides[id];
  let cFrom = from; let cTo = to;
  if (h.from && h.to && from <= addDays(h.to, 1) && to >= addDays(h.from, -1)) {
    cFrom = h.from < from ? h.from : from;
    cTo = h.to > to ? h.to : to;
  } else if (h.from && h.to && to < h.from) {
    cFrom = h.from; cTo = h.to;
  }
  if (cFrom < keepFrom) cFrom = keepFrom;
  return { v: 1, from: cFrom, to: cTo, rides };
}

export function removeRide(store, id) {
  const h = readRides(store);
  delete h.rides[String(id)];
  return h;
}

// The next older window to fetch, or null once a year is covered.
export function nextRideWindow(store, today) {
  const h = readRides(store);
  if (!h.from) return null;
  const target = addDays(today, -BACKFILL_DAYS);
  if (h.from <= target) return null;
  const to = addDays(h.from, -1);
  const start = addDays(to, -(WINDOW_DAYS - 1));
  return { from: start < target ? target : start, to };
}

const byStart = (a, b) => String(a.start || a.date).localeCompare(String(b.start || b.date));

export function ridesBetween(store, from, to) {
  return Object.values(readRides(store).rides).filter((r) => r?.date && r.date >= from && r.date <= to).sort(byStart);
}
export const ridesOn = (store, date) => ridesBetween(store, date, date);

export function rideTotals(list) {
  const t = (list || []).reduce((a, r) => ({ n: a.n + 1, km: a.km + (r.km || 0), sec: a.sec + (r.seconds || 0) }), { n: 0, km: 0, sec: 0 });
  t.km = round(t.km, 1);
  return t;
}

// Per week (Monday start), oldest first, lined up with stats.runWeeks.
export function rideWeeks(store, today, weeks = 8) {
  const first = addDays(weekStartOf(today), -(weeks - 1) * 7);
  return Array.from({ length: weeks }, (_, i) => {
    const start = addDays(first, i * 7);
    return { start, ...rideTotals(ridesBetween(store, start, addDays(start, 6))) };
  });
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Newest month first; rides newest first within each.
export function rideMonths(store) {
  const by = new Map();
  for (const r of Object.values(readRides(store).rides)) {
    if (!r?.date) continue;
    const key = r.date.slice(0, 7);
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(r);
  }
  return [...by.keys()].sort().reverse().map((key) => {
    const rides = by.get(key).sort(byStart).reverse();
    return { key, label: `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`, rides, ...rideTotals(rides) };
  });
}
