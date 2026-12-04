import test from 'node:test';
import assert from 'node:assert/strict';
import { flattenSteps, stepCompliance, matchScore, paceStatus } from '../planner/compliance.js';
import { timeStep, distStep, repeat } from '../planner/runs.js';

const intervals = () => ({ name: 'Intervals', kind: 'intervals', notes: '', steps: [
  timeStep('warmup', 'Easy jog', 600),
  repeat(3, 'Main set', [distStep('run', 'Run', 0.8, { slow: 230, fast: 220 }), timeStep('recovery', 'Jog', 120)]),
  timeStep('cooldown', 'Easy jog', 600),
] });
const lap = (km, seconds) => ({ km, seconds, pace: Math.round(seconds / km) });

test('repeats expand into the steps the watch runs', () => {
  const f = flattenSteps(intervals());
  assert.equal(f.length, 8);
  assert.deepEqual(f.map((s) => s.rep), [null, 1, 1, 2, 2, 3, 3, null]);
  const w = intervals(); w.steps[1].skipLastRest = true;
  assert.equal(flattenSteps(w).length, 7, 'last recovery dropped');
});

test('pace status allows 5 s/km either side', () => {
  const t = { slow: 230, fast: 220 };
  assert.equal(paceStatus(t, 215), 'hit');
  assert.equal(paceStatus(t, 214), 'fast');
  assert.equal(paceStatus(t, 236), 'slow');
  assert.equal(paceStatus(null, 300), 'none');
});

test('laps line up with steps: each rep checked against its target', () => {
  const laps = [lap(1.6, 600), lap(0.8, 180), lap(0.3, 120), lap(0.8, 192), lap(0.3, 120), lap(0.8, 170), lap(0.3, 120), lap(1.5, 600)];
  const c = stepCompliance(intervals(), laps);
  assert.equal(c.paced, 3);
  assert.deepEqual(c.rows.filter((r) => r.status !== 'none').map((r) => r.status), ['hit', 'slow', 'fast']);
  assert.equal(stepCompliance(intervals(), [...laps, lap(0.2, 70)]).paced, 3, 'an extra lap after the cooldown is ignored');
  assert.equal(stepCompliance(intervals(), laps.slice(0, 5)), null, 'laps that do not line up give no per-step check');
});

const done = (run, activity) => ({ type: 'run', status: 'completed', run, result: { activity } });

test('match score: time-based run within 10% is on plan, 25% close, more is off', () => {
  const easy = { name: 'Easy', kind: 'easy', steps: [timeStep('run', 'Run', 35 * 60)] };
  assert.equal(matchScore(done(easy, { seconds: 39 * 60, km: 6.1 })).level, 'close');
  assert.equal(matchScore(done(easy, { seconds: 36 * 60, km: 6 })).level, 'good');
  assert.equal(matchScore(done(easy, { seconds: 20 * 60, km: 3 })).level, 'off');
  assert.match(matchScore(done(easy, { seconds: 36 * 60 })).measure, /36 of 35 min \(103%\)/);
  assert.equal(matchScore({ ...done(easy, { seconds: 60 }), unplanned: true }), null);
  assert.equal(matchScore({ type: 'run', status: 'planned', run: easy }), null);
});

test('match score uses distance for distance runs and pace hits when laps line up', () => {
  const long = { name: 'Long', kind: 'long', steps: [distStep('run', 'Run', 16)] };
  assert.match(matchScore(done(long, { km: 15.5, seconds: 5800 })).measure, /15.5 of 16 km/);
  const w = intervals();
  const total = 600 + 3 * (0.8 * 225 + 120) + 600;
  const laps = [lap(1.6, 600), lap(0.8, 180), lap(0.3, 120), lap(0.8, 200), lap(0.3, 120), lap(0.8, 200), lap(0.3, 120), lap(1.5, 600)];
  const m = matchScore(done(w, { seconds: total, km: 6.3, laps }));
  assert.equal(m.pace, '1 of 3 paced steps on target');
  assert.equal(m.level, 'off', 'time on plan but most reps off pace');
});
