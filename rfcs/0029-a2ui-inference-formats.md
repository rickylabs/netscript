---
rfc: 0029
title: A2UI inference formats
status: Accepted
authors: ['@rickylabs']
created: 2026-12-24
accepted: 2026-12-24
tracking-issue: https://github.com/rickylabs/netscript/issues/3250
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

| Gap in the current code                                                                                                                                                | Effect                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `A2uiInferenceFormatName` is `'express' \| 'direct-json'`, and `openA2uiStream` branches on `format.name === 'express'`                                                | An app cannot supply a format without a type error. Only Express checks an untagged answer for completeness, and an untagged Direct JSON answer reports every syntax error as truncation |
| `compileExpress` writes a function action as `{ "@call": … }`. The schema and `dispatchA2uiAction` in `@netscript/fresh-ui` require `{ functionCall: { "@call": … } }` | `Button(label, openUrl("…"))` compiles and then does nothing                                                                                                                             |
| `compileExpress` writes `checks` and `accessibility`. The schema keys are `@checks` and `@accessibility`                                                               | Our renderer ignores `accessibility`, and another v1.0 renderer rejects both                                                                                                             |
| 52 of the 137 v1.0 compile cases of the upstream conformance suite fail (`a2ui-project/a2ui` at `c2e13e5a`, `conformance/agent/express/compiler.yaml`)                 | Prompts and examples written for upstream Express do not compile here                                                                                                                    |
| `openA2uiStream` finds the end of a block with `indexOf('</a2ui>')`                                                                                                    | A string or comment that contains the tag cuts the block                                                                                                                                 |
| `createAgentLoop` emits text. No code produces the `a2ui-message` chunk that `@netscript/ai/contracts` declares                                                        | Each app writes the prompt injection, the stream parsing and the fallback itself                                                                                                         |
| An autoregressive model writes every screen, also when the app has a fixed set of screens                                                                              | The app pays tokens and latency for a layout it already has                                                                                                                              |

## Guide-level explanation

### Choose a format

A factory with the signature `(catalogs) => A2uiInferenceFormat` creates a format. The decision
format needs screens first, so `createDecisionInferenceFormat({ screens })` returns the factory.

| Format           | Entry                          | The model writes                             | Use it for                               |
| ---------------- | ------------------------------ | -------------------------------------------- | ---------------------------------------- |
| `express`        | `@netscript/ai/a2ui/express`   | A compact call notation                      | Free composition. The default            |
| `direct-json`    | `@netscript/ai/a2ui/express`   | The wire messages                            | Models with a JSON mode, and debugging   |
| `decision-model` | `@netscript/ai/a2ui/decision`  | The name of a screen and the values it shows | A fixed set of screens                   |
| `elemental`      | `@netscript/ai/a2ui/elemental` | HTML-like elements                           | Evaluation of the proposal. Experimental |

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

Without `capabilities`, or when the renderer supports none of the catalogs, the wrapper passes the
input and the chunks through. The prompt then has no A2UI rules, and the client receives text only.

### Answer from a known screen

