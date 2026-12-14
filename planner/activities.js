// Completed runs from Intervals.icu (synced there from Garmin), matched to the
// plan. Pure functions over the planner object so they can be tested.
//
// A run is linked to at most one session, and stored on session.result.activity
// (the plan itself never changes). Matching, in order:
//   1. Intervals paired the run with an event this app sent (paired_event_id).
//   2. A planned run on the same day; with several, the closest in length.
//   3. Otherwise it is added as a completed "unplanned" run on that day.
// Runs the person unlinked or removed are remembered in planner.ignoredActivities
// so they are never matched again.

import { addSession, sessionsOn, externalId } from './model.js';
import { workoutTotals } from './runs.js';
import { addDays } from './dates.js';

export const LOOKBACK_DAYS = 14;
export const isRunType = (t) => typeof t === 'string' && /run$/i.test(t);
export const isStrengthType = (t) => typeof t === 'string' && /weight|strength/i.test(t);

// Two decimals, like Garmin (7.04 km).
const round2 = (x) => Math.round(x * 100) / 100;

// Keep only what the app shows. Pace is seconds per km.
export function slimActivity(a) {
  const km = a.distance ? round2(a.distance / 1000) : null;
  const seconds = a.moving_time || a.elapsed_time || null;
  return {
    id: String(a.id),
    name: a.name || 'Run',
    type: a.type || 'Run',
    start: a.start_date_local || null,
    date: String(a.start_date_local || '').slice(0, 10),
    km,
    seconds,
    elapsed: a.elapsed_time || null,
    pace: a.distance && seconds ? Math.round(seconds / (a.distance / 1000)) : null,
    avgHr: a.average_heartrate ? Math.round(a.average_heartrate) : null,
    maxHr: a.max_heartrate ? Math.round(a.max_heartrate) : null,
    elev: a.total_elevation_gain != null ? Math.round(a.total_elevation_gain) : null,
    cadence: a.average_cadence ? Math.round(a.average_cadence * (a.average_cadence < 120 ? 2 : 1)) : null,
    load: a.icu_training_load != null ? Math.round(a.icu_training_load) : null,
    eventId: a.paired_event_id || null,
    device: a.device_name ? String(a.device_name).slice(0, 60) : null,
    ctl: a.icu_ctl != null ? Math.round(a.icu_ctl * 10) / 10 : null,
    atl: a.icu_atl != null ? Math.round(a.icu_atl * 10) / 10 : null,
  };
}

export function slimLaps(laps) {
  return (laps || []).filter((l) => l && (l.distance || l.moving_time)).slice(0, 40).map((l) => {
    const seconds = l.moving_time || l.elapsed_time || null;
    return {
      type: l.type || null,
      label: l.label || null,
      km: l.distance ? Math.round(l.distance) / 1000 : null,
      seconds,
      pace: l.distance && seconds ? Math.round(seconds / (l.distance / 1000)) : null,
      avgHr: l.average_heartrate ? Math.round(l.average_heartrate) : null,
    };
  });
}

// Splits are kept with a run for six weeks. After that they are dropped from
// the saved (and backed-up) plan so the backup doesn't grow without limit;
// opening an older run loads its splits from Intervals again.
export const LAPS_KEEP_DAYS = 42;
export function dropOldLaps(planner, today, keepDays = LAPS_KEEP_DAYS) {
  const cutoff = addDays(today, -keepDays);
  let n = 0;
  for (const s of Object.values(planner?.sessions || {})) {
    const act = s?.result?.activity;
    if (act && act.laps && String(s.date || '') < cutoff) { delete act.laps; n += 1; }
  }
  return n;
}

export const linkedActivityId = (s) => s?.result?.activity?.id || null;

function resultFrom(act, existing) {
  return {
    ...(existing || {}),
    minutes: act.seconds ? Math.round(act.seconds / 60) : existing?.minutes ?? null,
    km: act.km ?? existing?.km ?? null,
    activity: act,
    at: new Date().toISOString(),
  };
}

// Link one run to one session and mark it completed.
export function linkActivity(planner, sessionId, act) {
  const s = planner.sessions[sessionId];
  if (!s) return null;
  s.status = 'completed';
  s.result = resultFrom(act, s.result);
  return s;
}

