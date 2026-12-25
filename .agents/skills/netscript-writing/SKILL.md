---
name: netscript-writing
description: >
  Write, rewrite or review text that NetScript users read: documentation pages, package and plugin
  READMEs, JSDoc, CLI output, error messages, interface labels, website copy, chart captions and
  release notes. Covers collecting facts from the source, writing for a senior architect, and
  checking the result with `deno task docs:copy`.
---

# NetScript Writing Skill

Collect the facts from the source first. Then write only those facts. The rules are in
[doctrine chapter 12](../../../docs/architecture/doctrine/12-public-writing.md), and this skill is
the procedure for following them.

## When to Use

- Writing or changing a page under `docs/site/` or `docs/presentation/`.
- Writing or changing a README of a package or a plugin.
- Wording an error message, a CLI line, an interface label, a caption or a release note.
- Reviewing such text, or fixing a failure of `deno task docs:copy`.

## When Not to Use

- Run artifacts under `.llm/runs/`, commit messages and code comments.
- Package or plugin architecture: use `netscript-doctrine`.
- JSR score and publish rules: use `jsr-audit`.
- Pull request and issue text: use `netscript-pr`.

## Key Concepts

| Concept       | Meaning                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------ |
| **Fact**      | One statement with the file that proves it. A statement without a file is not published.         |
| **Finding**   | One place where `deno task docs:copy` reports a rule, with the line and the fix.                 |
| **Baseline**  | `.llm/tools/docs/copy-baseline.json`: the findings an existing file may keep. Numbers only fall. |
| **Exception** | `<!-- copy-ok: rule reason -->` on the line or the line above. The reason is required.           |

### Words to Avoid

| Avoid                                                | Write                                                    |
| ---------------------------------------------------- | -------------------------------------------------------- |
| `powerful`, `robust`, `seamless`, `enterprise-grade` | The behavior or the number behind the word               |
| `leverage`, `empower`, `elevate`, `foster`           | Use, run, add, read, start                               |
| `simply`, `easily`, `obviously`, `of course`         | Nothing. Delete the word                                 |
| `In this guide, we will`, `Let's`                    | The first fact                                           |
| `not just a queue`, `It is not X. It is Y.`          | The half that is true                                    |
| `3x faster`                                          | Both measurements, the conditions and a link to the data |
| `0.0.11`, `Deno 2.9.8`                               | Nothing, or a token such as `{{version}}`                |
| `Two layers`, `One contract, four moves`             | The subject of the section                               |
| `Or keep the old pages`, `Without the glue code`     | A heading that is clear in the table of contents         |
| `You write the job. We run it.`                      | One sentence with the component as its subject           |
| `store it, run it and retry it`, `That's it.`        | A list of steps, or nothing                              |
| `This page explains`, `This guide covers`            | The first fact                                           |
| `not yet supported`, `coming soon`, `#2191`          | Nothing. File an issue                                   |
| A dash or a middot between two thoughts              | A period, a comma, a colon or a table                    |

## Workflow

1. Read the source: the exported API with `deno doc <module>`, the defaults, and the tests for
   failure behavior.
2. List the facts in your notes, each with its file. For a feature page, collect an answer for each
   of the eight topics in chapter 12.
3. File a documented GitHub issue (or record an internal run note) for any bug, missing capability,
   or question the source does not answer. Leave that claim out of the page; never add caveats, bug
   disclaimers, provisional issue numbers, or "room for improvement" notes to public-facing text
   (`R-COPY-PRODUCTION`).
4. Write. One idea in a sentence, the named component as the subject, the condition and the number
   in the same sentence.
5. Run `deno task docs:copy <file>`. It lists every finding in the file and ignores the baseline.
6. Run the second pass with [`slop-sense`](../slop-sense/SKILL.md). It finds the generic patterns that
   a script cannot decide. Then read the result aloud. Rewrite a sentence that you would not say to
   an engineer on call. Delete a sentence that would also fit another framework.
