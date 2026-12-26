import { env } from "../config/env.js";

let warnedMissingKey = false;

/**
 * Emit a single startup warning when GEMINI_API_KEY is not configured.
 */
export function warnIfLlmUnconfigured() {
  if (!env.GEMINI_API_KEY && !warnedMissingKey) {
    warnedMissingKey = true;
    console.warn(
      "[llm] GEMINI_API_KEY is not set; falling back to local moderation filter"
    );
  }
}

function stripJsonFences(text) {
  const trimmed = String(text || "").trim();
  if (trimmed.startsWith("```")) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
  }
  return trimmed;
}

/**
 * Call Gemini generateContent REST API and return parsed JSON with strict timeout.
 */
export async function generateJson({
  systemPrompt,
  userPrompt,
  timeoutMs = env.LLM_TIMEOUT_MS,
}) {
  if (!env.GEMINI_API_KEY) {
    if (env.NODE_ENV !== "test") {
      warnIfLlmUnconfigured();
    }
    return { ok: false, reason: "missing_api_key", data: null };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    env.GEMINI_MODEL
  )}:generateContent`;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPrompt }],
        },
        contents: [
          {
            role: "user",
            parts: [{ text: userPrompt }],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0,
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        reason: `http_${response.status}`,
        data: null,
      };
    }

    const payload = await response.json();
    const rawText =
      payload?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    if (!rawText) {
      return { ok: false, reason: "empty_response", data: null };
    }

    const parsed = JSON.parse(stripJsonFences(rawText));
    return { ok: true, data: parsed, reason: null };
  } catch (err) {
    const reason =
      err?.name === "AbortError" ? "timeout" : err?.message || "request_failed";
    return { ok: false, reason, data: null };
  } finally {
    clearTimeout(timer);
  }
}