export function refreshLinked(planner, activities) {
  const sessions = Object.values(planner.sessions);
  // Keep linked runs in step with Intervals: a run reprocessed or edited there
  // (elevation correction off, distance fixed, renamed) shows the new numbers.
  // Also fills in fields added since the run was linked (watch name, two-decimal km).
  for (const a of activities || []) {
    const s = a?.id != null && sessions.find((x) => linkedActivityId(x) === String(a.id));
    if (!s) continue;
    const old = s.result.activity; const fresh = slimActivity(a);
    if (fresh.km !== old.km || fresh.seconds !== old.seconds) delete old.laps; // splits load again
    if (fresh.km != null && s.result.km === old.km) s.result.km = fresh.km;
    if (fresh.seconds && s.result.minutes === (old.seconds ? Math.round(old.seconds / 60) : null)) s.result.minutes = Math.round(fresh.seconds / 60);
    for (const [k, v] of Object.entries(fresh)) if (v != null && k !== 'eventId') old[k] = v;
  }
}

// activities: raw Intervals activities (or the Worker's trimmed copies).
// Returns { matched: [{ id, activityId }], added: [{ id, activityId }] }.
export function matchActivities(planner, activities, { today, addUnplanned = true } = {}) {
  const ignored = new Set(planner.ignoredActivities || []);
  const sessions = Object.values(planner.sessions);
  const linked = new Set(sessions.map(linkedActivityId).filter(Boolean));
  refreshLinked(planner, activities);
  const out = { matched: [], added: [] };
  const acts = (activities || [])
    .filter((a) => a && isRunType(a.type) && a.id != null && a.start_date_local)
    .map(slimActivity)
    .filter((a) => !ignored.has(a.id) && !linked.has(a.id) && (!today || a.date <= today))
    .sort((a, b) => String(a.start).localeCompare(String(b.start)));

  const free = (s) => s.type === 'run' && !linkedActivityId(s);
  for (const act of acts) {
    let s = act.eventId ? sessions.find((x) => free(x) && x.sync?.eventId && Number(x.sync.eventId) === Number(act.eventId)) : null;
    if (!s) {
      const minutes = (act.seconds || 0) / 60;
      const sameDay = sessionsOn(planner, act.date).filter((x) => free(x) && (x.status === 'planned' || x.status === 'completed'));
      // Prefer still-planned runs over ones already ticked off by hand.
      const pool = sameDay.some((x) => x.status === 'planned') ? sameDay.filter((x) => x.status === 'planned') : sameDay;
      s = pool.sort((a, b) => Math.abs(workoutTotals(a.run).minutes - minutes) - Math.abs(workoutTotals(b.run).minutes - minutes))[0] || null;
    }
    if (s) {
      linkActivity(planner, s.id, act);
      out.matched.push({ id: s.id, activityId: act.id });
      continue;
    }
    if (!addUnplanned || !act.date) continue;
    const added = addUnplannedRun(planner, act);
    out.added.push({ id: added.id, activityId: act.id });
  }
  return out;
}

// A watch run with no plan behind it gets its own completed calendar entry.
function addUnplannedRun(planner, act, result) {
  const minutes = Math.max(1, Math.round((act.seconds || 60) / 60));
  const added = addSession(planner, {
    date: act.date,
    time: String(act.start || '').slice(11, 16),
    type: 'run',
    run: { name: act.name, kind: 'easy', notes: '', steps: [{ id: `u${act.id}`, type: 'run', label: 'Run', measure: { by: 'time', seconds: minutes * 60 }, pace: null }] },
  });
  added.unplanned = true;
  linkActivity(planner, added.id, act);
  if (result) for (const k of ['effort', 'feel', 'note']) if (result[k] != null) added.result[k] = result[k];
  return added;
}

// ---------------------------------------------------------------------------
// Linking by hand: a watch run can be moved onto a planned run (a free run that
// turned into the week's long run), moved to another one, or unlinked again.
// ---------------------------------------------------------------------------
export const LINK_WINDOW_DAYS = 7;

// Planned runs a watch run could fill: still planned, not linked, within a
// week either side of the run. Nearest in distance first is marked best.
export function linkCandidates(planner, fromId, { days = LINK_WINDOW_DAYS, pace } = {}) {
  const from = planner.sessions[fromId];
  const act = from?.result?.activity;
  if (!act?.date) return [];
  const lo = addDays(act.date, -days); const hi = addDays(act.date, days);
  const list = Object.values(planner.sessions)
    .filter((s) => s.id !== fromId && s.type === 'run' && !s.unplanned && s.status === 'planned' && !linkedActivityId(s) && s.date >= lo && s.date <= hi)
    .map((s) => ({ s, totals: workoutTotals(s.run, pace) }))
    .sort((a, b) => String(a.s.date).localeCompare(String(b.s.date)) || String(a.s.time || '').localeCompare(String(b.s.time || '')));
  if (act.km != null && list.length) {
    const best = list.reduce((m, c) => (Math.abs(c.totals.km - act.km) < Math.abs(m.totals.km - act.km) ? c : m));
    best.best = true;
  }
  return list.map(({ s, totals, best }) => ({ id: s.id, date: s.date, name: s.run.name, kind: s.run.kind, km: totals.km, minutes: totals.minutes, best: Boolean(best) }));
}

