import test from 'node:test';
import assert from 'node:assert/strict';
import {
  garminTestWorkout, intervalsText, workoutTotals, makeTemplate, fitToMinutes, TEMPLATE_IDS, validateWorkout, timeStep, distStep, repeat,
} from '../planner/runs.js';

const GARMIN_TEXT = `Warmup
- Easy jog 2m intensity=warmup

Main set 3x
- Run 1m 6:30-6:00/km Pace intensity=active
- Rest 1m intensity=rest

Cooldown
- Easy jog 2m intensity=cooldown`;

test('known Forerunner 265 test compiles to the exact verified text', () => {
  assert.equal(intervalsText(garminTestWorkout()), GARMIN_TEXT);
});

test('known test totals ten minutes: 2 + 3x(1+1) + 2', () => {
  const t = workoutTotals(garminTestWorkout());
  assert.equal(t.seconds, 600);
  assert.equal(t.timeEstimate, false);
});

test('a step labelled "Recovery" but typed rest is still sent as intensity=rest', () => {
  const w = { name: 'x', steps: [repeat(2, 'Main set', [timeStep('run', 'Run', 60, { slow: 390, fast: 360 }), timeStep('rest', 'Recovery', 60, null)])] };
  assert.match(intervalsText(w), /- Recovery 1m intensity=rest/);
});

test('recovery type is distinct from rest', () => {
  const w = { name: 'x', steps: [timeStep('recovery', 'Jog', 90, null)] };
  assert.equal(intervalsText(w), 'Main set\n- Jog 1m30s intensity=recovery');
});

test('rest steps never carry a pace target', () => {
  const w = { name: 'x', steps: [timeStep('rest', 'Rest', 60, { slow: 400, fast: 380 })] };
  assert.doesNotMatch(intervalsText(w), /Pace/);
});

test('steps without pace have no target', () => {
  assert.equal(intervalsText({ name: 'x', steps: [timeStep('run', 'Easy', 1800, null)] }), 'Main set\n- Easy 30m intensity=active');
});

test('distance steps use km and make duration an estimate', () => {
  const w = { name: 'x', steps: [distStep('run', 'Rep', 0.4, { slow: 300, fast: 290 })] };
  assert.match(intervalsText(w), /- Rep 0\.4km 5:00-4:50\/km Pace intensity=active/);
  assert.equal(workoutTotals(w).timeEstimate, true);
});

test('fit to 50 minutes keeps the whole workout within 50 minutes', () => {
  for (const kind of TEMPLATE_IDS) {
    const t = workoutTotals(fitToMinutes(makeTemplate(kind), 50));
    assert.ok(t.seconds <= 50 * 60, `${kind} is ${t.seconds}s`);
    assert.ok(t.seconds >= 40 * 60, `${kind} too short: ${t.seconds}s`);
  }
});

test('totals include every repetition, rest, warmup and cooldown', () => {
  const w = makeTemplate('intervals'); // 12 + 6x(3+2) + 10
  assert.equal(workoutTotals(w).seconds, (12 + 30 + 10) * 60);
});

test('skipping the final rest removes it from text and totals', () => {
  const w = makeTemplate('intervals');
  w.steps[1].skipLastRest = true;
  assert.equal(workoutTotals(w).seconds, (12 + 30 - 2 + 10) * 60);
  const text = intervalsText(w);
  assert.match(text, /Main set 5x\n- Run 3m 5:15-5:00\/km Pace intensity=active\n- Easy jog 2m intensity=rest\n\nMain set final rep\n- Run 3m 5:15-5:00\/km Pace intensity=active\n\nCooldown/);
});

test('notes go first and cannot become steps or repeats', () => {
  const w = { ...garminTestWorkout(), notes: '- try 3x\nStay relaxed' };
  const text = intervalsText(w);
  assert.ok(text.startsWith('try 3x.\nStay relaxed\n\nWarmup'));
});

test('validation catches bad input', () => {
  assert.ok(validateWorkout({ name: '', steps: [] }).length >= 2);
  assert.deepEqual(validateWorkout(garminTestWorkout()), []);
});

test('fitToKm sets a distance main step for steady runs and keeps interval structure', async () => {
  const { fitToKm, makeTemplate, workoutTotals, DEFAULT_PACES } = await import('../planner/runs.js');
  const easy = fitToKm(makeTemplate('easy', DEFAULT_PACES), 8);
  assert.ok(Math.abs(workoutTotals(easy).km - 8) < 0.2, `easy km ${workoutTotals(easy).km}`);
  assert.ok(easy.steps.some((s) => s.type === 'run' && s.measure.by === 'distance'));
  const long = fitToKm(makeTemplate('long', DEFAULT_PACES), 16);
  assert.ok(Math.abs(workoutTotals(long).km - 16) < 0.3);
  const iv = fitToKm(makeTemplate('intervals', DEFAULT_PACES), 10);
  assert.ok(iv.steps.some((s) => s.type === 'repeat'));
  assert.ok(Math.abs(workoutTotals(iv).km - 10) < 2, `intervals km ${workoutTotals(iv).km}`);
});

test('withoutPace removes every pace target and the PACE target from the text', async () => {
  const { withoutPace, makeTemplate, intervalsText, hasPaceTarget, DEFAULT_PACES } = await import('../planner/runs.js');
  const long = withoutPace(makeTemplate('long', DEFAULT_PACES));
  assert.equal(hasPaceTarget(long), false);
  const text = intervalsText(long);
  assert.doesNotMatch(text, /Pace/);
  assert.match(text, /intensity=active/);
});
