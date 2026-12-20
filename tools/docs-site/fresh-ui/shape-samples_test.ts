import { assert, assertEquals } from '@std/assert';
import {
  THEME_BORDER_PRESETS,
  THEME_CORNER_PRESETS,
  THEME_DENSITY_PRESETS,
  THEME_LINE_PRESETS,
  THEME_SHADOW_PRESETS,
} from '../../../packages/fresh-ui/src/tokens/theme/theme-contract.ts';
import { presetChoices } from './generate.ts';
import { closestShape, shapeSamples } from './shape-samples.ts';
import { closestSurfaces, paletteSamples } from './surface-samples.ts';

Deno.test('every value of a shape setting has a picture of its own', () => {
  const samples = shapeSamples();
  for (
    const [name, ids] of [
      ['corners', THEME_CORNER_PRESETS],
      ['density', THEME_DENSITY_PRESETS],
      ['shadows', THEME_SHADOW_PRESETS],
      ['borders', THEME_BORDER_PRESETS],
      ['lines', THEME_LINE_PRESETS],
    ] as const
  ) {
    assertEquals(Object.keys(samples[name]), [...ids]);
    const looks = Object.values(samples[name]).map((sample) => JSON.stringify(sample));
    assertEquals(new Set(looks).size, looks.length, name);
  }
});

Deno.test('a theme shows the shape settings that come closest to it', async () => {
  const presets = await presetChoices({ closestSurfaces, closestShape, paletteSamples });
  const shapeOf = (id: string): string =>
    Object.values(presets.find((preset) => preset.id === id)!.shapeSettings!).join(' ');
  assertEquals(shapeOf('studio-cloud'), 'large large large large comfortable float thin clear');
  assertEquals(shapeOf('studio-utility'), 'sharp sharp sharp sharp compact none thin clear');
  assertEquals(shapeOf('studio-workshop'), 'medium medium medium medium chunky offset medium ink');
  assertEquals(shapeOf('studio-playful'), 'round round round round chunky none thin clear');
  assertEquals(shapeOf('studio-atelier'), 'sharp sharp sharp sharp airy none thin ink');
  assertEquals(shapeOf('fluent'), 'small medium small small comfortable menus thin clear');
  for (const { id, shapeSettings } of presets) {
    assert(Object.values(shapeSettings!).every(Boolean), id);
  }
});
