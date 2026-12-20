import { dirname, fromFileUrl, join } from '@std/path';
import { compileSnippetAnalysis } from './snippet-compiler.ts';
import { analyzeSnippetSite, formatSnippetCensus } from './snippet-policy.ts';

const repositoryRoot = dirname(dirname(dirname(dirname(fromFileUrl(import.meta.url)))));

const NEGATIVE_FIXTURE_NAMES = [
  'non-exported-symbol',
  'empty-exemption-reason',
  'plugin-update-package-specifier',
  'dialect-a-object-input',
  'dialect-a-positional',
  'dialect-b-object-input',
] as const;
const negativeFixtureNames = new Set<string>(NEGATIVE_FIXTURE_NAMES);
const negativeUsage = `usage: deno task docs:snippets:negative <case>\ncases: ${
  NEGATIVE_FIXTURE_NAMES.join(', ')
}`;

function argumentAfter(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

function requestedNegativeFixture(args: string[]): string | undefined {
  if (!args.includes('--negative')) {
    return undefined;
  }

  const name = argumentAfter(args, '--negative');
  if (name === undefined || name.startsWith('--')) {
    throw new Error(`missing negative fixture name\n${negativeUsage}`);
  }
  if (!negativeFixtureNames.has(name)) {
    throw new Error(`unknown negative fixture name ${JSON.stringify(name)}\n${negativeUsage}`);
  }
  return name;
}

async function main(args: string[]): Promise<void> {
  const negativeCase = requestedNegativeFixture(args);
  const explicitSiteRoot = argumentAfter(args, '--site-root');
  const siteRoot = negativeCase
    ? join(repositoryRoot, '.llm/tools/docs/fixtures', negativeCase, 'docs/site')
    : explicitSiteRoot ?? join(repositoryRoot, 'docs/site');
  const analysis = await analyzeSnippetSite(siteRoot, {
    enforceCoverage: negativeCase === undefined && explicitSiteRoot === undefined,
  });

  if (!args.includes('--extract-only')) {
    const result = await compileSnippetAnalysis(analysis, repositoryRoot);
    if (result.code !== 0) {
      console.error(formatSnippetCensus(analysis.census, 'FAIL'));
      console.error(result.diagnostics.trimEnd());
      Deno.exit(result.code);
    }
  }

  console.log(formatSnippetCensus(analysis.census));
  for (const block of analysis.exemptions) {
    console.log(`${block.sourcePath}:${block.openingLine} — ${block.exemptionReason}`);
  }

  // Check docs/content/ as a second root when running the default repository snippet check.
  if (negativeCase === undefined && explicitSiteRoot === undefined) {
    const contentRoot = join(repositoryRoot, 'docs/content');
    let hasContent = false;
    try {
      hasContent = (await Deno.stat(contentRoot)).isDirectory;
    } catch {
      hasContent = false;
    }
    if (hasContent) {
      const contentAnalysis = await analyzeSnippetSite(contentRoot, { enforceCoverage: false });
      if (!args.includes('--extract-only') && contentAnalysis.census.checked > 0) {
        const contentResult = await compileSnippetAnalysis(contentAnalysis, repositoryRoot);
        if (contentResult.code !== 0) {
          console.error(`docs/content ${formatSnippetCensus(contentAnalysis.census, 'FAIL')}`);
          console.error(contentResult.diagnostics.trimEnd());
          Deno.exit(contentResult.code);
        }
      }
      console.log(`docs/content ${formatSnippetCensus(contentAnalysis.census)}`);
    }
  }
}

if (import.meta.main) {
  try {
    await main(Deno.args);
  } catch (error) {
    console.error(`docs snippets: FAIL ${error instanceof Error ? error.message : String(error)}`);
    Deno.exit(1);
  }
}
