# Drift

- **Scope.** The issue assumed that a generated project has database spans and lacks the text. It had no
  database span in any environment. `developmentTelemetry()` and its wiring in the scaffold are part of
  this change, for development only. Production is #3263.
- **Place of the switch.** The plan put `queryText: false` in `database/registry.ts`. `netscript db add`
  and `netscript db remove` write that file again, so the switch is in `database/<engine>/mod.ts`.
- **PostgreSQL adapter.** The connection handle of `instrument()` refuses two queries at the same time.
  Automatically named queries use `observe()`, which has no such limit.
- **Double-quoted words.** The plan kept a word in double quotes when any table of the target had this
  name. The first review showed that Turso reads such a word as a string where the name is out of
  scope. The text now depends on the place of the word, for SQLite too. `cleanStatement` takes the
  tables with their columns instead of a flat set.
