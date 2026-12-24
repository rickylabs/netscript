import { escapeHtml } from '../../../docs/site/_plugins/escape-html.ts';
import {
  COMPONENT_ROOT,
  type ComponentCatalog,
  type ComponentPage,
  DEFAULT_PRESET,
  PREVIEW_ROOT,
} from './catalog.ts';
import { groupComponents } from './component-groups.ts';
import { COMPONENT_GUIDES } from './component-guides.ts';

export interface ReferencePage {
  url: string;
  title: string;
  layout: string;
  content: string;
  order: number;
  edit_source: string;
}

const e = escapeHtml;
const code = (value: string): string => `<code>${e(value)}</code>`;
const fence = (value: string, language: string): string =>
  `<pre><code class="language-${language}">${e(value)}</code></pre>`;
const slug = (title: string): string => title.toLowerCase().replaceAll(' ', '-');
const heading = (title: string, id = slug(title)): string => `<h2 id="${id}">${title}</h2>`;
const sourceUrl = (page: ComponentPage): string =>
  `https://github.com/rickylabs/netscript/blob/main/${page.source}`;
/** The first sentence of a description. */
const firstSentence = (text: string): string => text.match(/^.*?[.!?](?= [A-Z]|$)/)?.[0] ?? text;
/** Stylesheet and script of every page with a live preview. */
export const previewAssets = (script: 'builder' | 'reference'): string =>
  `<link rel="stylesheet" href="${PREVIEW_ROOT}docs.css"><script type="module" src="${PREVIEW_ROOT}js/${script}.js"></script>`;

function preview(name: string): string {
  return `<p><a href="${PREVIEW_ROOT}preview/?component=${
    e(name)
  }&amp;theme=${DEFAULT_PRESET}">Open live ${
    e(name)
  } preview</a></p><iframe class="ns-component-preview" title="Live ${
    e(name)
  } preview" data-component-preview data-component="${
    e(name)
  }" data-preview-url="${PREVIEW_ROOT}preview/" src="${PREVIEW_ROOT}preview/?component=${
    e(name)
  }&amp;theme=${DEFAULT_PRESET}"></iframe>`;
}

/** Keys of a contract, `Enter/Space` for example, as one sign each. */
const keys = (value: string): string =>
  value.split(/\s*\/\s*/).map((key) => `<kbd>${e(key)}</kbd>`).join(' ');

function table(heads: readonly string[], rows: readonly (readonly string[])[], caption = '') {
  const label = caption || heads.join(' and ');
  return `<div class="ns-api-table-wrap" tabindex="0" role="region" aria-label="${e(label)}">` +
    '<table class="ns-api-table" data-variant="object">' +
    (caption ? `<caption>${code(caption)}</caption>` : '') +
    `<thead><tr>${heads.map((head) => `<th scope="col">${head}</th>`).join('')}</tr></thead>` +
    `<tbody>${
      rows.map(([name, text]) =>
        `<tr><td class="ns-api-table__identity">${name}</td><td class="ns-api-table__desc">${text}</td></tr>`
      ).join('')
    }</tbody></table></div>`;
}

/** One table for each interface. The type stands beside the name where no prop has a description. */
function propTables(page: ComponentPage): string {
  // A prop of the type `never` belongs to another form of the same component.
  const all = page.props.filter((prop) => prop.type !== 'never');
  if (!all.length) {
    return `<p>${e(page.symbol)} takes the props of the parts it is made of. The <a href="${
      sourceUrl(page)
    }">source</a> lists them.</p>`;
  }
  const owners = Map.groupBy(all, (prop) => prop.owner);
  return [...owners].map(([owner, props]) => {
    const described = props.some((prop) => prop.description);
    const type = (value: string) => `<code class="ns-api-table__type">${e(value)}</code>`;
    return table(
      ['Name', described ? 'Description' : 'Type'],
      props.map((prop) => {
        const name = `<code class="ns-api-table__name">${e(prop.name)}</code>` +
          (prop.optional ? '' : ' <span class="ns-api-table__required">required</span>');
        return described ? [name + type(prop.type), e(prop.description)] : [name, type(prop.type)];
      }),
      owners.size > 1 ? owner : '',
    );
  }).join('');
}

/** The accessibility pattern of a contract, as a sentence. */
function pattern(apg: string): string {
  const guide = apg.match(/^https:.*\/patterns\/([\w-]+)\/$/)?.[1];
  if (guide) {
    return `It follows the <a href="${e(apg)}">WAI-ARIA pattern for ${
      e(guide.replaceAll('-', ' '))
    }</a>.`;
  }
  return apg.startsWith('noninteractive')
    ? 'It shows content and takes no focus itself. Links and buttons inside it keep their own.'
    : `For assistive technology it is this: ${e(apg)}.`;
}

