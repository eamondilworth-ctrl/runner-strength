// Saved strength workouts: starters, "Build for me" and swapping moves.
// Pure data and functions (no DOM) so the planner and tests can use them.
//
// A workout is { id, name, tone, notes, exercises, from? } where each exercise
// has the same shape as a ChatGPT strength exercise (planner/importer.js):
//   { name, lib, kind: 'reps' | 'hold', sets, target, seconds?, sides, rest, notes }
// A calendar session keeps its own copy (strength.custom) plus workoutId, so
// editing a saved workout never changes a session already done.

import { LIBRARY, libraryEntry } from './library.js';

// Usual dose for each library move. kit: what it needs beyond a step or wall
// ('weights' = dumbbells; a move whose kit isn't offered is only added by hand).
const D = (kind, sets, amount, sides = false, kit = null) => ({ kind, sets, amount, sides, kit });
export const DOSES = {
  'split-squat': D('reps', 3, '8-10', true),
  'reverse-lunge': D('reps', 3, '8-10', true),
  'step-down': D('reps', 3, '8', true),
  squat: D('reps', 3, '12-15'),
  'goblet-squat': D('reps', 3, '8-12', false, 'weights'),
  'bulgarian-split-squat': D('reps', 3, '6-10', true),
  'step-up': D('reps', 3, '8-10', true),
  'forward-lunge': D('reps', 3, '8', true),
  'lateral-lunge': D('reps', 3, '8', true),
  'wall-sit': D('hold', 3, 30),
  'single-leg-squat': D('reps', 3, '6-8', true),
  'glute-bridge': D('reps', 3, '10-12', true),
  'hip-hinge': D('reps', 3, '8-10', true),
  'side-leg-raise': D('reps', 3, '12-15', true),
  rdl: D('reps', 3, '8-12', false, 'weights'),
  'kb-swing': D('reps', 3, '15', false, 'kettlebell'), // never built in: no kettlebell option
  'hip-thrust': D('reps', 3, '10-12'),
  bridge: D('reps', 3, '12-15'),
  'hamstring-bridge': D('reps', 3, '8-10'),
  'nordic-curl': D('reps', 2, '4-6'),
  'copenhagen-plank': D('hold', 2, 20, true),
  clamshell: D('reps', 3, '15', true),
  'band-walk': D('reps', 3, '10 steps each way', false, 'band'),
  'straight-calf': D('reps', 3, '12-15', true),
  'bent-calf': D('reps', 3, '12-15', true),
  'tibialis-raise': D('reps', 3, '15-20'),
  'pogo-hops': D('reps', 2, '20 hops'),
  'single-leg-hop': D('reps', 2, '10', true),
  'dead-bug': D('reps', 3, '8-10', true),
  'front-plank': D('hold', 3, 30),
  'side-plank': D('hold', 2, 25, true),
  'bird-dog': D('reps', 3, '8-10', true),
  'pushup-a': D('reps', 3, '8-10'),
  'hollow-hold': D('hold', 3, 20),
  superman: D('reps', 3, '10-12'),
  'mountain-climber': D('reps', 3, '10', true),
  'pallof-press': D('reps', 3, '10', true, 'band'),
  'farmer-carry': D('reps', 3, '40 steps', false, 'weights'),
  'jump-squat': D('reps', 3, '6-8'),
  'split-jump': D('reps', 3, '6', true),
  'box-jump': D('reps', 3, '5'),
  'skater-hop': D('reps', 3, '6', true),
  'a-march': D('reps', 2, '10', true),
};

export const KITS = [
  { id: 'weights', name: 'Dumbbells' },
  { id: 'band', name: 'Band' },
];
export const BUILD_MINUTES = [15, 25, 35];
export const DEFAULT_BUILD = { minutes: 25, focus: ['legs', 'hips', 'core'], kit: ['weights'] };

// One exercise in workout form, with its usual dose.
export function exerciseFor(libId, sets = null) {
  const entry = libraryEntry(libId);
  const d = DOSES[libId];
  if (!entry || !d) return null;
  const n = sets ?? d.sets;
  const target = d.kind === 'hold'
    ? `${d.amount} sec${d.sides ? ' each side' : ' hold'}`
    : /^\d+(-\d+)?$/.test(d.amount) ? `${d.amount}${d.sides ? ' each side' : ' reps'}` : d.amount;
  return {
    name: entry.name, lib: libId, kind: d.kind, sets: n, target, ...(d.kind === 'hold' ? { seconds: d.amount } : {}),
    sides: d.sides, rest: null, notes: '',
  };
}

// Colour family: the group most of the moves come from.
const GROUP_TONE = { legs: 'A', core: 'B', hips: 'C', calves: 'D', power: 'E' };
export function toneFor(exercises) {
  const count = {};
  for (const x of exercises || []) {
    const g = libraryEntry(x.lib)?.group;
    if (g) count[g] = (count[g] || 0) + 1;
  }
  const top = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  return top ? GROUP_TONE[top[0]] : 'C';
}

// Rough length: each set is ~35 s of work (twice that for each side) plus rest.
export function estimateMinutes(exercises, restSeconds = 45) {
  const secs = (exercises || []).reduce((sum, x) => {
    const work = x.kind === 'hold' ? (x.seconds || 30) * (x.sides ? 2 : 1) + (x.sides ? 5 : 0) : x.sides ? 60 : 35;
    return sum + x.sets * (work + (x.rest ?? restSeconds));
  }, 0);
  return Math.max(5, Math.round(secs / 60 / 5) * 5);
}

