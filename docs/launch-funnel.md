# Launch funnel

How to read whether new people stay: per platform, the installations first seen in a window, how many sign in, start a creation and post publicly, and how many come back on day 1, on day 7 and in the first week. Added 2026-12-06 for the public launch.

## Run it

```bash
npm run ops:launch-funnel -- --since 2026-12-08 --exclude-handles <your own handles>
```

Service role, read only, counts only (never an id). `--until` ends the cohort (default today), `--json` prints the report as JSON, and `LAUNCH_FUNNEL_EXCLUDE_HANDLES` can hold the team's handles instead of the flag. `.env.local` decides which database it reads: check which Supabase project it points at first (`docs/local-development.md`).

## What it counts

The code is `src/lib/launch-funnel.ts`; the definitions:

- **Installation**: the key of `public.onboarding_events`. In the app it is the installation id (`ugc-mobile/lib/feed-installation-id.ts`); on the website it is derived from the account (`src/lib/web-app-open.ts`, the same id the web sign-in's `auth_succeeded` uses), so a website "installation" is one account. It is **new** when its first event falls in the window and it has none before.
- **Signed in**: an `auth_succeeded` that carried an account.
- **Started a creation / posted publicly**: any account the installation's events carried, a guest's included, has a row in `generations` / a public post. A link-only post ("Anyone with the link") is a share outside the community's lists and is not counted.
- **Day 1, day 7, week 1**: any event of the installation on the day after its first, on the seventh day after, or on any of days 1 to 7 (UTC). A cohort member counts toward a day only once that day has ended.

## Where the return visits come from

`app_opened`, at most once per installation per UTC day (migration `20261206164031`):

- **App**: on launch and on each return to the foreground, once the session is back (a guest's included) — `AppOpenCoordinator` in `ugc-mobile/app/_layout.tsx`, `ugc-mobile/lib/app-open-tracker.ts`. Never in development. The day is marked only once the server kept the event. It reaches phones with the first OTA or store build after the change.
- **Website**: in idle time after a page opens, for a browser holding a session (an account's or a guest's) — `AuthProvider`, `src/lib/web-app-open.ts`. Production builds only. A visitor with no session is not counted, since the events route takes one; Google Analytics counts visits.

Until a platform's clients send `app_opened`, its installations show onboarding steps only. The report's "sent app_opened" column says how many new installations ever sent one, and retention is read only from those, so a zero there means "not measured yet", not "nobody came back".

## Limits

- Rows are kept 365 days (the retention run, migration `20261104135403`).
- An account that signs in on a new phone is a new installation there.
- Emulator and simulator runs of a store build count as installations; development builds send nothing.
- The events route is rate-limited per installation (`ONBOARDING_EVENT_RATE_LIMIT`, 300 per 10 minutes), far above one event a day.
