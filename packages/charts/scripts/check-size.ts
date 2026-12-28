/**
 * Measure what the package adds to a page, and fail when a part is over its limit.
 *
 * Vite builds the script of a page as it does for an app: one file with only the parts in use,
 * minified, without the code for developers. The sizes are compressed and do not contain Preact.
 */
import { SHEETS, stylesheetText } from './build-styles.ts';
import { gzipSync } from 'node:zlib';
import { fromFileUrl, join } from '@std/path';
import { build } from 'vite';

/** What an app imports, and the most kilobytes that it may cost. */
const SCRIPTS = [
  { name: 'createChart', from: '../mod.ts', limit: 15.5 },
  { name: 'OverTime', from: '../src/questions/over-time.tsx', limit: 17.5 },
  { name: 'Spread', from: '../src/questions/spread.tsx', limit: 16.5 },
  { name: 'Trend', from: '../src/questions/trend.tsx', limit: 4.5 },
  { name: 'Share', from: '../src/questions/share.tsx', limit: 4.5 },
  { name: 'Goal', from: '../src/questions/goal.tsx', limit: 4.5 },
  { name: 'Ranking', from: '../src/questions/ranking.tsx', limit: 5.2 },
  { name: 'Funnel', from: '../src/questions/funnel.tsx', limit: 4.5 },
  { name: 'Scatter', from: '../src/plots/scatter.tsx', limit: 6 },
  { name: 'Hours', from: '../src/questions/hours.tsx', limit: 6 },
  { name: 'Cohort', from: '../src/questions/cohort.tsx', limit: 5.5 },
  { name: 'Days', from: '../src/questions/days.tsx', limit: 4.5 },
  { name: 'Compare', from: '../src/questions/compare.tsx', limit: 4.5 },
  { name: 'Rows', from: '../src/questions/rows.tsx', limit: 4.5 },
  { name: 'Radar', from: '../src/plots/radar.tsx', limit: 4.5 },
  { name: 'Flow', from: '../src/plots/flow.tsx', limit: 4.5 },
  { name: 'Swarm', from: '../src/plots/swarm.tsx', limit: 4.5 },
  { name: 'Spans', from: '../src/plots/spans.tsx', limit: 4.5 },
] as const;
const STYLES_LIMIT = 31.5;

const compressed = (text: string): number => gzipSync(text, { level: 9 }).byteLength / 1024;

/** Build a page that imports one name of the package. */
async function scriptOf(name: string, from: string, folder: string): Promise<string> {
  const entry = join(folder, `${name}.ts`);
  const source = fromFileUrl(new URL(from, import.meta.url));
  await Deno.writeTextFile(entry, `import { ${name} } from '${source}';\nconsole.log(${name});\n`);
  await build({
    configFile: false,
    logLevel: 'error',
    root: folder,
    oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
    build: {
      outDir: 'built',
      emptyOutDir: false,
      modulePreload: false,
      rolldownOptions: {
        input: entry,
        external: [/^preact(\/|$)/],
        output: { entryFileNames: '[name].js' },
      },
    },
  });
  return await Deno.readTextFile(join(folder, 'built', `${name}.js`));
}

const folder = await Deno.makeTempDir();
const sizes: { readonly name: string; readonly limit: number; readonly size: number }[] = [];
try {
  for (const { name, from, limit } of SCRIPTS) {
    sizes.push({ name, limit, size: compressed(await scriptOf(name, from, folder)) });
  }
} finally {
  await Deno.remove(folder, { recursive: true });
}

// A browser can load the stylesheets one by one, so each one is compressed by itself.
const sheets = await Promise.all(Object.keys(SHEETS).map(stylesheetText));
const size = sheets.reduce((sum, sheet) => sum + compressed(sheet), 0);
sizes.push({ name: 'Stylesheets', limit: STYLES_LIMIT, size });

for (const { name, size, limit } of sizes) {
  console.log(`${name.padEnd(12)} ${size.toFixed(2).padStart(5)} KB of ${limit} KB`);
}
const over = sizes.filter(({ size, limit }) => size > limit);
for (const { name, size, limit } of over) {
  console.error(
    `${name} has ${size.toFixed(2)} KB and may have ${limit} KB. Remove code, or change the ` +
      'limit here and in RFC 0027.',
  );
}
if (over.length) Deno.exit(1);
