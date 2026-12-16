import { assert, assertEquals, assertMatch, assertStringIncludes } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.3';
import { AlertDialog } from '../../../../registry/components/ui/alert-dialog.tsx';
import { Alert } from '../../../../registry/components/ui/alert.tsx';
import { Button } from '../../../../registry/components/ui/button.tsx';
import { ButtonGroup } from '../../../../registry/components/ui/button-group.tsx';
import { CitationChip } from '../../../../registry/components/ui/citation-chip.tsx';

type ButtonProps = Parameters<typeof Button>[0];
type InvalidAction =
  | { type: 'link'; children: string }
  | { type: 'submit'; href: string; children: string }
  | { type: 'reset'; clientNav: boolean; children: string };
type MustBeNever<T extends never> = T;
type _InvalidActionsRejected = MustBeNever<Extract<InvalidAction, ButtonProps>>;
type _LinkOwnsRole = MustBeNever<Extract<'role', keyof Extract<ButtonProps, { type: 'link' }>>>;
type _CitationButton = MustBeNever<
  Extract<'type' | 'role', keyof Parameters<typeof CitationChip>[0]>
>;

Deno.test('grouped buttons retain native form attributes and links retain navigation attributes', () => {
  const markup = render(
    <ButtonGroup aria-label='Record actions'>
      <Button type='submit' name='intent' value='save' form='editor' formNoValidate>
        Save
      </Button>
      <Button type='link' href='/records' target='_blank' rel='noopener'>View</Button>
      <CitationChip index={3} source='Notes' disabled />
    </ButtonGroup>,
  );
  assertMatch(markup, /^<div\b[^>]* role="group"/);
  const submit = markup.match(/<button\b[^>]*>/)?.[0] ?? '';
  assertStringIncludes(submit, 'type="submit"');
  assertStringIncludes(submit, 'name="intent"');
  assertStringIncludes(submit, 'value="save"');
  assertStringIncludes(submit, 'form="editor"');
  assertMatch(submit, / formnovalidate\b/i);
  const link = markup.match(/<a\b[^>]*>/)?.[0] ?? '';
  assertStringIncludes(link, 'href="/records"');
  assertStringIncludes(link, 'target="_blank"');
  assertStringIncludes(link, 'rel="noopener"');
  assertMatch(link, / f-client-nav\b/);
  assert(!/ (role|type|disabled)=/.test(link));
  assertMatch(
    markup,
    /<button\b(?=[^>]* disabled\b)(?=[^>]* type="button")[^>]*aria-label="Source 3: Notes"/,
  );
});

Deno.test('disabled and loading links have no destination and opt-out stays explicit', () => {
  for (const state of [{ disabled: true }, { loading: true }]) {
    const html = render(<Button type='link' href='/edit' {...state}>Edit</Button>);
    assertMatch(html, /^<a\b[^>]* aria-disabled="true"/);
    assert(!html.includes(' href='));
    assertEquals(html.includes('aria-busy="true"'), 'loading' in state);
  }
  const link = Button({ type: 'link', href: '/edit', clientNav: false, children: 'Edit' });
  assertEquals(Reflect.get(link.props, 'f-client-nav'), false);
});

Deno.test('feedback banners and destructive confirmations keep distinct accessible roles', () => {
  assertMatch(render(<Alert>Saved</Alert>), /^<div\b[^>]* role="status"/);
  assertMatch(render(<Alert variant='warning'>Retry</Alert>), /^<div\b[^>]* role="alert"/);
  const markup = render(
    <AlertDialog
      open
      pending
      triggerLabel='Delete'
      title='Confirm'
      description='Permanent'
      actionLabel='Delete now'
    />,
  );
  const dialog = markup.match(/<dialog\b[^>]*>/)?.[0] ?? '';
  assertStringIncludes(dialog, 'role="alertdialog"');
  assertStringIncludes(dialog, 'aria-modal="true"');
  for (const attr of ['aria-labelledby', 'aria-describedby']) {
    const id = dialog.match(new RegExp(attr + '="([^"]+)"'))?.[1];
    assert(id);
    assertStringIncludes(markup, 'id="' + id + '"');
  }
  assertMatch(markup, /<button\b(?=[^>]* data-part="cancel")[^>]* autofocus\b/i);
  assertMatch(markup, /<button\b(?=[^>]* data-part="action")[^>]* aria-busy="true"/);
});
