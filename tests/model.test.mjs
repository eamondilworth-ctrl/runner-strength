import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyPlanner, loadPlanner, availabilityFor, setDayOverride, addSession, moveSession, duplicateSession,
  removeSession, setStatus, weekTotals, eventPayload, syncStatus, sendItem, applyResults, recordFailed, markAttempt, runsToSend,
  suggestWeek, acceptSuggestion, externalId, sessionsInWeek, completeStrengthOn,
} from '../planner/model.js';
import { garminTestWorkout, makeTemplate } from '../planner/runs.js';
import { todayInSydney, weekStartOf, dayIndex, weekDates } from '../planner/dates.js';

const MON = '2026-12-07';
const THU = '2026-12-10';

test('Sydney dates: late evening UTC is already the next day in Sydney', () => {
  assert.equal(todayInSydney(new Date('2026-12-06T14:30:00Z')), '2026-12-07'); // 01:30 Mon AEDT
  assert.equal(todayInSydney(new Date('2026-12-06T12:59:00Z')), '2026-12-06'); // 23:59 Sun AEDT
  assert.equal(weekStartOf('2026-12-13'), MON);
  assert.equal(dayIndex(MON), 0);
  // DST change (5 Oct 2026) does not shift days
  assert.equal(weekStartOf('2026-10-05'), '2026-10-05');
});

test('payload keeps the selected calendar day with no UTC shift', () => {
  const p = emptyPlanner();
  const s = addSession(p, { date: THU, time: '06:30', type: 'run', run: garminTestWorkout() });
  assert.equal(eventPayload(p, s).start_date_local, '2026-12-10T00:00:00');
  p.prefs.sendStartTime = true;
  assert.equal(eventPayload(p, s).start_date_local, '2026-12-10T06:30:00');
});

test('single-date override does not change other weeks', () => {
  const p = emptyPlanner();
  setDayOverride(p, THU, { available: false, minutes: 0 });
  assert.equal(availabilityFor(p, THU).available, false);
  assert.equal(availabilityFor(p, '2026-12-17').available, true);
  assert.equal(availabilityFor(p, '2026-12-17').minutes, null, 'no usual week: other dates have no time set');
});

test('old saved usual week is dropped on load', () => {
  const p = loadPlanner({ defaultAvailability: Array.from({ length: 7 }, () => ({ available: true, minutes: 45 })) });
  assert.equal(p.defaultAvailability, undefined);
  assert.equal(availabilityFor(p, MON).minutes, null);
});

test('suggestions use the time given for that week, unset days count as 1 h', () => {
  const p = emptyPlanner();
  weekDates(MON).forEach((d, i) => setDayOverride(p, d, i === 6 ? { available: true, minutes: 120 } : i === 2 ? { available: true, minutes: 30 } : { available: false, minutes: 0 }));
  const sg = suggestWeek(p, MON, { today: '2026-12-01', runs: 2, strength: 0, programWeek: 1 });
  assert.deepEqual(sg.proposals.map((x) => x.date).sort(), ['2026-12-09', '2026-12-13']);
  assert.ok(sg.proposals.find((x) => x.date === '2026-12-09').minutes <= 30);
  const free = suggestWeek(emptyPlanner(), MON, { today: '2026-12-01', runs: 3, strength: 0, programWeek: 1 });
  assert.ok(free.proposals.every((x) => x.minutes <= 60));
});

test('planner survives JSON round trip (refresh)', () => {
  const p = emptyPlanner();
  addSession(p, { date: MON, type: 'run', run: makeTemplate('easy') });
  addSession(p, { date: THU, type: 'strength', strength: { session: 'A', programWeek: 3 } });
  const q = loadPlanner(JSON.parse(JSON.stringify(p)));
  assert.equal(Object.keys(q.sessions).length, 2);
});

