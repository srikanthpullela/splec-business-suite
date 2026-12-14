ALTER TABLE "company_profiles" ADD COLUMN "weekly_director_email_enabled_at" TIMESTAMPTZ(3);

CREATE TABLE "director_email_deliveries" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenant_id" UUID NOT NULL,
  "available_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sent_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "director_email_deliveries_tenant_id_created_at_idx" ON "director_email_deliveries" ("tenant_id", "created_at");
ALTER TABLE "director_email_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "director_email_deliveries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "director_email_deliveries"
  USING (tenant_id = app_current_tenant_id() OR app_is_system_context())
  WITH CHECK (tenant_id = app_current_tenant_id() OR app_is_system_context());
