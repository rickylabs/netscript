/**
 * Pure static path list of generator-owned outputs staged by release preparation.
 * Kept free of generator/package imports so privileged preview verification scripts
 * remain isolated from candidate-branch `packages/**` code. Parity with
 * `PREPARED_RELEASE_GENERATED_OUTPUTS` is enforced by `cut-preview_test.ts`.
 */
export const PREVIEW_GENERATED_OUTPUTS: readonly string[] = [
  'packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts',
  'packages/mcp/src/infrastructure/docs/llms-policy.generated.ts',
  '.llm/assets/agent-docs/provenance.json',
  'packages/cli/src/kernel/assets/agent-tools.generated.ts',
  'packages/cli/src/kernel/assets/agent-docs.generated.ts',
  'packages/cli/src/kernel/assets/embedded.generated.ts',
  'packages/cli/src/kernel/assets/generated/database/postgres-connection-string.ts.template',
  'packages/cli/src/kernel/assets/skills.generated.ts',
  'packages/plugin/src/kernel/assets/embedded.generated.ts',
  'packages/fresh-ui/registry.generated.ts',
  'packages/fresh-ui-themes/themes.generated.ts',
  'packages/service/src/primitives/scalar.generated.ts',
  'packages/mcp/src/publish-assets.generated.ts',
  'packages/cli/src/kernel/assets/publish-assets.generated.ts',
  'packages/ai/src/package-metadata.generated.ts',
  'packages/fresh-ui/src/package-metadata.generated.ts',
  'packages/plugin-sagas-core/src/package-metadata.generated.ts',
  'packages/plugin-streams-core/src/package-metadata.generated.ts',
  'plugins/ai/src/package-metadata.generated.ts',
  'plugins/auth/src/package-metadata.generated.ts',
  'plugins/notifications/src/package-metadata.generated.ts',
  'plugins/sagas/src/package-metadata.generated.ts',
  'plugins/streams/src/package-metadata.generated.ts',
  'plugins/triggers/src/package-metadata.generated.ts',
  'plugins/workers/src/package-metadata.generated.ts',
  'packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts',
  'packages/fresh-ui/src/registry/assets/registry.generated.ts',
];

/**
 * Generator-owned outputs present on only one active release train while stable `main` (0.0.x)
 * and preview `next` (0.1.0) diverge. Enumerating them explicitly preserves byte-identical
 * `TRUSTED_PREVIEW_PATHS` parity across `main` and `next` while `cut-preview_test.ts` still
 * rejects any undocumented or live-on-disk orphaned allowlist entry.
 */
export const CROSS_TRAIN_OPTIONAL_GENERATED_OUTPUTS: readonly string[] = [
  // Present on stable `main` (0.0.x); removed on `next` (0.1.0, RFC 0019 W9c #3238).
  'packages/cli/src/kernel/assets/generated/database/postgres-connection-string.ts.template',
  // Added on `next` (#3181); pending landing on `main` (#3131).
  'packages/ai/src/package-metadata.generated.ts',
];

/** Check whether a repo-relative path is permitted to change between candidate S and detached release commit R. */
export function isAllowedPreparedReleaseDiffPath(relativePath: string): boolean {
  if (relativePath.includes('\0')) return false;
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (
    normalized.startsWith('/') || normalized.split('/').some((seg) => seg === '..' || seg === '')
  ) {
    return false;
  }
  if (normalized === 'deno.json' || normalized === 'deno.lock') return true;
  if (normalized === 'packages/fresh-ui/registry.json') return true;
  if (normalized === 'packages/cli/e2e/deno.json') return true;
  if (normalized === 'packages/cli/tests/fixtures/plugin-scaffolder/scaffold.plugin.json') {
    return true;
  }
  if (
    normalized === '.agents/generated/consumer-skills/.llm/tools/release.json' ||
    normalized === '.agents/generated/consumer-skills/.mcp.json'
  ) {
    return true;
  }
  if (/^(?:apps|packages|plugins)\/[a-z0-9-]+\/deno\.json$/.test(normalized)) return true;
  if (/^plugins\/[a-z0-9-]+\/scaffold\.plugin\.json$/.test(normalized)) return true;
  if (normalized.endsWith('/deno.lock')) return true;
  return PREVIEW_GENERATED_OUTPUTS.includes(normalized);
}
