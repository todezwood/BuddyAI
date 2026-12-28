// Tagged one-line logs, so Cloud Run's logs can be filtered by area, e.g. "[luma]".
// Never pass tokens, OAuth codes or verifiers as fields.

export type LogTag = "auth" | "db" | "onboarding" | "friends" | "luma" | "music" | "chat" | "calendar" | "agents" | "voice" | "sources";
type Fields = Record<string, unknown>;

// Values can come from request parameters, so a newline must not start a fake log record.
function oneLine(value: string) {
  return /[\r\n]/.test(value) ? JSON.stringify(value) : value;
}

function format(tag: LogTag, message: string, fields?: Fields) {
  const extra = Object.entries(fields ?? {})
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${key}=${typeof value === "string" ? oneLine(value) : JSON.stringify(value)}`)
    .join(" ");
  return `[${tag}] ${message}${extra ? ` ${extra}` : ""}`;
}

export function log(tag: LogTag, message: string, fields?: Fields) {
  console.log(format(tag, message, fields));
}

// OAuth form fields, API keys sent in query strings (Ticketmaster apikey, SeatGeek client_id) and
// bearer headers, in case one ends up inside an error message. Short values
// ("status code: 500") are left alone; real tokens and codes are long.
const SECRET_PATTERNS: [RegExp, string][] = [
  [/((?:refresh_token|access_token|id_token|client_secret|client_id|apikey|api_key|code_verifier|code)["']?\s*[=:]\s*["']?)[^\s&"',}]{12,}/gi, "$1[redacted]"],
  [/\bjbd_[A-Za-z0-9_-]{6,}/g, "jbd_[redacted]"],
  [/(Bearer\s+)[A-Za-z0-9._~+/-]{12,}=*/gi, "$1[redacted]"],
];

export function redactSecrets(text: string) {
  return SECRET_PATTERNS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

const MAX_CAUSES = 3;

// What may be logged about an error: its name, message, codes and causes. Never the object itself:
// HTTP client errors (gaxios, which google-auth-library uses) carry the request they sent, and for
// a token refresh that request body holds the user's refresh token.
export function describeError(error: unknown): Fields {
  const out: Fields = {};
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSES && current !== undefined && current !== null; depth++) {
    const prefix = depth === 0 ? "error" : `cause${depth}`;
    if (!(current instanceof Error)) {
      // Something thrown that isn't an Error: a string is logged (redacted), anything else only by
      // type, since an arbitrary object can hold anything.
      out[prefix] = typeof current === "string" ? redactSecrets(current) : `non-Error ${typeof current}`;
      break;
    }
    out[prefix] = redactSecrets(`${current.name}: ${current.message}`);
    const extra = current as Error & { status?: unknown; code?: unknown };
    if (typeof extra.status === "number") out[`${prefix}_status`] = extra.status;
    if (typeof extra.code === "string" || typeof extra.code === "number") out[`${prefix}_code`] = extra.code;
    current = current.cause;
  }
  return out;
}

// Anthropic SDK errors carry the API request ID, which is what Anthropic support asks for.
export function logError(tag: LogTag, message: string, error: unknown, fields?: Fields) {
  const requestId =
    error && typeof error === "object" && "requestID" in error ? String(error.requestID) : undefined;
  const stack = error instanceof Error && error.stack ? redactSecrets(error.stack) : undefined;
  const line = format(tag, message, { ...fields, ...describeError(error), request_id: requestId });
  if (stack) console.error(line, `\n${stack}`);
  else console.error(line);
}