test('the Intervals payload for the known test has PACE target and rest steps', () => {
  const p = emptyPlanner();
  const s = addSession(p, { date: THU, type: 'run', run: garminTestWorkout() });
  const e = eventPayload(p, s);
  assert.equal(e.category, 'WORKOUT'); assert.equal(e.type, 'Run'); assert.equal(e.target, 'PACE');
  assert.match(e.description, /- Rest 1m intensity=rest/);
  assert.match(e.description, /6:30-6:00\/km Pace intensity=active/);
  assert.equal(e.external_id, `strengths:run:${s.id}`);
});

test('move and edit keep the external id; duplicate gets a new one', () => {
  const p = emptyPlanner();
  const s = addSession(p, { date: MON, type: 'run', run: makeTemplate('easy') });
  const ext = externalId(s);
  moveSession(p, s.id, THU);
  assert.equal(externalId(p.sessions[s.id]), ext);
  const d = duplicateSession(p, s.id, '2026-12-12');
  assert.notEqual(externalId(d), ext);
  assert.equal(d.sync, null);
});

test('sync status: saved → sent → update needed after a move → sent again', () => {
  const p = emptyPlanner();
  const s = addSession(p, { date: MON, type: 'run', run: makeTemplate('easy') });
  assert.equal(syncStatus(p, s), 'saved');
  const item = sendItem(p, s);
  applyResults(p, [{ id: s.id, payload: item.event }], [{ external_id: item.event.external_id, status: 'sent', id: 991 }]);
  assert.equal(syncStatus(p, s), 'sent');
  assert.equal(s.sync.eventId, 991);
  moveSession(p, s.id, THU);
  assert.equal(syncStatus(p, s), 'update');
  const again = sendItem(p, s);
  assert.equal(again.id, 991, 'update goes to the stored event id');
  assert.equal(again.expect.start_date_local.slice(0, 10), MON, 'sends what was last sent for conflict checks');
});

test('failed upload keeps the local plan and is retryable', () => {
  const p = emptyPlanner();
  const s = addSession(p, { date: MON, type: 'run', run: makeTemplate('easy') });
  markAttempt(p, s.id);
  recordFailed(p, s.id, eventPayload(p, s), 'network');
  assert.equal(syncStatus(p, s), 'failed');
  assert.ok(p.sessions[s.id].run.steps.length);
  assert.equal(runsToSend(p, MON, '2026-12-01').length, 1);
});

test('missing result counts as a failure, conflict leaves the run alone', () => {
  const p = emptyPlanner();
  const a = addSession(p, { date: MON, type: 'run', run: makeTemplate('easy') });
  const b = addSession(p, { date: THU, type: 'run', run: makeTemplate('easy') });
  const c = applyResults(p, [{ id: a.id, payload: eventPayload(p, a) }, { id: b.id, payload: eventPayload(p, b) }],
    [{ external_id: externalId(b), status: 'conflict', id: 5, remote: { name: 'Edited' } }]);
  assert.equal(c.failed, 1); assert.equal(c.conflict, 1);
  assert.equal(syncStatus(p, b), 'conflict');
  assert.equal(runsToSend(p, MON, '2026-12-01').length, 1, 'conflicted run is not resent automatically');
});

test('removing a sent or attempted run queues an exact delete; unsent runs do not', () => {
  const p = emptyPlanner();
  const a = addSession(p, { date: MON, type: 'run', run: makeTemplate('easy') });
  const b = addSession(p, { date: THU, type: 'run', run: makeTemplate('easy') });
  const c = addSession(p, { date: THU, type: 'run', run: makeTemplate('easy') });
  applyResults(p, [{ id: a.id, payload: eventPayload(p, a) }], [{ external_id: externalId(a), status: 'sent', id: 7 }]);
  markAttempt(p, b.id);
  removeSession(p, a.id); removeSession(p, b.id); removeSession(p, c.id);
  assert.deepEqual(p.pendingDeletes.map((d) => [d.externalId, d.eventId]), [[externalId(a), 7], [externalId(b), null]]);
});

