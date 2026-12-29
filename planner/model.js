// Weekly planner data model. Pure functions over a plain object so it can be
// saved as JSON and tested without a browser.
//
// Reusable things (run templates, favourites, strength routines), scheduled
// sessions and completed results are kept apart:
//   planner.favourites      reusable run workouts
//   planner.sessions[id]    one scheduled occurrence (run or strength)
//   session.result          what actually happened (never the plan)
//   session.sync            Intervals.icu delivery record for that occurrence
// The strength log in the strength store is the history of finished strength
// sessions; planner changes never touch it.

import { addDays, dayIndex, isDate, weekDates, weekStartOf, daysBetween, todayInSydney } from './dates.js';
import {
  DEFAULT_PACES, cloneWorkout, fitToMinutes, intervalsText, makeTemplate, workoutTotals, hasPaceTarget, TEMPLATE_NAMES, applyPacePref,
} from './runs.js';
import { seedWorkouts, customCopy, rotation } from '../workouts.js';

export const PLANNER_KEY = 'runner-strength-planner-v1';
export const STRENGTH_MINUTES = 30; // 25 min session + 5 min warm-up
export const EXTERNAL_PREFIX = 'strengths:run:';
// Eamon's Worker. Not a secret: it only answers requests carrying the app passcode.
export const DEFAULT_PROXY = 'https://runner-strength-intervals.eamonpennerdilworth.workers.dev';

const uid = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

export function emptyPlanner() {
  return {
    version: 1,
    // Time per date, set when suggesting a week. There is no usual week:
    // dates without an entry have no time limit.
    overrides: {},        // 'YYYY-MM-DD' -> { available, minutes } for that one date
    sessions: {},
    favourites: [],
    paces: JSON.parse(JSON.stringify(DEFAULT_PACES)),
    goal: null,           // optional { distance, date, targetTime }; separate from paces
    prefs: { runs: 3, strength: 2, longRunDay: 6, sendStartTime: false, focus: 'general', spacing: {} },
    pendingDeletes: [],   // Intervals events still to remove after a planned run was deleted
    ignoredActivities: [], // Intervals run ids the person unlinked; never matched again
    wellness: {},         // 'YYYY-MM-DD' -> { sleep, score, hrv, rhr } from Intervals (Garmin)
    runDays: {},          // 'YYYY-MM-DD' -> { n, km, sec, load }: daily run totals from Intervals, for Overview charts
    intervals: { endpoint: DEFAULT_PROXY },
    // Saved strength workouts (see workouts.js). New phones start with the
    // old Sessions A and B; "Build for me" choices are remembered in build.
    strengthWorkouts: seedWorkouts(),
    build: null,
  };
}

export function loadPlanner(raw) {
  const base = emptyPlanner();
  if (!raw || typeof raw !== 'object') return base;
  const p = { ...base, ...raw };
  p.prefs = { ...base.prefs, ...(raw.prefs || {}) };
  p.paces = { ...base.paces, ...(raw.paces || {}) };
  p.intervals = { ...base.intervals, ...(raw.intervals || {}) };
  if (!p.intervals.endpoint) p.intervals.endpoint = DEFAULT_PROXY;
  delete p.defaultAvailability; // the old usual week is no longer used
  if (!p.sessions || typeof p.sessions !== 'object') p.sessions = {};
  if (!p.overrides || typeof p.overrides !== 'object') p.overrides = {};
  if (!Array.isArray(p.favourites)) p.favourites = [];
  if (!Array.isArray(p.strengthWorkouts)) p.strengthWorkouts = seedWorkouts();
  if (!Array.isArray(p.pendingDeletes)) p.pendingDeletes = [];
  if (!Array.isArray(p.ignoredActivities)) p.ignoredActivities = [];
  if (!p.load || typeof p.load !== 'object') p.load = null; // running load summary from the last pull
  if (!p.wellness || typeof p.wellness !== 'object' || Array.isArray(p.wellness)) p.wellness = {}; // date -> { sleep, score, hrv, rhr }
  if (!p.runDays || typeof p.runDays !== 'object' || Array.isArray(p.runDays)) p.runDays = {}; // date -> { n, km, sec, load }
  // Strength finished on another day before this fix was saved on the planned day.
  for (const s of Object.values(p.sessions)) {
    if (s?.type === 'strength' && s.status === 'completed' && s.result?.logDate && !s.result.plannedDate) {
      const day = doneDay(s.result.logDate);
      if (day && day !== s.date && Math.abs(daysBetween(s.date, day)) <= 7) { s.result.plannedDate = s.date; s.date = day; }
    }
  }
  return p;
}

