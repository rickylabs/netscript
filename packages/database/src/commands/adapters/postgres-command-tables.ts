const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;

/** SQL names of the command tables, ready to embed in a statement. */
export type PostgresCommandTables = Readonly<{
  receipt: string;
  audit: string;
  outbox: string;
}>;

/**
 * Name the command tables in one schema. The schema is the only configured identifier that enters
 * command SQL, so it is checked here and quoted. Without it the names stay unqualified and the
 * connection's `search_path` decides.
 */
export function postgresCommandTables(schema: string | undefined): PostgresCommandTables {
  if (schema !== undefined && (typeof schema !== 'string' || !IDENTIFIER.test(schema))) {
    throw new TypeError(
      '[netscript.command.postgres] schema must be one PostgreSQL identifier: letters, digits and underscores, at most 63 characters',
    );
  }
  const prefix = schema === undefined ? '' : `"${schema}".`;
  return Object.freeze({
    receipt: `${prefix}netscript_command_receipt`,
    audit: `${prefix}netscript_command_audit`,
    outbox: `${prefix}netscript_command_outbox`,
  });
}
