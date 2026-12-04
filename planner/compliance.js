// Planned vs actual. Pure functions: how closely a completed run followed its
// plan, and, when the watch laps line up with the workout steps (Garmin starts
// a new lap at each step), whether each paced step was run at its target pace.

import { workoutTotals, formatPace } from './runs.js';

export const PACE_SLACK = 5; // seconds per km either side of the target still counts as on pace

// Expand repeats into the steps the watch actually runs, in order.
export function flattenSteps(workout) {
  const out = [];
  for (const step of workout?.steps || []) {
    if (step.type !== 'repeat') { out.push({ ...step, rep: null, reps: null }); continue; }
    let tail = 0;
    if (step.skipLastRest) for (let i = step.steps.length - 1; i >= 0 && ['rest', 'recovery'].includes(step.steps[i].type); i -= 1) tail += 1;
    if (tail >= step.steps.length) tail = 0;
    for (let r = 1; r <= step.reps; r += 1) {
      const inner = r === step.reps ? step.steps.slice(0, step.steps.length - tail) : step.steps;
      inner.forEach((s) => out.push({ ...s, rep: r, reps: step.reps }));
    }
  }
  return out;
}

export function paceStatus(target, pace) {
  if (!target || !pace) return 'none';
  if (pace < target.fast - PACE_SLACK) return 'fast';
  if (pace > target.slow + PACE_SLACK) return 'slow';
  return 'hit';
}

// laps: [{ km, seconds, pace, avgHr }] in order. Returns null when they don't line up.
export function stepCompliance(workout, laps) {
  const steps = flattenSteps(workout);
  if (!steps.length || !laps?.length) return null;
  // A lap after the workout ended (running on past the cooldown) is ignored.
  if (laps.length !== steps.length && laps.length !== steps.length + 1) return null;
  const rows = steps.map((step, i) => ({ step, lap: laps[i], status: step.pace ? paceStatus(step.pace, laps[i].pace) : 'none' }));
  const paced = rows.filter((r) => r.status !== 'none');
  return { rows, paced: paced.length, hit: paced.filter((r) => r.status === 'hit').length };
}

const pct = (x) => Math.round(x * 100);

// Overall match for a completed run. level: 'good' | 'close' | 'off'; null without numbers.
export function matchScore(session, fallbackPace) {
  const act = session?.result?.activity;
  const r = session?.result;
  if (!session || session.type !== 'run' || session.status !== 'completed' || session.unplanned) return null;
  const planned = workoutTotals(session.run, fallbackPace);
  const byDistance = flattenSteps(session.run).filter((s) => s.measure?.by === 'distance').length > flattenSteps(session.run).length / 2;
  const actualKm = act?.km ?? r?.km; const actualMin = act?.seconds ? act.seconds / 60 : r?.minutes;
  let ratio = null; let measure = '';
  if (byDistance && actualKm && planned.km) { ratio = actualKm / planned.km; measure = `${actualKm} of ${planned.km} km`; }
  else if (actualMin && planned.minutes) { ratio = actualMin / planned.minutes; measure = `${Math.round(actualMin)} of ${planned.minutes} min`; }
  else if (actualKm && planned.km) { ratio = actualKm / planned.km; measure = `${actualKm} of ${planned.km} km`; }
  if (ratio == null) return null;
  const dev = Math.abs(1 - ratio);
  const steps = act?.laps ? stepCompliance(session.run, act.laps) : null;
  const hitRate = steps?.paced ? steps.hit / steps.paced : null;
  let level = 'off';
  if (dev <= 0.1 && (hitRate == null || hitRate >= 0.8)) level = 'good';
  else if (dev <= 0.25 && (hitRate == null || hitRate >= 0.5)) level = 'close';
  return {
    level,
    label: { good: 'On plan', close: 'Close to plan', off: 'Off plan' }[level],
    measure: `${measure} (${pct(ratio)}%)`,
    pace: steps?.paced ? `${steps.hit} of ${steps.paced} paced step${steps.paced === 1 ? '' : 's'} on target` : null,
    steps,
  };
}

export const targetText = (pace) => (pace ? `${formatPace(pace.slow)}–${formatPace(pace.fast)}` : '');