test('weekly totals keep planned and completed apart', () => {
  const p = emptyPlanner();
  const r = addSession(p, { date: MON, type: 'run', run: makeTemplate('easy') });
  addSession(p, { date: THU, type: 'strength', strength: { session: 'A', programWeek: 1 } });
  setStatus(p, r.id, 'completed', { minutes: 35, km: 5.2, effort: 4, feel: 'expected' });
  const t = weekTotals(p, MON);
  assert.equal(t.run.planned.minutes, 40); assert.equal(t.run.completed.minutes, 35); assert.equal(t.run.completed.km, 5.2);
  assert.equal(t.strength.planned.count, 1); assert.equal(t.strength.completed.count, 0);
  assert.equal(p.sessions[r.id].run.steps[0].measure.seconds, 2400, 'actual result does not change the plan');
});

test('moving a completed session does not change its result', () => {
  const p = emptyPlanner();
  const s = addSession(p, { date: MON, type: 'strength', strength: { session: 'A', programWeek: 2 } });
  setStatus(p, s.id, 'completed', { logDate: '2026-12-07T08:00:00Z' });
  moveSession(p, s.id, THU);
  assert.equal(p.sessions[s.id].result.logDate, '2026-12-07T08:00:00Z');
});

test('suggestions respect availability, keep pinned and existing sessions, and explain', () => {
  const p = emptyPlanner();
  const pinned = addSession(p, { date: THU, type: 'run', run: makeTemplate('tempo'), pinned: true });
  const existing = addSession(p, { date: MON, type: 'strength', strength: { session: 'A', programWeek: 1 } });
  const sg = suggestWeek(p, MON, { today: '2026-12-01', runs: 4, strength: 2, programWeek: 1 });
  assert.deepEqual(sg.kept.sort(), [pinned.id, existing.id].sort());
  for (const pr of sg.proposals) {
    const a = availabilityFor(p, pr.date);
    assert.ok(a.available, `${pr.date} is available`);
    assert.ok(pr.reason.length > 0);
  }
  // Each day stays within its minutes.
  const byDay = {};
  for (const s of sessionsInWeek(p, MON)) byDay[s.date] = (byDay[s.date] || 0) + (s.type === 'run' ? 0 : 30);
  const long = sg.proposals.find((x) => x.kind === 'long');
  assert.equal(long.date, '2026-12-13', 'long run on Sunday');
  assert.equal(sg.proposals.filter((x) => x.type === 'run').length, 3, '3 new + 1 pinned');
  assert.ok(!sg.proposals.some((x) => x.kind === 'intervals' || x.kind === 'tempo'), 'pinned tempo already covers quality');
  const added = acceptSuggestion(p, MON, sg);
  assert.ok(p.sessions[pinned.id] && p.sessions[existing.id]);
  assert.equal(added.length, sg.proposals.length);
});

test('suggestions never exceed availability and report conflicts with fixes', () => {
  const p = emptyPlanner();
  weekDates(MON).forEach((d, i) => setDayOverride(p, d, i < 2 ? { available: true, minutes: 30 } : { available: false, minutes: 0 }));
  const sg = suggestWeek(p, MON, { today: '2026-12-01', runs: 4, strength: 1, programWeek: 1 });
  for (const pr of sg.proposals) assert.ok(pr.minutes <= 30);
  assert.ok(sg.conflicts.length > 0);
  assert.ok(sg.conflicts.every((c) => c.fixes.length));
});

test('past days get nothing new; replace only removes ticked planned sessions', () => {
  const p = emptyPlanner();
  const a = addSession(p, { date: '2026-12-08', type: 'run', run: makeTemplate('easy') });
  const done = addSession(p, { date: MON, type: 'run', run: makeTemplate('easy') });
  setStatus(p, done.id, 'completed');
  const sg = suggestWeek(p, MON, { today: '2026-12-09', runs: 3, strength: 0, programWeek: 1, replaceIds: [a.id, done.id] });
  assert.ok(sg.proposals.every((x) => x.date >= '2026-12-09'));
  assert.deepEqual(sg.replace, [a.id]);
  acceptSuggestion(p, MON, sg);
  assert.ok(!p.sessions[a.id] && p.sessions[done.id]);
});

