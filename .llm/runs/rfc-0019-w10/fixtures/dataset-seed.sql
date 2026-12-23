-- RFC 0019 W10 pinned deterministic dataset seed for 1-vCPU guarded runtime verification.
-- Executed by migration_owner after buildPrincipalProvisioningSql creates roles and schema.
-- Seeds 8 tenants (tenant_1..tenant_8) with 16 rows per tenant (128 deterministic rows)
-- plus durable CDC side-effect audit tables for falsifiable deduplication verification.

CREATE TABLE IF NOT EXISTS bench.orders (
  tenant_id TEXT NOT NULL DEFAULT current_setting('netscript.tenant_id', true),
  id TEXT NOT NULL,
  status TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  secret TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);

ALTER TABLE bench.orders REPLICA IDENTITY FULL;
ALTER TABLE bench.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE bench.orders FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bench_orders_tenant_isolation ON bench.orders;
CREATE POLICY bench_orders_tenant_isolation
  ON bench.orders
  AS PERMISSIVE
  FOR ALL
  TO netscript_app_tenant
  USING (tenant_id = current_setting('netscript.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('netscript.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE bench.orders TO tenant_runtime, netscript_app_tenant;
GRANT SELECT ON TABLE bench.orders TO replication_reader;

CREATE TABLE IF NOT EXISTS bench.tenant_headers (
  tenant_id TEXT NOT NULL DEFAULT current_setting('netscript.tenant_id', true),
  display_name TEXT NOT NULL,
  tier TEXT NOT NULL,
  PRIMARY KEY (tenant_id)
);

ALTER TABLE bench.tenant_headers ENABLE ROW LEVEL SECURITY;
ALTER TABLE bench.tenant_headers FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bench_tenant_headers_isolation ON bench.tenant_headers;
CREATE POLICY bench_tenant_headers_isolation
  ON bench.tenant_headers
  AS PERMISSIVE
  FOR ALL
  TO netscript_app_tenant
  USING (tenant_id = current_setting('netscript.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('netscript.tenant_id', true));

GRANT SELECT ON TABLE bench.tenant_headers TO tenant_runtime, netscript_app_tenant;

CREATE OR REPLACE VIEW bench.active_orders_v
  WITH (security_invoker = true) AS
SELECT tenant_id, id, status, amount_cents
  FROM bench.orders
 WHERE status IN ('open', 'paid');

GRANT SELECT ON TABLE bench.active_orders_v TO tenant_runtime, netscript_app_tenant;

DROP MATERIALIZED VIEW IF EXISTS bench.tenant_order_totals_mv;
CREATE MATERIALIZED VIEW bench.tenant_order_totals_mv AS
SELECT tenant_id,
       COUNT(*)::int4 AS order_count,
       COALESCE(SUM(amount_cents), 0)::int4 AS total_cents
  FROM bench.orders
 GROUP BY tenant_id;

CREATE UNIQUE INDEX tenant_order_totals_mv_tenant_uidx
  ON bench.tenant_order_totals_mv (tenant_id);

REVOKE ALL ON TABLE bench.tenant_order_totals_mv FROM PUBLIC, tenant_runtime, netscript_app_tenant;

CREATE TABLE IF NOT EXISTS bench.cdc_applied_keys (
  idempotency_key TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bench.cdc_durable_log (
  seq SERIAL PRIMARY KEY,
  idempotency_key TEXT NOT NULL,
  order_id TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE bench.cdc_applied_keys, bench.cdc_durable_log FROM PUBLIC, tenant_runtime, netscript_app_tenant;

DROP PUBLICATION IF EXISTS ns_pub_bench_live;
CREATE PUBLICATION ns_pub_bench_live FOR TABLE bench.orders;

TRUNCATE TABLE bench.orders, bench.tenant_headers, bench.cdc_applied_keys, bench.cdc_durable_log;

INSERT INTO bench.tenant_headers (tenant_id, display_name, tier)
SELECT 'tenant_' || t::text,
       'Tenant ' || t::text,
       CASE WHEN t % 2 = 0 THEN 'enterprise' ELSE 'standard' END
  FROM generate_series(1, 8) AS t;

INSERT INTO bench.orders (tenant_id, id, status, amount_cents, secret)
SELECT 'tenant_' || t::text,
       'ord_t' || t::text || '_' || lpad(i::text, 2, '0'),
       CASE WHEN i % 2 = 0 THEN 'paid' ELSE 'open' END,
       (t * 1000) + (i * 100),
       'SECRET_TENANT_' || t::text || '_' || lpad(i::text, 2, '0')
  FROM generate_series(1, 8) AS t
 CROSS JOIN generate_series(1, 16) AS i;

REFRESH MATERIALIZED VIEW CONCURRENTLY bench.tenant_order_totals_mv;
