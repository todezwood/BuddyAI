// A small sliding-window limit, per server instance. Best-effort protection for routes that call
// paid APIs (a signed-in user hammering the mic), not a security boundary.
const hits = new Map<string, number[]>();

// Records one request for `key`; returns false when it's over `limit` within `windowMs`.
export function allow(key: string, limit: number, windowMs: number, now = Date.now()) {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 10_000) {
    for (const [k, times] of hits) if (!times.some((t) => now - t < windowMs)) hits.delete(k);
  }
  return true;
}
