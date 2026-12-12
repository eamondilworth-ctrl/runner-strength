import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlan, parseDuration, parseDistance, parsePaceRange, buildPrompt, planStart, replaceable, matchExercise } from '../planner/importer.js';
import { intervalsText, validateWorkout, notesForIntervals, INTERVALS_NOTES_MAX } from '../planner/runs.js';

const WEEK = '2026-12-07'; // a Monday

const CHATGPT_REPLY = `Here's a balanced week for you!

\`\`\`json
{
  "runs": [
    {
      "date": "2026-12-08",
      "name": "Intervals 6 x 3 min",
      "kind": "intervals",
      "notes": "Smooth, not all-out",
      "steps": [
        { "type": "warmup", "duration": "12m" },
        { "type": "repeat", "reps": 6, "steps": [
          { "type": "run", "duration": "3m", "pace": "5:15-5:00" },
          { "type": "rest", "duration": "2m" }
        ] },
        { "type": "cooldown", "duration": "10m" }
      ]
    },
    { "date": "2026-12-10", "name": "Easy run", "kind": "easy", "steps": [{ "type": "run", "duration": "45m" }] },
    { "day": "Sunday", "name": "Long run", "steps": [{ "type": "run", "distance": "16km", "pace": "6:40-6:10 /km" }] },
    { "date": "2026-12-09", "strength": "B" },
  ]
}
\`\`\`

Let me know if you want any changes.`;

test('reads a ChatGPT reply with chat text, a code fence and a trailing comma', () => {
  const { items } = parsePlan(CHATGPT_REPLY, { weekStart: WEEK });
  assert.equal(items.length, 4);
  assert.ok(items.every((i) => i.problems.length === 0), JSON.stringify(items.map((i) => i.problems)));
  const [iv, easy, long, strength] = items;
  assert.equal(iv.date, '2026-12-08');
  assert.equal(iv.run.kind, 'intervals');
  assert.equal(iv.run.notes, 'Smooth, not all-out');
  assert.equal(iv.run.steps[1].type, 'repeat');
  assert.equal(iv.run.steps[1].reps, 6);
  assert.deepEqual(iv.run.steps[1].steps[0].pace, { slow: 315, fast: 300 });
  assert.equal(iv.run.steps[1].steps[1].pace, null);
  assert.match(intervalsText(iv.run), /Run 3m 5:15-5:00\/km Pace intensity=active/);
  assert.equal(easy.run.steps[0].pace, null);
  assert.equal(long.date, '2026-12-13', 'Sunday maps into the week');
  assert.equal(long.run.kind, 'long', 'kind guessed from the name');
  assert.deepEqual(long.run.steps[0].measure, { by: 'distance', km: 16 });
  assert.deepEqual(strength, { key: 3, date: '2026-12-09', type: 'strength', letter: 'B', problems: [] });
});

test('accepts a bare array, smart quotes and other step spellings', () => {
  const text = `[{“date”: “2026-12-12”, “name”: “Tempo 20”, “steps”: [{“type”: “Warm up”, “duration”: 10}, {“type”: “work”, “time”: “20:00”, “pace”: “5:30/km”}, {“type”: “cool-down”, “duration”: “1h5m”}]}]`;
  const { items } = parsePlan(text, { weekStart: WEEK });
  assert.equal(items.length, 1);
  const r = items[0].run;
  assert.equal(r.kind, 'tempo');
  assert.deepEqual(r.steps.map((s) => s.type), ['warmup', 'run', 'cooldown']);
  assert.deepEqual(r.steps.map((s) => s.measure.seconds), [600, 1200, 3900]);
  assert.deepEqual(r.steps[1].pace, { slow: 330, fast: 330 });
});

test('a run with only a top-level duration becomes one step', () => {
  const { items } = parsePlan('{"runs":[{"day":"Wed","name":"Recovery jog","duration":"30 min"}]}', { weekStart: WEEK });
  assert.equal(items[0].date, '2026-12-09');
  assert.equal(items[0].run.kind, 'recovery');
  assert.equal(items[0].run.steps.length, 1);
  assert.equal(items[0].run.steps[0].measure.seconds, 1800);
});

test('flags problems per item instead of failing the whole plan', () => {
  const text = JSON.stringify({ runs: [
    { name: 'No date', steps: [{ type: 'run', duration: '30m' }] },
    { date: '2026-12-08', name: 'Bad step', steps: [{ type: 'sprint', duration: '1m' }, { type: 'run' }] },
    { date: '2026-12-01', name: 'Past', steps: [{ type: 'run', duration: '30m' }] },
    { date: '2026-12-09', name: 'Fine', steps: [{ type: 'run', duration: '30m' }] },
  ] });
  const { items } = parsePlan(text, { weekStart: WEEK, today: '2026-12-07' });
  assert.match(items[0].problems.join(' '), /date/);
  assert.match(items[1].problems.join(' '), /unknown step type "sprint"/);
  assert.match(items[1].problems.join(' '), /duration or distance/);
  assert.match(items[2].problems.join(' '), /passed/);
  assert.deepEqual(items[3].problems, []);
});