7. Compare each claim, default and number with your list of facts.
8. Keep the address of each heading that you rename: `## New name {#old-id}` under `docs/site/`, and
   `<a id="old-id"></a>` above the heading in a README.
9. Run `deno task docs:copy` and `deno task docs:links`. When you removed old findings, run
   `deno task docs:copy --write-baseline`.

### Example: a paragraph in the queue README

Before, shortened:

```text
Queue code has a habit of marrying its broker: the day you move from Deno KV to RabbitMQ, every
`enqueue` and every consumer changes. `createQueue('emails')` inspects the Aspire environment,
picks the best available backend, and returns a `MessageQueue<T>`.
```

Facts:

- The order is RabbitMQ, Redis, Deno KV. PostgreSQL is never detected:
  `packages/queue/factory/create-queue.ts`.
- The adapters of all four providers implement `MessageQueue<T>`: `packages/queue/adapters/`.
- PostgreSQL has a visibility timeout of 30 seconds and three retries:
  `packages/queue/adapters/postgres.adapter.ts`.

After:

```text
`createQueue('emails')` returns a `MessageQueue<T>` for RabbitMQ, Redis, PostgreSQL or Deno KV. It
selects RabbitMQ when the environment has a connection for it, then Redis, then Deno KV. Set
`provider: QueueProvider.Postgres` to use PostgreSQL. With PostgreSQL, another worker can claim an
unfinished message 30 seconds after the first claim. A message whose handler fails on the fourth
delivery goes to the dead letter store.
```

The first sentence of the old text is an image. "Best available" hides the order, and the reader
cannot see that PostgreSQL needs an option.

### Example: a heading in the services page

| Before                            | After                               | Reason                                            |
| --------------------------------- | ----------------------------------- | ------------------------------------------------- |
| `Two ways to construct a service` | `defineService` and `createService` | The heading names the two functions to search for |

## Common Pitfalls

- **Writing before reading.** The text then repeats what similar products claim. Start with the list
  of facts.
- **Passing the check and stopping.** The check finds words. It cannot find a false default or a
  missing limit, so compare the text with the source.
- **Replacing a forbidden word with a synonym.** The sentence still has no fact. Name the behavior
  or delete the sentence.
- **Documenting bugs or caveats in public pages.** Public surfaces must read as production-ready
  software (`R-COPY-PRODUCTION`). Track defects, unfinished capabilities, and room for improvement
  in GitHub issues or internal notes, never in user-facing copy.
- **Losing a fact to pass.** A shorter opening or a new heading can drop a default, a limit or a
  condition. Move it into the next paragraph.
- **Adding an exception to pass.** An exception is for a quotation or a fixed name.
- **Raising a number in the baseline.** A higher number is a defect in the change. Fix the text.

## Reference Files

| File                                              | Load when                                  |
| ------------------------------------------------- | ------------------------------------------ |
| `docs/architecture/doctrine/12-public-writing.md` | Before writing, and for each disputed rule |
| `docs/architecture/doctrine/02-public-surface.md` | The text is a README or JSDoc              |
| `.llm/tools/docs/copy-policy.ts`                  | A finding looks wrong                      |
| `.agents/skills/slop-sense/catalogue.md`          | The second pass on finished text           |
| `.llm/harness/archetypes/SCOPE-docs.md`           | The change is a documentation changeset    |

## Checklist

- [ ] Each claim, default and number has a file that proves it.
- [ ] `deno task docs:copy <file>` reports nothing that this change added.
- [ ] The headings alone describe the page.
- [ ] No sentence would fit another framework unchanged.
- [ ] No bugs, caveats, internal issue numbers, or "room for improvement" notes appear in
  public-facing text (`R-COPY-PRODUCTION`).
- [ ] Open questions, bugs, and gaps are filed as GitHub issues or internal notes, never guessed or
  published as caveats.
