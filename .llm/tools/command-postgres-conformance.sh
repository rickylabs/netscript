#!/usr/bin/env bash
# Provision only a temporary native PostgreSQL instance owned by this gate.
set -euo pipefail
repo_root=$(pwd)
provider_bin=${COMMAND_POSTGRES_BIN:-$(pg_config --bindir)}
provider_run=$(mktemp -d)
export COMMAND_POSTGRES_SOCKET="$provider_run/socket"
export PGUSER
PGUSER=$(id -un)
mkdir -p "$COMMAND_POSTGRES_SOCKET"
cleanup() {
  "$provider_bin/pg_ctl" -D "$provider_run/data" -m immediate stop > "$provider_run/stop.log" 2>&1 || true
  rm -rf "$provider_run"
}
trap cleanup EXIT
"$provider_bin/initdb" -D "$provider_run/data" --no-locale --auth=trust > "$provider_run/init.log" 2>&1
PGPORT=$(deno eval 'const l = Deno.listen({ hostname: "127.0.0.1", port: 0 }); console.log(l.addr.port); l.close();')
export PGPORT
# Listen on both isolated Unix socket and ephemeral loopback TCP for Drizzle + postgres.js clients.
"$provider_bin/pg_ctl" -D "$provider_run/data" -l "$provider_run/server.log" \
  -o "-k $COMMAND_POSTGRES_SOCKET -h 127.0.0.1 -p $PGPORT" start > "$provider_run/start.log" 2>&1
export COMMAND_POSTGRES_URL="postgresql://${PGUSER}@127.0.0.1:${PGPORT}/postgres"
export DRIZZLE_POSTGRES_URL="$COMMAND_POSTGRES_URL"

fixture="$repo_root/packages/database/tests/fixtures/command-store"
psql_cmd=("$provider_bin/psql" -X -h "$COMMAND_POSTGRES_SOCKET" -p "$PGPORT" -d postgres -v ON_ERROR_STOP=1)
"${psql_cmd[@]}" -f "$fixture/migration.sql" > "$provider_run/migrate.log"

run_command_suite() {
  local schema=$1 suite=$2 recovery=$3
  printf '\nPostgreSQL %s schema, %s\n' "$schema" "$suite"
  COMMAND_POSTGRES_RECOVERY="$recovery" \
    deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- \
      --allow-all "packages/database/tests/${suite}_test.ts"
}

# Command writes must remain atomic under both versions of the outbox schema.
"${psql_cmd[@]}" -f "$fixture/relay-recovery-migration.sql"
run_command_suite recovery commands-postgres 1
run_command_suite recovery commands-relay-postgres 1

# Rollback itself refuses unresolved leases, parked rows or pending callbacks.
"${psql_cmd[@]}" -f "$fixture/relay-recovery-rollback.sql"
run_command_suite legacy commands-postgres 0
run_command_suite legacy commands-relay-postgres 0

# Drizzle ns_sagas atomic transition, compensation retry, C5 relay cohort, and process crash suites.
deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- \
  --unstable-kv --allow-all plugins/sagas/tests/runtime/saga-relay-cohort-postgres_test.ts
deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- \
  --unstable-kv --allow-all plugins/sagas/tests/runtime/publish-process-postgres_test.ts
deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- \
  --unstable-kv --allow-all plugins/sagas/tests/runtime/projected-receipt-postgres_test.ts
