/**
 * Legacy page-builder compatibility types for `@netscript/fresh/builders`.
 *
 * All exports in this module are deprecated for `0.2.0` removal. Use the
 * canonical `DefinePage*` types from `@netscript/fresh/builders`, form types
 * from `@netscript/fresh/form`, and route types from `@netscript/fresh/route`.
 *
 * @deprecated{removal: 0.2}
 * @module
 */

import type * as FormTypes from '../../form/runtime/types.ts';

/**
 * Legacy builder re-export of `CollectionDescriptor`.
 *
 * @deprecated{removal: 0.2} Import `CollectionDescriptor` from `'@netscript/fresh/form'`.
 */
export type CollectionDescriptor<TItem = unknown> = FormTypes.CollectionDescriptor<TItem>;

/**
 * Legacy builder re-export of `CollectionItem`.
 *
 * @deprecated{removal: 0.2} Import `CollectionItem` from `'@netscript/fresh/form'`.
 */
export type CollectionItem<TItem = unknown> = FormTypes.CollectionItem<TItem>;

/**
 * Legacy builder re-export of `CollectionKeyInputProps`.
 *
 * @deprecated{removal: 0.2} Import `CollectionKeyInputProps` from `'@netscript/fresh/form'`.
 */
export type CollectionKeyInputProps = FormTypes.CollectionKeyInputProps;

/**
 * Legacy builder re-export of `CollectionKeyMap`.
 *
 * @deprecated{removal: 0.2} Import `CollectionKeyMap` from `'@netscript/fresh/form'`.
 */
export type CollectionKeyMap = FormTypes.CollectionKeyMap;

/**
 * Legacy builder re-export of `ControlProps`.
 *
 * @deprecated{removal: 0.2} Import `ControlProps` from `'@netscript/fresh/form'`.
 */
export type ControlProps = FormTypes.ControlProps;

/**
 * Legacy builder re-export of `DescriptionProps`.
 *
 * @deprecated{removal: 0.2} Import `DescriptionProps` from `'@netscript/fresh/form'`.
 */
export type DescriptionProps = FormTypes.DescriptionProps;

/**
 * Legacy builder re-export of `ErrorFormReplyInit`.
 *
 * @deprecated{removal: 0.2} Import `ErrorFormReplyInit` from `'@netscript/fresh/form'`.
 */
export type ErrorFormReplyInit<TValues extends FormTypes.FormValues = FormTypes.FormValues> =
  FormTypes.ErrorFormReplyInit<TValues>;

/**
 * Legacy builder re-export of `ErrorProps`.
 *
 * @deprecated{removal: 0.2} Import `ErrorProps` from `'@netscript/fresh/form'`.
 */
export type ErrorProps = FormTypes.ErrorProps;

/**
 * Legacy builder re-export of `FieldConstraints`.
 *
 * @deprecated{removal: 0.2} Import `FieldConstraints` from `'@netscript/fresh/form'`.
 */
export type FieldConstraints = FormTypes.FieldConstraints;

/**
 * Legacy builder re-export of `FieldDescriptor`.
 *
 * @deprecated{removal: 0.2} Import `FieldDescriptor` from `'@netscript/fresh/form'`.
 */
export type FieldDescriptor<TValue = unknown> = FormTypes.FieldDescriptor<TValue>;

/**
 * Legacy builder re-export of `FieldDescriptorMap`.
 *
 * @deprecated{removal: 0.2} Import `FieldDescriptorMap` from `'@netscript/fresh/form'`.
 */
export type FieldDescriptorMap<TValues extends FormTypes.FormValues = FormTypes.FormValues> =
  FormTypes.FieldDescriptorMap<TValues>;

/**
 * Legacy builder re-export of `FormCsrfInputProps`.
 *
 * @deprecated{removal: 0.2} Import `FormCsrfInputProps` from `'@netscript/fresh/form'`.
 */
export type FormCsrfInputProps = FormTypes.FormCsrfInputProps;

