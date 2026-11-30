/**
 * In-process guards for the paid generative path: a token bucket per user and
 * a circuit breaker per engine.
 *
 * Both live in the memory of one server instance. On a platform that runs
 * several instances they bound each instance, not the deployment; a hard
 * spending limit belongs on the provider account.
 */
type Bucket = { tokens: number; updatedAt: number };

export function createRateLimiter(options: { capacity: number; refillPerMinute: number; now?: () => number; maxUsers?: number }) {
  const { capacity, refillPerMinute, now = Date.now, maxUsers = 5000 } = options;
  const buckets = new Map<string, Bucket>();
  return {
    /** Take one token for `key`; false when the bucket is empty. */
    take(key: string) {
      const time = now();
      let bucket = buckets.get(key);
      if (!bucket) {
        if (buckets.size >= maxUsers) buckets.delete(buckets.keys().next().value!);
        bucket = { tokens: capacity, updatedAt: time };
        buckets.set(key, bucket);
      }
      bucket.tokens = Math.min(capacity, bucket.tokens + ((time - bucket.updatedAt) / 60000) * refillPerMinute);
      bucket.updatedAt = time;
      if (bucket.tokens < 1) return false;
      bucket.tokens -= 1;
      return true;
    },
    size: () => buckets.size,
  };
}

export function createCircuitBreaker(now: () => number = Date.now) {
  const openUntil = new Map<string, number>();
  return {
    isOpen: (name: string) => (openUntil.get(name) ?? 0) > now(),
    /** Stop trying `name` for `milliseconds` after a failure. */
    trip(name: string, milliseconds: number) {
      openUntil.set(name, now() + milliseconds);
    },
    reset(name: string) {
      openUntil.delete(name);
    },
  };
}
