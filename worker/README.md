# Intervals.icu proxy (Cloudflare Worker)

The app is a static GitHub Pages site, so it cannot keep a secret. This small
Worker holds your Intervals.icu API key and forwards only what the planner
needs. Cloudflare's free plan is plenty.

What it can do, and nothing else:

- `GET /test`: checks the key with `GET /api/v1/athlete/0` and returns your id and name.
- `POST /events`: creates or updates planned runs (`category: WORKOUT`, `type: Run`) whose
  `external_id` starts with `strengths:run:`. If the app has the Intervals event id, the Worker
  checks the event belongs to that session and hasn't been edited in Intervals, then updates it
  by id. Otherwise it looks for an existing event with the same `external_id` first, then uses
  `POST /api/v1/athlete/0/events/bulk?upsert=true`. Retrying never makes a second copy.
- `POST /events/delete`: removes only `strengths:run:` events, by id after checking ownership,
  or by `external_id` through `PUT /events/bulk-delete`. It never lists or clears the calendar.
- `GET /activities?oldest=…&newest=…`: read-only. Lists your completed runs in that range (at most
  62 days) through `GET /api/v1/athlete/0/activities`, trimmed to summary numbers (distance, time,
  heart rate, elevation, cadence, load, and the planned workout Intervals paired it with). No GPS
  tracks or other sports leave the Worker.
- `GET /activities/:id/laps`: read-only. That run's splits from `GET /api/v1/activity/:id/intervals`.

Requests need the app passcode (`Authorization: Bearer …`) and must come from the
origin in `ALLOWED_ORIGINS`. The key is sent to Intervals as HTTP Basic
(`API_KEY` / your key) and is never returned or logged.

## Set up (about 10 minutes)

1. Get your API key: intervals.icu → Settings → Developer Settings → API key.
2. Make a passcode: any long random string, at least 16 characters, for example the
   output of `openssl rand -base64 24`. You'll paste it into the app once.
3. Deploy, from this `worker/` folder on a computer with Node.js:

   ```sh
   npx wrangler login
   npx wrangler deploy
   npx wrangler secret put INTERVALS_API_KEY   # paste the Intervals key
   npx wrangler secret put APP_PASSCODE        # paste the passcode
   ```

   `wrangler deploy` prints the Worker URL, like
   `https://runner-strength-intervals.<your-subdomain>.workers.dev`.
4. In the app: **Intervals** tab → paste the Worker URL and the passcode → **Test connection**.

If you open the app from somewhere other than
`https://eamondilworth-ctrl.github.io`, add that origin to `ALLOWED_ORIGINS` in
`wrangler.toml` and deploy again.

To revoke the app's access, run `npx wrangler secret put APP_PASSCODE` with a new value.
Your Intervals key is never stored in the app, the browser or Git.

## Backup and sync across devices (optional)

The Worker can also keep one backup of the app's data (weekly plan, run results,
strength progress) in Cloudflare KV. Entering the same app passcode on any device
or a fresh home-screen install brings it back, and edits sync between devices.

1. Cloudflare dashboard → **Storage & Databases** → **KV** → **Create** a namespace
   (any name, for example `runner-strength-sync`).
2. Your Worker → **Settings** → **Bindings** → **Add** → **KV namespace**.
   Variable name: `SYNC_KV`, namespace: the one you just made. Save.
3. Deploy the latest `worker/src/index.js` (paste it in the dashboard editor, or
   uncomment the `[[kv_namespaces]]` block in `wrangler.toml` with your namespace id
   and run `npx wrangler deploy`).

Check `https://<your-worker>/health`: it shows `"sync": true` once the binding works.
Without the binding the app still works; sync just shows as not set up.

## First real check

Use the **Runs** tab → **Garmin integration test** (10 minutes), add it to today or tomorrow and
press **Send to Intervals**. Then check:

1. Intervals.icu calendar: one workout, target Pace, 3× (Run 6:30–6:00/km, Rest 1m).
2. Press Send again: still one workout.
3. Move it to another day in the app and send: the same workout moves.
4. On the Forerunner 265 (after Garmin Connect syncs, within the coming 7 days):
   the run steps show the pace target and the rests show as Rest.
