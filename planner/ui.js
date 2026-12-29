// "This Week" planner screens. Rendering follows the rest of the app: plain
// HTML strings with data-action buttons, handled by app.js's click listener.

import {
  todayInSydney, weekStartOf, weekDates, addDays, formatDay, formatWeekRange, DAY_NAMES, DAY_SHORT, dayIndex, isDate, daysBetween, minutesText, secondsText,
} from './dates.js';
import {
  PLANNER_KEY, loadPlanner, availabilityFor, setDayOverride, UNSET_MINUTES, sessionsOn, sessionsInWeek,
  addSession, updateSession, moveSession, completeStrengthOn, duplicateSession, removeSession, setStatus, shortenRun, sessionMinutes,
  sessionTitle, strengthKey, weekTotals, monthTotals, monthSessions, syncStatus, SYNC_LABELS, recordFailed, runsToSend, sendItem, markAttempt, applyResults,
  DEFAULT_PROXY, suggestWeek, acceptSuggestion, suggestRules, FOCUS_NAMES, DEFAULT_SPACING, SPACING_NAMES, STRENGTH_MINUTES,
  retargetStrength, lastUsedWorkouts, isStale, staleRuns, queueStale, movedUnsent, conflictRuns,
} from './model.js';
import { customCopy, toneFor } from '../workouts.js';
import {
  TEMPLATE_IDS, TEMPLATE_NAMES, STEP_TYPES, STEP_TYPE_NAMES, PACE_NAMES, makeTemplate, garminTestWorkout, intervalsText,
  workoutTotals, validateWorkout, fitToMinutes, fitToKm, NO_PACE_KINDS, withoutPace, withPace, applyPacePref, hasPaceTarget, formatPace, parsePace, timeStep, repeat, cloneWorkout, NOTES_MAX,
} from './runs.js';
import { buildPrompt, parsePlan, planStart, replaceable } from './importer.js';
import { syncProblem } from './sync.js';
import { testConnection, sendEvents, deleteEvents, getPasscode, setPasscode, fetchActivities, fetchLaps, fetchStreams, fetchWellness } from './intervals.js';
import { mergeWellness, wellnessFor, sleepText, WELLNESS_DAYS } from './wellness.js';
import { routeSvg, routeLatLngs, chartsHtml, pointAt, readout, enrich, steadyRun } from './trace.js';
import { loadSummary, loadNote, HISTORY_DAYS } from './load.js';
import { matchActivities, matchStrength, refreshLinked, slimLaps, slimActivity, dropOldLaps, LAPS_KEEP_DAYS, LOOKBACK_DAYS, linkCandidates, moveActivity, unlinkActivity } from './activities.js';
import { runReport } from './export.js';
import { intervalRows, sumLaps, LAP_FILTERS } from './laps.js';
import { HISTORY_STORE_KEY, readHistory, mergeHistory, nextBackfillWindow, backfillProgress, monthGroups } from './history.js';
import { mergeRunDays, runWeeks, runMonths, longestRun, strengthWeeks, recoveryTrend, rangeStatus, usualRange, WEEKS } from './stats.js';
import { barChart, trendChart } from './minicharts.js';
import { RIDE_STORE_KEY, RIDE_WORKER, readRides, mergeRides, removeRide, nextRideWindow, ridesOn, ridesBetween, rideTotals, rideWeeks, rideMonths, indoorRide } from './rides.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = (v) => JSON.parse(JSON.stringify(v));

