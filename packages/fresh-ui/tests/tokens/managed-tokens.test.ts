import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import {
  MANAGED_TOKENS_END_MARKER,
  MANAGED_TOKENS_START_MARKER,
} from '../../src/tokens/theme/theme-contract.ts';
import { resolveCssSchemeTokens } from '../../src/tokens/theme/css-cascade.ts';
import {
  generateBrandTheme,
  mergeManagedTokensCss,
  preserveRebuiltTokensCss,
  TOKEN_PRESETS,
} from '../../tokens.ts';

Deno.test('mergeManagedTokensCss preserves legacy v0.0.8 in-place --ns-* edits and user-added tokens in cascade-winning position', async () => {
  const released = JSON.parse(
    await Deno.readTextFile(
      new URL('../../../cli/tests/fixtures/released-output/theme-tokens.json', import.meta.url),
    ),
  );
  const v008Css: string = released.releases['v0.0.8']['theme-seed']['assets/tokens.css'];
  const nsOneCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/ns-one.css', import.meta.url),
  );

  // Exact F1 repro: rebrand --ns-primary inside :root and add --ns-indigo-5 inside :root.
  const editedV008 = v008Css
    .replace('--ns-primary: var(--ns-copper-6);', '--ns-primary: #2563eb;')
    .replace('--ns-z-toast: 50;\n}', '--ns-z-toast: 50;\n  --ns-indigo-5: #6366f1;\n}');

  const merged = mergeManagedTokensCss(editedV008, nsOneCss);
  assertEquals(merged.changed, true);
  assertEquals(merged.wrappedLegacyFile, true);
  assertEquals(merged.preservedCustomCss, true);
  assertEquals(merged.keptTokens, ['--ns-indigo-5', '--ns-primary']);
  assertEquals(merged.updatedTokens.includes('--ns-primary'), false);
  assertEquals(merged.removedTokens.includes('--ns-indigo-5'), false);

  const endIdx = merged.css.indexOf(MANAGED_TOKENS_END_MARKER);
  assert(endIdx > merged.css.indexOf(MANAGED_TOKENS_START_MARKER));
  const appSection = merged.css.slice(endIdx + MANAGED_TOKENS_END_MARKER.length);
  assertStringIncludes(appSection, '--ns-primary: #2563eb;');
  assertStringIncludes(appSection, '--ns-indigo-5: #6366f1;');

  // Promoted overrides sit after MANAGED_TOKENS_END_MARKER in the light root rule so they win the CSS cascade.
  assertStringIncludes(appSection, ':root,');
  assertStringIncludes(appSection, '--ns-primary: #2563eb;');
  assertStringIncludes(appSection, '--ns-indigo-5: #6366f1;');

  // Re-running is an idempotent no-op.
  const second = mergeManagedTokensCss(merged.css, nsOneCss);
  assertEquals(second.changed, false);
  assertEquals(second.css, merged.css);
});

Deno.test('mergeManagedTokensCss is a byte-identical no-op across all 24 shipped pre-marker presets', async () => {
  for (const preset of TOKEN_PRESETS) {
    const css = await Deno.readTextFile(
      new URL(`../../registry/theme/presets/${preset.id}.css`, import.meta.url),
    );
    const merged = mergeManagedTokensCss(css, css);
    assertEquals(merged.changed, false, `${preset.id} re-sync must report changed: false`);
    assertEquals(merged.css, css, `${preset.id} re-sync must be byte-identical`);
    assertEquals(merged.updatedTokens, [], `${preset.id} must report 0 updated tokens`);
    assertEquals(merged.addedTokens, []);
    assertEquals(merged.removedTokens, []);
    assertEquals(merged.preservedCustomCss, false, `${preset.id} must not leak @supports rules`);
  }
});

Deno.test('mergeManagedTokensCss replaces pre-marker v2 @supports blocks so changed upstream dark primary wins the cascade', async () => {
  const studioCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/studio-utility.css', import.meta.url),
  );
  const darkMarker = "[data-theme='studio'][data-flavor='utility'][data-scheme='dark']";
  const upstreamDarkChanged = studioCss
    .replaceAll('--ns-primary: #313131;', '--ns-primary: #3b4252;')
    .replaceAll(
      '--ns-primary: oklch(31.3167% 0 0);',
      '--ns-primary: oklch(38.5% 0.02 255);',
    );
  assert(upstreamDarkChanged !== studioCss, 'Expected upstream dark primary mutation to apply');
  assertStringIncludes(studioCss, darkMarker);

  const merged = mergeManagedTokensCss(studioCss, upstreamDarkChanged);
  assertEquals(merged.changed, true);
  assertEquals(
    merged.preservedCustomCss,
    false,
    'No stale @supports copy may leak after end marker',
  );
  assertEquals(merged.updatedTokens.includes('--ns-primary'), true);

  const resolved = resolveCssSchemeTokens(merged.css);
  assertEquals(resolved.dark.nsTokens.primary, 'oklch(38.5% 0.02 255)');
});

