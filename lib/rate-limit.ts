type Bucket = { count: number; resetAt: number };

const GLOBAL_KEY = "__vidyavriddhiRateLimitBuckets";

type GlobalWithBuckets = typeof globalThis & {
  [GLOBAL_KEY]?: Map<string, Bucket>;
};

function bucketStore(): Map<string, Bucket> {
  const globalStore = globalThis as GlobalWithBuckets;
  globalStore[GLOBAL_KEY] ??= new Map<string, Bucket>();
  return globalStore[GLOBAL_KEY];
}

export type RateLimitResult =
  | { allowed: true; remaining: number }
  | { allowed: false; retryAfterSeconds: number };

/**
 * Small fixed-window limiter shared across route modules in this Node process.
 * Multi-instance deployments should replace the store with Redis/Upstash.
 */
export function checkRateLimit(input: {
  key: string;
  limit: number;
  windowMs: number;
  now?: number;
}): RateLimitResult {
  const now = input.now ?? Date.now();
  const store = bucketStore();

  if (store.size > 5_000) {
    for (const [key, bucket] of store) {
      if (bucket.resetAt <= now) store.delete(key);
    }
  }

  const current = store.get(input.key);
  if (!current || current.resetAt <= now) {
    store.set(input.key, { count: 1, resetAt: now + input.windowMs });
    return { allowed: true, remaining: input.limit - 1 };
  }
  if (current.count >= input.limit) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    };
  }
  current.count += 1;
  return { allowed: true, remaining: input.limit - current.count };
}

export function rateLimitResponse(result: Extract<RateLimitResult, { allowed: false }>): Response {
  return Response.json(
    { error: "Too many requests. Try again shortly.", code: "RATE_LIMITED" },
    { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds) } },
  );
}
