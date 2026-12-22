-- Car Service Zone — PostgreSQL Least-Privilege & Optional RLS Hardening Script
-- Run manually as SQL_ADMIN_USER (DBA) after applying Drizzle migrations.
-- Replace :app_user with your runtime SQL_USER name (e.g. csz_app).

-- 1) Ensure runtime user has DML permissions ONLY (no DDL / DROP / ALTER / SUPERUSER)
-- REVOKE CREATE ON SCHEMA public FROM PUBLIC;
-- REVOKE ALL ON DATABASE current_database() FROM csz_app;
-- GRANT CONNECT ON DATABASE current_database() TO csz_app;
-- GRANT USAGE ON SCHEMA public TO csz_app;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO csz_app;
-- GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO csz_app;
-- ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO csz_app;
-- ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO csz_app;

-- 2) Defense-in-depth unique index on lowercase username (when not null)
CREATE UNIQUE INDEX IF NOT EXISTS "users_username_lower_unique_idx"
  ON "users" (lower("username"))
  WHERE "username" IS NOT NULL;

-- 3) Optional PostgreSQL Row Level Security (RLS) templates
-- Enable ONLY after updating server DB calls to run SET LOCAL app.workspace_id = '<id>'
-- inside each authenticated request transaction.
--
-- ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE vehicles ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE parts ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE work_orders ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE cash_boxes ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE staff_members ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE workshop_settings ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE uploaded_files ENABLE ROW LEVEL SECURITY;
--
-- CREATE POLICY workspace_isolation_customers ON customers
--   USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::integer)
--   WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::integer);
