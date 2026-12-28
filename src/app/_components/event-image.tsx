"use client";

import { useState } from "react";

// An event's picture, loaded from its Source. One that won't load leaves no gap. JamBase isn't told
// which page it's shown on.
export function EventImage({ src, source }: { src: string; source: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy={source === "jambase" ? "no-referrer" : undefined}
      onError={() => setFailed(src)}
      className="h-16 w-16 shrink-0 rounded-xl object-cover"
    />
  );
}
