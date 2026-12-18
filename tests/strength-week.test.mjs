import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyPlanner, addSession, setStatus, strengthWeekFor, retargetStrength } from '../planner/model.js';

const FRI = '2026-12-18'; // this week Mon 14 Dec
const lastWeekB = { date: '2026-12-10T08:00:00.000Z', week: 5, session: 'B' };

test('program week moves on once the calendar week it was trained in is over', () => {
  assert.equal(strengthWeekFor([lastWeekB], 5, FRI), 6);
  assert.equal(strengthWeekFor([], 5, FRI), 5);
  // trained this calendar week: stay put
  assert.equal(strengthWeekFor([{ date: '2026-12-15T08:00:00.000Z', week: 5, session: 'A' }], 5, FRI), 5);
  // several stale weeks roll through
  assert.equal(strengthWeekFor([lastWeekB, { date: '2026-12-11T08:00:00.000Z', week: 6, session: 'A' }], 5, FRI), 7);
  // custom sessions do not use up a program week
  assert.equal(strengthWeekFor([{ date: '2026-12-10T08:00:00.000Z', week: 5, session: 'C1', name: 'Hips' }], 5, FRI), 5);
});

test('Sydney day decides the week: Sunday night in Sydney is still last week', () => {
  // 2026-12-13T12:30Z is Sun 23:30 in Sydney
  assert.equal(strengthWeekFor([{ date: '2026-12-13T12:30:00.000Z', week: 3, session: 'A' }], 3, '2026-12-14'), 4);
  // 2026-12-13T13:30Z is Mon 00:30 in Sydney
  assert.equal(strengthWeekFor([{ date: '2026-12-13T13:30:00.000Z', week: 3, session: 'A' }], 3, '2026-12-14'), 3);
});

test('planned sessions this week follow the current program week, started ones stay', () => {
  const p = emptyPlanner();
  const b = addSession(p, { date: FRI, type: 'strength', strength: { session: 'B', programWeek: 5 } });
  const a = addSession(p, { date: '2026-12-16', type: 'strength', strength: { session: 'A', programWeek: 5 } });
  const old = addSession(p, { date: '2026-12-09', type: 'strength', strength: { session: 'A', programWeek: 5 } });
  const done = addSession(p, { date: '2026-12-15', type: 'strength', strength: { session: 'B', programWeek: 5 } });
  setStatus(p, done.id, 'completed', {});
  const custom = addSession(p, { date: FRI, type: 'strength', strength: { session: 'C1', programWeek: 5, custom: { name: 'x', exercises: [] } } });
  const n = retargetStrength(p, 6, FRI, (letter) => letter === 'A');
  assert.equal(n, 1);
  assert.equal(p.sessions[b.id].strength.programWeek, 6);
  assert.equal(p.sessions[a.id].strength.programWeek, 5); // A had sets ticked
  assert.equal(p.sessions[old.id].strength.programWeek, 5); // last week left alone
  assert.equal(p.sessions[done.id].strength.programWeek, 5); // finished left alone
  assert.equal(p.sessions[custom.id].strength.programWeek, 5);
});
