-- Production hardening: run the API as a dedicated role that cannot bypass Row-Level Security.
--
-- Run ONCE as the database owner (the user your provider gave you), after `prisma migrate deploy`:
--   psql "$DIRECT_DATABASE_URL" -v app_password='<strong-password>' -f scripts/create-app-role.sql
-- Then point DATABASE_URL at splec_app / <strong-password> and keep DIRECT_DATABASE_URL (owner) for migrations.

SELECT format('CREATE ROLE splec_app LOGIN PASSWORD %L NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'splec_app') \gexec

GRANT USAGE ON SCHEMA public TO splec_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO splec_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO splec_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO splec_app;
-- Tables created by future migrations (run by the owner) are granted automatically.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO splec_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO splec_app;
REVOKE ALL ON TABLE _prisma_migrations FROM splec_app;
