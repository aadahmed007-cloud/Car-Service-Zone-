ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "cancelled_at" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "cancelled_by" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "cancellation_reason" text;--> statement-breakpoint
INSERT INTO "workspace_counters" ("workspace_id", "counter_key", "last_value", "updated_at")
SELECT
  w."id" AS "workspace_id",
  'invoice' AS "counter_key",
  GREATEST(
    COALESCE(
      MAX(
        CASE
          WHEN substring(i."id" from '([0-9]+)(?:-[0-9A-Za-z]{2})?$') ~ '^[0-9]{1,9}$'
          THEN (substring(i."id" from '([0-9]+)(?:-[0-9A-Za-z]{2})?$'))::integer
          ELSE 0
        END
      ),
      0
    ),
    COUNT(i."id")::integer
  ) AS "last_value",
  NOW() AS "updated_at"
FROM "workspaces" w
LEFT JOIN "invoices" i ON i."workspace_id" = w."id"
GROUP BY w."id"
ON CONFLICT ("workspace_id", "counter_key") DO UPDATE
SET
  "last_value" = GREATEST("workspace_counters"."last_value", EXCLUDED."last_value"),
  "updated_at" = NOW();--> statement-breakpoint
INSERT INTO "workspace_counters" ("workspace_id", "counter_key", "last_value", "updated_at")
SELECT
  w."id" AS "workspace_id",
  'work_order' AS "counter_key",
  GREATEST(
    COALESCE(
      MAX(
        CASE
          WHEN substring(wo."id" from '([0-9]+)(?:-[0-9A-Za-z]{2})?$') ~ '^[0-9]{1,9}$'
          THEN (substring(wo."id" from '([0-9]+)(?:-[0-9A-Za-z]{2})?$'))::integer
          ELSE 0
        END
      ),
      0
    ),
    COUNT(wo."id")::integer
  ) AS "last_value",
  NOW() AS "updated_at"
FROM "workspaces" w
LEFT JOIN "work_orders" wo ON wo."workspace_id" = w."id"
GROUP BY w."id"
ON CONFLICT ("workspace_id", "counter_key") DO UPDATE
SET
  "last_value" = GREATEST("workspace_counters"."last_value", EXCLUDED."last_value"),
  "updated_at" = NOW();--> statement-breakpoint
INSERT INTO "workspace_counters" ("workspace_id", "counter_key", "last_value", "updated_at")
SELECT
  w."id" AS "workspace_id",
  'purchase_order' AS "counter_key",
  GREATEST(
    COALESCE(
      MAX(
        CASE
          WHEN substring(po."id" from '([0-9]+)$') ~ '^[0-9]{1,9}$'
          THEN (substring(po."id" from '([0-9]+)$'))::integer
          ELSE 0
        END
      ),
      0
    ),
    COUNT(po."id")::integer
  ) AS "last_value",
  NOW() AS "updated_at"
FROM "workspaces" w
LEFT JOIN "purchase_orders" po ON po."workspace_id" = w."id"
GROUP BY w."id"
ON CONFLICT ("workspace_id", "counter_key") DO UPDATE
SET
  "last_value" = GREATEST("workspace_counters"."last_value", EXCLUDED."last_value"),
  "updated_at" = NOW();
