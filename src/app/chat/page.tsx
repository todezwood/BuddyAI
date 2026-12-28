import { Suspense } from "react";
import { redirect } from "next/navigation";
import { draftsByToolUse, pickerView } from "@/lib/agents/drafts";
import { listNotices } from "@/lib/agents/store";
import { getCurrentUser } from "@/lib/auth";
import { planToolUseIds, shownEventIds, visibleItems } from "@/lib/chat/history";
import { getChatHistory } from "@/lib/chat/store";
import { db } from "@/lib/db";
import { getEventCards } from "@/lib/events/store";
import { getFriendCards } from "@/lib/friends/store";
import { findArtistEvents } from "@/lib/music/service";
import { getSpotifyConnection } from "@/lib/music/store";
import { getOnboardingStage } from "@/lib/profile/store";
import { feedConfigured } from "@/lib/sources/feeds/pull";
import { sourcesV2Enabled } from "@/lib/sources/chat-tool";
import { voiceConfigured } from "@/lib/voice/deepgram";
import { AppShell, Loading } from "../_components/app-shell";
import { BuddyAvatar } from "../_components/buddy-avatar";
import { formatWhen } from "../_components/format";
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
  // Plan cards (who would be asked), as they stand now: sent, waiting, or cancelled.
  const drafts = await draftsByToolUse(db, user.id, planToolUseIds(history));
  const friends = drafts.size ? await getFriendCards(db, user.id) : [];
  const now = new Date();
  const pickers = new Map([...drafts].map(([toolUseId, draft]) => [toolUseId, pickerView(draft, friends, now)]));
  const items = visibleItems(history, cardsById, pickers);
  // Each plan notice sits after the chat items that existed when Buddy surfaced it.
  const notices = (await listNotices(db, user.id)).map((n) => ({
    ...n,
    at: visibleItems(history.slice(0, n.anchor), cardsById, pickers).length,
  }));

  return (
    <div className="flex flex-1 flex-col gap-3">
      <Bubble first>Hey {firstName}! I&apos;m keeping an eye out for things you&apos;d love in {user.city}.</Bubble>
      {spotify ? (
        <Suspense fallback={<Bubble muted>Checking who&apos;s playing near you…</Bubble>}>
          <ArtistPitches userId={user.id} city={user.city} />
        </Suspense>
      ) : (
        <Bubble>
          Connect Spotify and I&apos;ll tell you when artists you listen to are playing nearby.{" "}
          <a href="/api/auth/spotify" className="text-accent-deep underline underline-offset-2">
            Connect Spotify
          </a>
        </Bubble>
      )}
      {/* Voice is read here, after the cookie check, so it's decided per request rather than at build. */}
      <BuddyChat initialItems={items} initialNotices={notices} voiceEnabled={voiceConfigured()} jambaseEnabled={sourcesV2Enabled() && feedConfigured("jambase")} />
    </div>
  );
}

async function ArtistPitches({ userId, city }: { userId: string; city: string }) {
  const { matches } = await findArtistEvents(db, userId, city);
  if (!matches.length) {
    return <Bubble>None of your Spotify artists are playing {city} in the next few weeks. I&apos;ll keep checking daily.</Bubble>;
  }
  const top = matches.slice(0, 3);
  return (
    <>
      <Bubble>
        {matches.length === 1
          ? "One of your artists is playing nearby:"
          : `${matches.length} events coming up by artists you listen to. Here are the best ones:`}
      </Bubble>
      {top.map(({ event, matchedArtists }) => (
        <Bubble key={event.externalId}>
          <strong>{matchedArtists.map((a) => a.name).join(" & ")}</strong>{" "}
          {matchedArtists.length > 1 ? "are" : "is"} playing {event.venue ?? "nearby"},{" "}
          {formatWhen(event.startAt, event.timezone)}. Want to go?{" "}
          <a href={event.url} target="_blank" rel="nofollow noreferrer" className="text-accent-deep underline underline-offset-2">
            View event ↗
          </a>
        </Bubble>
      ))}
    </>
  );
}

// Buddy's opening lines. The first one carries Buddy's avatar; the rest line up under it.
function Bubble({ children, muted = false, first = false }: { children: React.ReactNode; muted?: boolean; first?: boolean }) {
  return (
    <div className="flex max-w-[85%] items-start gap-2">
      {first ? <BuddyAvatar size={28} className="mt-1" /> : <span aria-hidden className="w-7 shrink-0" />}
      <p className={`w-fit rounded-bubble rounded-tl-md bg-sunken px-4 py-3 ${muted ? "text-ink-soft" : ""}`}>{children}</p>
    </div>
  );
}