// Ready-made workouts. The first two are the old Sessions A and B.
export const STARTERS = [
  { key: 'legs-stability', name: 'Legs & stability', tone: 'A', ids: ['split-squat', 'glute-bridge', 'straight-calf', 'side-leg-raise', 'pushup-a', 'dead-bug', 'front-plank'] },
  { key: 'single-leg-core', name: 'Single-leg & core', tone: 'B', ids: ['reverse-lunge', 'hip-hinge', 'bent-calf', 'step-down', 'side-plank', 'bird-dog'] },
  { key: 'quick-core', name: 'Quick core', ids: ['dead-bug', 'side-plank', 'bird-dog', 'hollow-hold', 'front-plank'], sets: 2 },
  { key: 'hips-runners', name: 'Hips for runners', ids: ['hip-thrust', 'hamstring-bridge', 'copenhagen-plank', 'clamshell', 'side-leg-raise', 'hip-hinge'] },
  { key: 'calves-feet', name: 'Calves & feet', ids: ['straight-calf', 'bent-calf', 'tibialis-raise', 'pogo-hops', 'single-leg-hop'] },
  { key: 'power-hops', name: 'Power & hops', ids: ['a-march', 'pogo-hops', 'jump-squat', 'split-jump', 'skater-hop', 'box-jump'] },
  { key: 'dumbbell-legs', name: 'Dumbbell legs', ids: ['goblet-squat', 'rdl', 'bulgarian-split-squat', 'step-up', 'farmer-carry', 'straight-calf'] },
];
export const SEED_KEYS = ['legs-stability', 'single-leg-core'];

const uid = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

export function fromStarter(key, id = uid()) {
  const t = STARTERS.find((x) => x.key === key);
  if (!t) return null;
  const exercises = t.ids.map((x) => exerciseFor(x, t.sets)).filter(Boolean);
  return { id, name: t.name, tone: t.tone || toneFor(exercises), notes: '', exercises, from: t.key };
}

// What a new phone starts with: the old A and B as saved workouts.
export const seedWorkouts = () => [fromStarter('legs-stability', 'w-a'), fromStarter('single-leg-core', 'w-b')];

// Copy for a calendar session.
export const customCopy = (w) => ({ name: w.name, notes: w.notes || '', tone: w.tone, exercises: JSON.parse(JSON.stringify(w.exercises)) });

const kitOk = (id, kit) => !DOSES[id]?.kit || (kit || []).includes(DOSES[id].kit);
// Moves done one after another that are too alike to both be in one session.
const TWINS = [['split-squat', 'bulgarian-split-squat', 'reverse-lunge', 'forward-lunge'], ['bridge', 'glute-bridge', 'hip-thrust'], ['straight-calf', 'bent-calf'], ['front-plank', 'hollow-hold'], ['pogo-hops', 'single-leg-hop']];
const twinOf = (a, b) => TWINS.some((t) => t.includes(a) && t.includes(b));
// Power first (fresh legs), then big leg moves, hips, calves, core last.
const ORDER = ['power', 'legs', 'hips', 'calves', 'core'];

// "Build for me": moves from the chosen groups, as many as fit the time.
// rng() returns 0..1; pass a seeded one for repeatable results.
export function buildWorkout({ minutes = 25, focus = DEFAULT_BUILD.focus, kit = [], rest = 45 } = {}, rng = Math.random) {
  const groups = ORDER.filter((g) => (focus?.length ? focus : DEFAULT_BUILD.focus).includes(g));
  const count = 9; // at most; the time limit usually stops it first
  const sets = minutes <= 15 ? 2 : null;
  const pools = Object.fromEntries(groups.map((g) => [g, LIBRARY.filter((e) => e.group === g && DOSES[e.id] && kitOk(e.id, kit)).map((e) => e.id)]));
  for (const g of groups) { // shuffle
    const p = pools[g];
    for (let i = p.length - 1; i > 0; i -= 1) { const j = Math.floor(rng() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  }
  const picked = [];
  let progress = true;
  while (picked.length < count && progress) {
    progress = false;
    for (const g of groups) {
      if (picked.length >= count) break;
      const i = pools[g].findIndex((id) => !picked.some((p) => twinOf(p, id)));
      const id = i === -1 ? pools[g][0] : pools[g][i];
      if (!id) continue;
      pools[g].splice(pools[g].indexOf(id), 1);
      const trial = [...picked, id].map((x) => exerciseFor(x, sets && DOSES[x].sets > sets ? sets : null));
      if (picked.length >= 3 && estimateMinutes(trial, rest) > minutes) { progress = false; break; }
      picked.push(id); progress = true;
    }
  }
  picked.sort((a, b) => ORDER.indexOf(libraryEntry(a).group) - ORDER.indexOf(libraryEntry(b).group));
  return picked.map((id) => exerciseFor(id, sets && DOSES[id].sets > sets ? sets : null));
}

// Moves that could take this one's place: same group first, then the rest
// of the library. Moves already in the workout are left out.
export function alternatives(libId, exclude = []) {
  const g = libraryEntry(libId)?.group;
  const all = LIBRARY.filter((e) => DOSES[e.id] && e.id !== libId && !exclude.includes(e.id));
  return { same: all.filter((e) => e.group === g), other: all.filter((e) => e.group !== g) };
}

// Swap one move for another, keeping the number of sets.
export function swapExercise(exercises, index, libId) {
  const old = exercises[index];
  const next = exerciseFor(libId);
  if (!old || !next) return exercises;
  const copy = exercises.slice();
  copy[index] = { ...next, sets: old.sets || next.sets };
  return copy;
}

// Saved workouts in the order to suggest them: the one done (or planned)
// longest ago first. lastUsed: workoutId -> 'YYYY-MM-DD'.
export function rotation(workouts, lastUsed = {}) {
  return (workouts || []).map((w, i) => ({ w, i, d: lastUsed[w.id] || '' }))
    .sort((a, b) => a.d.localeCompare(b.d) || a.i - b.i).map((x) => x.w);
}
