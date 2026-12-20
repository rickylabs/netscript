import { assertEquals } from '@std/assert';
import { createFieldDescriptor } from './field-descriptors/descriptor.ts';
import type { InputHTMLAttributes } from 'preact';
import type { RuntimeFormState } from './mod.ts';

type ElementAssignableFormValues = {
  email: string;
  country: string;
  biography: string;
};

function renderControls(state: RuntimeFormState<ElementAssignableFormValues>) {
  return (
    <>
      <input {...state.fields.email.controlProps()} />
      <input {...state.fields.email.controlProps({ type: 'email' })} />
      <select {...state.fields.country.controlProps()} />
      <textarea {...state.fields.biography.controlProps()} />
      <select {...state.fields.country.controlProps({ role: 'listbox', multiple: true })} />
      <textarea {...state.fields.biography.controlProps({ rows: 4 })} />
    </>
  );
}

Deno.test('controlProps is assignable to intrinsic form controls', () => {
  if (typeof renderControls !== 'function') {
    throw new Error('Expected the intrinsic control render fixture to be defined');
  }
});

Deno.test('control props preserve per-element literals, data and accessible descriptions', () => {
  const field = createFieldDescriptor({
    formId: 'account',
    path: 'email',
    value: 'a@example.org',
    initialValue: '',
    defaultValue: undefined,
    fieldErrors: { email: ['invalid'] },
    constraints: { email: { required: true } },
    collectionKeys: {},
  });
  const input = field.controlProps({
    type: 'email',
    list: 'addresses',
    'aria-describedby': 'hint',
  });
  const invalid = field.controlProps({ type: 42 });
  const accepted: typeof invalid extends InputHTMLAttributes<HTMLInputElement> ? true : false =
    false;
  assertEquals(accepted, false);
  const type: 'email' = input.type;
  const list: 'addresses' = input.list;
  assertEquals(type, 'email');
  assertEquals(list, 'addresses');
  assertEquals(input['aria-describedby'], 'account-email-error hint');
  assertEquals(input['data-field-path'], 'email');
  assertEquals(input.required, true);
  assertEquals(input.defaultValue, 'a@example.org');
  const { role } = field.controlProps({ role: 'listbox' });
  const exact: 'listbox' = role;
  assertEquals(exact, 'listbox');
});