// Sydney calendar day of an ISO time (or a plain date).
function doneDay(iso) {
  if (isDate(iso)) return iso;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : todayInSydney(d);
}

// A strength session counts on the day it was done, not the day it was
// planned: move the calendar entry there and remember the planned day.
export function completeStrengthOn(planner, id, day, result) {
  const s = planner.sessions[id];
  if (!s || s.type !== 'strength' || !isDate(day)) return null;
  const plannedDate = s.result?.plannedDate || s.date;
  if (s.date !== day) s.date = day;
  return setStatus(planner, id, 'completed', { ...result, ...(plannedDate !== day ? { plannedDate } : {}) });
}

// The strength program week moves on by itself once a calendar week in which
// it was trained is over: a Session A or B logged under the current program
// week in an earlier Mon-Sun week means that program week is used up.
// Without this the week only changed by pressing "Start week N+1", so a missed
// week left a new Session B pointing at last week's finished one.
export function strengthWeekFor(log, week, today) {
  const thisWeek = weekStartOf(today);
  const usedBefore = (w) => (log || []).some((e) => e && (e.session === 'A' || e.session === 'B') && e.week === w
    && !e.name && (doneDay(e.date) || thisWeek) < thisWeek);
  let w = Math.max(1, Math.floor(Number(week)) || 1);
  while (usedBefore(w)) w += 1;
  return w;
}

// Planned A/B strength sessions from this week on that still point at an
// older program week move to the current one, unless they were started
// (some sets ticked but not finished). keep(letter, programWeek) says so.
// Returns how many changed.
export function retargetStrength(planner, week, today, keep = () => false) {
  const from = weekStartOf(today);
  let changed = 0;
  for (const s of Object.values(planner.sessions)) {
    if (s.type !== 'strength' || s.status !== 'planned' || s.strength?.custom || s.date < from) continue;
    const pw = s.strength.programWeek;
    if (!(pw < week) || keep(s.strength.session, pw)) continue;
    s.strength.programWeek = week;
    changed += 1;
  }
  return changed;
}

// ---------------------------------------------------------------------------
// Availability
// ---------------------------------------------------------------------------
// Minutes a suggestion assumes for a day nobody gave a time for.
export const UNSET_MINUTES = 60;

// Time for a date, or minutes: null when none was given for that week.
export function availabilityFor(planner, date) {
  const o = planner.overrides[date];
  if (o) return { ...o, override: true };
  return { available: true, minutes: null, override: false };
}

