import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { agentDeps } from "@/lib/agents";
import { tick } from "@/lib/agents/runner";
import { scheduleScouts } from "@/lib/agents/scout";
import { db } from "@/lib/db";
import { log } from "@/lib/log";

export const maxDuration = 60;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get("x-cron-secret");
  if (!secret || !given) return false;
  const a = Buffer.from(secret);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Called every few minutes by a Replit Scheduled Deployment:
//   curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" "$APP_URL/api/agents/tick"
// Expires stale plans, queues each person's daily scout, and runs queued agent steps.
// ?probe=1 also logs from after() 20 seconds later, to check whether Autoscale keeps running
// work after the response is sent.
export async function POST(request: Request) {
  if (!authorized(request)) return new Response("Forbidden", { status: 403 });
  const deps = agentDeps();
  const scouts = await scheduleScouts(db, deps);
  const result = await tick(db, deps, { deadlineMs: 45_000 });
  log("agents", "tick", { ...result, scouts });
  if (new URL(request.url).searchParams.get("probe") === "1") {
    const sentAt = Date.now();
    after(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20_000));
      log("agents", "after probe", { delayMs: Date.now() - sentAt });
    });
  }
  return Response.json({ ...result, scouts });
}