```ts
import { BASIC_CATALOG_DEFINITION } from '@netscript/ai/a2ui';
import { createA2uiDecisionRouter, defineA2uiScreen } from '@netscript/ai/a2ui/decision';

const orderStatus = defineA2uiScreen({
  id: 'order-status',
  description: 'The state of one order: number, status and delivery date.',
  catalogs: [BASIC_CATALOG_DEFINITION],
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
reason. The `route` option of `withA2uiOutput` runs the router before the language model. The app
decides there what the router reads:

```ts
const loop = withA2uiOutput(createAssistantAgent(), {
  catalogs,
  capabilities,
  format: createExpressInferenceFormat,
  route: async (input, { catalogs, signal }) =>
    router.route({
      state: lastUserText(input.messages),
      facts: { order: await loadOrder(input.context, signal) },
      catalogs,
      signal,
    }),
});
```

A surface then needs no language model call, and a fallback uses the configured format.

## Reference-level explanation

### 1. Placement

All entries are subpaths of `@netscript/ai`. The root `mod.ts` gains no export. The new code has no
runtime dependency and runs in a browser. Files stay at `a2ui/<entry>/<layer>/<file>.ts`, the depth
that fitness function F-16 allows.

| Subpath            | Status       | Archetype           | Imports besides `a2ui/domain` and `a2ui/application`                                         |
| ------------------ | ------------ | ------------------- | -------------------------------------------------------------------------------------------- |
| `./a2ui/inference` | New          | 1, small contract   | Nothing                                                                                      |
| `./a2ui/express`   | Existing     | 1, small contract   | `a2ui/inference`                                                                             |
| `./a2ui/decision`  | New          | 2, integration      | `a2ui/inference`                                                                             |
| `./a2ui/elemental` | Experimental | 1, small contract   | `a2ui/inference`                                                                             |
| `./a2ui/agent`     | New          | 3, runtime behavior | `a2ui/inference`, and types of `a2ui/decision`, `a2ui/macros`, `agent`, `ports`, `contracts` |

`a2ui/inference` imports no concrete format, and no stable module imports `a2ui/elemental`. A test
on the import graph enforces both rules, the absence of npm imports and the absence of `Deno.*`.

### 2. The format port

```ts
export type A2uiInferenceFormatName =
  | 'express'
  | 'direct-json'
  | 'decision-model'
  | 'elemental'
  | (string & {});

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
  /** Reads the next part of a block. Returns where in the block the closing tag starts, or -1. */
  scan(chunk: string): number;
}
```

The three new members are optional, so an existing object that satisfies the interface still does.
`defineA2uiInferenceFormat` checks the name (`/^[a-z][a-z0-9]*(?:[-.][a-z0-9]+)*$/`), rejects a
built-in name and an empty catalog list, and applies the checks of section 3 to the result of
`compile`. A format that is a plain object skips this function, so the stream and `withA2uiOutput`
apply the same checks to every block.

**Stream.** `openA2uiInferenceStream({ format, … })` holds the current stream code without the test
on the name. `openA2uiStream` in `./a2ui/express` keeps its signature and calls it with Express as
the default.

- A block is atomic. When its closing tag arrives, it is compiled, checked and applied to the
  surface store as one batch. The result does not depend on the size of the chunks.
- `A2uiSurfaceStore` gains the optional method `processBatch(messages)`. It checks all messages on a
  draft, and then publishes all changes or none. Every surface changes before the first listener
  runs, and a listener hears about each changed surface once. When a listener itself changes a
  surface that the store still has to announce, the later change is announced and the earlier one is
  not. A store without this method gets the block on a copy first, and then message by message.
- A callback for a renderer call or a function response sees the surfaces as they are at its place
  in the block. It therefore splits the block, and a surface that changes before and after it is
  announced twice. A callback may change the store itself. The messages after it are then checked
  again on top of that change, so neither change is lost. When one of them no longer fits, it is an
  error, and the messages before the callback stay applied.
- The draft copies each part of a data model once, and an update is checked without reading the rest
  of the model. The cost of a block with thousands of updates grows with its length. A copy of the
  model for each update would block a server for many seconds.
- A scanner gets every part of a block once and keeps only the few characters that it cannot decide
  yet. The cost therefore grows with the length of the response, also when a model sends one
  character at a time or writes closing tags inside a string. The prose that a stream holds back
  because it may belong to a Markdown fence has a limit too.
- A response that ends inside a block is truncated (`A2UI_STREAM_TRUNCATED`), also when the block
  holds a closing tag inside a string or comment that does not end. Nothing of the block is emitted,
  neither as messages nor as text.
- With `wrapped: false`, the whole response is one block without tags. It is truncated when its
  Markdown fence does not close, or when `isComplete` says so. For Express, that is an open string,
  comment or bracket, a statement or a data path without a value, a sign that starts a longer token,
  and a last name that no statement declares. A response that stops inside a number or inside the
  path of a value looks complete, because a shorter one is valid too.
- A block has at most `maxBlockLength` characters, by default 262,144. A longer one is an error
  (`A2UI_BLOCK_TOO_LONG`), and the stream ignores the rest of the response, because it cannot tell
  where the block ends.

**Errors.** `./a2ui/inference` defines `A2uiInferenceError` with `category`, `code`, `line`,
`column`, `truncated` and `partialResults`. `./a2ui/express` exports the same class under its
present name `A2uiExpressError`, and `isA2uiInferenceError` as `isA2uiExpressError`. `ParseError`,
`ExpressValidationError`, `ExpressCatalogError`, `ExpressIdCollisionError` and
`ExpressForbiddenDatabindingError` keep their names and codes and extend that class directly, which
keeps the depth that F-4 allows.

| The stream receives                                                      | It raises                                                                                                              |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| An `A2uiInferenceError` from `compile`                                   | The same object. The stream sets its `partialResults`                                                                  |
| Any other error from `compile`                                           | A new `A2uiInferenceError` with a fixed message and the original as `cause`                                            |
| A violation of section 3 or of the store, truncation, or a closed stream | A new error: `ParseError` or `ExpressValidationError` in `openA2uiStream`, the base class in `openA2uiInferenceStream` |

`partialResults` is a getter. A caller can still pass the parts to the constructor, and only the
stream module can set them afterwards.

### 3. Checks shared by all formats

`assertClosedCatalogMessages(messages, catalogs, { surfaceCatalogs })` runs on the output of every
format before the surface store. The columns show what `compile` and `openA2uiStream` reject today.
"Store" means that only the stream rejects it, because it applies the block to the store.

| Rejected                                                                                                 | Today in Express               | Today in Direct JSON           |
| -------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------ |
| Unknown component, and unknown catalog or function of a renderer call                                    | Yes                            | Store                          |
| Unknown catalog or function in a property, an action, a check or an argument                             | Yes                            | No                             |
| Undeclared property of a component whose schema declares properties                                      | Yes                            | No                             |
| Undeclared argument of a function                                                                        | Only if it declares arguments  | No                             |
| Missing argument of a function                                                                           | Yes, except in a check         | No                             |
| Renderer call of a function that the agent may not call                                                  | Store, only for the outer call | Store, only for the outer call |
| Renderer call that needs a user gesture, uses `@index` or names an unknown system function, at any depth | No                             | No                             |
| Value outside a declared enum or type                                                                    | Store                          | Store                          |
| `@path` or `@call` in a property that allows no binding                                                  | Yes, except in an action       | No                             |
| A bare `@path` or `@call` in an action property, or a value there that is not one event or one call      | No                             | No                             |
| A key with one leading `@` that the protocol does not define, or an extra key next to `@path` or `@call` | No                             | No                             |
| `__proto__`, `constructor` or `prototype` as a key or path segment inside a component property           | Yes                            | No                             |
| The same in the data model                                                                               | Yes                            | Store                          |
| A secret in a component or in the data model                                                             | Store                          | Store                          |
| A secret in surface metadata, in the arguments of a renderer call or in a function response              | No                             | No                             |
| A secret as the ID of a surface or of a call                                                             | No                             | No                             |
| A number that is not finite, such as `1e400`                                                             | Yes                            | No                             |
| A child list that is neither a list of IDs nor `{ componentId, path }`                                   | Only a binding                 | No                             |
| `__proto__`, `constructor` or `prototype` as the ID of a surface or a component                          | No                             | No                             |
| An update that cannot fit the data that the block wrote before it (`A2UI_INVALID_UPDATE`)                | On a new surface               | Store                          |
| A message or a data model that nests deeper than 100 levels (`A2UI_TOO_DEEP`)                            | Yes, from 64 levels of source  | No                             |

- Names are found with `Object.hasOwn`. A function with an empty argument list accepts no argument.
  A function that declares no list, which only an app catalog can have, stays open.
- An action property is one that the catalog declares with `kind: 'action'`, at the top level or
  inside a list item (`itemProperties`). A property that is only called `action`, such as the child
  `Alert.action` of the Fresh UI catalog, follows its own schema.
- Everywhere else, a map with a key such as `event` or `functionCall` is plain data, as A2UI v1.0
  defines it. An event context, the arguments of `callMcpTool` and the rows of a table may hold one.
  A function call at any depth of such a value still has to be declared, and a function that needs a
  user gesture is an error outside an action.
- The rules for `@` keys apply where a renderer evaluates a value: component properties, checks,
  event contexts and arguments. Inside a data model, `extensions` or a property that the catalog
  declares with `type: 'object'`, such a key is data.
- The items of a property with `itemProperties` are closed in the same way as a component.
- A call that names no catalog belongs to the catalog of its surface. Inside a renderer call, it
  belongs to the catalog of the outer call.
- An update that names no catalog is checked against the catalog of its surface. The stream reads it
  from the store, and other callers pass `surfaceCatalogs`. When neither knows the surface, the
  component must satisfy at least one active catalog that declares it. The Fresh UI and Basic
  catalogs both declare `Button`, `Card`, `Icon`, `Slider` and `Tabs`. An update message has no
  place for the catalog of the surface. With several catalogs, Express therefore writes `@catalogId`
  on every component and `catalogId` on every catalog function of an update. `catalogId` on
  `surface(…, update=true)` chooses the catalog that a name belongs to, and is written out the same
  way.
- An error names the component, the property and a code. It never repeats a value. The surface store
  does so today for an enum violation (`surface-validation.ts`), and this changes. The model writes
  the names in a block too, so a name appears only when it reads like one: an identifier of at most
  64 characters that does not look like a credential. Everything else appears as `…`. The
  constructor of `A2uiInferenceError` also replaces a longer name, and the whole message when it
  holds a credential of a known shape. This covers the formats of an application too. The errors of
  the surface store, of the data model and of function calls follow the same rule, also in the
  `path` that they send back to the agent. When the ID of a surface or of a call is itself a secret,
  the error carries the ID `unknown`.
- The path of a data update counts as part of its value. `/user/password/0` therefore marks the
  value as a secret, and so does a credential that is itself a segment. An update may replace a
  redacted secret handle, but not a part of it.
- The checks of a block know what its earlier messages wrote. A block therefore cannot write a
  redacted secret handle and then change a part of it at the same path, also when no surface store
  reads it. Where an entry of a list moves to when the surface is older than the block, only the
  store knows, and it checks the handle there. An update that cannot fit the data before it, such as
  an index past the end of a list, is an error of the block (`A2UI_INVALID_UPDATE`).
- A credential counts as one after every character that is no letter, digit or underscore, for
  example in the path of a URL or between backticks. The prefixes `sk-` and `Bearer` have one
  exception, because `/sk-slovakia-travel-guide` is an ordinary path. After a character that joins
  the parts of an address, such as `/`, `-`, `.` or `#`, they need a run of 20 letters and digits.
