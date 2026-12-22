import { assert, assertEquals, assertMatch, assertStringIncludes } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.4';
import { getInputProps } from '../../../../registry/components/ui/control-props.ts';
import { Checkbox } from '../../../../registry/components/ui/checkbox.tsx';
import { FormField } from '../../../../registry/components/ui/form-field.tsx';
import { Input } from '../../../../registry/components/ui/input.tsx';
import { InputGroup } from '../../../../registry/components/ui/input-group.tsx';
import { InputOTP } from '../../../../registry/components/ui/input-otp.tsx';
import { PromptInput } from '../../../../registry/components/ui/prompt-input.tsx';
import { Questionnaire } from '../../../../registry/components/ui/questionnaire.tsx';
import { RadioGroup } from '../../../../registry/components/ui/radio-group.tsx';
import { Search } from '../../../../registry/components/ui/search.tsx';
import { Select } from '../../../../registry/components/ui/select.tsx';
import { Switch } from '../../../../registry/components/ui/switch.tsx';
import { Textarea } from '../../../../registry/components/ui/textarea.tsx';

type MustBeNever<T extends never> = T;
type _InputType = MustBeNever<Extract<{ type: number }, Parameters<typeof Input>[0]>>;
type _OtpOwnsType = MustBeNever<Extract<'type' | 'role', keyof Parameters<typeof InputOTP>[0]>>;
type _SearchButton = MustBeNever<Extract<'type' | 'role', keyof Parameters<typeof Search>[0]>>;
type _FormProps = MustBeNever<
  Extract<
    'checked' | 'role',
    keyof Parameters<typeof PromptInput>[0] | keyof Parameters<typeof Questionnaire>[0]
  >
>;
type _NativeFieldsets = MustBeNever<
  Extract<'role', keyof Parameters<typeof InputGroup>[0] | keyof Parameters<typeof RadioGroup>[0]>
>;

Deno.test('Input preserves native type, list and role combinations and defaults only absent types', () => {
  const source: Parameters<typeof getInputProps>[0] = {
    controlProps(overrides) {
      return { name: 'count', required: true, ...overrides };
    },
  };
  const html = render(
    <div>
      <FormField name='city' label='City'>
        <Input id='city' list='cities' role='combobox' form='address' error data-track='city' />
      </FormField>
      <Input type='search' role='searchbox' placeholder='Search' />
      <Input
        type='checkbox'
        role='switch'
        defaultChecked
        onChange={(e) => e.currentTarget.checkValidity()}
      />
      <Input {...getInputProps(source, { type: 'number', min: 1 })} />
      <Input {...getInputProps(source)} />
    </div>,
  );
  assertMatch(html, /<label\b[^>]* for="city"/);
  const tags = html.match(/<input\b[^>]*>/g) ?? [];
  assertEquals(tags.length, 5);
  const [city = '', search = '', toggle = '', count = '', fallback = ''] = tags;
  for (
    const attribute of [
      'id="city"',
      'form="address"',
      'type="text"',
      'list="cities"',
      'role="combobox"',
      'data-track="city"',
      'data-invalid="true"',
    ]
  ) {
    assertStringIncludes(city, attribute);
  }
  assertStringIncludes(search, 'type="search"');
  assertStringIncludes(search, 'role="searchbox"');
  assertStringIncludes(toggle, 'type="checkbox"');
  assertStringIncludes(toggle, 'role="switch"');
  assertMatch(toggle, / checked\b/);
  assertStringIncludes(count, 'name="count"');
  assertStringIncludes(count, 'type="number"');
  assertStringIncludes(count, 'min="1"');
  assertMatch(count, / required\b/);
  assertStringIncludes(fallback, 'type="text"');
});

Deno.test('InputGroup and RadioGroup preserve fieldset, OTP and named radio semantics', () => {
  const html = render(
    <form id='access'>
      <InputGroup
        state='disabled'
        form='access'
        control={<InputOTP label='Access code' length={4} name='code' defaultValue='0x1234' />}
      />
      <RadioGroup
        legend='Delivery'
        required
        name='via'
        defaultValue='mail'
        options={[{ value: 'mail', label: 'Email' }, { value: 'text', label: 'Text' }]}
      />
    </form>,
  );
  assertMatch(html, /<fieldset\b(?=[^>]* form="access")[^>]* disabled\b/);
  const otp = html.match(/<input\b[^>]* name="code"[^>]*>/)?.[0] ?? '';
  assertStringIncludes(otp, 'type="text"');
  assertStringIncludes(otp, 'aria-label="Access code"');
  assertStringIncludes(otp, 'value="0123"');
  assertMatch(otp, /autocomplete="one-time-code"/i);
  assertStringIncludes(html, '<legend>Delivery</legend>');
  const radios = html.match(/<input\b[^>]* type="radio"[^>]*>/g) ?? [];
  assertEquals(radios.length, 2);
  for (const tag of radios) {
    assertStringIncludes(tag, 'name="via"');
    assertMatch(tag, / required\b/);
  }
  assertEquals(radios.filter((tag) => / checked\b/.test(tag)).length, 1);
  assertMatch(radios[0] ?? '', / checked\b/);
});

Deno.test('native forms retain destinations and the search trigger never submits the form', () => {
  const html = render(
    <Questionnaire
      id='checkout'
      title='Delivery'
      action='/answer'
      method='post'
      onSubmit={(e) => e.currentTarget.checkValidity()}
      actions={<Search form='checkout' disabled />}
    />,
  );
  assertMatch(html, /^<form\b(?=[^>]* action="\/answer")[^>]* method="post"/);
  const id = html.match(/aria-labelledby="([^"]+)"/)?.[1];
  assert(id);
  assertStringIncludes(html, 'id="' + id + '"');
  assertMatch(html, /<button\b(?=[^>]* type="button")(?=[^>]* form="checkout")[^>]* disabled\b/);
  const prompt = render(<PromptInput action='/send' method='post' onSubmit={() => {}} />);
  assertMatch(prompt, /^<form\b(?=[^>]* action="\/send")[^>]* method="post"/);
});

Deno.test('a control with an error is invalid for screen readers', () => {
  const controls = (error: boolean) => [
    <Input key='input' error={error} />,
    <Textarea key='textarea' error={error} />,
    <Select key='select' options={[]} error={error} />,
    <Checkbox key='checkbox' error={error}>Gift wrap</Checkbox>,
    <Switch key='switch' error={error}>Reminders</Switch>,
  ];
  const native = /<(?:input|textarea|select)\b[^>]* aria-invalid="true"/;
  for (const control of controls(true)) assertMatch(render(control), native);
  for (const control of controls(false)) assert(!render(control).includes('aria-invalid'));
});
