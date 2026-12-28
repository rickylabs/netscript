// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { defineCdcStreamProjection } from '@netscript/database-drizzle-postgres/realtime';

// #region sample
export const live = defineCdcStreamProjection({
  space: 'members',
  name: 'live',
  tables: [{ //@tables
    table: 'members',
    pkColumns: ['tenant_id', 'id'],
    tenantColumn: 'tenant_id',
  }],
  fields: ['id', 'name', 'role'], //@fields
  routingKey: (row) => `tenant:${row.tenant_id}:members`, //@key
});
// #endregion