- The messages of a renderer cannot carry a prototype key either: not as an ID, and not in the
  context or the metadata of an action, the arguments of a call, the value of a response or the
  details of an error.
- A message and a data model nest at most 100 levels. The surface store applies the same limit to
  the data model that an update builds up over several messages.
- The surface store and `validateAgentRendererFunctionCall` apply the same rules to renderer calls
  and metadata, so a message that reaches the store without a format is checked too.
- The catalog is the contract, not the renderer. Some Fresh UI renderers read properties that
  `FRESH_UI_A2UI_CATALOG` does not declare, such as `StatsGrid.items` and `ToolCallCard.name`.
  Express rejects them today, and Direct JSON does so from now on. The catalog should declare them,
  which is a change of the component contracts and has its own issue.

### 4. Express

The compiler changes where it disagrees with the A2UI v1.0 schema or the upstream suite:

- `@checks` and `@accessibility` replace `checks` and `accessibility`, and an action property holds
  `{ functionCall }`, also in a list item and through a variable. The decompiler reads the old and
  the new form. A component that declares no properties may have an ordinary property of the old
  name, so there the value has to look like the old form too. The Basic Catalog marks its components
  as `checkable` and no longer lists `checks` as a property. `basicComponents` of the macros writes
  the new form and still takes `checks` as the name of its option. `weight` follows the rule for
  every property: a component that declares properties has to declare it too. A macro passes the
  value on to its root, so `defineA2uiMacro` adds `weight` as the last property when it knows the
  parameters of the macro. It leaves `properties` out when it does not, for example with a Zod
  schema and no `paramOrder`. Such a macro stays open, and its own schema checks the parameters.
