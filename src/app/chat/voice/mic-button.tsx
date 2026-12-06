"use client";

import type { VoiceState } from "./use-voice";

const LABELS: Record<VoiceState, string> = {
  idle: "Talk to Buddy",
  starting: "Starting the mic… tap to cancel",
  recording: "Stop and send",
  transcribing: "Sending… tap to cancel",
  thinking: "Stop talking",
  speaking: "Stop talking",
};

// The round mic button in the message bar. One button does everything: start, send, cancel, stop.
export function MicButton({
  state,
  seconds,
  disabled,
  onTap,
}: {
  state: VoiceState;
  seconds: number;
  disabled: boolean;
  onTap: () => void;
}) {
  const recording = state === "recording";
  const busy = state === "starting" || state === "transcribing" || state === "thinking";
  return (
    <button
      type="button"
      onClick={onTap}
      disabled={disabled}
      aria-label={LABELS[state]}
      title={LABELS[state]}
      aria-pressed={recording}
      className={`relative flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-full transition-colors disabled:opacity-40 ${
        recording
          ? "w-20 bg-accent text-on-accent hover:bg-accent-hover"
          : state === "speaking"
            ? "w-12 bg-ink text-canvas"
            : "w-12 border border-line-strong bg-surface text-ink hover:bg-sunken"
      }`}
    >
      {recording ? (
        <>
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-on-accent" aria-hidden />
          <span className="text-sm tabular-nums">0:{String(seconds).padStart(2, "0")}</span>
        </>
      ) : state === "speaking" ? (
        <StopIcon />
      ) : busy ? (
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
      ) : (
        <MicIcon />
      )}
    </button>
  );
}

function MicIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" strokeLinecap="round" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <rect x="5" y="5" width="14" height="14" rx="2" />
    </svg>
  );
}
