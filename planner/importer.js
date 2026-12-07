// Batch import: turn a plan pasted from ChatGPT (or any chatbot) into
// sessions. The app makes no AI calls; it gives the person a prompt to copy,
// and reads the JSON reply. The reader is forgiving: it finds the JSON inside
// surrounding chat text or ```json fences, and accepts common spellings.

import { TEMPLATE_NAMES, PACE_NAMES, formatPace, validateWorkout } from './runs.js';
import { weekDates, formatDay, DAY_SHORT, dayIndex } from './dates.js';

const KINDS = ['easy', 'recovery', 'long', 'intervals', 'tempo', 'strides', 'custom'];
const uid = () => Math.random().toString(36).slice(2, 10);

// The prompt to paste into ChatGPT. It carries the dates, the time available
// each day and the current training paces so the plan fits the app.
export function buildPrompt({ weekStart, availability, paces, focus, planned = [], today }) {
  const days = weekDates(weekStart).map((d) => {
    const a = availability(d);
    const already = planned.filter((p) => p.date === d).map((p) => p.label);
    const free = today && d < today ? 'already passed, plan nothing' : !a.available ? 'rest day' : a.minutes == null ? 'flexible' : `up to ${a.minutes} min`;
    return `- ${formatDay(d, { weekday: 'long', day: 'numeric', month: 'short' })} (${d}): ${free}${already.length ? `; already planned: ${already.join(', ')}` : ''}`;
  }).join('\n');
  const paceLines = Object.keys(PACE_NAMES).filter((k) => paces[k]).map((k) => `- ${PACE_NAMES[k]}: ${formatPace(paces[k].slow)}-${formatPace(paces[k].fast)} /km`).join('\n');
  return `Plan my running for the week of ${formatDay(weekStart, { day: 'numeric', month: 'long', year: 'numeric' })}.${focus ? ` My focus: ${focus}.` : ''}

Time I have each day:
${days}

My current training paces:
${paceLines || '- (no paces set)'}

Reply with ONLY a JSON code block in exactly this format, nothing else:

\`\`\`json
{
  "runs": [
    {
      "date": "YYYY-MM-DD",
      "name": "Intervals 6 x 3 min",
      "kind": "intervals",
      "notes": "optional short cue",
      "steps": [
        { "type": "warmup", "duration": "12m" },
        { "type": "repeat", "reps": 6, "steps": [
          { "type": "run", "duration": "3m", "pace": "5:15-5:00" },
          { "type": "rest", "duration": "2m" }
        ] },
        { "type": "cooldown", "duration": "10m" }
      ]
    }
  ]
}
\`\`\`

Rules:
- "kind" is one of: easy, recovery, long, intervals, tempo, strides, custom.
- Step "type" is one of: warmup, run, rest, recovery, cooldown, repeat. Use "rest" for standing or walking breaks and "recovery" only for jogging recoveries.
- Each step has either "duration" (like "45m", "90s", "1h10m") or "distance" (like "8km", "400m").
- "pace" is optional, a range in min/km like "6:30-6:00". Leave it out for no pace target.
- Warmup and cooldown go outside repeats. Use dates from the list above and keep each run within the time available.
- You can also add strength sessions as { "date": "YYYY-MM-DD", "strength": "A" } or "B".`;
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
  return i >= 0 ? weekDates(weekStart).find((d) => dayIndex(d) === i) : null;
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
  const list = Array.isArray(data) ? data : data.runs || data.sessions || data.workouts || data.plan || data.week || [];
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
    const run = { name: String(raw?.name || TEMPLATE_NAMES[kind] || 'Run').slice(0, 80), kind, notes: String(raw?.notes || '').slice(0, 500), steps };
    problems.push(...validateWorkout(run));
    return { key: n, date, type: 'run', run, problems: [...new Set(problems)] };
  });
  return { items };
}
