CREATE TABLE IF NOT EXISTS "cash_box_transfers" (
	"workspace_id" integer NOT NULL,
	"id" text NOT NULL,
	"from_cash_box" text NOT NULL,
	"to_cash_box" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"transfer_date" text NOT NULL,
	"notes" text,
	"created_by" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cash_box_transfers_workspace_id_id_pk" PRIMARY KEY("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shift_closures" (
	"workspace_id" integer NOT NULL,
	"id" text NOT NULL,
	"cash_box" text NOT NULL,
	"shift_date" text NOT NULL,
	"expected_balance" numeric(12, 2) NOT NULL,
	"counted_balance" numeric(12, 2) NOT NULL,
	"difference" numeric(12, 2) NOT NULL,
	"cash_collected" numeric(12, 2) DEFAULT '0' NOT NULL,
	"card_collected" numeric(12, 2) DEFAULT '0' NOT NULL,
	"transfer_collected" numeric(12, 2) DEFAULT '0' NOT NULL,
	"expenses_total" numeric(12, 2) DEFAULT '0' NOT NULL,
	"notes" text,
	"closed_by" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "shift_closures_workspace_id_id_pk" PRIMARY KEY("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_payments" (
	"workspace_id" integer NOT NULL,
	"id" text NOT NULL,
	"supplier_id" text NOT NULL,
	"supplier_name" text NOT NULL,
	"purchase_order_id" text,
	"amount" numeric(12, 2) NOT NULL,
	"payment_method" text NOT NULL,
	"cash_box" text NOT NULL,
	"payment_date" text NOT NULL,
	"notes" text,
	"paid_by" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_payments_workspace_id_id_pk" PRIMARY KEY("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "invoice_returns" (
	"workspace_id" integer NOT NULL,
	"id" text NOT NULL,
	"invoice_id" text NOT NULL,
	"work_order_id" text,
	"customer_name" text NOT NULL,
	"plate_number" text NOT NULL,
	"return_date" text NOT NULL,
	"reason" text NOT NULL,
	"restock_parts" boolean DEFAULT true NOT NULL,
	"returned_parts" jsonb NOT NULL,
	"service_credit_amount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"subtotal_credit" numeric(12, 2) NOT NULL,
	"tax_credit" numeric(12, 2) NOT NULL,
	"total_credit" numeric(12, 2) NOT NULL,
	"refund_amount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"refund_cash_box" text,
	"created_by" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_returns_workspace_id_id_pk" PRIMARY KEY("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "service_bookings" (
	"workspace_id" integer NOT NULL,
	"id" text NOT NULL,
	"kind" text DEFAULT 'appointment' NOT NULL,
	"customer_id" text NOT NULL,
	"customer_name" text NOT NULL,
	"vehicle_id" text NOT NULL,
	"vehicle_name" text NOT NULL,
	"plate_number" text NOT NULL,
	"scheduled_date" text NOT NULL,
	"scheduled_time" text,
	"requested_services" text NOT NULL,
	"estimated_cost" numeric(12, 2) DEFAULT '0' NOT NULL,
	"notes" text,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"work_order_id" text,
	"created_by" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "service_bookings_workspace_id_id_pk" PRIMARY KEY("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_counters" (
	"workspace_id" integer NOT NULL,
	"counter_key" text NOT NULL,
	"last_value" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_counters_workspace_id_counter_key_pk" PRIMARY KEY("workspace_id","counter_key")
);
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cash_box_transfers_workspace_id_workspaces_id_fk') THEN
		ALTER TABLE "cash_box_transfers" ADD CONSTRAINT "cash_box_transfers_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_closures_workspace_id_workspaces_id_fk') THEN
		ALTER TABLE "shift_closures" ADD CONSTRAINT "shift_closures_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supplier_payments_workspace_id_workspaces_id_fk') THEN
		ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_returns_workspace_id_workspaces_id_fk') THEN
		ALTER TABLE "invoice_returns" ADD CONSTRAINT "invoice_returns_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_bookings_workspace_id_workspaces_id_fk') THEN
		ALTER TABLE "service_bookings" ADD CONSTRAINT "service_bookings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workspace_counters_workspace_id_workspaces_id_fk') THEN
		ALTER TABLE "workspace_counters" ADD CONSTRAINT "workspace_counters_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "workshop_settings" ALTER COLUMN "vat_percentage" TYPE numeric(5, 2) USING ROUND("vat_percentage"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "workshop_settings" ALTER COLUMN "vat_percentage" SET DEFAULT '14';
--> statement-breakpoint
ALTER TABLE "parts" ALTER COLUMN "purchase_price" TYPE numeric(12, 2) USING ROUND("purchase_price"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "parts" ALTER COLUMN "purchase_price" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "parts" ALTER COLUMN "sale_price" TYPE numeric(12, 2) USING ROUND("sale_price"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "parts" ALTER COLUMN "sale_price" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "purchase_orders" ALTER COLUMN "total_amount" TYPE numeric(12, 2) USING ROUND("total_amount"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "purchase_orders" ALTER COLUMN "total_amount" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "work_orders" ALTER COLUMN "labor_total" TYPE numeric(12, 2) USING ROUND("labor_total"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "work_orders" ALTER COLUMN "labor_total" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "work_orders" ALTER COLUMN "parts_total" TYPE numeric(12, 2) USING ROUND("parts_total"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "work_orders" ALTER COLUMN "parts_total" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "work_orders" ALTER COLUMN "estimated_cost" TYPE numeric(12, 2) USING ROUND("estimated_cost"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "work_orders" ALTER COLUMN "estimated_cost" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "work_orders" ALTER COLUMN "final_cost" TYPE numeric(12, 2) USING ROUND("final_cost"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "work_orders" ALTER COLUMN "final_cost" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "subtotal" TYPE numeric(12, 2) USING ROUND("subtotal"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "subtotal" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "discount" TYPE numeric(12, 2) USING ROUND("discount"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "discount" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "tax_amount" TYPE numeric(12, 2) USING ROUND("tax_amount"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "tax_amount" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "total_amount" TYPE numeric(12, 2) USING ROUND("total_amount"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "total_amount" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "paid_amount" TYPE numeric(12, 2) USING ROUND("paid_amount"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "paid_amount" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "remaining_amount" TYPE numeric(12, 2) USING ROUND("remaining_amount"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "remaining_amount" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "amount" TYPE numeric(12, 2) USING ROUND("amount"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "expenses" ALTER COLUMN "amount" TYPE numeric(12, 2) USING ROUND("amount"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "cash_boxes" ALTER COLUMN "balance" TYPE numeric(12, 2) USING ROUND("balance"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "cash_boxes" ALTER COLUMN "balance" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "cash_box_transfers" ALTER COLUMN "amount" TYPE numeric(12, 2) USING ROUND("amount"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "shift_closures" ALTER COLUMN "expected_balance" TYPE numeric(12, 2) USING ROUND("expected_balance"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "shift_closures" ALTER COLUMN "counted_balance" TYPE numeric(12, 2) USING ROUND("counted_balance"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "shift_closures" ALTER COLUMN "difference" TYPE numeric(12, 2) USING ROUND("difference"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "shift_closures" ALTER COLUMN "cash_collected" TYPE numeric(12, 2) USING ROUND("cash_collected"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "shift_closures" ALTER COLUMN "cash_collected" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "shift_closures" ALTER COLUMN "card_collected" TYPE numeric(12, 2) USING ROUND("card_collected"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "shift_closures" ALTER COLUMN "card_collected" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "shift_closures" ALTER COLUMN "transfer_collected" TYPE numeric(12, 2) USING ROUND("transfer_collected"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "shift_closures" ALTER COLUMN "transfer_collected" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "shift_closures" ALTER COLUMN "expenses_total" TYPE numeric(12, 2) USING ROUND("expenses_total"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "shift_closures" ALTER COLUMN "expenses_total" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "supplier_payments" ALTER COLUMN "amount" TYPE numeric(12, 2) USING ROUND("amount"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "invoice_returns" ALTER COLUMN "service_credit_amount" TYPE numeric(12, 2) USING ROUND("service_credit_amount"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "invoice_returns" ALTER COLUMN "service_credit_amount" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "invoice_returns" ALTER COLUMN "subtotal_credit" TYPE numeric(12, 2) USING ROUND("subtotal_credit"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "invoice_returns" ALTER COLUMN "tax_credit" TYPE numeric(12, 2) USING ROUND("tax_credit"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "invoice_returns" ALTER COLUMN "total_credit" TYPE numeric(12, 2) USING ROUND("total_credit"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "invoice_returns" ALTER COLUMN "refund_amount" TYPE numeric(12, 2) USING ROUND("refund_amount"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "invoice_returns" ALTER COLUMN "refund_amount" SET DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "service_bookings" ALTER COLUMN "estimated_cost" TYPE numeric(12, 2) USING ROUND("estimated_cost"::numeric, 2);
--> statement-breakpoint
ALTER TABLE "service_bookings" ALTER COLUMN "estimated_cost" SET DEFAULT '0';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_orders_workspace_created_idx" ON "work_orders" USING btree ("workspace_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "invoices_workspace_created_idx" ON "invoices" USING btree ("workspace_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payments_workspace_created_idx" ON "payments" USING btree ("workspace_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "expenses_workspace_created_idx" ON "expenses" USING btree ("workspace_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activity_logs_workspace_created_idx" ON "activity_logs" USING btree ("workspace_id","created_at");
