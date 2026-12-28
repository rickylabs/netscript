import { join } from '@std/path';
import { runDrizzleCheck } from '../../src/kernel/adapters/database/drizzle/control-plane-adapter.ts';

/** A small 0.0.x workspace with files in nested folders and one model of a plugin. */
export const SHOP = {
  'schema/schema.prisma': `datasource db {
  provider = "postgresql"
}
`,
  'schema/shop/item.prisma': `model Item {
  id     Int    @id
  state  String @db.VarChar(20)
  amount Int
  items  Entry[]

  @@index([amount], map: "item_amount")
}
`,
  'schema/shop/deep/entry.prisma': `model Entry {
  id     Int  @id
  itemId Int
  item   Item @relation(fields: [itemId], references: [id])
}
`,
  'schema/auth.prisma': `model AuthVerification {
  id String @id @db.VarChar(191)

  @@map("auth_verifications")
}
`,
};
/** Tables that Prisma creates for the models of the application. */
export const SHOP_SQL: string = `CREATE TABLE "Item" (
    "id" INTEGER NOT NULL,
    "state" VARCHAR(20) NOT NULL,
    "amount" INTEGER NOT NULL,

    CONSTRAINT "Item_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Entry" (
    "id" INTEGER NOT NULL,
    "itemId" INTEGER NOT NULL,

    CONSTRAINT "Entry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "item_amount" ON "Item"("amount");
ALTER TABLE "Entry" ADD CONSTRAINT "Entry_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
`;
/** A plugin table, so that each test also sees whether the plugin spaces changed. */
export const PLUGIN_SQL: string = `CREATE TABLE "auth_verifications" (
    "id" VARCHAR(191) NOT NULL,
    "identifier" VARCHAR(255) NOT NULL,
    "value" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auth_verifications_pkey" PRIMARY KEY ("id")
);
`;

/** Compare a database with the spaces of a workspace, as `netscript db check --live` does. */
export async function checkLive(
  root: string,
  url: string,
  plugins: readonly string[] = [],
): ReturnType<typeof runDrizzleCheck> {
  return await runDrizzleCheck({
    projectRoot: root,
    workspaceDir: join(root, 'database', 'postgres'),
    target: 'main',
    engine: 'postgres',
    live: true,
    connectionUrl: url,
    includePluginSpaces: plugins,
  });
}

/** Leave the random id out that Drizzle Kit gives each snapshot. */
export function withoutSnapshotIds(
  files: Readonly<Record<string, string>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).map((
      [path, text],
    ) => [path, path.endsWith('snapshot.json') ? text.replace(/^ {2}"id": .*$/m, '') : text]),
  );
}