// Put a session the watch run filled back to how it was planned.
function backToPlanned(planner, s) {
  const plannedDate = s.result?.plannedDate;
  if (plannedDate) s.date = plannedDate;
  s.status = 'planned';
  s.result = null;
}

// Move the watch run on session fromId onto planned session toId. The run's
// own feedback (effort, feel, note) goes with it. The planned run moves to the
// day it was actually run (result.plannedDate keeps the planned day). If the
// planned run was on Intervals, its event is queued for removal so it doesn't
// stay on the watch calendar: the watch run is already there.
// Returns { session, removedEvent } or null.
export function moveActivity(planner, fromId, toId) {
  const from = planner.sessions[fromId];
  const to = planner.sessions[toId];
  const act = from?.result?.activity;
  if (!act || !to || to.type !== 'run' || fromId === toId || linkedActivityId(to)) return null;
  const feedback = {};
  for (const k of ['effort', 'feel', 'note']) if (from.result[k] != null) feedback[k] = from.result[k];
  if (from.unplanned) delete planner.sessions[fromId];
  else backToPlanned(planner, from);

  let removedEvent = false;
  if (to.sync?.sentHash || to.sync?.attempted) {
    planner.pendingDeletes.push({ externalId: externalId(to), eventId: to.sync.eventId || null, name: to.run.name, date: to.date });
    to.sync = null;
    removedEvent = true;
  }
  const plannedDate = to.date;
  if (act.date && act.date !== to.date) to.date = act.date;
  linkActivity(planner, toId, act);
  Object.assign(to.result, feedback);
  if (plannedDate !== to.date) to.result.plannedDate = plannedDate;
  else delete to.result.plannedDate;
  return { session: to, removedEvent };
}

// Take the watch run off a planned session: the session goes back to planned
// (on its planned day) and the run stays as an unplanned run.
// Returns the unplanned session, or null.
export function unlinkActivity(planner, id) {
  const s = planner.sessions[id];
  const act = s?.result?.activity;
  if (!act || s.unplanned) return null;
  const result = s.result;
  backToPlanned(planner, s);
  return addUnplannedRun(planner, act, result);
}

// Watch strength workouts (Garmin "Strength" -> Intervals WeightTraining) are
// linked to the app's finished strength session on the same day and kept on
// session.result.watch: time and heart rate only. Never creates or completes
// sessions: the app's own log is what counts.
const slimWatch = (a) => ({
  id: String(a.id), name: a.name || 'Strength', start: a.start_date_local || null, date: String(a.start_date_local || '').slice(0, 10),
  seconds: a.moving_time || a.elapsed_time || null, elapsed: a.elapsed_time || null,
  avgHr: a.average_heartrate ? Math.round(a.average_heartrate) : null, maxHr: a.max_heartrate ? Math.round(a.max_heartrate) : null,
  calories: a.calories ? Math.round(a.calories) : null, load: a.icu_training_load != null ? Math.round(a.icu_training_load) : null,
  device: a.device_name ? String(a.device_name).slice(0, 60) : null,
});
export const watchId = (s) => s?.result?.watch?.id || null;

export function matchStrength(planner, activities, { today } = {}) {
  const ignored = new Set(planner.ignoredActivities || []);
  const sessions = Object.values(planner.sessions);
  const matched = [];
  const acts = (activities || [])
    .filter((a) => a && isStrengthType(a.type) && a.id != null && a.start_date_local)
    .map(slimWatch)
    .filter((a) => !ignored.has(a.id) && (!today || a.date <= today))
    .sort((a, b) => String(a.start).localeCompare(String(b.start)));
  for (const act of acts) {
    const linked = sessions.find((x) => watchId(x) === act.id);
    if (linked) { Object.assign(linked.result.watch, act); continue; } // keep numbers in step with Intervals
    const s = sessionsOn(planner, act.date).find((x) => x.type === 'strength' && x.status === 'completed' && !watchId(x));
    if (!s) continue; // tried again on the next check, once the session is finished in the app
    s.result = { ...(s.result || {}), watch: act };
    matched.push({ id: s.id, activityId: act.id });
  }
  return matched;
}
