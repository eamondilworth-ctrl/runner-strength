// Batch import: turn a plan pasted from ChatGPT (or any chatbot) into
// sessions. The app makes no AI calls; it gives the person a prompt to copy,
// and reads the JSON reply. The reader is forgiving: it finds the JSON inside
// surrounding chat text or ```json fences, and accepts common spellings.

import { TEMPLATE_NAMES, NOTES_MAX, validateWorkout } from './runs.js';
import { weekDates, formatDay, DAY_SHORT, dayIndex, addDays } from './dates.js';

const KINDS = ['easy', 'recovery', 'long', 'intervals', 'tempo', 'strides', 'custom'];
const uid = () => Math.random().toString(36).slice(2, 10);

// The prompt to paste into ChatGPT. The plan itself is already in the chat
// (a single workout or several weeks), so this only asks ChatGPT to rewrite
// it in the format the app reads. It adds no planning rules of its own.
// `start` is the Monday used when the plan only names weeks and days.
export function buildPrompt({ today, start }) {
  const long = (d) => formatDay(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return `Please give me the workout(s) you just suggested in the exact format below, so I can import them into my running app. Include every session from your plan, whether it is one workout or several weeks. Keep your workouts, distances, times and paces exactly as they are; don't change the plan.

Today is ${long(today)}. Give each session its real date. If your plan only says weeks and days, Week 1 starts on ${long(start)}.

Reply with ONLY a JSON code block in exactly this format:

\`\`\`json
{
  "runs": [
    {
      "date": "YYYY-MM-DD",
      "name": "Intervals 6 x 3 min",
      "kind": "intervals",
      "notes": "Goal: sharpen 5 km speed. Even reps, relaxed form.",
      "steps": [
        { "type": "warmup", "duration": "12m" },
        { "type": "repeat", "reps": 6, "steps": [
          { "type": "run", "duration": "3m", "pace": "5:15-5:00" },
          { "type": "rest", "duration": "2m" }
        ] },
        { "type": "cooldown", "duration": "10m" }
      ]
    },
    {
      "date": "YYYY-MM-DD",
      "name": "Easy 8 km",
      "kind": "easy",
      "notes": "Goal: aerobic base and recovery. Keep it conversational.",
      "steps": [{ "type": "run", "distance": "8km", "pace": "6:30-6:00" }]
    }
  ]
}
\`\`\`

Format notes:
- "kind" is one of: easy, recovery, long, intervals, tempo, strides, custom.
- Step "type" is one of: warmup, run, rest, recovery, cooldown, repeat. "rest" is standing or walking; "recovery" is a jog.
- Each step has a "duration" (like "45m", "90s", "1h10m") or a "distance" (like "8km", "400m").
- "pace" is a range in min/km like "6:30-6:00". Leave it out where there's no pace target.
- "notes" is the coaching notes for the session: start with its goal in a sentence or two, then add any guidance from your plan. Use \\n\\n between paragraphs.
- Put a parkrun or race in as a run with its distance.
- Strength sessions, if any, go in the same list as { "date": "YYYY-MM-DD", "strength": "A" } or "B".`;
}

// The Monday a dateless plan starts on: today if it is Monday, else next Monday.
export function planStart(today) {
  const i = dayIndex(today);
  return i === 0 ? today : addDays(today, 7 - i);
}

// Find the JSON in a pasted reply.
function extractJson(text) {
  const src = String(text || '').trim();
  const fence = src.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1] : src;
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error('No plan found. Paste the JSON that ChatGPT replied with.');
  const open = body[start]; const close = open === '{' ? '}' : ']';
  const end = body.lastIndexOf(close);
  if (end <= start) throw new Error('The pasted plan looks cut off. Copy the whole reply.');
  const raw = body.slice(start, end + 1)
    .replace(/[“”]/g, '"').replace(/[‘’]/g, "'")       // smart quotes from phones
    .replace(/,\s*([}\]])/g, '$1');                     // trailing commas
  try { return JSON.parse(raw); } catch { throw new Error('The plan could not be read. Ask ChatGPT to reply with only the JSON block, then paste again.'); }
}