- `?required("Text")` takes a trailing string as its message, and a map `{ catalogId: "…" }` names
  the catalog of the check. The message can also be named, as `message="Text"`, unless the function
  declares an argument called `message`. A check gives the function the value of its component as
  `value`, unless it starts with a path or names `value` itself. An argument that is given by name
  leaves its place to the message. `Event` takes `userMessage`. `@index(offset)` takes its offset.
  `_template(path, component)` is accepted next to `Template(component, path)`.
- `surface(id, update=true)` changes an existing surface, also its `root`. One block may have
  several `surface(…)` scopes.
- `extensions` becomes `metadata.extensions` on a surface and `@metadata.extensions` on a component.
  It holds data only. On an update, or with a function call, a component or an `Event` inside, it is
  an error.
- A list of strings becomes `{ label, value }` objects where the property has `kind: 'options'`. A
  numeric last argument skips optional enum properties when exactly one numeric property follows.
- `--` starts a comment. Unescaped line breaks at the start and end of a `"…"` string are dropped,
  and an escaped `\n` stays. A numeric path segment creates a list in `dataModel`. `compileExpress`
  accepts a source with its `<a2ui>` tags.
- A short block can stand for very large messages. A variable, the ID of a component and the value
  of a checked field are copied wherever the block uses them, and the ID of the surface is part of
  every message. A block therefore has two limits (`A2UI_EXPRESS_EXPANSION_EXCEEDED`). What it
  repeats may be ten times as long as the block, and its messages 100 times as long, each with
  10,000 values and characters more. Without them, 20 lines that each use the line above twice fill
  the memory of the server. A dense page that names a long catalog ID on every component reaches a
  third of the second limit.
- Statements may build on each other up to 256 levels deep (`A2UI_EXPRESS_DEPTH_EXCEEDED`), in any
  order of the lines.
- A value that holds a component cannot be used as data, also when the line stands after the
  property that shows the component.
- `decompileToExpress` throws for messages that go past one of these limits, because no source could
  give them back. The other decompilers do the same with the limits of their format. All of them
  throw for a value that JSON does not have, such as `NaN` or a `Date`, and so do the examples of a
  prompt. `JSON.stringify` would write `null` for the number, and that deletes the value. A key with
  the value `undefined` counts as left out, an update with that value deletes as `null` does, and an
  object of a class counts by its own fields. `decompileToExpress` also throws for a property or an
  argument whose name has another meaning in Express, such as an undeclared property `extensions`.
  Such a source would compile to another surface.
- These are errors now: an empty block, a value outside an enum, a property or argument given twice,
  a root data value that is not a map, and a standalone call that the agent may not make.

The suite runs in our tests from a copy pinned to the upstream commit, with its Apache-2.0 notice.
Each case that we decline is listed there with its reason:

| Declined                                                          | Reason                                                                                                                  |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Omitting `catalogId` on a surface when there are several catalogs | Ours names the first catalog and marks other components with `@catalogId`. Both are valid v1.0, and apps depend on ours |
| Rejecting a component from another catalog on a pinned surface    | RFC 0014 mixes catalogs on one surface through `@catalogId`                                                             |
| Joining an identifier or a path that is split over two lines      | It guesses at damaged output                                                                                            |
| Recovering a block without an opening tag                         | Text that mentions the closing tag would become a screen                                                                |
| Emitting parts of a block before it closes                        | RFC 0014 applies a block as a whole                                                                                     |

The default surface ID `default` and the call ID `fc-<n>` stay. Both are options.

### 5. Decision format

A **screen** is an ID, a description, its catalogs, typed slots and a list of components. Components
bind to slots through `@path`, so a slot value reaches the data model and never the component tree.

- `catalogs` names the catalogs of the components, by default the Basic Catalog. The first one is
  the catalog of the surface, and a component from another one carries `@catalogId`, as on the wire.
  So the order of the catalogs in the app does not matter, and the format and the router know before
  any question which screens a renderer can show. They leave out the others.
- Slot types are `text`, `number`, `boolean`, `choice` and `list`. The items of a list have typed
  fields, and every item has every field. A text has at most 2,000 characters and a list at most 50
  items, unless the slot sets another limit. `defineA2uiScreen` infers the TypeScript type of the
  values from the slots.
- `components` may be a function of the slot values, for a screen with optional parts. Its result
  passes the same checks on every call. A result that breaks them is an error in the app: it throws
  `A2UI_SCREEN_INVALID` and is not a fallback.
- `defineA2uiScreen` checks every fixed layout once: catalog rules, one `root`, no missing child, no
  component inside itself, and no path to an undeclared slot. The template of a list may bind to a
  `list` slot, and the components below it to the fields of an item through a relative path.

**The block.** A language model may write a block itself. The format then has a short prompt, which
lists screens and slots instead of a catalog:

```json
{ "screen": "order-status", "surfaceId": "s1", "slots": { "number": "8492", "status": "shipped" } }
```

A block holds one such map or a list of at most 100 of them (`A2UI_DECISION_TOO_MANY_ENTRIES`). Each
one can stand for a whole screen, so a list without a limit could fill the memory of a server.
`surfaceId` is the ID of the screen unless the block sets it. When a renderer can show none of the
screens, the prompt is empty.

