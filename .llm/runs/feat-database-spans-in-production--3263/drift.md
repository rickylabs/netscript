# Drift

- **A query with a name of its own failed.** A call with `operationName` against the telemetry of a
  generated project ended with `Unknown database operation.`, and the query did not run. This came with
  #3265 and would now reach production. The five adapters take the name from the telemetry first.
- **The driver timed each query for nothing.** The PostgreSQL adapter installed its driver plugin also
  for the automatic telemetry, which records through `observe()`. The plugin is now only for an explicit
  `instrument()`.
- **Two records of one query.** A project that wraps a query with `instrument()` would have a second span
  from the automatic telemetry. The mark of a recorded query travels in the OpenTelemetry context. The
  first version used `AsyncLocalStorage`; the package allows Node imports only in its control plane.
- **Two processes are not comparable.** The first measurements compared two service processes. A control
  without spans in both showed a difference of 3 %. Both variants now run in one process, in turns.
- **Error codes of four engines.** The class of an error came from the SQLSTATE of PostgreSQL only, so a
  failed query of SQLite, Turso, MySQL or SQL Server had `unknown`. SQLite and Turso already report a
  `DbError`, and its code now counts. MySQL and SQL Server map the driver error inside the span. A driver
  error without an entry has the code that the caller gets, `db.connection.unavailable`, until #3269.
- **`run()` of a connection claims nothing.** It belongs to a connection of its own, so a query of the
  generated database inside it is another query.
