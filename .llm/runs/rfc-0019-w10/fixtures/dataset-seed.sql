-- RFC 0019 W10 pinned deterministic dataset seed for 1-vCPU guarded runtime verification.
-- Executed by migration_owner after buildPrincipalProvisioningSql creates roles and schema.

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

DROP PUBLICATION IF EXISTS ns_pub_bench_live;
CREATE PUBLICATION ns_pub_bench_live FOR TABLE bench.orders;

TRUNCATE TABLE bench.orders;

INSERT INTO bench.orders (tenant_id, id, status, amount_cents, secret)
VALUES
  ('tenant_a', 'ord_a_01', 'open', 1200, 'SECRET_TENANT_A_01'),
  ('tenant_a', 'ord_a_02', 'paid', 2400, 'SECRET_TENANT_A_02'),
  ('tenant_a', 'ord_a_03', 'open', 3600, 'SECRET_TENANT_A_03'),
  ('tenant_a', 'ord_a_04', 'paid', 4800, 'SECRET_TENANT_A_04'),
  ('tenant_a', 'ord_a_05', 'open', 6000, 'SECRET_TENANT_A_05'),
  ('tenant_a', 'ord_a_06', 'paid', 7200, 'SECRET_TENANT_A_06'),
  ('tenant_a', 'ord_a_07', 'open', 8400, 'SECRET_TENANT_A_07'),
  ('tenant_a', 'ord_a_08', 'paid', 9600, 'SECRET_TENANT_A_08'),
  ('tenant_a', 'ord_a_09', 'open', 10800, 'SECRET_TENANT_A_09'),
  ('tenant_a', 'ord_a_10', 'paid', 12000, 'SECRET_TENANT_A_10'),
  ('tenant_b', 'ord_b_01', 'open', 1500, 'SECRET_TENANT_B_01'),
  ('tenant_b', 'ord_b_02', 'paid', 3000, 'SECRET_TENANT_B_02'),
  ('tenant_b', 'ord_b_03', 'open', 4500, 'SECRET_TENANT_B_03'),
  ('tenant_b', 'ord_b_04', 'paid', 6000, 'SECRET_TENANT_B_04'),
  ('tenant_b', 'ord_b_05', 'open', 7500, 'SECRET_TENANT_B_05'),
  ('tenant_b', 'ord_b_06', 'paid', 9000, 'SECRET_TENANT_B_06'),
  ('tenant_b', 'ord_b_07', 'open', 10500, 'SECRET_TENANT_B_07'),
  ('tenant_b', 'ord_b_08', 'paid', 12000, 'SECRET_TENANT_B_08'),
  ('tenant_b', 'ord_b_09', 'open', 13500, 'SECRET_TENANT_B_09'),
  ('tenant_b', 'ord_b_10', 'paid', 15000, 'SECRET_TENANT_B_10');

REFRESH MATERIALIZED VIEW CONCURRENTLY bench.tenant_order_totals_mv;
