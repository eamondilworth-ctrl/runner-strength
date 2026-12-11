// Running workouts: structured steps, templates, durations and Intervals.icu text.
//
// A workout is { name, kind, steps }. Each step is one of
//   { type: 'warmup' | 'run' | 'rest' | 'cooldown', label, measure, pace }
//   { type: 'repeat', reps, label, steps: [...] }   (one level of nesting)
// measure: { by: 'time', seconds } or { by: 'distance', km }
// pace:    null (no target) or { slow, fast } in seconds per km (slow >= fast)
//
// The step label is only text shown on the watch. The step *type* decides the
// Intervals intensity, so a step labelled "Recovery" is still sent as a rest
// step when its type is 'rest' (the Forerunner 265 fix).

// 'rest' and 'recovery' are different Garmin step types. Rest is the verified
// Forerunner 265 behaviour; recovery is only used when chosen explicitly.
export const INTENSITY = { warmup: 'warmup', run: 'active', rest: 'rest', recovery: 'recovery', cooldown: 'cooldown' };
export const STEP_TYPES = ['warmup', 'run', 'rest', 'recovery', 'cooldown'];
export const STEP_TYPE_NAMES = { warmup: 'Warmup', run: 'Run (work)', rest: 'Rest', recovery: 'Recovery', cooldown: 'Cooldown' };
export const isEasyGap = (type) => type === 'rest' || type === 'recovery';

const uid = () => Math.random().toString(36).slice(2, 10);
const clone = (v) => JSON.parse(JSON.stringify(v));

// ---------------------------------------------------------------------------
// Pace helpers
// ---------------------------------------------------------------------------
export function parsePace(text) {
  const m = String(text ?? '').trim().match(/^(\d{1,2}):([0-5]\d)$/);
  if (!m) return null;
  const s = Number(m[1]) * 60 + Number(m[2]);
  return s >= 120 && s <= 1200 ? s : null;
}

