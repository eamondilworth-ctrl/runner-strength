import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyPlanner, addSession, setStatus, removeSession, sessionsOn } from '../planner/model.js';
import { matchActivities, matchStrength, slimActivity, slimLaps, dropOldLaps, linkCandidates, moveActivity, unlinkActivity } from '../planner/activities.js';
import { makeTemplate } from '../planner/runs.js';

const act = (id, start, minutes, km, extra = {}) => ({ id, type: 'Run', name: 'Morning Run', start_date_local: start, moving_time: minutes * 60, distance: km * 1000, average_heartrate: 150.4, max_heartrate: 172, ...extra });

function plan() {
  const p = emptyPlanner();
  const easy = addSession(p, { date: '2026-12-03', type: 'run', run: makeTemplate('easy') });
  const long = addSession(p, { date: '2026-12-06', type: 'run', run: makeTemplate('long') });
  return { p, easy, long };
}

test('a run on a planned day ticks that run off with the watch numbers', () => {
  const { p, easy, long } = plan();
  const r = matchActivities(p, [act('i1', '2026-12-03T06:10:00', 42, 7.03)], { today: '2026-12-04' });
  assert.deepEqual(r.matched, [{ id: easy.id, activityId: 'i1' }]);
  const s = p.sessions[easy.id];
  assert.equal(s.status, 'completed');
  assert.equal(s.result.minutes, 42);
  assert.equal(s.result.km, 7.03); // two decimals, like Garmin
  assert.equal(s.result.activity.avgHr, 150);
  assert.equal(s.result.activity.pace, Math.round(2520 / 7.03));
  assert.equal(p.sessions[long.id].status, 'planned');
  // Running the match again changes nothing.
  assert.deepEqual(matchActivities(p, [act('i1', '2026-12-03T06:10:00', 42, 7.03)], { today: '2026-12-04' }), { matched: [], added: [] });
});

test('Intervals pairing wins, then the closest length on the same day', () => {
  const p = emptyPlanner();
  const a = addSession(p, { date: '2026-12-03', type: 'run', run: makeTemplate('easy') });
  const b = addSession(p, { date: '2026-12-03', type: 'run', run: makeTemplate('long') });
  const c = addSession(p, { date: '2026-12-05', type: 'run', run: makeTemplate('easy') });
  c.sync = { eventId: 555 };
  const r = matchActivities(p, [
    act('long', '2026-12-03T07:00:00', 95, 15),
    act('paired', '2026-12-04T06:00:00', 40, 6.5, { paired_event_id: 555 }),
  ], { today: '2026-12-05' });
  assert.deepEqual(r.matched.map((m) => [m.activityId, m.id]), [['long', b.id], ['paired', c.id]]);
  assert.equal(p.sessions[a.id].status, 'planned');
});

test('a run with nothing planned is added as a completed unplanned run', () => {
  const { p } = plan();
  const r = matchActivities(p, [act('i9', '2026-12-02T18:30:00', 30, 5)], { today: '2026-12-04' });
  assert.equal(r.added.length, 1);
  const [s] = sessionsOn(p, '2026-12-02');
  assert.equal(s.unplanned, true);
  assert.equal(s.status, 'completed');
  assert.equal(s.time, '18:30');
  assert.equal(s.result.activity.id, 'i9');
});

test('skipped runs are left alone, hand-ticked runs get the watch data, other sports and the future are ignored', () => {
  const { p, easy, long } = plan();
  setStatus(p, long.id, 'skipped');
  setStatus(p, easy.id, 'completed', { effort: 4, note: 'nice' });
  const r = matchActivities(p, [
    act('ride', '2026-12-03T08:00:00', 60, 20, { type: 'Ride' }),
    act('e', '2026-12-03T06:00:00', 40, 6.2),
    act('future', '2026-12-09T06:00:00', 40, 6.2),
  ], { today: '2026-12-04', addUnplanned: false });
  assert.deepEqual(r.matched.map((m) => m.activityId), ['e']);
  const s = p.sessions[easy.id];
  assert.equal(s.result.effort, 4, 'feedback kept');
  assert.equal(s.result.note, 'nice');
  assert.equal(s.result.activity.id, 'e');
  assert.equal(p.sessions[long.id].status, 'skipped');
});

test('unlinking or removing remembers the run so it is never matched again', () => {
  const { p, easy } = plan();
  matchActivities(p, [act('i1', '2026-12-03T06:10:00', 42, 7)], { today: '2026-12-04' });
  setStatus(p, easy.id, 'planned');
  assert.deepEqual(p.ignoredActivities, ['i1']);
  assert.equal(p.sessions[easy.id].result, null);
  assert.equal(matchActivities(p, [act('i1', '2026-12-03T06:10:00', 42, 7)], { today: '2026-12-04' }).matched.length, 0);

  const r = matchActivities(p, [act('i2', '2026-12-01T06:00:00', 30, 5)], { today: '2026-12-04' });
  removeSession(p, r.added[0].id);
  assert.ok(p.ignoredActivities.includes('i2'));
  assert.equal(matchActivities(p, [act('i2', '2026-12-01T06:00:00', 30, 5)], { today: '2026-12-04' }).added.length, 0);
});

