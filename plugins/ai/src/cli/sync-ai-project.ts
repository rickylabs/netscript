/** Synchronize generated AI registries after install or resource mutations. */

import { artifactText } from '@netscript/plugin/adapter';
import { LocalProjectFiles } from '@netscript/plugin/cli';
import type { PluginCommandContext } from '@netscript/plugin/adapter';
import { barrelScaffolder, DEFAULT_BARREL_INPUT } from '../adapter/resources/mod.ts';
import {
  AI_AGENTS_TARGET,
  AI_TOOLS_TARGET,
  type AiRegistryCompileResult,
  renderAiRegistry,
} from './ai-registry-compiler.ts';

/** Result of compiling one AI registry target, including whether disk state changed. */
export interface CompiledAiRegistryOutcome extends AiRegistryCompileResult {
  /** Whether the registry file already existed before compilation. */
  readonly existedBefore: boolean;
  /** Whether compilation wrote updated bytes to disk. */
  readonly changed: boolean;
}

/** Compile static AI tool and agent registries for a project workspace. */
export async function compileAiProjectRegistries(
  workspaceRoot: string,
): Promise<readonly CompiledAiRegistryOutcome[]> {
  const files = new LocalProjectFiles(workspaceRoot);
  const outcomes: CompiledAiRegistryOutcome[] = [];
  for (const target of [AI_TOOLS_TARGET, AI_AGENTS_TARGET]) {
    const existing = await files.readTextFile(target.registryPath);
    const rendered = await renderAiRegistry(files, target);
    const existedBefore = existing !== undefined;
    const changed = rendered.content !== null && rendered.content !== existing;
    if (changed && rendered.content !== null) {
      await files.writeTextFile(target.registryPath, rendered.content);
    }
    outcomes.push({
      files: rendered.sourceFiles,
      registryPath: target.registryPath,
      count: rendered.sourceFiles.length,
      written: rendered.content !== null,
      existedBefore,
      changed,
    });
  }
  return outcomes;
}

/** Rebuild tool/agent registries and the app AI composition root. */
export async function syncAiProject(context: PluginCommandContext): Promise<void> {
  const files = new LocalProjectFiles(context.workspaceRoot);
  await compileAiProjectRegistries(context.workspaceRoot);
  const [barrel] = barrelScaffolder.emit(DEFAULT_BARREL_INPUT);
  await files.writeTextFile(barrel.path, artifactText(barrel));
}
