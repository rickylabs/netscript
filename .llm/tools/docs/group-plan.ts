/** Versioned input contracts shared by docs:grade and docs:compare. */
import { join } from '@std/path';
import { z } from 'zod';
import { type PageType, WORD_LIMITS } from './grade/types.ts';
import { MAX_GROUP } from './coverage-map/types.ts';

const text = z.string().trim().min(1);
const key = text.regex(/^[\w-]+(?:\/[\w-]+)*$/);
const page = z.strictObject({
  key,
  type: z.enum(Object.keys(WORD_LIMITS) as PageType[]),
  title: text,
});
export interface GroupPlan {
  readonly schemaVersion: 1;
  readonly group: number;
  readonly title: string;
  readonly firstPage: string;
  readonly waitsFor: readonly number[];
  readonly pages: readonly { key: string; type: PageType; title: string }[];
  readonly exampleFiles: readonly string[];
  readonly walk: string;
  readonly task?: string;
  readonly completedFacts?: readonly string[];
}
export const GroupPlanSchema: z.ZodType<GroupPlan> = z.strictObject({
  schemaVersion: z.literal(1),
  group: z.int().min(0).max(MAX_GROUP),
  title: text,
  firstPage: key,
  waitsFor: z.array(z.int().nonnegative()).readonly(),
  pages: z.array(page.readonly()).min(4).max(9).readonly(),
  exampleFiles: z.array(
    text.refine((p) => !p.startsWith('/') && !p.includes('\\') && !p.split('/').includes('..')),
  ).readonly(),
  walk: text,
  task: text.optional(),
  completedFacts: z.array(text).readonly().optional(),
}).refine((p) => new Set(p.pages.map((x) => x.key)).size === p.pages.length, 'Duplicate page key.')
  .refine(
    (p) => p.pages.some((x) => x.key === p.firstPage),
    'firstPage must name a page in this group.',
  ).readonly();

export interface ColdRunReceipt {
  readonly schemaVersion: 1;
  readonly page: string;
  readonly runner: string;
  readonly kind: 'human' | 'agent';
  readonly date: string;
  readonly minutes: number;
  readonly checkPassed: boolean;
  readonly stops: readonly { heading: string; note?: string }[];
  readonly oldMinutes?: number;
}
export const ColdRunSchema: z.ZodType<ColdRunReceipt> = z.strictObject({
  schemaVersion: z.literal(1),
  page: key,
  runner: text,
  kind: z.enum(['human', 'agent']),
  date: z.iso.date(),
  minutes: z.number().nonnegative(),
  checkPassed: z.boolean(),
  stops: z.array(z.strictObject({ heading: text, note: text.optional() }).readonly()).readonly(),
  oldMinutes: z.number().nonnegative().optional(),
}).readonly();

export async function readPlan(path: string, group: number): Promise<GroupPlan> {
  const plan = GroupPlanSchema.parse(JSON.parse(await Deno.readTextFile(path)));
  if (plan.group !== group) {
    throw new Error(`${path} names group ${plan.group}. Expected group ${group}.`);
  }
  return plan;
}

export async function groupForPage(content: string, page: string): Promise<number> {
  const dir = join(content, '_groups');
  let group = 0;
  try {
    for await (const entry of Deno.readDir(dir)) {
      const id = /^g(\d+)\.json$/.exec(entry.name);
      if (!id) continue;
      const plan = await readPlan(join(dir, entry.name), Number(id[1]));
      if (plan.pages.some((p) => p.key === page)) group = Math.max(group, plan.group);
    }
  } catch (e) {
    if (!(e instanceof Deno.errors.NotFound)) throw e;
  }
  return group;
}
