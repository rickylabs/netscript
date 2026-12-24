---
rfc: 0000
title: A2UI inference formats
status: Draft
authors: ['@rickylabs']
created: 2026-12-24
tracking-issue: to be opened with the pull request
target-milestone: AI & MCP Stack
---

# A2UI inference formats

## Summary

An inference format is the notation in which a model writes a screen. A compiler turns it into the
A2UI v1.0 messages that a renderer reads. NetScript has two formats today, Express and Direct JSON,
and their contract is closed to others. This RFC opens the contract, corrects Express against the
current A2UI v1.0 schema, and adds two formats: a decision format for screens that the app already
knows, and an experimental Elemental format that follows an upstream proposal. It also connects the
formats to the agent loop and to the chat route of `plugins/ai`, where a client that does not
negotiate A2UI receives plain text. RFC 0014 stays the reference for the protocol core, macros and
renderers.

## Motivation

| Gap in the current code                                                                                                                                                      | Effect                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `A2uiInferenceFormatName` is `'express' \| 'direct-json'`, and `openA2uiStream` branches on `format.name === 'express'`                                                      | An app cannot supply a format without a type error, and only Express detects a cut untagged answer         |
| `compileExpress` writes a function action as `{ "@call": … }`. The schema and `dispatchA2uiAction` in `@netscript/fresh-ui` require `{ functionCall: { "@call": … } }`        | `Button(label, openUrl("…"))` compiles and then does nothing                                               |
| `compileExpress` writes `checks`. The schema key is `@checks`                                                                                                                | Our renderer reads both. Another v1.0 renderer rejects the component                                       |
| 53 of the 137 v1.0 compile cases of the upstream conformance suite fail (`a2ui-project/a2ui` at `c2e13e5a`, `conformance/agent/express/compiler.yaml`)                        | Prompts and examples written for upstream Express do not compile here                                      |
| `openA2uiStream` finds the end of a block with `indexOf('</a2ui>')`                                                                                                          | A string or comment that contains the tag cuts the block                                                   |
| `createAgentLoop` emits text. No code produces the `a2ui-message` chunk that `@netscript/ai/contracts` declares                                                              | Each app writes the prompt injection, the stream parsing and the fallback itself                           |
| An autoregressive model writes every screen, also when the app has a fixed set of screens                                                                                    | The app pays tokens and latency for a layout it already has                                                |

## Guide-level explanation

### Choose a format

Every built-in factory has the same signature, `(catalogs) => A2uiInferenceFormat`.

| Format           | Entry                         | The model writes                              | Use it for                                    |
| ---------------- | ----------------------------- | --------------------------------------------- | --------------------------------------------- |
| `express`        | `@netscript/ai/a2ui/express`  | A compact call notation                       | Free composition. The default                 |
| `direct-json`    | `@netscript/ai/a2ui/express`  | The wire messages                             | Models with a JSON mode, and debugging        |
| `decision-model` | `@netscript/ai/a2ui/decision` | The name of a screen and the values it shows  | A fixed set of screens                        |
| `elemental`      | `@netscript/ai/a2ui/elemental`| HTML-like elements                            | Evaluation of the proposal. Experimental      |

An app supplies its own format through the same port:

```ts
import { defineA2uiInferenceFormat } from '@netscript/ai/a2ui/inference';

export const yamlFormat = defineA2uiInferenceFormat({
  name: 'acme-yaml',
  catalogs,
  compile: (source) => compileYaml(source),
  promptSnippet: () => YAML_RULES,
});
```

### Give an agent a screen

`withA2uiOutput` wraps an agent loop for one request. It adds the prompt of the format, parses the
answer, and emits `a2ui-message` and `a2ui-stream-status` chunks between the text chunks.

```ts
import { readRendererCapabilities } from '@netscript/ai/a2ui';
import { withA2uiOutput } from '@netscript/ai/a2ui/agent';
import { createExpressInferenceFormat } from '@netscript/ai/a2ui/express';

const loop = withA2uiOutput(createAssistantAgent(), {
  catalogs: [FRESH_UI_CATALOG, BASIC_CATALOG_DEFINITION],
  format: createExpressInferenceFormat,
  capabilities: readRendererCapabilities(request.metadata),
});
```

Without `capabilities`, or when the renderer supports none of the catalogs, the wrapper returns the
loop unchanged. The prompt then has no A2UI rules, and the client receives text only.

### Answer from a known screen

