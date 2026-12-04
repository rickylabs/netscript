import { ChipsInput } from '../../registry/components/ui/chips-input.tsx';
import { KeyValueEditor } from '../../registry/components/ui/key-value-editor.tsx';
import { SecretField } from '../../registry/components/ui/secret-field.tsx';
import type { ContractRenderFixture } from './style-provider.ts';

export const registryFormFixtures: readonly ContractRenderFixture[] = [
  {
    component: 'chips-input',
    scenario: 'empty with helper text',
    props: ['label', 'helpText'],
    parts: ['input', 'description'],
    attributes: ['data-state'],
    render: () => <ChipsInput label='Labels' helpText='Add one or more labels' />,
  },
  {
    component: 'chips-input',
    scenario: 'invalid committed chip',
    props: ['label', 'defaultValue', 'validate'],
    parts: ['list', 'chip', 'chip-label', 'chip-remove', 'input', 'error'],
    attributes: ['data-state'],
    render: () => (
      <ChipsInput
        label='Labels'
        defaultValue={['draft']}
        validate={() => 'Invalid label'}
      />
    ),
  },
  {
    component: 'chips-input',
    scenario: 'readonly committed chip',
    props: ['label', 'value', 'readOnly'],
    parts: ['list', 'chip', 'chip-label'],
    attributes: ['data-state'],
    render: () => <ChipsInput label='Labels' value={['team']} readOnly />,
  },
  {
    component: 'secret-field',
    scenario: 'empty write-only input',
    props: ['label', 'name', 'helpText'],
    parts: ['input', 'actions', 'description'],
    attributes: ['data-state'],
    render: () => <SecretField label='Credential' name='key' helpText='Enter a new value' />,
  },
  {
    component: 'secret-field',
    scenario: 'stored value',
    props: ['label', 'hasValue', 'allowReplace', 'clearable'],
    parts: ['mask', 'actions', 'action'],
    attributes: ['data-state'],
    render: () => <SecretField label='Credential' hasValue allowReplace clearable />,
  },
  {
    component: 'secret-field',
    scenario: 'readonly with no stored value',
    props: ['label', 'readOnly', 'placeholder'],
    parts: ['placeholder'],
    attributes: ['data-state'],
    render: () => <SecretField label='Credential' readOnly placeholder='Unset' />,
  },
  {
    component: 'secret-field',
    scenario: 'invalid replacement',
    props: ['label', 'hasValue', 'error'],
    parts: ['input', 'actions', 'action', 'error'],
    attributes: ['data-state'],
    render: () => <SecretField label='Credential' hasValue error='Rejected value' />,
  },
  {
    component: 'key-value-editor',
    scenario: 'empty table',
    props: ['label'],
    parts: ['add'],
    attributes: ['data-state'],
    render: () => <KeyValueEditor label='Settings' />,
  },
  {
    component: 'key-value-editor',
    scenario: 'invalid plain row and stored secret row',
    props: ['label', 'rows', 'keyPattern'],
    parts: [
      'row',
      'key-input',
      'value-input',
      'row-error',
      'secret-value',
      'secret-status',
      'secret-mask',
      'secret-replace',
      'secret-clear',
      'secret-toggle',
      'remove',
    ],
    attributes: ['data-state', 'data-secret', 'data-secret-state'],
    render: () => (
      <KeyValueEditor
        label='Settings'
        keyPattern='^[a-z]+$'
        rows={[
          { key: 'BAD', value: 'visible' },
          { id: 'token-row', key: 'token', secret: true, hasValue: true },
        ]}
      />
    ),
  },
];
