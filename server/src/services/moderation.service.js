import { env } from "../config/env.js";
import { generateJson } from "./llm.service.js";

const LEET_MAP = {
  "@": "a",
  "4": "a",
  "3": "e",
  "1": "i",
  "!": "i",
  "0": "o",
  $: "s",
  "5": "s",
  "7": "t",
};

const BLOCKED_PHRASES = [
  "fuck",
  "fucking",
  "fucker",
  "motherfucker",
  "shit",
  "bullshit",
  "bitch",
  "asshole",
  "bastard",
  "cunt",
  "dickhead",
  "slut",
  "whore",
  "retard",
  "faggot",
  "nigger",
  "nigga",
  "kys",
  "kill yourself",
  "rape",
];

const COLLAPSED_BLOCKED = [
  "fuk",
  "fuking",
  "fuker",
  "motherfuker",
  "shit",
  "bulshit",
  "bitch",
  "ashole",
  "bastard",
  "cunt",
  "dikhead",
  "slut",
  "whore",
  "retard",
  "fagot",
  "niger",
  "niga",
  "kys",
  "kil yourself",
  "rape",
];

function applyLeetMap(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[@431!0$57]/g, (ch) => LEET_MAP[ch] || ch);
}

function buildPattern(words) {
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`\\b(?:${escaped.join("|")})\\b`, "i");
}

const DIRECT_PATTERN = buildPattern(BLOCKED_PHRASES);
const COLLAPSED_PATTERN = buildPattern(COLLAPSED_BLOCKED);

/**
 * Normalize text and check local abuse/slur/threat filter.
 */
export function runLocalModerationFilter(text) {
  const leet = applyLeetMap(text);
  // Collapse 3+ repeated chars (e.g., shiiiit -> shit, assshole -> asshole)
  const collapsedLong = leet.replace(/(.)\1{2,}/g, "$1");
  // Collapse all repeated chars (e.g., fuuck -> fuk)
  const collapsedAll = leet.replace(/(.)\1+/g, "$1");
  // Collapse punctuation separators inside single obfuscated words (e.g., f*ck / s.h.i.t)
  const dePunctuated = leet
    .replace(/([a-z])[.*_\-]+(?=[a-z])/g, "$1")
    .replace(/(.)\1{2,}/g, "$1");

  if (
    DIRECT_PATTERN.test(leet) ||
    DIRECT_PATTERN.test(collapsedLong) ||
    DIRECT_PATTERN.test(dePunctuated) ||
    COLLAPSED_PATTERN.test(collapsedAll)
  ) {
    return {
      allowed: false,
      reason: "Abusive language detected",
      source: "local_filter",
    };
  }

  return {
    allowed: true,
    reason: "",
    source: "local_filter",
  };
}

const MODERATION_SYSTEM_PROMPT = `You are a real-time cricket fan chat moderator.
Block harassment, slurs, hate speech, sexual abuse, threats of violence, or explicit profanity.
Allow normal competitive cricket banter (e.g. "what a terrible shot!", "Aus is getting smashed!", "worst bowling ever").
Respond with strict JSON only: {"allowed": boolean, "reason": string}.`;

/**
 * Moderate fan chat text using fast local pre-filter first, then Gemini when configured.
 * Fallback policy: if GEMINI_API_KEY is unset or Gemini times out/errors/returns invalid JSON,
 * log a concise warning and fall back to the local pre-filter result.
 */
export async function moderateMessage(text) {
  const localResult = runLocalModerationFilter(text);
  if (!localResult.allowed) {
    return localResult;
  }

  if (!env.GEMINI_API_KEY) {
    return {
      allowed: true,
      reason: "",
      source: "fallback_local",
    };
  }

  const llmResult = await generateJson({
    systemPrompt: MODERATION_SYSTEM_PROMPT,
    userPrompt: `Moderate this fan chat message:\n${JSON.stringify(text)}`,
  });

  if (
    !llmResult.ok ||
    !llmResult.data ||
    typeof llmResult.data.allowed !== "boolean"
  ) {
    console.warn(
      `[moderation] Gemini moderation fallback (${llmResult.reason || "invalid_payload"}); using local filter`
    );
    return {
      allowed: true,
      reason: "",
      source: "fallback_local",
    };
  }

  return {
    allowed: llmResult.data.allowed,
    reason:
      typeof llmResult.data.reason === "string"
        ? llmResult.data.reason.trim()
        : llmResult.data.allowed
          ? ""
          : "Blocked by AI moderation",
    source: "gemini",
  };
}