/** The complete example shown beside the live component. */
export function componentUsage(page: ComponentPage, catalog: ComponentCatalog): string {
  const context =
    `const [value, setValue] = useState('standard');\nconst [open, setOpen] = useState(false);\nconst [notice, report] = useState('');\n`;
  const imports = catalog.components.filter((candidate) =>
    new RegExp(`<${candidate.symbol}(?:[.\\s/>])`).test(page.example)
  ).map((p) => p.importStatement).filter(Boolean).join('\n');
  return `import { useState } from 'preact/hooks';\n${imports}\n\nexport function Example() {\n${
    context.split('\n').filter(Boolean).map((line) => `  ${line}`).join('\n')
  }\n  return (<><div>${page.example}</div><p role="status">{notice}</p></>);\n}`;
}

function componentContent(page: ComponentPage, catalog: ComponentCatalog): string {
  const contract = page.contract;
  const usage = componentUsage(page, catalog);
  const guide = COMPONENT_GUIDES[page.name];
  const keyboard = contract?.keyboard.map(({ key, action }) => [key, action] as const) ??
    guide?.keyboard ?? [];
  return previewAssets('reference') +
    `<h1 id="${slug(page.name)}">${e(page.symbol)}</h1><p>${e(page.description)}</p>` +
    `<p>Try it in the <a href="/create/">theme builder</a>, or read the <a href="${
      sourceUrl(page)
    }">source of ${e(page.symbol)}</a>.</p>` +
    heading('Live preview') + preview(page.name) +
    (page.name.startsWith('desktop-')
      ? '<p>In a desktop app, its actions reach the operating system.</p>'
      : '') +
    (page.name === 'mcp-ui-widget'
      ? '<p>In your app, the widget comes from your MCP host.</p>'
      : '') +
    heading('Install') + fence(`netscript ui:add ${page.name}`, 'bash') +
    heading('Usage and examples') +
    '<p>The preview runs this code. The imports point to the copies in your app.</p>' +
    fence(usage, 'tsx') +
    (guide?.sections ?? '') +
    heading('Props') + propTables(page) +
    (page.signatures.length ? fence(page.signatures.join('\n'), 'typescript') : '') +
    heading('Keyboard') +
    (keyboard.length
      ? table(['Key', 'Action'], keyboard.map(([key, action]) => [keys(key), e(action)]))
      : `<p>${
        contract
          ? `${e(page.symbol)} shows content and has no keys of its own.`
          : `The controls in ${e(page.symbol)} have the keys of the browser.`
      }</p>`) +
    heading('Tokens') +
    (contract ? `<p>Roles of the theme: ${contract.tokenRoles.map(code).join(', ')}.</p>` : '') +
    (page.cssTokens.length
      ? `<p>CSS variables: ${page.cssTokens.map(code).join(', ')}.</p>`
      : `<p>The parts of ${e(page.symbol)} bring their own CSS variables.</p>`) +
    heading('Accessibility', 'contract-and-compatibility') +
    `<p>${
      contract
        ? pattern(contract.apg)
        : guide?.accessibility ?? 'It is made of native HTML, which assistive technology knows.'
    }</p>`;
}

/** All references are discovered from the catalog; no manual component page inventory. */
export function referencePages(catalog: ComponentCatalog): ReferencePage[] {
  const pages: ReferencePage[] = [{
    url: COMPONENT_ROOT,
    title: 'Components',
    layout: 'layouts/base.vto',
    order: 3,
    edit_source: '/design-system/components.page.ts',
    content:
      `<h1 id="components">Components</h1><p>${catalog.components.length} components for Fresh, each shown live with its props, its keys and its tokens. ${
        code('netscript ui:add')
      } copies one into your app, and the copy is yours to change.</p><p>The <a href="/create/">theme builder</a> shows them together in every theme.</p>` +
      groupComponents(catalog.components).map((group) =>
        heading(group.title) + '<ul class="ns-index">' +
        group.items.map((page) =>
          `<li><a href="${COMPONENT_ROOT}${page.name}/">${e(page.symbol)}</a> <span>${
            e(firstSentence(page.description))
          }</span></li>`
        ).join('') + '</ul>'
      ).join(''),
  }];
  for (const page of catalog.components) {
    pages.push({
      url: `${COMPONENT_ROOT}${page.name}/`,
      title: page.symbol,
      layout: 'layouts/base.vto',
      order: 0,
      edit_source: '/design-system/components.page.ts',
      content: componentContent(page, catalog),
    });
  }
  return pages;
}
