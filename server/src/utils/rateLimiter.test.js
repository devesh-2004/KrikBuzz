import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SlidingWindowLimiter } from "./rateLimiter.js";

describe("SlidingWindowLimiter", () => {
  it("allows up to maxRequests within windowMs and rejects the next with retryAfterSec >= 1", () => {
    const limiter = new SlidingWindowLimiter({
      maxRequests: 5,
      windowMs: 10000,
    });

    for (let i = 0; i < 5; i += 1) {
      const res = limiter.check("user-1", 1000 + i * 500);
      assert.equal(res.allowed, true);
      assert.equal(res.remaining, 4 - i);
    }

    const blocked = limiter.check("user-1", 4000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.retryAfterSec >= 1, true);
    assert.equal(blocked.retryAfterSec, 7);
  });

  it("recovers after the sliding window passes the oldest timestamp without recording rejected hits", () => {
    const limiter = new SlidingWindowLimiter({
      maxRequests: 5,
      windowMs: 10000,
    });

    assert.equal(limiter.check("user-a", 1000).allowed, true);
    assert.equal(limiter.check("user-a", 2000).allowed, true);
    assert.equal(limiter.check("user-a", 3000).allowed, true);
    assert.equal(limiter.check("user-a", 4000).allowed, true);
    assert.equal(limiter.check("user-a", 5000).allowed, true);

    // Rejected at t=6000; must not count toward window
    assert.equal(limiter.check("user-a", 6000).allowed, false);

    // At t=11000, t=1000 has slid out (11000 - 10000 = 1000), opening 1 slot
    const recovered = limiter.check("user-a", 11000);
    assert.equal(recovered.allowed, true);
    assert.equal(recovered.remaining, 0);

    // Still 5 active [2000, 3000, 4000, 5000, 11000] until t=12000
    assert.equal(limiter.check("user-a", 11500).allowed, false);
    assert.equal(limiter.check("user-a", 12000).allowed, true);
  });

  it("isolates rate limit windows per user key", () => {
    const limiter = new SlidingWindowLimiter({
      maxRequests: 5,
      windowMs: 10000,
    });

    for (let i = 0; i < 5; i += 1) {
      assert.equal(limiter.check("user-1", 1000).allowed, true);
    }
    assert.equal(limiter.check("user-1", 1500).allowed, false);

    const other = limiter.check("user-2", 1500);
    assert.equal(other.allowed, true);
    assert.equal(other.remaining, 4);
  });
});
