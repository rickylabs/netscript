/** Live #2259 Postgres proof helpers: Aspire Dashboard detail masking. */

import { assertNoSecretBytes } from './credential-secret-surfaces.ts';
import { waitForEvaluation, withHeadlessChrome } from './probe-island-hydration.ts';

/** Options parameterizing Dashboard masking verification by logical database target. */
export interface DashboardMaskingOptions {
  /** Logical database config key (defaults to `'main'`, resolving `MAIN_URI` / `POSTGRES_URI`). */
  readonly target?: string;
}

function targetUriEnvKey(target: string): string {
  return `${target.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').toUpperCase()}_URI`;
}

export interface DashboardEnvironmentRow {
  readonly name: string;
  readonly valueText: string;
  readonly masked: boolean;
}

export interface DashboardResourceDetailObservation {
  readonly resourceName: string | null;
  readonly html: string;
  readonly text: string;
  readonly envRows: readonly DashboardEnvironmentRow[];
}

export interface DashboardMaskingTarget {
  readonly label: 'users';
  readonly resourceName: string;
}

/** Validate a rendered Aspire Dashboard resource detail page shows masked connection fields with zero secrets. */
export function verifyDashboardResourceDetailObservation(
  observation: DashboardResourceDetailObservation,
  expectedResourceName: string,
  secrets: readonly string[],
  options: DashboardMaskingOptions = {},
): readonly string[] {
  const uriEnvKey = targetUriEnvKey(options.target ?? 'main');
  const requiredEnvNames = ['DATABASE_URL', uriEnvKey] as const;
  assertNoSecretBytes(
    `aspire dashboard resource (${expectedResourceName}) html`,
    observation.html,
    secrets,
  );
  assertNoSecretBytes(
    `aspire dashboard resource (${expectedResourceName}) text`,
    observation.text,
    secrets,
  );

  if (observation.resourceName !== expectedResourceName) {
    throw new Error(
      `aspire dashboard detail resource was ${JSON.stringify(observation.resourceName)}, ` +
        `expected ${JSON.stringify(expectedResourceName)}`,
    );
  }
  if (observation.envRows.length === 0) {
    throw new Error(`aspire dashboard detail for ${expectedResourceName} rendered zero env rows`);
  }

  const byName = new Map<string, DashboardEnvironmentRow>();
  for (const row of observation.envRows) {
    if (row.name) byName.set(row.name, row);
  }

  for (const required of requiredEnvNames) {
    if (!byName.has(required)) {
      throw new Error(
        `aspire dashboard detail for ${expectedResourceName} omitted ${required} (saw ${
          [...byName.keys()].join(', ')
        })`,
      );
    }
  }
  const connectionStrings = observation.envRows.filter((row) =>
    row.name.startsWith('ConnectionStrings__')
  );
  if (connectionStrings.length === 0) {
    throw new Error(
      `aspire dashboard detail for ${expectedResourceName} omitted ConnectionStrings__* (saw ${
        [...byName.keys()].join(', ')
      })`,
    );
  }

  const verifiedNames: string[] = [];
  for (
    const row of [
      byName.get('DATABASE_URL')!,
      byName.get(uriEnvKey)!,
      ...connectionStrings,
    ]
  ) {
    if (!row.masked) {
      throw new Error(
        `aspire dashboard detail for ${expectedResourceName} did not mask ${row.name}`,
      );
    }
    if (!row.valueText.trim()) {
      throw new Error(
        `aspire dashboard detail for ${expectedResourceName} rendered empty value for ${row.name}`,
      );
    }
    if (/(?:postgres(?:ql)?:\/\/|password=)/i.test(row.valueText)) {
      throw new Error(
        `aspire dashboard detail for ${expectedResourceName} exposed connection syntax for ${row.name}`,
      );
    }
    verifiedNames.push(row.name);
  }
  return verifiedNames;
}

