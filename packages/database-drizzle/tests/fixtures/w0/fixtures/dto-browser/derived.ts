import { pgPolicy, pgTable, text } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createSelectSchema } from "drizzle-orm/zod";
const people = pgTable(
  "people",
  { name: text().notNull() },
  () => [
    pgPolicy("tenant_policy", { using: sql`current_user='policy_sentinel'` }),
  ],
);
export const schema = createSelectSchema(people, {
  name: (z) => z.min(2).max(12),
});
