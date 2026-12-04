import test from 'node:test';
import assert from 'node:assert/strict';
import { targetTop, exerciseHistory, personalBest, readyToProgress, setText, draftFor } from '../progress.js';

test('top of the target range', () => {
  assert.equal(targetTop('8-10 each side'), 10);
  assert.equal(targetTop('12 each side'), 12);
  assert.equal(targetTop('6-8 reps, high incline'), 8);
  assert.equal(targetTop('12-15 each side'), 15);
  assert.equal(targetTop('30 sec hold'), 30);
  assert.equal(targetTop(''), null);
});

const log = {
  '1-A-split-squat': [{ reps: 8, kg: 0, top: 8 }, { reps: 8, kg: 0, top: 8 }],
  '2-A-split-squat': [{ reps: 10, kg: 0, top: 10 }, { reps: 10, kg: 0, top: 10 }],
  '3-A-split-squat': [{ reps: 7, kg: 2.5, top: 8 }, null],
  '2-A-front-plank': [{ secs: 20 }, { secs: 20 }],
  '1-B-reverse-lunge': [{ reps: 6, kg: 0, top: 8 }],
};

test('history, bests and set text', () => {
  const h = exerciseHistory(log, 'split-squat');
  assert.deepEqual(h.map((x) => x.week), [1, 2, 3]);
  assert.equal(h[2].sets.length, 1, 'unlogged sets are skipped');
  assert.deepEqual(personalBest(h), { reps: 7, kg: 2.5, top: 8 }, 'more weight beats more reps');
  assert.deepEqual(personalBest(exerciseHistory(log, 'front-plank')), { secs: 20 });
  assert.equal(setText({ reps: 10, kg: 0 }), '10 reps');
  assert.equal(setText({ reps: 8, kg: 2.5 }), '8 reps · +2.5 kg');
  assert.equal(setText({ secs: 25 }), '25 sec');
});

test('ready to step up after two sessions at the top of the range', () => {
  assert.equal(readyToProgress(exerciseHistory(log, 'split-squat').slice(0, 2)), true);
  assert.equal(readyToProgress(exerciseHistory(log, 'split-squat')), false, 'the latest session was short of the top on a set');
  assert.equal(readyToProgress(exerciseHistory(log, 'reverse-lunge')), false);
  assert.equal(readyToProgress(exerciseHistory(log, 'front-plank')), false);
});

test('the logger starts from the last set logged', () => {
  assert.deepEqual(draftFor(log, 'split-squat', '4-A-split-squat', 10), { reps: 7, kg: 2.5 });
  assert.deepEqual(draftFor(log, 'split-squat', '2-A-split-squat', 10), { reps: 10, kg: 0 });
  assert.deepEqual(draftFor(log, 'dead-bug', '1-A-dead-bug', 8), { reps: 8, kg: 0 });
});