/** Open Aspire Dashboard in headless Chrome and verify resource details mask connection strings for every target. */
export async function assertDashboardResourceDetailsMasked(
  dashboardUrl: string,
  targets: readonly DashboardMaskingTarget[],
  secrets: readonly string[],
  options: DashboardMaskingOptions = {},
): Promise<readonly string[]> {
  if (targets.length === 0) throw new Error('at least one dashboard masking target is required');
  const uriEnvKey = targetUriEnvKey(options.target ?? 'main');
  const parsed = new URL(dashboardUrl);
  const loginToken = parsed.searchParams.get('t');

  return await withHeadlessChrome('dashboard-masking', async (client) => {
    await client.send('Page.navigate', { url: dashboardUrl });
    await client.waitFor('Page.loadEventFired');

    if (loginToken) {
      const authStatus = await client.evaluate<string>(
        `(async () => {
          if (window.location.pathname !== '/login') return 'authenticated';
          const res = await fetch('/api/validatetoken', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: ${JSON.stringify(loginToken)} }),
          });
          const body = await res.text();
          return res.ok && body.trim() === 'true' ? 'validated' : 'failed:' + res.status;
        })()`,
      );
      if (!authStatus || authStatus.startsWith('failed:')) {
        throw new Error(`aspire dashboard token authentication failed (${authStatus ?? 'empty'})`);
      }
    }

    const verifiedResources: string[] = [];
    for (const target of targets) {
      const resourceUrl = new URL(
        `/resources/${encodeURIComponent(target.resourceName)}`,
        parsed.origin,
      )
        .toString();
      await client.send('Page.navigate', { url: resourceUrl });
      await client.waitFor('Page.loadEventFired');

      await waitForEvaluation<{ readonly ready: boolean }>(
        client,
        `(() => {
          const overview = document.querySelector('.resource-overview[data-resource-name]');
          const envSection = document.querySelector('section[aria-labelledby="overview-environment-title"]');
          const cells = envSection ? envSection.querySelectorAll('.env-var-properties .grid-value').length : 0;
          return {
            ready: overview?.getAttribute('data-resource-name') === ${
          JSON.stringify(target.resourceName)
        } && cells > 0,
          };
        })()`,
        (state) => state?.ready === true,
        `Aspire Dashboard resource detail (${target.resourceName})`,
      );

      // Expand preview list via ShowMoreButton if connection variables sit past DetailsPreviewCount (10).
      // Strictly target `> button.overview-show-more` so we never click header unmask eye icons.
      await waitForEvaluation<{ readonly complete: boolean }>(
        client,
        `(() => {
          const envSection = document.querySelector('section[aria-labelledby="overview-environment-title"]');
          if (!envSection) return { complete: false };
          const names = Array.from(envSection.querySelectorAll('.nameColumn .grid-value')).map((el) =>
            (el.textContent ?? '').trim()
          );
          const hasAll = names.includes('DATABASE_URL') &&
            names.includes(${JSON.stringify(uriEnvKey)}) &&
            names.some((name) => name.startsWith('ConnectionStrings__'));
          if (hasAll) return { complete: true };
          const showMore = envSection.querySelector(':scope > button.overview-show-more');
          if (showMore instanceof HTMLButtonElement && !(showMore.textContent ?? '').toLowerCase().includes('show less')) {
            showMore.click();
          }
          return { complete: false };
        })()`,
        (state) => state?.complete === true,
        `Aspire Dashboard environment rows (${target.resourceName})`,
      );

      const observation = await client.evaluate<DashboardResourceDetailObservation>(
        `(() => {
          const overview = document.querySelector('.resource-overview[data-resource-name]');
          const envSection = document.querySelector('section[aria-labelledby="overview-environment-title"]');
          const rows = [];
          if (envSection) {
            for (const row of envSection.querySelectorAll('.env-var-properties [role="row"], .env-var-properties tr')) {
              const nameEl = row.querySelector('.nameColumn .grid-value');
              const valueEl = row.querySelector('.valueColumn .grid-value');
              if (!nameEl || !valueEl) continue;
              rows.push({
                name: (nameEl.textContent ?? '').trim(),
                valueText: (valueEl.textContent ?? '').trim(),
                masked: valueEl.classList.contains('masked'),
              });
            }
          }
          return {
            resourceName: overview?.getAttribute('data-resource-name') ?? null,
            html: document.documentElement?.innerHTML ?? '',
            text: document.body?.innerText ?? '',
            envRows: rows,
          };
        })()`,
      );
      if (!observation) {
        throw new Error(
          `aspire dashboard DOM evaluation returned empty for ${target.resourceName}`,
        );
      }
      verifyDashboardResourceDetailObservation(observation, target.resourceName, secrets, options);
      verifiedResources.push(target.resourceName);
    }
    return verifiedResources;
  });
}
