import test from 'node:test';
import assert from 'node:assert/strict';
import { intervalRows, expandSteps, sumLaps } from '../planner/laps.js';

const lap = (km, seconds, avgHr, type = 'WORK') => ({ type, km, seconds, pace: Math.round(seconds / km), avgHr });
// Eamon's 5 x 3 min session as the watch recorded it (Garmin autolap in warm up / cool down).
const LAPS = [
  lap(1.0, 383, 120), lap(0.95, 338, 138),
  lap(0.74, 181, 169), lap(0.22, 119, 145, 'RECOVERY'),
  lap(0.76, 180, 172), lap(0.22, 120, 152, 'RECOVERY'),
  lap(0.75, 180, 176), lap(0.21, 120, 157, 'RECOVERY'),
  lap(0.75, 180, 174), lap(0.22, 120, 160, 'RECOVERY'),
  lap(0.76, 180, 177), lap(0.2, 120, 162, 'RECOVERY'),
  lap(1.0, 353, 161), lap(0.29, 110, 165),
];
const t = (type, seconds) => ({ type, measure: { by: 'time', seconds } });
const PLAN = { steps: [t('warmup', 720), { type: 'repeat', reps: 5, steps: [t('run', 180), t('recovery', 120)] }, t('cooldown', 600)] };

const shape = (r) => r.rows.map((x) => `${x.label}${x.n ? ` ${x.n}` : ''}:${x.laps.length}`);

test('expands repeats', () => {
  assert.equal(expandSteps(PLAN).length, 12);
});

test('matches laps to the planned steps', () => {
  const r = intervalRows(LAPS, PLAN);
  assert.equal(r.structured, true);
  assert.deepEqual(shape(r), ['Warm Up:2', 'Run 1:1', 'Recovery:1', 'Run 2:1', 'Recovery:1', 'Run 3:1', 'Recovery:1', 'Run 4:1', 'Recovery:1', 'Run 5:1', 'Recovery:1', 'Cool Down:2']);
  assert.equal(r.rows[0].seconds, 721);
  assert.equal(r.rows[0].km, 1.95);
  assert.equal(r.total.km, 8.07);
});

test('falls back to Intervals lap types without a plan', () => {
  const r = intervalRows(LAPS, null);
  assert.deepEqual(shape(r), ['Warm Up:2', 'Run 1:1', 'Recovery:1', 'Run 2:1', 'Recovery:1', 'Run 3:1', 'Recovery:1', 'Run 4:1', 'Recovery:1', 'Run 5:1', 'Recovery:1', 'Cool Down:2']);
});

test('falls back when laps do not fit the plan', () => {
  const plan = { steps: [t('warmup', 1800), { type: 'repeat', reps: 5, steps: [t('run', 180), t('recovery', 120)] }, t('cooldown', 600)] };
  const r = intervalRows(LAPS, plan);
  assert.equal(r.rows[0].label, 'Warm Up');
  assert.equal(r.rows[0].laps.length, 2);
});

test('easy run stays as plain laps', () => {
  const laps = [lap(1, 360, 140), lap(1, 355, 142), lap(0.5, 180, 145)];
  const r = intervalRows(laps, { steps: [t('run', 900)] });
  assert.equal(r.structured, false);
  assert.deepEqual(r.rows.map((x) => x.label), ['Lap 1', 'Lap 2', 'Lap 3']);
  assert.equal(r.total.seconds, 895);
});

test('HR is time weighted', () => {
  assert.equal(sumLaps([lap(1, 300, 100), lap(1, 100, 200)]).avgHr, 125);
});

test('export labels warm up and cool down laps, not as work', async () => {
  const { runReport } = await import('../planner/export.js');
  const text = runReport({ session: { id: 's', date: '2026-12-08', run: { name: 'Intervals', kind: 'intervals', ...PLAN }, result: {} }, act: { id: 'a', km: 8.07, seconds: 2684, laps: LAPS } });
  assert.match(text, /INTERVALS/);
  assert.match(text, /Warm Up\s+\| 1\.95 \| 12:01/);
  assert.match(text, /Total\s+\| 8\.07/);
  assert.match(text, /\n1\s+\| 1\.00 .*\| Warm Up\n/);
  assert.match(text, /\n14\s+\| 0\.29 .*\| Cool Down/);
  assert.match(text, /\n3\s+\| 0\.74 .*\| Run 1\n/);
  assert.doesNotMatch(text, /\| work/i);
});
