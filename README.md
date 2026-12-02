# Runner Strength

A phone-friendly bodyweight strength routine for runners. It is a static web app with no sign-in, no tracking and no build step. Progress is saved in the browser on your phone.

## Use it on your phone

Open the GitHub Pages link in Safari (iPhone) or Chrome (Android), then:

- **iPhone:** tap Share, then **Add to Home Screen**.
- **Android:** tap the menu, then **Install app** or **Add to Home screen**.

It opens full screen like a normal app and works offline after the first load.

## The plan

- Two sessions a week (A and B), about 25 minutes each, with an easy day between them.
- **Foundation (weeks 1-4):** learn the moves, then add a third set.
- **Cycles (week 5 onward, repeating):** three build weeks then one easy week. From cycle 2 each exercise suggests a harder variation, and holds get longer.
- When both sessions for a week are done, the app offers to move you to the next week.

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
