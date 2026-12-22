# RFC 0019 W7 Worklog (`#2797`)

## 2026-12-22 — Research & Plan-Gate Preparation
- Merged W6 (`#3219`) into `origin/next` (`abb2b0e1317df8c4e5d199e1c52be540a19c88e9`), closed `#2796` as `completed` with `status:shipped`, logged in `lanes.md`.
- Cut `feat/drizzle-w7-multi-engine` cleanly from `origin/next` (`abb2b0e13`).
- Probed all upstream drivers and Drizzle v1 subpaths empirically in Deno 2.9.8:
  - `node:sqlite` + `drizzle-orm/node-sqlite`: LIVE OK.
  - `@tursodatabase/database@0.8.4` (`await db.connect()`) + `drizzle-orm/tursodatabase/database`: LIVE OK.
  - `@tursodatabase/sync@0.8.4` + `drizzle-orm/tursodatabase-sync` and `@tursodatabase/serverless@1.4.1` + `drizzle-orm/tursodatabase-serverless`: LOADED OK.
  - `mysql2@^3.27.0` + `drizzle-orm/mysql2` and `mssql@12.8.9` + `drizzle-orm/node-mssql`: LOADED OK.
  - `@electric-sql/pglite@0.4.3` + `drizzle-orm/postgres/pglite`: FAILED `db.transaction` (`TypeError: s is not a function`) -> GATED.
  - `drizzle-orm@1.0.0` GA: not yet published (`rc: 1.0.0-rc.6`) -> MSSQL `RQBv2` GATED.
  - `@better-auth/drizzle-adapter@1.7.31`: supports `'pg' | 'mysql' | 'sqlite'` only -> MSSQL uses conformance-tested Drizzle QB Better Auth adapter via `createAdapterFactory`.
  - DinD (`DOCKER_HOST=tcp://netscript-dind:2375`): Docker 28.5.2 x86_64 live with cached PG 18, MySQL 8.x, and SQL Server 2022 images.
- Authored `.llm/runs/rfc-0019-w7/{research,plan,drift,worklog}.md` for independent Pass-1 Plan-Gate (`claude-opus-5-6` `xhigh`).