test('plain-language errors when nothing can be read', () => {
  assert.throws(() => parsePlan('Sure! Here is your plan: Monday easy 5k', { weekStart: WEEK }), /No plan found/);
  assert.throws(() => parsePlan('{"runs": [ {"date": ', { weekStart: WEEK }), /cut off|could not be read/);
  assert.throws(() => parsePlan('{"runs": []}', { weekStart: WEEK }), /No runs found/);
});

test('duration, distance and pace readers', () => {
  assert.equal(parseDuration('90s'), 90);
  assert.equal(parseDuration('10 min'), 600);
  assert.equal(parseDuration('1 hour 10 minutes'), 4200);
  assert.equal(parseDuration('1:05:00'), 3900);
  assert.equal(parseDuration(12), 720);
  assert.equal(parseDuration('fast'), null);
  assert.equal(parseDistance('800m'), 0.8);
  assert.equal(parseDistance('5k'), 5);
  assert.equal(parseDistance(10), 10);
  assert.equal(parseDistance('far'), null);
  assert.deepEqual(parsePaceRange('5:00-5:15 min/km'), { slow: 315, fast: 300 });
  assert.deepEqual(parsePaceRange('4:50 to 5:00'), { slow: 300, fast: 290 });
  assert.equal(parsePaceRange(null), null);
  assert.equal(parsePaceRange('easy'), null);
});

