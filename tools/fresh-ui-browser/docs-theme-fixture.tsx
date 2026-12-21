import { hydrate } from 'preact';
import { render } from 'preact-render-to-string';
import { Dialog, enhanceStaticUi, Sheet, Tabs } from '@netscript/fresh-ui/interactive';
import { SidebarShell } from '../../packages/fresh-ui/registry/components/ui/sidebar-shell.tsx';
import SidebarToggle from '../../packages/fresh-ui/registry/islands/SidebarToggle.tsx';
import { Alert } from '../../packages/fresh-ui/registry/components/ui/alert.tsx';
import { Button } from '../../packages/fresh-ui/registry/components/ui/button.tsx';
import { Breadcrumb } from '../../packages/fresh-ui/registry/components/ui/breadcrumb.tsx';
import { Card } from '../../packages/fresh-ui/registry/components/ui/card.tsx';
import { CodeBlock } from '../../packages/fresh-ui/registry/components/ui/code-block.tsx';
import { CommandPalette } from '../../packages/fresh-ui/registry/components/ui/command-palette.tsx';
import { FileTree } from '../../packages/fresh-ui/registry/components/ui/file-tree.tsx';
import { Input } from '../../packages/fresh-ui/registry/components/ui/input.tsx';
import { Kbd } from '../../packages/fresh-ui/registry/components/ui/kbd.tsx';

const palette = (
  <CommandPalette
    scrim={false}
    filter={(_, group) => group.id !== 'hidden'}
    groups={[
      {
        id: 'guides',
        items: [{ id: 'app', label: 'Create an app', href: '#app' }, {
          id: 'api',
          label: 'API reference',
          href: '#api',
        }],
      },
      { id: 'hidden', items: [{ id: 'extra', label: 'Hidden result' }] },
    ]}
  />
);
const toggle = <SidebarToggle />;
const long = 'createWorkspaceWithCustomSettingsAndNavigation'.repeat(2);
const page = (
  <SidebarShell
    layout='docs'
    pathname='/api'
    brand='NetScript'
    topbarStart={<div id='toggle'>{toggle}</div>}
    navigation={[{
      label: 'Learn',
      collapsible: true,
      defaultOpen: false,
      items: [
        {
          label: 'Guides',
          children: [{ label: 'Apps', children: [{ label: 'API reference', href: '/api' }] }],
        },
        { label: 'Other', children: [{ label: 'CLI', href: '/cli' }] },
      ],
    }]}
  >
    <div id='static'>
      <Breadcrumb
        items={[{ label: 'Home', href: '/' }, { label: long, href: '/guide' }, { label: long }]}
      />
      <Card>
        <Card.Header>
          <Card.Title>Install</Card.Title>
        </Card.Header>
        <Card.Body>
          <Button>Start</Button> <Button disabled>Unavailable</Button> <Kbd>Ctrl</Kbd>
          <Input error aria-label='Project' />
        </Card.Body>
      </Card>
      <Alert variant='info'>A route handles a request.</Alert>
      <Alert variant='warning' emphasis='strong'>Save your changes.</Alert>
      <FileTree
        items={[{
          id: 'a',
          type: 'folder',
          name: 'apps',
          defaultOpen: true,
          icon: '+',
          openIcon: '−',
          children: [
            {
              id: 'b',
              type: 'folder',
              name: 'docs',
              children: [{ id: 'file', type: 'file', name: long + '.ts', icon: 'TS' }],
            },
          ],
        }]}
      />
      <Tabs.Root defaultValue='one' activationMode='manual' loop={false}>
        <Tabs.List aria-label='Example'>
          <Tabs.Trigger value='one'>One</Tabs.Trigger>
          <Tabs.Trigger value='two'>Two</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value='one'>First</Tabs.Content>
        <Tabs.Content value='two'>Second</Tabs.Content>
      </Tabs.Root>
      <CodeBlock
        tabs={[
          {
            value: 'a',
            label: 'API',
            lines: [{
              text: 'App',
              content: <CodeBlock.Token type='type' typeCard='app'>App</CodeBlock.Token>,
            }],
          },
          { value: 'b', label: 'CLI', code: 'deno task dev', lang: 'bash' },
        ]}
      />
      <Sheet.Disclosure label='Contents' side='bottom'>
        <a href='#api'>API</a>
      </Sheet.Disclosure>
      <Dialog.Disclosure label='About'>
        <button type='button'>Read</button>
      </Dialog.Disclosure>
    </div>
    <div id='search'>{palette}</div>
  </SidebarShell>
);
if (typeof document === 'undefined') {
  console.log(render(page));
} else {
  hydrate(toggle, document.querySelector('#toggle')!);
  hydrate(palette, document.querySelector('#search')!);
  enhanceStaticUi(document.querySelector('#static')!, {
    onTypeCard(id, anchor, event) {
      anchor.dataset.shown = id + '-' + event.type;
    },
  });
}