| Key               | Rule                                                                                                                                                                                                                       |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `screen`, `slots` | Found with `Object.hasOwn`. An unknown screen, slot or key, a missing required slot and a value of the wrong type are errors. `null` empties an optional slot                                                              |
| `"update": true`  | A fixed layout compiles to one `updateDataModel` for each given slot. A layout that is a function needs all required slots and compiles to `updateComponents`, with `@catalogId` on every component, and `updateDataModel` |
| `"delete": true`  | Compiles to `deleteSurface`. It excludes `update` and `slots`                                                                                                                                                              |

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
  | {
    readonly id: string;
    readonly kind: 'choice';
    readonly text: string;
    readonly options: readonly { readonly id: string; readonly description: string }[];
  };
export interface A2uiDecisionAnswer {
  readonly id: string;
  readonly value: boolean | string;
  /** From 0 to 1. */
  readonly confidence: number;
}
```

`route({ state, facts, screen, catalogs, surfaceId, signal })` considers only screens whose catalogs
are all in `catalogs`. A new surface gets the ID of the screen with a random suffix, unless the
caller sets `surfaceId`. The router asks at most two batches:

1. Is a screen needed, and which one? The caller can name the screen and skip this batch.
2. What fills each slot? A `boolean` or `choice` slot is a question of its own. A `text`, `number`
   or `list` slot is a choice between the values in `facts` that fit the slot, or a fixed pointer
   into `facts` without a question. The model selects a pointer and the router reads the value, so a
   model cannot invent an order number.

The question shows the pointer and at most 80 characters of the value, so `facts` holds only what
the decision model may read. The router reads own keys of plain objects and lists, to a depth of 8
and at most 10,000 values. A list fits when every item has the declared fields with the declared
types and the list is not longer than the slot allows. Only the declared fields are copied.

| Condition                                                                                                                                      | Outcome                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| No screen has all its catalogs in `catalogs`, or `screen` names none of those                                                                  | `fallback`, `no-screen`              |
| The model says that no screen is needed, at or above the threshold                                                                             | `text`                               |
| No screen fits, or the confidence is below `minConfidence` (default 0.7)                                                                       | `fallback`, `low-confidence`         |
| A required slot has no candidate or a low confidence                                                                                           | `fallback`, `missing-slot`           |
| An optional slot has a low confidence                                                                                                          | The slot is left out                 |
| A question without an answer or with two, an unknown ID or option, a value of the wrong kind, or a confidence that is not a number from 0 to 1 | `fallback`, `invalid-answer`         |
| The model throws or exceeds `timeoutMs`                                                                                                        | `fallback`, `model-error`            |
| A slot has more than 64 candidates                                                                                                             | `fallback`, `too-many-candidates`    |
| `facts` or `state` holds a secret, or `facts` holds a cycle, a prototype key or exceeds a limit above                                          | An error, before the model is called |
| The caller aborts                                                                                                                              | The abort reason is thrown           |

### 6. Elemental (experimental)

The entry follows `specification/proposals/elemental/a2ui_elemental.md` at the pinned commit. The
module and each export carry the `@experimental` tag, and the documentation says that a release may
change or remove them. It exports `compileElemental`, `decompileToElemental`,
`createElementalInferenceFormat`, `A2uiElementalError` and the option types. `A2uiElementalError`
extends `A2uiInferenceError` directly and has no subclasses.

Upstream uses a tolerant HTML parser. We use a small strict parser, because its input is model
output and a tolerant parser accepts what nobody intended.

| Element                                     | Place and content                                                                                                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<body id="…" [update]>`                    | Top level. Holds components, data scripts and at most one `<link>`                                                                                                              |
| `<link rel="catalog" href="…">`             | First in a `<body>` without `update`, with these two attributes only. Names the default catalog of the surface, which must be active                                            |
| `<ui-*>`                                    | Inside `<body>`, `<template>` or another component. An `id` that is missing becomes `comp_<n>`, with the next free number                                                       |
| `<template>`                                | Inside a component with a child list. Holds exactly one component. The list is the `path` of the component, or of the `<template>` itself                                       |
| `<script type="application/json">`          | In `<body>`: the whole data model, or the value at `path`. In a component or `<ui-call-function>`: the property or argument that `slot` names. Never `path` and `slot` together |
| `<ui-delete-surface>`, `<ui-call-function>` | Top level only                                                                                                                                                                  |

- An attribute value is quoted. An attribute without a value is `true` and is allowed for `update`
  and for properties of the type boolean. `name=value` without quotes is an error.
- Children go to the only child property of a component. With several, they go to `children` or
  `child`, or to the one that `slot` names. A child property also takes IDs, as in
  `children="{['a', 'b']}"`, for components that the document does not hold.
- `onclick` is the action of a component that has exactly one, and `on-<property>` names any action.
- `checks` compiles to `@checks`. A check takes the `value` of its component as in Express, and its
  `message` as a named argument. `metadata` and `accessibility` compile to the keys with `@`.
- A `<body>` that creates a surface and holds components needs one with `id="root"`, because a
  renderer shows nothing without it. A `<body>` with data only changes the data of a surface. With a
  `<link>`, it creates one.
- Every component of an update needs an `id`. A generated one could replace a component that the
  surface has already.
- With several catalogs, the rule of Express applies: the surface names its default catalog, and
  `catalog-id` on an element or `catalogId` in a call names another.
- An expression in `{…}` can hold literals, strings in single or double quotes, paths, lists, maps,
  `Event`, `@index` and functions of the catalogs. `{$this}` and `{$.}` are the item of a list.
  There are no operators, no member access and no template literals, and named and positional
  arguments cannot be mixed. A quote inside `${…}` does not end a string, as in the example of the
  proposal.
