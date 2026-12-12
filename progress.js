// Strength progression: logged reps and added weight per set, personal
// bests, and when to step up. Pure functions so they can be tested.
//
// setLog: { '<week>-<session>-<exerciseId>' (session A, B or C.<calendar id> for a custom one): [ { reps, kg, top } | { secs } | null, ... ] }
// (one entry per set; `top` is the top of the target rep range that week)

export const KG_STEP = 2.5;

// "8-10 each side" -> 10, "12 each side" -> 12, "6-8 reps, high incline" -> 8.
export function targetTop(text) {
  const m = String(text || '').match(/(\d+)\s*(?:-\s*(\d+))?/);
  return m ? Number(m[2] || m[1]) : null;
}

export function exerciseHistory(setLog, exerciseId) {
  return Object.entries(setLog || {})
    .map(([key, sets]) => {
      const m = key.match(/^(\d+)-([AB]|C\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|C\.[a-z0-9]+-[a-z0-9]+)-(.+)$/);
      return m && m[3] === exerciseId ? { week: Number(m[1]), session: m[2], sets: (sets || []).filter(Boolean) } : null;
    })
    .filter((h) => h && h.sets.length)
    .sort((a, b) => a.week - b.week || a.session.localeCompare(b.session));
}

const better = (a, b) => {
  if (!b) return true;
  if (a.secs != null || b.secs != null) return (a.secs || 0) > (b.secs || 0);
  if ((a.kg || 0) !== (b.kg || 0)) return (a.kg || 0) > (b.kg || 0);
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
  return `${set.reps} rep${set.reps === 1 ? '' : 's'}${set.kg ? ` · +${set.kg} kg` : ''}`;
}

// What to put in the logger for the next set: the last set logged for this
// exercise (this session first, then earlier ones), else the top of the range.
export function draftFor(setLog, exerciseId, key, top) {
  const here = (setLog?.[key] || []).filter(Boolean);
  const last = here[here.length - 1] || exerciseHistory(setLog, exerciseId).filter((h) => `${h.week}-${h.session}-${exerciseId}` !== key).pop()?.sets.slice(-1)[0];
  return { reps: last?.reps ?? top ?? 10, kg: last?.kg ?? 0 };
}