```ts
import { createA2uiDecisionRouter, defineA2uiScreen } from '@netscript/ai/a2ui/decision';

const orderStatus = defineA2uiScreen({
  id: 'order-status',
  description: 'The state of one order: number, status and delivery date.',
  slots: {
    number: { type: 'text', description: 'Order number', required: true },
    status: { type: 'choice', options: ['open', 'shipped', 'delivered'], required: true },
    eta: { type: 'text', description: 'Expected delivery date' },
  },
  components: [
    { id: 'root', component: 'Card', child: 'body' },
    { id: 'body', component: 'Column', children: ['number', 'status', 'eta'] },
    { id: 'number', component: 'Text', text: { '@path': '/number' } },
    { id: 'status', component: 'Text', text: { '@path': '/status' } },
    { id: 'eta', component: 'Text', text: { '@path': '/eta' }, variant: 'caption' },
  ],
});

const router = createA2uiDecisionRouter({ catalogs, screens: [orderStatus], model });
const outcome = await router.route({ state: 'Where is order 8492?', facts: { order } });
```

`outcome` is a surface with its messages, `text` when no screen is needed, or `fallback` with a
reason. Pass the router to `withA2uiOutput` to run it before the language model. A surface then
needs no language model call, and a fallback uses the configured format.

## Reference-level explanation

### 1. Placement

All entries are subpaths of `@netscript/ai`. The root `mod.ts` gains no export. The new code has no
runtime dependency and runs in a browser.

| Subpath            | Status       | Archetype             | May import                                               |
| ------------------ | ------------ | --------------------- | -------------------------------------------------------- |
| `./a2ui/inference` | New          | 1, small contract     | `a2ui/domain`, `a2ui/application`                         |
| `./a2ui/express`   | Existing     | 1, small contract     | `a2ui/inference`                                          |
| `./a2ui/decision`  | New          | 4, public DSL         | `a2ui/inference`                                          |
| `./a2ui/elemental` | Experimental | 1, small contract     | `a2ui/inference`                                          |
| `./a2ui/agent`     | New          | 3, runtime behavior   | `a2ui/inference`, `a2ui/decision`, types of `a2ui/macros` and `ports` |

`a2ui/inference` imports no concrete format, and no stable module imports `a2ui/elemental`. A test on
the import graph enforces both rules, the absence of npm imports and the absence of `Deno.*`.

### 2. The format port

```ts
export type A2uiInferenceFormatName =
  | 'express' | 'direct-json' | 'decision-model' | 'elemental' | (string & {});

export interface A2uiInferenceFormat {
  readonly name: A2uiInferenceFormatName;
  readonly catalogs: readonly A2uiCatalogDefinition[];
  compile(blockSource: string): readonly AgentToRendererMessage[];
  promptSnippet(examples?: readonly (readonly AgentToRendererMessage[])[]): string;
  /** Writes messages in this notation, for prompt examples and round trips. */
  decompile?(messages: readonly AgentToRendererMessage[]): string;
  /** Reports whether an untagged source is complete. Without it, a parse error decides. */
  isComplete?(blockSource: string): boolean;
  /** Finds the closing tag outside strings and comments. Without it, the first one ends the block. */
  createBlockScanner?(): A2uiBlockScanner;
}

export type A2uiInferenceFormatFactory = (
  catalogs: readonly A2uiCatalogDefinition[],
) => A2uiInferenceFormat;

export interface A2uiBlockScanner {
  /** Returns the index of the closing tag in the buffered block, or -1. The buffer only grows. */
  scan(buffer: string): number;
}
```

The three new members are optional, so an existing object that satisfies the interface still does.
`defineA2uiInferenceFormat` checks the name (`/^[a-z][a-z0-9]*(?:[-.][a-z0-9]+)*$/`), rejects a
built-in name and an empty catalog list, and applies the checks of section 3 to the result of
`compile`. A custom format therefore cannot bypass them.

`openA2uiInferenceStream({ format, … })` holds the current stream code without the test on the name.
`openA2uiStream` in `./a2ui/express` keeps its signature and calls it with Express as the default.
Blocks stay atomic: a block is validated against a copy of the surface store and applied when its
closing tag arrives, whatever the size of the chunks.

A block scanner can wait forever when the model forgets a closing quote. When the stream ends inside
a block, the parser therefore looks for the first plain closing tag. If there is one, the block ends
there and is reported as a parse error, and the text after it is emitted. Without one, the block is
truncated, as today.

**Errors.** `A2uiInferenceError` carries `category`, `code`, `line`, `column`, `truncated` and
`partialResults`. `A2uiExpressError` extends it. The classes, names and codes that `./a2ui/express`
exports do not change, and `openA2uiStream` still raises them. `A2uiStreamErrorPart.error` has the
base type, which has the same members. `ExpressIdCollisionError` and
`ExpressForbiddenDatabindingError` become subclasses of `ExpressValidationError`, so a stream can
pass on the original error instead of a copy.

