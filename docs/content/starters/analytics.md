---
type: start
title: Run the analytics starter
status: shipped
task: Read a sign-up funnel and send a page view to the live report
when: You want to track visits across websites without browser cookies
commands:
  - netscript init
---

<!-- role: title -->

# Run the analytics starter

<!-- role: lede -->

The analytics starter counts visits without setting cookies on the websites you track. Open Acme's
sign-up funnel, then send a page view to the collector and find it in the live report.

<!-- role: meta -->

Install Deno {{version.deno}}, the Aspire CLI {{version.aspire}} and the .NET SDK.

<!-- role: step -->

## Create the analytics project

<!-- role: code -->
<!-- file: Terminal | choices: theme -->

```bash
deno run -A jsr:@netscript/cli@{{version}} init my-app --from analytics --yes
```

<!-- role: result -->

```text
Next steps:
  1. cd my-app
  2. deno task setup
  3. deno task aspire:start
```

<!-- role: recovery -->

**Message:** `Error: The starter "analytics" supports --db sqlite or --db postgres.` **Cause:** The
command specifies an unsupported database. **Fix:** Omit `--db` to use SQLite. To run PostgreSQL in
Docker, use `--db postgres`.

<!-- role: step -->

## Load the sample traffic

<!-- role: code -->
<!-- file: Terminal -->

```bash
cd my-app
deno task setup
```

<!-- role: result -->

```text
The app is ready. Run deno task aspire:start, then open the address of the web app.
```

<!-- role: body -->

Setup installs streams, workers and triggers. The seed script creates three accounts and two
workspaces. Each site has 180 days of sample traffic.

<!-- role: table -->

| Workspace     | Sites                               | Role of `owner@example.com` |
| ------------- | ----------------------------------- | --------------------------- |
| Acme          | `acme.example`, `docs.acme.example` | Owner                       |
| Harbor Studio | `harbor.example`                    | Member                      |

<!-- role: step -->

## Open the Acme report

<!-- role: code -->
<!-- file: Terminal -->

```bash
deno task aspire:start
```

<!-- role: body -->

Open `my-app-web` from the Aspire dashboard. At `/sign-in`, enter `owner@example.com` and select
**Send code**. Select **Open the inbox** to read the six digits at `/inbox`. Return to the form,
enter the code and select **Sign in**.

<!-- role: body -->

At `/workspaces`, open **Acme**. Select the site `acme.example`. Members can read reports. Owners
can also add sites, edit funnels and invite members.

<!-- role: body -->

**Overview** compares the selected period with the preceding period of equal length. Choose
**Today** to see traffic by hour in UTC. The `OverTime` chart from `@netscript/charts` switches
between **Visitors**, **Views** and **Visits**. The `Share` chart breaks down visits by device,
country or browser.

<!-- role: step -->

## Read the sign-up funnel

<!-- role: body -->

Open **Funnels** and select **Sign-up flow**. Each row counts visits that reached that step in
order. A visitor can open other pages between steps.

<!-- role: table -->

| Step    | What counts                                    |
| ------- | ---------------------------------------------- |
| Home    | A page view at `/`                             |
| Pricing | A subsequent page view at `/pricing`           |
| Sign up | A subsequent `sign_up` event in the same visit |

<!-- role: step -->

## Send a test page view

<!-- role: body -->

Open **Live** for `acme.example`. Run this request in the browser console on that page. The site key
belongs to the sample site. The path `/collector-check` distinguishes your request from the sample
traffic.

<!-- role: code -->
<!-- file: Browser console -->

```js
await fetch('/api/collect', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  credentials: 'omit',
  body: JSON.stringify({
    site: 'site_acme_main_000000000001',
    id: crypto.randomUUID(),
    url: 'https://acme.example/collector-check',
  }),
}).then((response) => response.status);
```

<!-- role: result -->

```text
202
```

<!-- role: body -->

Check **Latest events** for `/collector-check`. **Live** refreshes every five seconds. HTTP 202
alone does not confirm storage.

<!-- role: recovery -->

**Symptom:** `POST /api/collect` returns HTTP 202 but the path never appears. **Cause:** The service
ignores unknown keys, mismatched domains and robots. **Fix:** Check the public key in the site
settings. Use the site's domain or a subdomain in `url`. Send the request from a regular browser.

<!-- role: body -->

The `analytics` service queues accepted events through `workers-api`. The `workers` process runs
`store-event`, which calls the service to store the event. A second delivery of the same event has
no effect. Every minute, `triggers` queues `build-totals` to update the report totals for days with
new events.

<!-- role: step -->

## Track your own website

<!-- role: body -->

Under **Sites**, select **Add site** and enter the domain. Open the site's **Settings** and copy the
script under **Count visits** into the `<head>` of each page.

<!-- role: recovery -->

**Message:** `Enter a domain such as acme.example.` **Cause:** The domain field contains a single
name such as `localhost`. **Fix:** Enter a full domain such as `docs.acme.example`.

<!-- role: body -->

`/collect.js` reads the public key from `data-site` and sends page views to `POST /api/collect`. The
script sends no events when the browser signals Global Privacy Control or Do Not Track. After a
sign-up, call `analytics.track('sign_up', { plan: 'team' })` and look for `sign_up` under
**Events**.

<!-- role: step -->

## Stop the workspace

<!-- role: code -->
<!-- file: Terminal -->

```bash
cd aspire && aspire stop
```

<!-- role: next -->

- [Change the theme](/guides/ui/change-the-theme/)
- [Run a background job](/guides/jobs/run-a-job/)
