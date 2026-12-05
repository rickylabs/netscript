import { assert, assertEquals } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.3';
import { componentContracts } from '../../contracts.ts';
import { basicFixtures } from './utility-basic.tsx';
import { renderViolations } from './contract-render.ts';
import { contractStyleProviders } from './style-providers.ts';

// Every registered provider renders every scenario; base checks never stop at the first style.
for (const provider of contractStyleProviders) {
  for (const fixture of provider.fixtures) {
    Deno.test(`${provider.style}: ${fixture.component}/${fixture.scenario} conforms to the shared contract`, async () => {
      const contract = componentContracts.components.find((contract) =>
        contract.name === fixture.component
      );
      assert(contract?.shipped, 'fixture must name a shipped contract');
      const html = fixture.renderHtml
        ? await fixture.renderHtml()
        : render(<>{fixture.render!()}</>);
      assertEquals(renderViolations(contract, fixture, html, undefined, provider.extensions), []);
      // Base renders keep every declared structural slot or block empty.
      for (const extension of provider.extensions) {
        if (extension.component !== contract.name) continue;
        if (extension.type !== 'slot' && extension.type !== 'block') continue;
        const part = extension['maps-to'].split(/[:/]/).at(-1)!;
        assertEquals(html.includes(`data-part="${part}"`), false, extension['maps-to']);
      }
    });
  }
}

Deno.test('render contract fails when a required part or attribute is removed', () => {
  const fixture = basicFixtures.find((fixture) => fixture.component === 'button')!;
  const contract = componentContracts.components.find((contract) => contract.name === 'button')!;
  const html = render(<>{fixture.render!()}</>);
  assertEquals(renderViolations(contract, fixture, html), []);
  assert(
    renderViolations(contract, fixture, html + html).some((error) =>
      error.includes('duplicate root')
    ),
  );
  assert(
    renderViolations(contract, fixture, html.replace('data-part="label"', '')).some((error) =>
      error.includes('missing part label')
    ),
  );
  assert(
    renderViolations(contract, fixture, html.replace('data-variant="primary"', '')).some((error) =>
      error.includes('missing attribute data-variant')
    ),
  );
  assert(
    renderViolations(contract, fixture, html.replace('data-size="md"', 'data-size="unsupported"'))
      .some((error) => error.includes('invalid data-size')),
  );
});

Deno.test('every provider covers every shipped contract and excludes design-only gaps', () => {
  const expected = componentContracts.components.filter((contract) => contract.shipped).map((
    contract,
  ) => contract.name).sort();
  for (const provider of contractStyleProviders) {
    const actual = [...new Set(provider.fixtures.map((fixture) => fixture.component))].sort();
    assertEquals(actual, expected, provider.style);
    for (const fixture of provider.fixtures) {
      assert(
        Boolean(fixture.render) !== Boolean(fixture.renderHtml),
        'one real rendering backend per fixture',
      );
    }
  }
});
