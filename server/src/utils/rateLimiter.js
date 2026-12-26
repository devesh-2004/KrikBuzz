import crypto from "node:crypto";

/**
 * Pure sliding-window rate limiter with optional Redis sorted-set distribution.
 */
export class SlidingWindowLimiter {
  constructor({
    maxRequests = 5,
    windowMs = 10000,
    pruneEveryChecks = 100,
    prefix = "rl",
  } = {}) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.pruneEveryChecks = pruneEveryChecks;
    this.prefix = prefix;
    this.windows = new Map();
    this.checkCount = 0;
  }

  /**
   * Remove stale user entries whose most recent timestamp has expired.
   */
  prune(now = Date.now()) {
    const cutoff = now - this.windowMs;
    for (const [key, timestamps] of this.windows.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        this.windows.delete(key);
      } else if (fresh.length !== timestamps.length) {
        this.windows.set(key, fresh);
      }
    }
  }

  /**
   * Check and record a request timestamp for `key` if under the limit.
   */
  check(key, now = Date.now()) {
    const cacheKey = String(key);
    const cutoff = now - this.windowMs;
    const existing = this.windows.get(cacheKey) || [];
    const active = existing.filter((ts) => ts > cutoff);

    this.checkCount += 1;
    if (this.checkCount >= this.pruneEveryChecks) {
      this.checkCount = 0;
      this.prune(now);
    }

    if (active.length >= this.maxRequests) {
      this.windows.set(cacheKey, active);
      const oldest = active[0];
      const retryAfterSec = Math.max(
        1,
        Math.ceil((oldest + this.windowMs - now) / 1000)
      );
      return { allowed: false, retryAfterSec };
    }

    active.push(now);
    this.windows.set(cacheKey, active);
    return {
      allowed: true,
      remaining: this.maxRequests - active.length,
    };
  }

  /**
   * Check sliding window in Redis (sorted set) when ready; fall back to in-memory otherwise.
   */
  async checkDistributed(key, redisClient, now = Date.now()) {
    if (!redisClient?.isReady) {
      return this.check(key, now);
    }

    const redisKey = `ratelimit:${this.prefix}:${key}`;
    const cutoff = now - this.windowMs;

    try {
      await redisClient.zRemRangeByScore(redisKey, "-inf", cutoff);
      const count = await redisClient.zCard(redisKey);

      if (count >= this.maxRequests) {
        const oldest = await redisClient.zRangeWithScores(redisKey, 0, 0);
        const oldestScore = oldest?.[0]?.score ?? now;
        const retryAfterSec = Math.max(
          1,
          Math.ceil((oldestScore + this.windowMs - now) / 1000)
        );
        return { allowed: false, retryAfterSec };
      }

      const member = `${now}:${crypto.randomUUID()}`;
      await redisClient
        .multi()
        .zAdd(redisKey, { score: now, value: member })
        .pExpire(redisKey, this.windowMs)
        .exec();

      return {
        allowed: true,
        remaining: Math.max(0, this.maxRequests - (count + 1)),
      };
    } catch (err) {
      console.warn(
        "[rateLimiter] Redis check failed; falling back to in-memory:",
        err?.message || err
      );
      return this.check(key, now);
    }
  }
}