- Rejected: every other element, a `<script>` with another type, without a type or with any other
  attribute such as `src`, an attribute, an ID or an argument given twice, text between elements,
  `<!doctype>`, CDATA, processing instructions, and an unclosed or crossed element.
- Limits: 64 levels of elements, of an expression and of the JSON in a script, 2,000 elements and
  262,144 characters. The two limits of section 4 for the size of the messages apply too
  (`A2UI_ELEMENTAL_EXPANSION_EXCEEDED`).
- Attribute values may use the five named and the numeric character references. A reference to 0, to
  a surrogate or above `0x10FFFF` is an error. The content of a `<script>` is raw text and passes
  `JSON.parse`, then the checks of section 3.

| Deviation from the proposal                                                                                           | Reason                                                                                       |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `version` is `"1.0"`                                                                                                  | The schema and the upstream suite have `"1.0"`                                               |
| Several catalogs do not require `catalog-id` on every component                                                       | Our surfaces name a default catalog, in every format                                         |
| `required`, `pattern` and `error-message` are errors unless a catalog declares them                                   | They map to no v1.0 key. `checks` covers them. The upstream compiler does not implement them |
| An attribute that maps to no property, an enum value in another case, and a text for a number or a boolean are errors | Upstream drops or corrects them                                                              |
| Calls carry no `returnType`, and `as` is rejected                                                                     | `FunctionCall` in v1.0 allows no such key                                                    |
| `<template>` compiles to `{ componentId, path }`                                                                      | It is the `ChildList` of v1.0. The example in the proposal is not                            |
| `want-response` is an ordinary attribute, so usually an error                                                         | `callRendererFunction` has no such field                                                     |
| A missing required action is an error                                                                                 | Upstream invents an event name                                                               |

The prompt has the rules and one TypeScript interface for each component, generated from the
catalog.

### 7. Agent loop and chat route

`withA2uiOutput` takes an `AgentLoop` or an `AgentLoopPort` and returns the same type. With an
`AgentLoop`, `state` and `stop()` also cover the time in which the wrapper itself works.

1. **Negotiation.** `negotiateA2uiCatalogs(capabilities, catalogs)` returns the server's catalogs
   whose ID the renderer lists. It ignores `inlineCatalogs`, so a client cannot add a component or a
   function. With no catalog left, `run` passes the input and the chunks through.
2. **Route.** When `route` is set, it runs first, with the negotiated catalogs and an abort signal
   that `stop()` triggers. `text` runs the loop without A2UI, and `fallback` continues with step 3.
   `surface` applies the messages to the surface store and emits them, then a `message` chunk that
   names the screen but no slot value, and `done`. A screen uses the catalogs of the renderer, so it
   does not pass the macros. Any error, such as a secret in `facts`, ends the run with `error` and
   `done` and never reaches the language model. An abort ends it with `done` and the state
   `aborted`.
3. **Prompt.** The snippet of the format is appended to `system`. With an empty snippet the model
   has no notation to write, so the run continues without A2UI.
4. **Stream.** Text goes through a format stream of its own that compiles and does not apply. It is
   internal to the package, and `openA2uiStream` keeps its `store`. The wrapper checks each block
   and applies it to one surface store for the whole run. An `a2ui-message` chunk leaves the wrapper
   after the store has accepted the block. A new stream starts with each model step. An
   `a2ui-stream-status` with `streaming` marks an open block, once, and `complete` marks an accepted
   one. `complete` names the surface when the block changed exactly one.
5. **Failure.** A rejected block emits `a2ui-stream-status` with `error` and its code. A block that
   the step or `maxTokens` cut off emits `truncated`. Neither names a surface, because the block
   changed none. The text continues. The optional `onRejectedBlock` receives the whole error, with
   its `cause`, for a log on the server.
6. **Abort.** After `stop()` or an abort of the signal, no further block is read and no further text
   is emitted. An accepted block, or the screen of a route, is always delivered whole, because the
   surface store of the conversation holds all of it already. The client and the store agree this
   way. An open block gets no status, and the run ends with `done` and the state `aborted`. A custom
   `AgentLoopPort` has to end its own `run` when the signal aborts, as it does without the wrapper.

**Macros.** `macros: { expander, context }` adds the macros of RFC 0014. `context` returns the
authenticated `principal` and optionally `tenant`, `session` and `knownSurfaces` from the
`AgentLoopInput`. Without a `principal`, the run ends with an error before the model is called.

- `A2uiMacroExpander` gets a `baseCatalogs` property, the catalogs that its output may use. The
  expander reads child slots, URL properties and reserved names only from these, so another catalog
  would escape its checks on host-only data. `withA2uiOutput` therefore throws unless `catalogs` has
  exactly the same catalog IDs, before a run starts. The renderer must support all of them, because
  a macro may use any. Otherwise the request gets plain text.
- The model sees `expander.transformCatalogs(expander.baseCatalogs)`. Its schema marks an action or
  child parameter with that `kind`, so the checks of section 3 accept an action there.
- After compilation, a block passes these steps: the checks of section 3 against the catalogs that
  the model sees, `expandMessages`, the checks of section 3 against `expander.baseCatalogs`, and the
  store. Both checks read the catalog of an existing surface from the store. The first one stops a
  component that `passthroughComponents` hides from the model, and it keeps a secret, a prototype
  key or an undeclared argument away from `authorize` and `expand`. The macro nodes never reach the
  store or a chunk.
