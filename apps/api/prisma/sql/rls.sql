-- Row-Level Security for tenant isolation (idempotent; safe to re-run).
--
-- The API sets these transaction-local settings before touching tenant data:
--   app.current_tenant_id  – the company the request is acting in
--   app.current_user_id    – the authenticated user (lets users list their own memberships)
--   app.system_context     – 'on' only inside audited system jobs (outbox dispatcher, platform admin)
-- Missing settings resolve to NULL, so a query without tenant context sees NO rows (fail closed).

CREATE OR REPLACE FUNCTION app_current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.current_tenant_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app_current_user_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app_is_system_context() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT COALESCE(current_setting('app.system_context', true), '') = 'on' $$;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND c.column_name = 'tenant_id'
      AND t.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', r.table_name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', r.table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant_id() OR app_is_system_context()) '
      'WITH CHECK (tenant_id = app_current_tenant_id() OR app_is_system_context())',
      r.table_name
    );
  END LOOP;
END
$$;

-- A signed-in user may read their own memberships across companies (company switcher).
DROP POLICY IF EXISTS membership_self_read ON memberships;
CREATE POLICY membership_self_read ON memberships FOR SELECT USING (user_id = app_current_user_id());

-- ...and the matching role / tenant profile rows needed to render that switcher.
DROP POLICY IF EXISTS role_member_read ON roles;
CREATE POLICY role_member_read ON roles FOR SELECT USING (
  EXISTS (SELECT 1 FROM memberships m WHERE m.role_id = roles.id AND m.user_id = app_current_user_id())
);