### 3. Checks shared by all formats

`assertClosedCatalogMessages(messages, catalogs)` runs on the output of every built-in and custom
format, before the surface store. The store keeps its own checks.

| Rejected                                                                                         | Today in Express | Today in Direct JSON |
| ------------------------------------------------------------------------------------------------ | ---------------- | -------------------- |
| Unknown component, function or catalog, found with `Object.hasOwn`                               | Yes              | Store, components only |
| Undeclared property of a component whose schema declares properties                              | Yes              | No                   |
| Undeclared or missing argument of a function, at any depth, also in `callRendererFunction`       | Yes              | No                   |
| `callRendererFunction` of a function that the agent may not call or that needs a user gesture    | No               | Store, caller only   |
| Value outside a declared enum or type                                                            | Store            | Store                |
| `@path` or `@call` in a property that allows no binding                                          | Yes              | No                   |
| A bare `@call` in an action property, and a `functionCall` object outside one                    | No               | No                   |
| `__proto__`, `constructor` or `prototype` as a key or path segment                               | Yes              | Envelope and arguments |
| A secret, by `assertNoUnredactedSecrets`, in components, data, arguments and event context       | Store            | Store                |

An error names the component, the property and a code. It never repeats a value.

### 4. Express

The compiler changes where it disagrees with the A2UI v1.0 schema or the upstream suite:

- `@checks` replaces `checks`, and an action property holds `{ functionCall }`. The decompiler reads
  the old and the new form.
- `?required("Text")` takes a trailing string as its message. `Event` takes `userMessage`.
  `@index(offset)` takes its offset. `_template(path, component)` is accepted next to
  `Template(component, path)`.
- `surface(id, update=true)` changes an existing surface, also its `root`. One block may have several
  `surface(…)` scopes. `extensions` maps to `metadata.extensions` on a surface and to `@metadata` on
  a component.
- A list of strings becomes `{ label, value }` objects where the property has `kind: 'options'`. A
  numeric last argument skips optional enum properties when exactly one numeric property follows.
- `--` starts a comment. A numeric path segment creates a list in `dataModel`.
- These are errors now: an empty block, a value outside an enum, a property or argument given twice,
  a root data value that is not a map, and a standalone call that the agent may not make.

The suite runs in our tests from a copy pinned to the upstream commit, with its Apache-2.0 notice.
Each case that we decline is listed there with its reason:

| Declined                                                    | Reason                                                                                          |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Omitting `catalogId` on a surface when there are several catalogs | Ours names the first catalog and marks other components with `@catalogId`. Both are valid v1.0, and apps depend on ours |
| Rejecting a component from another catalog on a pinned surface    | RFC 0014 mixes catalogs on one surface through `@catalogId`                                     |
| Joining an identifier or a path that is split over two lines      | It guesses at damaged output                                                                    |
| Recovering a block without an opening tag                         | Text that mentions the closing tag would become a screen                                        |
| Emitting parts of a block before it closes                        | RFC 0014 applies a block as a whole                                                             |

The default surface ID `default` and the call ID `fc-<n>` stay. Both are options.

### 5. Decision format

A **screen** is an ID, a description, typed slots and a list of components. Components bind to slots
through `@path`, so a slot value reaches the data model and never the component tree.

- Slot types are `text`, `number`, `boolean`, `choice` and `list`. A list has typed fields and a
  maximum length. `defineA2uiScreen` infers the TypeScript type of the values from the slots.
- `components` may be a function of the slot values, for a screen with optional parts. Its result
  passes the same checks on every call.
- `createDecisionInferenceFormat({ catalogs, screens })` validates every fixed layout once, when it
  is created: catalog rules, one `root`, no missing child, and no path to an undeclared slot.

**The block.** A language model may write a block itself. The format then has a short prompt, which
lists screens and slots instead of a catalog:

```json
{ "screen": "order-status", "surfaceId": "s1", "slots": { "number": "8492", "status": "shipped" } }
```

An unknown screen, slot or key is an error. A missing required slot and a value of the wrong type are
errors. `"update": true` compiles a fixed layout to one `updateDataModel` for each given slot, and
`"delete": true` to `deleteSurface`.

**The decision model.** A decision model answers closed questions with a confidence. It does not
write text. The port has one method, and NetScript ships no network client for it:

