# Decisions and drift

The frozen RFC describes stable Drizzle v1. W0 qualified the RC.6 preview for work on
`next`. Use exact preview pins. Keep the workspace version aligned with its current
members. No preview or stable publication is authorized.

The RFC's pagination prose names the package. Issue 2792 and the RFC's final review
place `cursorPage` alongside `crudSchemas` on `@netscript/database-drizzle/dto`.
Keep both there and avoid duplicate root exports. The application browser alias
`@database/dto` continues to resolve only to emitted Zod.
