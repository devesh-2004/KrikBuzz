import { askMatch } from "../services/ask.service.js";
import { SlidingWindowLimiter } from "../utils/rateLimiter.js";

const askRateLimiter = new SlidingWindowLimiter({
  maxRequests: 15,
  windowMs: 60000,
});

/**
 * POST /api/matches/:id/ask
 */
export async function postMatchAsk(req, res) {
  const callerKey = req.user?.id || req.ip || "anonymous";
  const rate = askRateLimiter.check(callerKey);
  if (!rate.allowed) {
    res.set("Retry-After", String(rate.retryAfterSec));
    return res.status(429).json({
      error: "Rate limit exceeded. Max 15 questions per minute.",
      retryAfterSec: rate.retryAfterSec,
    });
  }

  const { question } = req.validated.body;
  const result = await askMatch(req.params.id, question);
  return res.status(200).json(result);
}
