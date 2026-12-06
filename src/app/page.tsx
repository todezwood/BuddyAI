import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getOnboardingStage } from "@/lib/profile/store";
import { BuddyAvatar, type BuddyPose } from "@/app/_components/buddy-avatar";

// The landing page: a light, static welcome for people who aren't signed in yet.
// Signed-in people are sent straight into the app by <Entry>.

const STEPS: { pose: BuddyPose; tint: string; title: string; body: string }[] = [
  {
    pose: "idle",
    tint: "bg-friend-butter-tint",
    title: "Tell Buddy what you're into",
    body: "A short chat about the music, food and nights out you love. Buddy remembers, so you never fill in a form.",
  },
  {
    pose: "found",
    tint: "bg-friend-sky-tint",
    title: "Buddy finds things you'll love",
    body: "Shows, dinners and events nearby, matched to your taste and the artists you play on Spotify.",
  },
  {
    pose: "thinking",
    tint: "bg-friend-lilac-tint",
    title: "It checks with your friends' Buddies",
    body: "Add your friends. Their Buddies say who's interested and when everyone's free.",
  },
  {
    pose: "happy",
    tint: "bg-friend-mint-tint",
    title: "You just say yes",
    body: "The plan lands on your calendar. Buying tickets is always your call.",
  },
];

const PROMISES = [
  "Friends see a short Friend Card, and you approve it first.",
  "Calendars share free and busy times only, never what's in them.",
  "Your full taste profile stays private to your Buddy.",
];

// The Google callback sends people back here with ?error= when sign-in didn't work.
const SIGN_IN_ERRORS: Record<string, string> = {
  email_unverified:
    "Your Google account's email address isn't verified yet. Verify it with Google, then continue with Google again. If you'd rather not, you can remove Buddy from your Google Account's third-party connections.",
  access_denied: "Buddy needs your OK in Google to sign you in. Continue with Google whenever you're ready.",
  invalid_state: "That sign-in took too long or was opened in another tab. Please continue with Google again.",
};
const SIGN_IN_FALLBACK = "I couldn't sign you in with Google just now. Please try again in a minute.";

async function SignInError({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const { error } = await searchParams;
  if (typeof error !== "string") return null;
  return (
    <p role="alert" className="rounded-card bg-sunken p-4 text-sm">
      {Object.hasOwn(SIGN_IN_ERRORS, error) ? SIGN_IN_ERRORS[error] : SIGN_IN_FALLBACK}
    </p>
  );
}

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-16 px-5 py-12 sm:py-16">
      <section className="flex flex-col gap-5">
        <div className="flex items-center gap-2">
          <BuddyAvatar size={44} className="animate-blob-breathe" />
          <span className="font-display-soft text-2xl font-semibold">Buddy</span>
        </div>
        <h1 className="font-display-soft text-4xl leading-[1.08] font-semibold text-balance sm:text-5xl">
          Plans with friends, minus the{" "}
          <span className="relative inline-block whitespace-nowrap">
            group chat.
            {/* eslint-disable-next-line @next/next/no-img-element -- decorative static SVG */}
            <img
              src="/buddy/doodle-underline.svg"
              alt=""
              aria-hidden
              className="pointer-events-none absolute -bottom-1.5 left-0 h-2.5 w-full"
            />
          </span>
        </h1>
        <p className="text-lg text-ink-muted">
          Your Buddy finds things you&apos;ll love, checks with your friends&apos; Buddies, and
          finds a time that works. You just say yes.
        </p>
        <Suspense fallback={null}>
          <SignInError searchParams={searchParams} />
        </Suspense>
        <Suspense fallback={<GoogleButton />}>
          <Entry />
        </Suspense>
        <p className="text-sm text-ink-muted">
          Sign in with Google, then a short chat sets up your Buddy.
        </p>
      </section>

      <section className="flex flex-col gap-5" aria-labelledby="how-it-works">
        <h2 id="how-it-works" className="font-display-soft text-2xl font-semibold">
          How it works
        </h2>
        <ol className="grid gap-3 sm:grid-cols-2">
          {STEPS.map((step, i) => (
            <li key={step.title} className={`flex flex-col gap-3 rounded-card p-5 ${step.tint}`}>
              <div className="flex items-center justify-between">
                <BuddyAvatar pose={step.pose} size={48} />
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-surface text-sm font-semibold">
                  {i + 1}
                </span>
              </div>
              <h3 className="text-lg font-semibold">{step.title}</h3>
              <p className="text-sm">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section
        className="flex flex-col items-start gap-5 rounded-card bg-surface p-6 shadow-card sm:flex-row sm:items-center sm:gap-6"
        aria-labelledby="privacy"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- small static SVG */}
        <img src="/buddy/huddle.svg" alt="" aria-hidden width={150} height={89} className="shrink-0" />
        <div className="flex flex-col gap-3">
          <h2 id="privacy" className="font-display-soft text-2xl font-semibold">
            Your Buddy keeps your secrets
          </h2>
          <ul className="flex flex-col gap-2">
            {PROMISES.map((promise) => (
              <li key={promise} className="flex gap-2 text-sm">
                <span aria-hidden className="font-semibold text-success">
                  ✓
                </span>
                {promise}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="flex flex-col items-center gap-4 text-center">
        <BuddyAvatar pose="happy" size={64} />
        <h2 className="font-display-soft text-3xl font-semibold">Ready when you are.</h2>
        <GoogleButton />
      </section>
    </main>
  );
}

function GoogleButton() {
  return (
    <a
      href="/api/auth/google"
      className="inline-flex w-fit items-center gap-2 rounded-full bg-accent px-6 py-3 font-semibold text-on-accent transition hover:bg-accent-hover active:scale-[0.97]"
    >
      Continue with Google
    </a>
  );
}

// Signed-in people go straight into the app (or finish onboarding first).
async function Entry() {
  const user = await getCurrentUser();
  if (user) {
    const stage = await getOnboardingStage(db, user.id);
    redirect(stage === "done" ? "/chat" : stage === "card" ? "/onboarding/card" : "/onboarding");
  }
  return <GoogleButton />;
}
