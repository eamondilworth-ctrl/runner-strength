import { figureSvg, drawFigure, phase, hasFigure, cueAt } from './figure.js';
import { createPlanner } from './planner/ui.js';
import { createSync, syncProblem } from './planner/sync.js';
import { LIBRARY, GROUPS, libraryEntry } from './library.js';
import { matchExercise } from './planner/importer.js';
import { strengthWeekFor } from './planner/model.js';
import { todayInSydney } from './planner/dates.js';
import { KG_STEP, kgText, targetTop, exerciseHistory, personalBest, readyToProgress, setText, draftFor, loggedExerciseIds } from './progress.js';
import { STARTERS, BUILD_MINUTES, DEFAULT_BUILD, KITS, fromStarter, buildWorkout, alternatives, swapExercise, exerciseFor, estimateMinutes, toneFor } from './workouts.js';

const STORAGE_KEY = 'runner-strength-progress-v1';
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SWITCH_SECONDS = 5;

// ---------------------------------------------------------------------------
// Exercise content
// ---------------------------------------------------------------------------
const exercises = {
  A: [
    { id: 'split-squat', img: 'split-squat', name: 'Split squat', kind: 'reps', category: 'single', cue: 'Stay tall and lower straight down. Keep the front foot planted.', tip: 'Let the front knee track in the same direction as your toes.', harder: ['Hold a light weight or a loaded backpack', 'Rear foot on a low step', 'Rear foot on a chair (Bulgarian split squat)'] },
    { id: 'glute-bridge', img: 'glute-bridge', name: 'Single-leg glute bridge', kind: 'reps', category: 'single', cue: 'Lift your hips without arching your back. Keep your pelvis level.', tip: 'Press through the whole planted foot; keep the lifted leg relaxed and steady.', harder: ['Pause 2 seconds at the top', 'Shoulders on a sofa edge (single-leg hip thrust)', 'Hip thrust with a backpack on your hips'] },
    { id: 'straight-calf', img: 'straight-calf', name: 'Straight-knee calf raise', kind: 'reps', category: 'calf', cue: 'Rise through the ball of your foot, then lower your heel slowly.', tip: 'Use a wall for balance and keep the working knee long, not locked.', harder: ['Heel off a step edge for a bigger range', 'Wear a loaded backpack', '3-second lowering with a pause at the bottom'] },
    { id: 'side-leg-raise', img: 'side-leg-raise', name: 'Side-lying leg raise', kind: 'reps', category: 'hip', cue: 'Keep your top leg straight and your hips stacked as you lift.', tip: 'Keep the toes pointing forward; avoid rolling your top hip backward.', harder: ['Pause 2 seconds at the top', 'Add a light ankle weight or band', 'Side plank with a top-leg lift'] },
    { id: 'pushup-a', img: 'pushup', name: 'Push-up', kind: 'reps', category: 'pushupA', cue: 'Hands on a wall or sturdy counter. Keep your body in one line as you lower and press away.', tip: 'Move to a lower surface only when every rep stays smooth and controlled.', harder: ['Lower surface, like a chair or step', 'Knees on the floor', 'Full floor push-ups'] },
    { id: 'dead-bug', img: 'dead-bug', name: 'Dead bug', kind: 'reps', category: 'core', cue: 'Reach one arm and the opposite leg away, then return and switch sides.', tip: 'Keep your lower back gently against the floor as you extend.', harder: ['Slower: 3 seconds out, 3 seconds back', 'Hold a light weight in your hands', 'Straighter legs as you extend'] },
    { id: 'front-plank', img: 'front-plank', name: 'Front plank', kind: 'hold', category: 'frontPlank', cue: 'Hold a straight line from head to heels, on hands or forearms.', tip: 'For an easier version, lower your knees while keeping your torso long.', harder: ['Lift one foot for a few seconds at a time', 'Shoulder taps from a high plank', 'Plank with alternating leg lifts'] },
  ],
  B: [
    { id: 'reverse-lunge', img: 'reverse-lunge', name: 'Reverse lunge', kind: 'reps', category: 'single', cue: 'Step backward before lowering. Push through the front foot to return.', tip: 'Take a comfortable step back and stay balanced.', harder: ['Hold a weight or loaded backpack', 'Front foot on a low step (deficit lunge)', 'Add a knee drive at the top'] },
    { id: 'hip-hinge', img: 'hip-hinge', name: 'Single-leg hip hinge', kind: 'reps', category: 'single', cue: 'Keep a soft standing knee, tip from the hips, and let your free leg reach back.', tip: 'Hold a wall for balance; keep your pelvis facing the floor.', harder: ['No wall support', 'Hold a weight in the opposite hand', '3-second lowering with a pause'] },
    { id: 'bent-calf', img: 'bent-calf', name: 'Bent-knee calf raise', kind: 'reps', category: 'calf', cue: 'Keep your knees softly bent as you raise and lower your heels.', tip: 'Use a wall for balance and make the lowering phase controlled.', harder: ['Single-leg', 'Single-leg with the heel off a step', 'Single-leg with a loaded backpack'] },
    { id: 'step-down', img: 'step-down', name: 'Step-down', kind: 'reps', category: 'step', cue: 'Stand on a low, stable step and slowly tap the free heel to the floor.', tip: 'Keep your standing knee lined up over your foot.', harder: ['Slower: 3-second lowering', 'Higher step', 'Hold a light weight'] },
    { id: 'side-plank', img: 'side-plank', name: 'Side plank', kind: 'hold', category: 'sidePlank', sides: true, cue: 'Stack your shoulder over your elbow and lift your hips into a straight line.', tip: 'Bend your knees to make the hold easier while keeping hips lifted.', harder: ['Straight legs instead of bent', 'Top leg lifted', 'Add slow hip dips'] },
    { id: 'bird-dog', img: 'bird-dog', name: 'Bird dog', kind: 'reps', category: 'core', cue: 'Reach the opposite arm and leg long while keeping your hips steady.', tip: 'Move slowly and avoid twisting your trunk.', harder: ['Pause 3 seconds at full reach', 'Elbow-to-knee crunch between reps', 'Hover your knees just off the floor'] },
    { id: 'pushup-b', img: 'pushup', name: 'Push-up practice', kind: 'reps', category: 'pushupB', cue: 'Repeat push-ups using an easier version than in Session A.', tip: 'Choose a height that lets you keep a straight body.', harder: ['Lower surface, like a chair or step', 'Knees on the floor', 'Full floor push-ups'] },
  ],
};

const sessionNames = { A: 'Leg strength and stability', B: 'Single-leg control and core' };