export function formatPace(seconds) {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function normalisePace(pace) {
  if (!pace) return null;
  const a = Number(pace.slow); const b = Number(pace.fast);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return null;
  return { slow: Math.max(a, b), fast: Math.min(a, b) };
}

export const paceMid = (pace) => (pace ? (pace.slow + pace.fast) / 2 : null);

// Training paces (current fitness). Kept apart from any race goal pace.
export const DEFAULT_PACES = {
  recovery: { slow: 450, fast: 420 },   // 7:30-7:00
  easy: { slow: 420, fast: 390 },       // 7:00-6:30
  long: { slow: 420, fast: 390 },
  tempo: { slow: 345, fast: 330 },      // 5:45-5:30
  interval: { slow: 315, fast: 300 },   // 5:15-5:00
  strides: { slow: 285, fast: 270 },
};
export const PACE_NAMES = { recovery: 'Recovery', easy: 'Easy', long: 'Long run', tempo: 'Threshold / tempo', interval: 'Intervals', strides: 'Strides' };

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------
export const timeStep = (type, label, seconds, pace = null) => ({ id: uid(), type, label, measure: { by: 'time', seconds }, pace });
export const distStep = (type, label, km, pace = null) => ({ id: uid(), type, label, measure: { by: 'distance', km }, pace });
export const repeat = (reps, label, steps) => ({ id: uid(), type: 'repeat', reps, label, steps });

// Seconds for one step. Distance steps use the step's pace, or the fallback
// (easy) pace when the step has no target, and are flagged as estimates.
function stepSeconds(step, fallbackPace) {
  if (step.measure.by === 'time') return { seconds: step.measure.seconds, estimate: false };
  const pace = paceMid(step.pace) ?? fallbackPace;
  return { seconds: step.measure.km * pace, estimate: true };
}

function stepKm(step, fallbackPace) {
  if (step.measure.by === 'distance') return { km: step.measure.km, estimate: false };
  if (isEasyGap(step.type) && !step.pace) {
    // Rest is often standing or walking; count it at a slow walk-jog.
    return { km: step.measure.seconds / (fallbackPace * 1.4), estimate: true };
  }
  const pace = paceMid(step.pace) ?? fallbackPace;
  return { km: step.measure.seconds / pace, estimate: true };
}

// Number of rest/recovery steps at the end of a block that are dropped after
// the final repetition (0 unless skipLastRest is on).
function trailingGaps(block) {
  if (!block.skipLastRest) return 0;
  let n = 0;
  for (let i = block.steps.length - 1; i >= 0 && isEasyGap(block.steps[i].type); i -= 1) n += 1;
  return n < block.steps.length ? n : 0;
}

// Totals across the whole workout including every repetition and recovery.
export function workoutTotals(workout, fallbackPace = DEFAULT_PACES.easy.slow) {
  let seconds = 0; let km = 0; let timeEstimate = false; let distEstimate = false;
  const add = (step, times) => {
    const t = stepSeconds(step, fallbackPace); const d = stepKm(step, fallbackPace);
    seconds += t.seconds * times; km += d.km * times;
    timeEstimate ||= t.estimate; distEstimate ||= d.estimate;
  };
  for (const step of workout.steps || []) {
    if (step.type === 'repeat') {
      const tail = trailingGaps(step);
      step.steps.forEach((inner, i) => add(inner, i >= step.steps.length - tail ? step.reps - 1 : step.reps));
    } else add(step, 1);
  }
  return { seconds: Math.round(seconds), minutes: Math.round(seconds / 60), km: Math.round(km * 100) / 100, timeEstimate, distEstimate };
}

// ---------------------------------------------------------------------------
// Intervals.icu workout text
// ---------------------------------------------------------------------------
export function formatDuration(seconds) {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const sec = s % 60;
  return `${h ? `${h}h` : ''}${m ? `${m}m` : ''}${sec ? `${sec}s` : ''}` || '0s';
}

export function formatDistance(km) {
  const v = Math.round(km * 1000) / 1000;
  return `${Number.isInteger(v) ? v : String(v)}km`;
}

const cleanLabel = (label) => String(label || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').replace(/^-+\s*/, '').trim();

export function stepLine(step) {
  const parts = [];
  const label = cleanLabel(step.label);
  if (label) parts.push(label);
  parts.push(step.measure.by === 'time' ? formatDuration(step.measure.seconds) : formatDistance(step.measure.km));
  const pace = normalisePace(step.pace);
  if (pace && step.type !== 'rest') {
    parts.push(pace.slow === pace.fast ? `${formatPace(pace.slow)}/km Pace` : `${formatPace(pace.slow)}-${formatPace(pace.fast)}/km Pace`);
  }
  parts.push(`intensity=${INTENSITY[step.type]}`);
  return `- ${parts.join(' ')}`;
}

// Groups top-level steps into sections: Warmup, repeat blocks, Main set,
// Cooldown. Rest steps never get a pace target.
// Coaching notes are kept in full in the app (up to NOTES_MAX). Intervals and
// Garmin get a shorter copy, so a long note can't push the workout text past
// what they (or the proxy, 8000 chars) accept.
export const NOTES_MAX = 10000;
export const INTERVALS_NOTES_MAX = 1000;
export function notesForIntervals(notes, max = INTERVALS_NOTES_MAX) {
  const text = String(notes || '');
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 40);
  const at = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('\n'));
  return `${(at > max / 2 ? cut.slice(0, at + 1) : cut.replace(/\s+\S*$/, '')).trim()} … (full notes in Run Studio)`;
}
const cleanNotes = (notes) => notesForIntervals(notes).split(/\r?\n/).map((l) => l.replace(/^[\s-]+/, '').trim())
  .filter(Boolean).map((l) => (/\b\d+\s*x$/i.test(l) ? `${l}.` : l)).join('\n');

export function intervalsText(workout) {
  const blocks = [];
  const notes = cleanNotes(workout.notes);
  if (notes) blocks.push(notes);
  let open = null;
  const push = (header, lines) => blocks.push([header, ...lines].join('\n'));
  const flush = () => { if (open) { push(open.header, open.lines); open = null; } };
  for (const step of workout.steps || []) {
    if (step.type === 'repeat') {
      flush();
      const name = cleanLabel(step.label) || 'Main set';
      const tail = trailingGaps(step);
      if (!tail) push(`${name} ${step.reps}x`, step.steps.map(stepLine));
      else {
        const work = step.steps.slice(0, step.steps.length - tail);
        if (step.reps > 1) push(`${name} ${step.reps - 1}x`, step.steps.map(stepLine));
        push(`${name} final rep`, work.map(stepLine));
      }
      continue;
    }
    const header = step.type === 'warmup' ? 'Warmup' : step.type === 'cooldown' ? 'Cooldown' : 'Main set';
    if (!open || open.header !== header) { flush(); open = { header, lines: [] }; }
    open.lines.push(stepLine(step));
  }
  flush();
  return blocks.join('\n\n');
}

