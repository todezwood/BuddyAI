import { and, eq, gte, isNotNull, lt, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { schema, type Db } from "@/lib/db";
import type { PlanRow } from "./merge";

const { events, invitations, negotiations, users } = schema;

// Plans the user's Buddy agreed with a friend's Buddy, starting in [from, to). Either side
// of the invitation sees it; friendName is the other person.
export async function getScheduledPlans(db: Db, userId: string, from: Date, to: Date): Promise<PlanRow[]> {
  const sender = alias(users, "sender");
  const receiver = alias(users, "receiver");
  const rows = await db
    .select({
      invitationId: invitations.id,
      fromUser: invitations.fromUser,
      title: events.title,
      url: events.url,
      venue: events.venue,
      start: negotiations.finalStart,
      end: negotiations.finalEnd,
      calendarEventId: negotiations.calendarEventId,
      senderName: sender.name,
      receiverName: receiver.name,
    })
    .from(invitations)
    .innerJoin(negotiations, eq(negotiations.invitationId, invitations.id))
    .innerJoin(events, eq(events.id, invitations.eventId))
    .innerJoin(sender, eq(sender.id, invitations.fromUser))
    .innerJoin(receiver, eq(receiver.id, invitations.toUser))
    .where(
      and(
        eq(invitations.status, "scheduled"),
        or(eq(invitations.fromUser, userId), eq(invitations.toUser, userId)),
        isNotNull(negotiations.finalStart),
        gte(negotiations.finalStart, from),
        lt(negotiations.finalStart, to),
      ),
    );

  return rows.map((r) => ({
    invitationId: r.invitationId,
    title: r.title,
    url: r.url,
    venue: r.venue,
    start: r.start!,
    end: r.end,
    friendName: r.fromUser === userId ? r.receiverName : r.senderName,
    calendarEventId: r.calendarEventId,
  }));
}
