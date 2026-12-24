/** Draws the page of the theme builder in its first state. The site build runs this file. */
import { renderToString } from 'preact-render-to-string';
import type { ComponentCatalog } from '../catalog.ts';
import { CLI, PAGE } from './facts.ts';
import { pageFacts, settingFacts } from './facts-build.ts';
import { firstPaint } from './first-paint.ts';
import { Page } from './page.tsx';
import { Footer, Header, NoScript } from './shell.tsx';
import { setup, state } from './state.ts';

const [catalogFile, output] = Deno.args;
const catalog: ComponentCatalog = JSON.parse(await Deno.readTextFile(catalogFile));
const facts = pageFacts(catalog, CLI);
setup(facts);
const { code } = state.settled;
// The end of a script element cannot stand inside of its data.
const data = JSON.stringify(facts).replaceAll('<', '\\u003c');
const page = renderToString(<Page />);
await Deno.mkdir(output, { recursive: true });
await Deno.writeTextFile(
  `${output}/page.html`,
  `<script>${firstPaint(code)}</script>` + renderToString(<Header />) +
    renderToString(<NoScript cli={CLI} code={code} />) +
    `<div id="${PAGE.app}">${page}</div>` + renderToString(<Footer />) +
    `<script type="application/json" id="${PAGE.facts}">${data}</script>`,
);
await Deno.writeTextFile(`${output}/settings.json`, JSON.stringify(settingFacts(catalog)));
