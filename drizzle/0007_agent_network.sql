CREATE TABLE "agent_messages" (
	"message_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"context_id" uuid NOT NULL,
	"task_id" uuid,
	"role" text NOT NULL,
	"from_user" uuid,
	"to_user" uuid,
	"kind" text NOT NULL,
	"round" integer DEFAULT 1 NOT NULL,
	"parts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"dedupe_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_messages_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "agent_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"user_id" uuid,
	"plan_id" uuid,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_until" timestamp with time zone,
	"last_error" text,
	"claim_token" uuid,
	"dedupe_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"anchor" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'unread' NOT NULL,
	"context_anchor" integer,
	"proposal" integer,
	"hidden" boolean DEFAULT false NOT NULL,
	"dedupe_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_notices_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "plan_participants" (
	"plan_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"task_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"role" text NOT NULL,
	"task_state" text DEFAULT 'submitted' NOT NULL,
	"interested" boolean,
	"decline_reason" text,
	"bid" jsonb,
	"bid_round" integer,
	"calendar_checked" boolean,
	"attending" boolean DEFAULT false NOT NULL,
	"human_status" text,
	"why" text,
	CONSTRAINT "plan_participants_plan_id_user_id_pk" PRIMARY KEY("plan_id","user_id"),
	CONSTRAINT "plan_participants_task_id_unique" UNIQUE("task_id")
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organizer_id" uuid NOT NULL,
	"origin" text NOT NULL,
	"kind" text NOT NULL,
	"event_id" uuid,
	"title" text NOT NULL,
	"activity" text,
	"window_start" timestamp with time zone,
	"window_end" timestamp with time zone,
	"start_hour" integer,
	"duration_minutes" integer DEFAULT 120 NOT NULL,
	"status" text DEFAULT 'screening' NOT NULL,
	"round" integer DEFAULT 1 NOT NULL,
	"proposal" integer DEFAULT 0 NOT NULL,
	"min_accepts" integer DEFAULT 2 NOT NULL,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tried" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"round_deadline" timestamp with time zone,
	"final_start" timestamp with time zone,
	"final_end" timestamp with time zone,
	"calendar_event_id" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_messages" ADD CONSTRAINT "agent_messages_context_id_plans_id_fk" FOREIGN KEY ("context_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_messages" ADD CONSTRAINT "agent_messages_from_user_users_id_fk" FOREIGN KEY ("from_user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_messages" ADD CONSTRAINT "agent_messages_to_user_users_id_fk" FOREIGN KEY ("to_user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD CONSTRAINT "agent_tasks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD CONSTRAINT "agent_tasks_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_notices" ADD CONSTRAINT "chat_notices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_notices" ADD CONSTRAINT "chat_notices_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_participants" ADD CONSTRAINT "plan_participants_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_participants" ADD CONSTRAINT "plan_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_organizer_id_users_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_messages_context_idx" ON "agent_messages" USING btree ("context_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_tasks_dedupe_queued" ON "agent_tasks" USING btree ("dedupe_key") WHERE status = 'queued';--> statement-breakpoint
CREATE UNIQUE INDEX "agent_tasks_dedupe_scout" ON "agent_tasks" USING btree ("dedupe_key") WHERE kind = 'scout';--> statement-breakpoint
CREATE INDEX "agent_tasks_ready_idx" ON "agent_tasks" USING btree ("status","run_after");--> statement-breakpoint
CREATE INDEX "chat_notices_user_idx" ON "chat_notices" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "plan_participants_user_idx" ON "plan_participants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "plans_organizer_idx" ON "plans" USING btree ("organizer_id");--> statement-breakpoint
CREATE INDEX "plans_status_idx" ON "plans" USING btree ("status");