import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeWellness, wellnessFor, sleepText } from '../planner/wellness.js';

const days = [
  ...[1, 2, 3, 4, 5, 6, 7].map((d) => ({ date: `2026-12-0${d}`, sleepSecs: 7 * 3600, hrv: 60, restingHR: 48 })),
  { date: '2026-12-08', sleepSecs: 6 * 3600 + 5 * 60, sleepScore: 71, hrv: 52, restingHR: 51 },
];

test('merge keeps recent days and drops empty ones', () => {
  const w = mergeWellness({ '2026-05-01': { sleep: 1, hrv: 1, rhr: 1, score: null }, '2026-10-01': { sleep: 2, hrv: 2, rhr: 2, score: null } }, [...days, { date: '2026-12-09' }, { date: 'bad', hrv: 3 }], '2026-12-08');
  assert.equal(w['2026-05-01'], undefined); // past the 26 weeks kept
  assert.equal(w['2026-10-01'].hrv, 2); // kept for the Overview trends
  assert.equal(w['2026-12-09'], undefined);
  assert.deepEqual(w['2026-12-08'], { sleep: 21900, score: 71, hrv: 52, rhr: 51 });
});

test('run day values with plain 7-day averages', () => {
  const w = wellnessFor(mergeWellness({}, days, '2026-12-08'), '2026-12-08');
  assert.deepEqual(w, { sleep: 21900, score: 71, hrv: 52, rhr: 51, avg: { sleep: 25200, hrv: 60, rhr: 48 } });
  assert.equal(sleepText(21900), '6 h 5 min');
  assert.equal(wellnessFor({}, '2026-12-08'), null);
  // Too few days before it: no average.
  assert.deepEqual(wellnessFor(mergeWellness({}, days.slice(6), '2026-12-08'), '2026-12-08').avg, { sleep: null, hrv: null, rhr: null });
});

test('Body Battery is kept when Intervals has it', () => {
  const w = mergeWellness({}, [...days.map((d) => ({ ...d, bodyBattery: 70 })), { date: '2026-12-08', sleepSecs: 6 * 3600, hrv: 52, restingHR: 51, bodyBattery: 55, bodyBatteryLow: 20 }], '2026-12-08');
  assert.equal(w['2026-12-08'].bb, 55);
  const f = wellnessFor(w, '2026-12-08');
  assert.equal(f.bb, 55); assert.equal(f.bbLow, 20); assert.equal(f.avg.bb, 70);
  assert.equal(mergeWellness({}, days, '2026-12-08')['2026-12-08'].bb, undefined);
});
