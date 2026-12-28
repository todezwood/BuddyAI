import "server-only";
import { readLimited } from "@/lib/http";
import { BUDDY_USER_AGENT } from "@/lib/events/ra";

// The one way Buddy fetches from outside Sources: https only (redirects too), Buddy's honest
// user agent, a timeout and a size cap. Returns parsed JSON or throws.
export type FetchLike = typeof fetch;

const MAX_REDIRECTS = 3;

export class FeedFetchError extends Error {}

export async function fetchJson(
  url: string,
  {
    fetchImpl = fetch,
    timeoutMs = 10_000,
    maxBytes = 4 * 1024 * 1024,
    headers = {},
    maxRedirects = MAX_REDIRECTS,
  }: {
    fetchImpl?: FetchLike;
    timeoutMs?: number;
    maxBytes?: number;
    // Sent on every hop, so a request carrying a key should also set maxRedirects to 0.
    headers?: Record<string, string>;
    maxRedirects?: number;
  } = {},
): Promise<unknown> {
  const signal = AbortSignal.timeout(timeoutMs);
  let current = url;
  const site = (u: string) => new URL(u).host.replace(/^www\./, "");
  const home = site(url);
  for (let hop = 0; ; hop++) {
    if (new URL(current).protocol !== "https:") throw new FeedFetchError(`refused non-https url ${new URL(current).host}`);
    const res = await fetchImpl(current, {
      headers: { ...headers, "User-Agent": BUDDY_USER_AGENT, Accept: "application/json" },
      redirect: "manual",
      signal,
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      if (hop >= maxRedirects) throw new FeedFetchError("too many redirects");
      current = new URL(res.headers.get("location")!, current).toString();
      // Only to the same site (www. or not): a Source can't send Buddy's server somewhere else.
      if (site(current) !== home) throw new FeedFetchError(`refused redirect to another site ${new URL(current).host}`);
      continue;
    }
    if (!res.ok) throw new FeedFetchError(`HTTP ${res.status} from ${new URL(current).host}`);
    const type = res.headers.get("content-type") ?? "";
    if (!/json/i.test(type)) throw new FeedFetchError(`expected JSON, got ${type.split(";")[0] || "nothing"}`);
    const body = await readLimited(res.body, maxBytes);
    if (body === null) throw new FeedFetchError(`response over ${maxBytes} bytes`);
    try {
      return JSON.parse(new TextDecoder().decode(body));
    } catch {
      throw new FeedFetchError("response isn't valid JSON");
    }
  }
}