/**
 * Legacy builder re-export of `FormElementProps`.
 *
 * @deprecated{removal: 0.2} Import `FormElementProps` from `'@netscript/fresh/form'`.
 */
export type FormElementProps = FormTypes.FormElementProps;

/**
 * Legacy builder re-export of `FormErrorMessages`.
 *
 * @deprecated{removal: 0.2} Import `FormErrorMessages` from `'@netscript/fresh/form'`.
 */
export type FormErrorMessages = FormTypes.FormErrorMessages;

/**
 * Legacy builder re-export of `FormFieldErrors`.
 *
 * @deprecated{removal: 0.2} Import `FormFieldErrors` from `'@netscript/fresh/form'`.
 */
export type FormFieldErrors<TValues extends FormTypes.FormValues = FormTypes.FormValues> =
  FormTypes.FormFieldErrors<TValues>;

/**
 * Legacy builder re-export of `FormFieldPath`.
 *
 * @deprecated{removal: 0.2} Import `FormFieldPath` from `'@netscript/fresh/form'`.
 */
export type FormFieldPath = FormTypes.FormFieldPath;

/**
 * Legacy builder re-export of `FormIntent`.
 *
 * @deprecated{removal: 0.2} Import `FormIntent` from `'@netscript/fresh/form'`.
 */
export type FormIntent = FormTypes.FormIntent;

/**
 * Legacy builder re-export of `FormIntentResult`.
 *
 * @deprecated{removal: 0.2} Import `FormIntentResult` from `'@netscript/fresh/form'`.
 */
export type FormIntentResult<TValues extends FormTypes.FormValues = FormTypes.FormValues> =
  FormTypes.FormIntentResult<TValues>;

/**
 * Legacy builder re-export of `FormReplyHelpers`.
 *
 * @deprecated{removal: 0.2} Import `FormReplyHelpers` from `'@netscript/fresh/form'`.
 */
export type FormReplyHelpers<
  TValues extends FormTypes.FormValues = FormTypes.FormValues,
  TOutput = unknown,
> = FormTypes.FormReplyHelpers<TValues, TOutput>;

/**
 * Legacy builder re-export of `FormReplyInit`.
 *
 * @deprecated{removal: 0.2} Import `FormReplyInit` from `'@netscript/fresh/form'`.
 */
export type FormReplyInit<TValues extends FormTypes.FormValues = FormTypes.FormValues> =
  FormTypes.FormReplyInit<TValues>;

/**
 * Legacy builder re-export of `FormSubmissionErrorResult`.
 *
 * @deprecated{removal: 0.2} Import `FormSubmissionErrorResult` from `'@netscript/fresh/form'`.
 */
export type FormSubmissionErrorResult<
  TValues extends FormTypes.FormValues = FormTypes.FormValues,
> = FormTypes.FormSubmissionErrorResult<TValues>;

/**
 * Legacy builder re-export of `FormSubmissionInitialResult`.
 *
 * @deprecated{removal: 0.2} Import `FormSubmissionInitialResult` from `'@netscript/fresh/form'`.
 */
export type FormSubmissionInitialResult<
  TValues extends FormTypes.FormValues = FormTypes.FormValues,
> = FormTypes.FormSubmissionInitialResult<TValues>;

/**
 * Legacy builder re-export of `FormSubmissionInvalidResult`.
 *
 * @deprecated{removal: 0.2} Import `FormSubmissionInvalidResult` from `'@netscript/fresh/form'`.
 */
export type FormSubmissionInvalidResult<
  TValues extends FormTypes.FormValues = FormTypes.FormValues,
> = FormTypes.FormSubmissionInvalidResult<TValues>;

/**
 * Legacy builder re-export of `FormSubmissionRedirectResult`.
 *
 * @deprecated{removal: 0.2} Import `FormSubmissionRedirectResult` from `'@netscript/fresh/form'`.
 */
export type FormSubmissionRedirectResult<
  TValues extends FormTypes.FormValues = FormTypes.FormValues,