test('slim helpers', () => {
  const a = slimActivity({ id: 'i1', type: 'Run', start_date_local: '2026-12-03T06:00:00', distance: 10000, moving_time: 3000, average_cadence: 86 });
  assert.equal(a.pace, 300);
  assert.equal(a.cadence, 172, 'Garmin half-cadence doubled to steps per minute');
  assert.deepEqual(slimLaps([{ distance: 1000, moving_time: 290, average_heartrate: 155.2, type: 'WORK' }, {}]), [{ type: 'WORK', label: null, km: 1, seconds: 290, pace: 290, avgHr: 155 }]);
});

test('the watch name is kept, and filled in on runs linked before it was known', () => {
  const { p, easy } = plan();
  matchActivities(p, [act('i1', '2026-12-03T06:10:00', 42, 7)], { today: '2026-12-04' });
  assert.equal(p.sessions[easy.id].result.activity.device, null);
  matchActivities(p, [act('i1', '2026-12-03T06:10:00', 42, 7, { device_name: 'Garmin Forerunner 265' })], { today: '2026-12-04' });
  assert.equal(p.sessions[easy.id].result.activity.device, 'Garmin Forerunner 265');
});

test('splits older than six weeks are dropped from the saved plan', () => {
  const p = emptyPlanner();
  const old = addSession(p, { date: '2026-10-01', type: 'run', run: makeTemplate('easy') });
  const recent = addSession(p, { date: '2026-12-01', type: 'run', run: makeTemplate('easy') });
  for (const s of [old, recent]) p.sessions[s.id].result = { activity: { id: `a-${s.id}`, laps: [{ km: 1, seconds: 300 }] } };
  assert.equal(dropOldLaps(p, '2026-12-09'), 1);
  assert.equal(p.sessions[old.id].result.activity.laps, undefined);
  assert.equal(p.sessions[old.id].result.activity.id, `a-${old.id}`, 'the run itself stays');
  assert.equal(p.sessions[recent.id].result.activity.laps.length, 1);
  assert.equal(dropOldLaps(p, '2026-12-09'), 0, 'nothing more to drop');
});

test('a run linked when distance had one decimal gets the exact figure on the next check', () => {
  const { p, easy } = plan();
  matchActivities(p, [act('i1', '2026-12-03T06:10:00', 42, 7.04)], { today: '2026-12-04' });
  const s = p.sessions[easy.id];
  s.result.km = 7; s.result.activity.km = 7; // as saved by the old app
  matchActivities(p, [act('i1', '2026-12-03T06:10:00', 42, 7.04)], { today: '2026-12-04' });
  assert.equal(s.result.activity.km, 7.04);
  assert.equal(s.result.km, 7.04);
});

test('a run reprocessed in Intervals shows the new numbers on the next check', () => {
  const { p, easy } = plan();
  matchActivities(p, [act('i1', '2026-12-03T06:10:00', 42, 7.04, { total_elevation_gain: 53 })], { today: '2026-12-04' });
  const s = p.sessions[easy.id];
  s.result.activity.laps = [{ km: 1 }];
  const r = matchActivities(p, [act('i1', '2026-12-03T06:10:00', 42, 7.04, { total_elevation_gain: 75.4, name: 'Easy loop' })], { today: '2026-12-04' });
  assert.deepEqual(r, { matched: [], added: [] });
  assert.equal(s.result.activity.elev, 75);
  assert.equal(s.result.activity.name, 'Easy loop');
  assert.deepEqual(s.result.activity.laps, [{ km: 1 }]); // same distance and time: splits kept
  matchActivities(p, [act('i1', '2026-12-03T06:10:00', 43, 7.1)], { today: '2026-12-04' });
  assert.equal(s.result.km, 7.1);
  assert.equal(s.result.minutes, 43);
  assert.equal(s.result.activity.laps, undefined);
});

