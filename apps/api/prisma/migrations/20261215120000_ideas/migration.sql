-- Ideas: groups, markdown ideas, comments (threads may quote a passage), images.

-- CreateTable
CREATE TABLE "idea_groups" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "color" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "idea_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ideas" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "group_id" UUID,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "excerpt" TEXT NOT NULL DEFAULT '',
    "author_id" UUID,
    "updated_by_id" UUID,
    "last_activity_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ideas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idea_comments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "idea_id" UUID NOT NULL,
    "parent_id" UUID,
    "author_id" UUID,
    "body" TEXT NOT NULL,
    "anchor_quote" TEXT,
    "anchor_prefix" TEXT,
    "anchor_suffix" TEXT,
    "anchor_start" INTEGER,
    "resolved_at" TIMESTAMPTZ(3),
    "resolved_by_id" UUID,
    "edited_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idea_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idea_images" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "idea_id" UUID,
    "uploaded_by_id" UUID,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idea_images_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "idea_groups_tenant_id_name_key" ON "idea_groups"("tenant_id", "name");

-- CreateIndex
CREATE INDEX "ideas_tenant_id_last_activity_at_idx" ON "ideas"("tenant_id", "last_activity_at");

-- CreateIndex
CREATE INDEX "ideas_tenant_id_group_id_last_activity_at_idx" ON "ideas"("tenant_id", "group_id", "last_activity_at");

-- CreateIndex
CREATE INDEX "idea_comments_tenant_id_idea_id_created_at_idx" ON "idea_comments"("tenant_id", "idea_id", "created_at");

-- CreateIndex
CREATE INDEX "idea_comments_parent_id_idx" ON "idea_comments"("parent_id");

-- CreateIndex
CREATE INDEX "idea_images_tenant_id_idea_id_idx" ON "idea_images"("tenant_id", "idea_id");

-- CreateIndex
CREATE INDEX "idea_images_tenant_id_created_at_idx" ON "idea_images"("tenant_id", "created_at");

-- AddForeignKey
ALTER TABLE "idea_groups" ADD CONSTRAINT "idea_groups_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_groups" ADD CONSTRAINT "idea_groups_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ideas" ADD CONSTRAINT "ideas_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ideas" ADD CONSTRAINT "ideas_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "idea_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ideas" ADD CONSTRAINT "ideas_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ideas" ADD CONSTRAINT "ideas_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_comments" ADD CONSTRAINT "idea_comments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_comments" ADD CONSTRAINT "idea_comments_idea_id_fkey" FOREIGN KEY ("idea_id") REFERENCES "ideas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_comments" ADD CONSTRAINT "idea_comments_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "idea_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_comments" ADD CONSTRAINT "idea_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_comments" ADD CONSTRAINT "idea_comments_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_images" ADD CONSTRAINT "idea_images_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_images" ADD CONSTRAINT "idea_images_idea_id_fkey" FOREIGN KEY ("idea_id") REFERENCES "ideas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_images" ADD CONSTRAINT "idea_images_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Row-Level Security: tenant isolation, as for every tenant table.
ALTER TABLE "idea_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "idea_groups" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "idea_groups"
  USING (tenant_id = app_current_tenant_id() OR app_is_system_context())
  WITH CHECK (tenant_id = app_current_tenant_id() OR app_is_system_context());

ALTER TABLE "ideas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ideas" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ideas"
  USING (tenant_id = app_current_tenant_id() OR app_is_system_context())
  WITH CHECK (tenant_id = app_current_tenant_id() OR app_is_system_context());

ALTER TABLE "idea_comments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "idea_comments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "idea_comments"
  USING (tenant_id = app_current_tenant_id() OR app_is_system_context())
  WITH CHECK (tenant_id = app_current_tenant_id() OR app_is_system_context());

ALTER TABLE "idea_images" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "idea_images" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "idea_images"
  USING (tenant_id = app_current_tenant_id() OR app_is_system_context())
  WITH CHECK (tenant_id = app_current_tenant_id() OR app_is_system_context());

-- ── Ideas are for directors: grant them to existing companies' Owner and Admin roles ──
-- roles has FORCE RLS, so enter system context for this migration session.
SELECT set_config('app.system_context', 'on', false);
UPDATE roles
  SET permissions = permissions || ARRAY(
    SELECT p FROM unnest(ARRAY['ideas.view', 'ideas.contribute', 'ideas.manage']::text[]) AS p WHERE NOT (p = ANY (permissions))
  )
  WHERE is_system AND key IN ('owner', 'admin');
SELECT set_config('app.system_context', '', false);