export function parseDuration(v) {
  if (typeof v === 'number' && v > 0) return Math.round(v * 60); // bare number = minutes
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return null;
  let m = s.match(/^(\d+):(\d{2}):(\d{2})$/); if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  m = s.match(/^(\d+):(\d{2})$/); if (m) return Number(m[1]) * 60 + Number(m[2]);
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 60);
  let total = 0; let found = false;
  for (const [, n, unit] of s.matchAll(/(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])/g)) {
    found = true;
    const x = Number(n);
    total += unit.startsWith('h') ? x * 3600 : unit.startsWith('s') ? x : x * 60;
  }
  return found && total > 0 ? Math.round(total) : null;
}

export function parseDistance(v) {
  if (typeof v === 'number' && v > 0) return v;
  const s = String(v ?? '').trim().toLowerCase();
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(km|k|kilometres?|kilometers?|m|metres?|meters?|mi|miles?)?$/);
  if (!m) return null;
  const x = Number(m[1]); const unit = m[2] || 'km';
  const km = /^m(etres?|eters?)?$/.test(unit) ? x / 1000 : /^mi/.test(unit) ? x * 1.609 : x;
  return km > 0 ? Math.round(km * 1000) / 1000 : null;
}

function toSec(p) {
  const m = String(p).trim().match(/^(\d{1,2}):([0-5]\d)$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
export function parsePaceRange(v) {
  if (v == null || v === '' || v === false) return null;
  if (typeof v === 'object' && v.slow && v.fast) {
    const a = toSec(v.slow) ?? Number(v.slow); const b = toSec(v.fast) ?? Number(v.fast);
    return a && b ? { slow: Math.max(a, b), fast: Math.min(a, b) } : null;
  }
  const parts = String(v).replace(/\s*(min)?\s*\/\s*(km|k)\b/gi, '').split(/\s*(?:-|–|—|to)\s*/).map(toSec).filter(Boolean);
  if (!parts.length) return null;
  const slow = Math.max(...parts); const fast = Math.min(...parts);
  return slow >= 120 && fast <= 1200 ? { slow, fast } : null;
}

const TYPE_ALIASES = {
  warmup: 'warmup', 'warm up': 'warmup', 'warm-up': 'warmup',
  run: 'run', active: 'run', work: 'run', interval: 'run', rep: 'run', main: 'run', easy: 'run', steady: 'run', tempo: 'run', stride: 'run', strides: 'run',
  rest: 'rest', walk: 'rest', break: 'rest',
  recovery: 'recovery', jog: 'recovery', 'recovery jog': 'recovery',
  cooldown: 'cooldown', 'cool down': 'cooldown', 'cool-down': 'cooldown',
  repeat: 'repeat', repeats: 'repeat', set: 'repeat', block: 'repeat',
};

const DEFAULT_LABEL = { warmup: 'Easy jog', run: 'Run', rest: 'Rest', recovery: 'Recovery jog', cooldown: 'Easy jog' };

function readStep(raw, where, problems) {
  if (!raw || typeof raw !== 'object') { problems.push(`${where}: not a step.`); return null; }
  const typeKey = String(raw.type || (raw.reps || raw.repeat ? 'repeat' : 'run')).trim().toLowerCase();
  const type = TYPE_ALIASES[typeKey];
  if (!type) { problems.push(`${where}: unknown step type "${raw.type}".`); return null; }
  const label = String(raw.label || raw.name || raw.description || '').slice(0, 40);
  if (type === 'repeat') {
    const reps = Math.round(Number(raw.reps ?? raw.repeat ?? raw.times));
    const inner = (raw.steps || []).map((s, i) => readStep(s, `${where}, step ${i + 1}`, problems)).filter(Boolean);
    return { id: uid(), type: 'repeat', reps, label: label || 'Main set', steps: inner, skipLastRest: Boolean(raw.skipLastRest) };
  }
  const seconds = parseDuration(raw.duration ?? raw.time ?? raw.minutes);
  const km = parseDistance(raw.distance ?? raw.km);
  let measure = null;
  if (seconds) measure = { by: 'time', seconds };
  else if (km) measure = { by: 'distance', km };
  else { problems.push(`${where}: needs a duration or distance.`); return null; }
  const pace = type === 'rest' ? null : parsePaceRange(raw.pace ?? raw.target);
  return { id: uid(), type, label: label || DEFAULT_LABEL[type], measure, pace };
}

function readDate(raw, weekStart) {
  const v = String(raw.date || raw.day || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const i = DAY_SHORT.findIndex((d) => v.toLowerCase().startsWith(d.toLowerCase()));
  if (i < 0) return null;
  // "week": 3 with a day name lands in the third week from the start Monday.
  const wk = Math.round(Number(raw.week));
  const start = wk >= 1 ? addDays(weekStart, (wk - 1) * 7) : weekStart;
  return weekDates(start).find((d) => dayIndex(d) === i);
}

// Notes keep their paragraph breaks. A list of strings (one per paragraph) is joined.
function readNotes(v) {
  const text = Array.isArray(v) ? v.map(String).join('\n\n') : String(v ?? '');
  return text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, NOTES_MAX);
}

function guessKind(raw) {
  const k = String(raw.kind || raw.runType || '').toLowerCase().trim();
  if (KINDS.includes(k)) return k;
  const text = `${k} ${raw.name || ''}`.toLowerCase();
  if (/interval|vo2|repeat|x\s*\d|\d\s*x/.test(text)) return 'intervals';
  if (/tempo|threshold/.test(text)) return 'tempo';
  if (/stride/.test(text)) return 'strides';
  if (/long/.test(text)) return 'long';
  if (/recover/.test(text)) return 'recovery';
  if (/easy|aerobic|base/.test(text)) return 'easy';
  return 'custom';
}

// Returns { items: [{ key, date, type: 'run', run, problems } | { key, date, type: 'strength', letter, problems }] }.
// An item with problems can't be added as is. Throws with a plain message when nothing can be read.
export function parsePlan(text, { weekStart, today }) {
  const data = extractJson(text);
  // A single workout may come back on its own, not inside a list.
  const single = data && !Array.isArray(data) && (data.steps || data.date || data.strength) ? [data] : null;
  let list = single || (Array.isArray(data) ? data : data.runs || data.sessions || data.workouts || data.plan || data.week || data.weeks || []);
  // A plan grouped by week ({ weeks: [{ week: 1, runs: [...] }] }) is flattened.
  if (Array.isArray(list) && list.some((w) => w && !w.date && !w.day && Array.isArray(w.runs || w.sessions || w.workouts))) {
    list = list.flatMap((w, n) => (w.runs || w.sessions || w.workouts || [w]).map((r) => (r && r.week == null ? { ...r, week: w.week ?? n + 1 } : r)));
  }
  if (!Array.isArray(list) || !list.length) throw new Error('No runs found in the pasted plan.');
  const items = list.map((raw, n) => {
    const problems = [];
    const date = readDate(raw || {}, weekStart);
    if (!date) problems.push('Missing or unreadable date.');
    else if (today && date < today) problems.push('This date has already passed.');
    const strength = raw?.strength ?? (String(raw?.kind || raw?.type || '').toLowerCase() === 'strength' ? (raw.session || 'A') : null);
    if (strength) {
      const letter = String(strength).toUpperCase().replace(/[^AB]/g, '').slice(0, 1) || 'A';
      return { key: n, date, type: 'strength', letter, problems };
    }
    const kind = guessKind(raw || {});
    const steps = (raw?.steps || []).map((s, i) => readStep(s, `Step ${i + 1}`, problems)).filter(Boolean);
    if (!steps.length && (raw?.duration || raw?.distance)) {
      const single = readStep({ type: 'run', duration: raw.duration, distance: raw.distance, pace: raw.pace, label: raw.name }, 'Run', problems);
      if (single) steps.push(single);
    }
    const run = { name: String(raw?.name || TEMPLATE_NAMES[kind] || 'Run').slice(0, 80), kind, notes: readNotes(raw?.notes), steps };
    problems.push(...validateWorkout(run));
    return { key: n, date, type: 'run', run, problems: [...new Set(problems)] };
  });
  return { items };
}

// Sessions an import can replace: planned (not done or skipped) ones from
// today on, in the whole weeks the import covers. Strength is only replaced
// when the import has strength of its own, so a run-only plan keeps it.
export function replaceable(sessions, items, today) {
  const dates = items.map((i) => i.date).filter(Boolean).sort();
  if (!dates.length) return { from: null, to: null, sessions: [] };
  const monday = (d) => addDays(d, -dayIndex(d));
  const first = monday(dates[0]);
  const from = today && today > first ? today : first;
  const to = addDays(monday(dates.at(-1)), 6);
  const withStrength = items.some((i) => i.type === 'strength');
  const list = sessions.filter((s) => s.status === 'planned' && s.date >= from && s.date <= to && (s.type === 'run' || (withStrength && s.type === 'strength')))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { from, to, sessions: list };
}