// Custom sessions (exercises written by ChatGPT) live on the calendar entry;
// their key is 'C.<calendar id>'. Exercises the app knows keep their demo.
// Sessions A/B keep their own cues; the rest come from library.js.
const libraryExercise = (id) => [...exercises.A, ...exercises.B].find((e) => e.id === id) || libraryEntry(id);
const isCustom = (session) => typeof session === 'string' && session.startsWith('C.');
const customDef = (session) => (isCustom(session) ? planner.customStrength(session.slice(2)) : null);
function customExercises(session) {
  const def = customDef(session);
  if (!def) return [];
  const seen = new Map();
  return def.exercises.map((x) => {
    // Sessions imported before an exercise joined the library get its demo too.
    const libId = x.lib || matchExercise(x.name);
    const lib = libId ? libraryExercise(libId) : null;
    const base = lib ? lib.id : `x-${x.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
    const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    return {
      id: n > 1 ? `${base}~${n}` : base, fig: lib ? lib.id : null, img: lib?.img || null, name: x.name, kind: x.kind, custom: true,
      sets: x.sets, target: x.target, seconds: x.seconds, sides: x.kind === 'hold' && x.sides, rest: x.rest,
      cue: x.notes || lib?.cue || '', tip: x.notes ? (lib?.cue || '') : (lib?.tip || ''),
    };
  });
}
const exList = (session) => exercises[session] || customExercises(session);
const sessionLabel = (session) => (isCustom(session) ? customDef(session)?.name || 'Strength' : `Session ${session}`);
const figId = (e) => (e.custom ? e.fig : e.id);

const warmup = [
  { id: 'march', name: 'March or jog in place', dose: '60 sec', seconds: 60 },
  { id: 'swing-front', name: 'Leg swings, front to back', dose: '10 each leg' },
  { id: 'swing-side', name: 'Leg swings, side to side', dose: '10 each leg' },
  { id: 'hip-circles', name: 'Hip circles', dose: '8 each way' },
  { id: 'squats', name: 'Slow bodyweight squats', dose: '10 reps' },
  { id: 'calf', name: 'Quick calf raises', dose: '15 reps' },
  { id: 'lunge', name: 'Lunge in place', dose: '5 each side' },
];

// ---------------------------------------------------------------------------
// Ongoing plan: 4 foundation weeks, then repeating 4-week cycles
// (3 build weeks + 1 easy week). Later cycles add harder variations.
// ---------------------------------------------------------------------------
function stage(week) {
  if (week <= 4) return { label: 'Foundation', weekIn: week, of: 4, base: week, cycle: 0 };
  const cycle = Math.floor((week - 5) / 4) + 1;
  const weekIn = ((week - 5) % 4) + 1;
  return { label: `Cycle ${cycle}`, weekIn, of: 4, base: 4 + weekIn, cycle };
}

function weekFocus(week) {
  const { base, cycle } = stage(week);
  if (base <= 2) return 'Find your rhythm';
  if (base <= 4) return 'Add a set';
  if (base === 8) return 'Easy week';
  if (base === 7) return cycle > 1 ? 'Push the harder version' : 'Strong and steady';
  return cycle > 1 ? 'Try the harder version' : 'Build control';
}

function mainSetCount(base) {
  return base <= 2 || base === 8 ? 2 : 3;
}

function setCount(exercise, week) {
  if (exercise.custom) return exercise.sets;
  const { base } = stage(week);
  if (exercise.category === 'pushupA') return mainSetCount(base);
  if (exercise.category === 'pushupB') return base <= 2 ? 1 : 2;
  return mainSetCount(base);
}

function holdSeconds(exercise, week) {
  if (exercise.custom) return exercise.seconds || 30;
  const { base, cycle } = stage(week);
  const extra = Math.min(15, Math.max(0, cycle - 1) * 5);
  const table = exercise.category === 'frontPlank' ? [15, 20, 20, 25, 25, 30, 35, 20] : [15, 20, 20, 20, 25, 30, 30, 20];
  return table[base - 1] + (base === 8 ? 0 : extra);
}

function targetText(exercise, week) {
  if (exercise.custom) return exercise.target;
  const { base } = stage(week);
  if (exercise.kind === 'hold') return `${holdSeconds(exercise, week)} sec${exercise.sides ? ' each side' : ' hold'}`;
  if (exercise.category === 'pushupA') {
    return ['6-8 reps, high incline', '6-8 reps, high incline', '6-8 reps', '8-10 reps', '5-8 reps, harder version', '5-8 reps', '5-8 reps, leave 1-2 in reserve', '6 easy reps'][base - 1];
  }
  if (exercise.category === 'pushupB') return base <= 4 ? '6-8 easy reps' : base <= 7 ? '5-8 easy reps' : '6 easy reps';
  if (exercise.category === 'calf') return ['10 each side', '10-12 each side', '12 each side', '12-15 each side', '12-15 each side', '12-15 each side', '12-15 each side', '10 each side'][base - 1];
  if (exercise.category === 'core') return ['8 each side', '8-10 each side', '8 each side', '8-10 each side', '10 each side', '10 each side', '10 each side', '8 each side'][base - 1];
  if (exercise.category === 'hip') return '10-15 each side';
  if (exercise.category === 'step') return '8-10 each side';
  return ['8 each side', '8-10 each side', '8 each side', '8-10 each side', '8-12 each side', '8-12 each side', '8-12 each side; leave 1-2 good reps', '8 comfortable reps each side'][base - 1];
}

function harderVersion(exercise, week) {
  if (exercise.custom) return '';
  const { cycle, base } = stage(week);
  if (cycle < 2 || base === 8 || !exercise.harder) return '';
  return exercise.harder[Math.min(cycle - 2, exercise.harder.length - 1)];
}

function weekCue(week, exercise) {
  if (exercise.custom) return '';
  const { base } = stage(week);
  if (base === 8) return 'Easy week: lighter work, finish feeling fresh.';
  const harder = harderVersion(exercise, week);
  if (harder) return `This cycle: ${harder}. Go back to the easier version if your form slips.`;
  if (base >= 5 && exercise.kind === 'reps' && !exercise.category.startsWith('pushup')) {
    return base === 5 ? 'Lower for about 3 seconds on each rep.' : 'Try a harder version only if your form stays steady.';
  }
  if (exercise.category === 'pushupA' && base === 7) return 'Try a lower surface only if your body stays in one line.';
  return '';
}

// ---------------------------------------------------------------------------
// State and storage
// ---------------------------------------------------------------------------
function readSaved() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch { return {}; }
}

const saved = readSaved();
const prefersReducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
const state = {
  week: Math.max(1, Math.floor(Number(saved.week)) || 1),
  selectedSession: saved.selectedSession === 'B' ? 'B' : 'A',
  completed: saved.completed && typeof saved.completed === 'object' ? saved.completed : {},
  warmups: saved.warmups && typeof saved.warmups === 'object' ? saved.warmups : {},
  log: Array.isArray(saved.log) ? saved.log : [],
  setLog: saved.setLog && typeof saved.setLog === 'object' ? saved.setLog : {}, // reps/weight per set, see progress.js
  draft: null, // { key, reps, kg } for the set about to be logged
  restSeconds: [30, 45, 60, 90, 120].includes(Number(saved.restSeconds)) ? Number(saved.restSeconds) : 60,
  settings: { sound: true, vibrate: true, voice: false, ...(saved.settings || {}) },
  view: 'planner', // planner | home (strength) | warmup | workout
  plannedId: null, // calendar session being done, if started from This Week
  returnTo: 'home',
  activeSession: null,
  exerciseIndex: 0,
  timer: null,
  restFinished: false,
  motionPaused: prefersReducedMotion,
  confirmReset: false,
  warmTimer: null,
  wk: null, // Strength tab pop-up: { id } saved workout or { key } suggestion
  edit: null, // workout being created or edited
  addMove: null, // { group } library picker while editing
  swap: null, // { from: 'edit' | 'session', index, pick }
};

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      week: state.week, selectedSession: state.selectedSession, completed: state.completed,
      warmups: state.warmups, log: state.log, setLog: state.setLog, restSeconds: state.restSeconds, settings: state.settings,
    }));
  } catch { /* still usable without storage */ }
  sync?.markDirty();
}

// ---------------------------------------------------------------------------
// Sound, vibration, voice and keeping the screen awake
// ---------------------------------------------------------------------------
let audio = null;
function unlockAudio() {
  if (audio) { if (audio.state === 'suspended') audio.resume(); return; }
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audio = new Ctx();
    // A silent blip unlocks audio on iOS.
    const o = audio.createOscillator(); const g = audio.createGain();
    g.gain.value = 0; o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.01);
  } catch { audio = null; }
}

function beep(freq = 880, duration = 0.12, volume = 0.25) {
  if (!state.settings.sound || !audio) return;
  try {
    const o = audio.createOscillator(); const g = audio.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    const t = audio.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(volume, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + duration + 0.02);
  } catch { /* ignore */ }
}

// Android vibrates; iPhone (iOS 18+) gives a light haptic tap when a switch
// control is toggled, so a hidden one is toggled once per pulse instead.
let hapticLabel = null;
function iosTap() {
  try {
    if (!hapticLabel) {
      hapticLabel = document.createElement('label');
      hapticLabel.setAttribute('aria-hidden', 'true');
      hapticLabel.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none';
      const input = document.createElement('input');
      input.type = 'checkbox'; input.setAttribute('switch', ''); input.tabIndex = -1;
      hapticLabel.appendChild(input);
      document.body.appendChild(hapticLabel);
    }
    hapticLabel.click();
  } catch { /* ignore */ }
}
function buzz(pattern) {
  if (!state.settings.vibrate) return;
  if (navigator.vibrate) { try { navigator.vibrate(pattern); } catch { /* ignore */ } return; }
  const pulses = Array.isArray(pattern) ? pattern.filter((_, i) => i % 2 === 0).length : 1;
  for (let i = 0; i < pulses; i += 1) setTimeout(iosTap, i * 180);
}

function say(text) {
  if (!state.settings.voice || !('speechSynthesis' in window)) return;
  try { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(text)); } catch { /* ignore */ }
}

function alertEnd(text) {
  beep(660, 0.15); setTimeout(() => beep(880, 0.15), 180); setTimeout(() => beep(1175, 0.35), 360);
  buzz([250, 100, 250]);
  if (text) say(text);
}

let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener?.('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release(); wakeLock = null;
    }
  } catch { wakeLock = null; }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (state.view !== 'home') keepAwake(true);
    tick();
  }
});

// ---------------------------------------------------------------------------
// Progress helpers
// ---------------------------------------------------------------------------
const exerciseList = (session = state.activeSession) => exList(session);
// Custom sessions keep their sets under the program week they were planned in.
const keyFor = (session, exercise, week = state.week) => `${isCustom(session) ? customDef(session)?.week ?? week : week}-${session}-${exercise.id}`;

function setMarks(session, exercise, week = state.week) {
  const prior = state.completed[keyFor(session, exercise, week)];
  return Array.from({ length: setCount(exercise, week) }, (_, i) => Boolean(prior?.[i]));
}
const exerciseFinished = (session, exercise, week = state.week) => setMarks(session, exercise, week).every(Boolean);
const sessionDone = (session = state.activeSession, week = state.week) => exList(session).every((e) => exerciseFinished(session, e, week));

function sessionCounts(session, week = state.week) {
  const list = exList(session);
  const complete = list.filter((e) => exerciseFinished(session, e, week)).length;
  return { complete, total: list.length, done: list.length > 0 && complete === list.length };
}

function setTotals(session, week = state.week) {
  return exList(session).reduce((sum, e) => {
    const m = setMarks(session, e, week);
    return { done: sum.done + m.filter(Boolean).length, total: sum.total + m.length };
  }, { done: 0, total: 0 });
}

function firstIncomplete(session, start = 0) {
  const list = exList(session);
  for (let o = 0; o < list.length; o += 1) {
    const i = (start + o) % list.length;
    if (!exerciseFinished(session, list[i])) return i;
  }
  return 0;
}

function currentSetIndex(exercise) {
  const marks = setMarks(state.activeSession, exercise);
  const i = marks.findIndex((c) => !c);
  return i === -1 ? marks.length - 1 : i;
}

const weekDone = (week = state.week) => sessionDone('A', week) && sessionDone('B', week);

const loggedEntry = (session) => state.log.find((e) => e.week === state.week && e.session === session);
function finishWorkout() {
  const session = state.activeSession;
  if (!session || !sessionDone(session)) return;
  state.timer = null; state.restFinished = false;
  logSession(session);
  alertEnd('Session complete. Nice work.');
  persist(); render();
}

function logSession(session) {
  let entry = loggedEntry(session);
  if (!entry) {
    entry = { date: new Date().toISOString(), week: state.week, session, ...(isCustom(session) ? { name: sessionLabel(session) } : {}) };
    state.log.push(entry);
  }
  // Tell the weekly planner; it marks the calendar entry done but never edits this log.
  planner.strengthFinished(state.plannedId, session, state.week, entry);
}

// ---------------------------------------------------------------------------
// Timers
// ---------------------------------------------------------------------------
const formatClock = (total) => {
  const s = Math.max(0, Math.floor(total));
  return `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;
};

function timerSeconds(timer, now = Date.now()) {
  if (!timer) return 0;
  if (timer.mode === 'set') return Math.floor((timer.paused ? timer.elapsed : now - timer.startedAt) / 1000);
  if (timer.paused) return Math.max(0, timer.remaining);
  return Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
}

function nextLabelAfter() {
  const list = exerciseList();
  const next = list[state.exerciseIndex];
  const marks = setMarks(state.activeSession, next);
  const n = marks.findIndex((c) => !c) + 1;
  return `${next.name}${marks.length > 1 ? ` · set ${n}` : ''}`;
}

function startRest(seconds = state.restSeconds) {
  state.restFinished = false;
  const label = nextLabelAfter();
  if (!seconds) { state.timer = null; return; } // no rest: straight to the next set's screen
  state.timer = { mode: 'rest', endsAt: Date.now() + seconds * 1000, duration: seconds, nextLabel: label, nextIndex: state.exerciseIndex, paused: false, lastBeep: null };
}

// Add or take time off the rest (never below zero).
function adjustRest(delta) {
  const t = state.timer;
  if (t?.mode !== 'rest') return;
  if (t.paused) t.remaining = Math.max(1, t.remaining + delta);
  else t.endsAt = Math.max(Date.now() + 1000, t.endsAt + delta * 1000);
  t.duration = Math.max(t.duration + delta, timerSeconds(t), 1);
  t.lastBeep = null;
}

function completeSet(exercise, setIndex) {
  const marks = setMarks(state.activeSession, exercise);
  if (marks[setIndex]) return;
  marks[setIndex] = true;
  state.completed[keyFor(state.activeSession, exercise)] = marks;
  recordSet(exercise, setIndex);
  state.timer = null;
  state.restFinished = false;
  if (sessionDone()) {
    // Every set ticked: the "Finish workout" button ends it, never a set tap.
    alertEnd('All sets done. Tap Finish workout.');
  } else {
    state.exerciseIndex = firstIncomplete(state.activeSession, state.exerciseIndex);
    startRest(exercise.custom && exercise.rest != null ? exercise.rest : state.restSeconds);
  }
  persist();
  render();
}

// Log what was done in a set: reps and added weight from the logger, or the hold time.
function currentDraft(exercise) {
  const key = keyFor(state.activeSession, exercise);
  if (state.draft?.key !== key) state.draft = { key, ...draftFor(state.setLog, exercise.id, key, targetTop(targetText(exercise, state.week))) };
  return state.draft;
}
// Hold length for the next hold set: what was last held this session, else
// the week's target. The +/- buttons change it before the hold starts.
function holdDraft(exercise) {
  const key = keyFor(state.activeSession, exercise);
  if (state.holdDraft?.key !== key) {
    const last = (state.setLog[key] || []).filter((x) => x?.secs).pop();
    state.holdDraft = { key, secs: last?.secs || holdSeconds(exercise, state.week) };
  }
  return state.holdDraft.secs;
}
function recordSet(exercise, setIndex) {
  const key = keyFor(state.activeSession, exercise);
  const prior = personalBest(exerciseHistory(state.setLog, exercise.id));
  let entry;
  if (exercise.kind === 'hold') entry = { secs: state.timer?.mode === 'hold' && state.timer.exerciseId === exercise.id ? state.timer.duration : holdDraft(exercise) };
  else { const d = currentDraft(exercise); entry = { reps: d.reps, kg: d.kg, ...(d.pair && d.kg ? { pair: true } : {}), top: targetTop(targetText(exercise, state.week)) }; }
  const best = personalBest([...(prior ? [{ sets: [prior] }] : []), { sets: [entry] }]); // a tie keeps the old best
  if (prior && best === entry) entry.pr = true;
  const list = (state.setLog[key] || []).slice();
  list[setIndex] = entry;
  state.setLog[key] = list;
}

function toggleSet(exercise, setIndex) {
  const marks = setMarks(state.activeSession, exercise);
  if (marks[setIndex]) {
    marks[setIndex] = false;
    state.completed[keyFor(state.activeSession, exercise)] = marks;
    const logged = state.setLog[keyFor(state.activeSession, exercise)];
    if (logged) logged[setIndex] = null;
    state.timer = null; state.restFinished = false;
    persist(); render();
    return;
  }
  completeSet(exercise, setIndex);
}

function startHold(exercise) {
  const seconds = holdDraft(exercise);
  state.timer = {
    mode: 'hold', exerciseId: exercise.id, setIndex: currentSetIndex(exercise), duration: seconds,
    sides: exercise.sides ? ['Left side', 'Right side'] : null, sideIndex: 0, switching: false,
    endsAt: Date.now() + seconds * 1000, paused: false, lastBeep: null,
  };
  state.restFinished = false;
  beep(990, 0.12);
  say(exercise.sides ? 'Left side. Hold.' : 'Hold.');
  render();
}

function startRepSet(exercise) {
  state.timer = { mode: 'set', exerciseId: exercise.id, startedAt: Date.now(), elapsed: 0, paused: false };
  state.restFinished = false;
  render();
}

function pauseTimer() {
  const t = state.timer;
  if (!t || t.paused) return;
  if (t.mode === 'set') t.elapsed = Date.now() - t.startedAt; else t.remaining = timerSeconds(t);
  t.paused = true; render();
}

function resumeTimer() {
  const t = state.timer;
  if (!t?.paused) return;
  if (t.mode === 'set') t.startedAt = Date.now() - t.elapsed; else t.endsAt = Date.now() + t.remaining * 1000;
  t.paused = false; render();
}

function countdownBeeps(t, remaining) {
  if (remaining <= 3 && remaining >= 1 && t.lastBeep !== remaining) {
    t.lastBeep = remaining;
    beep(660, 0.09, 0.18);
    buzz(40);
  }
}

function tick() {
  // Warm-up timer
  const w = state.warmTimer;
  if (w) {
    const remaining = Math.max(0, Math.ceil((w.endsAt - Date.now()) / 1000));
    const el = document.querySelector('[data-warm-clock]');
    if (el) el.textContent = formatClock(remaining);
    countdownBeeps(w, remaining);
    if (remaining === 0) {
      state.warmTimer = null;
      setWarm(w.id, true);
      alertEnd();
      render();
    }
  }
  const t = state.timer;
  if (!t || t.paused) return;
  const remaining = timerSeconds(t);
  const display = document.querySelector('[data-clock="active"]');
  if (display) display.textContent = formatClock(remaining);
  const ring = document.querySelector('[data-ring]');
  if (ring && t.duration) ring.style.strokeDashoffset = String(RING * (1 - Math.min(1, (t.mode === 'rest' ? (t.endsAt - Date.now()) / 1000 : remaining) / t.duration)));
  if (t.mode === 'set') return;
  countdownBeeps(t, remaining);
  if (remaining > 0) return;

  if (t.mode === 'rest') {
    // Rest over: go to the next set's screen by itself; Start is tapped there.
    state.timer = null;
    state.restFinished = false;
    alertEnd(`Rest over. Next: ${t.nextLabel}.`);
    render();
  } else if (t.mode === 'hold') {
    if (t.sides && t.switching) {
      t.switching = false; t.sideIndex = 1; t.lastBeep = null;
      t.endsAt = Date.now() + t.duration * 1000;
      beep(990, 0.12); say('Right side. Hold.');
      render();
    } else if (t.sides && t.sideIndex === 0) {
      t.switching = true; t.lastBeep = null;
      t.endsAt = Date.now() + SWITCH_SECONDS * 1000;
      alertEnd('Switch sides.');
      render();
    } else {
      const exercise = exList(state.activeSession).find((e) => e.id === t.exerciseId);
      if (exercise) completeSet(exercise, t.setIndex);
    }
  }
}

// ---------------------------------------------------------------------------
// Warm-up
// ---------------------------------------------------------------------------
const warmKey = () => `${state.week}-${state.activeSession}`;
const warmMarks = () => state.warmups[warmKey()] || {};
function setWarm(id, value) {
  state.warmups[warmKey()] = { ...warmMarks(), [id]: value };
  persist();
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
const brandMark = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="15.5" cy="4.5" r="2.1" fill="#f0a05a"/><path d="m13.8 7.4-3.1 3.2-3.2.4m3.2-.4 3.8 2.2 2.5-1.5m-9.5-.3 1.8 4.1-3 4.1m8.2-6.4 1 4.2 4.2 2.3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const topbar = (back) => `<header class="topbar">
  ${back ? `<button class="back-link" type="button" data-action="exit-session"><span aria-hidden="true">←</span> ${state.returnTo === 'planner' ? 'Home' : 'Strength'}</button>` : `<div class="brand"><span class="brand-mark" aria-hidden="true">${brandMark}</span><span>Run Studio</span></div>${planner.cog()}`}
  ${back ? `<span class="topbar-meta">${isCustom(state.activeSession) ? escHtml(sessionLabel(state.activeSession)) : `Week ${state.week} · Session ${state.activeSession}`}</span>` : ''}
</header>`;

function formatDate(iso) {
  try { return new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); } catch { return ''; }
}

// ---------------------------------------------------------------------------
// Strength tab: what's planned next, saved workouts, Create, suggestions.
// No fixed program: each move steps up on its own from the logged sets.
// ---------------------------------------------------------------------------
const doseText = (x) => `${x.sets} × ${x.target}`;
const movesText = (list) => `${list.length} move${list.length === 1 ? '' : 's'} · about ${estimateMinutes(list, state.restSeconds)} min`;
const workoutById = (id) => planner.workouts().find((w) => w.id === id) || null;
const firstDemo = (list) => list.map((x) => x.lib).find((id) => id && hasFigure(id));
const exRow = (x, right = '') => {
  const g = libraryEntry(x.lib)?.group || 'core';
  return `<div class="sw-ex lg-${g}"><span class="sw-mini">${x.lib && hasFigure(x.lib) ? miniDemo(x.lib) : ''}</span><span class="sw-ex-text"><b>${escHtml(x.name)}</b><span>${escHtml(doseText(x))}</span></span>${right}</div>`;
};

// Last day each saved workout was finished.
function lastDone() {
  const out = {};
  for (const x of Object.values(planner.planner.sessions)) {
    const id = x.type === 'strength' && x.status === 'completed' ? x.strength?.workoutId : null;
    if (id && (!out[id] || x.date > out[id])) out[id] = x.date;
  }
  return out;
}
const dayText = (date) => { try { return new Date(`${date}T12:00:00`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }); } catch { return date; } };

function nextCard() {
  const s = planner.plannedStrength()[0];
  if (!s) return '';
  const c = s.strength.custom;
  const key = c ? `C.${s.id}` : s.strength.session;
  const list = exList(key);
  const today = todayInSydney();
  const prog = sessionCounts(key, s.strength.programWeek);
  const started = setTotals(key, s.strength.programWeek).done > 0;
  const demo = c ? firstDemo(c.exercises) : list[0]?.id;
  return `<div class="sw-next stile-${c ? c.tone || 'C' : s.strength.session}">
    <span class="sw-next-fig">${demo ? miniDemo(demo) : ''}</span>
    <span class="sw-next-text"><small>${s.date === today ? 'Planned today' : `Next · ${escHtml(dayText(s.date))}`}</small><b>${escHtml(c ? c.name : `Session ${s.strength.session}`)}</b><span>${prog.complete ? `${prog.complete} of ${prog.total} moves done` : c ? movesText(c.exercises) : `${list.length} moves`}</span></span>
    <button type="button" class="sw-go" data-action="sw-start-planned" data-id="${s.id}">${started ? 'Resume' : 'Start'}</button>
  </div>`;
}

function renderHome() {
  const done = lastDone();
  const saved = planner.workouts();
  const rows = saved.map((w) => `<button type="button" class="sw-row stile-${w.tone || 'C'}" data-action="sw-open" data-id="${escHtml(w.id)}">
      <span class="sw-bar" aria-hidden="true"></span>
      <span class="sw-row-text"><b>${escHtml(w.name)}${w.from === 'chatgpt' ? ' <i class="sw-badge">ChatGPT</i>' : ''}</b><span>${escHtml(w.exercises.slice(0, 3).map((x) => x.name).join(', '))}${w.exercises.length > 3 ? ` +${w.exercises.length - 3}` : ''}${done[w.id] ? ` · last done ${escHtml(dayText(done[w.id]))}` : ''}</span></span>
      <span class="lib-chev" aria-hidden="true">›</span>
    </button>`).join('');
  const have = new Set(saved.map((w) => w.from));
  const suggestions = STARTERS.filter((t) => !have.has(t.key)).map((t) => {
    const w = fromStarter(t.key, 'preview');
    return `<button type="button" class="sw-sug stile-${w.tone}" data-action="sw-starter" data-key="${t.key}"><b>${escHtml(w.name)}</b><span>${w.exercises.length} moves</span><span>about ${estimateMinutes(w.exercises, state.restSeconds)} min</span></button>`;
  }).join('');
  const history = state.log.slice(-5).reverse().map((e) => `<li><span>${formatDate(e.date)}</span><span>${e.name ? escHtml(e.name) : `Session ${e.session}`}</span></li>`).join('');

  return `<div class="app-shell">
    ${topbar(false)}
    ${planner.tabs('strength')}
    <section class="page">
      <h1 class="visually-hidden">Workouts</h1>
      ${planner.workoutsSwitch('strength')}
      ${nextCard()}
      <h2 class="section-title">My workouts</h2>
      <div class="sw-list">${rows || '<p class="empty-hint">No saved workouts yet.</p>'}</div>
      <button type="button" class="sw-create" data-action="sw-create">+ Create workout</button>
      ${suggestions ? `<h2 class="section-title">Suggested</h2><div class="sw-sugs">${suggestions}</div>` : ''}
      ${libraryCard()}
      ${progressSection()}
      <h2 class="section-title">Recent sessions</h2>
      ${history ? `<ul class="history">${history}</ul>` : '<p class="empty-hint">Finished sessions will show up here with the date.</p>'}
    </section>
    ${state.view === 'home' ? strengthSheets() : ''}
  </div>`;
}

// Pop-ups on the Strength tab (and the swap pop-up during a workout).
function strengthSheets() {
  return `${state.wk ? workoutSheet() : ''}${state.edit ? editSheet() : ''}${state.addMove ? addMoveSheet() : ''}${state.swap ? swapSheet() : ''}`;
}
const sheetHead = (title, close) => `<div class="sheet-head"><h2>${escHtml(title)}</h2><div class="sheet-head-actions"><button type="button" class="sheet-close" data-action="${close}" aria-label="Close">×</button></div></div>`;

// A saved workout, or a suggested one, before starting it.
function workoutSheet() {
  const starter = state.wk.key ? fromStarter(state.wk.key, 'preview') : null;
  const w = starter || workoutById(state.wk.id);
  if (!w) return '';
  const done = !starter && lastDone()[w.id];
  return `<div class="sheet-backdrop" data-action="sw-close"></div>
    <div class="sheet themed sw-sheet stile-${w.tone || 'C'}" role="dialog" aria-modal="true" aria-label="${escHtml(w.name)}">
      ${sheetHead(w.name, 'sw-close')}
      <div class="sheet-body">
        <p class="sheet-note">${movesText(w.exercises)}${done ? ` · last done ${escHtml(dayText(done))}` : ''}${starter ? ' · suggested' : ''}</p>
        ${w.notes ? `<p class="sw-notes">${escHtml(w.notes)}</p>` : ''}
        <div class="sw-exlist">${w.exercises.map((x) => exRow(x)).join('')}</div>
        ${starter
    ? `<button type="button" class="primary-button full" data-action="sw-starter-save" data-start="1">Add to my workouts &amp; start</button>
           <button type="button" class="quiet-button full" data-action="sw-starter-save">Add to my workouts</button>`
    : `<button type="button" class="primary-button full" data-action="sw-start" data-id="${escHtml(w.id)}">Start now</button>
           <button type="button" class="quiet-button full" data-action="sw-edit" data-id="${escHtml(w.id)}">Edit or swap moves</button>`}
        <p class="sheet-note">${starter ? 'Saved workouts can be edited, and any move swapped.' : 'Starting puts it on today in your plan. To plan it on another day, use + on Home or the Plan tab.'}</p>
      </div>
    </div>`;
}

// Create or edit a workout. "Build for me" fills the list from the library.
function editSheet() {
  const e = state.edit;
  const b = e.build;
  const chip = (action, value, on, label) => `<button type="button" class="sw-chip ${on ? 'on' : ''}" data-action="${action}" data-value="${value}" aria-pressed="${on}">${label}</button>`;
  const builder = `<div class="sw-build">
      <div class="sw-build-row"><span>How long</span>${BUILD_MINUTES.map((m) => chip('sw-build-min', m, b.minutes === m, `${m} min`)).join('')}</div>
      <div class="sw-build-row"><span>Focus</span>${GROUPS.map((g) => chip('sw-build-focus', g.id, b.focus.includes(g.id), escHtml(g.id === 'hips' ? 'Hips' : g.id === 'calves' ? 'Calves' : g.id === 'power' ? 'Power' : g.name))).join('')}</div>
      <div class="sw-build-row"><span>Kit</span>${KITS.map((k) => chip('sw-build-kit', k.id, b.kit.includes(k.id), k.name)).join('')}</div>
      <button type="button" class="primary-button full" data-action="sw-build">${e.exercises.length ? '🔀 Build again' : 'Build it for me'}</button>
    </div>`;
  const rows = e.exercises.map((x, i) => exRow(x, `<span class="sw-ex-tools">
      <span class="sw-sets"><button type="button" data-action="sw-sets" data-index="${i}" data-delta="-1" aria-label="One set fewer">−</button><button type="button" data-action="sw-sets" data-index="${i}" data-delta="1" aria-label="One set more">+</button></span>
      <button type="button" class="sw-tool" data-action="sw-swap-open" data-index="${i}" aria-label="Swap ${escHtml(x.name)}">⇄</button>
      <button type="button" class="sw-tool" data-action="sw-remove" data-index="${i}" aria-label="Remove ${escHtml(x.name)}">×</button>
    </span>`)).join('');
  return `<div class="sheet-backdrop" data-action="sw-edit-close"></div>
    <div class="sheet sw-sheet sw-edit" role="dialog" aria-modal="true" aria-label="${e.id ? 'Edit workout' : 'New workout'}">
      ${sheetHead(e.id ? 'Edit workout' : 'New workout', 'sw-edit-close')}
      <div class="sheet-body">
        <label class="sw-name"><span>Name</span><input type="text" data-sw-name maxlength="60" value="${escHtml(e.name)}" placeholder="e.g. Legs & hips"/></label>
        ${e.exercises.length && !e.showBuild
    ? `<div class="sw-build-bar"><button type="button" class="quiet-button" data-action="sw-build">🔀 Build again</button><button type="button" class="quiet-button" data-action="sw-build-show"><span>Options ›</span><small>${b.minutes} min · ${escHtml(GROUPS.filter((g) => b.focus.includes(g.id)).map((g) => g.id).join(', '))}</small></button></div>`
    : `<h3 class="sheet-sub">Build for me</h3>${builder}`}
        <h3 class="sheet-sub">Moves${e.exercises.length ? ` · ${movesText(e.exercises)}` : ''}</h3>
        <div class="sw-exlist">${rows || '<p class="sheet-note">Build it for you above, or add moves one at a time.</p>'}</div>
        <button type="button" class="sw-create" data-action="sw-add-open">+ Add a move</button>
        ${e.error ? `<p class="sw-error">${escHtml(e.error)}</p>` : ''}
        <button type="button" class="primary-button full" data-action="sw-save">Save</button>
        <button type="button" class="quiet-button full" data-action="sw-save" data-start="1">Save &amp; start now</button>
        ${e.id ? (e.confirmDelete
    ? '<div class="reset-row"><span>Delete this workout? Sessions already planned or done stay.</span><button class="danger-button" type="button" data-action="sw-delete-confirm">Delete</button><button class="quiet-button" type="button" data-action="sw-delete-cancel">Keep</button></div>'
    : '<button type="button" class="text-button" data-action="sw-delete">Delete workout</button>') : ''}
      </div>
    </div>`;
}

// Pick a move from the library to add.
function addMoveSheet() {
  const g = state.addMove.group || 'legs';
  const inList = new Set(state.edit.exercises.map((x) => x.lib));
  const chips = GROUPS.map((x) => `<button type="button" class="lib-chip lg-${x.id} ${g === x.id ? 'on' : ''}" data-action="sw-add-group" data-group="${x.id}" aria-pressed="${g === x.id}">${x.name}</button>`).join('');
  const tiles = LIBRARY.filter((e) => e.group === g).map((e) => `<button type="button" class="lib-tile lg-${e.group} ${inList.has(e.id) ? 'in' : ''}" data-action="sw-add" data-id="${e.id}">${miniDemo(e.id)}<span class="lib-name">${escHtml(e.name)}${inList.has(e.id) ? ' ✓' : ''}</span></button>`).join('');
  return `<div class="sheet-backdrop" data-action="sw-add-close"></div>
    <div class="sheet sw-sheet" role="dialog" aria-modal="true" aria-label="Add a move">
      ${sheetHead('Add a move', 'sw-add-close')}
      <div class="sheet-body"><div class="lib-chips" role="toolbar" aria-label="Group">${chips}</div><div class="lib-grid">${tiles}</div></div>
    </div>`;
}

// Moves that could replace one: similar ones first, then everything else.
function swapList() {
  const sw = state.swap;
  return sw.from === 'edit' ? state.edit.exercises : customDef(state.activeSession)?.exercises || [];
}
function swapSheet() {
  const sw = state.swap;
  const list = swapList();
  const x = list[sw.index];
  if (!x) return '';
  const alt = alternatives(x.lib, list.map((y) => y.lib));
  const row = (e) => {
    const ex = exerciseFor(e.id);
    return `<button type="button" class="sw-pick ${sw.pick === e.id ? 'on' : ''}" data-action="sw-swap-pick" data-id="${e.id}" aria-pressed="${sw.pick === e.id}">${exRow({ ...ex, sets: x.sets })}</button>`;
  };
  const inSession = sw.from === 'session';
  const w = inSession ? workoutById(planner.planner.sessions[state.activeSession.slice(2)]?.strength?.workoutId) : null;
  return `<div class="sheet-backdrop" data-action="sw-swap-close"></div>
    <div class="sheet sw-sheet" role="dialog" aria-modal="true" aria-label="Swap ${escHtml(x.name)}">
      ${sheetHead(`Swap ${x.name}`, 'sw-swap-close')}
      <div class="sheet-body">
        <h3 class="sheet-sub">${x.lib ? `Similar · ${escHtml(groupName(libraryEntry(x.lib)?.group))}` : 'Moves'}</h3>
        <div class="sw-exlist">${(x.lib ? alt.same : alt.other).map(row).join('')}</div>
        ${x.lib ? `<details class="sw-more"><summary>Other moves</summary><div class="sw-exlist">${alt.other.map(row).join('')}</div></details>` : ''}
      </div>
      ${inSession && sw.pick ? `<div class="sw-swap-actions"><button type="button" class="quiet-button" data-action="sw-swap-do">Just today</button>${w ? `<button type="button" class="primary-button" data-action="sw-swap-do" data-always="1">Always</button>` : ''}</div>` : ''}
    </div>`;
}

// ---------------------------------------------------------------------------
// Exercise library: every move with a demo, by group. Tap one for its cues.
// ---------------------------------------------------------------------------
// Small tiles show the moving body only; the big pop-up adds the coaching layer.
const miniDemo = (id, cls = 'lib-demo') => `<span class="${cls}" data-ex="${id}">${figureSvg(id, { coach: cls.includes('big') })}</span>`;
// Group colour class for a demo (legs blue, hips purple, ...).
const demoGroup = (id) => { const g = libraryEntry(id)?.group; return g ? `lg-${g}` : ''; };
const groupName = (g) => GROUPS.find((x) => x.id === g)?.name || '';

function libraryCard() {
  const peek = [['goblet-squat', 'legs'], ['nordic-curl', 'hips'], ['pogo-hops', 'calves']];
  return `<button class="lib-card" type="button" data-action="open-library">
    <span class="lib-card-text"><strong>Exercise library</strong><span>${LIBRARY.length} exercises with demos</span></span>
    <span class="lib-peek">${peek.map(([id, g]) => `<span class="lib-peek-box lg-${g}">${miniDemo(id)}</span>`).join('')}</span><span class="lib-chev" aria-hidden="true">›</span>
  </button>`;
}

function libraryDetail(id) {
  const entry = libraryEntry(id);
  if (!entry) return '';
  const own = libraryExercise(id);
  const kind = entry.kind || own?.kind || 'reps';
  const names = entry.aliases.filter((a) => a.toLowerCase() !== entry.name.toLowerCase()).slice(0, 5);
  return `<div class="sheet-backdrop" data-action="close-library-item"></div>
    <div class="sheet themed lib-sheet lg-${entry.group}" role="dialog" aria-modal="true" aria-label="${escHtml(entry.name)}">
      <div class="sheet-head"><h2>${escHtml(entry.name)}</h2><div class="sheet-head-actions"><button type="button" class="sheet-close" data-action="close-library-item" aria-label="Close">×</button></div></div>
      <div class="sheet-body">
        <div class="lib-big"><span class="fig-cue" data-cue="${id}"></span>${miniDemo(id, 'lib-demo big')}</div>
        <div class="lib-tags"><span class="lib-tag">${groupName(entry.group)}</span><span class="lib-tag">${kind === 'hold' ? 'Hold' : 'Reps'}${entry.sides ? ' · each side' : ''}</span>${planner.workouts().filter((w) => w.exercises.some((x) => x.lib === id)).map((w) => `<span class="lib-tag on">In ${escHtml(w.name)}</span>`).join('')}</div>
        ${own?.cue || entry.cue ? `<p class="exercise-cue">${escHtml(own?.cue || entry.cue)}</p>` : ''}
        ${own?.tip || entry.tip ? `<p class="form-tip">${escHtml(own?.tip || entry.tip)}</p>` : ''}
        ${entry.why ? `<p class="lib-why"><b>For runners:</b> ${escHtml(entry.why)}</p>` : ''}
        ${names.length ? `<p class="sheet-note">ChatGPT plans that say ${names.map((n) => `“${escHtml(n)}”`).join(', ')} get this demo.</p>` : ''}
      </div>
    </div>`;
}

function renderLibrary() {
  const g = state.libGroup || 'all';
  const order = (e) => GROUPS.findIndex((x) => x.id === e.group);
  const list = LIBRARY.filter((e) => g === 'all' || e.group === g).sort((a, b) => order(a) - order(b));
  const chips = [{ id: 'all', name: 'All' }, ...GROUPS].map((x) => `<button type="button" class="lib-chip ${x.id === 'all' ? '' : `lg-${x.id}`} ${g === x.id ? 'on' : ''}" data-action="library-group" data-group="${x.id}" aria-pressed="${g === x.id}">${x.name}</button>`).join('');
  const tiles = list.map((e) => `<button type="button" class="lib-tile lg-${e.group}" data-action="open-library-item" data-id="${e.id}">${miniDemo(e.id)}<span class="lib-name">${escHtml(e.name)}</span></button>`).join('');
  return `<div class="app-shell">
    <header class="topbar"><button class="back-link" type="button" data-action="close-library"><span aria-hidden="true">←</span> Strength</button><span class="topbar-meta">${list.length} exercises</span></header>
    ${planner.tabs('strength')}
    <section class="page lib-page">
      <h1 class="lib-h1">Exercise library</h1>
      <div class="lib-chips" role="toolbar" aria-label="Filter by group">${chips}</div>
      <div class="lib-grid">${tiles}</div>
      <p class="footer-note">ChatGPT strength sessions that use these exercises get the demo and cues during your workout.</p>
    </section>
    ${state.libItem ? libraryDetail(state.libItem) : ''}
  </div>`;
}

// Personal bests and step-up flags for every exercise with something logged.
function progressSection() {
  const rows = loggedExerciseIds(state.setLog).map((id) => {
    const history = exerciseHistory(state.setLog, id);
    if (!history.length) return '';
    const name = libraryExercise(id.replace(/~\d+$/, ''))?.name || id.replace(/^x-/, '').replace(/-/g, ' ');
    const last = history[history.length - 1];
    const ready = readyToProgress(history);
    return `<li><span class="pg-name">${escHtml(name)}${ready ? ' <b class="step-chip">Step up</b>' : ''}</span><span class="pg-best">Best ${setText(personalBest(history))}</span><span class="pg-last">Last: ${last.sets.map((x) => (x.secs != null ? `${x.secs}s` : `${x.reps}${x.kg ? ` @ ${kgText(x)}` : ''}`)).join(', ')}</span></li>`;
  }).join('');
  return rows ? `<details class="tip pg-fold"><summary>Progress · personal bests</summary><ul class="progress-list">${rows}</ul></details>` : '';
}

function renderWarmup() {
  const marks = warmMarks();
  const done = warmup.filter((w) => marks[w.id]).length;
  const rows = warmup.map((w) => {
    const running = state.warmTimer?.id === w.id;
    const right = running
      ? `<span class="set-status running" data-warm-clock>${formatClock(Math.ceil((state.warmTimer.endsAt - Date.now()) / 1000))}</span>`
      : `<span class="set-status">${w.dose}${w.seconds && !marks[w.id] ? ' · tap to time' : ''}</span>`;
    return `<button class="set-row" type="button" data-action="warm-item" data-id="${w.id}" aria-pressed="${Boolean(marks[w.id])}">
      <span class="set-check" aria-hidden="true">✓</span><span class="set-label">${w.name}</span>${right}</button>`;
  }).join('');
  return `<div class="app-shell">
    ${topbar(true)}
    <section class="workout-page">
      <div class="workout-eyebrow">Warm-up · about 5 minutes</div>
      <h1 class="workout-title">Get loose first</h1>
      <p class="lede">A quick warm-up gets your hips, knees and ankles ready. Tap each one as you finish it.</p>
      <div class="set-list warm-list">${rows}</div>
      <div class="start-row"><button class="primary-button full" type="button" data-action="begin-workout">${done === warmup.length ? 'Start the workout' : 'Start the workout'} <span aria-hidden="true">→</span></button></div>
      <button class="text-button" type="button" data-action="begin-workout">Skip the warm-up</button>
    </section>
  </div>`;
}

const RING = 2 * Math.PI * 88;
function nextUp(index) {
  const list = exerciseList();
  const e = list[index];
  if (!e) return '';
  const marks = setMarks(state.activeSession, e);
  const n = Math.max(0, marks.findIndex((c) => !c));
  const fig = figId(e);
  const pic = fig && hasFigure(fig)
    ? `<div class="next-demo ${demoGroup(fig)}" id="next-demo" data-ex="${fig}">${figureSvg(fig)}</div>`
    : e.img ? `<img src="./img/${e.img}-start.webp" alt="" width="96" height="72"/>` : '';
  return `<div class="next-card ${fig && hasFigure(fig) ? 'with-demo' : ''}"><div class="next-text"><span class="next-kicker">Up next</span><strong>${escHtml(e.name)}</strong><span>Set ${n + 1} of ${marks.length} · ${targetText(e, state.week)}</span></div>${pic}</div>`;
}

function restOverlay() {
  const t = state.timer;
  const finished = state.restFinished;
  const remaining = finished ? 0 : timerSeconds(t);
  const frac = finished || !t.duration ? 1 : 1 - Math.min(1, remaining / t.duration);
  return `<div class="rest-overlay ${finished ? 'done' : ''}" role="${finished ? 'status' : 'timer'}" aria-label="${finished ? 'Rest complete' : 'Rest'}">
    <div class="rest-inner">
      <div class="rest-title">${finished ? 'Time to go' : t.paused ? 'Rest · paused' : 'Rest'}</div>
      <div class="rest-ring">
        <svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="88" class="ring-track"/><circle cx="100" cy="100" r="88" class="ring-fill" data-ring style="stroke-dasharray:${RING};stroke-dashoffset:${RING * frac}"/></svg>
        <div class="rest-digits" ${finished ? '' : 'data-clock="active"'}>${finished ? 'Go' : formatClock(remaining)}</div>
      </div>
      ${finished ? '' : `<div class="rest-adjust"><button type="button" data-action="rest-adjust" data-delta="-15">−15 s</button><button type="button" data-action="${t.paused ? 'resume-timer' : 'pause-timer'}">${t.paused ? 'Resume' : 'Pause'}</button><button type="button" data-action="rest-adjust" data-delta="15">+15 s</button></div>`}
      ${nextUp(finished ? state.exerciseIndex : t.nextIndex ?? state.exerciseIndex)}
      <button type="button" class="primary-button full" data-action="${finished ? 'dismiss-rest' : 'skip-rest'}">${finished ? 'Start next set' : 'Skip rest'}</button>
    </div>
  </div>`;
}

function restPanel() {
  if (state.restFinished || state.timer?.mode === 'rest') return restOverlay();
  if (state.restFinished) {
    return `<div class="timer-panel ready" role="status"><div class="timer-label">Rest complete</div><div class="timer-digits">Go</div><p class="timer-next">Start your next set when you're ready.</p><div class="timer-controls"><button type="button" data-action="dismiss-rest">Continue</button></div></div>`;
  }
  const t = state.timer;
  if (!t || !['rest', 'hold'].includes(t.mode)) return '';
  const remain = formatClock(timerSeconds(t));
  const pauseBtn = `<button type="button" data-action="${t.paused ? 'resume-timer' : 'pause-timer'}">${t.paused ? 'Resume' : 'Pause'}</button>`;
  if (t.mode === 'hold') {
    const label = t.switching ? 'Switch sides' : t.sides ? `${t.sides[t.sideIndex]} · hold` : 'Hold steady';
    const note = t.switching ? 'Get set on your other side.' : t.sides && t.sideIndex === 0 ? 'Right side comes next.' : 'The set is ticked off when the hold ends.';
    return `<div class="timer-panel hold ${t.switching ? 'switching' : ''}" role="timer"><div class="timer-label">${label}</div><div class="timer-digits" data-clock="active">${remain}</div><p class="timer-next">${note}</p><div class="timer-controls">${pauseBtn}<button type="button" data-action="cancel-timer">Cancel</button></div></div>`;
  }
  return `<div class="timer-panel" role="timer"><div class="timer-label">Rest</div><div class="timer-digits" data-clock="active">${remain}</div><p class="timer-next">Next: ${t.nextLabel}</p><div class="timer-controls">${pauseBtn}<button type="button" data-action="skip-rest">Skip rest</button></div></div>`;
}

function renderComplete(session) {
  if (isCustom(session)) {
    return `<div class="app-shell">
    ${topbar(true)}
    <section class="completion-panel"><div class="completion-mark" aria-hidden="true">✓</div>
      <h2>${escHtml(sessionLabel(session))} complete.</h2>
      <p>Nice work. It's ticked off on your calendar.</p>
      <div class="completion-actions"><button class="primary-button" type="button" data-action="exit-session">${state.returnTo === 'planner' ? 'Back to this week' : 'Back to Strength'}</button></div>
    </section>
  </div>`;
  }
  const other = session === 'A' ? 'B' : 'A';
  const both = weekDone();
  return `<div class="app-shell">
    ${topbar(true)}
    <section class="completion-panel"><div class="completion-mark" aria-hidden="true">✓</div>
      <h2>Session ${session} complete.</h2>
      <p>${both ? `That's week ${state.week} done. Take an easy day, then start week ${state.week + 1}.` : `Next up: Session ${other} after an easy day or a rest day.`}</p>
      <div class="completion-actions">
        ${both ? `<button class="primary-button" type="button" data-action="next-week">Go to week ${state.week + 1}</button>` : ''}
        <button class="${both ? 'quiet-button' : 'primary-button'}" type="button" data-action="exit-session">${state.returnTo === 'planner' ? 'Back to this week' : 'Back to home'}</button>
      </div>
    </section>
  </div>`;
}

function renderWorkout() {
  const session = state.activeSession;
  if (sessionDone(session) && loggedEntry(session)) return renderComplete(session);
  const allDone = sessionDone(session);
  const list = exerciseList(session);
  const exercise = list[state.exerciseIndex];
  const marks = setMarks(session, exercise);
  const setIndex = currentSetIndex(exercise);
  const target = targetText(exercise, state.week);
  const cue = weekCue(state.week, exercise);
  const totals = setTotals(session);
  const t = state.timer;

  const logged = state.setLog[keyFor(session, exercise)] || [];
  const history = exerciseHistory(state.setLog, exercise.id);
  const best = personalBest(history);
  const stepUp = exercise.kind === 'reps' && readyToProgress(history.filter((h) => !(h.week === state.week && h.session === session)));
  const nextHarder = exercise.harder?.[exercise.harder.indexOf(harderVersion(exercise, state.week)) + 1] || '';
  const draft = exercise.kind === 'reps' ? currentDraft(exercise) : null;
  const setRows = marks.map((complete, i) => {
    const current = i === setIndex && !complete;
    const done = complete && logged[i] ? `${setText(logged[i])}${logged[i].pr ? ' <b class="pr-badge">PR</b>' : ''}` : 'Done';
    return `<button class="set-row ${current ? 'current' : ''}" type="button" data-action="toggle-set" data-set="${i}" aria-pressed="${complete}" aria-label="${complete ? 'Uncheck' : 'Complete'} set ${i + 1}">
      <span class="set-check" aria-hidden="true">✓</span><span class="set-label">Set ${i + 1}</span><span class="set-status">${complete ? done : current ? escHtml(exercise.kind === 'hold' ? `${holdDraft(exercise)} sec${exercise.sides ? ' each side' : ''}` : target) : 'Up next'}</span>
    </button>`;
  }).join('');

  const repRunning = t?.mode === 'set' && t.exerciseId === exercise.id;
  const holdRunning = t?.mode === 'hold' && t.exerciseId === exercise.id;
  let setAction = '';
  if (allDone) {
    setAction = `<button class="primary-button full set-action finish-workout" type="button" data-action="finish-workout">Finish workout ✓</button>`;
  } else if (!holdRunning && !(t?.mode === 'rest' || state.restFinished)) {
    if (exercise.kind === 'hold') {
      const secs = holdDraft(exercise);
      setAction = `<div class="set-logger hold-logger" aria-label="Hold length"><div class="logger-field"><span>Hold seconds${exercise.sides ? ' each side' : ''}</span><button type="button" data-action="hold-adjust" data-delta="-5" aria-label="5 seconds shorter">−</button><strong>${secs}</strong><button type="button" data-action="hold-adjust" data-delta="5" aria-label="5 seconds longer">+</button></div></div>
        <button class="primary-button full set-action" type="button" data-action="start-hold">Start ${secs} sec hold${exercise.sides ? ' (left side first)' : ''}</button>`;
    } else if (repRunning) {
      setAction = `<div class="active-clock"><span class="active-clock-label">Set ${setIndex + 1}</span><span class="clock-digits" data-clock="active">${formatClock(timerSeconds(t))}</span></div>
        <button class="primary-button full set-action" type="button" data-action="finish-set">Done with set ${setIndex + 1} ✓</button>`;
    } else {
      setAction = `<button class="primary-button full set-action" type="button" data-action="start-set">Start set ${setIndex + 1}</button>`;
    }
  }

  const dots = list.map((e, i) => `<button type="button" class="ex-dot ${i === state.exerciseIndex ? 'current' : ''} ${exerciseFinished(session, e) ? 'done' : ''}" data-action="go-exercise" data-index="${i}" aria-label="${escHtml(e.name)}"></button>`).join('');

  return `<div class="app-shell">
    ${topbar(true)}
    <section class="workout-page">
      <div class="progress-rail" aria-label="${totals.done} of ${totals.total} sets complete"><span style="width:${Math.round((totals.done / totals.total) * 100)}%"></span></div>
      <div class="ex-dots">${dots}</div>
      <div class="workout-grid">
        <div class="diagram-column">
          <div class="demo ${demoGroup(figId(exercise))} ${state.motionPaused ? 'paused' : ''}" id="demo">
            ${figId(exercise) && hasFigure(figId(exercise)) ? `<span class="fig-cue" id="demo-cue"></span>${figureSvg(figId(exercise))}` : `<div class="no-demo"><strong>${escHtml(exercise.name)}</strong><span>No demo for this one. Follow the cue below.</span></div>`}
${figId(exercise) && hasFigure(figId(exercise)) ? `<button class="demo-toggle" type="button" data-action="toggle-motion" aria-label="${state.motionPaused ? 'Play animation' : 'Pause animation'}">${state.motionPaused ? '▶' : '❚❚'}</button>` : ''}
          </div>
          ${exercise.img ? `<div class="pose-pair">
            <figure><img src="./img/${exercise.img}-start.webp" alt="${exercise.name} start position" loading="lazy" width="480" height="360"/><figcaption>Start</figcaption></figure>
            <figure><img src="./img/${exercise.img}-finish.webp" alt="${exercise.name} ${exercise.kind === 'hold' ? 'hold position' : 'working position'}" loading="lazy" width="480" height="360"/><figcaption>${exercise.kind === 'hold' ? 'Hold' : 'Move'}</figcaption></figure>
          </div>` : ''}
        </div>
        <div class="exercise-copy">
          <div class="exercise-count">Exercise ${state.exerciseIndex + 1} of ${list.length}</div>
          <h2 class="exercise-title">${escHtml(exercise.name)}</h2>
          ${isCustom(session) && !marks.some(Boolean) && !t ? `<button type="button" class="sw-swap-btn" data-action="sw-swap-open" data-index="${state.exerciseIndex}">⇄ Swap move</button>` : ''}
          <div class="exercise-dose">${escHtml(target)} · ${marks.length} set${marks.length === 1 ? '' : 's'}${exercise.custom && exercise.rest != null ? ` · ${exercise.rest}s rest` : ''}</div>
          ${exercise.cue ? `<p class="exercise-cue">${escHtml(exercise.cue)}</p>` : ''}
          ${cue || exercise.tip ? `<p class="form-tip">${escHtml(cue || exercise.tip)}</p>` : ''}
          ${stepUp ? `<div class="step-up"><strong>Ready to step up</strong><span>Your last two sessions hit the top of the range on every set. Add a little weight${nextHarder ? `, or try: ${nextHarder}` : ''}.</span></div>` : ''}
          ${restPanel()}
          ${draft && setAction ? `<div class="set-logger" aria-label="Log set ${setIndex + 1}">
            <div class="logger-field"><span>Reps</span><button type="button" data-action="log-adjust" data-field="reps" data-delta="-1" aria-label="One fewer rep">−</button><strong>${draft.reps}</strong><button type="button" data-action="log-adjust" data-field="reps" data-delta="1" aria-label="One more rep">+</button></div>
            <div class="logger-field"><span>${draft.pair ? 'kg each hand' : 'Added kg'}</span><button type="button" data-action="log-adjust" data-field="kg" data-delta="-${KG_STEP}" aria-label="Less weight">−</button><strong>${draft.kg ? (draft.pair ? `2 × ${draft.kg}` : `+${draft.kg}`) : '0'}</strong><button type="button" data-action="log-adjust" data-field="kg" data-delta="${KG_STEP}" aria-label="More weight">+</button></div>
            <button type="button" class="pair-toggle" data-action="log-pair" aria-pressed="${Boolean(draft.pair)}"><span class="pair-box" aria-hidden="true">✓</span>Two weights, one in each hand</button>
          </div>${best ? `<p class="best-line">Best: ${setText(best)}</p>` : ''}` : ''}
          ${setAction}
          <div class="sets-heading"><h3>Sets</h3><span>Tap to tick off or undo</span></div>
          <div class="set-list">${setRows}</div>
          <label class="rest-choice"><span>Rest between sets</span><select data-action="set-rest">
            ${[30, 45, 60, 90, 120].map((s) => `<option value="${s}" ${state.restSeconds === s ? 'selected' : ''}>${s} seconds</option>`).join('')}
          </select></label>
          <div class="exercise-nav"><button class="quiet-button" type="button" data-action="previous-exercise" ${state.exerciseIndex === 0 ? 'disabled' : ''}>‹ Previous</button><button class="quiet-button" type="button" data-action="next-exercise" ${state.exerciseIndex === list.length - 1 ? 'disabled' : ''}>Next ›</button></div>
        </div>
      </div>
    </section>
    ${state.swap ? swapSheet() : ''}
  </div>`;
}

// Beeps, vibration, voice and reset: shown on the Settings tab.
function strengthSettings() {
  const settings = state.settings;
  const toggle = (key, label) => `<label class="toggle"><span>${label}</span><input type="checkbox" data-setting="${key}" ${settings[key] ? 'checked' : ''}/><i aria-hidden="true"></i></label>`;
  return `<div class="settings">
        ${toggle('sound', 'Beeps at the end of rest and holds')}
        ${toggle('vibrate', 'Vibrate / haptics')}
        ${toggle('voice', 'Spoken cues')}
        <div class="reset-row">${state.confirmReset
    ? '<span>Erase all strength progress and history?</span><button class="danger-button" type="button" data-action="reset-confirm">Erase</button><button class="quiet-button" type="button" data-action="reset-cancel">Cancel</button>'
    : '<span>Erase strength history and personal bests</span><button class="quiet-button" type="button" data-action="reset">Reset</button>'}</div>
      </div>`;
}

function render() {
  const app = document.getElementById('app');
  const html = state.view === 'warmup' ? renderWarmup() : state.view === 'workout' ? renderWorkout() : state.view === 'planner' ? planner.render() : state.view === 'library' ? renderLibrary() : renderHome();
  app.innerHTML = html;
  document.title = state.view === 'library' ? 'Exercise library · Run Studio' : state.view === 'home' ? 'Strength · Run Studio' : state.view === 'planner' ? `${planner.title()} · Run Studio` : `${sessionLabel(state.activeSession)} · Run Studio`;
  document.body.classList.toggle('planner-bg', state.view === 'planner' || state.view === 'home' || state.view === 'library');
  if (state.view === 'planner') planner.attachDrag(app);
  syncScrollLock();
  drawDemo(performance.now());
}

// While a pop-up is open the page behind it must not scroll. iPhone Safari
// ignores overflow: hidden on body, so pin the body in place and put the
// reader back where they were when the pop-up closes.
let lockedScrollY = null;
let lockedPage = '';
const pageKey = () => `${state.view}|${state.view === 'planner' ? planner.title() : ''}`;
function syncScrollLock() {
  const open = !!document.querySelector('.sheet');
  const b = document.body.style;
  if (open && lockedScrollY === null) {
    lockedScrollY = window.scrollY; lockedPage = pageKey();
    Object.assign(b, { position: 'fixed', top: `-${lockedScrollY}px`, left: '0', right: '0', width: '100%' });
  } else if (!open && lockedScrollY !== null) {
    Object.assign(b, { position: '', top: '', left: '', right: '', width: '' });
    // Back to the same spot, unless the pop-up led to another page.
    window.scrollTo(0, pageKey() === lockedPage ? lockedScrollY : 0);
    lockedScrollY = null;
  }
}

// ---------------------------------------------------------------------------
// Demo animation loop
// ---------------------------------------------------------------------------
let animStart = performance.now();
let pausedAt = 0;
function drawDemo(now) {
  const svg = document.querySelector('#demo svg');
  if (!svg) return;
  const exercise = exerciseList()[state.exerciseIndex];
  if (!exercise || !figId(exercise)) return;
  const seconds = state.motionPaused ? pausedAt : (now - animStart) / 1000;
  drawFigure(svg, figId(exercise), phase(figId(exercise), seconds), seconds);
  const cue = document.getElementById('demo-cue');
  if (cue) { const text = cueAt(figId(exercise), seconds); if (cue.textContent !== text) cue.textContent = text; }
}
// The rest screen previews the next exercise's movement (always playing).
function drawNextDemo(now) {
  const box = document.getElementById('next-demo');
  if (!box) return;
  const id = box.dataset.ex;
  drawFigure(box.querySelector('svg'), id, phase(id, now / 1000), now / 1000);
}
// Library thumbnails (Strength page card, library grid and its pop-up).
function drawLibraryDemos(now) {
  for (const box of document.querySelectorAll('.lib-demo[data-ex]')) {
    const id = box.dataset.ex;
    drawFigure(box.firstElementChild, id, phase(id, now / 1000), now / 1000);
  }
  for (const cue of document.querySelectorAll('.fig-cue[data-cue]')) {
    const text = cueAt(cue.dataset.cue, now / 1000);
    if (cue.textContent !== text) cue.textContent = text;
  }
}
function frame(now) {
  if (!state.motionPaused && state.view === 'workout') drawDemo(now);
  if (state.view === 'workout') drawNextDemo(now);
  if (state.view === 'library' || state.view === 'home' || state.swap) drawLibraryDemos(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
function startSession(plannedId = null, session = state.selectedSession, returnTo = plannedId ? 'planner' : 'home') {
  state.plannedId = plannedId;
  state.returnTo = returnTo;
  state.wk = null; state.edit = null; state.swap = null; state.addMove = null;
  state.activeSession = session;
  state.exerciseIndex = firstIncomplete(state.activeSession);
  state.timer = null; state.restFinished = false;
  const anySets = setTotals(state.activeSession).done > 0;
  state.view = anySets || sessionDone(state.activeSession) ? 'workout' : 'warmup';
  animStart = performance.now();
  keepAwake(true);
  window.scrollTo(0, 0);
  render();
}

function exitSession() {
  if (state.activeSession && sessionDone(state.activeSession) && !loggedEntry(state.activeSession)) logSession(state.activeSession);
  if (window.pendingUpdate) { persist(); window.location.reload(); return; }
  state.view = state.returnTo === 'planner' ? 'planner' : 'home'; state.plannedId = null; state.activeSession = null; state.timer = null; state.restFinished = false; state.warmTimer = null;
  keepAwake(false);
  persist(); window.scrollTo(0, 0); render();
}

function goToExercise(index) {
  state.exerciseIndex = Math.max(0, Math.min(exerciseList().length - 1, index));
  if (state.timer?.mode !== 'rest') state.timer = null;
  state.restFinished = false;
  animStart = performance.now(); pausedAt = 0;
  render();
}

const actions = {
  'select-session': (b) => { state.selectedSession = b.dataset.session; persist(); render(); },
  'change-week': (b) => { state.week = Math.max(1, state.week + Number(b.dataset.delta)); state.confirmReset = false; persist(); render(); },
  'next-week': () => {
    state.week += 1;
    state.selectedSession = 'A';
    planner.retargetStrength(state.week, (letter, pw) => !sessionDone(letter, pw) && sessionCounts(letter, pw).complete > 0);
    if (state.view !== 'home') exitSession(); else { persist(); render(); }
    window.scrollTo(0, 0);
  },
  'start-session': () => startSession(null),
  'exit-session': exitSession,
  'begin-workout': () => { state.view = 'workout'; state.warmTimer = null; animStart = performance.now(); window.scrollTo(0, 0); render(); },
  'warm-item': (b) => {
    const item = warmup.find((w) => w.id === b.dataset.id);
    const marks = warmMarks();
    if (state.warmTimer?.id === item.id) { state.warmTimer = null; setWarm(item.id, true); }
    else if (item.seconds && !marks[item.id]) state.warmTimer = { id: item.id, endsAt: Date.now() + item.seconds * 1000, lastBeep: null };
    else setWarm(item.id, !marks[item.id]);
    render();
  },
  'toggle-set': (b) => toggleSet(exerciseList()[state.exerciseIndex], Number(b.dataset.set)),
  'start-set': () => startRepSet(exerciseList()[state.exerciseIndex]),
  'log-adjust': (b) => {
    const e = exerciseList()[state.exerciseIndex]; const d = currentDraft(e);
    const f = b.dataset.field; const step = Number(b.dataset.delta);
    d[f] = f === 'reps' ? Math.max(0, Math.min(99, d.reps + step)) : Math.max(0, Math.min(200, Math.round((d.kg + step) * 10) / 10));
    render();
  },
  'log-pair': () => { const d = currentDraft(exerciseList()[state.exerciseIndex]); d.pair = !d.pair; render(); },
  'finish-set': () => { const e = exerciseList()[state.exerciseIndex]; completeSet(e, currentSetIndex(e)); },
  'finish-workout': finishWorkout,
  'start-hold': () => startHold(exerciseList()[state.exerciseIndex]),
  'hold-adjust': (b) => {
    const e = exerciseList()[state.exerciseIndex]; holdDraft(e);
    state.holdDraft.secs = Math.max(5, Math.min(300, state.holdDraft.secs + Number(b.dataset.delta)));
    render();
  },
  'pause-timer': pauseTimer,
  'resume-timer': resumeTimer,
  'cancel-timer': () => { state.timer = null; state.restFinished = false; render(); },
  'rest-adjust': (b) => { adjustRest(Number(b.dataset.delta)); render(); },
  'skip-rest': () => { state.timer = null; state.restFinished = false; render(); },
  // "Start next set" after a rest starts it straight away (no second Start tap).
  'dismiss-rest': () => {
    state.restFinished = false; state.timer = null;
    const e = exerciseList()[state.exerciseIndex];
    if (state.view !== 'workout' || !e || sessionDone()) { render(); return; }
    if (e.kind === 'hold') startHold(e); else startRepSet(e);
  },
  'toggle-motion': () => {
    if (state.motionPaused) { animStart = performance.now() - pausedAt * 1000; state.motionPaused = false; }
    else { pausedAt = (performance.now() - animStart) / 1000; state.motionPaused = true; }
    render();
  },
  'go-exercise': (b) => goToExercise(Number(b.dataset.index)),
  'previous-exercise': () => goToExercise(state.exerciseIndex - 1),
  'next-exercise': () => goToExercise(state.exerciseIndex + 1),
  'open-library': () => { state.view = 'library'; state.libItem = null; window.scrollTo(0, 0); render(); },
  'close-library': () => { state.view = 'home'; state.libItem = null; window.scrollTo(0, 0); render(); },
  'library-group': (b) => { state.libGroup = b.dataset.group; render(); },
  'open-library-item': (b) => { state.libItem = b.dataset.id; render(); },
  'close-library-item': () => { state.libItem = null; render(); },
  // Strength tab: saved workouts, Create / Build for me, swapping moves.
  'sw-open': (b) => { state.wk = { id: b.dataset.id }; render(); },
  'sw-starter': (b) => { state.wk = { key: b.dataset.key }; render(); },
  'sw-close': () => { state.wk = null; render(); },
  'sw-start': (b) => {
    const sid = planner.strengthToday(b.dataset.id);
    if (sid) startSession(sid, `C.${sid}`, 'home');
  },
  'sw-start-planned': (b) => {
    const s = planner.planner.sessions[b.dataset.id];
    if (!s) return;
    if (s.strength.custom) startSession(s.id, `C.${s.id}`, 'home');
    else { planner.actions['pl-start-strength'](b); state.returnTo = 'home'; }
  },
  'sw-starter-save': (b) => {
    const w = fromStarter(state.wk?.key, `w-${Date.now().toString(36)}`);
    if (!w) return;
    planner.saveWorkouts([...planner.workouts(), w]);
    state.wk = b.dataset.start ? null : { id: w.id };
    if (b.dataset.start) actions['sw-start']({ dataset: { id: w.id } }); else render();
  },
  'sw-create': () => {
    state.wk = null;
    state.edit = { id: null, name: '', autoName: true, exercises: [], build: JSON.parse(JSON.stringify(planner.buildPrefs() || DEFAULT_BUILD)) };
    render();
  },
  'sw-edit': (b) => {
    const w = workoutById(b.dataset.id);
    if (!w) return;
    state.wk = null;
    state.edit = { id: w.id, name: w.name, notes: w.notes, from: w.from, exercises: JSON.parse(JSON.stringify(w.exercises)), build: JSON.parse(JSON.stringify(planner.buildPrefs() || DEFAULT_BUILD)) };
    render();
  },
  'sw-edit-close': () => { state.edit = null; state.addMove = null; state.swap = null; render(); },
  'sw-build-min': (b) => { state.edit.build.minutes = Number(b.dataset.value); planner.setBuildPrefs(state.edit.build); render(); },
  'sw-build-focus': (b) => {
    const f = state.edit.build.focus; const v = b.dataset.value;
    state.edit.build.focus = f.includes(v) ? f.filter((x) => x !== v) : [...f, v];
    planner.setBuildPrefs(state.edit.build); render();
  },
  'sw-build-kit': (b) => {
    const k = state.edit.build.kit; const v = b.dataset.value;
    state.edit.build.kit = k.includes(v) ? k.filter((x) => x !== v) : [...k, v];
    planner.setBuildPrefs(state.edit.build); render();
  },
  'sw-build': () => {
    const e = state.edit;
    if (!e.build.focus.length) { e.error = 'Pick at least one focus.'; render(); return; }
    e.error = null;
    e.exercises = buildWorkout({ ...e.build, rest: state.restSeconds });
    e.showBuild = false;
    if (e.autoName || !e.name.trim()) {
      const names = GROUPS.filter((g) => e.build.focus.includes(g.id)).map((g) => ({ legs: 'Legs', hips: 'Hips', calves: 'Calves', core: 'Core', power: 'Power' }[g.id]));
      const joined = names.length > 1 ? `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}` : names[0] || 'Strength';
      e.name = joined.charAt(0) + joined.slice(1).toLowerCase();
      e.autoName = true;
    }
    render();
  },
  'sw-build-show': () => { state.edit.showBuild = true; render(); },
  'sw-sets': (b) => {
    const x = state.edit.exercises[Number(b.dataset.index)];
    if (x) x.sets = Math.max(1, Math.min(6, x.sets + Number(b.dataset.delta)));
    render();
  },
  'sw-remove': (b) => { state.edit.exercises.splice(Number(b.dataset.index), 1); render(); },
  'sw-add-open': () => { state.addMove = { group: 'legs' }; render(); },
  'sw-add-group': (b) => { state.addMove.group = b.dataset.group; render(); },
  'sw-add': (b) => { const x = exerciseFor(b.dataset.id); if (x) state.edit.exercises.push(x); state.addMove = null; render(); },
  'sw-add-close': () => { state.addMove = null; render(); },
  'sw-swap-open': (b) => { state.swap = { from: state.view === 'workout' ? 'session' : 'edit', index: Number(b.dataset.index), pick: null }; render(); },
  'sw-swap-close': () => { state.swap = null; render(); },
  'sw-swap-pick': (b) => {
    const sw = state.swap;
    if (sw.from === 'edit') { state.edit.exercises = swapExercise(state.edit.exercises, sw.index, b.dataset.id); state.swap = null; }
    else sw.pick = b.dataset.id;
    render();
  },
  // During a workout: change this session's copy, and with "Always" the saved workout too.
  'sw-swap-do': (b) => {
    const sw = state.swap;
    const sid = state.activeSession?.slice(2);
    const list = swapList();
    const old = list[sw.index];
    if (!sid || !old || !sw.pick) return;
    planner.setStrengthExercises(sid, swapExercise(list, sw.index, sw.pick));
    const w = workoutById(planner.planner.sessions[sid]?.strength?.workoutId);
    if (b.dataset.always && w) {
      const i = w.exercises.findIndex((y) => y.lib === old.lib && y.name === old.name);
      if (i !== -1) planner.saveWorkouts(planner.workouts().map((x) => (x.id === w.id ? { ...x, exercises: swapExercise(x.exercises, i, sw.pick), tone: toneFor(swapExercise(x.exercises, i, sw.pick)) } : x)));
    }
    state.swap = null; state.draft = null; state.holdDraft = null;
    animStart = performance.now();
    render();
  },
  'sw-save': (b) => {
    const e = state.edit;
    if (!e.exercises.length) { e.error = 'Add at least one move.'; render(); return; }
    const w = { id: e.id || `w-${Date.now().toString(36)}`, name: e.name.trim() || 'My workout', notes: e.notes || '', exercises: e.exercises, tone: toneFor(e.exercises), ...(e.from ? { from: e.from } : {}) };
    const list = planner.workouts();
    planner.saveWorkouts(e.id ? list.map((x) => (x.id === e.id ? w : x)) : [...list, w]);
    state.edit = null;
    if (b.dataset.start) actions['sw-start']({ dataset: { id: w.id } }); else { state.wk = { id: w.id }; render(); }
  },
  'sw-delete': () => { state.edit.confirmDelete = true; render(); },
  'sw-delete-cancel': () => { state.edit.confirmDelete = false; render(); },
  'sw-delete-confirm': () => { planner.saveWorkouts(planner.workouts().filter((x) => x.id !== state.edit.id)); state.edit = null; render(); },
  reset: () => { state.confirmReset = true; render(); },
  'reset-cancel': () => { state.confirmReset = false; render(); },
  'reset-confirm': () => {
    Object.assign(state, { week: 1, selectedSession: 'A', completed: {}, warmups: {}, log: [], setLog: {}, draft: null, confirmReset: false });
    persist(); render();
  },
};

// Escape closes the top pop-up (desktop keyboards), the same as tapping its × button.
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  const close = [...document.querySelectorAll('.sheet .sheet-close')].pop();
  if (close) { event.preventDefault(); close.click(); }
});

document.getElementById('app').addEventListener('click', (event) => {
  unlockAudio();
  const button = event.target.closest('[data-action]');
  if (!button || button.tagName === 'SELECT') return;
  (actions[button.dataset.action] || planner.actions[button.dataset.action])?.(button);
});

// Forms never reload the page; their submit button's data-action does the work (Enter taps it too).
document.getElementById('app').addEventListener('submit', (event) => event.preventDefault());

document.getElementById('app').addEventListener('input', (event) => {
  if (state.view === 'planner') planner.onInput(event);
  if (event.target.matches('[data-sw-name]') && state.edit) { state.edit.name = event.target.value; state.edit.autoName = false; }
});

document.getElementById('app').addEventListener('change', (event) => {
  if (state.view === 'planner' && planner.onChange(event)) return;
  if (event.target.matches('[data-action="set-rest"]')) {
    state.restSeconds = Number(event.target.value);
    persist();
  } else if (event.target.matches('[data-setting]')) {
    state.settings[event.target.dataset.setting] = event.target.checked;
    persist();
    if (event.target.dataset.setting === 'sound' && event.target.checked) { unlockAudio(); beep(); }
    if (event.target.dataset.setting === 'voice' && event.target.checked) say('Spoken cues on.');
  }
});

// ---------------------------------------------------------------------------
// Weekly planner ("This week") wiring
// ---------------------------------------------------------------------------
// Backup and sync through the Worker; the passcode is the login.
var sync = null; // eslint-disable-line no-var
const planner = createPlanner({
  brandMark,
  strengthSettings,
  onSaved: () => sync?.markDirty(),
  syncNow: () => sync.syncNow(),
  syncStatus: () => sync.status(),
  render: () => render(),
  setView: (v) => { state.view = v; },
  showStrength: () => { state.view = 'home'; window.scrollTo(0, 0); render(); },
  strengthWeek: () => state.week,
  strengthData: () => ({
    log: state.log, setLog: state.setLog, week: state.week,
    stepUps: [...new Set(loggedExerciseIds(state.setLog).filter((id) => readyToProgress(exerciseHistory(state.setLog, id))).map((id) => libraryExercise(id.replace(/~\d+$/, ''))?.name).filter(Boolean))],
  }),
  strengthStageLabel: (week) => { const st = stage(week); return `${st.label} · ${st.weekIn} of ${st.of}`; },
  sessionName: (letter) => (isCustom(letter) ? sessionLabel(letter) : sessionNames[letter] || ''),
  strengthProgress: (letter, week) => sessionCounts(letter, week),
  // What was done in a session: each exercise with its ticked sets (logged reps/kg or hold time).
  strengthDone: (letter, week) => exList(letter).map((e) => {
    const logged = state.setLog[keyFor(letter, e, week)] || [];
    const sets = setMarks(letter, e, week).map((m, i) => (m ? setText(logged[i]) || 'done' : null)).filter(Boolean);
    return { name: e.name, sets, total: setCount(e, week) };
  }),
  startStrength: (letter, week, plannedId) => {
    if (isCustom(letter)) { startSession(plannedId, letter); return; }
    // A planned session never opens on a session already finished in that
    // program week: move it to the first week where this letter is still to do.
    const s = plannedId ? planner.planner.sessions[plannedId] : null;
    if (s?.status === 'planned' && sessionDone(letter, week)) {
      let w = Math.max(week + 1, state.week);
      while (sessionDone(letter, w)) w += 1;
      planner.setStrengthWeek(plannedId, w); week = w;
    }
    state.week = Math.max(1, week);
    state.selectedSession = letter;
    persist();
    startSession(plannedId);
  },
});

// Reload but come back to the same tab (and scroll position) afterwards.
const RESUME_KEY = 'rs.resume';
function reloadKeepingPlace() {
  try { sessionStorage.setItem(RESUME_KEY, JSON.stringify({ app: state.view === 'home' || state.view === 'library' ? 'home' : 'planner', ui: planner.viewState(), y: lockedScrollY ?? window.scrollY })); } catch { /* reload anyway */ }
  window.location.reload();
}
let resume = null;
try { resume = JSON.parse(sessionStorage.getItem(RESUME_KEY) || 'null'); sessionStorage.removeItem(RESUME_KEY); } catch { resume = null; }
if (resume) { planner.restoreView(resume.ui); if (resume.app === 'home') state.view = 'home'; }

let lastProblem = null;
sync = createSync({
  endpoint: () => planner.planner.intervals.endpoint,
  canApply: () => state.view !== 'workout' && state.view !== 'warmup',
  // Fresh data arrived from another device: start again from it.
  onRemoteApplied: () => reloadKeepingPlace(),
  onStatus: (st) => {
    planner.refreshSyncBox();
    // Show or clear the "Backup not saved" line on Home.
    const problem = syncProblem(st);
    if (problem !== lastProblem && (problem || st.state === 'synced')) { lastProblem = problem; if (state.view === 'planner') render(); }
  },
});

// Program week follows the calendar (strengthWeekFor), and planned sessions follow it.
function alignStrengthWeek() {
  if (state.view === 'workout' || state.view === 'warmup') return;
  const w = strengthWeekFor(state.log, state.week, todayInSydney());
  if (w !== state.week) { state.week = w; state.selectedSession = 'A'; persist(); }
  planner.retargetStrength(state.week, (letter, pw) => !sessionDone(letter, pw) && sessionCounts(letter, pw).complete > 0);
}
alignStrengthWeek();
// Planned Session A/B entries not yet started become copies of the saved workouts.
planner.migrateAB((letter, pw) => setTotals(letter, pw).done > 0);
render();
if (resume?.y) window.scrollTo(0, resume.y);
setInterval(tick, 250);
// Sync first, then look for completed runs so both devices agree on what's linked.
// Then take moved or skipped runs off Intervals, but only from an up-to-date plan.
const refresh = async () => {
  const synced = await Promise.resolve(sync.syncNow()).catch(() => 'error');
  await planner.pullActivities();
  if (['pushed', 'unchanged'].includes(synced)) await planner.tidyIntervals();
};
refresh();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  alignStrengthWeek();
  if (state.view === 'planner' || state.view === 'home') render();
  refresh();
});
window.addEventListener('online', () => sync.syncNow());

// Updates: check for a new version whenever the app comes to the front, and
// reload once when it arrives (never in the middle of a workout).
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  const reloadWhenIdle = () => {
    if (reloading) return;
    if (state.view === 'warmup' || state.view === 'workout') { window.pendingUpdate = true; return; }
    reloading = true; reloadKeepingPlace();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) reloadWhenIdle(); });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch(() => {});
  });
}
