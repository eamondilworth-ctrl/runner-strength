// Moved and skipped runs must not stay behind on Intervals (and so on the watch).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyPlanner, addSession, moveSession, setStatus, eventPayload, applyResults, externalId, markAttempt, syncStatus,
  staleRuns, queueStale, movedUnsent, conflictRuns, recordFailed,
} from '../planner/model.js';
import { makeTemplate } from '../planner/runs.js';

const YDAY = '2026-12-28', TODAY = '2026-12-29', TMRW = '2026-12-30';
function sentRun(p, date, id = 7) {
  const s = addSession(p, { date, type: 'run', run: makeTemplate('intervals') });
  applyResults(p, [{ id: s.id, payload: eventPayload(p, s) }], [{ external_id: externalId(s), status: 'sent', id }]);
  return s;
}

test('a run moved to a past day is queued for removal, once', () => {
  const p = emptyPlanner(); const s = sentRun(p, TODAY);
  assert.equal(staleRuns(p, TODAY).length, 0);
  moveSession(p, s.id, YDAY);
  assert.deepEqual(queueStale(p, TODAY).map((x) => x.id), [s.id]);
  assert.deepEqual(p.pendingDeletes.map((d) => [d.externalId, d.eventId, d.date]), [[externalId(s), 7, TODAY]]);
  assert.equal(queueStale(p, TODAY).length, 0);
});

test('a skipped run comes off from today on; old skips and missed runs stay as history', () => {
  const p = emptyPlanner();
  const a = sentRun(p, TODAY, 1); const old = sentRun(p, YDAY, 2); sentRun(p, YDAY, 3);
  setStatus(p, a.id, 'skipped'); setStatus(p, old.id, 'skipped');
  assert.deepEqual(staleRuns(p, TODAY).map((x) => x.id), [a.id]);
});

test('a done run only counts when its entry sits on another, coming day', () => {
  const p = emptyPlanner(); const a = sentRun(p, TODAY); setStatus(p, a.id, 'completed');
  assert.equal(staleRuns(p, TODAY).length, 0);
  moveSession(p, a.id, YDAY);
  assert.equal(staleRuns(p, TODAY).length, 1);
  assert.equal(staleRuns(p, TMRW).length, 0);
});

test('moving back and sending again cancels a removal still waiting', () => {
  const p = emptyPlanner(); const s = sentRun(p, TODAY);
  moveSession(p, s.id, YDAY); queueStale(p, TODAY); moveSession(p, s.id, TMRW);
  assert.equal(syncStatus(p, s), 'saved');
  markAttempt(p, s.id);
  assert.equal(p.pendingDeletes.length, 0);
  assert.equal(s.sync.removed, undefined);
});

test('a move to a coming day that never got through is found, in any week', () => {
  const p = emptyPlanner(); const s = sentRun(p, TODAY);
  moveSession(p, s.id, '2027-01-12');
  assert.equal(staleRuns(p, TODAY).length, 0);
  assert.equal(movedUnsent(p, TODAY).length, 1);
  recordFailed(p, s.id, eventPayload(p, s), 'offline');
  assert.equal(movedUnsent(p, TODAY).length, 1);
});

test('a run edited in Intervals is reported, never removed by itself', () => {
  const p = emptyPlanner(); const s = sentRun(p, TODAY);
  s.sync.conflict = { remote: null };
  moveSession(p, s.id, YDAY);
  assert.equal(staleRuns(p, TODAY).length, 0);
  assert.equal(conflictRuns(p, TODAY).length, 1);
});
