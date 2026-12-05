import { and, eq, isNotNull, or } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import type { FriendCard } from "@/lib/profile/schemas";

// A friendship is one row per pair, stored with userA < userB.
function pair(a: string, b: string) {
  return a < b ? { userA: a, userB: b } : { userA: b, userB: a };
}

function pairWhere(a: string, b: string) {
  const { userA, userB } = pair(a, b);
  return and(eq(schema.connections.userA, userA), eq(schema.connections.userB, userB));
}

export type RequestResult =
  | { kind: "sent"; name: string }
  | { kind: "accepted"; name: string }
  | { kind: "already_friends"; name: string }
  | { kind: "already_requested"; name: string }
  | { kind: "not_on_buddy" }
  | { kind: "self" };

export async function requestFriend(db: Db, fromUserId: string, email: string): Promise<RequestResult> {
  const [target] = await db
    .select({ id: schema.users.id, name: schema.users.name })
    .from(schema.users)
    .where(eq(schema.users.email, email.trim().toLowerCase()));
  if (!target) return { kind: "not_on_buddy" };
  if (target.id === fromUserId) return { kind: "self" };

  const [existing] = await db.select().from(schema.connections).where(pairWhere(fromUserId, target.id));
  if (existing?.status === "accepted") return { kind: "already_friends", name: target.name };
  if (existing && existing.requestedBy === fromUserId) return { kind: "already_requested", name: target.name };
  if (existing) {
    // They already asked us, so asking back is a yes.
    await acceptFriend(db, fromUserId, target.id);
    return { kind: "accepted", name: target.name };
  }

  await db.insert(schema.connections).values({ ...pair(fromUserId, target.id), requestedBy: fromUserId });
  return { kind: "sent", name: target.name };
}

// Only the person who received the request can accept it.
export async function acceptFriend(db: Db, userId: string, requesterId: string) {
  const updated = await db
    .update(schema.connections)
    .set({ status: "accepted" })
    .where(
      and(
        pairWhere(userId, requesterId),
        eq(schema.connections.status, "pending"),
        eq(schema.connections.requestedBy, requesterId),
      ),
    )
    .returning({ userA: schema.connections.userA });
  return updated.length > 0;
}

// Declines an incoming request, cancels an outgoing one, or removes a friend.
export async function removeConnection(db: Db, userId: string, otherId: string) {
  await db.delete(schema.connections).where(pairWhere(userId, otherId));
}

export type Person = { id: string; name: string; email: string; pictureUrl: string | null };
export type Friend = Person & { card: FriendCard | null };

export async function listConnections(db: Db, userId: string) {
  const rows = await db
    .select({
      userA: schema.connections.userA,
      userB: schema.connections.userB,
      status: schema.connections.status,
      requestedBy: schema.connections.requestedBy,
    })
    .from(schema.connections)
    .where(or(eq(schema.connections.userA, userId), eq(schema.connections.userB, userId)));

  const otherIds = rows.map((r) => (r.userA === userId ? r.userB : r.userA));
  const people = new Map<string, Person>();
  for (const id of otherIds) {
    const [p] = await db
      .select({
        id: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        pictureUrl: schema.users.pictureUrl,
      })
      .from(schema.users)
      .where(eq(schema.users.id, id));
    if (p) people.set(id, p);
  }

  const cards = new Map((await getFriendCards(db, userId)).map((f) => [f.userId, f.card]));
  const friends: Friend[] = [];
  const incoming: Person[] = [];
  const outgoing: Person[] = [];
  for (const row of rows) {
    const person = people.get(row.userA === userId ? row.userB : row.userA);
    if (!person) continue;
    if (row.status === "accepted") friends.push({ ...person, card: cards.get(person.id) ?? null });
    else if (row.requestedBy === userId) outgoing.push(person);
    else incoming.push(person);
  }
  return { friends, incoming, outgoing };
}

// The only way an agent sees anything about other people: approved Friend Cards of accepted
// friends. Full Profiles are never read here.
export async function getFriendCards(db: Db, userId: string) {
  const accepted = await db
    .select({ userA: schema.connections.userA, userB: schema.connections.userB })
    .from(schema.connections)
    .where(
      and(
        eq(schema.connections.status, "accepted"),
        or(eq(schema.connections.userA, userId), eq(schema.connections.userB, userId)),
      ),
    );

  const result: { userId: string; name: string; card: FriendCard }[] = [];
  for (const row of accepted) {
    const friendId = row.userA === userId ? row.userB : row.userA;
    const [found] = await db
      .select({ card: schema.friendCards.card, name: schema.users.name })
      .from(schema.friendCards)
      .innerJoin(schema.users, eq(schema.users.id, schema.friendCards.userId))
      .where(and(eq(schema.friendCards.userId, friendId), isNotNull(schema.friendCards.approvedAt)));
    if (found) result.push({ userId: friendId, name: found.name, card: found.card as FriendCard });
  }
  return result;
}
