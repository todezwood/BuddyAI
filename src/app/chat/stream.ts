import type { ChatFrame } from "@/lib/chat/types";

// The server's usage limit; its message is written for the user.
export class ChatLimitReached extends Error {}

// Sends one message to /api/chat and calls onFrame for each streamed frame (newline-delimited
// JSON). Resolves when the round's stream ends; throws if the request fails outright.
export async function streamChat(body: { text: string; voice?: boolean }, onFrame: (frame: ChatFrame) => void) {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 429) throw new ChatLimitReached(await res.text());
  if (!res.ok || !res.body) throw new Error(`Chat request failed: ${res.status}`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) onFrame(JSON.parse(line) as ChatFrame);
  }
  if (buffer.trim()) onFrame(JSON.parse(buffer) as ChatFrame);
}
