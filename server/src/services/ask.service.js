import { env } from "../config/env.js";
import { buildMatchFactSheet } from "./factSheet.service.js";
import { generateJson } from "./llm.service.js";

const MAX_CACHE_ENTRIES = 500;
const askCache = new Map();

const UNSUPPORTED_PATTERNS = [
  {
    topic: "ball speed or telemetry",
    regex:
      /\b(?:ball\s*speed|bowling\s*speed|fastest\s*(?:ball|delivery)|km\/h|kmph|kph|mph|spin\s*degree|swing\s*degree|seam\s*movement|rpm)\b/i,
  },
  {
    topic: "weather or pitch conditions",
    regex:
      /\b(?:weather|rain|raining|humidity|temperature|forecast|wind\s*speed|pitch\s*report|pitch\s*condition|dew\s*factor|moisture)\b/i,
  },
  {
    topic: "stadium, crowd, or officials",
    regex:
      /\b(?:crowd|attendance|spectators|stadium\s*(?:name|capacity|location)|umpire|match\s*referee|third\s*umpire)\b/i,
  },
  {
    topic: "DRS or tracking technology",
    regex:
      /\b(?:drs|hawk-?eye|ball\s*tracking|wagon\s*wheel|heatmap|snicko|ultraedge)\b/i,
  },
  {
    topic: "player injuries, biographies, or external career stats",
    regex:
      /\b(?:injury|injured|biography|how\s+old|age|birthday|born\s+in|height|wife|family|net\s*worth|salary|ipl\s*(?:team|stats)|career\s*stats|past\s*matches|head\s*to\s*head|world\s*cup)\b/i,
  },
  {
    topic: "betting odds or future outcome probabilities",
    regex:
      /\b(?:betting|odds|bookmaker|win\s*probability|who\s*will\s*win|predict\s*(?:the\s*)?winner|percentage\s*chance)\b/i,
  },
];

const ASK_SYSTEM_PROMPT = `You are a strictly stats-grounded live cricket match assistant.
Answer the user's question using ONLY the exact facts and numbers inside the provided match factSheet JSON.
Never invent numbers, speeds, weather, crowd details, DRS, injuries, biographies, betting odds, or past career stats.
If the factSheet does not contain enough information to answer accurately, set "answerable": false and explain politely what live match stats are available.
Respond with strict JSON only: {"answerable": boolean, "answer": string}.`;

function availableStatsHint(factSheet) {
  const m = factSheet?.match;
  if (!m) {
    return "live scores, batters, bowlers, extras, overs, fall of wickets, and prediction standings";
  }
  return `live score, batters, bowlers, overs, run rate, extras, fall of wickets, recent balls, and prediction leaderboard for ${m.teamA} vs ${m.teamB} (Round ${m.roundNumber})`;
}

/**
 * Detect obviously out-of-scope questions before calling any LLM.
 */
export function detectUnsupportedTopic(question) {
  const text = String(question || "").trim();
  for (const entry of UNSUPPORTED_PATTERNS) {
    if (entry.regex.test(text)) {
      return {
        unsupported: true,
        topic: entry.topic,
        refusal: `I don't have data on ${entry.topic} — that isn't recorded in the live match feed. I can answer questions using recorded match data such as scores, batters, bowlers, overs, run rate, extras, fall of wickets, and prediction standings.`,
      };
    }
  }
  return { unsupported: false, topic: null, refusal: null };
}

/**
 * Collect all numeric literals present anywhere inside factSheet and the user's question.
 */
