ALTER TABLE "users" ADD COLUMN "secondary_email" TEXT;
ALTER TABLE "outbox_events" ADD COLUMN "task_email_sent_at" TIMESTAMPTZ(3);
