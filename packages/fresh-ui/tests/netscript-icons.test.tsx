import { assertEquals, assertStringIncludes } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.4';
import { Icon, ICON_PATHS, type IconName, IconProvider } from '../primitives.tsx';
import { NETSCRIPT_ICONS, NETSCRIPT_MARKS } from '../registry/lib/netscript-icons.ts';

// Package-local reference snapshot of the approved NetScript icon and mark designs
// (see ./fixtures/design-system/PROVENANCE.txt).
const DESIGN = new URL('./fixtures/design-system/', import.meta.url);

function design<T>(file: string): Record<string, T> {
  return JSON.parse(Deno.readTextFileSync(new URL(file, DESIGN)));
}

function attributes(html: string, name: string): string[] {
  return [...html.matchAll(new RegExp(`\\s${name}="([^"]*)"`, 'g'))].map((match) => match[1]);
}

Deno.test('the NetScript icons have the shapes of the design', () => {
  const icons = design<string>('icons.json');
  assertEquals(Object.keys(icons).length, 96);
  for (const [name, path] of Object.entries(icons)) {
    const html = render(<Icon name={name as IconName} iconSet={NETSCRIPT_ICONS} />);
    assertEquals(attributes(html, 'd'), [path], name);
    assertEquals(attributes(html, 'viewBox'), ['0 0 24 24']);
    assertEquals(attributes(html, 'stroke-linejoin'), ['miter']);
    assertEquals(attributes(html, 'stroke-linecap'), ['butt']);
  }
});

Deno.test('the NetScript icons answer to every built-in name with square joints', () => {
  for (const name of Object.keys(ICON_PATHS)) {
    const html = render(
      <IconProvider iconSet={NETSCRIPT_ICONS}>
        <Icon name={name as IconName} />
      </IconProvider>,
    );
    assertEquals(attributes(html, 'stroke-linejoin'), ['miter'], name);
    assertEquals(attributes(html, 'stroke-linecap'), ['butt'], name);
  }
});

Deno.test('a NetScript mark draws its two sides below the face', () => {
  const marks = design<[string, string, string]>('marks.json');
  assertEquals(Object.keys(marks).length, 24);
  for (const [name, [face, left, bottom]] of Object.entries(marks)) {
    const html = render(<Icon name={name as IconName} iconSet={NETSCRIPT_MARKS} size={32} />);
    const sides = [
      [left, 'var(--ns-mark-left, var(--ns-depth-left-quiet))'],
      [bottom, 'var(--ns-mark-bottom, var(--ns-depth-bottom-quiet))'],
      [face, 'currentColor'],
    ].filter(([path]) => path !== '');
    assertEquals(attributes(html, 'd'), sides.map(([path]) => path), name);
    // The first fill belongs to the root element.
    assertEquals(attributes(html, 'fill').slice(1), sides.map(([, fill]) => fill), name);
    assertStringIncludes(html, 'viewBox="0 0 32 32"');
    // Without it, the root element cuts the sides of a mark that reach its edge.
    assertEquals(attributes(html, 'overflow'), ['visible'], name);
  }
});