Deno.test('mergeManagedTokensCss preserves CRLF line endings and fails closed on malformed markers', async () => {
  const studioCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/studio-utility.css', import.meta.url),
  );
  const nsOneCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/ns-one.css', import.meta.url),
  );
  const crlfNsOne = nsOneCss.replaceAll('\n', '\r\n');
  const upgraded = mergeManagedTokensCss(crlfNsOne, studioCss);
  assertEquals(upgraded.changed, true);
  assertEquals(/(^|[^\r])\n/.test(upgraded.css), false, 'CRLF file must contain no bare LF');
  assertEquals(upgraded.css.includes('\r\n'), true);

  // Identical CRLF pre-marker re-sync is also a byte-identical CRLF no-op.
  const crlfStudio = studioCss.replaceAll('\n', '\r\n');
  const same = mergeManagedTokensCss(crlfStudio, studioCss);
  assertEquals(same.changed, false);
  assertEquals(same.css, crlfStudio);

  assertThrows(
    () =>
      mergeManagedTokensCss(
        `${MANAGED_TOKENS_START_MARKER}\n:root { --ns-bg: #fff; }\n`,
        ':root { --ns-bg: #fff; }\n',
      ),
    Error,
    'Malformed managed token markers',
  );
});

Deno.test('mergeManagedTokensCss skips legacy v0.0.8 edits equal to the new upstream value instead of pinning them', async () => {
  const released = JSON.parse(
    await Deno.readTextFile(
      new URL('../../../cli/tests/fixtures/released-output/theme-tokens.json', import.meta.url),
    ),
  );
  const v008Css: string = released.releases['v0.0.8']['theme-seed']['assets/tokens.css'];
  const nsOneCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/ns-one.css', import.meta.url),
  );

  // v0.0.8 user set --ns-primary-hover to #ac693d, which equals ns-one's upstream light fallback,
  // alongside a genuine --ns-primary: #2563eb edit that differs from upstream.
  const editedV008 = v008Css
    .replace('--ns-primary-hover: var(--ns-copper-7);', '--ns-primary-hover: #ac693d;')
    .replace('--ns-primary: var(--ns-copper-6);', '--ns-primary: #2563eb;');

  const merged = mergeManagedTokensCss(editedV008, nsOneCss);
  assertEquals(merged.keptTokens, ['--ns-primary']);
  assertEquals(merged.keptTokens.includes('--ns-primary-hover'), false);

  const endIdx = merged.css.indexOf(MANAGED_TOKENS_END_MARKER);
  const appSection = merged.css.slice(endIdx + MANAGED_TOKENS_END_MARKER.length);
  assertEquals(appSection.includes('--ns-primary-hover'), false);
  assertStringIncludes(appSection, '--ns-primary: #2563eb;');

  // When upstream later changes --ns-primary-hover, the unpinned token updates cleanly.
  const nextUpstream = nsOneCss
    .replaceAll('--ns-primary-hover: #ac693d;', '--ns-primary-hover: #9a552a;')
    .replaceAll(
      '--ns-primary-hover: oklch(58.5% 0.105 52);',
      '--ns-primary-hover: oklch(52% 0.11 52);',
    );
  const afterNext = mergeManagedTokensCss(merged.css, nextUpstream);
  const resolved = resolveCssSchemeTokens(afterNext.css);
  assertEquals(resolved.light.nsTokens['primary-hover'], 'oklch(52% 0.11 52)');
  const afterNextApp = afterNext.css.slice(
    afterNext.css.indexOf(MANAGED_TOKENS_END_MARKER) + MANAGED_TOKENS_END_MARKER.length,
  );
  assertStringIncludes(afterNextApp, '--ns-primary: #2563eb;');
  assertEquals(afterNextApp.includes('--ns-primary-hover'), false);
});

Deno.test('preserveRebuiltTokensCss keeps brand blocks and app-owned trailing CSS and fails closed on mismatch or malformed markers', async () => {
  const studioCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/studio-utility.css', import.meta.url),
  );
  const nsOneCss = await Deno.readTextFile(
    new URL('../../registry/theme/presets/ns-one.css', import.meta.url),
  );
  const brandedStudio = generateBrandTheme({ existingCss: studioCss, primary: '#2563eb' }).css;

  // Same-preset rebuild keeps the brand block intact.
  const samePreset = preserveRebuiltTokensCss(brandedStudio, studioCss);
  assertEquals(samePreset.ok, true);
  assertEquals(samePreset.preserved, true);
  assertStringIncludes(samePreset.css!, '/* netscript:brand-theme:start */');
  assertStringIncludes(samePreset.css!, '--ns-primary: #2563eb;');

  // Managed-marker file preserves both trailing app-owned CSS and brand block.
  const withManagedAndApp =
    `${MANAGED_TOKENS_START_MARKER}\n${studioCss.trimEnd()}\n${MANAGED_TOKENS_END_MARKER}\n\n:root { --app-custom: #123456; }\n`;
  const rebuiltManaged = preserveRebuiltTokensCss(withManagedAndApp, studioCss);
  assertEquals(rebuiltManaged.ok, true);
  assertEquals(rebuiltManaged.preserved, true);
  assertStringIncludes(rebuiltManaged.css!, '--app-custom: #123456;');

  // Cross-preset rebuild with a studio brand block refuses cleanly.
  const mismatch = preserveRebuiltTokensCss(brandedStudio, nsOneCss);
  assertEquals(mismatch.ok, false);
  assertStringIncludes(mismatch.reason ?? '', 'brand block');

  // Malformed brand markers refuse cleanly.
  const malformed = preserveRebuiltTokensCss(
    `${studioCss}\n/* netscript:brand-theme:start */\n:root { --ns-primary: #2563eb; }\n`,
    studioCss,
  );
  assertEquals(malformed.ok, false);
  assertStringIncludes(malformed.reason ?? '', 'Malformed brand theme block');
});