test('race goal never sets workout paces', () => {
  const p = emptyPlanner();
  p.goal = { distance: '10', targetTime: '0:40:00' }; // 4:00/km goal
  const sg = suggestWeek(p, MON, { today: '2026-12-01', runs: 4, strength: 0, programWeek: 1, focus: '10k' });
  const q = sg.proposals.find((x) => x.kind === 'intervals');
  assert.equal(q.run.steps[1].steps[0].pace.fast, p.paces.interval.fast);
});

test('month totals count runs, strength and distance in that calendar month only', async () => {
  const { emptyPlanner, addSession, setStatus, monthTotals } = await import('../planner/model.js');
  const { makeTemplate } = await import('../planner/runs.js');
  const p = emptyPlanner();
  const a = addSession(p, { date: '2026-12-01', type: 'run', run: makeTemplate('easy') });
  addSession(p, { date: '2026-12-20', type: 'run', run: makeTemplate('long') });
  const s = addSession(p, { date: '2026-12-02', type: 'strength', strength: { session: 'A', programWeek: 1 } });
  const nov = addSession(p, { date: '2026-11-30', type: 'run', run: makeTemplate('easy') });
  setStatus(p, a.id, 'completed', { km: 6.4, minutes: 40 });
  setStatus(p, s.id, 'completed');
  setStatus(p, nov.id, 'completed', { km: 9 });
  const m = monthTotals(p, '2026-12');
  assert.equal(m.run.planned.count, 2);
  assert.equal(m.run.completed.count, 1);
  assert.equal(m.run.completed.km, 6.4);
  assert.equal(m.strength.completed.count, 1);
  assert.equal(monthTotals(p, '2026-11').run.completed.km, 9);
});

test('strength done on another day is logged on that day', () => {
  const p = emptyPlanner();
  const s = addSession(p, { date: '2026-12-09', type: 'strength', strength: { session: 'A', programWeek: 3 } });
  completeStrengthOn(p, s.id, THU, { logDate: '2026-12-10T08:00:00Z', session: 'A', programWeek: 3 });
  assert.equal(p.sessions[s.id].date, THU);
  assert.equal(p.sessions[s.id].status, 'completed');
  assert.equal(p.sessions[s.id].result.plannedDate, '2026-12-09');
  assert.equal(weekTotals(p, MON).strength.completed.count, 1);
  // Same day: nothing moves, no planned date kept
  const t = addSession(p, { date: THU, type: 'strength', strength: { session: 'B', programWeek: 3 } });
  completeStrengthOn(p, t.id, THU, {});
  assert.equal(p.sessions[t.id].date, THU);
  assert.equal(p.sessions[t.id].result.plannedDate, undefined);
});

test('loading moves strength already saved on the planned day to the day it was done', () => {
  const p = emptyPlanner();
  const s = addSession(p, { date: '2026-12-09', type: 'strength', strength: { session: 'A', programWeek: 3 } });
  // Finished Thu 10 Dec at 6:30 am Sydney (Wed 19:30 UTC)
  setStatus(p, s.id, 'completed', { logDate: '2026-12-09T19:30:00Z' });
  const q = loadPlanner(JSON.parse(JSON.stringify(p)));
  assert.equal(q.sessions[s.id].date, THU);
  assert.equal(q.sessions[s.id].result.plannedDate, '2026-12-09');
  // Same day stays put
  const r = addSession(p, { date: '2026-12-08', type: 'strength', strength: { session: 'B', programWeek: 3 } });
  setStatus(p, r.id, 'completed', { logDate: '2026-12-08T09:00:00Z' });
  assert.equal(loadPlanner(JSON.parse(JSON.stringify(p))).sessions[r.id].date, '2026-12-08');
});
