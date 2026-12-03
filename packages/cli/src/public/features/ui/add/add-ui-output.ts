import type { UiScaffoldResult } from '../../../../kernel/application/ui/page/web-scaffold.ts';
import type { ScaffoldAgentUiRoutesResult } from '../../../../kernel/application/ui/agent-ui/scaffold-agent-ui-routes.ts';
import type { UiRegistryInstallPlan } from '../../../../kernel/application/ui/v2/install-registry.ts';

/** Render scaffold plans without exposing filesystem adapters to command presentation. */
export function reportScaffold(
  result: UiScaffoldResult,
  dryRun: boolean,
  print: (message: string) => void,
): void {
  const verb = dryRun ? 'Planned' : 'Generated';
  for (const file of result.files) print(`${verb} ${file.role}: ${file.path}`);
  for (const step of result.nextSteps) print(`Next: ${step}`);
}

/** Render installed-file counts or explicit read-only diffs without printing authentication settings. */
export function reportUiRegistry(
  result: UiRegistryInstallPlan,
  options: { diff?: boolean; json?: boolean },
  print: (message: string) => void,
  routes?: readonly ScaffoldAgentUiRoutesResult[],
): void {
  const routeFiles = routes?.flatMap((entry) => entry.files.map((file) => file.path)) ?? [];
  const skippedRoutes = routes?.flatMap((entry) => entry.skipped) ?? [];
  const nextSteps = routes?.flatMap((entry) => entry.nextSteps) ?? [];
  if (options.json) {
    print(
      JSON.stringify(
        {
          items: result.entries.map((entry) => entry.ref),
          copiedFiles: result.copiedFiles,
          drifted: result.drifted,
          diffs: result.diffs,
          ...(routes && routes.length > 0 ? { scaffoldedRoutes: routeFiles, skippedRoutes } : {}),
        },
        null,
        2,
      ),
    );
  } else if (options.diff) {
    if (!result.diffs.length) print('No registry file differences.');
    for (const diff of result.diffs) {
      print(`${diff.localEdited ? 'local-edit' : 'upstream'}\t${diff.path}`);
      if (diff.localDiff) print(diff.localDiff);
      if (diff.registryDiff) print(diff.registryDiff);
    }
  } else {
    print(`Installed ${result.entries.length} Fresh UI registry items.`);
    print(`Copied ${result.copiedFiles.length} files.`);
    for (const path of result.drifted) print(`Skipped locally edited copy: ${path}`);
    for (const entry of routes ?? []) {
      for (const file of entry.files) {
        if (!entry.skipped.includes(file.path)) print(`Generated ${file.role}: ${file.path}`);
      }
      for (const skipped of entry.skipped) print(`Skipped existing route file: ${skipped}`);
    }
    for (const step of nextSteps) print(`Next: ${step}`);
  }
}