export function createPlanner(ctx) {
  // ctx: { render(), strengthWeek(), strengthStageLabel(week), strengthProgress(letter, week), startStrength(letter, week, plannedId) }
  let planner = loadPlanner(read());
  const ui = {
    weekStart: weekStartOf(todayInSydney()),
    sheet: null,          // { kind, id?, date? }
    builder: null,        // { workout, date, time, sessionId, favouriteId }
    suggestion: null, suggestOpts: null,
    sending: new Set(),
    notice: null,         // { text, tone }
    conn: null,           // connection test result
    view: 'week',         // week | builder | suggest | runs | intervals
    selectedDate: todayInSydney(),
    lapsLoading: new Set(),
    lapFilter: 'all',
    lapOpen: new Set(),
    streamExtra: new Map(), // activity id → { zones, drift, version } from the same request
    streams: new Map(),    // activity id → points | 'loading' | 'none' (kept in memory only, not synced)
    pulling: false, lastPull: 0,
    runsMode: 'plan',      // Workouts > Runs: plan | history
    histOpen: null,        // months open in the run history (current month by default)
    histLaps: new Map(),   // activity id → splits for an older run (memory only)
    backfill: null,        // { state: 'running' | 'error', error? }
  };
  // A year of completed runs, on this device only (never synced). See history.js.
  let history = readHistory(localStorage.getItem(HISTORY_STORE_KEY));
  const saveHistory = () => { try { localStorage.setItem(HISTORY_STORE_KEY, JSON.stringify(history)); } catch { /* the list still shows this session */ } };
  // Bike rides from Intervals, on this device only (never synced). See rides.js.
  let rides = readRides(localStorage.getItem(RIDE_STORE_KEY));
  const saveRides = () => { try { localStorage.setItem(RIDE_STORE_KEY, JSON.stringify(rides)); } catch { /* still shown this session */ } };

  function read() { try { return JSON.parse(localStorage.getItem(PLANNER_KEY) || 'null'); } catch { return null; } }
  // quiet: store on this device without counting as a change to back up
  // (e.g. only the "last checked" time moved), so opening the app doesn't
  // upload a new backup and make other devices reload.
  function save({ quiet = false } = {}) { try { localStorage.setItem(PLANNER_KEY, JSON.stringify(planner)); } catch { /* still usable */ } if (!quiet) ctx.onSaved?.(); }
  const today = () => todayInSydney();
  const easyPace = () => planner.paces.easy?.slow || 420;
  const notify = (text, tone = 'ok') => { ui.notice = { text, tone }; };
  const commit = () => { save(); ctx.render(); };
  // Pop-ups stack: a pop-up opened from another one remembers it, and
  // closing goes back one level instead of closing everything.
  const openOver = (next) => { ui.sheet = { ...next, back: ui.sheet || null }; };
  const backToSession = (id) => {
    let b = ui.sheet;
    while (b && !(b.kind === 'session' && b.id === id)) b = b.back;
    ui.sheet = b || { kind: 'session', id };
  };

  // -------------------------------------------------------------------------
  // Small render helpers
  // -------------------------------------------------------------------------
  const pill = (text, tone = '') => `<span class="pill ${tone}">${esc(text)}</span>`;
  const statusPill = (s) => (s.status === 'completed' ? pill('Completed', 'done') : s.status === 'skipped' ? pill('Skipped', 'skipped') : pill('Planned'));
  function syncPill(s) {
    if (s.type !== 'run') return '';
    if (ui.sending.has(s.id)) return pill(SYNC_LABELS.sending, 'sending');
    const st = syncStatus(planner, s);
    return pill(SYNC_LABELS[st], `sync-${st}`);
  }
  const TAB_ICONS = {
    week: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>',
    plan: '<rect x="3.5" y="4.5" width="17" height="16" rx="2.5"/><path d="M3.5 9.5h17M8 3v3M16 3v3M7.5 13.5h3M13.5 13.5h3M7.5 17h3"/>',
    workouts: '<path d="M13.5 5.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM9 21l2.5-5.5 3 2.5V22M7 11.5 9.5 8l4 .5 2.5 3.5 3 .5M11.5 15.5 9.5 8M6 21h3"/>',
    overview: '<path d="M4 20.5h16M6.5 17v-5M11 17V7M15.5 17v-7.5M20 17V4.5" />',
  };
  // Runs and Strength share the Workouts tab.
  const TAB_OF = { runs: 'workouts', strength: 'workouts', rides: 'workouts' };
  const tabs = (current) => { const active = TAB_OF[current] || current; return `<nav class="tabs" aria-label="Sections">
    ${[['week', 'Home'], ['plan', 'Plan'], ['workouts', 'Workouts'], ['overview', 'Overview']].map(([v, l]) => `<button type="button" class="tab ${active === v ? 'active' : ''}" data-action="pl-tab" data-view="${v}" ${active === v ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${TAB_ICONS[v]}</svg><span>${l}</span></button>`).join('')}
  </nav>`; };
  // Runs / Strength switch at the top of the Workouts tab.
  const workoutsSwitch = (on) => `<div class="segmented three workouts-switch" role="tablist">${[['runs', 'Runs'], ['strength', 'Strength'], ['rides', 'Rides']].map(([v, l]) => `<button type="button" class="${on === v ? 'on' : ''}" data-action="pl-tab" data-view="${v}" role="tab" aria-selected="${on === v}">${l}</button>`).join('')}</div>`;
  const noticeHtml = () => (ui.notice ? `<div class="notice ${ui.notice.tone}" role="status"><span>${esc(ui.notice.text)}</span><button type="button" class="notice-close" data-action="pl-dismiss" aria-label="Dismiss">×</button></div>` : '');

  const kmText = (km) => String(Math.round(km * 10) / 10);
  // A run the watch recorded: two decimals, like Garmin (7.04 km).
  const actKm = (km) => Number(km).toFixed(2);

  // Scroll pickers: on iPhone a <select> opens the native wheel, so numbers
  // are picked, never typed. The current value is always kept as an option.
  const range = (from, to, step) => { const out = []; for (let v = from; v <= to + 1e-9; v += step) out.push(Math.round(v * 100) / 100); return out; };
  const KM_VALUES = [...range(0.1, 3, 0.1), ...range(3.5, 60, 0.5)];
  // Switch a step between time and distance, keeping roughly the same
  // effort: converts with the step's own pace (or easy pace) and snaps to
  // the values the pickers offer.
  function switchMeasure(step, by) {
    if (step.measure.by === by) return step.measure;
    const pace = step.pace ? (step.pace.slow + step.pace.fast) / 2 : easyPace();
    if (by === 'distance') {
      const km = (step.measure.seconds || 300) / pace;
      const snap = KM_VALUES.reduce((a, v) => (Math.abs(v - km) < Math.abs(a - km) ? v : a), KM_VALUES[0]);
      return { by: 'distance', km: Math.round(snap * 10) / 10 };
    }
    const sec = (step.measure.km || 1) * pace;
    return { by: 'time', seconds: Math.max(10, Math.round(sec / (sec >= 600 ? 60 : 10)) * (sec >= 600 ? 60 : 10)) };
  }
  const PACE_VALUES = range(150, 720, 5);
  function picker(attrs, values, current, label = String, blank = null) {
    const list = [...values];
    const cur = current === '' || current == null ? null : Number(current);
    if (cur != null && !list.some((v) => Math.abs(v - cur) < 1e-9)) { list.push(cur); list.sort((a, b) => a - b); }
    const blankOpt = blank != null ? `<option value="" ${cur == null ? 'selected' : ''}>${esc(blank)}</option>` : '';
    return `<select class="picker" ${attrs}>${blankOpt}${list.map((v) => `<option value="${v}" ${cur != null && Math.abs(v - cur) < 1e-9 ? 'selected' : ''}>${esc(label(v))}</option>`).join('')}</select>`;
  }
  // Pace picker: values are "m:ss" strings so existing parsing keeps working.
  function pacePicker(attrs, seconds, blank = '—') {
    const list = [...PACE_VALUES];
    if (seconds != null && !list.includes(Math.round(seconds))) { list.push(Math.round(seconds)); list.sort((a, b) => a - b); }
    return `<select class="picker pace" ${attrs}><option value="" ${seconds == null ? 'selected' : ''}>${esc(blank)}</option>${list.map((v) => `<option value="${formatPace(v)}" ${seconds != null && Math.round(seconds) === v ? 'selected' : ''}>${formatPace(v)}</option>`).join('')}</select>`;
  }

  function runSummary(run) {
    const t = workoutTotals(run, easyPace());
    return `${t.timeEstimate ? '~' : ''}${minutesText(t.minutes)} · ~${kmText(t.km)} km`;
  }

  // Colour family for each kind of session (see .kind-* in styles.css).
  const KIND_LABEL = { easy: 'Easy run', recovery: 'Recovery', long: 'Long run', intervals: 'Intervals', tempo: 'Tempo', strides: 'Strides', custom: 'Custom', strength: 'Strength' };
  const kindOf = (s) => (s.type === 'strength' ? 'strength' : (KIND_LABEL[s.run.kind] ? s.run.kind : 'custom'));
  // Colour classes: run types, and Strength A / B with their own colours.
  const kindCls = (s) => `kind-${kindOf(s)}${s.type === 'strength' ? ` stile-${s.strength.custom ? s.strength.custom.tone || 'C' : s.strength.session}` : ''}`;

  function cardMeta(s) {
    const time = s.time ? `${s.time} · ` : '';
    if (s.type === 'run') {
      const t = workoutTotals(s.run, easyPace());
      return `${time}${t.timeEstimate ? '~' : ''}${minutesText(t.minutes)} · ~${kmText(t.km)} km`;
    }
    const prog = ctx.strengthProgress(strengthKey(s), s.strength.programWeek);
    if (s.strength.custom) {
      const n = s.strength.custom.exercises.length;
      if (s.status === 'completed') return `${time}${prog.complete}/${prog.total} exercises`;
      return `${time}${n} exercise${n === 1 ? '' : 's'}${s.status === 'planned' && prog.complete ? ` · ${prog.complete}/${prog.total} done` : ''}`;
    }
    // Finished: the actual result line below says the time, so just the program.
    if (s.status === 'completed') return `${time}Week ${s.strength.programWeek} · ${prog.complete}/${prog.total} exercises`;
    return `${time}${STRENGTH_MINUTES} min · week ${s.strength.programWeek}${s.status === 'planned' && prog.complete ? ` · ${prog.complete}/${prog.total} done` : ''}`;
  }

  // One-tap action on a card: send an unsent run, or start a strength session.
  function quickAction(s) {
    if (s.status !== 'planned') return '';
    if (s.type === 'strength') return `<button type="button" class="wc-go" data-action="pl-start-strength" data-id="${s.id}">Start</button>`;
    const st = syncStatus(planner, s);
    if (ui.sending.has(s.id) || st === 'sent' || st === 'conflict' || s.date < today()) return '';
    return `<button type="button" class="wc-go" data-action="pl-send-one" data-id="${s.id}">${st === 'update' ? 'Update' : 'Send'}</button>`;
  }

  // A run's notes (e.g. the session goal from ChatGPT) as one plain line.
  const goalText = (notes) => String(notes || '').replace(/\s+/g, ' ').trim();
  // Full coaching notes with paragraph breaks; long ones fold behind Read more.
  function notesBlock(notes, key, cls = 'run-goal') {
    const text = String(notes || '').trim();
    if (!text) return '';
    const long = text.length > 320 || text.split('\n').length > 5;
    const open = ui.notesOpen === key;
    return `<div class="${cls} ${long && !open ? 'folded' : ''}"><div class="notes-text">${esc(text)}</div>${long ? `<button type="button" class="link-button notes-toggle" data-action="pl-notes-toggle" data-key="${esc(key)}" aria-expanded="${open}">${open ? 'Read less' : 'Read more'}</button>` : ''}</div>`;
  }
  function sessionCard(s) {
    const m = cardMeta(s);
    const done = s.status === 'completed';
    const w = done && s.type === 'strength' && s.result?.watch;
    // A finished run: what was run is the headline, the plan drops to a small tag.
    const r = done && s.type === 'run' && s.result && (s.result.minutes || s.result.km) ? s.result : null;
    const ranHead = r ? [r.km ? `${r.activity ? actKm(r.km) : r.km} km` : '', r.minutes ? minutesText(r.minutes) : ''].filter(Boolean).join(' · ') : '';
    const ranSub = r ? [r.activity?.pace ? `${formatPace(r.activity.pace)} /km` : '', r.activity?.avgHr ? `${r.activity.avgHr} bpm` : '', r.effort ? `effort ${r.effort}/10` : ''].filter(Boolean).join(' · ') : '';
    const result = w ? `<span class="wc-result">✓ ${[w.seconds ? secondsText(w.seconds) : '', w.avgHr ? `avg ${w.avgHr} bpm` : '', w.calories ? `${w.calories} kcal` : ''].filter(Boolean).join(' · ')}</span>`
      : r ? `<span class="wc-done"><span class="wc-line"><span class="wc-head">${esc(ranHead)}</span>${ranSub ? `<em class="wc-sub">${esc(ranSub)}</em>` : ''}</span></span><span class="wc-planned">Planned ${esc(m)}</span>` : '';
    const pills = [s.status === 'skipped' ? pill('Skipped', 'skipped') : '', s.status === 'completed' ? '' : syncPill(s), s.pinned ? pill('Pinned') : ''].join('');
    return `<article class="workout-card ${kindCls(s)} ${s.status}" draggable="true" data-drag-id="${s.id}">
      <button type="button" class="wc-main" data-action="pl-open" data-id="${s.id}">
        <span class="wc-title">${esc(sessionTitle(s))}</span>
        ${r ? '' : `<span class="wc-when">${esc(m)}</span>`}
        ${!done && s.type === 'run' && s.run?.notes ? `<span class="wc-goal">${esc(goalText(s.run.notes))}</span>` : ''}
        ${result}
        ${pills.trim() ? `<span class="plan-card-pills">${pills}</span>` : ''}
      </button>
      <div class="wc-side">
        <button type="button" class="wc-check ${done ? 'on' : ''}" data-action="pl-check" data-id="${s.id}" aria-pressed="${done}" aria-label="${done ? 'Completed' : 'Mark completed'}: ${esc(sessionTitle(s))}">${done ? '✓' : ''}</button>
        ${quickAction(s)}
      </div>
    </article>`;
  }

  // A bike ride from the watch: tracked, never planned. Tap for the details.
  const BIKE = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="16.5" r="3.5"/><circle cx="18.5" cy="16.5" r="3.5"/><path d="M5.5 16.5 9 9h6l3.5 7.5M9 9l3 7.5h-2M14 6h2.5l-1.5 3"/></svg>';
  const rideKind = (r) => `kind-ride${indoorRide(r) ? ' indoor' : ''}`;
  const rideTitle = (r) => r.name || (indoorRide(r) ? 'Indoor ride' : 'Ride');
  const rideMeta = (r) => [r.seconds ? hm(r.seconds) : '', r.km ? `${actKm(r.km)} km` : ''].filter(Boolean).join(' · ');
  const rideChip = (r) => `<button type="button" class="glance-chip ${rideKind(r)} completed" data-action="pl-ride-open" data-ride="${esc(r.id)}"><strong>${esc(rideTitle(r))}</strong><small>${esc(rideMeta(r))}</small></button>`;
  function rideCard(r) {
    const time = r.start ? r.start.slice(11, 16) : '';
    const extra = [r.speed ? `${r.speed} km/h` : '', r.avgHr ? `${r.avgHr} bpm` : '', r.watts ? `${r.watts} W` : ''].filter(Boolean).join(' · ');
    return `<article class="workout-card ${rideKind(r)} completed ride-card">
      <button type="button" class="wc-main" data-action="pl-ride-open" data-ride="${esc(r.id)}">
        <span class="wc-title">${esc(rideTitle(r))}</span>
        <span class="wc-when">${esc([time, rideMeta(r)].filter(Boolean).join(' · '))}</span>
        ${extra ? `<span class="wc-result">✓ ${esc(extra)}</span>` : ''}
      </button>
      <div class="wc-side"><span class="wc-check on ride-mark" aria-hidden="true">${BIKE}</span></div>
    </article>`;
  }

  // Progress ring for the week header: activities done of planned, count in the middle.
  function ring(done, total) {
    const r = 19; const c = 2 * Math.PI * r; const f = total ? Math.min(1, done / total) : 0;
    return `<span class="week-ring${total && done >= total ? ' full' : ''}" role="img" aria-label="${done} of ${total} activities done"><svg viewBox="0 0 46 46" aria-hidden="true"><defs><linearGradient id="wr-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" class="wr-a"/><stop offset="1" class="wr-b"/></linearGradient></defs><circle cx="23" cy="23" r="${r}" class="wr-track"/>${f > 0 ? `<circle cx="23" cy="23" r="${r}" class="wr-fill" stroke-dasharray="${(c * f).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 23 23)"/>` : ''}</svg><b>${done}<small>/${total}</small></b></span>`;
  }

  // -------------------------------------------------------------------------
  // This Week
  // -------------------------------------------------------------------------
  // Home Totals card body for one period (week or month): distance done of
  // planned with a bar, then runs, strength and time. t: weekTotals/monthTotals shape.
  const hmShort = minutesText;
  function totalsBody(t, km, rt) {
    const planned = t.run.planned.km;
    const pct = planned ? Math.min(100, Math.round((km / planned) * 100)) : 0;
    const tile = (label, value) => `<div class="tot-tile"><span>${label}</span><strong>${value}</strong></div>`;
    return `<div class="tot-dist"><strong>${kmText(km)}</strong><span>${planned ? `of ${kmText(planned)} km` : 'km'}</span>${rt?.n ? `<em class="tot-ride">${rt.n} ride${rt.n === 1 ? '' : 's'} · ${kmText(rt.km)} km</em>` : ''}</div>
      <div class="tot-bar" aria-hidden="true"><i style="width:${pct}%"></i></div>
      <div class="tot-tiles">${tile('Runs', `${t.run.completed.count}/${t.run.planned.count}`)}${tile('Strength', `${t.strength.completed.count}/${t.strength.planned.count}`)}${tile('Time', hmShort(t.run.completed.minutes))}</div>`;
  }
  // Completed run km (watch distance, else the plan's) for one week or month.
  const kmOf = (list) => Math.round(list.filter((s) => s.type === 'run' && s.status === 'completed')
    .reduce((sum, s) => sum + (Number(s.result?.km) || workoutTotals(s.run, easyPace()).km), 0) * 10) / 10;
  const weekKmDone = (ws) => kmOf(sessionsInWeek(planner, ws));
  const monthKm = (month) => kmOf(monthSessions(planner, month));

  function renderWeek() {
    const start = ui.weekStart;
    const dates = weekDates(start);
    if (!dates.includes(ui.selectedDate)) ui.selectedDate = dates.includes(today()) ? today() : start;
    const sel = ui.selectedDate;
    const isThisWeek = start === weekStartOf(today());
    const toSend = runsToSend(planner, start, today());
    const all = sessionsInWeek(planner, start);
    const done = all.filter((s) => s.status === 'completed');
    const counted = all.filter((s) => s.status !== 'skipped');
    const t = weekTotals(planner, start);
    const wkRides = rideTotals(ridesBetween(rides, start, addDays(start, 6)));
    const moRides = rideTotals(ridesBetween(rides, `${sel.slice(0, 7)}-01`, `${sel.slice(0, 7)}-31`));
    const totMonth = ui.totMode === 'month';
    const kmDone = weekKmDone(start);

    const strip = dates.map((date) => {
      const list = sessionsOn(planner, date);
      const missed = date < today() && list.some((s) => s.status === 'planned');
      const dots = [...list.map((s) => `<i class="dot ${kindCls(s)} ${s.status}"></i>`), ...ridesOn(rides, date).map((r) => `<i class="dot ${rideKind(r)} completed"></i>`)].slice(0, 4).join('');
      return `<button type="button" class="strip-day ${date === sel ? 'selected' : ''} ${date === today() ? 'today' : ''} ${missed ? 'missed' : ''}" data-action="pl-select-day" data-date="${date}" data-drop-date="${date}" aria-pressed="${date === sel}" aria-label="${esc(formatDay(date, { weekday: 'long', day: 'numeric', month: 'long' }))}, ${list.length} session${list.length === 1 ? '' : 's'}">
        <span class="strip-name">${DAY_SHORT[dayIndex(date)].toUpperCase()}</span>
        <span class="strip-num">${Number(date.slice(8))}</span>
        <span class="strip-dots">${dots}</span>
      </button>`;
    }).join('');

    const dayList = sessionsOn(planner, sel);
    const dayRides = ridesOn(rides, sel);
    const heading = sel === today() ? "Today's workouts" : `${DAY_NAMES[dayIndex(sel)]}'s workouts`;


    const late = configured() && !ui.deleting ? [...staleRuns(planner, today()), ...movedUnsent(planner, today()).filter((s) => !toSend.includes(s) && !ui.sending.has(s.id))] : [];
    const clashes = conflictRuns(planner, today());
    const upToDate = !toSend.length && !planner.pendingDeletes.length && !late.length && !clashes.length;
    const behind = `${late.length ? `<div class="notice warn"><span>${late.length === 1 ? `${esc(late[0].run.name)} hasn't` : `${late.length} moved or skipped runs haven't`} been updated in Intervals yet.</span><button type="button" class="quiet-button small" data-action="pl-tidy">Update now</button></div>` : ''}
        ${clashes.length ? `<div class="notice warn"><span>${esc(clashes[0].run.name)} was changed in Intervals, so the app left it alone there.</span><button type="button" class="quiet-button small" data-action="pl-open" data-id="${clashes[0].id}">Open</button></div>` : ''}`;
    const pending = planner.pendingDeletes.length && !ui.deleting
      ? `<div class="notice warn"><span>${planner.pendingDeletes.length} removed run${planner.pendingDeletes.length === 1 ? ' is' : 's are'} still on Intervals.</span><button type="button" class="quiet-button small" data-action="pl-retry-deletes">Remove now</button></div>` : '';

    return `<div class="app-shell planner">
      ${topbarHome(sel)}
      ${tabs('week')}
      <section class="week-head">
        <div class="week-nav">
          <button class="week-step" type="button" data-action="pl-week" data-delta="-7" aria-label="Previous week">‹</button>
          <div class="week-nav-label">${ring(done.length, counted.length)}<span><strong>${isThisWeek ? 'This week' : formatWeekRange(start)}</strong>${isThisWeek ? `<small>${formatWeekRange(start)}</small>` : '<button type="button" class="link-button" data-action="pl-week" data-delta="0">Back to this week</button>'}</span></div>
          <button class="week-step" type="button" data-action="pl-week" data-delta="7" aria-label="Next week">›</button>
        </div>
        <div class="strip ${ui.slide ? `slide-${ui.slide}` : ''}">${strip}</div>
      </section>
      <section class="page week-page">
        ${noticeHtml()}
        <div class="day-heading">
          <h2>${heading}</h2>
        </div>
        <div class="workout-list" data-drop-date="${sel}">
          ${dayList.length || dayRides.length ? dayList.map(sessionCard).join('') + dayRides.map(rideCard).join('') : '<p class="empty-day">Nothing planned.</p>'}
        </div>
        ${sel <= today() ? nightLine(sel) : ''}
        ${toSend.length || planner.pendingDeletes.length ? `<div class="week-status"><button type="button" class="send-chip" data-action="pl-send-week">Send this week's runs (${toSend.length})</button></div>
        ${pending}` : ''}
        ${behind}

      <div class="home-overview below">
        <div class="overview">
          <div class="overview-head"><h3>Totals</h3><span class="tot-head-right"><span class="segmented tot-switch" role="tablist">${[['week', 'Week'], ['month', 'Month']].map(([k, l]) => `<button type="button" role="tab" class="${(k === 'month') === totMonth ? 'on' : ''}" data-action="pl-tot-mode" data-mode="${k}" aria-selected="${(k === 'month') === totMonth}">${l}</button>`).join('')}</span><button type="button" class="sheet-more small" data-action="pl-week-menu" aria-label="More week options" aria-haspopup="menu" aria-expanded="${ui.weekMenu ? 'true' : 'false'}">⋯</button></span></div>
          ${ui.weekMenu ? `<div class="sheet-menu inline-menu" role="menu">
            <button type="button" class="menu-item" role="menuitem" data-action="pl-suggest-open">Suggest this week</button>
            <button type="button" class="menu-item" role="menuitem" data-action="pl-import-open">Paste a plan from ChatGPT</button>
          </div>` : ''}
          ${totMonth ? totalsBody(monthTotals(planner, sel.slice(0, 7)), monthKm(sel.slice(0, 7)), moRides) : totalsBody(t, kmDone, wkRides)}
        </div>
      </div>
        ${backupWarning()}
        ${!upToDate ? '' : `<div class="week-status bottom"><span class="up-to-date">✓ Runs up to date${configured() ? ' in Intervals' : ''}</span></div>`}
      </section>
      ${doneToast()}
      ${renderSheet()}
    </div>`;
  }

  // Coloured workout tiles for choosing a run type.
  const tiles = (action, extra) => `<div class="tiles">${TEMPLATE_IDS.map((k) => `<button type="button" class="tile kind-${k}" data-action="${action}" data-kind="${k}" ${extra}><span>${esc(TEMPLATE_NAMES[k])}</span></button>`).join('')}</div>`;

  const COG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z"/><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.65 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9c.26.6.85 1 1.51 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z"/></svg>';
  const cog = (active = false) => `<button type="button" class="cog-button ${active ? 'active' : ''}" data-action="pl-tab" data-view="intervals" aria-label="Settings" ${active ? 'aria-current="page"' : ''}>${COG}</button>`;
  const addCircle = (date) => `<button type="button" class="cog-button add-circle" data-action="pl-add" data-date="${date}" aria-label="Add a session on ${esc(formatDay(date, { weekday: 'long', day: 'numeric', month: 'long' }))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>`;
  const syncCircle = () => `<button type="button" class="cog-button sync-circle ${ui.syncingAll ? 'spinning' : ''}" data-action="pl-sync-all" aria-label="${ui.syncingAll ? 'Syncing' : 'Check for updates and sync'}" ${ui.syncingAll ? 'aria-busy="true"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 0 1-13.66 5.66M4 12a8 8 0 0 1 13.66-5.66" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M18 2.8v4.2h-4.2M6 21.2V17h4.2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
  const topbarHome = (addDate) => `<header class="topbar"><div class="brand"><span class="brand-mark" aria-hidden="true">${ctx.brandMark}</span><span>Run Studio</span></div><div class="topbar-actions">${addDate ? addCircle(addDate) + syncCircle() : ''}${cog(ui.view === 'intervals')}</div></header>`;

  // -------------------------------------------------------------------------
  // Bottom sheets
  // -------------------------------------------------------------------------
  function sheetWrap(title, body, wide = false, headExtra = '', cls = '') {
    return `<div class="sheet-backdrop" data-action="pl-close-sheet"></div>
      <div class="sheet ${wide ? 'wide' : ''} ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="sheet-head"><h2>${esc(title)}</h2><div class="sheet-head-actions">${headExtra}<button type="button" class="sheet-close" data-action="pl-close-sheet" aria-label="Close">×</button></div></div>
        <div class="sheet-body">${body}</div>
      </div>`;
  }

  function dayPicker(action, id, exclude) {
    const weeks = [ui.weekStart, addDays(ui.weekStart, 7)];
    return weeks.map((ws, wi) => `<div class="picker-week"><div class="picker-label">${wi === 0 ? 'This view' : 'Next week'} · ${formatWeekRange(ws)}</div><div class="day-picker">
      ${weekDates(ws).map((d) => {
    const a = availabilityFor(planner, d);
    return `<button type="button" class="day-pick ${d === exclude ? 'current' : ''} ${a.available ? '' : 'rest'}" data-action="${action}" data-id="${id}" data-date="${d}" ${d === exclude ? 'disabled' : ''}>
        <strong>${DAY_SHORT[dayIndex(d)]}</strong><span>${formatDay(d, { day: 'numeric', month: 'short' })}</span>${a.override ? `<small>${a.available ? `${a.minutes}m` : 'Rest'}</small>` : ''}</button>`;
  }).join('')}</div></div>`).join('')
      + `<label class="field inline"><span>Another date</span><input type="date" data-pick-date="${action}" data-id="${id}"/></label>`;
  }

  function renderSheet() {
    const sh = ui.sheet;
    if (!sh) return '';
    const s = sh.id ? planner.sessions[sh.id] : null;
    if (sh.id && !s) return '';
    switch (sh.kind) {
      case 'add': return sheetAdd(sh.date);
      case 'quick': return sheetQuick();
      case 'step': return ui.se ? sheetStep() : '';
      case 'import': return ui.imp ? sheetImport() : '';
      case 'session': return sheetSession(s);
      case 'history': return sheetHistory(sh.act);
      case 'ride': return sheetRide(sh.ride);
      case 'move': return sheetWrap(`Move ${sessionTitle(s)}`, `<p class="sheet-note">Currently ${formatDay(s.date, { weekday: 'long', day: 'numeric', month: 'short' })}.${s.type === 'run' && s.sync?.sentHash ? ' Intervals will update the same workout when you send again.' : ''}</p>${dayPicker('pl-move-to', s.id, s.date)}`);
      case 'workout': return sheetWrap('Change workout', `<p class="sheet-note">Pick a saved workout for ${formatDay(s.date, { weekday: 'long' })}. Create or edit workouts in Workouts › Strength.</p>${workoutTiles('pl-change-workout', `data-id="${s.id}"`, [], s.strength.workoutId)}`);
      case 'duplicate': return sheetWrap(`Duplicate ${sessionTitle(s)}`, `<p class="sheet-note">Pick the day for the copy. The copy is a new workout on Intervals.</p>${dayPicker('pl-duplicate-to', s.id, null)}`);
      case 'shorten': {
        const m = sessionMinutes(planner, s);
        const opts = [m - 10, m - 15, m - 20, Math.round(m * 0.75)].filter((v, i, arr) => v >= 10 && arr.indexOf(v) === i);
        return sheetWrap('Shorten run', `<p class="sheet-note">Now about ${minutesText(m)}. Warmup and cooldown stay; the main part shrinks.</p>
          <div class="choice-grid">${opts.map((v) => `<button type="button" class="quiet-button" data-action="pl-shorten-to" data-id="${s.id}" data-min="${v}">${minutesText(v)}</button>`).join('')}</div>
          <label class="field inline"><span>Or fit to</span>${picker('data-shorten-min aria-label="Minutes"', range(10, 300, 5), Math.max(10, Math.round((m - 10) / 5) * 5), (v) => minutesText(v))}<button type="button" class="quiet-button" data-action="pl-shorten-custom" data-id="${s.id}">Apply</button></label>`);
      }
      case 'swap': {
        if (s.type === 'strength') return '';
        const m = sessionMinutes(planner, s);
        return sheetWrap('Swap run', `<p class="sheet-note">Replace this run with another type, fitted to about ${minutesText(m)}. It stays the same calendar entry.</p>
          <div class="choice-list">${TEMPLATE_IDS.map((k) => `<button type="button" class="choice" data-action="pl-swap-to" data-id="${s.id}" data-kind="${k}">${esc(TEMPLATE_NAMES[k])}</button>`).join('')}
          ${planner.favourites.map((f) => `<button type="button" class="choice" data-action="pl-swap-to" data-id="${s.id}" data-fav="${f.id}">★ ${esc(f.run.name)}</button>`).join('')}</div>`);
      }
      case 'feedback': return sheetFeedback(s);
      case 'link': return sheetLink(s);
      case 'time': return sheetWrap('Start time', `<p class="sheet-note">Optional. Leave it empty for any time that day.</p>
        <label class="field inline"><span>Start time</span><input type="time" value="${esc(s.time)}" data-session-time="${s.id}"/></label>
        <button type="button" class="primary-button full" data-action="pl-open" data-id="${s.id}">Done</button>`);
      case 'rename': return s.type === 'run' ? sheetWrap('Rename', `<form class="rename-form">
        <label class="field"><span>Name</span><input type="text" maxlength="80" required value="${esc(s.run.name)}" data-rename-input enterkeyhint="done" autocomplete="off"/></label>
        ${s.sync?.sentHash ? '<p class="sheet-note">The same workout updates on Intervals and your watch.</p>' : ''}
        <button type="submit" class="primary-button full" data-action="pl-rename-save" data-id="${s.id}">Save</button></form>`) : '';
      case 'times': return sheetTimes();
      case 'send-week': return sheetSendWeek();
      case 'text': return sheetWrap('Intervals workout text', `<p class="sheet-note">Fallback only: direct send is the normal way. Paste this into a new Intervals workout if you need to.</p><pre class="workout-text" data-copy-source>${esc(intervalsText(s.run))}</pre><button type="button" class="primary-button full" data-action="pl-copy" data-id="${s.id}">Copy text</button>`);
      default: return '';
    }
  }

  function sheetSendWeek() {
    const list = runsToSend(planner, ui.weekStart, today());
    const skippedPast = sessionsInWeek(planner, ui.weekStart).filter((s) => s.type === 'run' && s.status === 'planned' && s.date < today() && syncStatus(planner, s) !== 'sent');
    const conflicts = sessionsInWeek(planner, ui.weekStart).filter((s) => s.type === 'run' && syncStatus(planner, s) === 'conflict');
    return sheetWrap("Send this week's runs", `
      ${list.length ? `<p class="sheet-note">These will be created or updated in Intervals:</p><ul class="send-list">${list.map((s) => `<li><strong>${esc(formatDay(s.date, { weekday: 'short', day: 'numeric', month: 'short' }))}${s.time && planner.prefs.sendStartTime ? ` ${esc(s.time)}` : ''}</strong><span>${esc(s.run.name)} · ${esc(runSummary(s.run))}</span>${syncPill(s)}</li>`).join('')}</ul>` : '<p class="sheet-note">No runs need sending.</p>'}
      ${planner.pendingDeletes.length ? `<p class="sheet-note">Also removing ${planner.pendingDeletes.length} deleted run${planner.pendingDeletes.length === 1 ? '' : 's'} from Intervals: ${planner.pendingDeletes.map((d) => esc(d.name)).join(', ')}.</p>` : ''}
      ${skippedPast.length ? `<p class="sheet-note">Not sending ${skippedPast.length} unsent run${skippedPast.length === 1 ? '' : 's'} on past days.</p>` : ''}
      ${conflicts.length ? `<p class="sheet-note">${conflicts.length} run${conflicts.length === 1 ? ' was' : 's were'} changed in Intervals and left alone. Open ${conflicts.length === 1 ? 'it' : 'them'} to choose.</p>` : ''}
      <p class="sheet-note">Only workouts created by this app are touched. Nothing else on your Intervals calendar changes.</p>
      <button type="button" class="primary-button full" data-action="pl-send-week-confirm" ${list.length || planner.pendingDeletes.length ? '' : 'disabled'}>Send ${list.length} run${list.length === 1 ? '' : 's'}</button>`);
  }

  // A tile for each saved strength workout.
  function workoutTiles(action, attrs, plannedIds = [], current = null) {
    const list = planner.strengthWorkouts || [];
    if (!list.length) return '<p class="sheet-note">No saved workouts yet. Create one in Workouts › Strength.</p>';
    return `<div class="tiles">${list.map((w) => `<button type="button" class="tile stile-${w.tone || 'C'}" data-action="${action}" ${attrs} data-workout="${esc(w.id)}" ${w.id === current ? 'aria-pressed="true"' : ''}><span>${esc(w.name)}</span><small>${w.exercises.length} moves${plannedIds.includes(w.id) ? ' · planned' : ''}${w.id === current ? ' · now' : ''}</small></button>`).join('')}</div>`;
  }
  const workoutById = (id) => (planner.strengthWorkouts || []).find((w) => w.id === id) || null;
  function addStrength(date, w) {
    return addSession(planner, { date, type: 'strength', strength: { session: 'C', programWeek: ctx.strengthWeek(), custom: customCopy(w), workoutId: w.id } });
  }

  function sheetAdd(date) {
    const plannedIds = sessionsInWeek(planner, ui.weekStart).filter((s) => s.type === 'strength').map((s) => s.strength.workoutId);
    return sheetWrap(`Add to ${formatDay(date, { weekday: 'long', day: 'numeric', month: 'short' })}`, `
      <h3 class="sheet-sub">Run</h3>
      ${tiles('pl-new-run', `data-date="${date}"`)}
      ${planner.favourites.length ? `<h3 class="sheet-sub">Favourites</h3><div class="choice-list">${planner.favourites.map((f) => `<button type="button" class="choice" data-action="pl-new-run" data-date="${date}" data-fav="${f.id}">★ ${esc(f.run.name)} <small>${esc(runSummary(f.run))}</small></button>`).join('')}</div>` : ''}
      <h3 class="sheet-sub">Strength</h3>
      ${workoutTiles('pl-new-strength', `data-date="${date}"`, plannedIds)}
      <h3 class="sheet-sub">Add a plan from ChatGPT</h3>
      <button type="button" class="import-entry" data-action="pl-import-open"><strong>Paste a plan from ChatGPT</strong><small>One workout or several weeks: copy a prompt, paste the reply, add it all</small></button>`);
  }

  // Batch import: ChatGPT already has the plan in its chat; the prompt only
  // asks it to reply in the app's format. One workout or many weeks.
  const importPrompt = () => buildPrompt({ today: today(), start: planStart(today()) });
  function importCheck() {
    const im = ui.imp;
    im.error = null; im.result = null; im.skip = [];
    if (!im.text.trim()) { im.error = 'Paste ChatGPT\'s reply first.'; return; }
    try { im.result = parsePlan(im.text, { weekStart: planStart(today()), today: today() }); } catch (err) { im.error = err.message; }
  }
  const importReady = () => (ui.imp.result?.items || []).filter((i) => !i.problems.length && !ui.imp.skip.includes(i.key));
  // What's already planned in the weeks the import covers (from today on).
  const importOverlap = () => replaceable(Object.values(planner.sessions), importReady(), today());
  // A ChatGPT strength session also lands in My workouts (once per name and
  // moves); "Session A/B" from an old prompt becomes the matching saved one.
  function importStrength(i) {
    if (!i.custom) {
      const list = planner.strengthWorkouts || [];
      const w = workoutById(i.letter === 'B' ? 'w-b' : 'w-a') || list[i.letter === 'B' ? 1 : 0] || list[0];
      return w ? addStrength(i.date, w) : addSession(planner, { date: i.date, type: 'strength', strength: { session: i.letter, programWeek: ctx.strengthWeek() } });
    }
    const sig = (x) => `${x.name.toLowerCase()}|${x.exercises.map((e) => `${e.name}:${e.sets}:${e.target}`).join(',')}`;
    let w = (planner.strengthWorkouts || []).find((x) => sig(x) === sig(i.custom));
    if (!w) {
      w = { id: `w-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: i.custom.name, tone: toneFor(i.custom.exercises), notes: i.custom.notes || '', exercises: JSON.parse(JSON.stringify(i.custom.exercises)), from: 'chatgpt' };
      planner.strengthWorkouts = [...(planner.strengthWorkouts || []), w];
    }
    return addStrength(i.date, w);
  }

  function sheetImport() {
    const im = ui.imp;
    const overlap = importOverlap();
    const replacing = new Set(overlap.sessions.map((x) => x.id));
    const items = [...(im.result?.items || [])].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
    const multiWeek = new Set(items.filter((i) => i.date).map((i) => weekStartOf(i.date))).size > 1;
    let lastWeek = null;
    const rows = items.map((i) => {
      const wk = i.date ? weekStartOf(i.date) : null;
      const head = multiWeek && wk !== lastWeek ? `<li class="imp-week">${wk ? esc(formatWeekRange(wk)) : 'No date'}</li>` : '';
      lastWeek = wk;
      const bad = i.problems.length > 0; const on = !bad && !im.skip.includes(i.key);
      const cls = i.type === 'run' ? `kind-${KIND_LABEL[i.run.kind] ? i.run.kind : 'custom'}` : `kind-strength stile-${i.letter}`;
      const title = i.type === 'run' ? i.run.name : i.custom ? i.custom.name : `Strength ${i.letter}`;
      const sub = i.type === 'run' ? (i.run.steps.length ? runSummary(i.run) : '') : i.custom ? `${i.custom.exercises.length} exercises: ${i.custom.exercises.map((e) => e.name).join(', ')}` : ctx.sessionName(i.letter);
      const already = i.date ? sessionsOn(planner, i.date).filter((x) => x.status !== 'skipped' && !(im.replace && replacing.has(x.id))) : [];
      return `${head}<li class="imp-row ${bad ? 'bad' : ''} ${on ? '' : 'off'}">
        <button type="button" class="imp-check" data-action="pl-import-toggle" data-key="${i.key}" role="checkbox" aria-checked="${on}" ${bad ? 'disabled' : ''} aria-label="Include ${esc(title)}">${on ? '✓' : ''}</button>
        <span class="imp-day">${i.date ? `<small>${DAY_SHORT[dayIndex(i.date)]}</small><strong>${Number(i.date.slice(8))}</strong>` : '<strong>?</strong>'}</span>
        <span class="imp-main"><span class="imp-title"><i class="dot ${cls}"></i>${esc(title)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}
          ${bad ? `<span class="imp-problem">${esc(i.problems.join(' '))}</span>` : ''}
          ${!bad && already.length ? `<span class="imp-note">Also that day: ${esc(already.map(sessionTitle).join(', '))}</span>` : ''}</span>
      </li>`;
    }).join('');
    const ready = importReady();
    const runs = ready.filter((i) => i.type === 'run').length;
    return sheetWrap('Paste a plan', `
      <h3 class="sheet-sub">1. Copy the prompt into ChatGPT</h3>
      <p class="sheet-note">Paste it into the chat where ChatGPT gave you the plan. It just asks for that plan, one workout or several weeks, in a format the app can read.</p>
      <button type="button" class="primary-button full" data-action="pl-import-copy">${im.copied ? 'Copied ✓ Now paste it into ChatGPT' : 'Copy prompt for ChatGPT'}</button>
      <details class="imp-prompt"><summary>Show the prompt</summary><pre class="workout-text">${esc(importPrompt())}</pre></details>
      <h3 class="sheet-sub">2. Paste ChatGPT's reply</h3>
      <textarea class="imp-text" data-import-text rows="6" placeholder="Paste the whole reply here" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">${esc(im.text)}</textarea>
      <button type="button" class="quiet-button full" data-action="pl-import-check">Check plan</button>
      ${im.error ? `<p class="imp-error" role="alert">${esc(im.error)}</p>` : ''}
      ${im.result ? `<h3 class="sheet-sub">3. Check and add</h3><ul class="imp-list">${rows}</ul>
        ${im.result.items.some((i) => i.problems.length) ? '<p class="sheet-note">Rows in red can\'t be added. Ask ChatGPT to fix them and paste again, or add the rest now.</p>' : ''}
        ${overlap.sessions.length ? `<label class="toggle plain imp-replace"><span>Replace what's already planned<small>${esc(formatDay(overlap.from, { day: 'numeric', month: 'short' }))} – ${esc(formatDay(overlap.to, { day: 'numeric', month: 'short' }))}: removes ${overlap.sessions.length} planned workout${overlap.sessions.length === 1 ? '' : 's'}${overlap.sessions.some((x) => x.type === 'run' && (x.sync?.sentHash || x.sync?.attempted)) ? ', from Intervals too' : ''}. Done workouts stay.</small></span><input type="checkbox" data-import-replace ${im.replace ? 'checked' : ''}/><i aria-hidden="true"></i></label>` : ''}
        <button type="button" class="primary-button full" data-action="pl-import-add" ${ready.length ? '' : 'disabled'}>${overlap.sessions.length && im.replace ? `Replace ${overlap.sessions.length} with ${ready.length}` : `Add ${ready.length} to calendar`}</button>
        <p class="sheet-note">${runs ? (configured() ? `The ${runs === 1 ? 'run goes' : `${runs} runs go`} to Intervals straight away.` : 'Sign in on Settings to send runs to Intervals.') : ''}</p>` : ''}`, true, '', 'import-sheet');
  }

  // Quick create: pick a time or distance, see the suggested workout, add it.
  function quickWorkout() {
    const q = ui.quick;
    const base = makeTemplate(q.kind, planner.paces);
    const w = q.by === 'distance' ? fitToKm(base, q.km, easyPace()) : fitToMinutes(base, q.minutes, easyPace());
    return q.noPace && NO_PACE_KINDS.includes(q.kind) ? withoutPace(w) : w;
  }
  function sheetQuick() {
    const q = ui.quick;
    const w = quickWorkout();
    const t = workoutTotals(w, easyPace());
    const step = q.by === 'distance' ? 0.5 : 5;
    const value = q.by === 'distance' ? q.km : q.minutes;
    const first = daysBetween(today(), q.date) > 6 ? q.date : today();
    const dayChips = Array.from({ length: 7 }, (_, i) => addDays(first, i));
    return sheetWrap(TEMPLATE_NAMES[q.kind], `
      <div class="quick-days" role="group" aria-label="Day">${dayChips.map((d) => `<button type="button" class="quick-day ${d === q.date ? 'on' : ''}" data-action="pl-quick-date" data-date="${d}"><small>${d === today() ? 'Today' : DAY_SHORT[dayIndex(d)]}</small><strong>${Number(d.slice(8))}</strong></button>`).join('')}</div>
      <div class="segmented" role="group" aria-label="Plan by">
        <button type="button" class="${q.by === 'time' ? 'on' : ''}" data-action="pl-quick-by" data-by="time">Time</button>
        <button type="button" class="${q.by === 'distance' ? 'on' : ''}" data-action="pl-quick-by" data-by="distance">Distance</button>
      </div>
      <div class="quick-amount">
        <button type="button" class="round-button" data-action="pl-quick-step" data-delta="-${step}" aria-label="Less">−</button>
        ${q.by === 'distance'
    ? picker('data-quick="distance" aria-label="Kilometres"', range(1, 60, 0.5), q.km, (v) => `${v} km`)
    : picker('data-quick="time" aria-label="Minutes"', range(10, 300, 5), q.minutes, (v) => minutesText(v))}
        <button type="button" class="round-button" data-action="pl-quick-step" data-delta="${step}" aria-label="More">+</button>
      </div>
      <p class="sheet-note quick-total">${q.by === 'distance' ? `About ${minutesText(t.minutes)}` : `About ${kmText(t.km)} km`}${(q.by === 'time' ? Math.abs(t.minutes - q.minutes) >= 3 : Math.abs(t.km - q.km) >= 0.5) ? ` · ${q.by === 'time' ? minutesText(t.minutes) : `${kmText(t.km)} km`} with whole reps` : ''}</p>
      ${NO_PACE_KINDS.includes(q.kind) ? `<label class="toggle plain"><span>No pace target<small>Run by feel. Steps are still sent as easy running.</small></span><input type="checkbox" data-quick-nopace ${q.noPace ? 'checked' : ''}/><i aria-hidden="true"></i></label>` : ''}
      ${stepsPreview(w)}
      <button type="button" class="primary-button full" data-action="pl-quick-add">Add to calendar</button>
      <p class="hint center">${configured() ? 'Also goes to Intervals.icu, which passes it to your watch.' : 'Sign in on the Settings tab to send it to Intervals and your watch too.'}</p>
      <div class="sheet-foot"><button type="button" class="link-button" data-action="pl-quick-edit">Edit in full editor</button></div>`, false, '', `themed kind-${q.kind}`);
  }

  function sheetSession(s) {
    const isRun = s.type === 'run';
    const when = `${formatDay(s.date, { weekday: 'long', day: 'numeric', month: 'long' })}${s.time ? ` at ${s.time}` : ''}`;
    let details;
    if (isRun) {
      const t = workoutTotals(s.run, easyPace());
      const sync = syncStatus(planner, s);
      details = `<p class="sheet-note">${esc(when)} · ${t.timeEstimate ? 'about ' : ''}${minutesText(t.minutes)} · about ${kmText(t.km)} km</p>
        ${notesBlock(s.run.notes, s.id)}
        ${stepsPreview(s.run, s.status === 'planned' ? s.id : null)}
        ${NO_PACE_KINDS.includes(s.run.kind) && !hasPaceTarget(s.run) ? '<p class="sheet-note no-pace-note">No pace target · run by feel</p>' : ''}
        <div class="sync-row">${syncPill(s)}${s.sync?.error && sync === 'failed' ? `<span class="sync-error">${esc(s.sync.error)}</span>` : ''}${s.sync?.sentAt && sync !== 'saved' ? `<span class="sync-when">Last sent ${new Date(s.sync.sentAt).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>` : ''}</div>
        ${s.status === 'planned' && (sync === 'sent' || sync === 'update') ? `<p class="sheet-note">${garminNote(s.date)}</p>` : ''}
        ${sync === 'conflict' ? conflictBox(s) : ''}`;
    } else {
      const prog = ctx.strengthProgress(strengthKey(s), s.strength.programWeek);
      const moved = s.status === 'completed' && s.result?.plannedDate && s.result.plannedDate !== s.date ? ` · planned ${formatDay(s.result.plannedDate, { weekday: 'short' })}` : '';
      details = `<p class="sheet-note">${esc(when)}${moved} · ${esc(ctx.sessionName(s.strength.session))} · program week ${s.strength.programWeek} (${esc(ctx.strengthStageLabel(s.strength.programWeek))})${prog.complete ? ` · ${prog.complete} of ${prog.total} exercises done` : ''}</p>
        ${prog.complete || s.status === 'completed' ? strengthDoneList(strengthKey(s), s.strength.programWeek) : ''}`;
      if (s.strength.custom) {
        const c = s.strength.custom;
        details = `<p class="sheet-note">${esc(when)}${moved} · ${c.exercises.length} exercise${c.exercises.length === 1 ? '' : 's'}${prog.complete ? ` · ${prog.complete} of ${prog.total} done` : ''}</p>
          ${notesBlock(c.notes, s.id)}
          ${prog.complete || s.status === 'completed' ? strengthDoneList(strengthKey(s), s.strength.programWeek) : `<ul class="str-done str-plan">${c.exercises.map((e) => `<li><span>${esc(e.name)}</span><span>${e.sets} × ${esc(e.target)}</span></li>`).join('')}</ul>`}`;
      }
    }
    const feelText = { easier: 'easier than expected', expected: 'as expected', harder: 'harder than expected' };
    const act = s.status === 'completed' && s.result?.activity;
    if (act && !act.laps && !ui.lapsLoading.has(s.id)) loadLaps(s.id);
    const st = act && ui.streams.get(act.id);
    if (act && (!st || (st.error && Date.now() - st.at > 30000))) loadStreams(act.id);
    const watch = !isRun && s.status === 'completed' && s.result?.watch;
    const watchLine = watch ? ` · ⌚ ${[watch.seconds ? minutesText(Math.round(watch.seconds / 60)) : '', watch.avgHr ? `avg ${watch.avgHr} bpm` : '', watch.maxHr ? `max ${watch.maxHr}` : '', watch.calories ? `${watch.calories} kcal` : ''].filter(Boolean).join(' · ')}` : '';
    const result = act ? actualBox(s, act) : s.result && s.status !== 'planned' ? `<div class="result-box"><strong>${s.status === 'completed' ? 'Completed' : 'Skipped'}</strong>${watchLine}${s.result.minutes ? ` · ${minutesText(s.result.minutes)}` : ''}${s.result.km ? ` · ${s.result.km} km` : ''}${s.result.effort ? ` · effort ${s.result.effort}/10` : ''}${s.result.feel ? ` · ${feelText[s.result.feel]}` : ''}${s.result.note ? `<p>${esc(s.result.note)}</p>` : ''}</div>` : '';
    const primary = isRun
      ? `${s.status === 'planned' ? `<button type="button" class="primary-button full" data-action="pl-send-one" data-id="${s.id}" ${ui.sending.has(s.id) ? 'disabled' : ''}>${syncStatus(planner, s) === 'sent' ? 'Send again' : syncStatus(planner, s) === 'update' ? 'Send update to Intervals' : 'Send to Intervals'}</button>` : ''}`
      : `${s.status === 'planned' ? `<button type="button" class="primary-button full" data-action="pl-start-strength" data-id="${s.id}">${ctx.strengthProgress(strengthKey(s), s.strength.programWeek).complete ? 'Resume' : 'Start'} ${s.strength.custom ? "session" : `Strength ${s.strength.session}`} →</button>` : ''}`;
    const item = (action, label, extra = '', cls = '') => `<button type="button" class="menu-item ${cls}" role="menuitem" data-action="${action}" data-id="${s.id}" ${extra}>${label}</button>`;
    const menu = [
      isRun ? item('pl-edit-run', 'Edit run') : s.status === 'planned' && !ctx.strengthProgress(strengthKey(s), s.strength.programWeek).complete ? item('pl-sheet', 'Change workout', 'data-kind="workout"') : '',
      isRun ? item('pl-sheet', 'Rename', 'data-kind="rename"') : '',
      item('pl-sheet', 'Move to another day', 'data-kind="move"'),
      item('pl-sheet', 'Duplicate', 'data-kind="duplicate"'),
      isRun ? item('pl-sheet', 'Shorten', 'data-kind="shorten"') : '',
      isRun ? item('pl-sheet', 'Swap type', 'data-kind="swap"') : '',
      item('pl-sheet', s.time ? `Start time · ${esc(s.time)}` : 'Set start time', 'data-kind="time"'),
      item('pl-pin', s.pinned ? 'Unpin' : 'Pin (keep when suggesting)'),
      '<hr/>',
      s.status !== 'completed' ? (isRun ? item('pl-sheet', 'Mark completed…', 'data-kind="feedback"') : item('pl-status', 'Mark completed', 'data-status="completed"')) : (isRun ? item('pl-sheet', 'Edit feedback', 'data-kind="feedback"') : ''),
      s.status !== 'skipped' ? item('pl-status', 'Skip', 'data-status="skipped"') : '',
      act ? item('pl-sheet', s.unplanned ? 'Link to a planned run…' : 'Link to a different planned run…', 'data-kind="link"') : '',
      act && !s.unplanned ? item('pl-unlink', 'Unlink (keep as unplanned run)') : '',
      s.status !== 'planned' && !act ? item('pl-status', 'Back to planned', 'data-status="planned"') : '',
      isRun ? item('pl-sheet', 'Copy Intervals text', 'data-kind="text"') : '',
      '<hr/>',
      item('pl-remove', ui.confirmRemove === s.id ? 'Tap again to remove' : 'Remove from plan', '', 'danger'),
    ].join('');
    const menuButton = `<button type="button" class="sheet-more" data-action="pl-menu" aria-label="More options" aria-haspopup="menu" aria-expanded="${ui.menu ? 'true' : 'false'}">⋯</button>`;
    if (ui.menu) return sheetWrap(sessionTitle(s), `<div class="sheet-menu" role="menu">${menu}</div>`, false, menuButton);
    return sheetWrap(sessionTitle(s), `${act ? `${result}<h3 class="sheet-sub">Planned</h3>${details}` : `${details}${result}`}
      ${primary}
      ${!isRun && s.status === 'completed' ? '<p class="sheet-note">Your strength log keeps its own history. Changing this calendar entry never edits it.</p>' : ''}`, false, menuButton, `${isRun ? `themed ${kindCls(s)}` : ''}${act ? ' full' : ''}`);
  }

  // Pick a planned run for a watch run to fill (a free run that became the long run).
  function sheetLink(s) {
    const act = s?.result?.activity;
    if (!act) return '';
    const list = linkCandidates(planner, s.id, { pace: easyPace() });
    const day = (d, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => esc(formatDay(d, opts));
    const sentAny = list.some((c) => planner.sessions[c.id]?.sync?.sentHash);
    const rows = list.map((c) => `<button type="button" class="choice link-choice kind-${esc(c.kind || 'easy')}" data-action="pl-link-to" data-id="${s.id}" data-to="${c.id}">
        <span class="link-row"><span>${day(c.date)}${c.date === act.date ? ' · same day' : ''}</span>${c.best ? '<em>Closest</em>' : ''}</span>
        <span class="link-name">${esc(c.name)}</span>
        <small>Planned about ${kmText(c.km)} km · ${minutesText(c.minutes)}</small></button>`).join('');
    return sheetWrap('Link to a planned run', `<p class="sheet-note">Your ${act.km != null ? `${actKm(act.km)} km ` : ''}run on ${day(act.date, { weekday: 'long' })} fills the run you pick, which moves to ${day(act.date, { weekday: 'short' })} and is marked done.${sentAny ? ' Its planned workout comes off Intervals and your watch.' : ''}</p>
      ${list.length ? `<div class="choice-list">${rows}</div>` : '<p class="sheet-note"><strong>No planned runs within a week of this run.</strong></p>'}`);
  }

  // An older run from the history list: same pop-up as a planned run's watch
  // data, without the plan. Splits, map and charts load when it opens.
  function historySession(actId) {
    const rec = history.runs[actId];
    if (!rec) return null;
    const laps = ui.histLaps.get(actId);
    const act = { ...rec, laps: Array.isArray(laps) ? laps : undefined };
    return { id: `h:${actId}`, hist: true, unplanned: true, type: 'run', date: rec.date, run: null, result: { activity: act } };
  }
  function sheetHistory(actId) {
    const s = historySession(actId);
    if (!s) return '';
    const act = s.result.activity;
    if (!ui.histLaps.has(actId)) loadHistoryLaps(actId);
    const st = ui.streams.get(actId);
    if (!st || (st.error && Date.now() - st.at > 30000)) loadStreams(actId);
    return sheetWrap(act.name || 'Run', actualBox(s, act), false, '', 'full');
  }

  // A bike ride: the watch's numbers, the route map for outdoor rides, and a way to hide it.
  function sheetRide(id) {
    const r = rides.rides[id];
    if (!r) return '';
    const clock = (sec) => { const h = Math.floor(sec / 3600); const m = Math.floor((sec % 3600) / 60); const x = Math.round(sec % 60); return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(x).padStart(2, '0')}`; };
    const stat = (label, value) => (value ? `<div class="act-stat"><span>${label}</span><strong>${value}</strong></div>` : '');
    const when = r.start ? new Date(r.start).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) : '';
    const outdoor = !indoorRide(r);
    if (outdoor && configured()) { const st = ui.streams.get(r.id); if (!st || (st.error && Date.now() - st.at > 30000)) loadStreams(r.id); }
    return sheetWrap(rideTitle(r), `<div class="act-box ride-box" data-act="${esc(r.id)}">
      <div class="act-head"><strong>${esc(formatDay(r.date, { weekday: 'long', day: 'numeric', month: 'short' }))}</strong><span>${esc(r.device || 'From your watch')}${when ? ` · ${esc(when)}` : ''}</span></div>
      <div class="act-grid">
        ${stat('Distance', r.km ? `${actKm(r.km)} km` : '')}
        ${stat('Time', r.seconds ? clock(r.seconds) : '')}
        ${stat('Avg speed', r.speed ? `${r.speed} km/h` : '')}
        ${stat('Avg HR', r.avgHr ? `${r.avgHr} bpm` : '')}
        ${stat('Max HR', r.maxHr ? `${r.maxHr} bpm` : '')}
        ${stat('Avg power', r.watts ? `${r.watts} W` : '')}
        ${stat('Elevation', r.elev ? `${r.elev} m` : '')}
        ${stat('Calories', r.calories ? `${r.calories} kcal` : '')}
        ${stat('Load', r.load ? String(r.load) : '')}
      </div>
      ${outdoor ? `<div class="act-map">${traceBlock(r, 'map')}</div>` : ''}
      <p class="sheet-note">Tracked from Intervals.icu. Rides count in your totals, not your running stats.</p>
      <div class="act-actions">
        <button type="button" class="quiet-button small" data-action="pl-ride-hide" data-ride="${esc(r.id)}">Hide this ride</button>
        <a class="act-link" href="https://intervals.icu/activities/${encodeURIComponent(r.id)}" target="_blank" rel="noopener">Intervals.icu ↗</a>
      </div>
    </div>`, false, '', 'full');
  }

  // The run as recorded by the watch, pulled from Intervals.icu.
  function actualBox(s, act) {
    const clock = (sec) => { const h = Math.floor(sec / 3600); const m = Math.floor((sec % 3600) / 60); const x = Math.round(sec % 60); return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(x).padStart(2, '0')}`; };
    const stat = (label, value) => (value ? `<div class="act-stat"><span>${label}</span><strong>${value}</strong></div>` : '');
    const when = act.start ? new Date(`${act.start}`).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) : '';
    const feelText = { easier: 'easier than expected', expected: 'as expected', harder: 'harder than expected' };
    const fb = s.result;
    const laps = act.laps || [];
    const planned = s.unplanned ? '' : `<p class="act-plan">Planned ${minutesText(workoutTotals(s.run, easyPace()).minutes)} · about ${kmText(workoutTotals(s.run, easyPace()).km)} km</p>${notesBlock(s.run?.notes, s.id, 'run-goal act-goal')}`;
    const tab = ui.actTab || 'overview';
    const tabBtn = (id, label) => `<button type="button" class="${tab === id ? 'on' : ''}" data-action="pl-act-tab" data-tab="${id}" role="tab" aria-selected="${tab === id}">${label}</button>`;
    const overview = `<div class="act-grid">
        ${stat('Distance', act.km != null ? `${actKm(act.km)} km` : '')}
        ${stat('Time', act.seconds ? clock(act.seconds) : '')}
        ${stat('Avg pace', act.pace ? `${formatPace(act.pace)} /km` : '')}
        ${stat('Avg HR', act.avgHr ? `${act.avgHr} bpm` : '')}
        ${stat('Max HR', act.maxHr ? `${act.maxHr} bpm` : '')}
        ${stat('Elevation', act.elev ? `${act.elev} m` : '')}
        ${stat('Cadence', act.cadence ? `${act.cadence} spm` : '')}
        ${stat('Load', act.load ? String(act.load) : '')}
      </div>
      ${wellnessStrip(act.date || s.date)}
      ${planned}
      ${fb.effort || fb.feel || fb.note ? `<p class="act-plan">${[fb.effort ? `Effort ${fb.effort}/10` : '', fb.feel ? feelText[fb.feel] : ''].filter(Boolean).join(' · ')}${fb.note ? `<br/>${esc(fb.note)}` : ''}</p>` : ''}
      <div class="act-map">${traceBlock(act, 'map')}</div>`;
    const splits = laps.length ? splitsTable(laps, s.unplanned ? null : s.run, clock)
        : (s.hist ? ui.histLaps.get(act.id) === 'loading' : ui.lapsLoading.has(s.id)) ? '<p class="sheet-note">Loading splits…</p>' : '<p class="sheet-note">No splits from the watch for this run.</p>';
    return `<div class="act-box" data-act="${esc(act.id)}">
      <div class="segmented three act-tabs" role="tablist">${tabBtn('overview', 'Overview')}${tabBtn('splits', 'Splits')}${tabBtn('charts', 'Charts')}</div>
      <div class="act-head"><strong>${s.hist ? 'Completed' : s.unplanned ? 'Unplanned run' : 'Completed'}</strong><span>${esc(act.device || 'From your watch')}${when ? ` · ${esc(when)}` : ''}${!s.hist && s.result?.plannedDate && s.result.plannedDate !== s.date ? ` · planned ${esc(formatDay(s.result.plannedDate, { weekday: 'short' }))}` : ''}</span>${!s.hist && s.unplanned ? `<button type="button" class="link-chip" data-action="pl-sheet" data-kind="link" data-id="${s.id}">Link to plan</button>` : ''}</div>
      ${tab === 'overview' ? overview : tab === 'splits' ? splits : traceBlock(act, 'charts', s)}
      <div class="act-actions">
        <button type="button" class="quiet-button small" data-action="pl-export-run" ${s.hist ? `data-hist="${esc(act.id)}"` : `data-id="${s.id}"`}>Export run</button>
        <a class="act-link" href="https://intervals.icu/activities/${encodeURIComponent(act.id)}" target="_blank" rel="noopener">Intervals.icu ↗</a>
      </div>
    </div>`;
  }

  // Home: last night's sleep, HRV and resting HR as three tiles, each with a small
  // meter showing where the night sits against your usual range. Tap for Recovery.
  const ICONS = {
    sleep: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>',
    hrv: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
    rhr: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/>',
    bb: '<rect x="4" y="7" width="15" height="10" rx="2"/><path d="M21 10.5v3M8 10v4M11.5 10v4"/>',
  };
  function rangeMeter(v, r) {
    if (v == null || !r) return '<span class="meter empty"></span>';
    const lo = Math.min(r.lo, v); const hi = Math.max(r.hi, v); const pad = (hi - lo) * 0.25 || 1;
    const min = lo - pad; const max = hi + pad; const pct = (x) => Math.round(((x - min) / (max - min)) * 100);
    const where = v < r.lo ? 'out' : v > r.hi ? 'out' : 'in';
    return `<span class="meter"><i class="usual" style="left:${pct(r.lo)}%;width:${pct(r.hi) - pct(r.lo)}%"></i><b class="${where}" style="left:${pct(v)}%"></b></span>`;
  }
  function nightLine(date = today()) {
    const w = wellnessFor(planner.wellness, date);
    const title = date === today() ? 'Last night' : `Night before ${formatDay(date, { weekday: 'short', day: 'numeric' })}`;
    if (!w) return '';
    const tile = (key, label, value, sub) => {
      const r = usualRange(planner.wellness, key, date);
      const raw = w[key];
      return `<button type="button" class="night-tile ${key}" data-action="pl-open-recovery" data-key="${key}" aria-label="${label} trend"><span class="nt-label"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[key]}</svg>${label}</span><strong>${value || '–'}</strong>${rangeMeter(raw, r)}<small>${sub}</small></button>`;
    };
    const usual = (key, f) => { const r = usualRange(planner.wellness, key, date); return r ? `Usual ${f(r.lo)}–${f(r.hi)}` : '&nbsp;'; };
    const hShort = secondsText;
    return `<section class="night-card" aria-label="${esc(title)}">
      <span class="night-head"><span>${esc(title)}</span><button type="button" class="night-more" data-action="pl-open-recovery">Trends ›</button></span>
      <span class="night-tiles ${w.bb != null ? 'four' : ''}">
        ${tile('sleep', 'Sleep', w.sleep ? sleepText(w.sleep).replace(/ (h|min)\b/g, '<em>$1</em>') : '', w.score ? `Score ${Math.round(w.score)}` : usual('sleep', hShort))}
        ${tile('hrv', 'HRV', w.hrv ? `${Math.round(w.hrv)}<em>ms</em>` : '', usual('hrv', Math.round))}
        ${tile('rhr', w.bb != null ? 'RHR' : 'Resting HR', w.rhr ? `${Math.round(w.rhr)}<em>bpm</em>` : '', usual('rhr', Math.round))}
        ${w.bb != null ? tile('bb', 'Charged', `${Math.round(w.bb)}`, usual('bb', Math.round)) : ''}
      </span>
    </section>`;
  }

  // Last night's sleep, HRV and resting HR on the run's day, with the 7-day average before it as plain numbers.
  function wellnessStrip(date) {
    const w = wellnessFor(planner.wellness, date);
    if (!w) {
      if (ui.wellnessState === 'stale') return '<p class="sheet-note well-note">Sleep, HRV and resting HR need the latest proxy code. Paste the latest worker/src/index.js into the Cloudflare editor and press Deploy.</p>';
      return '';
    }
    const b = w.avg;
    const cell = (label, value, sub) => `<div class="well-cell"><span>${label}</span><strong>${value}</strong>${sub ? `<small>${sub}</small>` : ''}</div>`;
    return `<div class="well-strip" aria-label="Recovery going into this run">
      ${cell(`Sleep${w.score ? ` · score ${Math.round(w.score)}` : ''}`, w.sleep ? sleepText(w.sleep) : '–', b.sleep ? `7d avg ${sleepText(b.sleep)}` : '')}
      ${cell('HRV', w.hrv ? `${Math.round(w.hrv)} ms` : '–', b.hrv ? `7d avg ${b.hrv}` : '')}
      ${cell('Resting HR', w.rhr ? `${Math.round(w.rhr)} bpm` : '–', b.rhr ? `7d avg ${b.rhr}` : '')}
    </div>`;
  }

  // Garmin-style intervals: Warm Up, Run 1..N, Recovery, Cool Down and a
  // Total, with filter chips. Warm up / cool down (and any step the watch
  // split into several laps) fold open to show their laps.
  function splitsTable(laps, run, clock) {
    const { structured, rows, total } = intervalRows(laps, run);
    const filter = structured && LAP_FILTERS[ui.lapFilter] !== undefined ? ui.lapFilter : 'all';
    const keep = LAP_FILTERS[filter];
    const cells = (x) => `<td>${x.seconds ? clock(x.seconds) : '–'}</td><td>${x.km != null ? x.km.toFixed(2) : '–'}</td><td>${x.pace ? formatPace(x.pace) : '–'}</td><td>${x.avgHr || '–'}</td>`;
    const body = rows.map((r, i) => ({ r, i })).filter(({ r }) => !keep || keep.includes(r.kind)).map(({ r, i }) => {
      const multi = r.laps.length > 1; const open = multi && ui.lapOpen.has(i);
      const name = structured ? `<span class="ivl-n">${r.n ?? ''}</span>${esc(r.label)}` : String(i + 1);
      const head = multi
        ? `<td class="ivl-name"><button type="button" class="ivl-fold" data-action="pl-lap-fold" data-i="${i}" aria-expanded="${open}"><span class="ivl-chev ${open ? 'open' : ''}" aria-hidden="true"></span>${name}</button></td>`
        : `<td class="ivl-name">${name}</td>`;
      const sub = open ? r.laps.map((l, j) => `<tr class="ivl-sub"><td class="ivl-name"><span class="ivl-n"></span>Lap ${j + 1}</td>${cells(sumLaps([l]))}</tr>`).join('') : '';
      return `<tr class="ivl-${r.kind}">${head}${cells(r)}</tr>${sub}`;
    }).join('');
    const shown = keep ? rows.filter((r) => keep.includes(r.kind)).flatMap((r) => r.laps) : null;
    const tot = shown ? sumLaps(shown) : total;
    const kinds = new Set(rows.map((r) => r.kind));
    const chips = structured ? `<div class="lap-filter" role="group" aria-label="Show">${[['all', 'All'], ['run', 'Run'], ['recovery', 'Recovery'], ['warmcool', 'Warm/Cool']]
      .filter(([id]) => !LAP_FILTERS[id] || LAP_FILTERS[id].some((k) => kinds.has(k)))
      .map(([id, label]) => `<button type="button" class="${filter === id ? 'on' : ''}" data-action="pl-lap-filter" data-f="${id}" aria-pressed="${filter === id}">${label}</button>`).join('')}</div>` : '';
    return `${chips}<table class="act-laps ivl ${structured ? 'structured' : ''}"><thead><tr><th>${structured ? '' : '#'}</th><th>Time</th><th>Km</th><th>Pace</th><th>HR</th></tr></thead><tbody>${body}</tbody>
      <tfoot><tr class="ivl-total"><td class="ivl-name">${structured ? '<span class="ivl-n"></span>' : ''}Total</td>${cells(tot)}</tr></tfoot></table>`;
  }

  const WORKER_NEEDED = 9; // matches WORKER_VERSION in worker/src/index.js (9: bike rides)
  const CHARTS_WORKER = 4; // elevation, cadence, power and HR zones came in version 4
  const STALE_WORKER = 'the proxy (Cloudflare Worker) is running older code. Paste the latest worker/src/index.js into the Cloudflare editor and press Deploy.';
  function traceBlock(act, tab, s = null) {
    const st = ui.streams.get(act.id);
    if (st === 'loading') return `<p class="sheet-note">Loading ${tab === 'map' ? 'map' : 'charts'}…</p>`;
    if (st?.error) return `<p class="sheet-note trace-error">${tab === 'map' ? 'Map' : 'Charts'} not available: ${esc(st.error)} <button type="button" class="quiet-button small" data-action="pl-retry-trace" data-act="${esc(act.id)}">Try again</button></p>`;
    if (!Array.isArray(st)) return '';
    if (tab === 'charts') {
      const raw = ui.streamExtra.get(act.id) || {};
      // HR drift only for steady aerobic runs; on intervals it just reflects the reps.
      const extra = steadyRun({ kind: s && !s.unplanned ? s.run?.kind : null, laps: act.laps, points: st }) ? raw : { ...raw, drift: null };
      const old = !(Number(extra.version) >= CHARTS_WORKER) ? '<p class="sheet-note">Elevation, cadence, power and heart-rate zones need the latest proxy code. Paste the latest worker/src/index.js into the Cloudflare editor and press Deploy.</p>' : '';
      return `${old}${chartsHtml(st, extra) || '<p class="sheet-note">No chart data for this run.</p>'}`;
    }
    if (!routeLatLngs(st).length) return '<p class="sheet-note">No GPS in this run, so there\'s no map.</p>';
    return `<div class="run-map" data-act="${esc(act.id)}" role="img" aria-label="Route on a street map"></div>`;
  }

  // Street map: Leaflet (bundled in vendor/) with OpenStreetMap tiles, loaded the first time it's needed.
  // Offline or if it fails to load, the plain SVG trace is shown instead.
  let leafletReady = null;
  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    leafletReady ||= new Promise((resolve, reject) => {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = './vendor/leaflet/leaflet.css'; document.head.append(css);
      const js = document.createElement('script'); js.src = './vendor/leaflet/leaflet.js';
      js.onload = () => (window.L ? resolve(window.L) : reject(new Error('Leaflet missing')));
      js.onerror = () => { leafletReady = null; reject(new Error('Map library failed to load')); };
      document.head.append(js);
    });
    return leafletReady;
  }
  function mountMap(el, points) {
    const latlngs = routeLatLngs(points);
    loadLeaflet().then((L) => {
      if (!el.isConnected) return;
      const map = L.map(el, { zoomControl: false, scrollWheelZoom: false, attributionControl: true });
      map.attributionControl.setPrefix(false);
      // Standard OpenStreetMap tiles (no key needed from a github.io page). CSS softens them in light
      // mode and turns them dark in dark mode; see .run-map .leaflet-tile-pane in styles.css.
      const dark = window.matchMedia?.('(prefers-color-scheme: dark)')?.matches;
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      }).addTo(map);
      // Route in the run type's colour, as on the workout cards.
      const kind = getComputedStyle(el).getPropertyValue('--k').trim() || '#225d4a';
      L.polyline(latlngs, { color: dark ? '#0b0f0d' : '#ffffff', weight: 9, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(map); // casing so the route stands out
      const line = L.polyline(latlngs, { color: kind, weight: 5.5, opacity: 1, lineCap: 'round', lineJoin: 'round' }).addTo(map);
      L.circleMarker(latlngs[latlngs.length - 1], { radius: 7, color: '#fff', weight: 2, fillColor: '#1d2b24', fillOpacity: 1 }).addTo(map).bindTooltip('Finish');
      L.circleMarker(latlngs[0], { radius: 7, color: '#fff', weight: 2, fillColor: '#2e9e6a', fillOpacity: 1 }).addTo(map).bindTooltip('Start');
      map.fitBounds(line.getBounds(), { padding: [18, 18] });
    }).catch(() => { if (el.isConnected) { el.classList.add('fallback'); el.innerHTML = routeSvg(points); } });
  }

  async function loadStreams(activityId) {
    if (!configured()) return;
    ui.streams.set(activityId, 'loading');
    try {
      const res = await fetchStreams(planner.intervals.endpoint, activityId);
      ui.streams.set(activityId, Array.isArray(res?.points) && res.points.length ? res.points : { error: 'Intervals has no recorded data for this run.', at: Date.now() });
      ui.streamExtra.set(activityId, { zones: res?.zones || null, drift: res?.drift || null, version: res?.version });
    } catch (err) {
      // An older proxy has no /streams route and answers GETs it doesn't know with "Body must be JSON".
      const old = /Body must be JSON|Not found|404/i.test(err?.message || '');
      ui.streams.set(activityId, { error: old ? STALE_WORKER : (err?.message || 'unknown error'), at: Date.now() });
    }
    ctx.render();
  }

  // Scrub along the pace / HR charts: one line across both, with a readout above.
  function attachTrace(root) {
    root.querySelectorAll('.run-map').forEach((el) => { const pts = ui.streams.get(el.dataset.act); if (Array.isArray(pts)) mountMap(el, pts); });
    root.querySelectorAll('.trace-charts').forEach((box) => {
      const actId = box.closest('.act-box')?.dataset.act;
      const raw = ui.streams.get(actId);
      if (!Array.isArray(raw)) return;
      const points = enrich(raw);
      const x0 = Number(box.dataset.x0); const x1 = Number(box.dataset.x1); const w = Number(box.dataset.w);
      const out = box.querySelector('.trace-readout');
      const move = (e) => {
        const svg = e.target.closest?.('svg');
        if (!svg) return;
        const r = svg.getBoundingClientRect();
        const vx = ((e.clientX - r.left) / r.width) * w;
        const frac = (vx - x0) / (x1 - x0);
        const cx = Math.min(x1, Math.max(x0, vx));
        box.querySelectorAll('.scrub').forEach((l) => { l.setAttribute('x1', cx); l.setAttribute('x2', cx); l.setAttribute('visibility', 'visible'); });
        out.textContent = readout(pointAt(points, frac));
      };
      box.addEventListener('pointerdown', move);
      box.addEventListener('pointermove', move);
    });
  }

  async function loadLaps(id) {
    if (!configured()) return;
    ui.lapsLoading.add(id);
    try {
      const s = planner.sessions[id];
      const res = await fetchLaps(planner.intervals.endpoint, s.result.activity.id);
      const fresh = planner.sessions[id];
      // Splits of an older run are only kept on this device until the next check (see dropOldLaps).
      if (fresh?.result?.activity) { fresh.result.activity.laps = slimLaps(res?.laps); save({ quiet: String(fresh.date || '') < addDays(today(), -LAPS_KEEP_DAYS) }); }
    } catch { /* splits are optional; leave them out */ }
    // Keep the id in the set so a failure doesn't retry on every render.
    ctx.render();
  }

  // Pull completed runs from Intervals.icu and tick off the plan.
  async function pullActivities({ force = false, report = force } = {}) {
    if (!configured() || ui.pulling) return null;
    if (!force && ui.lastPull && Date.now() - ui.lastPull < 5 * 60 * 1000) return null;
    ui.pulling = true;
    let changed = force;
    const before = JSON.stringify(planner);
    try {
      // Eight weeks: four for the load numbers, all eight to tell if fitness has enough history.
      // Only the last two weeks tick off the plan.
      const res = await fetchActivities(planner.intervals.endpoint, addDays(today(), -HISTORY_DAYS), today());
      const all = res?.activities || [];
      const recentFrom = addDays(today(), -LOOKBACK_DAYS);
      const r = matchActivities(planner, all.filter((a) => String(a.start_date_local || '').slice(0, 10) >= recentFrom), { today: today() });
      const strengthMatched = matchStrength(planner, all.filter((a) => String(a.start_date_local || '').slice(0, 10) >= recentFrom), { today: today() });
      // Running load and history are runs only; watch strength workouts just attach to sessions.
      const slim = all.filter((a) => /run$/i.test(a.type || '')).map(slimActivity);
      const load = loadSummary(slim, today());
      const runDays = mergeRunDays(planner.runDays, slim.filter((a) => /run$/i.test(a.type || '')), addDays(today(), -HISTORY_DAYS), today());
      if (JSON.stringify(runDays) !== JSON.stringify(planner.runDays)) { planner.runDays = runDays; changed = true; }
      if (JSON.stringify(load) !== JSON.stringify(planner.load)) { planner.load = load; changed = true; }
      if (await pullWellness()) changed = true;
      // Bike rides: tracked only. An older proxy doesn't return them (or its version), so leave the store alone.
      let newRides = [];
      if (Number(res?.version) >= RIDE_WORKER) {
        ui.rideWorkerOld = false;
        const had = new Set(Object.keys(rides.rides));
        const firstTime = !rides.from;
        const beforeRides = JSON.stringify(rides);
        rides = mergeRides(rides, all, addDays(today(), -HISTORY_DAYS), today(), today(), planner.ignoredActivities);
        if (JSON.stringify(rides) !== beforeRides) { saveRides(); changed = true; }
        newRides = firstTime ? [] : Object.values(rides.rides).filter((x) => !had.has(x.id) && x.date >= recentFrom);
      } else ui.rideWorkerOld = true;
      history = mergeHistory(readHistory(localStorage.getItem(HISTORY_STORE_KEY)), slim.filter((a) => /run$/i.test(a.type || '')), addDays(today(), -HISTORY_DAYS), today(), today());
      saveHistory();
      refreshLinked(planner, all); // older runs edited or reprocessed in Intervals too
      const dataChanged = JSON.stringify(planner) !== before;
      if (dataChanged) changed = true;
      // Trimmed locally; the backup picks it up with the next real change.
      dropOldLaps(planner, today());
      ui.lastPull = Date.now();
      planner.intervals.lastPull = new Date().toISOString();
      save({ quiet: !dataChanged });
      const n = r.matched.length + r.added.length;
      if (n) {
        changed = true;
        const names = [...r.matched, ...r.added].map((m) => planner.sessions[m.id]).filter(Boolean)
          .map((x) => `${x.run.name} (${formatDay(x.date, { weekday: 'short' })})`);
        notify(`Pulled in ${n} run${n === 1 ? '' : 's'} from Intervals: ${names.join(', ')}.`);
      } else if (newRides.length) {
        notify(newRides.length === 1 ? `Pulled in your ride from Intervals: ${newRides[0].name || 'Ride'} (${formatDay(newRides[0].date, { weekday: 'short' })}).` : `Pulled in ${newRides.length} rides from Intervals.`);
      } else if (strengthMatched.length) {
        changed = true;
        notify(`Linked ${strengthMatched.length === 1 ? 'your watch strength workout' : `${strengthMatched.length} watch strength workouts`} from Intervals.`);
      } else if (report) notify('No new runs in Intervals for the last two weeks.');
      setTimeout(() => { backfillHistory().finally(() => backfillRides()); }, 0);
      return { ...r, told: Boolean(n || newRides.length || strengthMatched.length) };
    } catch (err) {
      if (report) notify(`Couldn't check Intervals for runs: ${err.message}`, 'warn');
      return report ? null : { error: err.message || 'Offline' };
    } finally { ui.pulling = false; if (changed) ctx.render(); }
  }

  // One-off: walk back through the past year of runs, a window at a time,
  // after the routine check has filled in the newest weeks. Resumes where it
  // stopped next time the app opens; done once a year is covered.
  async function backfillHistory() {
    if (!configured() || ui.backfill?.state === 'running') return;
    if (!nextBackfillWindow(history, today())) return;
    ui.backfill = { state: 'running' };
    if (ui.view === 'runs') ctx.render();
    let runDays = planner.runDays;
    try {
      for (let i = 0; i < 10; i++) {
        const win = nextBackfillWindow(history, today());
        if (!win) break;
        const res = await fetchActivities(planner.intervals.endpoint, win.from, win.to);
        const slim = (res?.activities || []).map(slimActivity).filter((a) => /run$/i.test(a.type || ''));
        history = mergeHistory(history, slim, win.from, win.to, today());
        runDays = mergeRunDays(runDays, slim, win.from, today(), win.to);
        saveHistory();
        if (ui.view === 'runs') ctx.render();
      }
      ui.backfill = null;
    } catch (err) {
      ui.backfill = { state: 'error', error: err?.message || 'unknown error' };
    } finally {
      if (JSON.stringify(runDays) !== JSON.stringify(planner.runDays)) { planner.runDays = runDays; save(); }
      if (ui.view === 'runs' || ui.view === 'overview') ctx.render();
    }
  }

  // One-off: a year of past rides, a window at a time, like the run history.
  async function backfillRides() {
    if (!configured() || ui.rideFill?.state === 'running' || ui.rideWorkerOld) return;
    if (!nextRideWindow(rides, today())) return;
    ui.rideFill = { state: 'running' };
    if (ui.view === 'rides') ctx.render();
    try {
      for (let i = 0; i < 10; i++) {
        const win = nextRideWindow(rides, today());
        if (!win) break;
        const res = await fetchActivities(planner.intervals.endpoint, win.from, win.to);
        if (!(Number(res?.version) >= RIDE_WORKER)) break;
        rides = mergeRides(rides, res?.activities || [], win.from, win.to, today(), planner.ignoredActivities);
        saveRides();
        if (ui.view === 'rides') ctx.render();
      }
      ui.rideFill = null;
    } catch (err) {
      ui.rideFill = { state: 'error', error: err?.message || 'unknown error' };
    } finally {
      if (['rides', 'overview', 'week', 'plan'].includes(ui.view)) ctx.render();
    }
  }

  async function loadHistoryLaps(actId) {
    if (!configured() || ui.histLaps.has(actId)) return;
    ui.histLaps.set(actId, 'loading');
    try { const res = await fetchLaps(planner.intervals.endpoint, actId); ui.histLaps.set(actId, slimLaps(res?.laps)); } catch { ui.histLaps.set(actId, []); }
    ctx.render();
  }

  // Sleep, HRV and resting HR for the last few weeks. Optional: an older proxy
  // has no /wellness route, so the run pop-up just says to update it.
  async function pullWellness() {
    try {
      const res = await fetchWellness(planner.intervals.endpoint, addDays(today(), -WELLNESS_DAYS), today());
      ui.wellnessState = 'ok';
      let days = res?.wellness || [];
      // Once per session, fill in older nights (the Worker allows 62 days a call) so the
      // 3-month view and its usual range have history.
      const oldest = Object.keys(planner.wellness || {}).sort()[0];
      if (!ui.wellBackfilled && (!oldest || oldest > addDays(today(), -100))) {
        ui.wellBackfilled = true;
        try { const more = await fetchWellness(planner.intervals.endpoint, addDays(today(), -WELLNESS_DAYS - 56), addDays(today(), -WELLNESS_DAYS - 1)); days = [...(more?.wellness || []), ...days]; } catch { /* the recent weeks still work */ }
      }
      const next = mergeWellness(planner.wellness, days, today());
      if (JSON.stringify(next) === JSON.stringify(planner.wellness)) return false;
      planner.wellness = next;
      return true;
    } catch (err) {
      ui.wellnessState = /Body must be JSON|Not found|404/i.test(err?.message || '') ? 'stale' : 'error';
      return false;
    }
  }

  // Intervals sends planned workouts to Garmin Connect for roughly the coming
  // seven days, so a later workout can be in Intervals but not yet on the watch.
  function garminNote(date) {
    const ahead = daysBetween(today(), date);
    if (ahead > 6) return 'In Intervals. Garmin usually only receives workouts in the coming 7 days, so this one should reach your watch closer to the date.';
    return 'In Intervals. Garmin Connect should pass it to your watch; open the watch calendar to confirm before the run.';
  }

  function conflictBox(s) {
    const r = s.sync.conflict?.remote || {};
    return `<div class="notice warn conflict"><span><strong>This workout was changed in Intervals since the app last sent it.</strong><br/>
      Intervals now has: ${esc(r.name || 'unknown name')}${r.start_date_local ? ` on ${esc(formatDay(String(r.start_date_local).slice(0, 10)))}` : ''}.
      The app has not overwritten it.</span>
      ${r.description ? `<details><summary>Intervals version</summary><pre class="workout-text">${esc(r.description)}</pre></details>` : ''}
      <button type="button" class="quiet-button small" data-action="pl-send-force" data-id="${s.id}">Replace with this app's version</button>
    </div>`;
  }

  function sheetFeedback(s) {
    const r = s.result || {};
    const planned = workoutTotals(s.run, easyPace());
    return sheetWrap('How did it go?', `<p class="sheet-note">Planned ${minutesText(planned.minutes)} · about ${planned.km} km. Actual results are stored separately from the plan.</p>
      <div class="form-grid">
        <label class="field"><span>Duration (min)</span>${picker('data-fb="minutes"', range(1, 300, 1), r.minutes ?? '', (v) => minutesText(v), `– (planned ${minutesText(planned.minutes)})`)}</label>
        <label class="field"><span>Distance (km)</span>${picker('data-fb="km"', KM_VALUES, r.km ?? '', (v) => `${v} km`, `– (planned ${kmText(planned.km)})`)}</label>
        <label class="field"><span>Compared with plan</span><select data-fb="feel"><option value="">–</option>${[['easier', 'Easier than expected'], ['expected', 'As expected'], ['harder', 'Harder than expected']].map(([v, l]) => `<option value="${v}" ${r.feel === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field"><span>Effort (1-10)</span><select data-fb="effort"><option value="">–</option>${Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}" ${Number(r.effort) === i + 1 ? 'selected' : ''}>${i + 1}${i === 2 ? ' easy' : i === 6 ? ' hard' : i === 9 ? ' max' : ''}</option>`).join('')}</select></label>
      </div>
      <label class="field"><span>How did it feel?</span><textarea rows="3" maxlength="500" data-fb="note" placeholder="Legs felt heavy for the first 10 minutes…">${esc(r.note ?? '')}</textarea></label>
      <button type="button" class="primary-button full" data-action="pl-feedback-save" data-id="${s.id}">Save as completed</button>`);
  }

  // Asked each time a week is suggested: how much time each day has, for
  // that week only. There is no usual week.
  const TIME_VALUES = [0, ...range(15, 240, 15)];
  const timeLabel = (v) => (v === 0 ? 'Rest' : minutesText(v));
  function sheetTimes() {
    const o = ui.suggestOpts;
    const rows = weekDates(ui.weekStart).map((d) => {
      const name = `<span><strong>${DAY_SHORT[dayIndex(d)]}</strong> ${Number(d.slice(8))}</span>`;
      if (d < today()) return `<div class="time-row past">${name}<span class="time-past">Passed</span></div>`;
      return `<label class="time-row">${name}${picker(`data-wt-date="${d}" aria-label="${DAY_NAMES[dayIndex(d)]} time"`, TIME_VALUES, ui.wt[d], timeLabel)}</label>`;
    }).join('');
    return sheetWrap(`Time for ${formatWeekRange(ui.weekStart)}`, `
      <p class="sheet-note">How long do you have each day? Only used for this week.</p>
      <div class="time-grid">${rows}</div>
      <div class="time-grid time-counts">
        <label class="time-row"><strong>Runs</strong>${picker('data-sg="runs"', [0, 1, 2, 3, 4, 5, 6], o.runs)}</label>
        <label class="time-row"><strong>Strength</strong>${picker('data-sg="strength"', [0, 1, 2, 3], o.strength)}</label>
      </div>
      <button type="button" class="primary-button full" data-action="pl-times-go">Suggest</button>`);
  }


  const CHIP = { warmup: 'Warm up', run: 'Run', rest: 'Rest', recovery: 'Recover', cooldown: 'Cool down' };
  // With sid, each line is a button that opens the small step editor.
  function stepsPreview(run, sid = null) {
    const secText = (sec) => (sec % 60 === 0 ? minutesText(sec / 60) : sec < 60 ? `${sec} s` : `${Math.floor(sec / 60)} min ${sec % 60} s`);
    const amount = (st) => (st.measure.by === 'time' ? secText(st.measure.seconds) : `${st.measure.km} km`);
    const pace = (st) => (st.pace && st.type !== 'rest' ? ` @ ${formatPace(st.pace.slow)}–${formatPace(st.pace.fast)}` : '');
    const label = (st) => (st.label && !/^(run|rest|recovery|warm ?up|cool ?down|easy jog)$/i.test(st.label.trim()) ? ` <span class="step-label">${esc(st.label)}</span>` : st.label && /easy jog/i.test(st.label) ? ' <span class="step-label">easy</span>' : '');
    const wrap = (i, inner) => (sid ? `<li><button type="button" class="step-tap" data-action="pl-se-open" data-id="${sid}" data-path="${i}">${inner}<span class="step-edit-hint" aria-hidden="true">›</span></button></li>` : `<li>${inner}</li>`);
    const line = (st, i) => wrap(i, `<span class="chip step-${st.type}">${CHIP[st.type]}</span><span>${esc(amount(st))}${esc(pace(st))}${label(st)}</span>`);
    const repeatLine = (st, i) => {
      const parts = st.steps.map((c) => `${esc(amount(c))}${esc(pace(c))}${c.type === 'rest' || c.type === 'recovery' ? ` ${c.type === 'rest' ? 'rest' : 'easy'}` : ''}`);
      return wrap(i, `<span class="chip step-run">${st.reps} ×</span><span>${parts.join(' <span class="step-label">then</span> ')}</span>`);
    };
    return `<ul class="steps-preview ${sid ? 'editable' : ''}">${run.steps.map((st, i) => (st.type === 'repeat' ? repeatLine(st, i) : line(st, i))).join('')}</ul>`;
  }

  // Small step editor: change just what the pill shows (time or distance,
  // pace, reps), save, and Intervals is updated straight away.
  function seFields(st, child = '', noPace = false) {
    const c = `data-se-child="${child}"`;
    const amountRow = st.measure.by === 'time'
      ? `${picker(`data-se="min" ${c} aria-label="Minutes"`, range(0, 180, 1), Math.floor(st.measure.seconds / 60), (v) => `${v} min`)}${picker(`data-se="sec" ${c} aria-label="Seconds"`, range(0, 55, 5), st.measure.seconds % 60, (v) => `${v} s`)}`
      : picker(`data-se="km" ${c} aria-label="Distance"`, KM_VALUES, st.measure.km, (v) => `${v} km`);
    // Pace shows for running steps that have one, or (on easy, recovery and
    // long runs) faded out while "No pace target" is on.
    const shown = st.type !== 'rest' && (st.pace || (noPace && ['run', 'warmup', 'cooldown'].includes(st.type)));
    const p = st.pace || (noPace ? ui.se?.lastPace : null);
    const off = noPace ? 'disabled' : '';
    const paceRow = shown
      ? `<div class="se-row se-pace ${noPace ? 'off' : ''}" ${noPace ? 'aria-disabled="true"' : ''}>${pacePicker(`data-se="slow" ${c} aria-label="Slowest pace" ${off}`, p?.slow ?? null, 'none')}<span class="unit">to</span>${pacePicker(`data-se="fast" ${c} aria-label="Fastest pace" ${off}`, p?.fast ?? null, 'none')}<span class="unit">/km</span></div>` : '';
    const byTool = st.type === 'repeat' ? '' : `<div class="segmented se-by" role="group" aria-label="Measure by">${['time', 'distance'].map((by) => `<button type="button" class="${st.measure.by === by ? 'on' : ''}" aria-pressed="${st.measure.by === by}" data-action="pl-se-by" data-by="${by}" data-child="${child}">${by === 'time' ? 'Time' : 'Distance'}</button>`).join('')}</div>`;
    return `${byTool}<div class="se-row">${amountRow}</div>${paceRow}`;
  }
  function sheetStep() {
    const se = ui.se; const s = planner.sessions[se.id];
    if (!s) return '';
    const st = se.step;
    const body = st.type === 'repeat'
      ? `<div class="se-row">${picker('data-se="reps" aria-label="Repeats"', range(1, 30, 1), st.reps, (v) => `${v} ×`)}</div>
        ${st.steps.map((c, i) => `<div class="se-child"><span class="chip step-${c.type}">${CHIP[c.type]}</span>${seFields(c, i)}</div>`).join('')}`
      : seFields(st, '', se.noPace);
    const toggle = se.mode
      ? `<label class="toggle plain"><span>No pace target<small>${se.mode === 'run' ? 'Run by feel. Removes pace from the whole run.' : `Run the ${st.type === 'warmup' ? 'warm-up' : 'cool-down'} by feel.`}</small></span><input type="checkbox" data-se-nopace ${se.noPace ? 'checked' : ''}/><i aria-hidden="true"></i></label>` : '';
    return sheetWrap(st.type === 'repeat' ? 'Repeats' : CHIP[st.type], `${body}${toggle}
      <button type="button" class="primary-button full" data-action="pl-se-save">Save</button>`, false, '', `themed kind-${KIND_LABEL[s.run.kind] ? s.run.kind : 'custom'} step-sheet`);
  }

  // -------------------------------------------------------------------------
  // Run builder
  // -------------------------------------------------------------------------
  const durText = (sec) => { const m = Math.floor(sec / 60); const s = sec % 60; return `${m}:${String(s).padStart(2, '0')}`; };
  function parseDur(text) {
    const t = String(text).trim();
    if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t) * 60);
    const parts = t.split(':').map(Number);
    if (parts.some((n) => !Number.isFinite(n))) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return null;
  }

  function stepEditor(st, path, inRepeat) {
    return `<div class="step-edit step-${st.type}" data-step-path="${path}">
      <div class="step-edit-row">
        <select data-step-field="type" aria-label="Step type">${STEP_TYPES.map((t) => `<option value="${t}" ${st.type === t ? 'selected' : ''}>${STEP_TYPE_NAMES[t]}</option>`).join('')}</select>
        <input type="text" data-step-field="label" value="${esc(st.label)}" maxlength="40" placeholder="Label on watch" aria-label="Label"/>
      </div>
      <div class="step-edit-row">
        <select data-step-field="by" aria-label="Measure by"><option value="time" ${st.measure.by === 'time' ? 'selected' : ''}>Time</option><option value="distance" ${st.measure.by === 'distance' ? 'selected' : ''}>Distance</option></select>
        ${st.measure.by === 'time'
    ? `${picker('data-step-field="min" aria-label="Minutes"', range(0, 180, 1), Math.floor(st.measure.seconds / 60), (v) => `${v} min`)}${picker('data-step-field="sec" aria-label="Seconds"', range(0, 55, 5), st.measure.seconds % 60, (v) => `${v} s`)}`
    : picker('data-step-field="km" aria-label="Distance"', KM_VALUES, st.measure.km, (v) => `${v} km`)}
      </div>
      ${st.type === 'rest' ? '<div class="step-edit-row"><span class="unit">Sent as a Garmin Rest step (intensity=rest), with no pace target.</span></div>' : `${st.type === 'recovery' ? '<div class="step-edit-row"><span class="unit">Sent as a Garmin Recovery step (intensity=recovery), not Rest.</span></div>' : ''}<div class="step-edit-row">
        <span class="unit">Pace</span>
        ${pacePicker('data-step-field="slow" aria-label="Slowest pace"', st.pace ? st.pace.slow : null, 'none')}
        <span class="unit">to</span>
        ${pacePicker('data-step-field="fast" aria-label="Fastest pace"', st.pace ? st.pace.fast : null, 'none')}
        <span class="unit">/km</span>
      </div>`}
      <div class="step-tools">
        <button type="button" data-action="pl-step-up" data-path="${path}" aria-label="Move step up">↑</button>
        <button type="button" data-action="pl-step-down" data-path="${path}" aria-label="Move step down">↓</button>
        <button type="button" data-action="pl-step-del" data-path="${path}" aria-label="Delete step">Delete</button>
      </div>
    </div>`;
  }

  function builderPreview() {
    const w = ui.builder.workout;
    const t = workoutTotals(w, easyPace());
    const problems = validateWorkout(w);
    return `<div class="preview-totals"><strong>${t.timeEstimate ? 'About ' : ''}${minutesText(t.minutes)}</strong> <span>· about ${t.km} km</span></div>
      <p class="sheet-note">${t.timeEstimate ? 'Estimate: some steps are by distance, so time depends on your pace. ' : ''}Includes warmup, every repetition, every recovery and cooldown.</p>
      ${problems.length ? `<ul class="problems">${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
      ${stepsPreview(w)}
      <details><summary>Intervals.icu text</summary><pre class="workout-text">${esc(intervalsText(w))}</pre></details>`;
  }

  function renderBuilder() {
    const b = ui.builder;
    const w = b.workout;
    const steps = w.steps.map((st, i) => (st.type === 'repeat'
      ? `<div class="repeat-edit" data-step-path="${i}">
          <div class="step-edit-row">${picker('data-step-field="reps" aria-label="Repeats"', range(1, 30, 1), st.reps)}<span class="unit">×</span><input type="text" data-step-field="label" value="${esc(st.label)}" maxlength="40" placeholder="Block name" aria-label="Block name"/></div>
          ${st.steps.map((inner, j) => stepEditor(inner, `${i}.${j}`, true)).join('')}
          <label class="check"><input type="checkbox" data-step-field="skipLastRest" ${st.skipLastRest ? 'checked' : ''}/> Leave out the rest/recovery after the final rep</label>
          <div class="step-tools"><button type="button" data-action="pl-step-add" data-path="${i}" data-type="run">+ Run</button><button type="button" data-action="pl-step-add" data-path="${i}" data-type="rest">+ Rest</button><button type="button" data-action="pl-step-add" data-path="${i}" data-type="recovery">+ Recovery</button>
            <button type="button" data-action="pl-step-up" data-path="${i}">↑</button><button type="button" data-action="pl-step-down" data-path="${i}">↓</button><button type="button" data-action="pl-step-del" data-path="${i}">Delete block</button></div>
        </div>`
      : stepEditor(st, String(i), false))).join('');
    const dateOpts = [...weekDates(ui.weekStart), ...weekDates(addDays(ui.weekStart, 7))];
    if (b.date && !dateOpts.includes(b.date)) dateOpts.unshift(b.date);
    const kind = KIND_LABEL[w.kind] && w.kind !== 'strength' ? w.kind : 'custom';
    return `<div class="app-shell planner themed kind-${kind}">
      <div class="theme-band" aria-hidden="true"></div>
      <header class="topbar"><button class="back-link" type="button" data-action="pl-builder-cancel"><span aria-hidden="true">←</span> Back</button><span class="topbar-meta">${b.sessionId ? 'Edit run' : b.favouriteId ? 'Edit favourite' : 'New run'}</span></header>
      <section class="page builder">
        ${noticeHtml()}
        <label class="field"><span>Name</span><input type="text" maxlength="80" data-builder="name" value="${esc(w.name)}"/></label>
        <div class="form-grid">
          <label class="field"><span>Start from template</span><select data-builder="template"><option value="">Keep current</option>${TEMPLATE_IDS.map((k) => `<option value="${k}">${esc(TEMPLATE_NAMES[k])}</option>`).join('')}<option value="garmin-test">Garmin integration test (10 min)</option></select></label>
          <label class="field"><span>Fit to total time (min)</span><span class="inline-input">${picker('data-builder="fit" aria-label="Total minutes"', range(10, 300, 5), Math.max(10, Math.round(workoutTotals(w, easyPace()).minutes / 5) * 5), (v) => minutesText(v))}<button type="button" class="quiet-button" data-action="pl-builder-fit">Fit</button></span></label>
        </div>
        <label class="field"><span>Notes / cues (optional, shown in Intervals)</span><textarea rows="4" maxlength="${NOTES_MAX}" data-builder="notes" placeholder="Relaxed shoulders on the reps">${esc(w.notes || '')}</textarea></label>
        ${NO_PACE_KINDS.includes(w.kind) ? `<label class="toggle plain"><span>No pace target<small>Run by feel. Removes pace from every step.</small></span><input type="checkbox" data-builder="nopace" ${hasPaceTarget(w) ? '' : 'checked'}/><i aria-hidden="true"></i></label>` : ''}
        <h2 class="section-title">Steps</h2>
        <div class="steps-edit">${steps}</div>
        <div class="step-tools add-tools">
          <button type="button" data-action="pl-step-add" data-type="warmup">+ Warmup</button>
          <button type="button" data-action="pl-step-add" data-type="run">+ Run</button>
          <button type="button" data-action="pl-step-add" data-type="rest">+ Rest</button>
          <button type="button" data-action="pl-step-add" data-type="recovery">+ Recovery</button>
          <button type="button" data-action="pl-step-add" data-type="repeat">+ Repeat block</button>
          <button type="button" data-action="pl-step-add" data-type="cooldown">+ Cooldown</button>
        </div>
        <h2 class="section-title">Finished workout</h2>
        <div class="preview" data-builder-preview>${builderPreview()}</div>
        ${b.favouriteId ? '' : `<div class="form-grid">
          <label class="field"><span>Day</span><select data-builder="date">${dateOpts.map((d) => `<option value="${d}" ${d === b.date ? 'selected' : ''}>${formatDay(d, { weekday: 'short', day: 'numeric', month: 'short' })}</option>`).join('')}</select></label>
          <label class="field"><span>Start time (optional)</span><input type="time" data-builder="time" value="${esc(b.time || '')}"/></label>
        </div>`}
        <div class="builder-actions">
          ${b.favouriteId ? '<button type="button" class="primary-button full" data-action="pl-builder-save-fav">Save favourite</button>'
    : `<button type="button" class="primary-button full" data-action="pl-builder-save">${b.sessionId ? 'Save changes' : 'Add to plan'}</button>
             <button type="button" class="quiet-button" data-action="pl-builder-fav">Save as favourite</button>`}
          <button type="button" class="quiet-button" data-action="pl-builder-cancel">Cancel</button>
        </div>
      </section>
    </div>`;
  }

  function stepAt(path) {
    const [i, j] = String(path).split('.').map(Number);
    const steps = ui.builder.workout.steps;
    if (j === undefined || Number.isNaN(j)) return { list: steps, index: i, step: steps[i] };
    return { list: steps[i].steps, index: j, step: steps[i].steps[j] };
  }

  function refreshPreview() {
    const el = document.querySelector('[data-builder-preview]');
    if (el) el.innerHTML = builderPreview();
  }

  // -------------------------------------------------------------------------
  // Suggest
  // -------------------------------------------------------------------------
  function renderSuggest() {
    const o = ui.suggestOpts;
    const start = ui.weekStart;
    const existing = sessionsInWeek(planner, start);
    const sg = ui.suggestion;
    const sp = { ...DEFAULT_SPACING, ...(planner.prefs.spacing || {}) };
    const avail = weekDates(start).filter((d) => d >= today()).map((d) => { const a = availabilityFor(planner, d); return `<li class="${a.available ? '' : 'rest'}"><strong>${DAY_SHORT[dayIndex(d)]}</strong> ${!a.available ? 'Rest' : a.minutes == null ? 'any' : minutesText(a.minutes)}</li>`; }).join('');
    const replacing = sg ? sg.replace.map((id) => planner.sessions[id]).filter(Boolean) : [];
    const proposal = sg ? `
      <h2 class="section-title" id="proposal">Suggested</h2>
      ${sg.conflicts.length ? `<div class="notice warn"><span><strong>Not everything fits.</strong>${sg.conflicts.map((c) => `<br/>${esc(c.reason)}<br/><small>Options: ${c.fixes.map(esc).join(' Or: ')}</small>`).join('')}</span>
        <span class="button-row">${sg.conflicts.filter((c) => c.adjust).map((c) => `<button type="button" class="quiet-button small" data-action="pl-suggest-adjust" data-key="${Object.keys(c.adjust)[0]}" data-value="${Object.values(c.adjust)[0]}">Use ${Object.values(c.adjust)[0]} ${Object.keys(c.adjust)[0] === 'runs' ? 'runs' : 'strength'}</button>`).join('')}<button type="button" class="quiet-button small" data-action="pl-times-edit">Change times</button></span></div>` : ''}
      ${sg.proposals.length ? `<p class="sheet-note">Untick anything you don't want, or change its day.</p><div class="proposal-list">${sg.proposals.map((p, i) => `<div class="proposal ${p.excluded ? 'excluded' : ''}">
          <label class="proposal-check"><input type="checkbox" data-prop-include="${i}" ${p.excluded ? '' : 'checked'}/><span>Add <strong>${esc(p.type === 'run' ? p.run.name : p.strength.custom?.name || `Strength ${p.strength.session}`)}</strong> · ${minutesText(p.minutes)}</span></label>
          <select data-prop-date="${i}" aria-label="Day">${weekDates(start).map((d) => `<option value="${d}" ${d === p.date ? 'selected' : ''}>${formatDay(d, { weekday: 'short', day: 'numeric' })}</option>`).join('')}</select>
          <p class="proposal-why">${esc(p.reason)}</p></div>`).join('')}</div>` : '<p class="empty-hint">Nothing new to add: your week already has what you asked for.</p>'}
      ${replacing.length ? `<p class="sheet-note">Will remove: ${replacing.map((s) => `${DAY_SHORT[dayIndex(s.date)]} ${esc(sessionTitle(s))}`).join(', ')}.</p>` : ''}
      <p class="sheet-note">Accepting only changes your plan. Nothing is sent to Intervals until you choose Send.</p>
      <button type="button" class="primary-button full" data-action="pl-suggest-accept" ${sg.proposals.some((p) => !p.excluded) || replacing.length ? '' : 'disabled'}>Accept selected</button>` : '';
    return `<div class="app-shell planner">
      <header class="topbar"><button class="back-link" type="button" data-action="pl-tab" data-view="week"><span aria-hidden="true">←</span> Home</button><span class="topbar-meta">${formatWeekRange(start)}</span></header>
      <section class="page">
        <h1 class="small-h1">Suggest this week</h1>
        <div class="time-summary"><ul class="avail-summary">${avail}</ul><button type="button" class="link-button" data-action="pl-times-edit">Change times</button></div>
        ${proposal}
        <details class="field-set more-options" ${sg ? '' : 'open'}><summary>Options · ${o.runs} run${o.runs === 1 ? '' : 's'}, ${o.strength} strength</summary>
        <div class="form-grid">
          <label class="field"><span>Runs</span><select data-sg="runs">${[0, 1, 2, 3, 4, 5, 6].map((n) => `<option ${o.runs === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <label class="field"><span>Strength sessions</span><select data-sg="strength">${[0, 1, 2, 3].map((n) => `<option ${o.strength === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <label class="field"><span>Long-run day</span><select data-sg="longRunDay">${DAY_NAMES.map((d, i) => `<option value="${i}" ${o.longRunDay === i ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
          <label class="field"><span>Training focus</span><select data-sg-focus>${Object.entries(FOCUS_NAMES).map(([k, l]) => `<option value="${k}" ${o.focus === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        </div>
        <fieldset class="field-set"><legend>Runs you want included</legend>
          ${['long', 'intervals', 'tempo', 'strides', 'recovery'].map((k) => `<label class="check"><input type="checkbox" data-sg-include="${k}" ${o.include.includes(k) ? 'checked' : ''}/> ${esc(TEMPLATE_NAMES[k])}</label>`).join('')}
        </fieldset>
        ${existing.length ? `<fieldset class="field-set"><legend>Already in this week</legend>
          <p class="sheet-note">These stay unless you tick “replace”. Pinned, completed and skipped sessions always stay.</p>
          ${existing.map((s) => { const locked = s.pinned || s.status !== 'planned'; return `<label class="check"><input type="checkbox" data-sg-replace="${s.id}" ${o.replaceIds.includes(s.id) && !locked ? 'checked' : ''} ${locked ? 'disabled' : ''}/> Replace ${DAY_SHORT[dayIndex(s.date)]} · ${esc(sessionTitle(s))}${s.status !== 'planned' ? ` (${s.status})` : s.pinned ? ' (pinned)' : ''}</label>`; }).join('')}
        </fieldset>` : ''}
        <fieldset class="field-set"><legend>Spacing preferences</legend>
          ${Object.entries(SPACING_NAMES).map(([k, l]) => `<label class="check"><input type="checkbox" data-spacing="${k}" ${sp[k] ? 'checked' : ''}/> ${esc(l)}</label>`).join('')}
        </fieldset>
        <button type="button" class="quiet-button full-width" data-action="pl-suggest-run">${sg ? 'Suggest again' : 'Suggest'}</button>
        </details>
        <details class="rules"><summary>How suggestions work</summary><ul>${suggestRules(planner, o.focus).map((r) => `<li>${esc(r)}</li>`).join('')}</ul></details>
      </section>
      ${renderSheet()}
    </div>`;
  }

  // -------------------------------------------------------------------------
  // Runs and Intervals settings
  // -------------------------------------------------------------------------


  // Overview: week at a glance for this week and the weeks ahead.
  function glanceList(start) {
    return weekDates(start).map((date) => {
      const list = sessionsOn(planner, date);
      const dayRides = ridesOn(rides, date);
      const av = availabilityFor(planner, date);
      return `<li class="${date === today() ? 'today' : ''} ${date < today() ? 'past' : ''}" data-drop-date="${date}">
        <button type="button" class="glance-day" data-action="pl-goto-day" data-date="${date}"><strong>${DAY_SHORT[dayIndex(date)]}</strong> ${Number(date.slice(8))}</button>
        <span class="glance-items">${list.length || dayRides.length ? list.map((s) => `<span class="chip-wrap ${ui.swipeOpen === s.id ? 'open' : ''}"><button type="button" class="glance-chip ${kindCls(s)} ${s.status}" data-action="pl-open" data-id="${s.id}" draggable="true" data-drag-id="${s.id}"><strong>${esc(sessionTitle(s))}</strong><small>${esc(chipMeta(s))}</small></button>${ui.swipeOpen === s.id ? `<button type="button" class="chip-del" data-action="pl-swipe-del" data-id="${s.id}">Delete</button>` : ''}</span>`).join('') + dayRides.map(rideChip).join('') : `<span class="glance-empty">${!av.available ? 'Rest' : av.minutes != null ? `${minutesText(av.minutes)} free` : ''}</span>`}</span>
      </li>`;
    }).join('');
  }
  // Time and distance on an Overview pill: actuals once done, else the plan.
  function chipMeta(s) {
    if (s.type === 'strength') {
      const w = s.status === 'completed' && s.result?.watch;
      return w?.seconds ? `${minutesText(Math.round(w.seconds / 60))}${w.avgHr ? ` · ${w.avgHr} bpm` : ''}` : `${STRENGTH_MINUTES} min`;
    }
    const t = workoutTotals(s.run, easyPace());
    const done = s.status === 'completed' && s.result;
    const min = done && s.result.minutes ? Number(s.result.minutes) : t.minutes;
    const km = done && s.result.km ? Number(s.result.km) : t.km;
    const approx = !done && t.timeEstimate;
    return `${approx ? '~' : ''}${minutesText(min)} · ${done && s.result.km ? '' : '~'}${done && s.result.km && s.result.activity ? actKm(km) : kmText(km)} km`;
  }
  // Month calendar on Overview: a dot per session, filled once done, hollow while planned.
  const shiftMonth = (month, n) => { const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  function monthCalendar() {
    const month = ui.calMonth || today().slice(0, 7);
    const first = `${month}-01`;
    const start = weekStartOf(first);
    const last = addDays(`${shiftMonth(month, 1)}-01`, -1);
    const weeks = Math.ceil((daysBetween(start, last) + 1) / 7);
    const cells = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i)).map((date) => {
      const inMonth = date.slice(0, 7) === month;
      const list = sessionsOn(planner, date);
      const dots = [...list.map((s) => `<i class="dot ${kindCls(s)} ${s.status}"></i>`), ...ridesOn(rides, date).map((r) => `<i class="dot ${rideKind(r)} completed"></i>`)].slice(0, 4).join('');
      return `<button type="button" class="cal-day ${inMonth ? '' : 'out'} ${date === today() ? 'today' : ''} ${date < today() ? 'past' : ''}" data-action="pl-goto-day" data-date="${date}" data-drop-date="${date}" aria-label="${esc(formatDay(date, { weekday: 'long', day: 'numeric', month: 'long' }))}, ${list.length} session${list.length === 1 ? '' : 's'}">
        <span class="cal-num">${Number(date.slice(8))}</span><span class="cal-dots">${dots}</span></button>`;
    }).join('');
    const t = monthTotals(planner, month);
    return `<section class="month-cal">
      <div class="cal-head">
        <button type="button" class="icon-button" data-action="pl-cal-month" data-step="-1" aria-label="Previous month">‹</button>
        <h2>${esc(formatDay(first, { month: 'long', year: 'numeric' }))}</h2>
        <button type="button" class="icon-button" data-action="pl-cal-month" data-step="1" aria-label="Next month">›</button>
      </div>
      <div class="cal-grid">${DAY_SHORT.map((d) => `<span class="cal-name">${d[0]}</span>`).join('')}${cells}</div>
      <p class="cal-legend"><span><i class="dot kind-easy completed"></i> Done</span><span><i class="dot kind-easy planned"></i> Planned</span><span>Colours match your sessions</span></p>
      <div class="cal-totals">${t.run.completed.count}/${t.run.planned.count} runs · ${t.strength.completed.count}/${t.strength.planned.count} strength · ${monthKm(month)}${t.run.planned.km ? ` / ${t.run.planned.km}` : ''} km · ${minutesText(t.run.completed.minutes)}${(() => { const rt = rideTotals(ridesBetween(rides, `${month}-01`, `${month}-31`)); return rt.n ? ` · ${rt.n} ride${rt.n === 1 ? '' : 's'}, ${kmText(rt.km)} km` : ''; })()}</div>
    </section>`;
  }

  // Training load card on Overview: last 7 days against the 4-week average, plus Intervals' fitness numbers.
  function loadCard() {
    const l = planner.load;
    if (!l) return '';
    const max = Math.max(l.week, l.avg, 1) * 1.15;
    const note = loadNote(l);
    const bar = (label, v, cls) => `<div class="load-row"><span>${label}</span><div class="load-bar"><i class="${cls}" style="width:${Math.round((v / max) * 100)}%"></i></div><strong>${v}</strong></div>`;
    const fresh = l.form == null ? '' : l.form > 5 ? 'Fresh' : l.form >= -10 ? 'Neutral' : l.form >= -30 ? 'Building fitness' : 'Very tired';
    return `<section class="load-card">
      <div class="load-head"><h2>Running load</h2><span>Intervals.icu training load</span></div>
      ${bar('Last 7 days', l.week, 'week')}
      ${bar('4-week avg', l.avg, 'avg')}
      ${note ? `<p class="load-note ${l.ratio >= 1.3 ? 'warn' : ''}">${l.ratio >= 1.3 ? '⚠️ ' : ''}${esc(note)}</p>` : ''}
      ${l.fitness != null ? `<div class="load-fit">
        <div><span>Fitness</span><strong>${l.fitness}</strong></div>
        <div><span>Fatigue</span><strong>${l.fatigue}</strong></div>
        <div><span>Form</span><strong>${l.form > 0 ? '+' : l.form < 0 ? '−' : ''}${Math.abs(l.form)}</strong><small>${fresh}</small></div>
      </div><p class="hint">As of your run on ${esc(formatDay(l.asOf, { weekday: 'short', day: 'numeric', month: 'short' }))}.</p>` : l.settled === false && l.since ? `<p class="hint">Fitness and form show once Intervals has about 6 weeks of runs (it has them from ${esc(formatDay(l.since, { day: 'numeric', month: 'short' }))}). Until then they read misleadingly low.</p>` : ''}
    </section>`;
  }

  // -------------------------------------------------------------------------
  // Overview tab: sleep, HRV, resting HR, running and strength at a glance.
  // Sub-tabs keep each part on one screen. Plain numbers, no scores.
  // -------------------------------------------------------------------------
  const STAT_TABS = [['summary', 'Summary'], ['recovery', 'Recovery'], ['running', 'Running'], ['strength', 'Strength']];
  const shortDate = (d) => formatDay(d, { day: 'numeric', month: 'short' });
  const weekLabel = (start, i, n) => (i === n - 1 ? 'This wk' : `${Number(start.slice(8))}/${Number(start.slice(5, 7))}`);
  const hm = secondsText;
  const strengthDay = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : todayInSydney(new Date(iso)));
  const metricSwitch = (chart, list, on) => `<div class="segmented stat-metric ${list.length === 3 ? 'three' : ''}" role="tablist">${list.map(([k, l]) => `<button type="button" role="tab" class="${on === k ? 'on' : ''}" data-action="pl-stat-metric" data-chart="${chart}" data-metric="${k}" aria-selected="${on === k}">${l}</button>`).join('')}</div>`;
  const pick = (chart, n) => { const i = ui.statPick?.[chart]; return Number.isInteger(i) && i >= 0 && i < n ? i : n - 1; };

  function statsData() {
    const sd = ctx.strengthData?.() || { log: [], setLog: {}, week: 1, stepUps: [] };
    return {
      sd,
      runs: runWeeks(planner.runDays, today(), WEEKS),
      str: strengthWeeks(sd.log, sd.setLog, today(), WEEKS, strengthDay),
      bikes: rideWeeks(rides, today(), WEEKS),
    };
  }

  // Last 7 days, newest first, like Garmin Connect's 7-day list: one row per day with
  // its value and a small meter against that day's usual range. Tap a row to mark it on the chart.
  function weekList(key, pts, sel, fmt) {
    const n = pts.length;
    const rows = Array.from({ length: 7 }, (_, k) => n - 1 - k).filter((i) => i >= 0).map((i) => {
      const p = pts[i];
      const score = key === 'sleep' ? planner.wellness?.[p.date]?.score : null;
      return `<button type="button" class="wk-row ${i === sel ? 'sel' : ''}" data-action="pl-stat-pick" data-chart="${key}" data-i="${i}">
        <span class="wk-day"><strong>${esc(i === n - 1 ? (key === 'bb' ? 'This morning' : 'Last night') : formatDay(p.date, { weekday: 'long' }))}</strong><small>${esc(formatDay(p.date, { day: 'numeric', month: 'long' }))}</small></span>
        <span class="wk-meter">${rangeMeter(p.v, p.lo != null ? p : null)}</span>
        <span class="wk-val"><strong>${p.v != null ? fmt(p.v) : '–'}</strong>${score ? `<small>Score ${Math.round(score)}</small>` : ''}</span>
      </button>`;
    }).join('');
    return `<section class="stat-card wk-list ${key}"><div class="stat-head"><h2>Last 7 days</h2><span>Meter: where each day sits in your usual range</span></div>${rows}</section>`;
  }

  // Summary: the last 7 nights side by side, newest first.
  function weekTable() {
    const days = Array.from({ length: 7 }, (_, k) => addDays(today(), -k));
    if (!days.some((d) => planner.wellness?.[d])) return '';
    const cell = (key, d, f) => { const v = planner.wellness?.[d]?.[key]; return `<td class="${key}" data-action="pl-open-recovery" data-key="${key}">${v ? f(v) : '–'}</td>`; };
    const hasBB = Object.values(planner.wellness || {}).some((w) => w?.bb != null);
    const hm2 = secondsText;
    return `<section class="stat-card">
        <div class="stat-head"><h2>Last 7 nights</h2><span>Tap a column for its chart</span></div>
        <table class="stat-table wk-table">
          <thead><tr><th></th><th class="sleep" data-action="pl-open-recovery" data-key="sleep">Sleep</th><th class="hrv" data-action="pl-open-recovery" data-key="hrv">HRV</th><th class="rhr" data-action="pl-open-recovery" data-key="rhr">RHR</th>${hasBB ? '<th class="bb" data-action="pl-open-recovery" data-key="bb">BB</th>' : ''}</tr></thead>
          <tbody>${days.map((d, k) => `<tr class="${k === 0 ? 'today' : ''}"><th>${esc(k === 0 ? 'Last night' : formatDay(d, { weekday: 'short', day: 'numeric' }))}</th>${cell('sleep', d, hm2)}${cell('hrv', d, (v) => `${Math.round(v)}`)}${cell('rhr', d, (v) => `${Math.round(v)}`)}${hasBB ? cell('bb', d, (v) => `${Math.round(v)}`) : ''}</tr>`).join('')}</tbody>
        </table>
        <p class="wk-units">HRV in ms · resting HR in bpm${hasBB ? ' · BB = Body Battery, charged to' : ''}</p>
      </section>`;
  }

  function statsSummary({ runs, str, bikes }) {
    const night = weekTable();
    const n = runs.length;
    const cols = [runs[n - 1], runs[n - 2], runs.slice(-4)];
    const scols = [str[n - 1], str[n - 2], str.slice(-4)];
    const bcols = [bikes[n - 1], bikes[n - 2], bikes.slice(-4)];
    const hasRides = Object.keys(rides.rides).length > 0;
    const tot = (x, k) => (Array.isArray(x) ? x.reduce((a, r) => a + (r[k] || 0), 0) : (x?.[k] || 0));
    const row = (label, f) => `<tr><th>${label}</th>${[0, 1, 2].map((i) => `<td>${f(i)}</td>`).join('')}</tr>`;
    const table = `<section class="stat-card">
        <table class="stat-table">
          <thead><tr><th></th><th>This week</th><th>Last week</th><th>4 weeks</th></tr></thead>
          <tbody>
            <tr class="grp"><th colspan="4">Running</th></tr>
            ${row('Distance', (i) => `${kmText(tot(cols[i], 'km'))} km`)}
            ${row('Time', (i) => hm(tot(cols[i], 'sec')))}
            ${row('Runs', (i) => tot(cols[i], 'n'))}
            ${row('Load', (i) => Math.round(tot(cols[i], 'load')))}
            <tr class="grp"><th colspan="4">Strength</th></tr>
            ${row('Sessions', (i) => tot(scols[i], 'n'))}
            ${row('Reps', (i) => tot(scols[i], 'reps'))}
            ${hasRides ? `<tr class="grp ride"><th colspan="4">Cycling</th></tr>
            ${row('Distance', (i) => `${kmText(tot(bcols[i], 'km'))} km`)}
            ${row('Time', (i) => hm(tot(bcols[i], 'sec')))}
            ${row('Rides', (i) => tot(bcols[i], 'n'))}` : ''}
          </tbody>
        </table>
      </section>`;
    return `${night}${table}${planner.runDays && Object.keys(planner.runDays).length ? '' : `<p class="hint">${configured() ? 'Running totals fill in from Intervals.icu after the next check for runs.' : 'Sign in on the Settings tab to bring in runs, sleep and HRV from Intervals.icu.'}</p>`}`;
  }

  function statsRecovery() {
    const days = ui.recDays === 84 ? 84 : 28;
    let key = ['hrv', 'rhr', 'sleep', 'bb'].includes(ui.recKey) ? ui.recKey : 'hrv';
    const dayText = (d) => formatDay(d, { weekday: 'short', day: 'numeric', month: 'short' });
    const ticks = [[0, shortDate(addDays(today(), 1 - days))], [Math.floor(days / 2), shortDate(addDays(today(), Math.floor(days / 2) + 1 - days))], [days - 1, 'Today']];
    const sleepY = (v) => `${Math.floor(v / 3600)}h${String(Math.round((v % 3600) / 60) % 60).padStart(2, '0')}`;
    const M = {
      hrv: { title: 'HRV', fmt: (v) => `${Math.round(v)} ms`, fmtY: (v) => String(Math.round(v)) },
      rhr: { title: 'Resting HR', fmt: (v) => `${Math.round(v)} bpm`, fmtY: (v) => String(Math.round(v)) },
      bb: { title: 'Body Battery (charged to)', short: 'Battery', fmt: (v) => String(Math.round(v)), fmtY: (v) => String(Math.round(v)) },
      sleep: { title: 'Sleep', fmt: (v) => sleepText(v), fmtY: sleepY },
    };
    const has = (k) => Object.values(planner.wellness || {}).some((w) => w && w[k]);
    if (!['hrv', 'rhr', 'sleep'].some(has)) return `<p class="empty-hint">${ui.wellnessState === 'stale' ? 'Sleep, HRV and resting HR need the latest proxy code. Paste the latest worker/src/index.js into the Cloudflare editor and press Deploy.' : 'Sleep, HRV and resting HR show here once Garmin syncs them to Intervals.icu.'}</p>`;
    if (!has(key)) key = ['hrv', 'rhr', 'sleep', 'bb'].find(has);
    const m = M[key];
    const pts = recoveryTrend(planner.wellness, key, today(), days);
    const lastIdx = pts.map((p) => p.v != null).lastIndexOf(true);
    const picked = ui.statPick?.[key];
    const i = Number.isInteger(picked) && picked < days ? picked : Math.max(lastIdx, days - 1);
    const p = pts[i];
    const latest = [...pts].reverse().find((x) => x.avg != null) || null;
    const st = rangeStatus(latest);
    const range = latest?.lo != null ? `${m.fmtY(latest.lo)}–${m.fmtY(latest.hi)}${key === 'hrv' ? ' ms' : key === 'rhr' ? ' bpm' : ''}` : '';
    const where = (v, r) => (v < r.lo ? 'below' : v > r.hi ? 'above' : 'within');
    const lastNight = pts[lastIdx];
    let sentence = 'Your usual range shows after about two weeks of data.';
    if (st) {
      sentence = `Your 7-day average is ${st === 'usual' ? 'within' : st} your usual range.`;
      if (lastNight?.v != null && lastNight.lo != null && lastIdx === days - 1) {
        const w = where(lastNight.v, lastNight);
        const when = key === 'bb' ? "This morning's charge" : 'Last night';
        sentence += w === (st === 'usual' ? 'within' : st) ? ` ${when} was too.` : ` ${when} was ${w} it.`;
      }
    }
    const shown = Object.entries(M).filter(([k]) => k !== 'bb' || has('bb'));
    const switcher = `<div class="segmented ${shown.length === 4 ? 'four' : 'three'} stat-metric rec-metric" role="tablist">${shown.map(([k, x]) => `<button type="button" role="tab" class="${key === k ? 'on' : ''}" data-action="pl-rec-key" data-key="${k}" aria-selected="${key === k}"${has(k) ? '' : ' disabled'}>${shown.length === 4 && x.short ? x.short : x.title}</button>`).join('')}</div>`;
    const periods = `<div class="rec-range" role="tablist">${[[28, '4 wk'], [84, '3 mo']].map(([d, l]) => `<button type="button" role="tab" class="${days === d ? 'on' : ''}" data-action="pl-rec-days" data-days="${d}" aria-selected="${days === d}">${l}</button>`).join('')}</div>`;
    return `${switcher}
      <section class="stat-card rc ${key}">
        <div class="rc-nums">
          <div><span>7-day avg</span><strong>${latest?.avg != null ? m.fmt(latest.avg) : '–'}</strong></div>
          <div><span>Usual range</span><strong>${range || '–'}</strong></div>
          <div class="rc-day"><span>${esc(i === days - 1 ? (key === 'bb' ? 'This morning' : 'Last night') : dayText(p.date))}</span><strong>${p.v != null ? m.fmt(p.v) : '–'}</strong></div>
        </div>
        ${trendChart({ id: key, points: pts, sel: i, cls: key, h: 170, label: `${m.title}, last ${days === 28 ? '4 weeks' : '3 months'}`, fmtY: m.fmtY, ticks })}
        <div class="rc-foot">${periods}<span class="rc-key"><b class="key-line"></b>7-day avg <b class="key-dot"></b>night <b class="key-band"></b>usual</span></div>
        <p class="rc-sentence ${st && st !== 'usual' ? 'off' : ''}">${esc(sentence)}</p>
      </section>
      ${weekList(key, pts, i, m.fmt)}
      <p class="hint stat-foot">Usual range is your average ± normal night-to-night spread over the previous 4 weeks, like Garmin's HRV baseline. Tap the chart or a day to see it on the chart.</p>`;
  }

  const MONTH_SHORT = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
  function statsRunning({ runs: weeks }) {
    const m = ui.statMetric?.runs || 'km';
    const span = ui.statMetric?.runSpan || 'weeks';
    const months = span === 'months';
    const runs = months ? runMonths(planner.runDays, today(), 12) : weeks;
    const chartId = months ? 'runsm' : 'runs';
    const val = (w) => (m === 'km' ? w.km : m === 'sec' ? Math.round(w.sec / 60) : Math.round(w.load));
    const fmt = (w) => (m === 'km' ? `${kmText(w.km)} km` : m === 'sec' ? hm(w.sec) : `${Math.round(w.load)} load`);
    const i = pick(chartId, runs.length);
    const w = runs[i];
    const recent = months ? runs : runs.slice(-4);
    const sum = recent.reduce((a, r) => a + (m === 'km' ? r.km : m === 'sec' ? r.sec : r.load), 0);
    const total = (v) => (m === 'km' ? `${kmText(v)} km` : m === 'sec' ? hm(v) : `${Math.round(v)} load`);
    const tile = (label, v) => `<div class="stat-tile"><span>${label}</span><strong>${v}</strong></div>`;
    const title = months ? (i === runs.length - 1 ? 'This month' : formatDay(w.start, { month: 'long', year: 'numeric' })) : (i === runs.length - 1 ? 'This week' : `Week of ${shortDate(w.start)}`);
    const labels = months ? runs.map((r) => MONTH_SHORT[Number(r.key.slice(5, 7)) - 1]) : runs.map((r, k) => weekLabel(r.start, k, runs.length));
    return `<section class="stat-card">
        ${metricSwitch('runs', [['km', 'Distance'], ['sec', 'Time'], ['load', 'Load']], m)}
        <div class="run-readout"><p class="stat-readout">${esc(title)} · <strong>${fmt(w)}</strong> · ${w.n} run${w.n === 1 ? '' : 's'}</p>
        <div class="rec-range" role="tablist">${[['weeks', '8 wk'], ['months', '12 mo']].map(([k, l]) => `<button type="button" role="tab" class="${span === k ? 'on' : ''}" data-action="pl-stat-metric" data-chart="runSpan" data-metric="${k}" aria-selected="${span === k}">${l}</button>`).join('')}</div></div>
        ${barChart({ id: chartId, values: runs.map(val), labels, sel: i, cls: 'run', label: months ? 'Running per month, last 12 months' : 'Running per week, last 8 weeks' })}
        <div class="stat-tiles">
          ${tile(months ? '12 months' : '4 weeks', total(sum))}
          ${tile(months ? 'Avg / month' : 'Avg / week', total(sum / (months ? 12 : 4)))}
          ${tile('Runs', recent.reduce((a, r) => a + r.n, 0))}
          ${tile('Longest run', `${kmText(months ? Math.max(0, ...runs.map((r) => r.longest)) : longestRun(planner.runDays, today(), 28))} km`)}
        </div>
      </section>
      ${loadCard()}`;
  }

  function statsStrength({ sd, str }) {
    const m = ui.statMetric?.strength || 'n';
    const i = pick('strength', str.length);
    const w = str[i];
    const last4 = str.slice(-4);
    const tile = (label, v) => `<div class="stat-tile"><span>${label}</span><strong>${v}</strong></div>`;
    const ups = sd.stepUps || [];
    return `<section class="stat-card">
        ${metricSwitch('strength', [['n', 'Sessions'], ['reps', 'Reps'], ['sets', 'Sets']], m)}
        <p class="stat-readout">${i === str.length - 1 ? 'This week' : `Week of ${esc(shortDate(w.start))}`} · <strong>${w.n} session${w.n === 1 ? '' : 's'}</strong> · ${w.sets} sets · ${w.reps} reps</p>
        ${barChart({ id: 'strength', values: str.map((x) => x[m]), labels: str.map((r, k) => weekLabel(r.start, k, str.length)), sel: i, cls: 'str', label: 'Strength per week, last 8 weeks' })}
        <div class="stat-tiles">
          ${tile('4 weeks', last4.reduce((a, r) => a + r.n, 0))}
          ${tile('Reps, 4 wk', last4.reduce((a, r) => a + r.reps, 0))}
          ${tile('All sessions', (sd.log || []).length)}
          ${tile('Program', `Week ${sd.week}`)}
        </div>
      </section>
      ${ups.length ? `<section class="stat-card"><div class="stat-head"><h2>Ready to step up</h2><span>${ups.length} exercise${ups.length === 1 ? '' : 's'}</span></div><p class="stat-ups">${ups.map((u) => `<span class="chip">${esc(u)}</span>`).join('')}</p></section>` : ''}`;
  }

  function renderStats() {
    const tab = ui.statTab || 'summary';
    const data = statsData();
    const body = tab === 'recovery' ? statsRecovery() : tab === 'running' ? statsRunning(data) : tab === 'strength' ? statsStrength(data) : statsSummary(data);
    return `<div class="app-shell planner">
      ${topbarHome()}
      ${tabs('overview')}
      <section class="page stats-page">
        ${noticeHtml()}
        <h1 class="visually-hidden">Overview</h1>
        <div class="segmented four stat-tabs" role="tablist">${STAT_TABS.map(([k, l]) => `<button type="button" class="${tab === k ? 'on' : ''}" data-action="pl-stat-tab" data-tab="${k}" role="tab" aria-selected="${tab === k}">${l}</button>`).join('')}</div>
        ${body}
      </section>
      ${renderSheet()}
    </div>`;
  }

  function renderPlan() {
    const mode = ui.ovMode || 'weeks';
    const toggle = `<div class="segmented ov-mode" role="tablist"><button type="button" role="tab" class="${mode === 'weeks' ? 'on' : ''}" data-action="pl-ov-mode" data-mode="weeks" aria-selected="${mode === 'weeks'}">Weeks</button><button type="button" role="tab" class="${mode === 'month' ? 'on' : ''}" data-action="pl-ov-mode" data-mode="month" aria-selected="${mode === 'month'}">Month</button></div>`;
    const first = weekStartOf(today());
    const count = ui.overviewWeeks || 6;
    const weeks = Array.from({ length: count }, (_, i) => addDays(first, i * 7)).map((ws, i) => {
      const t = weekTotals(planner, ws);
      const label = i === 0 ? 'This week' : i === 1 ? 'Next week' : formatWeekRange(ws);
      return `<section class="ov-week">
        <div class="ov-head"><h2>${esc(label)}</h2><span>${i < 2 ? `${esc(formatWeekRange(ws))} · ` : ''}${t.run.planned.count} run${t.run.planned.count === 1 ? '' : 's'}${t.run.planned.km ? ` · ${i === 0 ? `${weekKmDone(ws)} / ` : ''}${t.run.planned.km} km` : ''} · ${t.strength.planned.count} strength</span></div>
        <ul class="glance">${glanceList(ws)}</ul>
      </section>`;
    }).join('');
    return `<div class="app-shell planner">
      ${topbarHome()}
      ${tabs('plan')}
      <section class="page overview-page">
        ${noticeHtml()}
        <h1 class="visually-hidden">Plan</h1>
        <div class="plan-head">${toggle}<button type="button" class="info-button ${ui.planHint ? 'on' : ''}" data-action="pl-plan-hint" aria-label="How to use the plan" aria-expanded="${ui.planHint ? 'true' : 'false'}">i</button></div>
        ${ui.planHint ? `<p class="hint plan-hint">Tap a day to open it.${mode === 'month' ? '' : ' Hold a planned session to drag it to another day, or onto another planned one to swap. Swipe it right to mark it done, or left to delete.'}</p>` : ''}
        ${mode === 'month' ? monthCalendar() : `
        ${weeks}
        <button type="button" class="quiet-button full" data-action="pl-more-weeks">Show 4 more weeks</button>`}
      </section>
      ${doneToast()}
      ${ui.undo ? `<div class="undo-toast" role="status"><span>Deleted ${esc(ui.undo.label)} · ${esc(formatDay(ui.undo.session.date, { weekday: 'short', day: 'numeric' }))}</span><button type="button" data-action="pl-undo-delete">Undo</button></div>` : ''}
      ${renderSheet()}
    </div>`;
  }

  function renderRuns() {
    return `<div class="app-shell planner">
      ${topbarHome()}
      ${tabs('runs')}
      <section class="page">
        ${noticeHtml()}
        <h1 class="visually-hidden">Workouts</h1>
        ${workoutsSwitch('runs')}
        <div class="segmented runs-mode" role="tablist">${[['plan', 'New run'], ['history', 'History']].map(([v, l]) => `<button type="button" class="${ui.runsMode === v ? 'on' : ''}" data-action="pl-runs-mode" data-mode="${v}" role="tab" aria-selected="${ui.runsMode === v}">${l}</button>`).join('')}</div>
        ${ui.runsMode === 'history' ? runHistory() : runPlanTiles()}
      </section>
      ${renderSheet()}
    </div>`;
  }

  // Workouts > Rides: every bike ride from Intervals, newest month first.
  function renderRides() {
    let body;
    if (!configured()) body = '<p class="empty-hint">Sign in on the Settings tab to bring in your rides from Intervals.icu.</p>';
    else if (!rides.from) body = `<p class="empty-hint">${ui.pulling ? 'Checking Intervals for rides…' : ui.rideWorkerOld ? `Rides need the latest proxy code: ${STALE_WORKER}` : 'Rides come in from Intervals.icu when the app next checks.'}</p>`;
    else {
      const groups = rideMonths(rides);
      if (!ui.rideOpen) ui.rideOpen = new Set([today().slice(0, 7), groups[0]?.key].filter(Boolean));
      const fromMonth = runMonths({}, today(), 12)[0].key;
      const total = rideTotals(groups.filter((g) => g.key >= fromMonth).flatMap((g) => g.rides));
      const fill = ui.rideFill;
      const status = fill?.state === 'running' ? '<p class="hist-status">Bringing in your past year of rides…</p>'
        : fill?.state === 'error' ? `<p class="hist-status warn">Couldn't load older rides: ${esc(fill.error)} <button type="button" class="quiet-button small" data-action="pl-ride-retry">Try again</button></p>` : '';
      const row = (r) => `<button type="button" class="hist-row ride-row" data-action="pl-ride-open" data-ride="${esc(r.id)}">
          <span class="hist-day">${esc(formatDay(r.date, { weekday: 'short' }))}<b>${Number(r.date.slice(8))}</b></span>
          <span class="hist-name"><strong>${esc(rideTitle(r))}</strong><small>${esc([r.seconds ? hm(r.seconds) : '', r.speed ? `${r.speed} km/h` : '', r.avgHr ? `${r.avgHr} bpm` : ''].filter(Boolean).join(' · '))}</small></span>
          <span class="hist-km">${r.km ? actKm(r.km) : '–'}<small>km</small></span></button>`;
      body = groups.length ? `${status}<p class="hist-total"><strong>${total.n} ride${total.n === 1 ? '' : 's'} · ${kmText(total.km)} km · ${hm(total.sec)}</strong> in the last 12 months</p>
        ${groups.map((g) => { const open = ui.rideOpen.has(g.key); return `<section class="hist-month ${open ? 'open' : ''}">
          <button type="button" class="hist-mhead" data-action="pl-ride-month" data-m="${g.key}" aria-expanded="${open}"><span><strong>${esc(g.label)}</strong><small>${g.n} ride${g.n === 1 ? '' : 's'} · ${kmText(g.km)} km · ${hm(g.sec)}</small></span><i class="hist-chev" aria-hidden="true"></i></button>
          ${open ? `<div class="hist-rows">${g.rides.map(row).join('')}</div>` : ''}
        </section>`; }).join('')}`
        : `${status}<p class="empty-hint">No rides in Intervals in the last year. Bike rides from your watch show up here, and on the day you rode.</p>`;
    }
    return `<div class="app-shell planner">
      ${topbarHome()}
      ${tabs('rides')}
      <section class="page">
        ${noticeHtml()}
        <h1 class="visually-hidden">Workouts</h1>
        ${workoutsSwitch('rides')}
        ${body}
      </section>
      ${renderSheet()}
    </div>`;
  }

  function runPlanTiles() {
    return `<p class="lede">Tap a run to plan it.</p>
        ${tiles('pl-new-run', `data-date="${today()}"`)}
        <h2 class="section-title">Favourites</h2>
        ${planner.favourites.length ? `<div class="choice-list">${planner.favourites.map((f) => `<div class="fav-row"><span><strong>${esc(f.run.name)}</strong><small>${esc(runSummary(f.run))}</small></span>
          <button type="button" class="quiet-button small" data-action="pl-fav-edit" data-fav="${f.id}">Edit</button><button type="button" class="quiet-button small" data-action="pl-fav-del" data-fav="${f.id}">${ui.confirmFav === f.id ? 'Confirm' : 'Delete'}</button></div>`).join('')}</div>` : '<p class="empty-hint">Save a run as a favourite from the run editor to reuse it.</p>'}`;
  }

  // Past year of runs from Intervals, newest month first. Only the current
  // month starts open; older months are one line each until tapped.
  function runHistory() {
    if (!configured()) return '<p class="empty-hint">Sign in on the Settings tab to bring in your runs from Intervals.icu.</p>';
    const groups = monthGroups(history);
    if (!ui.histOpen) ui.histOpen = new Set([today().slice(0, 7), groups[0]?.key].filter(Boolean));
    // Same 12 calendar months as Overview > Running > 12 mo, so the two totals agree.
    const fromMonth = runMonths({}, today(), 12)[0].key;
    const total = groups.filter((g) => g.key >= fromMonth).reduce((a, g) => ({ n: a.n + g.n, km: a.km + g.km }), { n: 0, km: 0 });
    const bf = ui.backfill;
    const pct = Math.round(backfillProgress(history, today()) * 100);
    const status = bf?.state === 'running' ? `<p class="hist-status">Bringing in your past year from Intervals… ${pct}%</p>`
      : bf?.state === 'error' ? `<p class="hist-status warn">Couldn't load older runs: ${esc(bf.error)} <button type="button" class="quiet-button small" data-action="pl-hist-retry">Try again</button></p>`
      : nextBackfillWindow(history, today()) && history.from ? `<p class="hist-status"><button type="button" class="quiet-button small" data-action="pl-hist-retry">Load the rest of the year</button></p>` : '';
    if (!groups.length) return `${status}<p class="empty-hint">${ui.pulling || bf?.state === 'running' ? 'Checking Intervals for runs…' : 'No runs yet. They come in from Intervals.icu when the app checks for runs.'}</p>`;
    const linked = new Map(Object.values(planner.sessions).filter((x) => x.result?.activity?.id).map((x) => [String(x.result.activity.id), x.id]));
    const row = (r) => {
      const sid = linked.get(r.id);
      const sub = [r.pace ? `${formatPace(r.pace)} /km` : '', r.seconds ? hm(r.seconds) : '', r.avgHr ? `${r.avgHr} bpm` : ''].filter(Boolean).join(' · ');
      return `<button type="button" class="hist-row" ${sid ? `data-action="pl-open" data-id="${sid}"` : `data-action="pl-hist-open" data-act="${esc(r.id)}"`}>
        <span class="hist-day">${esc(formatDay(r.date, { weekday: 'short' }))}<b>${Number(r.date.slice(8))}</b></span>
        <span class="hist-name"><strong>${esc(r.name)}</strong><small>${esc(sub)}</small></span>
        <span class="hist-km">${r.km != null ? actKm(r.km) : '–'}<small>km</small></span></button>`;
    };
    return `${status}<p class="hist-total"><strong>${total.n} run${total.n === 1 ? '' : 's'} · ${kmText(total.km)} km</strong> in the last 12 months</p>
      ${groups.map((g) => { const open = ui.histOpen.has(g.key); return `<section class="hist-month ${open ? 'open' : ''}">
        <button type="button" class="hist-mhead" data-action="pl-hist-month" data-m="${g.key}" aria-expanded="${open}"><span><strong>${esc(g.label)}</strong><small>${g.n} run${g.n === 1 ? '' : 's'} · ${kmText(g.km)} km · ${hm(g.sec)}</small></span><i class="hist-chev" aria-hidden="true"></i></button>
        ${open ? `<div class="hist-rows">${g.runs.map(row).join('')}</div>` : ''}
      </section>`; }).join('')}`;
  }

  function pacesAndGoal() {
    const paceRows = Object.keys(PACE_NAMES).map((k) => {
      const p = planner.paces[k];
      return `<div class="pace-row"><span>${PACE_NAMES[k]}</span>${pacePicker(`data-pace="${k}" data-end="slow" aria-label="${PACE_NAMES[k]} slowest"`, p ? p.slow : null)}<span class="unit">to</span>${pacePicker(`data-pace="${k}" data-end="fast" aria-label="${PACE_NAMES[k]} fastest"`, p ? p.fast : null)}<span class="unit">/km</span></div>`;
    }).join('');
    const g = planner.goal || {};
    const goalPace = goalPaceText(g);
    return `<h2 class="section-title">Training paces</h2>
        <p class="hint">Used for run targets and distance estimates. Leave blank for no target.</p>
        <div class="settings paces">${paceRows}</div>
        <h2 class="section-title">Race goal (optional)</h2>
        <div class="form-grid">
          <label class="field"><span>Distance</span><select data-goal="distance"><option value="">No goal</option>${[['5', '5 km'], ['10', '10 km'], ['21.1', 'Half marathon'], ['42.2', 'Marathon']].map(([v, l]) => `<option value="${v}" ${String(g.distance) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="field"><span>Date</span><input type="date" data-goal="date" value="${esc(g.date || '')}"/></label>
          <label class="field"><span>Target time</span><input type="text" data-goal="targetTime" value="${esc(g.targetTime || '')}" placeholder="h:mm:ss"/></label>
        </div>
        ${goalPace ? `<p class="hint">Goal pace: <strong>${goalPace}/km</strong>. It doesn't change your training paces.</p>` : ''}`;
  }

  function goalPaceText(g) {
    if (!g?.distance || !g.targetTime) return '';
    const parts = String(g.targetTime).split(':').map(Number);
    if (parts.some((n) => !Number.isFinite(n))) return '';
    const sec = parts.reduce((acc, n) => acc * 60 + n, 0);
    return sec > 0 ? formatPace(sec / Number(g.distance)) : '';
  }

  function backupWarning() {
    const problem = syncProblem(ctx.syncStatus?.());
    return problem ? `<div class="week-status bottom"><button type="button" class="backup-warn" data-action="pl-tab" data-view="intervals">⚠ Backup not saved: ${esc(problem)}</button></div>` : '';
  }

  function syncBox() {
    const st = ctx.syncStatus?.() || { state: 'off' };
    const text = !getPasscode() ? 'Not signed in. Enter your passcode below to restore and back up your data.'
      : st.state === 'syncing' ? 'Syncing…'
      : st.state === 'error' ? `Not synced: ${st.error}`
      : st.at ? `Backed up and in sync · ${new Date(st.at).toLocaleTimeString('en-AU', { timeZone: 'Australia/Sydney', hour: 'numeric', minute: '2-digit' })}`
      : 'Signed in.';
    return `<div class="sync-box ${st.state}"><span>${esc(text)}</span>${getPasscode() ? '<button type="button" class="quiet-button small" data-action="pl-sync-now">Sync now</button>' : ''}</div>`;
  }

  function renderIntervals() {
    const c = ui.conn;
    return `<div class="app-shell planner">
      ${topbarHome()}
      ${tabs('intervals')}
      <section class="page">
        ${noticeHtml()}
        <h1 class="small-h1">Settings</h1>

        <h2 class="section-title">Account</h2>
        ${syncBox()}
        <div class="settings form-pad">
          <label class="field"><span>Passcode</span><input type="password" autocomplete="off" data-int="passcode" value="${getPasscode() ? '••••••••' : ''}" placeholder="Your app passcode"/></label>
          <div class="button-row"><button type="button" class="primary-button" data-action="pl-test-conn">${getPasscode() ? 'Test connection' : 'Sign in'}</button>${getPasscode() ? '<button type="button" class="quiet-button" data-action="pl-forget-pass">Sign out</button>' : ''}</div>
          ${c ? `<p class="conn ${c.ok ? 'ok' : 'bad'}">${esc(c.text)}</p>` : ''}
          <p class="hint">Your passcode backs up your plan and strength progress and keeps them the same on every device. It also lets the app send runs to Intervals.icu.</p>
        </div>

        <h2 class="section-title">Intervals.icu and watch</h2>
        <div class="settings">
          <label class="toggle"><span>Send start times<small>Otherwise the workout is placed on the day only</small></span><input type="checkbox" data-int="sendStartTime" ${planner.prefs.sendStartTime ? 'checked' : ''}/><i aria-hidden="true"></i></label>
          <button type="button" class="settings-link" data-action="pl-pull-runs" ${ui.pulling ? 'disabled' : ''}>${ui.pulling ? 'Checking…' : 'Check for completed runs'} <small>${planner.intervals.lastPull ? `Last checked ${esc(new Date(planner.intervals.lastPull).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', weekday: 'short', hour: 'numeric', minute: '2-digit' }))}. ` : ''}Runs from your watch tick off the plan automatically</small></button>
          <button type="button" class="settings-link" data-action="pl-new-run" data-kind="garmin-test" data-date="${today()}">Garmin test workout <small>10 min · checks pace and rest steps on the watch</small></button>
        </div>
        ${planner.pendingDeletes.length ? `<div class="notice warn"><span>${planner.pendingDeletes.length} removed run${planner.pendingDeletes.length === 1 ? ' is' : 's are'} still on Intervals: ${planner.pendingDeletes.map((d) => esc(d.name)).join(', ')}.</span><button type="button" class="quiet-button small" data-action="pl-retry-deletes">Remove now</button></div>` : ''}
        <p class="hint">“Sent to Intervals” means Intervals.icu has the workout. Garmin Connect then passes it to your watch, so check the watch before you head out. Only workouts made by this app are ever changed.</p>

        ${pacesAndGoal()}

        <h2 class="section-title">Strength workouts</h2>
        ${ctx.strengthSettings ? ctx.strengthSettings() : ''}

        <h2 class="section-title">App</h2>
        <div class="settings">
          <button type="button" class="settings-link" data-action="pl-check-update">Check for updates <small>The app updates itself when you reopen it. Don't delete it to update.</small></button>
        </div>
        <details class="advanced"><summary>Advanced</summary>
          <label class="field"><span>Proxy URL</span><input type="url" inputmode="url" autocomplete="off" data-int="endpoint" value="${esc(planner.intervals.endpoint)}" placeholder="https://runner-strength-intervals.<you>.workers.dev"/></label>
          <p class="hint">Dates follow Sydney time. Set-up steps are in <code>worker/README.md</code>.</p>
        </details>
      </section>
    </div>`;
  }

  // -------------------------------------------------------------------------
  // Intervals actions
  // -------------------------------------------------------------------------
  async function sendSessions(list, force = false) {
    if (!list.length) return { sent: 0, failed: 0, conflict: 0, errors: [] };
    await ui.deleting; // never race a removal of the same run
    const items = list.map((s) => ({ id: s.id, item: sendItem(planner, s, force) }));
    // Mark the attempt before sending so a timed-out request is reconciled
    // (or removed) by its external_id later and never orphaned.
    items.forEach(({ id }) => { ui.sending.add(id); markAttempt(planner, id); });
    save(); ctx.render();
    const total = { sent: 0, failed: 0, conflict: 0, errors: [] };
    for (let i = 0; i < items.length; i += 20) {
      const chunk = items.slice(i, i + 20);
      const sent = chunk.map(({ id, item }) => ({ id, payload: item.event }));
      try {
        const res = await sendEvents(planner.intervals.endpoint, chunk.map((c) => c.item));
        const c = applyResults(planner, sent, res?.results);
        total.sent += c.sent; total.failed += c.failed; total.conflict += c.conflict; total.errors.push(...c.errors);
      } catch (err) {
        sent.forEach(({ id, payload }) => recordFailed(planner, id, payload, err.message));
        total.failed += chunk.length; total.errors.push(err.message);
      }
    }
    items.forEach(({ id }) => ui.sending.delete(id));
    save();
    return total;
  }

  // Make a swipe delete final: remove it from Intervals if it was there.
  // Swipe right on a workout marks it done, with a few seconds to undo.
  function markDone(id) {
    const s = planner.sessions[id];
    if (!s || s.status === 'completed') return;
    clearTimeout(ui.doneUndo?.timer);
    ui.doneUndo = { id, status: s.status, result: clone(s.result), label: sessionTitle(s), timer: setTimeout(() => { ui.doneUndo = null; ctx.render(); }, 5000) };
    setStatus(planner, id, 'completed');
    commit();
  }
  const doneToast = () => (ui.doneUndo ? `<div class="undo-toast done-toast" role="status"><span>✓ ${esc(ui.doneUndo.label)} marked done</span><button type="button" data-action="pl-undo-done">Undo</button></div>` : '');

  function finishUndo() {
    const u = ui.undo; if (!u) return;
    clearTimeout(u.timer); ui.undo = null;
    if (u.pending.length && configured()) {
      processDeletes().then((r) => { notify(r.ok ? `${u.label} removed from Intervals.` : `${u.label} is still on Intervals (${r.error}). Use “Remove now” on Home to retry.`, r.ok ? 'ok' : 'warn'); ctx.render(); });
    }
  }

  async function processDeletes() {
    while (ui.deleting) await ui.deleting;
    ui.deleting = removePending();
    try { return await ui.deleting; } finally { ui.deleting = null; }
  }
  async function removePending() {
    // A swipe delete that can still be undone waits for its Undo to run out.
    const due = planner.pendingDeletes.filter((d) => !ui.undo?.pending.includes(d));
    if (!due.length) return { ok: true, count: 0 };
    const seen = new Map();
    for (const d of due) seen.set(d.externalId, { external_id: d.externalId, id: d.eventId || undefined });
    try {
      const res = await deleteEvents(planner.intervals.endpoint, [...seen.values()]);
      const done = new Set((res?.results || []).filter((r) => r.status === 'deleted').map((r) => r.external_id));
      planner.pendingDeletes = planner.pendingDeletes.filter((d) => !done.has(d.externalId));
      save();
      const failed = (res?.results || []).filter((r) => r.status !== 'deleted');
      return failed.length ? { ok: false, count: done.size, error: failed[0].error || 'Some removals failed' } : { ok: true, count: done.size };
    } catch (err) { return { ok: false, error: err.message }; }
  }

  // Bring Intervals in step with every move and skip: take away entries that no
  // longer belong and re-send moves that never got there. Runs on open, so
  // leftovers from earlier are cleaned up too.
  async function tidyIntervals({ report = false } = {}) {
    if (!configured() || ui.tidying) return;
    ui.tidying = true;
    try {
      const gone = queueStale(planner, today());
      const moved = movedUnsent(planner, today()).filter((s) => !ui.sending.has(s.id));
      if (!gone.length && !moved.length && !planner.pendingDeletes.length) return;
      save();
      const del = await processDeletes();
      const r = await sendSessions(moved);
      const bad = !del.ok || r.failed || r.conflict;
      const names = gone.map((s) => s.run.name).join(', ');
      const parts = [];
      if (gone.length && del.ok) parts.push(`${names} removed from Intervals.`);
      if (moved.length) parts.push(sendMessage(r));
      if (!del.ok) parts.push(`${names || 'A removed run'} is still on Intervals (${del.error}).`);
      if (parts.length && (report || (!bad && !ui.notice))) notify(parts.join(' '), bad ? 'warn' : 'ok');
    } finally { ui.tidying = false; ctx.render(); }
  }

  // Runs go to Intervals as soon as they're added or changed, when signed in.
  async function autoSend(id) {
    const s = id && planner.sessions[id];
    if (!s || s.type !== 'run' || !configured()) return;
    if (isStale(planner, s, today())) { await removeStale(); return; }
    if (s.status !== 'planned' || s.date < today() || syncStatus(planner, s) === 'sent') return;
    if (syncStatus(planner, s) === 'conflict') { notify(`${s.run.name} was changed in Intervals, so it wasn't updated there. Open it to choose.`, 'warn'); ctx.render(); return; }
    const r = await sendSessions([s]);
    notify(sendMessage(r, s.run.name), r.failed || r.conflict ? 'warn' : 'ok'); ctx.render();
  }

  // Take runs moved to a past day or skipped off Intervals. what: the start of the message.
  async function removeStale(what = '') {
    const names = queueStale(planner, today()).map((s) => s.run.name).join(', ');
    save();
    const r = await processDeletes();
    notify(`${what}${r.ok ? `${names} removed from Intervals.` : `${names} is still on Intervals (${r.error}). Use “Remove now” on Home to retry.`}`, r.ok ? 'ok' : 'warn');
    ctx.render();
    return r;
  }
  // Was this run on Intervals, so that a move has to be passed on?
  const onIntervals = (s) => s.type === 'run' && Boolean(s.sync?.sentHash || (s.sync?.removed && s.status === 'planned' && s.date >= today()));

  const sendMessage = (r, name) => {
    const parts = [];
    if (r.sent) parts.push(name && r.sent === 1 ? `${name} sent to Intervals` : `${r.sent} run${r.sent === 1 ? '' : 's'} sent to Intervals`);
    if (r.conflict) parts.push(`${r.conflict} changed in Intervals and left alone`);
    if (r.failed) parts.push(`${r.failed} failed: ${r.errors[0]}`);
    return `${parts.join('; ') || 'Nothing to send'}.${r.failed ? ' Your plan is saved; sending again is safe and will not create duplicates.' : ''}`;
  };

  const configured = () => Boolean(planner.intervals.endpoint && getPasscode());

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------
  function openBuilder({ workout, date, time = '', sessionId = null, favouriteId = null }) {
    ui.builder = { workout: cloneWorkout(workout), date, time, sessionId, favouriteId, returnView: ui.view, returnSheet: ui.sheet };
    ui.sheet = null; ui.notice = null; ui.menu = false;
    ui.view = 'builder';
    window.scrollTo?.(0, 0);
    ctx.render();
  }

  const runFor = (b) => (b.dataset.fav ? planner.favourites.find((f) => f.id === b.dataset.fav)?.run
    : b.dataset.kind === 'garmin-test' ? garminTestWorkout() : makeTemplate(b.dataset.kind, planner.paces));

  function moveStep(path, delta) {
    const { list, index } = stepAt(path);
    const j = index + delta;
    if (j < 0 || j >= list.length) return;
    [list[index], list[j]] = [list[j], list[index]];
    ctx.render();
  }

  const actions = {
    'pl-tab': (b) => {
      ui.swipeOpen = null; ui.statPick = {};
      ui.sheet = null; ui.notice = null; ui.conn = b.dataset.view === 'intervals' ? ui.conn : null;
      let view = b.dataset.view;
      if (view === 'workouts') view = ui.workoutsSub || 'runs';
      if (view === 'runs' || view === 'strength' || view === 'rides') ui.workoutsSub = view;
      if (view === 'strength') { ctx.showStrength(); return; }
      ui.view = view; ctx.setView('planner'); window.scrollTo?.(0, 0); ctx.render();
      if (view === 'rides') { pullActivities(); backfillRides(); }
    },
    'pl-dismiss': () => { ui.notice = null; ctx.render(); },
    'pl-plan-hint': () => { ui.planHint = !ui.planHint; ctx.render(); },
    'pl-week-menu': () => { ui.weekMenu = !ui.weekMenu; ctx.render(); },
    'pl-tot-mode': (el) => { ui.totMode = el.dataset.mode === 'month' ? 'month' : 'week'; ctx.render(); },
    'pl-week': (b) => {
      const d = Number(b.dataset.delta);
      const next = d === 0 ? weekStartOf(today()) : addDays(ui.weekStart, d);
      ui.slide = next > ui.weekStart ? 'next' : next < ui.weekStart ? 'prev' : null;
      ui.weekStart = next;
      ui.notice = null; ctx.render(); ui.slide = null;
    },
    'pl-goto-day': (b) => { const d = b.dataset.date; ui.weekStart = weekStartOf(d); ui.selectedDate = d; ui.notice = null; ui.view = 'week'; window.scrollTo?.(0, 0); ctx.render(); },
    'pl-runs-mode': (b) => { ui.runsMode = b.dataset.mode; if (ui.runsMode === 'history') { pullActivities(); backfillHistory(); } ctx.render(); },
    'pl-hist-month': (b) => { const m = b.dataset.m; if (ui.histOpen.has(m)) ui.histOpen.delete(m); else ui.histOpen.add(m); ctx.render(); },
    'pl-hist-open': (b) => { ui.menu = false; ui.actTab = 'overview'; ui.lapFilter = 'all'; ui.lapOpen = new Set(); ui.sheet = { kind: 'history', act: b.dataset.act }; ctx.render(); },
    'pl-hist-retry': () => { ui.backfill = null; backfillHistory(); ctx.render(); },
    'pl-ride-open': (b) => { ui.menu = false; ui.swipeOpen = null; ui.sheet = { kind: 'ride', ride: b.dataset.ride, back: ui.sheet || null }; ctx.render(); },
    'pl-ride-hide': (b) => {
      const id = String(b.dataset.ride);
      planner.ignoredActivities = [...new Set([...(planner.ignoredActivities || []), id])];
      rides = removeRide(rides, id); saveRides();
      ui.sheet = null; notify('Ride hidden. It won\'t come back from Intervals.'); commit();
    },
    'pl-ride-month': (b) => { const m = b.dataset.m; if (ui.rideOpen.has(m)) ui.rideOpen.delete(m); else ui.rideOpen.add(m); ctx.render(); },
    'pl-ride-retry': () => { ui.rideFill = null; backfillRides(); ctx.render(); },
    'pl-act-tab': (b) => { ui.actTab = b.dataset.tab; ctx.render(); },
    'pl-stat-tab': (b) => { ui.statTab = b.dataset.tab; ui.statPick = {}; ctx.render(); },
    'pl-stat-metric': (b) => { ui.statMetric = { ...(ui.statMetric || {}), [b.dataset.chart]: b.dataset.metric }; ctx.render(); },
    'pl-open-recovery': (b) => { if (b.dataset.key) ui.recKey = b.dataset.key; ui.view = 'overview'; ui.statTab = 'recovery'; ui.statPick = {}; ui.sheet = null; ctx.setView('planner'); window.scrollTo?.(0, 0); ctx.render(); },
    'pl-rec-key': (b) => { ui.recKey = b.dataset.key; ui.statPick = {}; ctx.render(); },
    'pl-rec-days': (b) => { ui.recDays = Number(b.dataset.days); ui.statPick = {}; ctx.render(); },
    'pl-stat-pick': (b) => { ui.statPick = { ...(ui.statPick || {}), [b.dataset.chart]: Number(b.dataset.i) }; ctx.render(); },
    'pl-lap-filter': (b) => { ui.lapFilter = b.dataset.f; ctx.render(); },
    'pl-lap-fold': (b) => { const i = Number(b.dataset.i); if (ui.lapOpen.has(i)) ui.lapOpen.delete(i); else ui.lapOpen.add(i); ctx.render(); },
    'pl-retry-trace': (b) => { loadStreams(b.dataset.act); },
    'pl-ov-mode': (b) => { ui.ovMode = b.dataset.mode; ctx.render(); },
    'pl-cal-month': (b) => { ui.calMonth = shiftMonth(ui.calMonth || today().slice(0, 7), Number(b.dataset.step)); ctx.render(); },
    'pl-more-weeks': () => { ui.overviewWeeks = Math.min(52, (ui.overviewWeeks || 6) + 4); ctx.render(); },
    'pl-select-day': (b) => { ui.selectedDate = b.dataset.date; ui.notice = null; ctx.render(); },
    'pl-check': (b) => {
      const s = planner.sessions[b.dataset.id];
      if (!s) return;
      if (s.status === 'completed') { ui.confirmRemove = null; ui.sheet = { kind: 'session', id: s.id }; ctx.render(); return; }
      if (s.type === 'run') { ui.sheet = { kind: 'feedback', id: s.id }; ctx.render(); return; }
      setStatus(planner, s.id, 'completed'); commit();
    },
    'pl-add': (b) => { ui.sheet = { kind: 'add', date: b.dataset.date }; ctx.render(); },
    'pl-swipe-del': (b) => {
      const s = planner.sessions[b.dataset.id];
      if (!s) return;
      finishUndo(); // a previous delete is now final
      const copy = clone(s); const before = planner.pendingDeletes.length;
      removeSession(planner, s.id);
      ui.swipeOpen = null;
      const added = planner.pendingDeletes.slice(before);
      // Intervals is only touched once Undo has had its chance.
      ui.undo = { session: copy, pending: added, label: sessionTitle(copy), timer: setTimeout(() => { finishUndo(); ctx.render(); }, 5000) };
      commit();
    },
    'pl-undo-done': () => {
      const u = ui.doneUndo; if (!u) return;
      clearTimeout(u.timer); ui.doneUndo = null;
      const s = planner.sessions[u.id];
      if (s) { s.status = u.status; s.result = u.result; }
      commit();
    },
    'pl-undo-delete': () => {
      const u = ui.undo; if (!u) return;
      clearTimeout(u.timer); ui.undo = null;
      planner.sessions[u.session.id] = u.session;
      planner.pendingDeletes = planner.pendingDeletes.filter((d) => !u.pending.includes(d));
      commit();
    },
    'pl-open': (b) => {
      if (ui.swipeOpen) { const same = ui.swipeOpen === b.dataset.id; ui.swipeOpen = null; if (same) { ctx.render(); return; } }
      ui.menu = false; ui.confirmRemove = null; ui.actTab = 'overview'; ui.lapFilter = 'all'; ui.lapOpen = new Set(); ui.sheet = { kind: 'session', id: b.dataset.id }; ctx.render(); },
    'pl-sheet': (b) => {
      ui.menu = false; openOver({ kind: b.dataset.kind, id: b.dataset.id }); ctx.render();
      if (b.dataset.kind === 'rename') { const el = document.querySelector('[data-rename-input]'); el?.focus(); el?.select(); }
    },
    'pl-close-sheet': () => {
      if (ui.menu) { ui.menu = false; ui.confirmRemove = null; ctx.render(); return; } // close the ⋯ menu first
      ui.sheet = ui.sheet?.back || null; ui.confirmRemove = null;
      if (ui.sheet?.kind !== 'step') ui.se = null;
      ctx.render();
    },
    'pl-menu': () => { ui.menu = !ui.menu; ui.confirmRemove = null; ctx.render(); },
    'pl-new-run': (b) => {
      const date = b.dataset.date;
      const a = availabilityFor(planner, date);
      const used = sessionsOn(planner, date).reduce((sum, s) => sum + sessionMinutes(planner, s), 0);
      if (!b.dataset.fav && TEMPLATE_IDS.includes(b.dataset.kind) && b.dataset.kind !== 'custom') {
        const t = workoutTotals(makeTemplate(b.dataset.kind, planner.paces), easyPace());
        const free = a.available && a.minutes != null ? a.minutes - used : 0;
        const minutes = free >= 15 && t.minutes > free ? Math.floor(free / 5) * 5 : t.minutes;
        ui.quick = { kind: b.dataset.kind, date: date < today() ? today() : date, by: 'time', minutes, km: Math.max(1, Math.round(t.km * 2) / 2), noPace: Boolean(planner.prefs.noPace?.[b.dataset.kind]) };
        openOver({ kind: 'quick' }); ctx.render(); return;
      }
      let run = runFor(b);
      if (!run) return;
      const free = a.available && a.minutes != null ? a.minutes - used : 0;
      if (!b.dataset.fav && b.dataset.kind !== 'garmin-test' && free >= 15 && workoutTotals(run, easyPace()).minutes > free) run = fitToMinutes(run, free, easyPace());
      openBuilder({ workout: run, date });
    },
    'pl-quick-date': (b) => { ui.quick.date = b.dataset.date; ctx.render(); },
    'pl-quick-by': (b) => {
      const q = ui.quick; if (q.by === b.dataset.by) return;
      const t = workoutTotals(quickWorkout(), easyPace());
      if (b.dataset.by === 'distance') q.km = Math.max(1, Math.round(t.km * 2) / 2); else q.minutes = Math.max(10, Math.round(t.minutes / 5) * 5);
      q.by = b.dataset.by; ctx.render();
    },
    'pl-quick-step': (b) => {
      const q = ui.quick; const d = Number(b.dataset.delta);
      if (q.by === 'distance') q.km = Math.min(60, Math.max(1, Math.round((q.km + d) * 2) / 2));
      else q.minutes = Math.min(300, Math.max(10, q.minutes + d));
      ctx.render();
    },
    'pl-quick-edit': () => { const w = quickWorkout(); const date = ui.quick.date; openBuilder({ workout: w, date }); },
    'pl-quick-add': async (b) => {
      const w = quickWorkout(); const date = ui.quick.date;
      const s = addSession(planner, { date, type: 'run', run: w });
      ui.sheet = null; ui.quick = null;
      ui.weekStart = weekStartOf(date); ui.selectedDate = date; ui.view = 'week'; ctx.setView('planner');
      const when = formatDay(date, { weekday: 'long', day: 'numeric', month: 'short' });
      if (!configured()) { notify(`${w.name} added to ${when}. Sign in on the Settings tab to send it to Intervals.`, 'warn'); commit(); return; }
      save(); notify(`${w.name} added to ${when}. Sending…`); ctx.render();
      const r = await sendSessions([planner.sessions[s.id]]);
      notify(sendMessage(r, w.name), r.failed || r.conflict ? 'warn' : 'ok'); ctx.render();
    },
    'pl-import-open': () => {
      ui.weekMenu = false;
      ui.imp = ui.imp || { text: '', result: null, error: null, skip: [], replace: true };
      openOver({ kind: 'import' }); ctx.render();
    },
    'pl-import-copy': async () => {
      try { await navigator.clipboard.writeText(importPrompt()); ui.imp.copied = true; } catch { notify('Copy failed. Open "Show the prompt" and copy it by hand.', 'warn'); }
      ctx.render();
    },
    'pl-notes-toggle': (b) => { ui.notesOpen = ui.notesOpen === b.dataset.key ? null : b.dataset.key; ctx.render(); },
    'pl-import-check': () => { importCheck(); ctx.render(); },
    'pl-import-toggle': (b) => {
      const k = Number(b.dataset.key); const sk = ui.imp.skip;
      ui.imp.skip = sk.includes(k) ? sk.filter((x) => x !== k) : [...sk, k]; ctx.render();
    },
    'pl-import-add': async () => {
      const ready = importReady();
      if (!ready.length) return;
      const old = ui.imp.replace ? importOverlap().sessions : [];
      const removedFromIntervals = planner.pendingDeletes.length;
      for (const x of old) removeSession(planner, x.id);
      const toRemove = planner.pendingDeletes.length > removedFromIntervals;
      const added = ready.map((i) => (i.type === 'run'
        ? addSession(planner, { date: i.date, type: 'run', run: i.run })
        : importStrength(i)));
      const runs = added.filter((x) => x.type === 'run' && x.date >= today());
      ui.selectedDate = ready.map((i) => i.date).sort()[0]; ui.weekStart = weekStartOf(ui.selectedDate);
      ui.imp = null; ui.sheet = null; ui.view = 'week'; ctx.setView('planner');
      const what = `${added.length} session${added.length === 1 ? '' : 's'} added${old.length ? `, ${old.length} replaced` : ''}`;
      if (!configured()) { notify(runs.length ? `${what}. Sign in on Settings to send the runs to Intervals.` : `${what}.`, runs.length ? 'warn' : 'ok'); commit(); return; }
      if (!runs.length && !toRemove) { notify(`${what}.`); commit(); return; }
      save(); notify(`${what}. Updating Intervals…`); ctx.render();
      const del = toRemove ? await processDeletes() : { ok: true };
      const r = runs.length ? await sendSessions(runs.map((x) => planner.sessions[x.id])) : null;
      const delMsg = del.ok ? '' : ` Old runs are still on Intervals (${del.error}); use “Remove now” on Home.`;
      notify(`${what}.${r ? ` ${sendMessage(r)}` : ' Old runs removed from Intervals.'}${delMsg}`, !del.ok || r?.failed || r?.conflict ? 'warn' : 'ok'); ctx.render();
    },
    'pl-se-open': (b) => {
      const s = planner.sessions[b.dataset.id];
      if (!s) return;
      ui.menu = false;
      const step = clone(s.run.steps[Number(b.dataset.path)]);
      const canNoPace = NO_PACE_KINDS.includes(s.run.kind);
      // "No pace target": for the whole run on easy, recovery and long runs
      // (from the Run step), and for a warm-up or cool-down on its own.
      const mode = canNoPace && step.type === 'run' ? 'run' : ['warmup', 'cooldown'].includes(step.type) ? 'step' : null;
      ui.se = {
        id: s.id, path: Number(b.dataset.path), step, mode,
        noPace: mode === 'run' ? !hasPaceTarget(s.run) : mode === 'step' ? !step.pace : false,
        lastPace: step.pace || (mode === 'step' ? planner.paces.easy : planner.paces[s.run.kind]) || null,
      };
      openOver({ kind: 'step', id: s.id }); ctx.render();
    },
    'pl-se-by': (b) => {
      const top = ui.se?.step; if (!top) return;
      const st = b.dataset.child === '' ? top : top.steps[Number(b.dataset.child)];
      if (!st) return;
      st.measure = switchMeasure(st, b.dataset.by); ctx.render();
    },
    'pl-se-save': () => {
      const se = ui.se; const s = planner.sessions[se.id];
      if (!s) return;
      let run = clone(s.run); run.steps[se.path] = se.step;
      if (se.mode === 'run') run = se.noPace ? withoutPace(run) : hasPaceTarget(run) ? run : withPace(run, planner.paces);
      const problems = validateWorkout(run);
      if (problems.length) { notify(problems[0], 'warn'); ctx.render(); return; }
      updateSession(planner, s.id, { run });
      ui.se = null; backToSession(s.id);
      commit();
      autoSend(s.id);
    },
    'pl-new-strength': (b) => {
      const w = workoutById(b.dataset.workout);
      if (!w) return;
      const s = addStrength(b.dataset.date, w);
      ui.sheet = null; notify(`${w.name} added to ${formatDay(s.date)}.`); commit();
    },
    'pl-change-workout': (b) => {
      const s = planner.sessions[b.dataset.id]; const w = workoutById(b.dataset.workout);
      if (!s || !w) return;
      updateSession(planner, s.id, { strength: { session: 'C', custom: customCopy(w), workoutId: w.id } });
      ui.sheet = ui.sheet?.back || null; notify(`Changed to ${w.name}.`); commit();
    },
    'pl-edit-run': (b) => { const s = planner.sessions[b.dataset.id]; openBuilder({ workout: s.run, date: s.date, time: s.time, sessionId: s.id }); },
    'pl-move-to': (b) => {
      const s = moveSession(planner, b.dataset.id, b.dataset.date);
      ui.selectedDate = s.date; if (!weekDates(ui.weekStart).includes(s.date)) ui.weekStart = weekStartOf(s.date);
      const sent = onIntervals(s);
      ui.sheet = null; notify(`Moved to ${formatDay(s.date, { weekday: 'long', day: 'numeric', month: 'short' })}.${sent && !configured() ? ' Send again to update Intervals.' : sent ? ' Updating Intervals…' : ''}`);
      commit();
      if (sent) autoSend(s.id);
    },
    'pl-duplicate-to': (b) => {
      const s = duplicateSession(planner, b.dataset.id, b.dataset.date);
      ui.sheet = null; notify(`Copied to ${formatDay(s.date, { weekday: 'long', day: 'numeric', month: 'short' })}.`); commit();
    },
    'pl-rename-save': (b) => {
      const s = planner.sessions[b.dataset.id];
      const name = (document.querySelector('[data-rename-input]')?.value || '').trim().slice(0, 80);
      if (!s || s.type !== 'run' || !name) { notify('Give the run a name.', 'warn'); return; }
      if (name !== s.run.name) updateSession(planner, s.id, { run: { ...s.run, name } });
      backToSession(s.id); commit();
      autoSend(s.id);
    },
    'pl-shorten-to': (b) => { shortenRun(planner, b.dataset.id, Number(b.dataset.min)); backToSession(b.dataset.id); commit(); },
    'pl-shorten-custom': (b) => {
      const v = Number(document.querySelector('[data-shorten-min]')?.value);
      if (v >= 10) { shortenRun(planner, b.dataset.id, v); backToSession(b.dataset.id); commit(); }
    },
    'pl-swap-to': (b) => {
      const s = planner.sessions[b.dataset.id];
      const minutes = sessionMinutes(planner, s);
      let run = runFor(b);
      if (!b.dataset.fav) run = applyPacePref(fitToMinutes(run, minutes, easyPace()), planner.prefs);
      updateSession(planner, s.id, { run: cloneWorkout(run) });
      backToSession(s.id); commit();
    },
    'pl-tidy': () => tidyIntervals({ report: true }),
    'pl-pull-runs': () => { pullActivities({ force: true }); ctx.render(); },
    'pl-pin': (b) => { const s = planner.sessions[b.dataset.id]; updateSession(planner, s.id, { pinned: !s.pinned }); ui.menu = false; commit(); },
    'pl-link-to': async (b) => {
      const from = planner.sessions[b.dataset.id];
      const restore = from && !from.unplanned ? from.id : null;
      const r = moveActivity(planner, b.dataset.id, b.dataset.to);
      if (!r) { notify('Could not link that run.', 'warn'); ctx.render(); return; }
      const t = r.session;
      ui.menu = false; ui.actTab = 'overview'; ui.selectedDate = t.date;
      if (!weekDates(ui.weekStart).includes(t.date)) ui.weekStart = weekStartOf(t.date);
      ui.sheet = { kind: 'session', id: t.id };
      const moved = t.result.plannedDate ? ` Moved from ${formatDay(t.result.plannedDate, { weekday: 'long' })}.` : '';
      notify(`Linked to ${t.run.name}.${moved}`);
      commit();
      if (restore) autoSend(restore);
      if (r.removedEvent && configured()) {
        const d = await processDeletes();
        notify(d.ok ? `Linked to ${t.run.name}.${moved} Planned workout removed from Intervals.` : `Linked to ${t.run.name}. The planned workout is still on Intervals (${d.error}). Use “Remove now” on Home to retry.`, d.ok ? 'ok' : 'warn');
        ctx.render();
      }
    },
    'pl-unlink': (b) => {
      const s = planner.sessions[b.dataset.id];
      const u = unlinkActivity(planner, b.dataset.id);
      if (!u) return;
      ui.menu = false; ui.sheet = { kind: 'session', id: u.id };
      notify(`Unlinked. ${s.run.name} is back to planned on ${formatDay(s.date, { weekday: 'long' })}.`);
      commit();
      autoSend(s.id);
    },
    'pl-status': (b) => {
      const s = setStatus(planner, b.dataset.id, b.dataset.status);
      ui.menu = false; commit();
      // Skipped: off Intervals and the watch. Back to planned: sent again if it was taken off.
      if (s && (s.status === 'skipped' || (s.status === 'planned' && s.sync?.removed))) autoSend(s.id);
    },
    'pl-feedback-save': (b) => {
      const val = (k) => document.querySelector(`[data-fb="${k}"]`)?.value ?? '';
      const num = (v) => (v === '' ? null : Number(v));
      setStatus(planner, b.dataset.id, 'completed', { minutes: num(val('minutes')), km: num(val('km')), effort: num(val('effort')), feel: val('feel') || null, note: val('note').trim().slice(0, 500) });
      backToSession(b.dataset.id); commit();
    },
    'pl-remove': async (b) => {
      if (ui.confirmRemove !== b.dataset.id) { ui.confirmRemove = b.dataset.id; ctx.render(); return; }
      const s = planner.sessions[b.dataset.id];
      const wasSent = s?.type === 'run' && s.sync?.sentHash;
      removeSession(planner, b.dataset.id);
      ui.sheet = null; ui.confirmRemove = null; ui.menu = false;
      save();
      if (wasSent && configured()) {
        notify('Removed. Removing it from Intervals…'); ctx.render();
        const r = await processDeletes();
        notify(r.ok ? 'Removed from your plan and from Intervals.' : `Removed from your plan. Intervals still has it (${r.error}). Use “Remove now” to retry.`, r.ok ? 'ok' : 'warn');
      } else notify(wasSent ? 'Removed. It will be removed from Intervals once the proxy is set up.' : 'Removed from your plan.');
      ctx.render();
    },
    'pl-start-strength': (b) => {
      const s = planner.sessions[b.dataset.id];
      ui.sheet = null;
      ctx.startStrength(strengthKey(s), s.strength.programWeek, s.id);
    },
    'pl-export-run': async (b) => {
      const s = b.dataset.hist ? historySession(b.dataset.hist) : planner.sessions[b.dataset.id];
      const act = s?.result?.activity;
      if (!act) return;
      const pts = ui.streams.get(act.id);
      const text = runReport({ session: s, act, points: Array.isArray(pts) ? pts : null, extra: ui.streamExtra.get(act.id) || {}, planner, today: today() });
      // iPhone share sheet (Claude, ChatGPT, Mail, Notes, Copy…); copy to clipboard where there's none.
      if (navigator.share) {
        try { await navigator.share({ title: `Run ${act.date}`, text }); return; } catch (err) { if (err?.name === 'AbortError') return; }
      }
      try { await navigator.clipboard.writeText(text); notify('Run summary copied. Paste it into any chat or email.'); } catch { notify('Export failed. Try again.', 'warn'); }
      ctx.render();
    },
    'pl-copy': async (b) => {
      const s = planner.sessions[b.dataset.id];
      try { await navigator.clipboard.writeText(intervalsText(s.run)); notify('Workout text copied.'); } catch { notify('Copy failed. Select the text and copy it by hand.', 'warn'); }
      ctx.render();
    },
    'pl-send-one': async (b) => {
      const s = planner.sessions[b.dataset.id];
      if (!configured()) { ui.sheet = null; notify('Set up the Intervals connection first.', 'warn'); ui.view = 'intervals'; ctx.render(); return; }
      const r = await sendSessions([s]);
      notify(sendMessage(r, s.run.name), r.failed || r.conflict ? 'warn' : 'ok');
      ctx.render();
    },
    'pl-send-force': async (b) => {
      const s = planner.sessions[b.dataset.id];
      if (!configured()) return;
      const r = await sendSessions([s], true);
      notify(sendMessage(r, s.run.name), r.failed ? 'warn' : 'ok');
      ctx.render();
    },
    'pl-send-week': () => {
      if (!configured()) { notify('Set up the Intervals connection first.', 'warn'); ui.view = 'intervals'; ctx.render(); return; }
      ui.sheet = { kind: 'send-week' }; ctx.render();
    },
    'pl-send-week-confirm': async () => {
      ui.sheet = null;
      const list = runsToSend(planner, ui.weekStart, today());
      const del = await processDeletes();
      const r = await sendSessions(list);
      let msg = sendMessage(r);
      if (!del.ok) msg += ` Removals still waiting: ${del.error}.`;
      else if (del.count) msg += ` ${del.count} removed from Intervals.`;
      notify(msg, r.failed || r.conflict || !del.ok ? 'warn' : 'ok');
      ctx.render();
    },
    'pl-retry-deletes': async () => {
      if (!configured()) { notify('Set up the Intervals proxy first.', 'warn'); ctx.render(); return; }
      const r = await processDeletes();
      notify(r.ok ? 'Removed from Intervals.' : `Could not remove: ${r.error}`, r.ok ? 'ok' : 'warn'); ctx.render();
    },
    'pl-test-conn': async () => {
      const input = document.querySelector('[data-int="passcode"]');
      if (input && input.value && !/^•+$/.test(input.value)) setPasscode(input.value.trim());
      const ep = document.querySelector('[data-int="endpoint"]')?.value.trim();
      if (ep !== undefined) { planner.intervals.endpoint = ep || DEFAULT_PROXY; save(); }
      ui.conn = { ok: true, text: 'Testing…' }; ctx.render();
      try {
        const r = await testConnection(planner.intervals.endpoint);
        const stale = !(Number(r?.version) >= WORKER_NEEDED);
        ui.conn = { ok: !stale, text: `Connected to Intervals.icu${r?.athlete?.name ? ` as ${r.athlete.name}` : ''}.${stale ? ' ' + STALE_WORKER : ' Proxy code is up to date.'}` };
        ctx.syncNow?.().then(() => ctx.render());
      } catch (err) { ui.conn = { ok: false, text: err.message }; }
      ctx.render();
    },
    'pl-check-update': async () => {
      notify('Checking for updates…'); ctx.render();
      try {
        const reg = await navigator.serviceWorker?.getRegistration();
        await reg?.update();
        if (reg?.installing || reg?.waiting) { notify('Update found. Reloading…'); ctx.render(); return; }
      } catch { /* offline */ }
      window.location.reload();
    },
    'pl-sync-now': async () => { await ctx.syncNow?.(); ctx.render(); },
    // Home sync circle: app update, backup sync and a fresh Intervals check, all at once.
    'pl-sync-all': async () => {
      if (ui.syncingAll) return;
      ui.syncingAll = true; ctx.render();
      const started = Date.now();
      let update = false;
      let backup = 'off';
      let pull = null;
      try {
        const reg = await navigator.serviceWorker?.getRegistration?.();
        await reg?.update();
        update = Boolean(reg?.installing || reg?.waiting);
      } catch { /* offline or no service worker */ }
      try { backup = await ctx.syncNow?.() ?? 'off'; } catch { backup = 'error'; }
      if (configured()) {
        for (let i = 0; ui.pulling && i < 100; i++) await new Promise((r) => setTimeout(r, 200));
        pull = await pullActivities({ force: true, report: false });
        if (['pushed', 'unchanged'].includes(backup)) await tidyIntervals();
      }
      // Keep the spin visible for a moment so a quick sync still reads as done.
      const wait = 700 - (Date.now() - started);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      ui.syncingAll = false;
      if (update) notify('New version found. Reloading…');
      else if (pull?.error) notify(`Couldn't reach Intervals: ${pull.error}`, 'warn');
      else if (backup === 'error') notify(`Backup didn't sync: ${ctx.syncStatus?.()?.error || 'offline'}`, 'warn');
      else if (!pull?.told) {
        const parts = ['App up to date'];
        if (backup !== 'off') parts.push('backup synced');
        if (pull) parts.push('no new activities');
        notify(`${parts.join(', ')}.`);
        // A plain all-clear clears itself so it doesn't push Home down.
        const shown = ui.notice;
        setTimeout(() => { if (ui.notice === shown) { ui.notice = null; ctx.render(); } }, 3500);
      }
      ctx.render();
    },
    'pl-forget-pass': () => { setPasscode(''); ui.conn = null; ctx.render(); },
    'pl-builder-cancel': () => { ui.view = ui.builder?.returnView || 'week'; ui.sheet = ui.builder?.returnSheet || null; ui.builder = null; ctx.render(); },
    'pl-builder-fit': () => {
      const v = Number(document.querySelector('[data-builder="fit"]')?.value);
      if (v >= 10) { ui.builder.workout = fitToMinutes(ui.builder.workout, v, easyPace()); ctx.render(); }
    },
    'pl-step-add': (b) => {
      const w = ui.builder.workout;
      const type = b.dataset.type;
      const paceFor = type === 'run' ? (b.dataset.path !== undefined ? planner.paces.interval : planner.paces.easy) : null;
      const step = type === 'repeat'
        ? repeat(4, 'Main set', [timeStep('run', 'Run', 120, planner.paces.interval ? { ...planner.paces.interval } : null), timeStep('rest', 'Rest', 90, null)])
        : timeStep(type, { rest: 'Rest', recovery: 'Recovery jog', warmup: 'Easy jog', cooldown: 'Easy jog' }[type] || 'Run', type === 'rest' || type === 'recovery' ? 90 : type === 'run' ? 300 : 600, paceFor ? { ...paceFor } : null);
      if (b.dataset.path !== undefined) w.steps[Number(b.dataset.path)].steps.push(step);
      else if (type === 'warmup') w.steps.unshift(step);
      else if (type === 'cooldown') w.steps.push(step);
      else {
        const cd = w.steps.findIndex((s) => s.type === 'cooldown');
        w.steps.splice(cd === -1 ? w.steps.length : cd, 0, step);
      }
      ctx.render();
    },
    'pl-step-del': (b) => { const { list, index } = stepAt(b.dataset.path); list.splice(index, 1); ctx.render(); },
    'pl-step-up': (b) => moveStep(b.dataset.path, -1),
    'pl-step-down': (b) => moveStep(b.dataset.path, 1),
    'pl-builder-save': () => {
      const b = ui.builder;
      const problems = validateWorkout(b.workout);
      if (problems.length) { notify(problems[0], 'warn'); ctx.render(); return; }
      let savedId = b.sessionId;
      if (b.sessionId && planner.sessions[b.sessionId]) {
        updateSession(planner, b.sessionId, { run: b.workout, date: b.date, time: b.time });
        notify(`${b.workout.name} updated.`);
      } else {
        savedId = addSession(planner, { date: b.date, time: b.time, type: 'run', run: b.workout }).id;
        notify(`${b.workout.name} added to ${formatDay(b.date, { weekday: 'long', day: 'numeric', month: 'short' })}.`);
      }
      if (b.sessionId && b.returnSheet?.kind === 'session') {
        // Edited from a workout pop-up: go back to it.
        ui.view = b.returnView; ui.sheet = b.returnSheet;
      } else {
        ui.weekStart = weekStartOf(b.date); ui.selectedDate = b.date; ui.view = 'week'; ui.sheet = null;
      }
      ui.builder = null; commit();
      autoSend(savedId);
    },
    'pl-builder-fav': () => {
      const w = ui.builder.workout;
      if (validateWorkout(w).length) { notify(validateWorkout(w)[0], 'warn'); ctx.render(); return; }
      planner.favourites.push({ id: `fav-${Date.now().toString(36)}`, run: cloneWorkout(w) });
      notify(`${w.name} saved to favourites.`); commit();
    },
    'pl-builder-save-fav': () => {
      const b = ui.builder; const f = planner.favourites.find((x) => x.id === b.favouriteId);
      if (validateWorkout(b.workout).length) { notify(validateWorkout(b.workout)[0], 'warn'); ctx.render(); return; }
      if (f) f.run = cloneWorkout(b.workout);
      ui.view = 'runs'; ui.builder = null; notify('Favourite saved.'); commit();
    },
    'pl-fav-edit': (b) => { const f = planner.favourites.find((x) => x.id === b.dataset.fav); openBuilder({ workout: f.run, date: today(), favouriteId: f.id }); },
    'pl-fav-del': (b) => {
      if (ui.confirmFav !== b.dataset.fav) { ui.confirmFav = b.dataset.fav; ctx.render(); return; }
      planner.favourites = planner.favourites.filter((f) => f.id !== b.dataset.fav); ui.confirmFav = null; commit();
    },
    // Suggest
    'pl-suggest-open': () => { ui.weekMenu = false;
      ui.suggestOpts = { runs: planner.prefs.runs, strength: planner.prefs.strength, longRunDay: planner.prefs.longRunDay, focus: planner.prefs.focus || (planner.goal?.distance ? { 5: '5k', 10: '10k', 21.1: 'half', 42.2: 'marathon' }[planner.goal.distance] || 'general' : 'general'), include: [], replaceIds: [] };
      ui.suggestion = null;
      actions['pl-times-edit']();
    },
    // Time per day for this week: starts from what was given for this week, else 1 h.
    'pl-times-edit': () => {
      ui.wt = {};
      for (const d of weekDates(ui.weekStart)) { const a = availabilityFor(planner, d); ui.wt[d] = !a.available ? 0 : (a.minutes ?? UNSET_MINUTES); }
      ui.sheet = { kind: 'times' }; ctx.render();
    },
    'pl-times-go': () => {
      for (const d of weekDates(ui.weekStart)) {
        if (d < today() || ui.wt[d] == null) continue;
        setDayOverride(planner, d, { available: ui.wt[d] > 0, minutes: ui.wt[d] });
      }
      save();
      ui.sheet = null; ui.view = 'suggest'; window.scrollTo?.(0, 0);
      actions['pl-suggest-run']();
    },
    'pl-suggest-run': () => {
      ui.suggestion = suggestWeek(planner, ui.weekStart, { ...ui.suggestOpts, today: today(), programWeek: ctx.strengthWeek() });
      ctx.render(); window.scrollTo?.(0, 0);
    },
    'pl-suggest-adjust': (b) => {
      ui.suggestOpts[b.dataset.key] = Number(b.dataset.value);
      actions['pl-suggest-run']();
    },
    'pl-suggest-accept': () => {
      const added = acceptSuggestion(planner, ui.weekStart, ui.suggestion);
      const removed = ui.suggestion.replace.length;
      ui.suggestion = null; ui.view = 'week';
      notify(`${added.length} session${added.length === 1 ? '' : 's'} added${removed ? `, ${removed} replaced` : ''}. Edit anything, then send your runs when ready.`);
      commit(); window.scrollTo?.(0, 0);
      if (planner.pendingDeletes.length && configured()) processDeletes().then(() => ctx.render());
    },
  };

  // Inputs that should not re-render on every keystroke.
  function onInput(e) {
    const t = e.target;
    if (t.dataset.importText !== undefined && ui.imp) { ui.imp.text = t.value; return true; }
    if (ui.view === 'builder' && ui.builder) {
      if (t.dataset.builder === 'name') { ui.builder.workout.name = t.value; refreshPreview(); return true; }
      if (t.dataset.builder === 'notes') { ui.builder.workout.notes = t.value; refreshPreview(); return true; }
      const holder = t.closest('[data-step-path]');
      if (holder && t.dataset.stepField) {
        const { step } = stepAt(holder.dataset.stepPath);
        const f = t.dataset.stepField;
        if (f === 'label') step.label = t.value;
        else if (f === 'seconds') { const v = parseDur(t.value); if (v > 0) step.measure.seconds = v; }
        else if (f === 'min' || f === 'sec') {
          const row = t.closest('.step-edit-row');
          const v = Number(row.querySelector('[data-step-field="min"]').value) * 60 + Number(row.querySelector('[data-step-field="sec"]').value);
          if (v > 0) step.measure.seconds = v;
        }
        else if (f === 'km') { const v = Number(t.value); if (v > 0) step.measure.km = v; }
        else if (f === 'reps') { const v = Math.round(Number(t.value)); if (v >= 1 && v <= 50) step.reps = v; }
        else if (f === 'slow' || f === 'fast') {
          const row = holder.querySelector(':scope > .step-edit-row [data-step-field="slow"]')?.closest('.step-edit-row');
          const slow = parsePace(row?.querySelector('[data-step-field="slow"]')?.value);
          const fast = parsePace(row?.querySelector('[data-step-field="fast"]')?.value);
          const blank = !row?.querySelector('[data-step-field="slow"]')?.value.trim() && !row?.querySelector('[data-step-field="fast"]')?.value.trim();
          if (blank) step.pace = null;
          else if (slow && fast) step.pace = { slow: Math.max(slow, fast), fast: Math.min(slow, fast) };
          else if (slow || fast) step.pace = { slow: slow || fast, fast: slow || fast };
        }
        refreshPreview();
        return true;
      }
    }
    return false;
  }

  function onChange(e) {
    const t = e.target;
    if (t.dataset.seNopace !== undefined && ui.se) {
      const se = ui.se;
      se.noPace = t.checked;
      if (t.checked) { if (se.step.pace) se.lastPace = se.step.pace; se.step.pace = null; }
      else se.step.pace = se.lastPace ? { ...se.lastPace } : null;
      setTimeout(() => { if (ui.sheet?.kind === 'step') ctx.render(); }, 0); return true;
    }
    if (t.dataset.se && ui.se) {
      const f = t.dataset.se; const top = ui.se.step;
      const st = t.dataset.seChild === '' || t.dataset.seChild == null ? top : top.steps[Number(t.dataset.seChild)];
      const row = t.closest('.se-row');
      const val = (n) => row.querySelector(`[data-se="${n}"]`)?.value;
      if (f === 'reps') top.reps = Number(t.value);
      else if (f === 'min' || f === 'sec') { const v = Number(val('min')) * 60 + Number(val('sec')); if (v > 0) st.measure.seconds = v; }
      else if (f === 'km') st.measure.km = Number(t.value);
      else if (f === 'slow' || f === 'fast') {
        const a = parsePace(val('slow')); const b = parsePace(val('fast'));
        st.pace = a || b ? { slow: Math.max(a || b, b || a), fast: Math.min(a || b, b || a) } : null;
      }
      return true;
    }
    if (t.dataset.importReplace !== undefined && ui.imp) { ui.imp.replace = t.checked; ctx.render(); return true; }
    if (t.dataset.quickNopace !== undefined && ui.quick) {
      ui.quick.noPace = t.checked;
      planner.prefs.noPace = { ...(planner.prefs.noPace || {}), [ui.quick.kind]: t.checked }; save();
      ctx.render(); return true;
    }
    if (t.dataset.builder === 'nopace' && ui.builder) {
      const w = ui.builder.workout;
      ui.builder.workout = t.checked ? withoutPace(w) : withPace(w, planner.paces);
      ctx.render(); return true;
    }
    if (t.dataset.quick && ui.quick) {
      const v = Number(t.value);
      if (t.dataset.quick === 'distance' && v > 0) ui.quick.km = Math.min(60, Math.max(1, Math.round(v * 10) / 10));
      if (t.dataset.quick === 'time' && v > 0) ui.quick.minutes = Math.min(300, Math.max(10, Math.round(v)));
      // Re-render after the blur that fired this change has finished.
      setTimeout(() => { if (ui.sheet?.kind === 'quick') ctx.render(); }, 0); return true;
    }
    if (ui.view === 'builder' && ui.builder) {
      if (t.dataset.builder === 'template' && t.value) {
        const w = t.value === 'garmin-test' ? garminTestWorkout() : makeTemplate(t.value, planner.paces);
        ui.builder.workout = w; ctx.render(); return true;
      }
      if (t.dataset.builder === 'date') { ui.builder.date = t.value; return true; }
      if (t.dataset.builder === 'time') { ui.builder.time = t.value; return true; }
      const holder = t.closest('[data-step-path]');
      if (holder && t.dataset.stepField === 'type') {
        const { step } = stepAt(holder.dataset.stepPath);
        step.type = t.value; if (t.value === 'rest') step.pace = null;
        ctx.render(); return true;
      }
      if (holder && t.dataset.stepField === 'skipLastRest') {
        stepAt(holder.dataset.stepPath).step.skipLastRest = t.checked; ctx.render(); return true;
      }
      if (holder && t.dataset.stepField === 'by') {
        const { step } = stepAt(holder.dataset.stepPath);
        step.measure = switchMeasure(step, t.value);
        ctx.render(); return true;
      }
      if (holder) { ctx.render(); return true; }
    }
    if (t.dataset.sessionTime) { updateSession(planner, t.dataset.sessionTime, { time: t.value }); commit(); return true; }
    if (t.dataset.pickDate && isDate(t.value)) {
      const b = { dataset: { id: t.dataset.id, date: t.value } };
      actions[t.dataset.pickDate](b); return true;
    }
    if (t.dataset.pref) { planner.prefs[t.dataset.pref] = Number(t.value); save(); return true; }
    if (t.dataset.sg) { ui.suggestOpts[t.dataset.sg] = Number(t.value); planner.prefs[t.dataset.sg] = Number(t.value); save(); return true; }
    if (t.dataset.wtDate) { ui.wt[t.dataset.wtDate] = Number(t.value); return true; }
    if (t.dataset.sgInclude) {
      const k = t.dataset.sgInclude; const inc = ui.suggestOpts.include;
      ui.suggestOpts.include = t.checked ? [...inc, k] : inc.filter((x) => x !== k); return true;
    }
    if (t.dataset.sgReplace) {
      const id = t.dataset.sgReplace; const list = ui.suggestOpts.replaceIds;
      ui.suggestOpts.replaceIds = t.checked ? [...list, id] : list.filter((x) => x !== id); return true;
    }
    if (t.dataset.sgFocus !== undefined) { ui.suggestOpts.focus = t.value; planner.prefs.focus = t.value; save(); ctx.render(); return true; }
    if (t.dataset.spacing) { planner.prefs.spacing = { ...DEFAULT_SPACING, ...(planner.prefs.spacing || {}), [t.dataset.spacing]: t.checked }; save(); ctx.render(); return true; }
    if (t.dataset.propInclude !== undefined) { ui.suggestion.proposals[Number(t.dataset.propInclude)].excluded = !t.checked; ctx.render(); return true; }
    if (t.dataset.propDate !== undefined) { ui.suggestion.proposals[Number(t.dataset.propDate)].date = t.value; return true; }
    if (t.dataset.pace) {
      const k = t.dataset.pace;
      const row = t.closest('.pace-row');
      const slow = parsePace(row.querySelector('[data-end="slow"]').value);
      const fast = parsePace(row.querySelector('[data-end="fast"]').value);
      const blank = !row.querySelector('[data-end="slow"]').value.trim() && !row.querySelector('[data-end="fast"]').value.trim();
      if (blank) planner.paces[k] = null;
      else if (slow || fast) planner.paces[k] = { slow: Math.max(slow || fast, fast || slow), fast: Math.min(slow || fast, fast || slow) };
      save(); return true;
    }
    if (t.dataset.goal) {
      planner.goal = { ...(planner.goal || {}), [t.dataset.goal]: t.value };
      if (!planner.goal.distance && !planner.goal.date && !planner.goal.targetTime) planner.goal = null;
      commit(); return true;
    }
    if (t.dataset.int === 'endpoint') { planner.intervals.endpoint = t.value.trim() || DEFAULT_PROXY; save(); return true; }
    if (t.dataset.int === 'passcode') {
      if (t.value && !/^•+$/.test(t.value)) { setPasscode(t.value.trim()); ctx.syncNow?.().then(() => ctx.render()); }
      return true;
    }
    if (t.dataset.int === 'sendStartTime') { planner.prefs.sendStartTime = t.checked; commit(); return true; }
    return false;
  }

  // Desktop drag-and-drop between days (mobile uses "Move to another day").
  // Drag a session to another day. Mouse: native drag and drop. Touch: press
  // and hold for a moment, then drag; a quick swipe still scrolls the page.
  // Dropping a planned workout on a day that already has a planned workout of
  // the same kind (run on run, strength on strength) swaps their days. Done or
  // skipped workouts never swap; anything else just moves as before.
  function swapPartner(s, date) {
    if (s.status !== 'planned') return null;
    const same = sessionsOn(planner, date).filter((x) => x.id !== s.id && x.type === s.type);
    return same.length === 1 && same[0].status === 'planned' ? same[0] : null;
  }
  function moveByDrag(id, date) {
    const s = planner.sessions[id];
    if (!s || !date || s.date === date || s.status === 'completed') return;
    const other = swapPartner(s, date);
    if (!other) { actions['pl-move-to']({ dataset: { id, date } }); return; }
    const from = s.date;
    moveSession(planner, s.id, date);
    moveSession(planner, other.id, from);
    ui.selectedDate = date; if (!weekDates(ui.weekStart).includes(date)) ui.weekStart = weekStartOf(date);
    const sent = [s, other].filter(onIntervals);
    const day = (d) => formatDay(d, { weekday: 'short', day: 'numeric' });
    const swapped = `Swapped: ${sessionTitle(s)} → ${day(date)}, ${sessionTitle(other)} → ${day(from)}.`;
    ui.sheet = null;
    notify(`${swapped}${sent.length && !configured() ? ' Send again to update Intervals.' : sent.length ? ' Updating Intervals…' : ''}`);
    commit();
    const toSend = sent.filter((x) => x.status === 'planned' && x.date >= today() && !['sent', 'conflict'].includes(syncStatus(planner, x)));
    if (!configured() || !sent.length) return;
    const clash = sent.find((x) => syncStatus(planner, x) === 'conflict');
    (async () => {
      const del = sent.some((x) => isStale(planner, x, today())) ? await removeStale(`${swapped} `) : { ok: true };
      const r = await sendSessions(toSend);
      const bad = r.failed || r.conflict || clash || !del.ok;
      const parts = [r.failed || r.conflict ? sendMessage(r) : '', clash ? `${clash.run.name} was changed in Intervals, so it wasn't updated there. Open it to choose.` : '',
        del.ok ? '' : `A run is still on Intervals (${del.error}).`].filter(Boolean);
      notify(`${swapped} ${bad ? parts.join(' ') : 'Intervals updated.'}`, bad ? 'warn' : 'ok'); ctx.render();
    })();
  }
  function attachDrag(root) {
    attachTrace(root);
    if (window.matchMedia?.('(pointer: fine)')?.matches) {
      root.querySelectorAll('[data-drag-id]').forEach((el) => {
        el.addEventListener('dragstart', (e) => { if (planner.sessions[el.dataset.dragId]?.status === 'completed') { e.preventDefault(); return; } e.dataTransfer.setData('text/plain', el.dataset.dragId); e.dataTransfer.effectAllowed = 'move'; });
      });
      root.querySelectorAll('[data-drop-date]').forEach((el) => {
        el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drop-over'); });
        el.addEventListener('dragleave', () => el.classList.remove('drop-over'));
        el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('drop-over'); moveByDrag(e.dataTransfer.getData('text/plain'), el.dataset.dropDate); });
      });
    }
    if (root.dataset.touchDrag) return; // root-level listeners survive re-renders
    root.dataset.touchDrag = '1';
    let press = null; // { el, id, x, y, timer, ghost, over }
    const HOLD_MS = 380;
    const targetAt = (x, y) => document.elementFromPoint(x, y)?.closest('[data-drop-date]');
    // Touch events keep going to the element the finger first touched, even
    // after a re-render takes it off the page (e.g. "Intervals updated"
    // arriving mid-drag), and then never bubble up to root. So the move/end
    // listeners go on that element itself.
    const clear = () => {
      document.querySelectorAll('.drag-ghost').forEach((g) => g.remove());
      if (!press) return;
      clearTimeout(press.timer);
      press.target.removeEventListener('touchmove', onMove);
      press.target.removeEventListener('touchend', onEnd);
      press.target.removeEventListener('touchcancel', clear);
      press.over?.classList.remove('drop-over');
      press.el.classList.remove('drag-source');
      document.body.classList.remove('dragging');
      press = null;
    };
    root.addEventListener('touchstart', (e) => {
      clear();
      const el = e.target.closest('[data-drag-id]');
      if (!el || e.touches.length > 1) return;
      const t = e.touches[0];
      press = { el, target: e.target, id: el.dataset.dragId, x: t.clientX, y: t.clientY, ghost: null, over: null, swipe: false };
      press.target.addEventListener('touchmove', onMove, { passive: false });
      press.target.addEventListener('touchend', onEnd, { passive: false });
      press.target.addEventListener('touchcancel', clear);
      press.timer = setTimeout(() => {
        if (!press) return;
        // The card was redrawn while the finger was held: start over.
        // Done workouts are locked to the day they were done.
        if (!el.isConnected || planner.sessions[press.id]?.status === 'completed') { clear(); return; }
        const r = el.getBoundingClientRect();
        const ghost = el.cloneNode(true);
        ghost.classList.add('drag-ghost');
        ghost.removeAttribute('data-drag-id');
        Object.assign(ghost.style, { width: `${r.width}px`, left: `${r.left}px`, top: `${r.top}px` });
        press.dx = press.x - r.left; press.dy = press.y - r.top;
        document.body.appendChild(ghost);
        press.ghost = ghost;
        el.classList.add('drag-source');
        document.body.classList.add('dragging');
        navigator.vibrate?.(15);
      }, HOLD_MS);
    }, { passive: true });
    function onMove(e) {
      if (!press) return;
      const t = e.touches[0];
      if (!press.ghost) {
        const dx = t.clientX - press.x; const dy = t.clientY - press.y;
        // Sideways swipes: left on an Overview pill shows Delete; right on a
        // pill or a Home card marks it done.
        if (!press.swipe && press.el.matches('.glance-chip, .workout-card') && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          clearTimeout(press.timer); press.swipe = true;
        }
        if (press.swipe) {
          e.preventDefault();
          press.dxSwipe = dx;
          const open = ui.swipeOpen === press.id;
          const canDone = planner.sessions[press.id]?.status !== 'completed';
          const min = press.el.matches('.glance-chip') ? -90 : 0;
          const max = open ? 90 : canDone ? 110 : 0;
          const x = Math.max(min, Math.min(max, dx));
          press.el.style.transform = `translateX(${x}px)`;
          press.el.classList.toggle('swipe-done-hint', !open && canDone && x > 60);
          return;
        }
        // Moved before the hold finished: it's a scroll, not a drag.
        if (Math.hypot(dx, dy) > 10) clear();
        return;
      }
      e.preventDefault();
      press.ghost.style.left = `${t.clientX - press.dx}px`;
      press.ghost.style.top = `${t.clientY - press.dy}px`;
      const over = targetAt(t.clientX, t.clientY);
      if (over !== press.over) { press.over?.classList.remove('drop-over'); over?.classList.add('drop-over'); press.over = over; }
    }
    function onEnd(e) {
      if (!press) return;
      if (press.swipe) {
        e.preventDefault();
        const { id, dxSwipe = 0 } = press; press.el.style.transform = ''; press.el.classList.remove('swipe-done-hint');
        const wasOpen = ui.swipeOpen === id;
        const isChip = press.el.matches('.glance-chip');
        clear();
        if (!wasOpen && dxSwipe > 60) { ui.swipeOpen = null; markDone(id); return; }
        if (isChip) ui.swipeOpen = dxSwipe < -45 ? id : dxSwipe > 30 ? null : ui.swipeOpen;
        ctx.render();
        return;
      }
      if (!press.ghost) { clear(); return; }
      e.preventDefault(); // no click on the card after a drag
      const { id, over } = press;
      clear();
      moveByDrag(id, over?.dataset.dropDate);
    }
    root.addEventListener('touchcancel', () => { clear(); weekSwipe = null; });

    // Swipe across the week strip on Home: left for next week, right for previous.
    let weekSwipe = null;
    root.addEventListener('touchstart', (e) => {
      const head = e.target.closest('.week-head');
      weekSwipe = head && e.touches.length === 1 && !e.target.closest('[data-drag-id]')
        ? { x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, dy: 0, strip: head.querySelector('.strip') } : null;
    }, { passive: true });
    root.addEventListener('touchmove', (e) => {
      if (!weekSwipe || press?.ghost) return;
      const t = e.touches[0];
      weekSwipe.dx = t.clientX - weekSwipe.x; weekSwipe.dy = t.clientY - weekSwipe.y;
      if (Math.abs(weekSwipe.dx) > 10 && Math.abs(weekSwipe.dx) > Math.abs(weekSwipe.dy) * 1.5) {
        e.preventDefault();
        if (weekSwipe.strip) weekSwipe.strip.style.transform = `translateX(${weekSwipe.dx * 0.6}px)`;
      }
    }, { passive: false });
    root.addEventListener('touchend', (e) => {
      const w = weekSwipe; weekSwipe = null;
      if (!w) return;
      if (w.strip) w.strip.style.transform = '';
      if (Math.abs(w.dx) > 50 && Math.abs(w.dx) > Math.abs(w.dy) * 1.5) {
        e.preventDefault(); // no tap on a day after a swipe
        actions['pl-week']({ dataset: { delta: w.dx < 0 ? '7' : '-7' } });
      }
    }, { passive: false });
    root.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-drag-id]')) e.preventDefault(); });
  }

  // Compact list of a strength session's exercises and the sets that were done.
  function strengthDoneList(letter, week) {
    const rows = ctx.strengthDone?.(letter, week) || [];
    if (!rows.length) return '';
    // "10 reps, 10 reps, 8 reps" -> "10 reps ×2, 8 reps"
    const group = (sets) => sets.reduce((out, t) => {
      const last = out[out.length - 1];
      if (last && last.t === t) last.n += 1; else out.push({ t, n: 1 });
      return out;
    }, []).map(({ t, n }) => `${t}${n > 1 ? ` ×${n}` : ''}`).join(', ');
    return `<ul class="str-done">${rows.map((r) => `<li class="${r.sets.length ? '' : 'skipped'}"><span>${esc(r.name)}</span><span>${!r.sets.length ? 'not done' : r.sets.every((t) => t === 'done') ? `${r.sets.length} set${r.sets.length > 1 ? 's' : ''}` : esc(group(r.sets))}${r.sets.length && r.sets.length < r.total ? ` <em>${r.sets.length}/${r.total} sets</em>` : ''}</span></li>`).join('')}</ul>`;
  }

  // Called by the strength flow when a session finishes.
  function strengthFinished(plannedId, letter, programWeek, logEntry) {
    let s = plannedId ? planner.sessions[plannedId] : null;
    if (!s) {
      // Not started from the calendar: link the closest planned match this week.
      const start = weekStartOf(today());
      s = sessionsInWeek(planner, start).find((x) => x.type === 'strength' && x.status === 'planned' && x.strength.session === letter && x.strength.programWeek === programWeek)
        || sessionsInWeek(planner, start).find((x) => x.type === 'strength' && x.status === 'planned' && x.strength.session === letter && x.date === today());
    }
    if (!s) return;
    // Logged on the day it was finished, even if it was planned for another day.
    completeStrengthOn(planner, s.id, today(), { logDate: new Date().toISOString(), programWeek, session: letter });
    save();
  }

  function render() {
    switch (ui.view) {
      case 'builder': return ui.builder ? renderBuilder() : renderWeek();
      case 'suggest': return ui.suggestOpts ? renderSuggest() : renderWeek();
      case 'runs': return renderRuns();
      case 'rides': return renderRides();
      case 'plan': return renderPlan();
      case 'overview': return renderStats();
      case 'intervals': return renderIntervals();
      default: return renderWeek();
    }
  }

  return {
    render, actions, onInput, onChange, attachDrag, strengthFinished, tabs, cog, pullActivities, tidyIntervals, workoutsSwitch,
    // Point planned A/B sessions at the current program week (see retargetStrength).
    retargetStrength(week, keep) { const n = retargetStrength(planner, week, today(), keep); if (n) save(); return n; },
    setStrengthWeek(id, week) { const s = planner.sessions[id]; if (s?.strength) { updateSession(planner, id, { strength: { programWeek: week } }); save(); } },
    workouts: () => planner.strengthWorkouts || [],
    saveWorkouts(list) { planner.strengthWorkouts = list; save(); },
    buildPrefs: () => planner.build,
    setBuildPrefs(b) { planner.build = b; save({ quiet: true }); },
    lastUsedWorkouts: () => lastUsedWorkouts(planner),
    // Today's strength session of a saved workout, planned now if there isn't one.
    strengthToday(workoutId) {
      const w = workoutById(workoutId);
      if (!w) return null;
      const s = sessionsOn(planner, today()).find((x) => x.type === 'strength' && x.status === 'planned' && x.strength.workoutId === w.id) || addStrength(today(), w);
      save(); return s.id;
    },
    // Planned strength sessions, soonest first.
    plannedStrength: () => Object.values(planner.sessions).filter((x) => x.type === 'strength' && x.status === 'planned' && x.date >= today()).sort((a, b) => a.date.localeCompare(b.date)),
    // Swap one move in a calendar session's own copy (not the saved workout).
    setStrengthExercises(id, exercises) {
      const s = planner.sessions[id];
      if (!s?.strength?.custom) return;
      updateSession(planner, id, { strength: { custom: { ...s.strength.custom, exercises: JSON.parse(JSON.stringify(exercises)) } } });
      save();
    },
    // Planned A/B sessions not yet started become copies of the saved workouts.
    migrateAB(started) {
      let n = 0;
      for (const s of Object.values(planner.sessions)) {
        if (s.type !== 'strength' || s.status !== 'planned' || s.strength.custom || started(s.strength.session, s.strength.programWeek)) continue;
        const w = workoutById(s.strength.session === 'B' ? 'w-b' : 'w-a');
        if (!w) continue;
        updateSession(planner, s.id, { strength: { session: 'C', custom: customCopy(w), workoutId: w.id } });
        n += 1;
      }
      if (n) save();
      return n;
    },
    customStrength: (id) => { const s = planner.sessions[id]; return s?.strength?.custom ? { ...s.strength.custom, week: s.strength.programWeek } : null; },
    refreshSyncBox() { const el = document.querySelector('.sync-box'); if (el) el.outerHTML = syncBox(); },
    title: () => ({ week: 'Home', builder: 'Run builder', suggest: 'Suggest this week', availability: 'Availability', runs: 'Workouts', rides: 'Workouts', plan: 'Plan', overview: 'Overview', intervals: 'Settings' }[ui.view] || 'Home'),
    get planner() { return planner; },
    // Where the person is, so a reload (new version, or data from another device) puts them back.
    viewState: () => ({ view: ui.view, statTab: ui.statTab, runsMode: ui.runsMode, workoutsSub: ui.workoutsSub, ovMode: ui.ovMode, recKey: ui.recKey, weekStart: ui.weekStart, selectedDate: ui.selectedDate }),
    restoreView(v) {
      if (!v || typeof v !== 'object') return;
      if (['week', 'runs', 'rides', 'plan', 'overview', 'intervals'].includes(v.view)) ui.view = v.view;
      for (const k of ['statTab', 'runsMode', 'workoutsSub', 'ovMode', 'recKey']) if (typeof v[k] === 'string') ui[k] = v[k];
      if (isDate(v.weekStart) && isDate(v.selectedDate)) { ui.weekStart = v.weekStart; ui.selectedDate = v.selectedDate; }
    },
    reload() { planner = loadPlanner(read()); },
  };
}