- `surfaces` is required with macros. It is the store with every surface of the conversation, and a
  new conversation passes an empty one. The expander refuses to change a surface whose history it
  cannot see, and never takes a missing entry as proof that a surface is new. So the wrapper keeps
  the record that `knownSurfaces` needs, and passes it with every block:

  | Surface                                              | Entry in `knownSurfaces`                                                                                                                                                                            |
  | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Not in `surfaces`, or deleted in this run            | `{ exists: false }`                                                                                                                                                                                 |
  | Created in this run                                  | Every field: its catalog, `sendDataModel` (`false` unless the message sets it), `visibilityPaths` (`{}` unless a manifest names one) and `components` with every version after the expansion        |
  | From an earlier run, with an entry from `context`    | That entry. This run extends only the fields that the entry has. A missing `sendDataModel`, `visibilityPaths` or `components` stays missing, so the expander still treats the surface as unverified |
  | From an earlier run, without an entry from `context` | None. The expander then rejects what it cannot verify                                                                                                                                               |

  Two entries for one path keep the stricter visibility: `host-only`, then `guest-readable`, then
  `model-visible`. An `exists: false` from `context` is ignored for a surface that `surfaces` has.

- A macro error becomes a status with the `code` of the error, read as a string property, and a
  fixed text. The message and the cause of the error stay on the server, because they can hold
  host-only data.
- `A2uiMessageChunk` gets two optional fields, `hostOnlyPaths` and `modelVisiblePaths`, from the
  visibility manifest. `model-visible` paths go to the second one, and `host-only` and
  `guest-readable` paths to the first one. The fields hold paths and no values. The chunk schema of
  `@netscript/plugin-ai-core` drops unknown fields, so it gets them too.

`message` chunks keep the source that the model wrote, because the next model step reads it. The
source holds no value that a macro added.

**Chat route.** The scaffolded route in `plugins/ai` accepts two optional fields: `a2ui`, the
capabilities of the renderer, and `screen`, a name with 1 to 128 characters. A value that
`rendererCapabilitiesSchema` or this rule rejects gets the status 400. `inlineCatalogs` is ignored.
A request without `a2ui` behaves as today.

- The project may add `ai/a2ui.ts`, which exports `resolveA2uiOutput({ request, screen })`. It
  returns the options of `withA2uiOutput`, or `undefined` for plain text. The route loads the module
  with the same `realPath` check as `ai/agents/assistant.ts`, and without the module there is no
  A2UI. `screen` is never part of a path.
- `screen` comes from the client and grants nothing. The function receives the request, so it can
  read the session before it attaches `facts`, macros or a catalog with privileged functions. The
  documented example uses `screen` only to select a format, with `Object.hasOwn` and a default.
- With A2UI active, the route does not send `message` chunks, because `ChatIsland` shows their text
  when no `text` chunk arrived.

**Durable chat.** `createAgentA2uiEncoder({ messageId })` in `@netscript/fresh/ai` returns a
function that turns the two chunk types into `netscript.chat.a2ui` chunks. It imports only types of
`@netscript/ai/contracts`.

| `AgentChunk`                             | `ChatA2uiCustomPayload`                                                                                    |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `a2ui-message`                           | `event` is the message. `hostOnlyPaths` and `modelVisiblePaths` are copied                                 |
| `a2ui-stream-status` with `streaming`    | Nothing                                                                                                    |
| `a2ui-stream-status` with another status | `event` has `surfaceId`, `isFinal` and `error` with `code` and `message`. `line` and `column` are left out |
| `truncated` without an error             | The error has the code `A2UI_STREAM_TRUNCATED`                                                             |

`foldA2uiCustomChunk` attaches a status without a `surfaceId` to the last surface today. A block
that fails after a complete one would then mark the complete surface as broken. It changes: such a
status no longer touches a surface that is final, and a `complete` status without a surface adds
nothing.

### 8. Tests

| Subject              | Evidence                                                                                                                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Port                 | A custom format in a stream, a plain object that violates section 3, name rules, unchanged exports of `./a2ui/express`                                                                    |
| Express              | Pinned upstream compile, decompile and stream cases, with the declined ones by name                                                                                                       |
| Streaming            | Every format in chunks of 1 and 7 characters and whole gives the same store. Truncation at every position                                                                                 |
| Round trip           | `compile(decompile(m))` equals `m` for the same screens in every format that has a decompiler                                                                                             |
| Security             | One table with a hostile message for each row of section 3, run against each format, the stream and the store                                                                             |
| Elemental            | Each rejected element, placement, reference and limit of section 6                                                                                                                        |
| Decision router      | One test for each row of the outcome table                                                                                                                                                |
| Agent and chat route | Fallback without negotiation, macros without leaks across several blocks, a format without checks of its own with macros and hidden components, abort, and the scaffolded route over HTTP |
| Size                 | The same Basic Catalog screens in each format, with characters and estimated tokens for the answer and the prompt                                                                         |

The token estimate in the test is a deterministic count of words, digits and punctuation. It
compares formats and is not a billing number.

### 9. Delivery

