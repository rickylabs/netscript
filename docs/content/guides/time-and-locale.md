---
type: guide
title: Set the time zone and locale
status: shipped
task: Display an invitation expiry in the reader’s time zone
when: A daily job runs in UTC and readers see local dates
replaces: []
touches:
  - { path: triggers/expire-invitations.ts, ownership: yours }
  - { path: workers/jobs/expire-invitations.ts, ownership: yours }
symbols:
  - '@netscript/cron#createScheduler'
  - '@netscript/plugin-triggers-core/builders#defineScheduledTrigger'
---

<!-- role: title -->

# Set the time zone and locale

<!-- role: lede -->

Store the invitation expiry as a UTC instant. Format that instant with the reader’s time zone and
locale when you display the date. The time zone determines the local hour. The locale determines how
the page writes the date and time.

<!-- role: step -->

## Set the schedule in UTC

<!-- role: body -->

Use the [daily expiry trigger](/guides/jobs/run-on-a-schedule/). The trigger passes the following
settings to the scheduler.

<!-- role: code -->
<!-- file: triggers/expire-invitations.ts (excerpt) -->

```ts
{ id: 'expire-invitations', cron: '0 2 * * *', timezone: 'UTC' },
```

<!-- role: body -->

The trigger adapter converts the scheduled minute to an ISO timestamp ending in `Z`. Save that
instant in `expiredAt`. A worker that starts late still uses `scheduledAt` for the cutoff.

<!-- role: step -->

## Format the expiry for a reader

<!-- role: body -->

Pass `en-GB` and `Europe/London` to `Intl.DateTimeFormat` in the web app. Use the same options on
the server and in the browser. Without an explicit time zone, each process uses its own local zone.

<!-- role: section -->

## Check the daylight saving transition

<!-- role: body -->

Compare the same UTC hour on consecutive days as London switches to British Summer Time.

<!-- role: code -->
<!-- file: Terminal -->

```bash
deno eval '
const london = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short"
});
for (const day of ["2026-03-28", "2026-03-29"]) {
  const expiry = new Date(day + "T02:00:00Z");
  console.log(expiry.toISOString(), london.format(expiry));
}'
```

<!-- role: result -->

```text
2026-03-28T02:00:00.000Z 28 Mar 2026, 02:00
2026-03-29T02:00:00.000Z 29 Mar 2026, 03:00
```

<!-- role: recovery -->

**Symptom:** Both local times read 02:00. **Cause:** The formatter uses UTC or a fixed offset.
**Fix:** Set `timeZone` to `Europe/London`. Keep the `Z` on the input timestamp.

<!-- role: section -->

## Limits of local scheduling

<!-- role: body -->

The trigger passes `timezone` to `@netscript/cron`. Both built-in adapters retain the setting and
calculate the next run in UTC. The Deno adapter sends the cron expression to `Deno.cron` without a
time zone. The memory adapter uses a repeating interval. For this daily expression the interval is
24 hours from registration.

<!-- role: body -->

Changing `timezone` alone cannot keep a job at 02:00 London time across a clock change. If a rule
depends on the local date, convert the scheduled instant to the business time zone before applying
the rule. Decide how to handle a local hour that occurs twice or never occurs.

<!-- role: next -->

- [Run a job on a schedule](/guides/jobs/run-on-a-schedule/)
