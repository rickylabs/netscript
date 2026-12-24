# Drift

- **Scope.** The issue assumed that a generated project has database spans and lacks the text. It had no
  database span in any environment. `developmentTelemetry()` and its wiring in the scaffold are part of
  this change, for development only. Production is #3263.
- **Place of the switch.** The plan put `queryText: false` in `database/registry.ts`. `netscript db add`
  and `netscript db remove` write that file again, so the switch is in `database/<engine>/mod.ts`.
- **PostgreSQL adapter.** The connection handle of `instrument()` refuses two queries at the same time.
  Automatically named queries use `observe()`, which has no such limit.
- **Turso.** Its engine reads an unknown word in double quotes as a string. The cleaner keeps such a word
  only when it is a known table or column, a qualified name or an alias.