| Slice | Content                                                                 | Packages                                                                              |
| ----- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1     | Format port, shared checks, stream, Express corrections, upstream cases | `packages/ai`                                                                         |
| 2     | Decision format and router                                              | `packages/ai`                                                                         |
| 3     | Elemental, comparison test                                              | `packages/ai`                                                                         |
| 4     | `withA2uiOutput`, chat route, durable encoder, documentation            | `packages/ai`, `packages/plugin-ai-core`, `packages/fresh`, `plugins/ai`, `docs/site` |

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
  and an app with its own `AgentLoopPort` could not use it. The wrapper takes both.
- **One generic class for all formats.** The formats share the checks and the stream. Their parsers
  share nothing.
- **A decision model that writes slot text.** It needs a generating model, which the format avoids.
  The block notation covers that case.
- **A base class for each format's errors.** A shared base, a base for each format and its
  subclasses would be one level more than doctrine rule F-4 allows by default. `category` and `code`
  carry the difference.
- **Recovering a block at the first plain closing tag** when a string or comment in it does not end.
  The text after that tag may still be part of the string, so it would reach the reader as prose.
  Upstream reports such a block as unclosed, and so do we.

## Breaking changes and migration

No export is removed or renamed. These behaviors change:

| Change                                                                                                                                                       | Migration                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Express writes `@checks`, `@accessibility` and `{ functionCall }`                                                                                            | Code that reads `component.checks` from compiled output reads `@checks` |
| Express rejects the inputs in the last item of section 4                                                                                                     | None for valid screens                                                  |
| Express rejects `weight` on a component that declares other properties and not this one                                                                      | Declare `weight` in the catalog, as the Basic and Fresh UI catalogs do  |
| `BASIC_CATALOG_COMPONENTS` lists no `checks` property                                                                                                        | Read `checkable`. Send rules as `@checks`                               |
| An unescaped line break at the start or end of a `"…"` string is dropped, also by `tokenizeExpress`                                                          | Write `\n`, or use `"""…"""`                                            |
| `A2uiInferenceFormatName` accepts every string                                                                                                               | Add a default branch to a `switch` or a `Record` over the names         |
| `decompileToExpress` writes several surfaces, updates of `root` and repeated updates of a component. It threw `A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE`       | Code that relies on the error checks the messages itself                |
| `decompileToExpress` throws that error for a renderer call that names a surface and for an `agentFunctionResponse`. It left out the surface and the response | Send such messages as JSON                                              |
| `decompileToExpress` writes the `functionCallId` of a renderer call when it is not the default one. It left the ID out                                       | None. Both forms compile                                                |
| `decompileToExpress` throws `A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE` for messages that go past the limits of Express                                         | Send such messages as JSON                                              |
| `decompileToExpress` writes positional arguments where the catalog orders them                                                                               | None. Both forms compile                                                |
| `message=` in a check is an argument when the function declares one of that name. It was the text of the check                                               | Give the text by position                                               |
| Direct JSON applies the closed catalog checks                                                                                                                | Declare the property or argument in the catalog                         |
| `A2uiExpressError` is the same class as `A2uiInferenceError`, so a direct instance has that `name`                                                           | Test with `isA2uiExpressError` or `instanceof`, as before               |
| A stream raises the original error for an ID collision and a forbidden binding, not a copy of the class `ExpressValidationError`                             | Test `category === 'validation'` or the `code`                          |
| A block over 262,144 characters is an error                                                                                                                  | Raise `maxBlockLength`                                                  |
| A surface or a component cannot have a prototype key as its ID, and data nests at most 100 levels, also in the surface store                                 | Rename the ID, or flatten the data                                      |
| A function call cannot have a prototype key as its ID, and a message of a renderer holds no such key                                                         | Rename the ID or the key                                                |
| An Express block has limits for what it repeats and for the size of its messages (section 4)                                                                 | Write the data once with `$/path = …`, and bind to it. Shorten the IDs  |
| An update cannot change a part of a redacted secret handle, and a data path below a sensitive name counts as a secret                                        | Replace the whole handle                                                |
| The secret checks find a credential after every mark, for example after a `/` in a URL                                                                       | Remove the credential                                                   |
| The surface store rejects a credential as the ID of a surface or of a call                                                                                   | Use an ID that is no credential                                         |
| Errors of the surface store and of function calls leave out a name that reads like a text or a secret                                                        | Test the `code`                                                         |
| A stream notifies the listeners of its store once for each surface that a block changes, or once for each part around a callback                             | None                                                                    |
| The components of a macro shorten the ID of the macro component when it has more than 128 characters                                                         | None. The IDs stay different                                            |
| Express and the store reject a child list that is neither a list of IDs nor `{ componentId, path }`                                                          | Send one of the two forms of the protocol                               |
| Errors of the wire schemas and of Express leave out a name that reads like a text or a secret                                                                | Read the `path` of an issue, or the line and column                     |
| The surface store and `validateAgentRendererFunctionCall` reject more renderer calls (section 3)                                                             | Declare the argument, or correct the call                               |
| `foldA2uiCustomChunk` leaves a final surface alone when a later block fails                                                                                  | None. The status of the message still reports the failure               |

## Prior art

- A2UI inference formats, Express, the Elemental proposal and the decision model guide of
  `a2ui-project/a2ui` (Apache-2.0).
- RFC 0014 for the protocol core, macros, host-only data and the durable chat projection.

## Unresolved questions

- Whether upstream accepts Elemental, and with which grammar. The entry stays experimental until
  then.
- Whether a decision model adapter belongs in `@netscript/ai`. This RFC ships the port only.

## Future possibilities

- Emitting a component as soon as its statement is complete.
- A second request that repairs a rejected block.
- Generating screens from the Fresh UI registry.
