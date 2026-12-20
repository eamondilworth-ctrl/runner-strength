import test from 'node:test';
import assert from 'node:assert/strict';
import { LIBRARY } from '../library.js';
import { DOSES, STARTERS, seedWorkouts, fromStarter, buildWorkout, estimateMinutes, alternatives, swapExercise, rotation, toneFor, exerciseFor } from '../workouts.js';
import { emptyPlanner, loadPlanner, addSession, suggestWeek } from '../planner/model.js';
import { weekStartOf } from '../planner/dates.js';

// Seeded random numbers, so builds repeat.
const rng = (seed = 7) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

test('every library move has a usual dose', () => {
  for (const e of LIBRARY) assert.ok(DOSES[e.id], e.id);
  assert.deepEqual(exerciseFor('side-plank'), { name: 'Side plank', lib: 'side-plank', kind: 'hold', sets: 2, target: '25 sec each side', seconds: 25, sides: true, rest: null, notes: '' });
  assert.equal(exerciseFor('split-squat').target, '8-10 each side');
  assert.equal(exerciseFor('squat').target, '12-15 reps');
  assert.equal(exerciseFor('band-walk').target, '10 steps each way');
});

test('a new phone starts with the old Sessions A and B as saved workouts', () => {
  const [a, b] = seedWorkouts();
  assert.equal(a.id, 'w-a'); assert.equal(a.name, 'Legs & stability'); assert.equal(a.exercises.length, 7);
  assert.equal(b.id, 'w-b'); assert.equal(b.exercises[0].lib, 'reverse-lunge');
  assert.equal(loadPlanner({ sessions: {} }).strengthWorkouts.length, 2);
  assert.deepEqual(loadPlanner({ sessions: {}, strengthWorkouts: [] }).strengthWorkouts, [], 'deleting them all is kept');
  for (const t of STARTERS) assert.ok(fromStarter(t.key).exercises.length >= 5, t.key);
});

test('build for me fits the time, the focus and the kit', () => {
  for (const minutes of [15, 25, 35]) {
    const list = buildWorkout({ minutes, focus: ['legs', 'hips', 'core'], kit: [] }, rng(minutes));
    assert.ok(list.length >= 3, `${minutes}: ${list.length}`);
    assert.ok(estimateMinutes(list) <= minutes, `${minutes} min: about ${estimateMinutes(list)}`);
    assert.ok(list.every((x) => !DOSES[x.lib].kit), 'no dumbbell or band moves without the kit');
  }
  const calves = buildWorkout({ minutes: 25, focus: ['calves'], kit: ['weights'] }, rng());
  assert.ok(calves.every((x) => LIBRARY.find((e) => e.id === x.lib).group === 'calves'));
  const mixed = buildWorkout({ minutes: 35, focus: ['power', 'core', 'legs'], kit: ['weights'] }, rng(3));
  const groups = mixed.map((x) => LIBRARY.find((e) => e.id === x.lib).group);
  assert.equal(groups[0], 'power', 'power first, while fresh');
  assert.equal(groups[groups.length - 1], 'core', 'core last');
  assert.equal(new Set(mixed.map((x) => x.lib)).size, mixed.length, 'no repeats');
});

test('swapping offers similar moves first and keeps the sets', () => {
  const alt = alternatives('split-squat', ['reverse-lunge']);
  assert.ok(alt.same.every((e) => e.group === 'legs'));
  assert.ok(!alt.same.some((e) => e.id === 'reverse-lunge' || e.id === 'split-squat'));
  assert.ok(alt.other.length > 20);
  const list = [{ ...exerciseFor('split-squat'), sets: 2 }, exerciseFor('dead-bug')];
  const next = swapExercise(list, 0, 'step-up');
  assert.equal(next[0].lib, 'step-up'); assert.equal(next[0].sets, 2); assert.equal(list[0].lib, 'split-squat', 'original untouched');
  assert.equal(toneFor([exerciseFor('pogo-hops'), exerciseFor('tibialis-raise')]), 'D');
});

test('suggest this week takes saved workouts in turn, longest ago first', () => {
  assert.deepEqual(rotation([{ id: 'a' }, { id: 'b' }, { id: 'c' }], { a: '2026-12-01', c: '2026-11-01' }).map((w) => w.id), ['b', 'c', 'a']);
  const p = emptyPlanner();
  const today = '2026-12-21';
  addSession(p, { date: '2026-12-15', type: 'strength', strength: { session: 'C', programWeek: 1, custom: { name: 'x', exercises: [] }, workoutId: 'w-a' } });
  const s = suggestWeek(p, weekStartOf(today), { today, runs: 0, strength: 2, programWeek: 3 });
  const picks = s.proposals.filter((x) => x.type === 'strength');
  assert.deepEqual(picks.map((x) => x.strength.workoutId), ['w-b', 'w-a']);
  assert.equal(picks[0].strength.custom.name, 'Single-leg & core');
  assert.equal(picks[0].strength.programWeek, 3);
});
