import { createRateLimiter } from "../ai/limits";

/** Thrown when sign-in or sign-up is tried too often; the routes answer it with 429. */
export class TooManyAttempts extends Error {
  constructor() {
    super("시도가 너무 많아요. 잠시 후 다시 해 주세요.");
  }
}

/**
 * Slows down password guessing and bulk sign-ups.
 *
 * An account gets eight tries and then one more every two minutes; an address
 * gets thirty and then three a minute, so a shared network is not locked out by
 * one person. Every try counts, right or wrong: someone who knows their
 * password does not come near the limit.
 *
 * The counts live in this process. On a serverless host each instance keeps its
 * own, so this bounds what one client can do through the instance it reaches
 * and not an attack spread over many connections. A rate-limit rule at the
 * host's firewall in front of /api/auth is what covers that.
 */
export function createAttemptLimits(now: () => number = Date.now) {
  const account = createRateLimiter({ capacity: 8, refillPerMinute: 0.5, now });
  const address = createRateLimiter({ capacity: 30, refillPerMinute: 3, now });
  return {
    /** Count one try for an account name from an address. Throws when either has run out. */
    count(kind: "login" | "register", identity: string, clientAddress?: string) {
      const name = identity.trim().toLowerCase().slice(0, 320);
      const allowed = (!clientAddress || address.take(`${kind}:${clientAddress}`)) && (!name || account.take(`${kind}:${name}`));
      if (!allowed) throw new TooManyAttempts();
    },
  };
}

export const attemptLimits = createAttemptLimits();

/** The address a request came from, as the host reports it. */
export const clientAddressOf = (headers: Headers) => headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined;
