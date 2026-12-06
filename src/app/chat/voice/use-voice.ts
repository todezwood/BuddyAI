"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ChatFrame } from "@/lib/chat/types";
import { SentenceChunker, speakablePieces } from "@/lib/voice/chunker";
import { pickRecorderMime } from "@/lib/voice/mime";
import { isInAppBrowser } from "@/lib/voice/webview";
import { SpeechQueue } from "./player";

// Tap to talk: tap, speak, tap again. The recording is transcribed, sent as a normal chat message
// (marked as spoken), and the reply is read aloud sentence by sentence as it streams in.
//
// idle → starting (mic permission) → recording → transcribing → thinking → speaking → idle
//
// Tapping while Buddy is thinking or speaking stops the audio. The reply keeps arriving silently
// and is still saved, so nothing is lost; a new message waits for it to finish.

export type VoiceState = "idle" | "starting" | "recording" | "transcribing" | "thinking" | "speaking";

export type SendTurn = (text: string, onFrame: (frame: ChatFrame) => void) => Promise<void>;

const MAX_RECORDING_MS = 30_000;
const MIN_RECORDING_MS = 400;

type Support = { supported: boolean; inAppBrowser: boolean; ios: boolean };

let detected: Support | null = null;

// Cached: useSyncExternalStore needs the same object back on every call.
function detectSupport(): Support {
  if (detected) return detected;
  const ua = navigator.userAgent;
  return (detected = {
    supported:
      window.isSecureContext && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined",
    inAppBrowser: isInAppBrowser(ua),
    ios: /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1),
  });
}

const noSubscription = () => () => {};

function micErrorHint(error: unknown, support: Support) {
  const name = error instanceof DOMException ? error.name : "";
  if (support.inAppBrowser) return "This app's browser blocks the mic. Open Buddy in Safari or Chrome to talk.";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return support.ios
      ? "The mic is blocked. In Safari, tap aA → Website Settings → Microphone → Allow, then try again."
      : "The mic is blocked. Allow it from the icon next to the address bar, then try again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No microphone found.";
  if (name === "NotReadableError" || name === "AbortError") return "The mic is busy (a call?). Try again in a moment.";
  return "Couldn't start the mic. You can still type.";
}

function transcribeErrorHint(status: number) {
  if (status === 503) return "Voice isn't set up yet. You can still type.";
  if (status === 413) return "That was a long one. Keep it under 30 seconds.";
  if (status === 400) return "Didn't catch that. Tap, speak, then tap again.";
  if (status === 429) return "Give me a second, then try again.";
  return "Couldn't hear that. Try again, or type it.";
}

