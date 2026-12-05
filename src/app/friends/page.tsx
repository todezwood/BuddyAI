import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { listConnections, type Person } from "@/lib/friends/store";
import { accept, remove } from "./actions";
import { AddFriendForm } from "./add-friend-form";

export default function FriendsPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-10">
      <header className="flex flex-col gap-2">
        <Link href="/" className="text-sm text-neutral-500 underline">
          Back to Buddy
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight">Friends</h1>
        <p className="text-neutral-600 dark:text-neutral-400">
          Your agent only talks to your friends&apos; agents, and they only ever see each
          other&apos;s Friend Cards.
        </p>
      </header>
      <AddFriendForm />
      <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
        <Connections />
      </Suspense>
    </main>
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
          <h2 className="text-lg font-medium">Requests for you</h2>
          {incoming.map((person) => (
            <Row key={person.id} person={person}>
              <form action={accept}>
                <input type="hidden" name="userId" value={person.id} />
                <button className="rounded-full bg-neutral-900 px-4 py-1.5 text-sm text-white dark:bg-white dark:text-neutral-900">
                  Accept
                </button>
              </form>
              <form action={remove}>
                <input type="hidden" name="userId" value={person.id} />
                <button className="text-sm text-neutral-500 underline">Decline</button>
              </form>
            </Row>
          ))}
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Your friends</h2>
        {friends.length === 0 ? (
          <p className="text-neutral-500">No friends yet. Add someone by their Google email above.</p>
        ) : (
          friends.map((friend) => (
            <div
              key={friend.id}
              className="flex flex-col gap-3 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800"
            >
              <Row person={friend}>
                <form action={remove}>
                  <input type="hidden" name="userId" value={friend.id} />
                  <button className="text-sm text-neutral-500 underline">Remove</button>
                </form>
              </Row>
              {friend.card ? (
                <div className="flex flex-col gap-2">
                  <p>{friend.card.summary}</p>
                  <ul className="flex flex-wrap gap-2">
                    {friend.card.interests.map((interest) => (
                      <li
                        key={`${interest.category}-${interest.tag}`}
                        className="rounded-full border border-neutral-300 px-3 py-1 text-sm dark:border-neutral-700"
                      >
                        {interest.tag}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-sm text-neutral-500">Hasn&apos;t approved a Friend Card yet.</p>
              )}
            </div>
          ))
        )}
      </section>

      {outgoing.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-medium">Waiting on</h2>
          {outgoing.map((person) => (
            <Row key={person.id} person={person}>
              <form action={remove}>
                <input type="hidden" name="userId" value={person.id} />
                <button className="text-sm text-neutral-500 underline">Cancel</button>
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
        <img src={person.pictureUrl} alt="" className="h-9 w-9 rounded-full" />
      ) : (
        <div className="h-9 w-9 rounded-full bg-neutral-200 dark:bg-neutral-800" />
      )}
      <div className="flex-1">
        <p className="font-medium">{person.name}</p>
        <p className="text-sm text-neutral-500">{person.email}</p>
      </div>
      <div className="flex items-center gap-3">{children}</div>
    </div>
  );
}
