import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlan, parseDuration, parseDistance, parsePaceRange, buildPrompt } from '../planner/importer.js';
import { intervalsText, DEFAULT_PACES } from '../planner/runs.js';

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

test('the prompt carries dates, time available, what is planned and paces', () => {
  const text = buildPrompt({
    weekStart: WEEK,
    today: '2026-12-08',
    availability: (d) => (d === '2026-12-11' ? { available: false, minutes: 0 } : { available: true, minutes: 60 }),
    paces: DEFAULT_PACES,
    focus: '10 km',
    planned: [{ date: '2026-12-09', label: 'Strength A' }],
  });
  assert.match(text, /\(2026-12-07\): already passed/);
  assert.match(text, /\(2026-12-08\): up to 60 min/);
  assert.match(text, /\(2026-12-09\): up to 60 min; already planned: Strength A/);
  assert.match(text, /\(2026-12-11\): rest day/);
  assert.match(text, /My focus: 10 km/);
  assert.match(text, /Easy: \d:\d\d-\d:\d\d \/km/);
  assert.match(text, /```json/);
});