export function useVoice({ sendTurn }: { sendTurn: SendTurn }) {
  const [state, setState] = useState<VoiceState>("idle");
  const [hint, setHint] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  // Unknown during server rendering (null), detected in the browser.
  const support = useSyncExternalStore(noSubscription, detectSupport, () => null);
  const [roundActive, setRoundActive] = useState(false);

  const stateRef = useRef<VoiceState>("idle");
  const queueRef = useRef<SpeechQueue | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const timersRef = useRef<number[]>([]);
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const roundRef = useRef<Promise<void> | null>(null);
  const mutedRef = useRef(false);
  // Bumped whenever an in-progress recording or transcription is cancelled, so its late callbacks
  // know to do nothing.
  const attemptRef = useRef(0);
  const sendTurnRef = useRef(sendTurn);
  useEffect(() => {
    sendTurnRef.current = sendTurn;
  }, [sendTurn]);

  const go = useCallback((next: VoiceState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const queue = useCallback(() => {
    if (!queueRef.current) {
      const q = new SpeechQueue();
      q.onIdle = () => {
        if (stateRef.current === "speaking" || stateRef.current === "thinking") {
          if (!roundRef.current) go("idle");
        }
      };
      q.onBlocked = () => {
        mutedRef.current = true;
        setHint("Your browser paused the audio. Tap the mic to hear the next reply.");
        if (stateRef.current === "speaking" || stateRef.current === "thinking") go("idle");
      };
      q.onUnavailable = () => setHint("Voice replies aren't set up yet. The text is above.");
      queueRef.current = q;
    }
    return queueRef.current;
  }, [go]);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
      window.clearInterval(id);
    }
    timersRef.current = [];
  }, []);

  // Turns the mic off completely: the browser's recording indicator goes away, Bluetooth headsets
  // leave call mode, and iPhone audio goes back to the loudspeaker before Buddy speaks.
  const releaseMic = useCallback(() => {
    clearTimers();
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
  }, [clearTimers]);

  // Cancels a recording or transcription that hasn't been sent yet.
  const cancelPending = useCallback(() => {
    attemptRef.current++;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder) {
      // Detach first, even if already stopping: its stop event may still be queued.
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state !== "inactive") recorder.stop();
    }
    releaseMic();
    transcribeAbortRef.current?.abort();
    transcribeAbortRef.current = null;
  }, [releaseMic]);

  // Stops Buddy talking. The reply still streams in (and is saved); it's just not spoken.
  const silence = useCallback(() => {
    mutedRef.current = true;
    queueRef.current?.stop();
  }, []);

  const speakTurn = useCallback(
    async (text: string, attempt: number, timing: { tapUp: number; transcript: number }) => {
      // One reply at a time: a message sent while the last one is still arriving waits for it.
      if (roundRef.current) {
        setHint("Finishing the last answer…");
        await roundRef.current.catch(() => {});
        if (attempt !== attemptRef.current) return; // cancelled while waiting
        setHint(null);
      }
      const q = queue();
      q.newReply();
      mutedRef.current = false;
      const chunker = new SentenceChunker();
      let spoke = false;
      let usedFiller = false;
      let firstText = 0;
      q.onFirstAudio = () => {
        console.info("[voice] timing", {
          transcribe_ms: timing.transcript - timing.tapUp,
          first_text_ms: firstText ? firstText - timing.transcript : null,
          first_audio_ms: Date.now() - timing.transcript,
        });
      };

      const say = (pieces: string[]) => {
        if (mutedRef.current) return;
        for (const spoken of pieces.flatMap(speakablePieces)) {
          q.enqueue(spoken);
          spoke = true;
          if (stateRef.current === "thinking") go("speaking");
        }
      };
      const onFrame = (frame: ChatFrame) => {
        if (frame.type === "text") {
          firstText ||= Date.now();
          say(chunker.push(frame.text));
        } else if (frame.type === "status") {
          say(chunker.flush());
          if (!spoke && !usedFiller && !mutedRef.current) {
            usedFiller = true;
            q.enqueueFiller();
          }
        } else if (frame.type === "cards") {
          say(chunker.flush());
        } else if (frame.type === "error") {
          say([...chunker.flush(), frame.text]);
        } else {
          say(chunker.flush());
        }
      };

      go("thinking");
      const round = sendTurnRef.current(text, onFrame);
      roundRef.current = round;
      setRoundActive(true);
      try {
        await round;
      } finally {
        say(chunker.flush());
        if (roundRef.current === round) roundRef.current = null;
        setRoundActive(false);
        const current = stateRef.current;
        if ((current === "thinking" || current === "speaking") && !q.active) go("idle");
      }
    },
    [go, queue],
  );

  const transcribeAndSend = useCallback(
    async (blob: Blob, attempt: number, tapUp: number) => {
      const abort = new AbortController();
      transcribeAbortRef.current = abort;
      let status = 0;
      let transcript = "";
      try {
        const res = await fetch("/api/voice/transcribe", {
          method: "POST",
          headers: { "Content-Type": blob.type || "audio/webm" },
          body: blob,
          signal: abort.signal,
        });
        status = res.status;
        if (res.ok) transcript = ((await res.json()) as { transcript: string }).transcript.trim();
      } catch {
        if (abort.signal.aborted) return;
      }
      if (attempt !== attemptRef.current) return;
      transcribeAbortRef.current = null;
      if (status !== 200) {
        setHint(transcribeErrorHint(status));
        return go("idle");
      }
      if (!transcript) {
        setHint("Didn't catch that. Try again a little closer to the mic.");
        return go("idle");
      }
      await speakTurn(transcript, attempt, { tapUp, transcript: Date.now() });
    },
    [go, speakTurn],
  );

  const startRecording = useCallback(async () => {
    const current = support ?? detectSupport();
    const attempt = ++attemptRef.current;
    go("starting");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch (error) {
      if (attempt !== attemptRef.current) return;
      setHint(micErrorHint(error, current));
      return go("idle");
    }
    if (attempt !== attemptRef.current) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    streamRef.current = stream;

    const mimeType = pickRecorderMime((type) => MediaRecorder.isTypeSupported(type));
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    } catch (error) {
      releaseMic();
      setHint(micErrorHint(error, current));
      return go("idle");
    }
    recorderRef.current = recorder;
    const parts: Blob[] = [];
    const startedAt = Date.now();
    recorder.ondataavailable = (event) => {
      if (event.data.size) parts.push(event.data);
    };
    recorder.onstop = () => {
      // A cancelled recording's late stop event must not touch a newer recording's mic.
      if (attempt !== attemptRef.current) return;
      recorderRef.current = null;
      releaseMic();
      const tapUp = Date.now();
      if (tapUp - startedAt < MIN_RECORDING_MS) {
        setHint("Didn't catch that. Tap, speak, then tap again.");
        return go("idle");
      }
      // Safari's MP4 needs the whole recording in one piece: no timeslice in start() below.
      const blob = new Blob(parts, { type: recorder.mimeType || mimeType || parts[0]?.type || "audio/webm" });
      go("transcribing");
      void transcribeAndSend(blob, attempt, tapUp);
    };
    try {
      recorder.start();
    } catch (error) {
      recorderRef.current = null;
      releaseMic();
      setHint(micErrorHint(error, current));
      return go("idle");
    }
    setSeconds(0);
    go("recording");
    timersRef.current.push(
      window.setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 250),
      window.setTimeout(() => {
        if (recorderRef.current === recorder && recorder.state === "recording") recorder.stop();
      }, MAX_RECORDING_MS),
    );
  }, [go, releaseMic, support, transcribeAndSend]);

  const tap = useCallback(() => {
    // Every tap is a chance to unlock audio on iOS, so do it first, synchronously.
    const q = queue();
    switch (stateRef.current) {
      case "idle":
        setHint(null);
        q.unlock();
        void startRecording();
        return;
      case "recording":
        q.unlock();
        recorderRef.current?.stop();
        return;
      case "starting":
      case "transcribing":
        cancelPending();
        return go("idle");
      case "thinking":
      case "speaking":
        silence();
        return go("idle");
    }
  }, [cancelPending, go, queue, silence, startRecording]);

  useEffect(() => {
    // Leaving the tab or locking the phone: iOS cuts the mic anyway, so drop any recording and
    // stop talking rather than resuming at a surprising moment.
    const onHidden = () => {
      if (document.visibilityState !== "hidden") return;
      const current = stateRef.current;
      if (current === "starting" || current === "recording" || current === "transcribing") {
        cancelPending();
        go("idle");
      } else if (current === "thinking" || current === "speaking") {
        silence();
        go("idle");
      }
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      cancelPending();
      silence();
    };
  }, [cancelPending, go, silence]);

  return {
    state,
    hint,
    seconds,
    // Until detection has run, render nothing voice-related (it's unknown on the server).
    ready: support !== null,
    supported: support?.supported ?? false,
    inAppBrowser: support?.inAppBrowser ?? false,
    // A spoken message's reply is still arriving (possibly silenced).
    roundActive,
    tap,
  };
}
