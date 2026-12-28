/** The wall of components gets the same theme as an app that runs the command next to it. */
import { assert, assertEquals } from '@std/assert';
import { CHART_RULES } from '../../../../packages/fresh-ui/src/tokens/theme/chart-settings.ts';
import { FORM_RULES } from '../../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';
import { drawRiver, RIVER } from '../../landing/client/tokens/river.ts';
import {
  commandOf,
  FIRST_PICKS,
  type FormName,
  FORMS,
  type Picks,
  PLAYED,
  settingsOf,
  type ValueName,
  VALUES,
} from '../../landing/data/components.ts';
import { readTokens } from '../../tasks/landing-wall.ts';

const last = Object.fromEntries(
  VALUES.map(({ name, choices }) => [name, choices.at(-1)!.id]),
) as Record<ValueName, string>;
const PICKS: readonly Picks[] = [
  { ...FIRST_PICKS, ...Object.fromEntries(PLAYED) },
  last,
  { ...last, color: 'green', corners: 'medium', shadows: 'float', density: 'dense' },
];

Deno.test('the picked values together are the theme that the command writes', async () => {
  for (const picks of PICKS) {
    const theme = await readTokens(settingsOf(picks));
    for (const scheme of ['light', 'dark'] as const) {
      // The wall has a rule for each value, and the later one wins.
      const wall = new Map<string, string>();
      for (const { name } of VALUES) {
        const { [scheme]: tokens } = await readTokens(
          settingsOf({ ...FIRST_PICKS, [name]: picks[name] }),
        );
        for (const [token, value] of tokens) wall.set(token, value);
      }
      assertEquals(
        Object.fromEntries([...wall].sort()),
        Object.fromEntries([...theme[scheme]].sort()),
        `${JSON.stringify(picks)} in ${scheme}`,
      );
    }
  }
});

Deno.test('the command line knows every form on the wall', () => {
  const known = new Map(
    [...FORM_RULES, ...CHART_RULES].map(({ name, values }): [string, readonly string[]] => [
      name,
      values,
    ]),
  );
  for (const [name, forms] of Object.entries(FORMS)) {
    for (const form of forms) assert(known.get(name)?.includes(form), `${name}: ${form}`);
  }
});

Deno.test('the command has the picked values and forms', () => {
  assertEquals(commandOf(settingsOf(FIRST_PICKS)), 'netscript ui:theme --reset');
  const forms: Partial<Record<FormName, string>> = { buttons: 'lip', 'chart-hours': 'waves' };
  assertEquals(
    commandOf(settingsOf({ ...FIRST_PICKS, color: 'blue', corners: 'large' }, forms)),
    "netscript ui:theme --primary '#2563eb' --corners large --buttons lip --chart hours=waves",
  );
});

Deno.test('the values run from every source to every file at every width', () => {
  for (const [width, narrow] of [[1296, false], [960, false], [700, true], [288, true]] as const) {
    for (const current of [0, 1, 2, 3]) {
      for (const way of [undefined, .1, .48, .9]) {
        const { height, body } = drawRiver({
          width,
          narrow,
          targets: 4,
          weights: [0, 1, 2, 3].map((index) => Number(index === current)),
          way,
        });
        assert(!/NaN|undefined|Infinity/.test(body), `${width} at ${way}`);
        assertEquals(
          height,
          narrow ? RIVER.narrow.list + RIVER.narrow.row * 4 : RIVER.wide.row * 4,
        );
      }
    }
  }
});
