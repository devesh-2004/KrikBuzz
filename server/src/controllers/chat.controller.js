import { ChatMessage } from "../models/ChatMessage.js";
import { Match } from "../models/Match.js";
import { moderateMessage } from "../services/moderation.service.js";
import { SlidingWindowLimiter } from "../utils/rateLimiter.js";
import { broadcast } from "../ws/hub.js";
import { getRedisClient } from "../ws/pubsub.js";

const chatRateLimiter = new SlidingWindowLimiter({
  maxRequests: 5,
  windowMs: 10000,
  prefix: "chat",
});

function toChatDto(doc) {
  const m = typeof doc?.toObject === "function" ? doc.toObject() : doc;
  return {
    id: m._id.toString(),
    matchId: m.matchId,
    userId: m.userId.toString(),
    userName: m.userName,
    text: m.text,
    createdAt: m.createdAt ?? null,
  };
}

/**
 * GET /api/matches/:id/chat?limit=50
 */
export async function getMatchChat(req, res) {
  const matchId = req.params.id;
  const limit = req.validated?.query?.limit ?? 50;

  const exists = await Match.exists({ matchId });
  if (!exists) {
    return res.status(404).json({ error: "Match not found" });
  }

  const recent = await ChatMessage.find({ matchId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  const chronological = recent.reverse().map(toChatDto);
  return res.status(200).json({ messages: chronological });
}

/**
 * POST /api/matches/:id/chat
 */
export async function postMatchChat(req, res) {
  const matchId = req.params.id;
  const { text } = req.validated.body;

  const exists = await Match.exists({ matchId });
  if (!exists) {
    return res.status(404).json({ error: "Match not found" });
  }

  // Enforce sliding-window rate limit BEFORE calling AI moderation
  const rate = await chatRateLimiter.checkDistributed(
    req.user.id,
    getRedisClient()
  );
  if (!rate.allowed) {
    res.set("Retry-After", String(rate.retryAfterSec));
    return res.status(429).json({
      error: "Rate limit exceeded. Max 5 messages per 10 seconds.",
      retryAfterSec: rate.retryAfterSec,
    });
  }

  const moderation = await moderateMessage(text);
  if (!moderation.allowed) {
    return res.status(422).json({
      error: "Message blocked by moderation",
      reason: moderation.reason || "Inappropriate content",
    });
  }

  const created = await ChatMessage.create({
    matchId,
    userId: req.user.id,
    userName: req.user.name,
    text,
  });

  const message = toChatDto(created);
  broadcast(matchId, {
    type: "chat",
    matchId,
    message,
  });

  return res.status(201).json({ message });
}
