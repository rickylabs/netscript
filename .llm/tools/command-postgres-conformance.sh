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
# No network listener. The isolated Unix socket directory separates gate instances.
"$provider_bin/pg_ctl" -D "$provider_run/data" -l "$provider_run/server.log" -o "-k $COMMAND_POSTGRES_SOCKET -h ''" start > "$provider_run/start.log" 2>&1
PGPORT=$("$provider_bin/postgres" -D "$provider_run/data" -C port)
export PGPORT
# Install the contributed schema and deploy its generated migration in an isolated database.
deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --allow-all packages/database/tests/saga-command-postgres_test.ts
fixture="$repo_root/packages/database/tests/fixtures/command-store"
psql_cmd=("$provider_bin/psql" -X -h "$COMMAND_POSTGRES_SOCKET" -d postgres -v ON_ERROR_STOP=1)
"${psql_cmd[@]}" -f "$fixture/migration.sql" > "$provider_run/migrate.log"

# Trace ownership uses the Prisma version the CLI scaffolds and reads only the project table.
evidence="$provider_run/prisma-attribution.log"
COMMAND_POSTGRES_EVIDENCE="$evidence" \
  deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- \
    --allow-all packages/cli/src/kernel/templates/database/prisma-attribution-postgres_test.ts
cat "$evidence"

# Each generated client writes its own inner test log. Keep the runs sequential
# because they share tables, and show inner failures before cleanup removes them.
run_generated_suite() {
  local schema=$1 suite=$2 status=0
  local evidence="$provider_run/$schema-$suite.log"
  printf '\nPostgreSQL %s schema, %s\n' "$schema" "$suite"
  COMMAND_POSTGRES_RECOVERY="$3" COMMAND_POSTGRES_EVIDENCE="$evidence" \
    deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- \
      --allow-all "packages/database/tests/${suite}_test.ts" || status=$?
  if [[ -s "$evidence" ]]; then
    cat "$evidence"
  else
    echo "Missing generated-client evidence for $schema $suite" >&2
    return 1
  fi
  return "$status"
}

# Command writes must remain atomic under both versions of the outbox schema.
"${psql_cmd[@]}" -f "$fixture/relay-recovery-migration.sql"
run_generated_suite recovery commands-postgres 1
run_generated_suite recovery commands-relay-postgres 1

# Rollback itself refuses unresolved leases, parked rows or pending callbacks.
"${psql_cmd[@]}" -f "$fixture/relay-recovery-rollback.sql"
run_generated_suite legacy commands-postgres 0
run_generated_suite legacy commands-relay-postgres 0

"$provider_bin/psql" -h "$COMMAND_POSTGRES_SOCKET" -d postgres -v ON_ERROR_STOP=1 -f "$repo_root/packages/plugin-sagas-core/tests/fixtures/transition-store/runtime-migration.sql" > "$provider_run/saga-migrate.log" 2>&1
"$provider_bin/psql" -h "$COMMAND_POSTGRES_SOCKET" -d postgres -v ON_ERROR_STOP=1 -f "$repo_root/packages/plugin-sagas-core/tests/fixtures/transition-store/command-replay-migration.sql" >> "$provider_run/saga-migrate.log" 2>&1
deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --unstable-kv --allow-all packages/plugin-sagas-core/tests/prisma-transition-postgres_test.ts
deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --unstable-kv --allow-all packages/plugin-sagas-core/tests/saga-relay-cohort_test.ts

deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --unstable-kv --allow-all plugins/sagas/tests/runtime/publish-process-postgres_test.ts

deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --unstable-kv --allow-all plugins/sagas/tests/runtime/projected-receipt-postgres_test.ts
