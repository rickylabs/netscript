import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import {
  COMPONENT_ROOT,
  type ComponentCatalog,
  DEFAULT_PRESET,
  PREVIEW_ROOT,
} from '../../../tools/docs-site/fresh-ui/catalog.ts';
import { componentUsage } from '../../../tools/docs-site/fresh-ui/render.ts';
import type { Block, Page } from '../content/page.ts';
import {
  block,
  code,
  frontMatter,
  heading,
  inlineCode,
  link,
  paragraph,
  plain,
  table,
} from './pages.ts';

/** Use the catalog that compiled the preview, including the JSX of each example. */
export function componentPages(
  catalog: ComponentCatalog,
  baseUrl: string,
  sourceUrl: string,
): Page[] {
  const root = COMPONENT_ROOT.slice(1);
  const address = (path: string) => resolveDocsUrl(baseUrl, path);
  const section = (name: string) => block('section', [heading(2, name)]);
  const body = (text: string) => block('body', [paragraph(text)]);
  const builder = link(address('create/'), plain('Build a theme'));
  const index: Page = {
    key: root.slice(0, -1),
    file: 'packages/fresh-ui/registry.json',
    replaces: [],
    frontMatter: frontMatter(
      'reference',
      'Components',
      'Browse the Fresh UI components',
      'You want to choose a component',
      {},
    ),
    blocks: [
      block('title', [heading(1, 'Components')]),
      block('lede', [paragraph('Open a component to try it and read its props. ', builder, '.')]),
      block('body', [{
        type: 'list',
        children: catalog.components.map(({ name, symbol }) => ({
          type: 'listItem',
          children: [paragraph(link(address(root + name + '/'), plain(symbol)))],
        })),
      }]),
    ],
  };
  return [
    index,
    ...catalog.components.map((item): Page => {
      const { name, symbol, description, signatures, props, contract, source } = item;
      const preview = address(PREVIEW_ROOT.slice(1) + 'preview/') + '?component=' +
        encodeURIComponent(name) + '&theme=' + DEFAULT_PRESET;
      const blocks: Block[] = [
        block('title', [heading(1, symbol)]),
        block('lede', [paragraph(description)]),
        block('meta', [
          paragraph(
            link(address(root), plain('All components')),
            ', ',
            builder,
            ', ',
            link(sourceUrl + source, plain('Source')),
            '.',
          ),
        ]),
        { ...block('figure', [paragraph(link(preview, plain('Open the live example')))]), preview },
        ...(name.startsWith('desktop-')
          ? [body('Native actions require a desktop host. The browser disables these actions.')]
          : []),
        ...(name === 'mcp-ui-widget'
          ? [
            body(
              'This example uses a static frame. Supply the widget URL from your host in your app.',
            ),
          ]
          : []),
        ...(signatures.length
          ? [section('Signature'), code('ts', signatures.join('\n'), 'Signature')]
          : []),
        section('Install'),
        code('bash', 'netscript ui:add ' + name, 'Terminal'),
        section('Example'),
        code('tsx', componentUsage(item, catalog), 'Example'),
        section('Props'),
        props.length
          ? table(
            ['Owner', 'Prop', 'Type', 'Optional', 'Description'],
            props.map(
              (prop) => [
                [inlineCode(prop.owner)],
                [inlineCode(prop.name)],
                [inlineCode(prop.type)],
                [plain(prop.optional ? 'Yes' : 'No')],
                [plain(prop.description.replace(/\s+/g, ' '))],
              ],
            ),
          )
          : body('See the source for the native attributes this component accepts.'),
      ];
      if (contract?.keyboard.length) {
        blocks.push(
          section('Keyboard'),
          table(
            ['Key', 'Action'],
            contract.keyboard.map(({ key, action }) => [[inlineCode(key)], [plain(action)]]),
          ),
        );
      }
      const tokens = [...new Set([...(contract?.tokenRoles ?? []), ...item.cssTokens])];
      if (tokens.length) {
        blocks.push(
          section('Tokens'),
          block('body', [{
            type: 'list',
            children: tokens.map((token) => ({
              type: 'listItem',
              children: [paragraph(inlineCode(token))],
            })),
          }]),
        );
      }
      if (contract) {
        blocks.push(
          section('Accessibility'),
          block('body', [paragraph(
            contract.apg.startsWith('https:')
              ? link(contract.apg, plain('WAI-ARIA guidance'))
              : contract.apg,
          )]),
          ...contract.notes.map(body),
        );
      }
      return {
        key: root + name,
        file: source,
        replaces: [],
        frontMatter: frontMatter(
          'reference',
          symbol,
          'Try ' + symbol + ' and look up its props',
          'You use Fresh UI',
          {},
        ),
        blocks,
      };
    }),
  ];
}
