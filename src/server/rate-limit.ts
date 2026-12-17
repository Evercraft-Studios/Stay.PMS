import type { NextFunction, Request, Response } from 'express';

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

/**
 * Bounded fixed-window in-memory rate limiter for authentication & HTTP endpoints.
 * Automatically prunes expired buckets to keep memory usage bounded.
 */
export class AuthRateLimiter {
  private readonly buckets = new Map<string, BucketEntry>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly maxEntries: number;
  private readonly nowFn: () => number;

  constructor(options: {
    maxAttempts?: number;
    max?: number;
    windowMs: number;
    maxEntries?: number;
    nowFn?: () => number;
  }) {
    this.maxAttempts = Math.max(1, options.maxAttempts ?? options.max ?? 10);
    this.windowMs = Math.max(1000, options.windowMs);
    this.maxEntries = Math.max(100, options.maxEntries ?? 10_000);
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  private pruneExpired(nowMs: number) {
    for (const [key, entry] of this.buckets.entries()) {
      if (entry.resetAt <= nowMs) {
        this.buckets.delete(key);
      }
    }
    if (this.buckets.size > this.maxEntries) {
      const overflow = this.buckets.size - this.maxEntries;
      let removed = 0;
      for (const key of this.buckets.keys()) {
        this.buckets.delete(key);
        removed += 1;
        if (removed >= overflow) break;
      }
    }
  }

  check(key: string): RateLimitDecision {
    const nowMs = this.nowFn();
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= nowMs) {
      if (bucket) this.buckets.delete(key);
      return {
        allowed: true,
        retryAfterSeconds: 0,
        remaining: this.maxAttempts,
      };
    }

    if (bucket.count >= this.maxAttempts) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - nowMs) / 1000)),
        remaining: 0,
      };
    }

    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, this.maxAttempts - bucket.count),
    };
  }

  /**
   * Consumes 1 request slot for general HTTP rate limiting.
   * Allows requests 1..maxAttempts, blocks once exceeded until window resets.
   */
  consume(key: string): RateLimitDecision {
    const nowMs = this.nowFn();
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= nowMs) {
      if (this.buckets.size >= this.maxEntries) {
        this.pruneExpired(nowMs);
      }
      this.buckets.set(key, { count: 1, resetAt: nowMs + this.windowMs });
      return {
        allowed: true,
        retryAfterSeconds: 0,
        remaining: Math.max(0, this.maxAttempts - 1),
      };
    }

    if (existing.count >= this.maxAttempts) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)),
        remaining: 0,
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, this.maxAttempts - existing.count),
    };
  }

  recordFailure(key: string): RateLimitDecision {
    const nowMs = this.nowFn();
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= nowMs) {
      if (this.buckets.size >= this.maxEntries) {
        this.pruneExpired(nowMs);
      }
      this.buckets.set(key, { count: 1, resetAt: nowMs + this.windowMs });
      return {
        allowed: this.maxAttempts > 1,
        retryAfterSeconds: this.maxAttempts <= 1 ? Math.ceil(this.windowMs / 1000) : 0,
        remaining: Math.max(0, this.maxAttempts - 1),
      };
    }

    existing.count += 1;
    const blocked = existing.count >= this.maxAttempts;
    return {
      allowed: !blocked,
      retryAfterSeconds: blocked ? Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)) : 0,
      remaining: Math.max(0, this.maxAttempts - existing.count),
    };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  middleware(options?: { keyPrefix?: string; message?: string }) {
    const prefix = options?.keyPrefix ?? 'http';
    const message = options?.message ?? 'Too many requests, please try again later.';

    return (req: Request, res: Response, next: NextFunction) => {
      const key = `${prefix}:${req.ip || 'unknown'}`;
      const decision = this.consume(key);

      res.setHeader('X-RateLimit-Limit', String(this.maxAttempts));
      res.setHeader('X-RateLimit-Remaining', String(decision.remaining));

      if (!decision.allowed) {
        res.setHeader('Retry-After', String(decision.retryAfterSeconds));
        res.status(429).json({ error: message });
        return;
      }

      next();
    };
  }
}
