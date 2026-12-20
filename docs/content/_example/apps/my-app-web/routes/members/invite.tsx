import { z } from 'zod';
import type { RuntimeFormState } from '@netscript/fresh/form';
import { Button, FormField, Input } from '@app/components/ui/mod.ts';
import { membersClient } from '@app/lib/members-client.ts';
import { definePage } from '@app/utils.ts';
import { routes } from '@app/.generated/routes.ts';

const schema = z.object({ email: z.email('Enter an email address.') });

function InviteForm({ fields: { email }, ...form }: RuntimeFormState<z.input<typeof schema>>) {
  return (
    <form {...form.formProps}>
      <input {...form.csrfInputProps} />
      <FormField name={email.id} label='Email' error={email.error ?? form.formErrors[0]}>
        <Input {...email.controlProps({ type: 'email' })} />
      </FormField>
      <Button type='submit'>Send invitation</Button>
    </form>
  );
}

export const { default: page, handler } = definePage()
  .withRoute(routes.members.invite.$route)
  .withForm('invite', InviteForm, {
    schema,
    mutate: async (input, { req }) => {
      const { client, context } = await membersClient(req);
      return client.invite(input, { context });
    },
    redirectTo: () => '/dashboard',
  })
  .build('/members/invite');
export default page;
