/** Fixed-window in-memory limiter keyed by caller (IP). One instance per server process; expired keys are swept. */
export function createRateLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  let nextSweep = 0;
  return (key: string): boolean => {
    const t = now();
    // Drop expired windows now and then, so callers that come once do not accumulate forever.
    if (t >= nextSweep) {
      for (const [k, v] of hits) if (t >= v.resetAt) hits.delete(k);
      nextSweep = t + windowMs;
    }
    const cur = hits.get(key);
    if (!cur || t >= cur.resetAt) {
      hits.set(key, { count: 1, resetAt: t + windowMs });
      return true;
    }
    cur.count += 1;
    return cur.count <= max;
  };
}
