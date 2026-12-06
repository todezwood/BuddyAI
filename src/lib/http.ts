import "server-only";

// Reads a request body up to `max` bytes. Route handlers have no built-in size limit, so a
// client that lies about (or omits) Content-Length is cut off here. Returns null when too big.
export async function readLimited(body: ReadableStream<Uint8Array> | null, max: number) {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

// JSON bodies for the app's own small POSTs. Null when the body is too big, isn't JSON, or isn't
// sent as JSON: a cross-site form can't send application/json without a CORS preflight, which
// these routes never grant.
export async function readJson(request: Request, maxBytes = 16 * 1024): Promise<unknown> {
  // Exactly application/json, any case, parameters allowed ("application/json; charset=utf-8").
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return null;
  try {
    // Inside the try: a client that drops mid-upload makes the read itself fail.
    const raw = await readLimited(request.body, maxBytes);
    if (!raw) return null;
    return JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return null;
  }
}
