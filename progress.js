// Strength progression: logged reps and added weight per set, personal
// bests, and when to step up. Pure functions so they can be tested.
//
// setLog: { '<week>-<session>-<exerciseId>' (session A, B or C.<calendar id> for a custom one): [ { reps, kg, pair, top } | { secs } | null, ... ] }
// (one entry per set; `top` is the top of the target rep range that week;
// `pair` means two weights of `kg` each, one in each hand: "2 × 4 kg")

// The logger moves in 1 kg steps so light dumbbells (3, 4, 6 kg) fit.
export const KG_STEP = 1;

// Total weight lifted in a set, counting both hands for a pair.
export const totalKg = (set) => (Number(set?.kg) || 0) * (set?.pair ? 2 : 1);

// "+5 kg", or "2 × 4 kg" for a pair; '' when no weight.
export function kgText(set) {
  if (!set?.kg) return '';
  return set.pair ? `2 × ${set.kg} kg` : `+${set.kg} kg`;
}

// "8-10 each side" -> 10, "12 each side" -> 12, "6-8 reps, high incline" -> 8.
export function targetTop(text) {
  const m = String(text || '').match(/(\d+)\s*(?:-\s*(\d+))?/);
  return m ? Number(m[2] || m[1]) : null;
}

const KEY_RE = /^(\d+)-([AB]|C\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|C\.[a-z0-9]+-[a-z0-9]+)-(.+)$/;

// Every exercise id with at least one logged set.
export function loggedExerciseIds(setLog) {
  const ids = new Set();
  for (const [key, sets] of Object.entries(setLog || {})) {
    const m = key.match(KEY_RE);
    if (m && (sets || []).some(Boolean)) ids.add(m[3]);
  }
  return [...ids];
}

export function exerciseHistory(setLog, exerciseId) {
  return Object.entries(setLog || {})
    .map(([key, sets]) => {
      const m = key.match(KEY_RE);
      return m && m[3] === exerciseId ? { week: Number(m[1]), session: m[2], sets: (sets || []).filter(Boolean) } : null;
    })
    .filter((h) => h && h.sets.length)
    .sort((a, b) => a.week - b.week || a.session.localeCompare(b.session));
}

const better = (a, b) => {
  if (!b) return true;
  if (a.secs != null || b.secs != null) return (a.secs || 0) > (b.secs || 0);
  if (totalKg(a) !== totalKg(b)) return totalKg(a) > totalKg(b);
  return (a.reps || 0) > (b.reps || 0);
};

export function personalBest(history) {
  let best = null;
  for (const h of history || []) for (const set of h.sets) if (better(set, best)) best = set;
  return best;
}

// Ready to step up: the last two logged sessions hit the top of the range on every set.
export function readyToProgress(history) {
  const repSessions = (history || []).filter((h) => h.sets.every((s) => s.reps != null && s.top));
  if (repSessions.length < 2) return false;
  return repSessions.slice(-2).every((h) => h.sets.every((s) => s.reps >= s.top));
}

export function setText(set) {
  if (!set) return '';
  if (set.secs != null) return `${set.secs} sec`;
  return `${set.reps} rep${set.reps === 1 ? '' : 's'}${set.kg ? ` · ${kgText(set)}` : ''}`;
}

// What to put in the logger for the next set: the last set logged for this
// exercise (this session first, then earlier ones), else the top of the range.
export function draftFor(setLog, exerciseId, key, top) {
  const here = (setLog?.[key] || []).filter(Boolean);
  const last = here[here.length - 1] || exerciseHistory(setLog, exerciseId).filter((h) => `${h.week}-${h.session}-${exerciseId}` !== key).pop()?.sets.slice(-1)[0];
  return { reps: last?.reps ?? top ?? 10, kg: last?.kg ?? 0, pair: Boolean(last?.pair) };
}
