import { JAMBASE_CREDIT, JAMBASE_URL } from "@/lib/events/links";

// JamBase's terms ask for this credit on any screen showing its data: small, and once per page.
export function JamBaseCredit() {
  const [before] = JAMBASE_CREDIT.split("JamBase");
  return (
    <p className="text-center text-xs text-ink-muted">
      {before}
      <a href={JAMBASE_URL} target="_blank" rel="nofollow noreferrer" className="underline underline-offset-2">
        JamBase
      </a>
    </p>
  );
}