// Easy-effort runs can go without any pace target ("run by feel").
export const NO_PACE_KINDS = ['easy', 'recovery', 'long'];
export function withoutPace(workout) {
  const w = clone(workout);
  const strip = (st) => { if (st.type === 'repeat') st.steps.forEach(strip); else st.pace = null; };
  w.steps.forEach(strip);
  return w;
}
// Put the training pace back on the main running steps (undo withoutPace).
const PACE_KEY = { easy: 'easy', recovery: 'recovery', long: 'long', strides: 'easy' };
export function withPace(workout, paces = DEFAULT_PACES) {
  const w = clone(workout);
  const p = paces[PACE_KEY[w.kind] || 'easy'];
  const fill = (st) => { if (st.type === 'repeat') st.steps.forEach(fill); else if (st.type === 'run' && !st.pace && p) st.pace = { ...p }; };
  w.steps.forEach(fill);
  return w;
}
// Apply the remembered "No pace target" choice for easy, recovery and long runs.
export const applyPacePref = (workout, prefs) => (NO_PACE_KINDS.includes(workout.kind) && prefs?.noPace?.[workout.kind] ? withoutPace(workout) : workout);
export const hasPaceTarget = (workout) => (workout.steps || []).some((s) => (s.type === 'repeat' ? s.steps.some((i) => i.pace) : s.pace));

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------
export function validateWorkout(workout) {
  const problems = [];
  if (!cleanLabel(workout.name)) problems.push('Give the workout a name.');
  if (String(workout.notes || '').length > NOTES_MAX) problems.push(`Keep notes under ${NOTES_MAX.toLocaleString('en-AU')} characters.`);
  if (!workout.steps?.length) problems.push('Add at least one step.');
  const check = (s, where) => {
    if (!STEP_TYPES.includes(s.type)) problems.push(`${where}: unknown step type.`);
    if (s.measure?.by === 'time' && !(s.measure.seconds > 0)) problems.push(`${where}: set a duration.`);
    if (s.measure?.by === 'distance' && !(s.measure.km > 0)) problems.push(`${where}: set a distance.`);
    if (s.pace && !normalisePace(s.pace)) problems.push(`${where}: pace range is not valid.`);
  };
  (workout.steps || []).forEach((s, i) => {
    if (s.type === 'repeat') {
      if (!(s.reps >= 1 && s.reps <= 50)) problems.push(`Block ${i + 1}: repeats must be 1-50.`);
      if (!s.steps?.length) problems.push(`Block ${i + 1}: add a step.`);
      if (s.steps?.some((x) => x.type === 'warmup' || x.type === 'cooldown')) problems.push(`Block ${i + 1}: warmup and cooldown belong outside repeats.`);
      s.steps?.forEach((inner, j) => check(inner, `Block ${i + 1}, step ${j + 1}`));
    } else check(s, `Step ${i + 1}`);
  });
  return problems;
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------
export const TEMPLATE_NAMES = {
  easy: 'Easy run', recovery: 'Recovery run', long: 'Long run', intervals: 'Intervals',
  tempo: 'Threshold / tempo', strides: 'Easy run + strides', custom: 'Custom workout',
};
export const TEMPLATE_IDS = Object.keys(TEMPLATE_NAMES);
export const QUALITY_KINDS = ['intervals', 'tempo'];

export function makeTemplate(kind, paces = DEFAULT_PACES) {
  const p = (k) => (paces[k] ? { ...paces[k] } : null);
  const name = TEMPLATE_NAMES[kind] || 'Run';
  switch (kind) {
    case 'recovery':
      return { name, kind, steps: [timeStep('run', 'Recovery jog', 25 * 60, p('recovery'))] };
    case 'long':
      return { name, kind, steps: [
        timeStep('warmup', 'Easy start', 10 * 60, null),
        timeStep('run', 'Long run', 60 * 60, p('long')),
        timeStep('cooldown', 'Easy finish', 5 * 60, null),
      ] };
    case 'intervals':
      return { name, kind, steps: [
        timeStep('warmup', 'Easy jog', 12 * 60, null),
        repeat(6, 'Main set', [timeStep('run', 'Run', 3 * 60, p('interval')), timeStep('rest', 'Easy jog', 2 * 60, null)]),
        timeStep('cooldown', 'Easy jog', 10 * 60, null),
      ] };
    case 'tempo':
      return { name, kind, steps: [
        timeStep('warmup', 'Easy jog', 12 * 60, null),
        repeat(2, 'Tempo', [timeStep('run', 'Tempo', 10 * 60, p('tempo')), timeStep('rest', 'Easy jog', 2 * 60, null)]),
        timeStep('cooldown', 'Easy jog', 8 * 60, null),
      ] };
    case 'strides':
      return { name, kind, steps: [
        timeStep('run', 'Easy run', 30 * 60, p('easy')),
        repeat(6, 'Strides', [timeStep('run', 'Stride', 20, p('strides')), timeStep('rest', 'Walk back', 60, null)]),
        timeStep('cooldown', 'Easy jog', 3 * 60, null),
      ] };
    case 'custom':
      return { name, kind, steps: [timeStep('warmup', 'Easy jog', 10 * 60, null), timeStep('run', 'Run', 20 * 60, null), timeStep('cooldown', 'Easy jog', 5 * 60, null)] };
    case 'easy':
    default:
      return { name: TEMPLATE_NAMES.easy, kind: 'easy', steps: [timeStep('run', 'Easy run', 40 * 60, p('easy'))] };
  }
}

// The ten-minute Forerunner 265 integration test. Regression example only.
export function garminTestWorkout() {
  return {
    name: 'Garmin integration test', kind: 'custom',
    steps: [
      timeStep('warmup', 'Easy jog', 120, null),
      repeat(3, 'Main set', [timeStep('run', 'Run', 60, { slow: 390, fast: 360 }), timeStep('rest', 'Rest', 60, null)]),
      timeStep('cooldown', 'Easy jog', 120, null),
    ],
  };
}

// Fit a workout into a time allowance (minutes) by changing the part that
// naturally flexes: reps for intervals/strides blocks, otherwise the longest
// main 'run' time step. Warmup and cooldown are kept. Returns a new workout.
// Fit a template to a target distance. Steady runs get a distance-based main
// step (so the watch counts kilometres); interval and tempo sessions keep their
// structure and are fitted by the time that distance would take.
export function fitToKm(workout, km, fallbackPace = DEFAULT_PACES.easy.slow) {
  const w = clone(workout);
  const block = w.steps.find((s) => s.type === 'repeat');
  if (block && (w.kind === 'intervals' || w.kind === 'tempo')) {
    const t = workoutTotals(w, fallbackPace);
    return fitToMinutes(w, Math.max(10, Math.round((t.seconds / 60) * (km / t.km))), fallbackPace);
  }
  const main = w.steps.filter((s) => s.type === 'run').sort((a, b) => stepKm(b, fallbackPace).km - stepKm(a, fallbackPace).km)[0];
  if (!main) return w;
  const others = workoutTotals(w, fallbackPace).km - stepKm(main, fallbackPace).km;
  main.measure = { by: 'distance', km: Math.max(1, Math.round((km - others) * 10) / 10) };
  return w;
}

export function fitToMinutes(workout, minutes, fallbackPace = DEFAULT_PACES.easy.slow) {
  const w = clone(workout);
  const target = minutes * 60;
  const total = () => workoutTotals(w, fallbackPace).seconds;
  const block = w.steps.find((s) => s.type === 'repeat');
  if (block && (w.kind === 'intervals' || w.kind === 'tempo')) {
    const per = block.steps.reduce((sum, s) => sum + stepSeconds(s, fallbackPace).seconds, 0);
    const tail = block.steps.slice(block.steps.length - trailingGaps(block)).reduce((sum, s) => sum + stepSeconds(s, fallbackPace).seconds, 0);
    const others = total() - (per * block.reps - tail);
    block.reps = Math.max(1, Math.min(30, Math.floor((target - others + tail) / per)));
    return w;
  }
  const flex = w.steps.filter((s) => s.type === 'run' && s.measure.by === 'time').sort((a, b) => b.measure.seconds - a.measure.seconds)[0];
  if (flex) {
    const others = total() - flex.measure.seconds;
    flex.measure.seconds = Math.max(5 * 60, Math.floor((target - others) / 60) * 60);
    return w;
  }
  const distFlex = w.steps.find((s) => s.type === 'run' && s.measure.by === 'distance');
  if (distFlex) {
    const pace = paceMid(distFlex.pace) ?? fallbackPace;
    const others = total() - distFlex.measure.km * pace;
    distFlex.measure.km = Math.max(1, Math.floor(((target - others) / pace) * 10) / 10);
  }
  return w;
}

export const cloneWorkout = (w) => {
  const c = clone(w);
  const renew = (s) => { s.id = uid(); if (s.steps) s.steps.forEach(renew); };
  c.steps.forEach(renew);
  return c;
};
