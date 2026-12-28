# Drizzle integration

This package follows Archetype #2 for integrations.

A target owns a database connection configuration. A space owns one schema or table
prefix and its migration history. Applications supply typed Drizzle objects at the
composition boundary. The schema inspector reads physical names and foreign keys.
The application layer checks those facts against declared dependencies before it
returns an execution order. It has no driver access.

PostgreSQL spaces own schemas. A target may adopt a single public schema. MySQL,
Turso and SQLite use table prefixes for naming. Prefixes provide no access control.
Regular PostgreSQL views must run with the caller's rights. The database adapter
must check an existing view against the live catalog before serving it to tenants.
Declared view sources identify dependencies for ordering and invalidation. The
descriptor cannot prove that a SQL query filters tenant data. A tenant projection
over a shared materialized view requires a verified filter and explicit grants.
The extension descriptor carries typed helpers and requirements. The migration
owner decides which approved extensions to install.
