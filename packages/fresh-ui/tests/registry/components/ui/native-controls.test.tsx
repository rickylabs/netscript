import { assert, assertEquals, assertMatch, assertStringIncludes } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.3';
import { Checkbox, type CheckboxProps } from '../../../../registry/components/ui/checkbox.tsx';
import {
  getInputProps,
  getSelectProps,
  getTextareaProps,
} from '../../../../registry/components/ui/control-props.ts';
import { DatePicker } from '../../../../registry/components/ui/date-picker.tsx';
import { Dropzone, type DropzoneProps } from '../../../../registry/components/ui/dropzone.tsx';
import { FilterForm } from '../../../../registry/components/ui/filter-form.tsx';

type MustBeNever<T extends never> = T;
type _NativeCheckbox = MustBeNever<Extract<'role' | 'type', keyof CheckboxProps>>;
type _NativeLabel = MustBeNever<Extract<'role', keyof DropzoneProps>>;
type _FormAttributes = MustBeNever<
  Extract<'checked' | 'minLength' | 'role', keyof Parameters<typeof FilterForm>[0]>
>;
type _NoRoleInDescriptor = MustBeNever<Extract<'role', keyof ReturnType<typeof getInputProps>>>;

Deno.test('descriptor props spread onto native controls with and without a type override', () => {
  const field: Parameters<typeof getInputProps>[0] = {
    controlProps(overrides) {
      return { form: 'profile', required: true, 'aria-describedby': 'help', ...overrides };
    },
  };
  const markup = render(
    <div>
      <input {...getInputProps(field)} />
      <input {...getInputProps(field, { type: 'email', name: 'address', autocomplete: 'email' })} />
      <input {...getInputProps(field, { type: 'number', min: 0, max: 9, step: 1 })} />
      <select {...getSelectProps(field, { name: 'group', multiple: true })} />
      <textarea {...getTextareaProps(field, { name: 'note', rows: 4, cols: 30 })} />
    </div>,
  );
  const controls = markup.match(/<(?:input|select|textarea)\b[^>]*>/g) ?? [];
  assertEquals(controls.length, 5);
  for (const tag of controls) {
    assertStringIncludes(tag, 'form="profile"');
    assertStringIncludes(tag, 'aria-describedby="help"');
    assertMatch(tag, / required\b/);
  }
  assert(!controls[0]?.includes(' type='));
  assertMatch(
    markup,
    /<input\b(?=[^>]* name="address")(?=[^>]* autocomplete="email")[^>]* type="email"/,
  );
  assertMatch(
    markup,
    /<input\b(?=[^>]* type="number")(?=[^>]* min="0")(?=[^>]* max="9")[^>]* step="1"/,
  );
  assertMatch(markup, /<select\b[^>]* multiple\b/);
  assertMatch(markup, /<textarea\b(?=[^>]* rows="4")[^>]* cols="30"/);
});

Deno.test('FilterForm forwards native fields and events without changing its checkbox and dropzone', () => {
  const onSubmit: NonNullable<Parameters<typeof FilterForm>[0]['onSubmit']> = (event) =>
    event.currentTarget.checkValidity();
  const root = FilterForm({ children: 'Results', onSubmit });
  assert('onSubmit' in root.props && root.props.onSubmit === onSubmit);
  const markup = render(
    <FilterForm
      id='results'
      action='/reports'
      method='get'
      f-client-nav
      noValidate
      onSubmit={onSubmit}
    >
      <FilterForm.Body>
        <Checkbox
          form='results'
          name='archived'
          value='yes'
          checked
          onChange={(event) => event.currentTarget.checkValidity()}
        >
          Show archived
        </Checkbox>
        <Dropzone id='upload' form='results' accept='.csv' multiple />
      </FilterForm.Body>
    </FilterForm>,
  );
  const form = markup.match(/^<form\b[^>]*>/)?.[0] ?? '';
  assertStringIncludes(form, 'action="/reports"');
  assertStringIncludes(form, 'method="get"');
  assertMatch(form, / novalidate\b/i);
  assertMatch(form, / f-client-nav\b/);
  const checkbox = markup.match(/<input\b[^>]*type="checkbox"[^>]*>/)?.[0] ?? '';
  assertStringIncludes(checkbox, 'name="archived"');
  assertStringIncludes(checkbox, 'value="yes"');
  assertStringIncludes(checkbox, 'form="results"');
  assertMatch(checkbox, / checked\b/);
  assert(!checkbox.includes(' role='));
  assertMatch(markup, /<label\b(?=[^>]* id="upload")[^>]* form="results"/);
  assertMatch(markup, /<input\b(?=[^>]* type="file")(?=[^>]* accept="\.csv")[^>]* multiple\b/);
});

Deno.test('DatePicker preserves the selected range and disabled form state', () => {
  const html = render(
    <DatePicker
      label='Range'
      name='range'
      mode='range'
      disabled
      defaultMonth='2026-04'
      defaultValue={['2026-04-01', '2026-04-02']}
    />,
  );
  const hidden = html.match(/<input\b[^>]* type="hidden"[^>]*>/)?.[0] ?? '';
  assertStringIncludes(hidden, 'name="range"');
  assertStringIncludes(hidden, 'value="2026-04-01/2026-04-02"');
  assertMatch(hidden, / disabled\b/);
  assertMatch(html, /<button\b[^>]* disabled\b/);
});
