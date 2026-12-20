# Run Studio

A phone-friendly bodyweight strength routine for runners. It is a static web app with no sign-in, no tracking and no build step. Progress is saved in the browser on your phone.

## Use it on your phone

Open the GitHub Pages link in Safari (iPhone) or Chrome (Android), then:

- **iPhone:** tap Share, then **Add to Home Screen**.
- **Android:** tap the menu, then **Install app** or **Add to Home screen**.

It opens full screen like a normal app and works offline after the first load.

## Strength workouts

- No fixed program. **Workouts › Strength** lists your saved workouts (a new phone starts with *Legs & stability* and *Single-leg & core*, the old Sessions A and B), plus suggested ones you can add.
- **+ Create workout**: **Build for me** picks moves from the library for the time, focus (legs, hips, calves, core, power) and kit (dumbbells, band) you choose, or add moves one at a time. Change sets, swap or remove any move.
- **Swap a move** during a workout (before its first set): just today, or always for that saved workout.
- **Start now** puts the workout on today in the plan. On the Plan, **+** and **Suggest this week** use your saved workouts, taking turns (the one done longest ago comes next).
- Each move steps up on its own: when your last two sessions hit the top of the rep range on every set, the app says so.
- ChatGPT strength sessions you import are saved to your workouts too. The choices live in `workouts.js`.

## Exercise library

Workouts → Strength → **Exercise library** lists 43 runner exercises (legs, hips and
hamstrings, calves and feet, core, power and drills), each with an animated demo, cues and a
note on why it helps runners. The list lives in `library.js` (names, aliases, cues) and
`figure.js` (poses). Strength sessions pasted from ChatGPT are matched to it by name, so
"Nordic hamstring curls" or "Copenhagen plank" get their demo in the workout.

## Weekly planner (This week)

The app opens on a Monday–Sunday plan for running and strength (Sydney time).

- Set your usual weekly availability; change a single date without touching other weeks.
- Add runs from templates (easy, recovery, long, intervals, tempo, strides, custom) or favourites,
  and Strength A/B from the existing program. Several sessions per day, optional start times.
- Run builder: warmup, repeats, work and rest by time or distance, pace ranges or no target,
  Rest vs Recovery step types, notes, “fit to N minutes”. Totals include every rep and rest.
- Move (tap a day), duplicate, shorten, swap, pin, skip, complete with actual time, distance,
  effort and how it felt. Planned and completed totals are kept apart.
- “Suggest this week”: simple, explained rules; you choose what to accept.
- Send runs to Intervals.icu (and on to Garmin) through a small private proxy. See
  [`worker/README.md`](worker/README.md) for the one-time setup.

Strength sessions started from the calendar use the normal workout flow; finishing one
marks the calendar entry done. The strength log is never edited by the planner.

## Tests

```sh
npm test                                     # unit + proxy tests (Node 20+)
python3 -m http.server 8123 & node tests/e2e.mjs   # browser check at iPhone size (needs Playwright)
```

## Features

- Animated demo of every exercise, plus start and finish illustrations.
- A 5-minute warm-up checklist before each session.
- Set tracking, set timer, rest countdown (30 seconds to 2 minutes), and hold timers. Side planks run left, a short switch, then right.
- Beeps in the last 3 seconds and at the end of rest and holds, vibration on Android, optional spoken cues, and the screen stays awake during a session.
- A log of finished sessions with dates, and a reset option.
- Dark mode follows your phone's setting.

## Updating

Edit the files and push to `main`. When you change any file, bump `CACHE` in `sw.js` so installed copies pick up the new version (close and reopen the app once).

To try it on a computer, run any static server from this folder, for example `python3 -m http.server 8000`, and open http://localhost:8000.
