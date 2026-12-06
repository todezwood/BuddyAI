import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { listConnections, type Person } from "@/lib/friends/store";
import { accept, remove } from "./actions";
import { AddFriendForm } from "./add-friend-form";
import { AppShell } from "../_components/app-shell";
import { BuddyAvatar } from "../_components/buddy-avatar";
import { friendColor } from "../_components/friend-color";

export default function FriendsPage() {
  return (
    <AppShell title="Friends">
      <Link href="/profile" className="-mt-4 order-first text-sm text-ink-muted underline underline-offset-2">
        ← Profile
      </Link>
      <p className="-mt-2 text-ink-muted">
        Your Buddy only talks to your friends&apos; Buddies, and they only ever see each
        other&apos;s Friend Cards.
      </p>
      <AddFriendForm />
      <Suspense fallback={<p className="text-ink-muted">Loading…</p>}>
        <Connections />
      </Suspense>
    </AppShell>
  );
}

async function Connections() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const { friends, incoming, outgoing } = await listConnections(db, user.id);

  return (
    <>
      {incoming.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">Requests for you</h2>
          {incoming.map((person) => (
            <Row key={person.id} person={person}>
              <form action={accept}>
                <input type="hidden" name="userId" value={person.id} />
                <button className="rounded-full bg-ink px-4 py-1.5 text-sm font-semibold text-white">
                  Accept
                </button>
              </form>
              <form action={remove}>
                <input type="hidden" name="userId" value={person.id} />
                <button className="text-sm text-ink-muted underline underline-offset-2">Decline</button>
              </form>
            </Row>
          ))}
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Your friends</h2>
        {friends.length === 0 ? (
          <div className="flex items-center gap-4 rounded-card bg-sunken p-4">
            <BuddyAvatar size={48} className="animate-blob-breathe" />
            <div>
              <p className="font-display-soft text-lg font-semibold">No friends here yet.</p>
              <p className="text-sm text-ink-muted">Add someone by their Google email above.</p>
            </div>
          </div>
        ) : (
          friends.map((friend) => (
            <div
              key={friend.id}
              className="flex flex-col gap-3 rounded-card bg-surface p-4 shadow-card"
            >
              <Row person={friend}>
                <form action={remove}>
                  <input type="hidden" name="userId" value={friend.id} />
                  <button className="text-sm text-ink-muted underline underline-offset-2">Remove</button>
                </form>
              </Row>
              {friend.card ? (
                <div className="flex flex-col gap-2">
                  <p>{friend.card.summary}</p>
                  <ul className="flex flex-wrap gap-2">
                    {friend.card.interests.map((interest) => (
                      <li
                        key={`${interest.category}-${interest.tag}`}
                        className={`rounded-full px-3 py-1 text-sm ${friendColor(friend.id).tint}`}
                      >
                        {interest.tag}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-sm text-ink-muted">Hasn&apos;t approved a Friend Card yet.</p>
              )}
            </div>
          ))
        )}
      </section>

      {outgoing.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">Waiting on</h2>
          {outgoing.map((person) => (
            <Row key={person.id} person={person}>
              <form action={remove}>
                <input type="hidden" name="userId" value={person.id} />
                <button className="text-sm text-ink-muted underline underline-offset-2">Cancel</button>
              </form>
            </Row>
          ))}
        </section>
      ) : null}
    </>
  );
}

function Row({ person, children }: { person: Person; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      {person.pictureUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={person.pictureUrl}
          alt=""
          className={`h-9 w-9 rounded-full ring-2 ring-offset-2 ring-offset-canvas ${friendColor(person.id).ring}`}
        />
      ) : (
        <div className={`h-9 w-9 rounded-full ${friendColor(person.id).fill}`} />
      )}
      <div className="flex-1">
        <p className="font-medium">{person.name}</p>
        <p className="text-sm text-ink-muted">{person.email}</p>
      </div>
      <div className="flex items-center gap-3">{children}</div>
    </div>
  );
}