```ts
export interface A2uiDecisionModel {
  decide(
    request: { readonly state: string; readonly questions: readonly A2uiDecisionQuestion[] },
    options: { readonly signal?: AbortSignal },
  ): Promise<readonly A2uiDecisionAnswer[]>;
}
export type A2uiDecisionQuestion =
  | { readonly id: string; readonly kind: 'yes-no'; readonly text: string }
  | { readonly id: string; readonly kind: 'choice'; readonly text: string;
      readonly options: readonly { readonly id: string; readonly description: string }[] };
export interface A2uiDecisionAnswer {
  readonly id: string;
  readonly value: boolean | string;
  /** From 0 to 1. */
  readonly confidence: number;
}
```

`route` asks at most two batches:

1. Is a screen needed, and which one? The caller can name the screen and skip this batch.
2. What fills each slot? A `boolean` or `choice` slot is a question of its own. A `text`, `number` or
   `list` slot is a choice between the values in `facts` that have the type of the slot, or a fixed
   pointer into `facts` without a question. The model selects a pointer and the router reads the
   value, so a model cannot invent an order number.

| Condition                                                                     | Outcome                                |
| ----------------------------------------------------------------------------- | -------------------------------------- |
| The model says that no screen is needed, at or above the threshold            | `text`                                 |
| No screen fits, or the confidence is below `minConfidence` (default 0.7)      | `fallback`, `low-confidence`           |
| A required slot has no candidate or a low confidence                          | `fallback`, `missing-slot`             |
| An optional slot has a low confidence                                         | The slot is left out                   |
| An answer has an unknown ID or option, or a confidence outside 0 to 1         | `fallback`, `invalid-answer`           |
| The model throws or exceeds `timeoutMs`                                       | `fallback`, `model-error`              |
| A slot has more than 64 candidates                                            | `fallback`, `too-many-candidates`      |
| `facts` or `state` contains a secret                                          | An error, before the model is called   |
| The caller aborts                                                             | The abort reason is thrown             |

### 6. Elemental (experimental)

The entry follows `specification/proposals/elemental/a2ui_elemental.md` at the pinned commit. Its
documentation and JSDoc say that a release may change or remove it. It exports `compileElemental`,
`decompileToElemental`, `createElementalInferenceFormat`, `A2uiElementalError` and the option types.

Upstream uses a tolerant HTML parser. We use a small strict parser, because its input is model output
and a tolerant parser accepts what nobody intended:

- Accepted: `<body id [update]>`, one `<link rel="catalog">`, `ui-*` elements, `<template>`,
  `<script type="application/json">` with `path` or `slot`, comments, quoted attributes, and the five
  named and the numeric character references.
- Rejected: every other element, a `<script>` with another type, without a type or with any other
  attribute such as `src`, an attribute without quotes or given twice, text between elements,
  `<!doctype>`, CDATA, processing instructions, an unclosed or crossed element, more than 64 levels,
  more than 2,000 elements and more than 256 KiB.
- An attribute that maps to no declared property is an error. Upstream drops it.
- An expression in `{…}` can hold literals, paths, lists, maps, `Event`, `@index` and functions of
  the catalogs. It has no operators, no member access and no template literals. Named and positional
  arguments cannot be mixed.
- Data and slot scripts pass `JSON.parse`, then the key and secret checks of section 3.

| Deviation from the proposal                                          | Reason                                                          |
| -------------------------------------------------------------------- | --------------------------------------------------------------- |
| `version` is `"1.0"`                                                 | The schema and the upstream suite have `"1.0"`                   |
| Calls carry no `returnType` and `as` is rejected                     | `FunctionCall` in v1.0 allows no such key                        |
| `<template>` compiles to `{ componentId, path }` with one component  | It is the `ChildList` of v1.0. The example in the proposal is not |
| `want-response` is an ordinary attribute, so usually an error        | `callRendererFunction` has no such field                         |
| A missing required action is an error                                | Upstream invents an event name                                   |

The prompt has the rules and one TypeScript interface for each component, generated from the catalog.

### 7. Agent loop and chat route

`withA2uiOutput(loop, options)` returns an `AgentLoop`, so a host uses it where it used the loop. The
loop itself does not change.

1. **Negotiation.** `negotiateA2uiCatalogs(capabilities, catalogs)` keeps the catalogs that the
   renderer supports. With none left, `run` passes the input and the chunks through.
2. **Router.** When configured, it runs first. `surface` emits the messages and `done`. `text` runs
   the loop without A2UI. `fallback` continues.
3. **Prompt.** The snippet of the format is appended to `system`. With `macros`, the catalogs come
   from `expander.transformCatalogs()`. Macros need all base catalogs of the expander. When one is
   not supported, the request gets plain text.
