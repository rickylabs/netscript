import { z } from 'zod';
import type { RuntimeFormState } from '@netscript/fresh/form';
import { definePage } from '@app/utils.ts';

const schema = z.object({ email: z.email() });

function InviteForm({ fields, formProps }: RuntimeFormState<z.input<typeof schema>>) {
  return (
    <form {...formProps}>
      <input {...fields.email.controlProps({ type: 'email' })} />
      <button type='submit'>Send invitation</button>
    </form>
  );
}

const { handler } = definePage()
  .withForm('invite', InviteForm, { schema, mutate: (input) => Promise.resolve(input) })
  .build('/invite');

// The browser sends the fields of the form and the cookie that the page has set.
const url = new URL('http://my-app/invite');
const req = new Request(url, {
  method: 'POST',
  headers: { cookie: 'ns_form_csrf=test' },
  body: new URLSearchParams({ email: 'ada@example.com' }),
});
const context = { req, url, params: {}, state: {} } as Parameters<typeof handler.POST>[0];
const result = await handler.POST(context);
console.log('data' in result ? result.data : result);