export function setDayOverride(planner, date, value) {
  if (!isDate(date)) throw new Error('Bad date');
  if (value == null) delete planner.overrides[date];
  else planner.overrides[date] = { available: Boolean(value.available), minutes: Math.max(0, Math.round(value.minutes || 0)) };
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------
export function sessionsOn(planner, date) {
  return Object.values(planner.sessions).filter((s) => s.date === date)
    .sort((a, b) => (a.time || '99').localeCompare(b.time || '99') || a.order - b.order);
}

export const sessionsInWeek = (planner, start) => weekDates(start).flatMap((d) => sessionsOn(planner, d));

export function addSession(planner, data) {
  if (!isDate(data.date)) throw new Error('A session needs a date');
  const id = uid();
  const session = {
    id, date: data.date, time: data.time || '', type: data.type, status: 'planned', pinned: Boolean(data.pinned),
    order: Date.now(), createdAt: new Date().toISOString(), note: data.note || '',
    run: data.type === 'run' ? cloneWorkout(data.run) : undefined,
    strength: data.type === 'strength' ? { session: data.strength.session, programWeek: data.strength.programWeek, ...(data.strength.custom ? { custom: JSON.parse(JSON.stringify(data.strength.custom)) } : {}), ...(data.strength.workoutId ? { workoutId: data.strength.workoutId } : {}) } : undefined,
    result: null, sync: null,
  };
  planner.sessions[id] = session;
  return session;
}

export function updateSession(planner, id, patch) {
  const s = planner.sessions[id];
  if (!s) return null;
  for (const key of ['date', 'time', 'pinned', 'note']) if (key in patch) s[key] = patch[key];
  if (patch.run) s.run = JSON.parse(JSON.stringify(patch.run));
  if (patch.strength) s.strength = { ...s.strength, ...patch.strength };
  return s;
}

// Moving keeps the id, so the Intervals event (external_id) is updated in place.
export function moveSession(planner, id, date) {
  if (!isDate(date)) throw new Error('Bad date');
  return updateSession(planner, id, { date });
}

// A duplicate is a new occurrence: new id, no result, no Intervals record.
export function duplicateSession(planner, id, date) {
  const s = planner.sessions[id];
  if (!s) return null;
  return addSession(planner, { date: date || s.date, time: s.time, type: s.type, run: s.run, strength: s.strength, note: s.note });
}

export function removeSession(planner, id) {
  const s = planner.sessions[id];
  if (!s) return;
  // Anything that may exist on Intervals (sent, or an attempt whose result is
  // unknown) keeps its identity in pendingDeletes until removal succeeds.
  if (s.type === 'run' && (s.sync?.sentHash || s.sync?.attempted)) {
    planner.pendingDeletes.push({ externalId: externalId(s), eventId: s.sync.eventId || null, name: s.run.name, date: s.date });
  }
  forgetActivity(planner, s);
  delete planner.sessions[id];
}

function forgetActivity(planner, s) {
  const actId = s.result?.activity?.id;
  if (!actId) return;
  planner.ignoredActivities = [...new Set([...(planner.ignoredActivities || []), String(actId)])].slice(-300);
  s.result = { ...s.result };
  delete s.result.activity;
}

export function setStatus(planner, id, status, result) {
  const s = planner.sessions[id];
  if (!s) return null;
  s.status = status;
  // Undoing a run pulled from Intervals unlinks it for good.
  if (status !== 'completed') forgetActivity(planner, s);
  if (status === 'planned') s.result = null;
  else s.result = { ...(s.result || {}), ...(result || {}), at: new Date().toISOString() };
  return s;
}

// Shorten a run to a time allowance (minutes).
export function shortenRun(planner, id, minutes) {
  const s = planner.sessions[id];
  if (!s || s.type !== 'run') return null;
  s.run = fitToMinutes(s.run, minutes, easyPace(planner));
  return s;
}

const easyPace = (planner) => planner.paces.easy?.slow || DEFAULT_PACES.easy.slow;

export function sessionMinutes(planner, s) {
  if (s.type === 'strength') return STRENGTH_MINUTES;
  return workoutTotals(s.run, easyPace(planner)).minutes;
}

// A strength session's key in the strength flow: 'A', 'B', or 'C.<id>' for a
// custom session (exercises written by ChatGPT, stored on the session).
export const strengthKey = (s) => (s.strength?.custom ? `C.${s.id}` : s.strength?.session);

export function sessionTitle(s) {
  if (s.type === 'strength') return s.strength.custom ? s.strength.custom.name || 'Strength' : `Strength ${s.strength.session}`;
  return s.run.name;
}

// ---------------------------------------------------------------------------
// Totals: planned and completed are kept apart
// ---------------------------------------------------------------------------
export const weekTotals = (planner, start) => totalsFor(planner, sessionsInWeek(planner, start));

// month: 'YYYY-MM'.
export const monthSessions = (planner, month) => Object.values(planner.sessions).filter((s) => String(s.date).startsWith(`${month}-`));
export const monthTotals = (planner, month) => totalsFor(planner, monthSessions(planner, month));

function totalsFor(planner, sessions) {
  const t = {
    run: { planned: { count: 0, minutes: 0, km: 0, estimate: false }, completed: { count: 0, minutes: 0, km: 0 }, skipped: 0 },
    strength: { planned: { count: 0, minutes: 0 }, completed: { count: 0, minutes: 0 }, skipped: 0 },
  };
  for (const s of sessions) {
    if (s.type === 'run') {
      const tot = workoutTotals(s.run, easyPace(planner));
      t.run.planned.count += 1; t.run.planned.minutes += tot.minutes; t.run.planned.km += tot.km;
      t.run.planned.estimate ||= tot.timeEstimate;
      if (s.status === 'completed') {
        t.run.completed.count += 1;
        t.run.completed.minutes += Number(s.result?.minutes) || tot.minutes;
        t.run.completed.km += Number(s.result?.km) || 0;
      } else if (s.status === 'skipped') t.run.skipped += 1;
    } else {
      t.strength.planned.count += 1; t.strength.planned.minutes += STRENGTH_MINUTES;
      if (s.status === 'completed') { t.strength.completed.count += 1; t.strength.completed.minutes += STRENGTH_MINUTES; }
      else if (s.status === 'skipped') t.strength.skipped += 1;
    }
  }
  t.run.planned.km = Math.round(t.run.planned.km * 10) / 10;
  t.run.completed.km = Math.round(t.run.completed.km * 10) / 10;
  return t;
}

// ---------------------------------------------------------------------------
// Intervals.icu event payload and sync status
// ---------------------------------------------------------------------------
export const externalId = (s) => `${EXTERNAL_PREFIX}${s.id}`;

export function eventPayload(planner, s) {
  const time = planner.prefs.sendStartTime && /^\d{2}:\d{2}$/.test(s.time || '') ? s.time : '00:00';
  const tot = workoutTotals(s.run, easyPace(planner));
  const payload = {
    category: 'WORKOUT',
    type: 'Run',
    name: s.run.name,
    start_date_local: `${s.date}T${time}:00`,
    description: intervalsText(s.run),
    external_id: externalId(s),
    moving_time: tot.seconds,
  };
  if (hasPaceTarget(s.run)) payload.target = 'PACE';
  return payload;
}

// FNV-1a over the payload, used to tell whether Intervals has the latest version.
export function payloadHash(payload) {
  const text = JSON.stringify(payload, Object.keys(payload).sort());
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

// Saved | Sent to Intervals | Update needed | Failed | Changed in Intervals
// ('Sending' is shown by the UI while a request runs.)
export function syncStatus(planner, s) {
  if (s.type !== 'run') return null;
  const sync = s.sync;
  if (sync?.conflict) return 'conflict';
  const current = payloadHash(eventPayload(planner, s));
  if (sync?.error && sync.errorHash === current) return 'failed';
  if (sync?.sentHash === current) return 'sent';
  if (sync?.sentHash) return 'update';
  return 'saved';
}

export const SYNC_LABELS = { saved: 'Saved', sending: 'Sending…', sent: 'Sent to Intervals', update: 'Update needed', failed: 'Failed', conflict: 'Changed in Intervals' };

// What the proxy needs for one run: the event, its stored Intervals id, and
// what we last sent (so edits made inside Intervals are not overwritten).
export function sendItem(planner, s, force = false) {
  const event = eventPayload(planner, s);
  const item = { event };
  if (s.sync?.eventId) item.id = s.sync.eventId;
  if (s.sync?.sent) item.expect = s.sync.sent;
  if (force) item.force = true;
  return item;
}

export function markAttempt(planner, id) {
  const s = planner.sessions[id];
  if (!s) return;
  const { removed, ...sync } = s.sync || {};
  s.sync = { ...sync, attempted: true };
  // Wanted on Intervals again: a removal still waiting must not delete it later.
  planner.pendingDeletes = planner.pendingDeletes.filter((d) => d.externalId !== externalId(s));
}

// ---------------------------------------------------------------------------
// Keeping Intervals (and so the Garmin calendar) in step after moves and skips
// ---------------------------------------------------------------------------
const sentDay = (s) => String(s.sync?.sent?.start_date_local || '').slice(0, 10) || null;

// Is there an Intervals entry that no longer belongs there? A run moved onto a
// past day, or skipped, would otherwise stay on the watch calendar on its old
// day. A missed run still on the day it was sent for is left as history, and
// so are old entries of done and skipped runs.
export function isStale(planner, s, today) {
  if (s.type !== 'run' || s.sync?.conflict || !(s.sync?.sentHash || s.sync?.attempted)) return false;
  const day = sentDay(s);
  if (s.status === 'skipped') return (day || s.date) >= today;
  if (!day || day === s.date) return false;
  return s.status === 'planned' ? s.date < today : day >= today;
}
export const staleRuns = (planner, today) => Object.values(planner.sessions).filter((s) => isStale(planner, s, today));

// Queue those entries for removal. sync.removed remembers that the run was on
// Intervals, so moving it back to a coming day sends it again.
export function queueStale(planner, today) {
  const list = staleRuns(planner, today);
  for (const s of list) {
    planner.pendingDeletes.push({ externalId: externalId(s), eventId: s.sync.eventId || null, name: s.run.name, date: sentDay(s) || s.date });
    s.sync = { removed: true };
  }
  return list;
}

// Coming runs whose move never reached Intervals (failed, or never sent), in any week.
export const movedUnsent = (planner, today) => Object.values(planner.sessions).filter((s) => s.type === 'run' && s.status === 'planned' && s.date >= today
  && sentDay(s) && sentDay(s) !== s.date && ['update', 'failed'].includes(syncStatus(planner, s)));

// Runs edited in Intervals that the app won't touch until you choose.
export const conflictRuns = (planner, today) => Object.values(planner.sessions).filter((s) => s.type === 'run' && s.status !== 'completed'
  && syncStatus(planner, s) === 'conflict' && (s.date >= today || (sentDay(s) || '') >= today));

export function recordSent(planner, id, payload, result) {
  const s = planner.sessions[id];
  if (!s) return;
  s.sync = {
    ...(s.sync || {}), externalId: payload.external_id, eventId: result?.id ?? s.sync?.eventId ?? null,
    sent: { name: payload.name, start_date_local: payload.start_date_local, description: payload.description },
    sentHash: payloadHash(payload), sentAt: new Date().toISOString(), error: null, errorHash: null, conflict: null,
    uncertain: Boolean(result?.uncertain),
  };
}

export function recordFailed(planner, id, payload, message) {
  const s = planner.sessions[id];
  if (!s) return;
  s.sync = { ...(s.sync || {}), error: String(message || 'Upload failed').slice(0, 200), errorHash: payloadHash(payload), failedAt: new Date().toISOString() };
}

export function recordConflict(planner, id, result) {
  const s = planner.sessions[id];
  if (!s) return;
  s.sync = { ...(s.sync || {}), eventId: result.id ?? s.sync?.eventId ?? null, conflict: { remote: result.remote || null, at: new Date().toISOString() } };
}

// Apply the proxy's per-event results to the plan. Returns counts.
export function applyResults(planner, sent, results) {
  const byExt = new Map((results || []).map((r) => [r.external_id, r]));
  const counts = { sent: 0, failed: 0, conflict: 0, errors: [] };
  for (const { id, payload } of sent) {
    const r = byExt.get(payload.external_id);
    if (r?.status === 'sent') { recordSent(planner, id, payload, r); counts.sent += 1; }
    else if (r?.status === 'conflict') { recordConflict(planner, id, r); counts.conflict += 1; }
    else { const msg = r?.error || 'No result returned for this workout'; recordFailed(planner, id, payload, msg); counts.failed += 1; counts.errors.push(msg); }
  }
  return counts;
}

// Runs in a week that need sending: planned, today or later, not already current.
export function runsToSend(planner, start, today) {
  return sessionsInWeek(planner, start).filter((s) => s.type === 'run' && s.status === 'planned' && s.date >= today && !['sent', 'conflict'].includes(syncStatus(planner, s)));
}

// ---------------------------------------------------------------------------
// "Suggest this week": simple, explainable rules. A suggestion is only a
// preview: nothing is saved or sent until you accept the items you choose.
// ---------------------------------------------------------------------------
export const FOCUS_NAMES = { general: 'General fitness', '5k': '5 km', '10k': '10 km', half: 'Half marathon', marathon: 'Marathon' };
const FOCUS = {
  general: { quality: 'strides', long: 70 },
  '5k': { quality: 'intervals', long: 70 },
  '10k': { quality: 'intervals', long: 80 },
  half: { quality: 'tempo', long: 95 },
  marathon: { quality: 'tempo', long: 110 },
};

export const DEFAULT_SPACING = { hardApart: true, strengthApart: true, noStrengthBeforeLong: true, strengthOffHardDays: true };
export const SPACING_NAMES = {
  hardApart: 'Keep hard runs (long, intervals, tempo) off consecutive days',
  strengthApart: 'No strength on back-to-back days',
  noStrengthBeforeLong: 'No strength the day before a long run',
  strengthOffHardDays: 'Keep strength off hard-run days',
};

export function suggestRules(planner, focus = 'general') {
  const sp = { ...DEFAULT_SPACING, ...(planner.prefs.spacing || {}) };
  const f = FOCUS[focus] || FOCUS.general;
  return [
    'Pinned, completed and skipped sessions always stay. Other existing sessions stay too unless you tick "Let the suggestion replace".',
    'Nothing is placed on rest days or past days, or beyond the time you gave for each day. One run per day.',
    'With 3 or more runs, one is a long run on your long-run day if it fits, otherwise the day with the most time.',
    `With 4 or more runs, one is a ${TEMPLATE_NAMES[f.quality].toLowerCase()} session (from your focus: ${FOCUS_NAMES[focus] || 'General fitness'}) unless you already chose one.`,
    'Workout paces come from your current training paces, never from a race goal.',
    ...Object.keys(SPACING_NAMES).filter((k) => sp[k]).map((k) => `${SPACING_NAMES[k]} where possible; if not possible, the reason says so.`),
    'Runs are shortened to fit the time available. Anything that cannot fit is listed as a conflict with ways to adjust.',
  ];
}

const MIN_MINUTES = { easy: 20, recovery: 20, strides: 25, long: 45, intervals: 35, tempo: 35, custom: 20, strength: STRENGTH_MINUTES };
const PREFERRED = { easy: 40, recovery: 25, strides: 40, intervals: 45, tempo: 45, custom: 35 };
const isHard = (kind) => ['long', 'intervals', 'tempo'].includes(kind);

export function suggestWeek(planner, start, opts) {
  const today = opts.today;
  const dates = weekDates(start);
  const focus = FOCUS[opts.focus] ? opts.focus : 'general';
  const sp = { ...DEFAULT_SPACING, ...(planner.prefs.spacing || {}) };
  const runsWanted = Math.max(0, Math.min(7, Number(opts.runs ?? planner.prefs.runs)));
  const strengthWanted = Math.max(0, Math.min(4, Number(opts.strength ?? planner.prefs.strength)));
  const longDay = Number(opts.longRunDay ?? planner.prefs.longRunDay);
  const include = [...(opts.include || [])];
  const replaceIds = new Set(opts.replaceIds || []);

  const inWeek = sessionsInWeek(planner, start);
  const canReplace = (s) => s.status === 'planned' && !s.pinned && replaceIds.has(s.id);
  const kept = inWeek.filter((s) => !canReplace(s));
  const replaced = inWeek.filter(canReplace);

  const cap = dates.map((d) => {
    const a = availabilityFor(planner, d);
    return d < today || !a.available ? 0 : (a.minutes ?? UNSET_MINUTES);
  });
  const used = dates.map(() => 0);
  const day = dates.map(() => ({ runs: 0, strength: 0, hard: false, long: false }));
  for (const s of kept) {
    if (s.status === 'skipped') continue;
    const i = dates.indexOf(s.date);
    used[i] += sessionMinutes(planner, s);
    if (s.type === 'run') { day[i].runs += 1; if (isHard(s.run.kind)) day[i].hard = true; if (s.run.kind === 'long') day[i].long = true; }
    else day[i].strength += 1;
  }
  const remaining = (i) => Math.max(0, cap[i] - used[i]);

  const keptRuns = kept.filter((s) => s.type === 'run' && s.status !== 'skipped');
  const keptKinds = keptRuns.map((s) => s.run.kind);
  let toPlace = Math.max(0, runsWanted - keptRuns.length);
  const kinds = [];
  for (const k of include) { if (toPlace > 0 && !keptKinds.includes(k)) { kinds.push(k); toPlace -= 1; } }
  const all = [...keptKinds, ...kinds];
  if (runsWanted >= 3 && !all.includes('long') && toPlace > 0) { kinds.push('long'); toPlace -= 1; }
  if (runsWanted >= 4 && !all.some((k) => ['intervals', 'tempo', 'strides'].includes(k)) && toPlace > 0) { kinds.push(FOCUS[focus].quality); toPlace -= 1; }
  while (toPlace > 0) { kinds.push('easy'); toPlace -= 1; }
  const order = { long: 0, intervals: 1, tempo: 1, strides: 2, easy: 3, recovery: 3, custom: 3 };
  kinds.sort((a, b) => order[a] - order[b]);

  const proposals = [];
  const conflicts = [];
  const nearHard = (i) => (i > 0 && day[i - 1].hard) || (i < 6 && day[i + 1].hard);
  const nearStrength = (i) => (i > 0 && day[i - 1].strength) || (i < 6 && day[i + 1].strength);
  let runsPlaced = keptRuns.length;

  for (const kind of kinds) {
    const min = MIN_MINUTES[kind] ?? 20;
    const candidates = dates.map((d, i) => i).filter((i) => day[i].runs === 0 && remaining(i) >= min);
    if (!candidates.length) {
      const free = dates.map((d, i) => i).filter((i) => day[i].runs === 0 && cap[i] > 0);
      conflicts.push({
        type: 'run', kind,
        reason: `No free day with ${min}+ minutes for a ${TEMPLATE_NAMES[kind].toLowerCase()}.`,
        fixes: [
          `Plan ${runsPlaced} run${runsPlaced === 1 ? '' : 's'} instead of ${runsWanted}.`,
          free.length ? `Add time on ${free.map((i) => DAY_LABELS[i]).join(', ')} (currently under ${min} min free).` : 'Give another day some time instead of rest.',
        ],
        adjust: { runs: runsPlaced },
      });
      continue;
    }
    const score = (i) => {
      let sc = remaining(i);
      if (kind === 'long' && i === longDay) sc += 1000;
      if (sp.hardApart && isHard(kind) && nearHard(i)) sc -= 300;
      if (!isHard(kind) && day[i].hard) sc -= 100;
      if (!isHard(kind)) sc -= 25 * ((i > 0 && day[i - 1].runs) + (i < 6 && day[i + 1].runs));
      if (day[i].strength && sp.strengthOffHardDays && isHard(kind)) sc -= 120;
      else if (day[i].strength) sc -= 30;
      return sc;
    };
    const i = candidates.sort((a, b) => score(b) - score(a) || a - b)[0];
    const preferred = kind === 'long' ? FOCUS[focus].long : (PREFERRED[kind] ?? 40);
    const minutes = Math.min(remaining(i), preferred);
    const run = applyPacePref(fitToMinutes(makeTemplate(kind, planner.paces), minutes, easyPace(planner)), planner.prefs);
    const actual = workoutTotals(run, easyPace(planner)).minutes;
    const reasons = [];
    if (kind === 'long') reasons.push(i === longDay ? 'Your long-run day.' : `Your long-run day (${DAY_LABELS[longDay]}) ${remaining(longDay) < min ? 'does not have enough time' : 'is taken'}, so it goes on the day with the most time.`);
    else if (isHard(kind)) reasons.push(sp.hardApart && nearHard(i) ? 'Next to another hard day: no other day had room.' : 'Away from your other hard days.');
    else reasons.push('Spread out between your other runs.');
    if (minutes < preferred) reasons.push(`Shortened to fit the ${remaining(i)} min available.`);
    used[i] += actual; day[i].runs += 1; runsPlaced += 1;
    if (isHard(kind)) day[i].hard = true; if (kind === 'long') day[i].long = true;
    proposals.push({ key: uid(), type: 'run', date: dates[i], kind, run, minutes: actual, reason: reasons.join(' ') });
  }

  const keptStrength = kept.filter((s) => s.type === 'strength' && s.status !== 'skipped');
  // Saved workouts take turns: the one done or planned longest ago comes next.
  const lastUsed = lastUsedWorkouts(planner);
  for (const s of keptStrength) if (s.strength.workoutId) lastUsed[s.strength.workoutId] = '9999';
  const queue = rotation(planner.strengthWorkouts, lastUsed);
  let strengthPlaced = keptStrength.length;
  const strengthToPlace = Math.max(0, strengthWanted - keptStrength.length);
  for (let n = 0; n < strengthToPlace; n += 1) {
    const candidates = dates.map((d, i) => i).filter((i) => day[i].strength === 0 && remaining(i) >= STRENGTH_MINUTES);
    if (!candidates.length) {
      conflicts.push({
        type: 'strength', reason: `No day left with ${STRENGTH_MINUTES} free minutes for a strength session.`,
        fixes: [`Plan ${strengthPlaced} strength session${strengthPlaced === 1 ? '' : 's'} instead of ${strengthWanted}.`, 'Add time to a day that already has an easy run, or shorten a run.'],
        adjust: { strength: strengthPlaced },
      });
      continue;
    }
    const score = (i) => {
      let sc = remaining(i) / 10;
      if (!day[i].runs) sc += 30;
      if (sp.strengthOffHardDays && day[i].hard) sc -= 80;
      if (sp.strengthApart && nearStrength(i)) sc -= 100;
      if (sp.noStrengthBeforeLong && i < 6 && day[i + 1].long) sc -= 60;
      return sc;
    };
    const i = candidates.sort((a, b) => score(b) - score(a) || a - b)[0];
    const w = queue.length ? queue[n % queue.length] : null;
    const notes = [day[i].runs ? 'Shares the day with a run.' : 'A day without a run.'];
    if (sp.strengthApart && nearStrength(i)) notes.push('Back-to-back with another strength day: no better day had room.');
    if (sp.noStrengthBeforeLong && i < 6 && day[i + 1].long) notes.push('Day before the long run: no better day had room.');
    if (sp.strengthOffHardDays && day[i].hard) notes.push('Same day as a hard run: no better day had room.');
    used[i] += STRENGTH_MINUTES; day[i].strength += 1; strengthPlaced += 1;
    proposals.push({ key: uid(), type: 'strength', date: dates[i], strength: w ? { session: 'C', programWeek: opts.programWeek, custom: customCopy(w), workoutId: w.id } : { session: 'A', programWeek: opts.programWeek }, minutes: STRENGTH_MINUTES, reason: notes.join(' ') });
  }

  proposals.sort((a, b) => a.date.localeCompare(b.date));
  return { proposals, conflicts, kept: kept.map((s) => s.id), replace: replaced.map((s) => s.id), focus };
}

// workoutId -> the latest date a session of that saved workout is on.
export function lastUsedWorkouts(planner) {
  const out = {};
  for (const s of Object.values(planner.sessions || {})) {
    const id = s?.type === 'strength' && s.status !== 'skipped' ? s.strength?.workoutId : null;
    if (id && (!out[id] || s.date > out[id])) out[id] = s.date;
  }
  return out;
}

const DAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// Accept only what you ticked. Sessions are removed only if you chose to let
// the suggestion replace them; pinned and completed history is never touched.
export function acceptSuggestion(planner, start, suggestion) {
  for (const id of suggestion.replace || []) {
    const s = planner.sessions[id];
    if (s && s.status === 'planned' && !s.pinned && weekDates(start).includes(s.date)) removeSession(planner, id);
  }
  return suggestion.proposals.filter((p) => !p.excluded).map((p) => addSession(planner, { date: p.date, type: p.type, run: p.run, strength: p.strength }));
}

export const isPast = (date, today) => daysBetween(date, today) > 0;
export { addDays };