4. **Stream.** Text goes through the format stream. Every compiled block passes
   `expander.expandMessages` when macros are set, and only the expanded messages leave the wrapper.
   A new stream starts with each model step, and all steps share one surface store.
5. **Failure.** A rejected block emits `a2ui-stream-status` with `error` and its code. A block that
   the step or `maxTokens` cut off emits `truncated`. The text continues. `message` chunks keep the
   source that the model wrote, which holds no value that a macro added.

`createA2uiFormatSelector({ default, screens })` maps a screen or route name to a factory. The name
may come from a client, so the lookup uses `Object.hasOwn` and an unknown name gets the default.

In `plugins/ai`, the scaffolded chat route accepts two optional fields, `a2ui` (renderer
capabilities) and `screen`. The project owns `ai/a2ui.ts`, which selects the catalogs, format and
router for a screen. A request without `a2ui` behaves as today. In `@netscript/fresh/ai`,
`createAgentA2uiEncoder({ messageId })` turns the two chunk types into the durable
`netscript.chat.a2ui` chunks that the replay already reads.

### 8. Tests

| Subject              | Evidence                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Port                 | A custom format in a stream, optional members, name rules, unchanged exports of `./a2ui/express`                  |
| Express              | Pinned upstream compile and decompile cases, with the declined ones by name                                       |
| Streaming            | Every format in chunks of 1 and 7 characters and whole gives the same store. Truncation at every position         |
| Round trip           | `compile(decompile(m))` equals `m` for the same screens in every format that has a decompiler                     |
| Security             | One table of hostile inputs, run against each format                                                              |
| Decision router      | One test for each row of the outcome table                                                                        |
| Agent and chat route | Fallback without negotiation, macros without leaks, several steps, abort, and the scaffolded route over HTTP      |
| Size                 | The same Basic Catalog screens in each format, with characters and estimated tokens for the answer and the prompt |

The token estimate in the test is a deterministic count of words, digits and punctuation. It compares
formats and is not a billing number.

### 9. Delivery

| Slice | Content                                                                          | Packages                          |
| ----- | -------------------------------------------------------------------------------- | --------------------------------- |
| 1     | Format port, shared checks, stream, Express corrections, upstream cases          | `packages/ai`                     |
| 2     | Decision format and router                                                       | `packages/ai`                     |
| 3     | Elemental, comparison test                                                       | `packages/ai`                     |
| 4     | `withA2uiOutput`, selector, chat route, durable encoder, documentation           | `packages/ai`, `packages/fresh`, `plugins/ai`, `docs/site` |

Slice 1 is a pull request of its own, because it corrects Express for current users.

## Drawbacks

- Four notations are four prompts to keep in line with the A2UI schema. The shared checks and the
  shared tests carry most of that cost.
- The Elemental proposal can change or be dropped. It has its own entry, and no other module imports
  it, so its removal is one directory and one export.
- Direct JSON becomes stricter. A payload with an undeclared property compiled before and fails now.

## Rationale and alternatives

- **A dependency on `@a2ui/agent`.** RFC 0014 declined it for its Zod 3 and Lit dependencies. The
  conformance cases give the parity without them.
- **An `a2ui` option on `createAgentLoop`.** Every user of the loop would then load the A2UI code,
  and an app with its own `AgentLoopPort` could not use it. A wrapper has neither problem.
- **One generic class for all formats.** The formats share the checks and the stream. Their parsers
  share nothing.
- **A decision model that writes slot text.** It needs a generating model, which the format avoids.
  The block notation covers that case.

## Breaking changes and migration

No export is removed or renamed. Four behaviors change:

| Change                                                         | Migration                                                                  |
| -------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Express writes `@checks` and `{ functionCall }`                | Code that reads `component.checks` from compiled output reads `@checks`     |
| Express rejects the inputs in the last item of section 4       | None for valid screens                                                      |
| Direct JSON applies the closed catalog checks                  | Declare the property in the catalog                                         |
| A stream reports the specific Express error class              | `instanceof ExpressValidationError` still holds                             |

## Prior art

- A2UI inference formats, Express, the Elemental proposal and the decision model guide of
  `a2ui-project/a2ui` (Apache-2.0).
- RFC 0014 for the protocol core, macros, host-only data and the durable chat projection.

## Unresolved questions

- Whether upstream accepts Elemental, and with which grammar. The entry stays experimental until then.
- Whether a decision model adapter belongs in `@netscript/ai`. This RFC ships the port only.

## Future possibilities

- Emitting a component as soon as its statement is complete.
- A second request that repairs a rejected block.
- Generating screens from the Fresh UI registry.
