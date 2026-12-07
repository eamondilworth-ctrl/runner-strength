import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSummary, loadNote } from '../planner/load.js';

const T = '2026-12-04';
const run = (date, load, extra = {}) => ({ date, start: `${date}T06:00:00`, load, ...extra });

test('7-day load against the 4-week weekly average', () => {
  const s = loadSummary([run('2026-12-03', 60), run('2026-12-01', 60), run('2026-11-25', 40), run('2026-11-18', 40), run('2026-11-10', 40), run('2026-11-01', 999)], T);
  assert.equal(s.week, 120);
  assert.equal(s.avg, 60); // (60+60+40+40+40)/4; 1 Nov is outside the window
  assert.equal(s.ratio, 2);
  assert.match(loadNote(s), /100% above your 4-week average/);
  assert.equal(s.fitness, null);
});

test('fitness and fatigue from the latest run; quiet when load is steady', () => {
  const s = loadSummary([run('2026-12-03', 50, { ctl: 40.4, atl: 52.2 }), run('2026-11-26', 50, { ctl: 39, atl: 45 }), run('2026-11-20', 50), run('2026-11-12', 50), run('2026-10-10', 30)], T);
  assert.deepEqual([s.fitness, s.fatigue, s.form, s.asOf], [40, 52, -12, '2026-12-03']);
  assert.equal(loadNote(s), '');
  assert.equal(loadSummary([], T), null);
});

test('short history: no fitness/form and no ramp warning yet', () => {
  const s = loadSummary([run('2026-12-03', 60, { ctl: 4, atl: 18 }), run('2026-12-01', 60, { ctl: 2, atl: 9 })], T);
  assert.equal(s.settled, false);
  assert.equal(s.since, '2026-12-01');
  assert.deepEqual([s.fitness, s.fatigue, s.form, s.ratio], [null, null, null, null]);
  assert.equal(loadNote(s), '');
});