test('the prompt only asks ChatGPT to reformat its plan, with no planning rules', () => {
  const text = buildPrompt({ today: '2026-12-11', start: planStart('2026-12-11') });
  assert.match(text, /Today is Friday 11 December 2026/);
  assert.match(text, /Week 1 starts on Monday 14 December 2026/);
  assert.match(text, /one workout or several weeks/);
  assert.match(text, /"notes" is the coaching notes for the session: start with its goal/);
  assert.match(text, /Use \\n\\n between paragraphs/);
  assert.match(text, /```json/);
  assert.doesNotMatch(text, /time available|already planned|rest day|up to \d+ min/i);
});

test('planStart is today on a Monday, otherwise the next Monday', () => {
  assert.equal(planStart('2026-12-07'), '2026-12-07');
  assert.equal(planStart('2026-12-11'), '2026-12-14');
  assert.equal(planStart('2026-12-13'), '2026-12-14');
});

test('a four-week plan with real dates imports every session', () => {
  const runs = [];
  for (let w = 0; w < 4; w++) {
    runs.push({ date: `2026-12-${String(14 + w * 7).padStart(2, '0')}`.replace('2026-12-35', '2027-01-04'), name: `Easy ${w + 1}`, kind: 'easy', steps: [{ type: 'run', distance: '6km', pace: '6:30-6:00' }] });
  }
  runs.push({ date: '2026-12-19', name: 'parkrun', kind: 'tempo', steps: [{ type: 'warmup', duration: '10m' }, { type: 'run', distance: '5km', pace: '4:50-4:40' }, { type: 'cooldown', duration: '10m' }] });
  runs.push({ date: '2027-01-08', strength: 'A' });
  const { items } = parsePlan('```json\n' + JSON.stringify({ runs }) + '\n```', { weekStart: '2026-12-14', today: '2026-12-11' });
  assert.equal(items.length, 6);
  assert.ok(items.every((i) => i.problems.length === 0), JSON.stringify(items.map((i) => i.problems)));
  assert.deepEqual(items.map((i) => i.date), ['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04', '2026-12-19', '2027-01-08']);
});

test('a plan grouped by week, with day names only, lands in the right weeks', () => {
  const text = JSON.stringify({ weeks: [
    { week: 1, runs: [{ day: 'Tue', name: 'Intervals 5 x 1 km', steps: [{ type: 'repeat', reps: 5, steps: [{ type: 'run', distance: '1km', pace: '4:30-4:20' }, { type: 'recovery', duration: '2m' }] }] }] },
    { week: 2, runs: [{ day: 'Sunday', name: 'Long run', steps: [{ type: 'run', distance: '14km' }] }] },
    { week: 4, sessions: [{ day: 'Sat', strength: 'B' }] },
  ] });
  const { items } = parsePlan(text, { weekStart: '2026-12-14', today: '2026-12-11' });
  assert.deepEqual(items.map((i) => i.date), ['2026-12-15', '2026-12-27', '2027-01-09']);
  assert.ok(items.every((i) => i.problems.length === 0));
});

test('a single workout on its own (not in a list) imports', () => {
  const { items } = parsePlan('{"date":"2026-12-13","name":"Easy 5 km","kind":"easy","steps":[{"type":"run","distance":"5km"}]}', { weekStart: '2026-12-14', today: '2026-12-11' });
  assert.equal(items.length, 1);
  assert.equal(items[0].date, '2026-12-13');
  assert.deepEqual(items[0].problems, []);
});

test('replaceable: planned sessions from today in the weeks the import covers', () => {
  const S = (id, date, type = 'run', status = 'planned') => ({ id, date, type, status });
  const sessions = [
    S('past', '2026-12-08'), S('done', '2026-12-15', 'run', 'completed'), S('skip', '2026-12-16', 'run', 'skipped'),
    S('mon', '2026-12-14'), S('str', '2026-12-17', 'strength'), S('wk3', '2026-12-31'), S('after', '2027-01-05'),
  ];
  const items = [{ date: '2026-12-16', type: 'run' }, { date: '2026-12-29', type: 'run' }];
  const r = replaceable(sessions, items, '2026-12-12');
  assert.equal(r.from, '2026-12-14');
  assert.equal(r.to, '2027-01-03');
  assert.deepEqual(r.sessions.map((s) => s.id), ['mon', 'wk3'], 'runs only; done, skipped, past and later weeks stay');
  const withStrength = replaceable(sessions, [...items, { date: '2026-12-18', type: 'strength' }], '2026-12-12');
  assert.deepEqual(withStrength.sessions.map((s) => s.id), ['mon', 'str', 'wk3']);
  assert.equal(replaceable(sessions, items, '2026-12-17').from, '2026-12-17', 'never before today');
  assert.deepEqual(replaceable(sessions, [{ date: '2026-12-18', type: 'strength' }], '2026-12-12').sessions.map((s) => s.id), ['str'], 'strength-only import keeps runs');
});

test('long coaching notes import in full, with paragraph breaks', () => {
  const para = (n) => `Paragraph ${n}. ${'Keep the effort controlled and the cadence quick. '.repeat(20).trim()}`;
  const notes = [1, 2, 3, 4, 5].map(para).join('\n\n');
  assert.ok(notes.length > 5000, `test note is ${notes.length} chars`);
  const { items } = parsePlan(JSON.stringify({ runs: [{ date: '2026-12-15', name: 'Tempo', notes, steps: [{ type: 'run', duration: '30m' }] }] }), { weekStart: '2026-12-14', today: '2026-12-11' });
  assert.deepEqual(items[0].problems, []);
  assert.equal(items[0].run.notes, notes, 'nothing cut, breaks kept');
  assert.deepEqual(validateWorkout(items[0].run), []);
  const listed = parsePlan(JSON.stringify({ runs: [{ date: '2026-12-15', name: 'Easy', notes: ['Goal: recover.', 'Keep HR low.'], steps: [{ type: 'run', duration: '30m' }] }] }), { weekStart: '2026-12-14' });
  assert.equal(listed.items[0].run.notes, 'Goal: recover.\n\nKeep HR low.');
});

test('Intervals gets a shorter copy of long notes; short notes are unchanged', () => {
  assert.equal(notesForIntervals('Goal: easy aerobic.'), 'Goal: easy aerobic.');
  const long = 'Hold steady. '.repeat(500);
  const short = notesForIntervals(long);
  assert.ok(short.length <= INTERVALS_NOTES_MAX, String(short.length));
  assert.match(short, /full notes in Run Studio\)$/);
  const text = intervalsText({ name: 'Easy', notes: long, steps: [{ id: 'a', type: 'run', label: 'Run', measure: { by: 'time', seconds: 1800 }, pace: null }] });
  assert.ok(text.length < 1300, String(text.length));
  assert.match(text, /- Run 30m/);
});

test('custom strength sessions from ChatGPT import with exercises, sets, holds and rest', () => {
  const text = JSON.stringify({ runs: [
    { date: '2026-12-16', strength: { name: 'Hips and calves', notes: 'Goal: stronger calves for the hills.', exercises: [
      { name: 'Bulgarian split squat', sets: 3, reps: '8-10', eachSide: true, rest: '90s' },
      { name: 'Single-leg RDL', sets: 3, reps: 8, eachSide: true, notes: 'Hinge, don\'t squat.' },
      { name: 'Copenhagen plank', sets: 2, seconds: 20, eachSide: true, rest: 45 },
      { name: 'Calf raises', sets: 3, reps: '15' },
      { name: 'Mystery move' },
    ] } },
    { date: '2026-12-18', strength: 'B' },
  ] });
  const { items } = parsePlan(text, { weekStart: '2026-12-14', today: '2026-12-12' });
  const [c, b] = items;
  assert.equal(c.type, 'strength');
  assert.equal(c.letter, 'C');
  assert.equal(c.custom.name, 'Hips and calves');
  assert.equal(c.custom.notes, 'Goal: stronger calves for the hills.');
  assert.deepEqual(c.custom.exercises.map((e) => e.lib), ['bulgarian-split-squat', 'hip-hinge', 'copenhagen-plank', 'straight-calf']);
  const [ss, rdl, cop, calf] = c.custom.exercises;
  assert.deepEqual([ss.kind, ss.sets, ss.target, ss.rest], ['reps', 3, '8-10 each side', 90]);
  assert.equal(rdl.notes, 'Hinge, don\'t squat.');
  assert.equal(rdl.rest, null, 'no rest given: the app default is used');
  assert.deepEqual([cop.kind, cop.seconds, cop.sides, cop.target, cop.rest], ['hold', 20, true, '20 sec each side', 45]);
  assert.equal(calf.target, '15 reps');
  assert.deepEqual(c.problems, ['Mystery move: needs "reps" or "seconds".'], 'a bad exercise is flagged');
  assert.deepEqual(b, { key: 1, date: '2026-12-18', type: 'strength', letter: 'B', problems: [] }, 'A/B still work');
});

test('matchExercise links ChatGPT names to the app\'s demos', () => {
  assert.equal(matchExercise('Push-ups'), 'pushup-a');
  assert.equal(matchExercise('Bent-knee calf raise'), 'bent-calf');
  assert.equal(matchExercise('Side plank (knees down)'), 'side-plank');
  assert.equal(matchExercise('Mystery move'), null);
});

test('matchExercise knows the wider library; the most specific name wins', () => {
  const cases = {
    'Goblet squat (KB)': 'goblet-squat', 'Squats': 'squat', 'Bulgarian split squat': 'bulgarian-split-squat', 'Split squat': 'split-squat',
    'Split squat jumps': 'split-jump', 'Jump squats': 'jump-squat', 'Single-leg squat to box': 'single-leg-squat',
    'Copenhagen plank (short lever)': 'copenhagen-plank', 'Copenhagen side plank': 'copenhagen-plank',
    'Nordic hamstring curl': 'nordic-curl', 'Slider hamstring curl': 'hamstring-bridge', 'Hip thrust': 'hip-thrust',
    'Single-leg hip thrust': 'hip-thrust', 'Glute bridge': 'bridge', 'Single-leg glute bridge': 'glute-bridge',
    'Dumbbell RDL': 'rdl', 'Single-leg RDL': 'hip-hinge', 'Kettlebell deadlift': 'rdl', 'KB swing': 'kb-swing',
    'Walking lunges': 'forward-lunge', 'Reverse lunge': 'reverse-lunge', 'Lateral lunge': 'lateral-lunge',
    'Step-ups with knee drive': 'step-up', 'Lateral step-down': 'step-down', 'Wall sit': 'wall-sit',
    'Tibialis raises': 'tibialis-raise', 'Pogo hops': 'pogo-hops', 'Single-leg hops': 'single-leg-hop',
    'Eccentric heel drops': 'straight-calf', 'Seated calf raise': 'bent-calf', 'Monster walk': 'band-walk',
    'Clamshells': 'clamshell', 'Hollow body hold': 'hollow-hold', 'Supermans': 'superman', 'Pallof press': 'pallof-press',
    "Farmer's carry": 'farmer-carry', 'Box jumps': 'box-jump', 'Skater hops': 'skater-hop', 'A-skips': 'a-march',
    'Mountain climbers': 'mountain-climber', 'Plank': 'front-plank',
  };
  for (const [name, id] of Object.entries(cases)) assert.equal(matchExercise(name), id, name);
});

test('every library exercise has an animation, cues and unique aliases', async () => {
  const { LIBRARY, GROUPS } = await import('../library.js');
  const { POSES } = await import('../figure.js');
  const seen = new Map();
  for (const e of LIBRARY) {
    assert.ok(POSES[e.id], `${e.id} has a demo`);
    assert.ok(GROUPS.some((g) => g.id === e.group), `${e.id} has a group`);
    if (e.kind) assert.ok(e.cue && e.tip && e.why, `${e.id} has cue, tip and why`);
    assert.equal(matchExercise(e.name), e.id === 'pushup-a' ? 'pushup-a' : e.id, `${e.name} matches itself`);
    for (const a of e.aliases) { assert.ok(!seen.has(a), `alias "${a}" used twice`); seen.set(a, e.id); }
  }
  assert.ok(LIBRARY.length >= 40);
});
