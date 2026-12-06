import { Suspense } from "react";
import { redirect } from "next/navigation";
import { listNotices } from "@/lib/agents/store";
import { getCurrentUser } from "@/lib/auth";
import { shownEventIds, visibleItems } from "@/lib/chat/history";
import { getChatHistory } from "@/lib/chat/store";
import { db } from "@/lib/db";
import { getEventCards } from "@/lib/events/store";
import { findShowsForUser } from "@/lib/music/service";
import { getSpotifyConnection } from "@/lib/music/store";
import { getOnboardingStage } from "@/lib/profile/store";
import { voiceConfigured } from "@/lib/voice/deepgram";
import { AppShell, Loading } from "../_components/app-shell";
import { formatWhen, SOURCE_NAMES } from "../_components/format";
import { BuddyChat } from "./buddy-chat";

// Talking with your Buddy: it opens with what it found, then you can ask it anything and it
// looks things up (src/lib/chat).
export default function ChatPage() {
  return (
    <AppShell title="Buddy">
      <Suspense fallback={<Loading />}>
        <Conversation />
      </Suspense>
    </AppShell>
  );
}

async function Conversation() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const stage = await getOnboardingStage(db, user.id);
  if (stage === "interview") redirect("/onboarding");
  if (stage === "card") redirect("/onboarding/card");

  const firstName = user.name.split(" ")[0];
  const [spotify, history] = await Promise.all([getSpotifyConnection(db, user.id), getChatHistory(db, user.id)]);
  const cards = await getEventCards(db, shownEventIds(history));
  const cardsById = new Map(cards.map((card) => [card.id, card]));
  const items = visibleItems(history, cardsById);
  // Each plan notice sits after the chat items that existed when Buddy surfaced it.
  const notices = (await listNotices(db, user.id)).map((n) => ({
    ...n,
    at: visibleItems(history.slice(0, n.anchor), cardsById).length,
  }));

  return (
    <div className="flex flex-1 flex-col gap-3">
      <Bubble>Hey {firstName}! I&apos;m keeping an eye out for things you&apos;d love in {user.city}.</Bubble>
      {spotify ? (
        <Suspense fallback={<Bubble muted>Checking who&apos;s playing near you…</Bubble>}>
          <ShowPitches userId={user.id} city={user.city} />
        </Suspense>
      ) : (
        <Bubble>
          Connect Spotify and I&apos;ll tell you when artists you listen to are playing nearby.{" "}
          <a href="/api/auth/spotify" className="underline">
            Connect Spotify
          </a>
        </Bubble>
      )}
      {/* Voice is read here, after the cookie check, so it's decided per request rather than at build. */}
      <BuddyChat initialItems={items} initialNotices={notices} voiceEnabled={voiceConfigured()} />
    </div>
  );
}

async function ShowPitches({ userId, city }: { userId: string; city: string }) {
  const { matches } = await findShowsForUser(db, userId, city);
  if (!matches.length) {
    return <Bubble>None of your Spotify artists are playing {city} in the next few weeks. I&apos;ll keep checking daily.</Bubble>;
  }
  const top = matches.slice(0, 3);
  return (
    <>
      <Bubble>
        {matches.length === 1
          ? "One of your artists is playing nearby:"
          : `${matches.length} shows coming up by artists you listen to. Here are the best ones:`}
      </Bubble>
      {top.map(({ event, matchedArtists }) => (
        <Bubble key={event.externalId}>
          <strong>{matchedArtists.map((a) => a.name).join(" & ")}</strong>{" "}
          {matchedArtists.length > 1 ? "are" : "is"} playing {event.venue ?? "nearby"},{" "}
          {formatWhen(event.startAt, event.timezone)}. Want to go?{" "}
          <a href={event.url} target="_blank" rel="noreferrer" className="underline">
            Tickets on {SOURCE_NAMES[event.source] ?? event.source} ↗
          </a>
        </Bubble>
      ))}
    </>
  );
}

function Bubble({ children, muted = false }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <p
      className={`w-fit max-w-[85%] rounded-2xl rounded-tl-sm bg-neutral-100 px-4 py-3 dark:bg-neutral-900 ${
        muted ? "text-neutral-500" : ""
      }`}
    >
      {children}
    </p>
  );
}
