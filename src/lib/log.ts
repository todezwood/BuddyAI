// Tagged one-line logs, so Replit's deploy logs can be filtered by area, e.g. "[luma]".
// Never pass tokens, OAuth codes or verifiers as fields.

export type LogTag = "auth" | "onboarding" | "friends" | "luma" | "music";
type Fields = Record<string, unknown>;

function format(tag: LogTag, message: string, fields?: Fields) {
  const extra = Object.entries(fields ?? {})
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join(" ");
  return `[${tag}] ${message}${extra ? ` ${extra}` : ""}`;
}

export function log(tag: LogTag, message: string, fields?: Fields) {
  console.log(format(tag, message, fields));
}

// Anthropic SDK errors carry the API request ID, which is what Anthropic support asks for.
export function logError(tag: LogTag, message: string, error: unknown, fields?: Fields) {
  const requestId =
    error && typeof error === "object" && "requestID" in error ? String(error.requestID) : undefined;
  console.error(format(tag, message, { ...fields, request_id: requestId }), error);
}
