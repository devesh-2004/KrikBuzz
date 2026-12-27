import { env } from "../config/env.js";
import { Ball } from "../models/Ball.js";
import { broadcast, scheduleBackground } from "../ws/broadcaster.js";
import { generateJson } from "./llm.service.js";

const MAX_CONCURRENCY = 2;
const MAX_PENDING_QUEUE = 25;
const MAX_COMMENTARY_LENGTH = 160;

const COMMENTARY_SYSTEM_PROMPT = `You are a concise live cricket commentator.
Write ONE crisp single-line commentary sentence (max 150 chars) strictly describing ONLY the provided delivery JSON.
Do NOT invent ball speeds (km/h or mph), stadium/weather/crowd details, or historical player stats.
Respond with strict JSON only: {"commentary": string}.`;

const pendingQueue = [];
let activeWorkers = 0;

/**
 * Build deterministic 1-line commentary strictly from stored ball fields.
 */
export function buildFallbackCommentary(ball) {
  const ov = `${ball.overNumber}.${ball.ballInOver}`;
  const prefix = `${ov} ${ball.bowler} to ${ball.batter}:`;
  const runsOffBat = Number(ball.runsOffBat || 0);
  const totalRuns = Number(ball.totalRuns || 0);
  const extraType = ball.extraType || "none";

  if (ball.isWicket) {
    const mode = ball.wicketType || "wicket";
    const runPart =
      totalRuns > 0
        ? ` ${totalRuns} run${totalRuns === 1 ? "" : "s"} scored.`
        : " No run.";
    return `${prefix} OUT (${mode})!${runPart}`;
  }

  if (extraType === "wide") {
    return `${prefix} Wide ball, ${totalRuns} extra run${
      totalRuns === 1 ? "" : "s"
    }.`;
  }

  if (extraType === "no_ball") {
    const batPart =
      runsOffBat > 0
        ? ` ${runsOffBat} off the bat,`
        : "";
    return `${prefix} No ball!${batPart} ${totalRuns} total run${
      totalRuns === 1 ? "" : "s"
    }.`;
  }

  if (extraType === "bye") {
    return `${prefix} Bye, ${totalRuns} run${totalRuns === 1 ? "" : "s"}.`;
  }

  if (extraType === "leg_bye") {
    return `${prefix} Leg bye, ${totalRuns} run${totalRuns === 1 ? "" : "s"}.`;
  }

  if (runsOffBat === 6) {
    return `${prefix} SIX! Maximum over the boundary.`;
  }
  if (runsOffBat === 4) {
    return `${prefix} FOUR! Driven cleanly to the rope.`;
  }
  if (totalRuns === 0) {
    return `${prefix} Dot ball, tidy delivery.`;
  }
  return `${prefix} ${totalRuns} run${totalRuns === 1 ? "" : "s"} taken.`;
}

/**
 * Clean and validate commentary output; reject empty or ungrounded numeric claims.
 */
