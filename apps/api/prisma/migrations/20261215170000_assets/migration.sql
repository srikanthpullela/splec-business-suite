-- Assets: company equipment (tag AST-0001 per company), who has it and its handover history.
-- Photos, invoices and warranty cards are attachments (asset_id).

-- CreateEnum
CREATE TYPE "AssetCategory" AS ENUM ('LAPTOP', 'DESKTOP', 'MONITOR', 'PHONE', 'TABLET', 'ACCESSORY', 'NETWORKING', 'FURNITURE', 'SOFTWARE_LICENSE', 'VEHICLE', 'OTHER');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('IN_STOCK', 'ASSIGNED', 'IN_REPAIR', 'RETIRED', 'LOST');

-- AlterTable
ALTER TABLE "attachments" ADD COLUMN     "asset_id" UUID;

-- AlterTable: the next AST-#### number per company (never reused, like invoice numbers)
ALTER TABLE "company_profiles" ADD COLUMN     "asset_next_number" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "assets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "category" "AssetCategory" NOT NULL,
    "status" "AssetStatus" NOT NULL DEFAULT 'IN_STOCK',
    "brand" TEXT,
    "model" TEXT,
    "serial_number" TEXT,
    "location" TEXT,
    "purchase_date" DATE,
    "purchase_cost" DECIMAL(14,2),
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "vendor" TEXT,
    "warranty_until" DATE,
    "notes" TEXT,
    "assigned_to_id" UUID,
    "assigned_on" DATE,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_assignments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "membership_id" UUID,
    "assigned_on" DATE NOT NULL,
    "returned_on" DATE,
    "note" TEXT,
    "return_note" TEXT,
    "assigned_by_id" UUID,
    "returned_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assets_tenant_id_status_idx" ON "assets"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "assets_tenant_id_assigned_to_id_idx" ON "assets"("tenant_id", "assigned_to_id");

-- CreateIndex
CREATE UNIQUE INDEX "assets_tenant_id_number_key" ON "assets"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "asset_assignments_tenant_id_asset_id_assigned_on_idx" ON "asset_assignments"("tenant_id", "asset_id", "assigned_on");

-- CreateIndex
CREATE INDEX "asset_assignments_tenant_id_membership_id_idx" ON "asset_assignments"("tenant_id", "membership_id");

-- CreateIndex
CREATE INDEX "attachments_tenant_id_asset_id_idx" ON "attachments"("tenant_id", "asset_id");

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_returned_by_id_fkey" FOREIGN KEY ("returned_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- A file belongs to one ticket, expense or asset, or (while a new one is being written) to none yet.
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_one_owner";
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_one_owner" CHECK (num_nonnulls("task_id", "expense_id", "asset_id") <= 1);

-- A return can't come before the handover.
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_dates" CHECK ("returned_on" IS NULL OR "returned_on" >= "assigned_on");

-- Row-Level Security (forced, like every tenant table).
ALTER TABLE "assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "assets" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "assets"
  USING (tenant_id = app_current_tenant_id() OR app_is_system_context())
  WITH CHECK (tenant_id = app_current_tenant_id() OR app_is_system_context());

ALTER TABLE "asset_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_assignments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "asset_assignments"
  USING (tenant_id = app_current_tenant_id() OR app_is_system_context())
  WITH CHECK (tenant_id = app_current_tenant_id() OR app_is_system_context());

-- ── Assets are for directors: grant them to existing companies' Owner and Admin roles ──
-- roles has FORCE RLS, so enter system context for this migration session.
SELECT set_config('app.system_context', 'on', false);
UPDATE roles
  SET permissions = permissions || ARRAY(
    SELECT p FROM unnest(ARRAY['assets.view', 'assets.manage']::text[]) AS p WHERE NOT (p = ANY (permissions))
  )
  WHERE is_system AND key IN ('owner', 'admin');
SELECT set_config('app.system_context', '', false);