test('watch strength workout links to the finished strength session that day', () => {
  const p = emptyPlanner();
  const wed = addSession(p, { date: '2026-12-09', type: 'strength', strength: { session: 'A', programWeek: 3 } });
  const thu = addSession(p, { date: '2026-12-10', type: 'strength', strength: { session: 'B', programWeek: 3 } });
  setStatus(p, thu.id, 'completed', {});
  const w = { id: 'i9', type: 'WeightTraining', name: 'Strength', start_date_local: '2026-12-10T07:05:00', moving_time: 1980, average_heartrate: 111.6, max_heartrate: 140, calories: 205 };
  const run = act('i1', '2026-12-10T06:00:00', 30, 5);
  assert.deepEqual(matchStrength(p, [run, w], { today: '2026-12-10' }), [{ id: thu.id, activityId: 'i9' }]);
  assert.deepEqual(p.sessions[thu.id].result.watch.avgHr, 112);
  assert.equal(p.sessions[thu.id].result.watch.seconds, 1980);
  assert.equal(p.sessions[wed.id].result, null, 'planned session untouched');
  // Second check: no new link, numbers refreshed
  assert.deepEqual(matchStrength(p, [{ ...w, calories: 220 }], { today: '2026-12-10' }), []);
  assert.equal(p.sessions[thu.id].result.watch.calories, 220);
  // Not finished in the app yet: nothing linked, nothing created
  const q = emptyPlanner();
  addSession(q, { date: '2026-12-10', type: 'strength', strength: { session: 'A', programWeek: 3 } });
  assert.deepEqual(matchStrength(q, [w], { today: '2026-12-10' }), []);
  assert.equal(Object.keys(q.sessions).length, 1);
  // Runs never pick up strength workouts
  assert.deepEqual(matchActivities(q, [w], { today: '2026-12-10' }), { matched: [], added: [] });
});

test('a free run can be linked to a planned run later in the week, and unlinked again', () => {
  const p = emptyPlanner();
  const easy = addSession(p, { date: '2026-12-17', type: 'run', run: makeTemplate('easy') });
  const long = addSession(p, { date: '2026-12-20', type: 'run', run: makeTemplate('long') });
  long.sync = { sentHash: 'h', eventId: 99 };
  addSession(p, { date: '2026-12-30', type: 'run', run: makeTemplate('long') }); // too far away
  const r = matchActivities(p, [act('free', '2026-12-15T06:00:00', 110, 18.2)], { today: '2026-12-15' });
  const freeId = r.added[0].id;
  p.sessions[freeId].result.effort = 6;

  const list = linkCandidates(p, freeId);
  assert.deepEqual(list.map((c) => c.id), [easy.id, long.id]);
  assert.equal(list.find((c) => c.best).id, long.id); // closest in distance

  const m = moveActivity(p, freeId, long.id);
  assert.equal(m.removedEvent, true);
  assert.equal(p.sessions[freeId], undefined); // the unplanned entry is gone
  const s = p.sessions[long.id];
  assert.equal(s.status, 'completed');
  assert.equal(s.date, '2026-12-15');
  assert.equal(s.result.plannedDate, '2026-12-20');
  assert.equal(s.result.activity.id, 'free');
  assert.equal(s.result.km, 18.2);
  assert.equal(s.result.effort, 6);
  assert.equal(s.sync, null);
  assert.deepEqual(p.pendingDeletes.map((d) => d.eventId), [99]);
  assert.ok(!p.ignoredActivities.includes('free'));
  // The next check for runs leaves it where it is.
  assert.deepEqual(matchActivities(p, [act('free', '2026-12-15T06:00:00', 110, 18.2)], { today: '2026-12-15' }), { matched: [], added: [] });

  const u = unlinkActivity(p, long.id);
  assert.equal(p.sessions[long.id].status, 'planned');
  assert.equal(p.sessions[long.id].date, '2026-12-20');
  assert.equal(p.sessions[long.id].result, null);
  assert.equal(u.unplanned, true);
  assert.equal(u.date, '2026-12-15');
  assert.equal(u.result.activity.id, 'free');
  assert.equal(u.result.effort, 6);
});

test('a run matched to the wrong planned run can move to another one', () => {
  const p = emptyPlanner();
  const easy = addSession(p, { date: '2026-12-15', type: 'run', run: makeTemplate('easy') });
  const long = addSession(p, { date: '2026-12-20', type: 'run', run: makeTemplate('long') });
  matchActivities(p, [act('x', '2026-12-15T06:00:00', 110, 18.2)], { today: '2026-12-15' });
  assert.equal(p.sessions[easy.id].status, 'completed');
  const m = moveActivity(p, easy.id, long.id);
  assert.equal(m.removedEvent, false);
  assert.equal(p.sessions[easy.id].status, 'planned');
  assert.equal(p.sessions[easy.id].date, '2026-12-15');
  assert.equal(p.sessions[long.id].result.activity.id, 'x');
  assert.equal(p.pendingDeletes.length, 0);
  // Already linked runs and the run's own session are never offered.
  assert.deepEqual(linkCandidates(p, long.id).map((c) => c.id), [easy.id]);
  assert.equal(moveActivity(p, long.id, long.id), null);
});
