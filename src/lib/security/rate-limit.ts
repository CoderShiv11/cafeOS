import { createSupabaseAdminClient } from "@/lib/supabase/admin";

interface Bucket {
  count: number;
  resetAt: number;
  strikes: number;
  blockedUntil: number;
  lastViolationAt: number;
}

const buckets = new Map<string, Bucket>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  strikes?: number;
}

export interface CompoundingRateLimitOptions {
  limit: number;
  windowSeconds: number;
  basePenaltySeconds?: number;
  maxPenaltySeconds?: number;
  strikeDecaySeconds?: number;
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    buckets.set(key, {
      count: 1,
      resetAt: now + windowMs,
      strikes: existing?.strikes ?? 0,
      blockedUntil: existing?.blockedUntil ?? 0,
      lastViolationAt: existing?.lastViolationAt ?? 0,
    });
    return {
      allowed: true,
      remaining: limit - 1,
      retryAfterSeconds: 0,
      strikes: existing?.strikes ?? 0,
    };
  }

  if (existing.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      strikes: existing.strikes,
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: limit - existing.count,
    retryAfterSeconds: 0,
    strikes: existing.strikes,
  };
}

/**
 * In-memory strict compounding rate limiter.
 * Each violation doubles the block duration: basePenalty * 2^(strikes - 1),
 * capped at maxPenaltySeconds. Hitting the endpoint while blocked escalates strikes.
 */
export function checkCompoundingRateLimitInMemory(
  key: string,
  opts: CompoundingRateLimitOptions,
  nowMs = Date.now()
): RateLimitResult {
  const basePenalty = opts.basePenaltySeconds ?? 30;
  const maxPenalty = opts.maxPenaltySeconds ?? 3600;
  const strikeDecayMs = (opts.strikeDecaySeconds ?? 3600) * 1000;
  const windowMs = opts.windowSeconds * 1000;

  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = {
      count: 0,
      resetAt: nowMs + windowMs,
      strikes: 0,
      blockedUntil: 0,
      lastViolationAt: 0,
    };
    buckets.set(key, bucket);
  }

  if (bucket.blockedUntil > nowMs) {
    bucket.strikes = Math.min(12, bucket.strikes + 1);
    bucket.lastViolationAt = nowMs;
    const penaltySeconds = Math.min(
      maxPenalty,
      basePenalty * Math.pow(2, Math.max(0, Math.min(bucket.strikes - 1, 10)))
    );
    bucket.blockedUntil = Math.max(
      bucket.blockedUntil,
      nowMs + penaltySeconds * 1000
    );
    return {
      allowed: false,
      remaining: 0,
      strikes: bucket.strikes,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((bucket.blockedUntil - nowMs) / 1000)
      ),
    };
  }

  if (
    bucket.lastViolationAt > 0 &&
    bucket.lastViolationAt + strikeDecayMs <= nowMs
  ) {
    bucket.strikes = 0;
  }

  if (bucket.resetAt <= nowMs) {
    bucket.count = 1;
    bucket.resetAt = nowMs + windowMs;
    bucket.blockedUntil = 0;
  } else {
    bucket.count += 1;
  }

  if (bucket.count > opts.limit) {
    bucket.strikes = Math.min(12, bucket.strikes + 1);
    bucket.lastViolationAt = nowMs;
    const penaltySeconds = Math.min(
      maxPenalty,
      basePenalty * Math.pow(2, Math.max(0, Math.min(bucket.strikes - 1, 10)))
    );
    bucket.blockedUntil = nowMs + penaltySeconds * 1000;
    return {
      allowed: false,
      remaining: 0,
      strikes: bucket.strikes,
      retryAfterSeconds: penaltySeconds,
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, opts.limit - bucket.count),
    strikes: bucket.strikes,
    retryAfterSeconds: 0,
  };
}

export function getClientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const netlifyIp = request.headers.get("x-nf-client-connection-ip")?.trim();
  if (netlifyIp) return netlifyIp;
  if (process.env.TRUST_PROXY_HOPS === "true") {
    const xff = request.headers.get("x-forwarded-for");
    if (xff) return xff.split(",")[0].trim();
  }
  return "unknown";
}

export async function checkOrderRateLimit(
  key: string,
  limit: number,
  windowSeconds = 3600
): Promise<RateLimitResult> {
  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.rpc("check_order_rate_limit", {
      p_key: key,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });
    if (!error && data && typeof data.allowed === "boolean") {
      return {
        allowed: data.allowed,
        remaining: Number(data.remaining ?? 0),
        retryAfterSeconds: Number(data.retryAfterSeconds ?? 0),
      };
    }
  } catch {
    // Fallback when DB RPC is unavailable in isolated unit tests
  }
  return checkRateLimit(`order_rl:${key}`, limit, windowSeconds * 1000);
}

export async function checkPersistentRateLimit(
  key: string,
  limit: number,
  windowSeconds: number
): Promise<RateLimitResult> {
  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.rpc("check_rate_limit", {
      p_key: key,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });
    if (!error && data && typeof data.allowed === "boolean") {
      return {
        allowed: data.allowed,
        remaining: Number(data.remaining ?? 0),
        retryAfterSeconds: Number(data.retryAfterSeconds ?? 0),
      };
    }
  } catch {
    // Fallback to in-memory limiter if persistent RPC is unavailable
  }
  return checkRateLimit(key, limit, windowSeconds * 1000);
}

/**
 * Persistent strict compounding rate limiter (Postgres-backed with in-memory fallback).
 */
export async function checkCompoundingRateLimit(
  key: string,
  opts: CompoundingRateLimitOptions
): Promise<RateLimitResult> {
  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.rpc("check_compounding_rate_limit", {
      p_key: key,
      p_limit: opts.limit,
      p_window_seconds: opts.windowSeconds,
      p_base_penalty_seconds: opts.basePenaltySeconds ?? 30,
      p_max_penalty_seconds: opts.maxPenaltySeconds ?? 3600,
      p_strike_decay_seconds: opts.strikeDecaySeconds ?? 3600,
    });
    if (!error && data && typeof data.allowed === "boolean") {
      return {
        allowed: data.allowed,
        remaining: Number(data.remaining ?? 0),
        strikes: Number(data.strikes ?? 0),
        retryAfterSeconds: Number(data.retryAfterSeconds ?? 0),
      };
    }
  } catch {
    // Fallback to in-memory compounding limiter when DB is unavailable
  }
  return checkCompoundingRateLimitInMemory(key, opts);
}

export function rateLimitHeaders(rl: RateLimitResult): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Remaining": String(rl.remaining),
  };
  if (rl.strikes !== undefined) {
    headers["X-RateLimit-Strikes"] = String(rl.strikes);
  }
  if (!rl.allowed && rl.retryAfterSeconds > 0) {
    headers["Retry-After"] = String(rl.retryAfterSeconds);
  }
  return headers;
}