> = FormTypes.FormSubmissionRedirectResult<TValues>;

/**
 * Legacy builder re-export of `FormSubmissionResult`.
 *
 * @deprecated{removal: 0.2} Import `FormSubmissionResult` from `'@netscript/fresh/form'`.
 */
export type FormSubmissionResult<
  TValues extends FormTypes.FormValues = FormTypes.FormValues,
  TOutput = unknown,
> = FormTypes.FormSubmissionResult<TValues, TOutput>;

/**
 * Legacy builder re-export of `FormSubmissionSuccessResult`.
 *
 * @deprecated{removal: 0.2} Import `FormSubmissionSuccessResult` from `'@netscript/fresh/form'`.
 */
export type FormSubmissionSuccessResult<
  TValues extends FormTypes.FormValues = FormTypes.FormValues,
  TOutput = unknown,
> = FormTypes.FormSubmissionSuccessResult<TValues, TOutput>;

/**
 * Legacy builder re-export of `FormValues`.
 *
 * @deprecated{removal: 0.2} Import `FormValues` from `'@netscript/fresh/form'`.
 */
export type FormValues = FormTypes.FormValues;

/**
 * Legacy builder re-export of `IntentButtonProps`.
 *
 * @deprecated{removal: 0.2} Import `IntentButtonProps` from `'@netscript/fresh/form'`.
 */
export type IntentButtonProps = FormTypes.IntentButtonProps;

/**
 * Legacy builder re-export of `InvalidFormReplyInit`.
 *
 * @deprecated{removal: 0.2} Import `InvalidFormReplyInit` from `'@netscript/fresh/form'`.
 */
export type InvalidFormReplyInit<TValues extends FormTypes.FormValues = FormTypes.FormValues> =
  FormTypes.InvalidFormReplyInit<TValues>;

/**
 * Legacy builder re-export of `LabelProps`.
 *
 * @deprecated{removal: 0.2} Import `LabelProps` from `'@netscript/fresh/form'`.
 */
export type LabelProps = FormTypes.LabelProps;

/**
 * Legacy builder re-export of `RedirectFormReplyInit`.
 *
 * @deprecated{removal: 0.2} Import `RedirectFormReplyInit` from `'@netscript/fresh/form'`.
 */
export type RedirectFormReplyInit<TValues extends FormTypes.FormValues = FormTypes.FormValues> =
  FormTypes.RedirectFormReplyInit<TValues>;

/**
 * Legacy builder re-export of `RuntimeFormState`.
 *
 * @deprecated{removal: 0.2} Import `RuntimeFormState` from `'@netscript/fresh/form'`.
 */
export type RuntimeFormState<TValues extends FormTypes.FormValues = FormTypes.FormValues> =
  FormTypes.RuntimeFormState<TValues>;

/**
 * Legacy builder re-export of `SuccessFormReplyInit`.
 *
 * @deprecated{removal: 0.2} Import `SuccessFormReplyInit` from `'@netscript/fresh/form'`.
 */
export type SuccessFormReplyInit<
  TValues extends FormTypes.FormValues = FormTypes.FormValues,
  TOutput = unknown,
> = FormTypes.SuccessFormReplyInit<TValues, TOutput>;

export type {
  PageCacheEntry,
  PageLayerMap,
  PageRenderable,
  PartialRouteConfig,
} from './page-compat/shared-types.ts';
export type * from './page-compat/route-types.ts';
export type {
  PageContext,
  PageDeferPolicyInput,
  PageDeferPolicyProfile,
  PageLayerConfig,
  PageLayerDelivery,
  PageLayerLoader,
  PageLayoutContext,
  PageRenderContext,
  PageRequestContext,
  PageResourceFactory,
  PageRoutePath,
  PageRouteSearch,
  PageTelemetryConfig,
  SchemaInput,
  SchemaOutput,
} from './page-compat/context-types.ts';
export type * from './page-compat/form-types.ts';
export type * from './page-compat/definition-types.ts';
export type * from './page-compat/builder-types.ts';