export function collectAllowedNumbers(factSheet, question = "") {
  const allowed = new Set();

  function addNumericTokensFromString(str) {
    const matches = String(str).match(/\d+(?:\.\d+)?/g);
    if (!matches) return;
    for (const token of matches) {
      allowed.add(token);
      allowed.add(String(Number(token)));
    }
  }

  function walk(node) {
    if (node === null || node === undefined) return;
    if (typeof node === "number") {
      if (Number.isFinite(node)) {
        allowed.add(String(node));
        allowed.add(String(Number(node)));
      }
      return;
    }
    if (typeof node === "string") {
      addNumericTokensFromString(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (typeof node === "object") {
      for (const val of Object.values(node)) walk(val);
    }
  }

  walk(factSheet);
  addNumericTokensFromString(question);

  // Include standard "over.ball" notation for recent balls (e.g. "1.4")
  if (Array.isArray(factSheet?.recentBalls)) {
    for (const b of factSheet.recentBalls) {
      if (b?.overNumber !== undefined && b?.ballInOver !== undefined) {
        allowed.add(`${b.overNumber}.${b.ballInOver}`);
      }
    }
  }

  return allowed;
}

/**
 * Verify every numeric literal in `answer` exists in `factSheet` or `question`.
 */
export function verifyAnswerNumbers(answer, factSheet, question = "") {
  if (typeof answer !== "string" || !answer.trim()) {
    return { valid: false, invalidNumbers: [] };
  }

  const allowed = collectAllowedNumbers(factSheet, question);
  const withoutOrdinals = answer.replace(/\b(?:1st|2nd)\b/gi, "");
  const tokens = withoutOrdinals.match(/\d+(?:\.\d+)?/g) || [];
  const invalidNumbers = [];

  for (const token of tokens) {
    const normalized = String(Number(token));
    if (!allowed.has(token) && !allowed.has(normalized)) {
      invalidNumbers.push(token);
    }
  }

  return {
    valid: invalidNumbers.length === 0,
    invalidNumbers,
  };
}

/**
 * Deterministic fact-sheet responder used when GEMINI_API_KEY is unset or unavailable.
 */
export function answerFromFactSheetFallback(question, factSheet) {
  const q = String(question || "").trim().toLowerCase();
  const m = factSheet.match;
  const s = factSheet.scoreSummary;

  if (/\b(?:top\s*scorer|most\s*runs|highest\s*score|leading\s*(?:run\s*)?scorer|best\s*batter)\b/.test(q)) {
    const leader =
      (factSheet.topScorer && factSheet.topScorer.runs > 0
        ? factSheet.topScorer
        : factSheet.overallTopScorer) || factSheet.topScorer;
    if (!leader || leader.ballsFaced === 0 && leader.runs === 0) {
      return {
        matched: true,
        answerable: true,
        answer: "No runs have been scored by any batter yet in this round.",
      };
    }
    const extraNote =
      factSheet.overallTopScorer &&
      factSheet.topScorer &&
      factSheet.overallTopScorer.name !== factSheet.topScorer.name &&
      factSheet.overallTopScorer.runs > factSheet.topScorer.runs
        ? ` Across the round, ${factSheet.overallTopScorer.name} leads with ${factSheet.overallTopScorer.runs} runs (${factSheet.overallTopScorer.ballsFaced} balls).`
        : "";
    return {
      matched: true,
      answerable: true,
      answer: `${leader.name} is the top scorer with ${leader.runs} runs off ${leader.ballsFaced} balls (${leader.fours} fours, ${leader.sixes} sixes, SR ${leader.strikeRate}).${extraNote}`,
    };
  }

  if (/\b(?:top\s*bowler|most\s*wickets|best\s*bowler|leading\s*wicket)\b/.test(q)) {
    const leader =
      (factSheet.topBowler && factSheet.topBowler.wickets > 0
        ? factSheet.topBowler
        : factSheet.overallTopBowler) || factSheet.topBowler;
    if (!leader || leader.legalBalls === 0 && leader.wickets === 0) {
      return {
        matched: true,
        answerable: true,
        answer: "No deliveries have been bowled yet in this round.",
      };
    }
    return {
      matched: true,
      answerable: true,
      answer: `${leader.name} leads the bowling with ${leader.wickets} wicket${leader.wickets === 1 ? "" : "s"} for ${leader.runsConceded} runs in ${leader.overs} overs (economy ${leader.economy}).`,
    };
  }

  if (/\b(?:run\s*rate|crr)\b/.test(q)) {
    return {
      matched: true,
      answerable: true,
      answer: `The current run rate is ${s.runRate} runs per over (${m.battingTeam} are ${s.runs}/${s.wickets} in ${s.overs} overs).`,
    };
  }

  if (/\b(?:extras?|wides?|no[-\s]?balls?|byes?|leg\s*byes?)\b/.test(q)) {
    const ex = s.extras;
    return {
      matched: true,
      answerable: true,
      answer: `${m.battingTeam} have ${ex.total} extras in this innings (${ex.wides} wides, ${ex.noBalls} no-balls, ${ex.byes} byes, ${ex.legByes} leg-byes).`,
    };
  }

  if (/\b(?:fall\s*of\s*wickets?|fow|wickets?\s*fell|dismissed|who\s*(?:is|got)\s*out)\b/.test(q)) {
    if (!factSheet.fallOfWickets.length) {
      return {
        matched: true,
        answerable: true,
        answer: "No wickets have fallen yet in this round.",
      };
    }
    const summary = factSheet.fallOfWickets
      .map(
        (w) =>
          `${w.scoreAtFall} (${w.batter}, ${w.wicketType} b ${w.bowler}, ${w.overs} ov)`
      )
      .join("; ");
    return {
      matched: true,
      answerable: true,
      answer: `Fall of wickets: ${summary}.`,
    };
  }

  if (/\b(?:last\s*ball|latest\s*ball|previous\s*ball|last\s*delivery)\b/.test(q)) {
    const last = factSheet.recentBalls[factSheet.recentBalls.length - 1];
    if (!last) {
      return {
        matched: true,
        answerable: true,
        answer: "No deliveries have been bowled yet in this round.",
      };
    }
    const outcome = last.isWicket
      ? `wicket (${last.wicketType || "wicket"})`
      : last.extraType !== "none"
        ? `${last.totalRuns} runs (${last.extraType})`
        : `${last.totalRuns} run${last.totalRuns === 1 ? "" : "s"}`;
    return {
      matched: true,
      answerable: true,
      answer: `Last ball (${last.overNumber}.${last.ballInOver}): ${last.bowler} to ${last.batter} — ${outcome}.`,
    };
  }

  const overMatch = q.match(/\bover\s+(\d+)\b/i);
  if (overMatch) {
    const overNum = Number(overMatch[1]);
    const matching = factSheet.overSummaries.filter(
      (ov) => ov.overNumber === overNum
    );
    if (matching.length === 0) {
      return {
        matched: true,
        answerable: false,
        answer: `Over ${overNum} has not started yet in Round ${m.roundNumber}.`,
      };
    }
    const latestOv =
      matching.find((ov) => ov.innings === m.innings) || matching[0];
    return {
      matched: true,
      answerable: true,
      answer: `In Innings ${latestOv.innings}, Over ${latestOv.overNumber}: ${latestOv.runs} runs, ${latestOv.wickets} wicket${latestOv.wickets === 1 ? "" : "s"} (${latestOv.legalBalls} legal balls, bucket "${latestOv.bucket}").`,
    };
  }

  if (/\b(?:leaderboard|prediction|standings|points)\b/.test(q)) {
    if (!factSheet.predictionLeaders.length) {
      return {
        matched: true,
        answerable: true,
        answer: "No scored predictions are on the leaderboard yet for this round.",
      };
    }
    const topStr = factSheet.predictionLeaders
      .slice(0, 3)
      .map((r) => `#${r.rank} ${r.name} (${r.points} pts)`)
      .join(", ");
    return {
      matched: true,
      answerable: true,
      answer: `Prediction leaders for Round ${m.roundNumber}: ${topStr}.`,
    };
  }

  if (/\b(?:score|status|target|need|batting|striker|bowler|who\s*is\s*playing)\b/.test(q)) {
    const targetPart =
      m.target !== null
        ? ` Target is ${m.target} (need ${Math.max(0, m.target - s.runs)} runs).`
        : "";
    const creasePart =
      m.currentState?.striker && m.currentState?.currentBowler
        ? ` Striker: ${m.currentState.striker}, Non-striker: ${m.currentState.nonStriker}, Bowler: ${m.currentState.currentBowler}.`
        : "";
    return {
      matched: true,
      answerable: true,
      answer: `${m.battingTeam} are ${s.runs}/${s.wickets} in ${s.overs} overs (CRR ${s.runRate}) in Innings ${m.innings} of Round ${m.roundNumber}.${targetPart}${creasePart}`,
    };
  }

  return {
    matched: false,
    answerable: false,
    answer: `I couldn't match that question to a recorded stat. I can answer questions about ${availableStatsHint(factSheet)}.`,
  };
}

function setCachedResult(key, value) {
  if (askCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = askCache.keys().next().value;
    if (oldestKey !== undefined) {
      askCache.delete(oldestKey);
    }
  }
  askCache.set(key, value);
}

/**
 * Answer a natural-language question strictly grounded in MongoDB match/ball stats.
 */
export async function askMatch(matchId, question) {
  const factSheet = await buildMatchFactSheet(matchId);
  const asOfSeq = factSheet.match.lastSeq;
  const cleanQuestion = String(question || "").trim();

  const unsupported = detectUnsupportedTopic(cleanQuestion);
  if (unsupported.unsupported) {
    return {
      answer: unsupported.refusal,
      answerable: false,
      source: "refusal",
      asOfSeq,
    };
  }

  const cacheKey = `${matchId}:${factSheet.match.roundNumber}:${asOfSeq}:${cleanQuestion.toLowerCase()}`;
  if (askCache.has(cacheKey)) {
    return askCache.get(cacheKey);
  }

  let responsePayload = null;

  if (env.GEMINI_API_KEY) {
    const llmRes = await generateJson({
      systemPrompt: ASK_SYSTEM_PROMPT,
      userPrompt: `factSheet:\n${JSON.stringify(factSheet)}\n\nQuestion:\n${JSON.stringify(cleanQuestion)}`,
    });

    if (
      llmRes.ok &&
      llmRes.data &&
      typeof llmRes.data.answerable === "boolean" &&
      typeof llmRes.data.answer === "string"
    ) {
      if (!llmRes.data.answerable) {
        responsePayload = {
          answer:
            llmRes.data.answer.trim() ||
            `I cannot answer that from recorded match data. Available stats include ${availableStatsHint(factSheet)}.`,
          answerable: false,
          source: "refusal",
          asOfSeq,
        };
      } else {
        const check = verifyAnswerNumbers(
          llmRes.data.answer,
          factSheet,
          cleanQuestion
        );
        if (check.valid) {
          responsePayload = {
            answer: llmRes.data.answer.trim(),
            answerable: true,
            source: "gemini",
            asOfSeq,
          };
        } else {
          console.warn(
            `[ask] Rejected ungrounded LLM numbers [${check.invalidNumbers.join(", ")}]; falling back`
          );
          const fallback = answerFromFactSheetFallback(cleanQuestion, factSheet);
          if (fallback.matched) {
            responsePayload = {
              answer: fallback.answer,
              answerable: fallback.answerable,
              source: fallback.answerable ? "fallback" : "refusal",
              asOfSeq,
            };
          } else {
            responsePayload = {
              answer: `I couldn't verify an exact figure for that from the recorded match data. Available stats cover ${availableStatsHint(factSheet)}.`,
              answerable: false,
              source: "refusal",
              asOfSeq,
            };
          }
        }
      }
    } else {
      console.warn(
        `[ask] Gemini fallback (${llmRes.reason || "invalid_payload"}); using deterministic stats`
      );
    }
  }

  if (!responsePayload) {
    const fallback = answerFromFactSheetFallback(cleanQuestion, factSheet);
    responsePayload = {
      answer: fallback.answer,
      answerable: fallback.answerable,
      source: fallback.answerable ? "fallback" : "refusal",
      asOfSeq,
    };
  }

  setCachedResult(cacheKey, responsePayload);
  return responsePayload;
}