export function sanitizeCommentary(rawText, ball) {
  if (typeof rawText !== "string") {
    return null;
  }

  let text = rawText
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[*_`#]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1).trim();
  }

  if (!text) {
    return null;
  }

  // Reject ungrounded speed/telemetry claims
  if (/\b(?:km\/h|kmph|kph|mph|rpm)\b/i.test(text)) {
    return null;
  }

  if (ball) {
    const allowedNumbers = new Set([
      String(ball.overNumber),
      String(ball.ballInOver),
      `${ball.overNumber}.${ball.ballInOver}`,
      String(ball.runsOffBat ?? 0),
      String(ball.extraRuns ?? 0),
      String(ball.totalRuns ?? 0),
      String(ball.innings ?? 1),
    ]);

    const withoutOrdinals = text.replace(/\b(?:1st|2nd)\b/gi, "");
    const numericTokens = withoutOrdinals.match(/\d+(?:\.\d+)?/g) || [];
    for (const token of numericTokens) {
      const normalized = String(Number(token));
      if (!allowedNumbers.has(token) && !allowedNumbers.has(normalized)) {
        return null;
      }
    }
  }

  if (text.length > MAX_COMMENTARY_LENGTH) {
    text = `${text.slice(0, MAX_COMMENTARY_LENGTH - 3).trimEnd()}...`;
  }

  return text;
}

async function defaultPersistCommentary(ball, commentary) {
  await Ball.updateOne(
    { matchId: ball.matchId, seq: ball.seq },
    { $set: { commentary } }
  );
}

function defaultBroadcastCommentary(ball, commentary, source) {
  broadcast(ball.matchId, {
    type: "commentary",
    matchId: ball.matchId,
    roundNumber: ball.roundNumber,
    ballSeq: ball.seq,
    commentary,
    source,
  });
}

async function resolveAndEmitCommentary(
  ball,
  {
    useLlm = Boolean(env.GEMINI_API_KEY),
    llmFn = generateJson,
    persistFn = defaultPersistCommentary,
    broadcastFn = defaultBroadcastCommentary,
  } = {}
) {
  let commentary = null;
  let source = "fallback";

  if (useLlm) {
    try {
      const ballPayload = {
        innings: ball.innings,
        overNumber: ball.overNumber,
        ballInOver: ball.ballInOver,
        batter: ball.batter,
        bowler: ball.bowler,
        runsOffBat: ball.runsOffBat,
        extraType: ball.extraType,
        extraRuns: ball.extraRuns,
        totalRuns: ball.totalRuns,
        isWicket: ball.isWicket,
        wicketType: ball.wicketType ?? null,
      };
      const llmRes = await llmFn({
        systemPrompt: COMMENTARY_SYSTEM_PROMPT,
        userPrompt: `Ball event:\n${JSON.stringify(ballPayload)}`,
      });

      if (llmRes?.ok && typeof llmRes.data?.commentary === "string") {
        const cleaned = sanitizeCommentary(llmRes.data.commentary, ball);
        if (cleaned) {
          commentary = cleaned;
          source = "gemini";
        }
      }
    } catch {
      // Fall back deterministically
    }
  }

  if (!commentary) {
    commentary = buildFallbackCommentary(ball);
    source = "fallback";
  }

  try {
    await persistFn(ball, commentary);
  } catch (err) {
    console.error(
      `[commentary] Failed to persist commentary for seq=${ball.seq}:`,
      err?.message || err
    );
  }

  try {
    broadcastFn(ball, commentary, source);
  } catch (err) {
    console.error(
      `[commentary] Failed to broadcast commentary for seq=${ball.seq}:`,
      err?.message || err
    );
  }

  return { commentary, source };
}

function drainQueue() {
  while (activeWorkers < MAX_CONCURRENCY && pendingQueue.length > 0) {
    const task = pendingQueue.shift();
    activeWorkers += 1;

    const job = resolveAndEmitCommentary(task.ball, task.options)
      .catch(() => {
        // Never allow unhandled rejections in background workers
      })
      .finally(() => {
        activeWorkers -= 1;
        drainQueue();
      });

    scheduleBackground(job);
  }
}

/**
 * Enqueue async commentary generation without blocking live ball ingestion/WS fanout.
 */
export function enqueueCommentary(ball, options = {}) {
  try {
    if (!ball) return;

    if (pendingQueue.length >= MAX_PENDING_QUEUE) {
      const dropped = pendingQueue.shift();
      if (dropped) {
        const droppedJob = new Promise((resolve) => {
          setImmediate(() => {
            void resolveAndEmitCommentary(dropped.ball, {
              ...dropped.options,
              useLlm: false,
            })
              .catch(() => {})
              .finally(resolve);
          });
        });
        scheduleBackground(droppedJob);
      }
    }

    pendingQueue.push({ ball, options });
    const scheduled = new Promise((resolve) => {
      setImmediate(() => {
        drainQueue();
        resolve();
      });
    });
    scheduleBackground(scheduled);
  } catch (err) {
    console.error("[commentary] Enqueue error:", err?.message || err);
  }
}

/**
 * Test helper to inspect queue state.
 */
export function getCommentaryQueueStats() {
  return {
    pending: pendingQueue.length,
    active: activeWorkers,
    maxConcurrency: MAX_CONCURRENCY,
    maxPending: MAX_PENDING_QUEUE,
  };
}
