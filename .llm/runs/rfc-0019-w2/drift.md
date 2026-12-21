# Decisions and drift

The frozen RFC describes stable Drizzle v1. W0 qualified the RC.6 preview for work on
`next`. Use exact preview pins. Keep the workspace version aligned with its current
members. No preview or stable publication is authorized.

The RFC's pagination prose names the package. Issue 2792 and the RFC's final review
place `cursorPage` alongside `crudSchemas` on `@netscript/database-drizzle/dto`.
Keep both there and avoid duplicate root exports. The application browser alias
`@database/dto` continues to resolve only to emitted Zod.

## Slice 1

Standalone doc lint rejected a reference to the kernel's private-to-this-entry
`DbDialect`. The space contract now names the five supported engines explicitly.
PGlite is still gated. No doc exception or kernel change was needed.

Adding the workspace member required mirroring four npm catalog entries in the Expo
standalone reference and refreshing the Expo and desktop lock records for the two
JSR dependencies. The Fresh UI private lock refresh also normalized npm peer graph
keys without upgrading existing package versions. The root lock now records the
optional Drizzle peers of Better Auth. The runtime graph check must distinguish
resolved module imports from workspace-wide peer metadata. The existing OpenTelemetry
and TanStack peer warnings remain. See [scope](supervisor.md) for the commands and paths.

The original `orderSpaces<T>` result promised to preserve extra caller fields, which
would also preserve mutable accessors. The result now exposes validated
`DbSpaceDescriptor<T['schema']>` snapshots with the original schema inference.
The view graph checks declared sources. Only a live adapter can prove catalog
dependencies and grants, including a tenant filter over a shared materialized view.
