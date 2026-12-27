import { env } from "../config/env.js";
import { Ball } from "../models/Ball.js";
import { InningsSummary } from "../models/InningsSummary.js";
import { Match } from "../models/Match.js";
import { computeRunRate, formatOvers } from "../utils/cricket.js";
import { broadcast, scheduleBackground } from "../ws/broadcaster.js";
import { verifyAnswerNumbers } from "./ask.service.js";
import { buildFactSheetFromDocs } from "./factSheet.service.js";
import { generateJson } from "./llm.service.js";

const MAX_HIGHLIGHT_LENGTH = 140;

const SUMMARY_SYSTEM_PROMPT = `You are a concise cricket analyst summarizing a completed innings.
Return STRICT JSON: {"highlights": [string, string, string]} with exactly 3 short highlights (<= 140 chars each).
Use ONLY names and numbers explicitly present in the provided inningsFactSheet JSON.
Do NOT invent ball speeds, weather, crowd size, or external stats.`;

function extractInningsOverview(factSheet, innings) {
  const m = factSheet.match;
  const battingTeam = innings === 1 ? m.teamA : m.teamB;
  const bowlingTeam = innings === 1 ? m.teamB : m.teamA;

  const overRows = (factSheet.overSummaries || []).filter(
    (ov) => ov.innings === innings
  );
  const derivedRuns = overRows.reduce((sum, ov) => sum + (ov.runs || 0), 0);
  const derivedWickets = overRows.reduce((sum, ov) => sum + (ov.wickets || 0), 0);
  const derivedLegalBalls = overRows.reduce(
    (sum, ov) => sum + (ov.legalBalls || 0),
    0
  );

  let runs = derivedRuns;
  let wickets = derivedWickets;
  let legalBalls = derivedLegalBalls;

  if (innings === 1 && factSheet.scoreSummary?.innings1Summary?.battingTeam) {
    const s1 = factSheet.scoreSummary.innings1Summary;
    runs = s1.runs;
    wickets = s1.wickets;
    legalBalls = s1.legalBalls;
  } else if (m.innings === innings) {
    runs = factSheet.scoreSummary.runs;
    wickets = factSheet.scoreSummary.wickets;
    legalBalls = factSheet.scoreSummary.legalBalls;
  }

  const overs = formatOvers(legalBalls);
  const runRate = computeRunRate(runs, legalBalls);
  const breakdown = factSheet.inningsBreakdown?.[innings] || {
    batters: [],
    bowlers: [],
  };

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs,
    runRate,
    target: m.target ?? null,
    topBatter: breakdown.batters?.[0] || null,
    topBowler: breakdown.bowlers?.[0] || null,
  };
}

/**
 * Build 3 deterministic grounded highlights strictly from innings stats.
 */
export function buildFallbackHighlights({ factSheet, innings }) {
  const info = extractInningsOverview(factSheet, innings);

  let line1;
  if (innings === 1) {
    line1 = `${info.battingTeam} posted ${info.runs}/${info.wickets} in ${info.overs} overs (RR ${info.runRate}), setting a target of ${
      info.runs + 1
    }.`;
  } else if (info.target !== null && info.runs >= info.target) {
    line1 = `${info.battingTeam} chased target ${info.target}, finishing ${info.runs}/${info.wickets} in ${info.overs} overs (RR ${info.runRate}).`;
  } else if (info.target !== null) {
    line1 = `${info.battingTeam} made ${info.runs}/${info.wickets} in ${info.overs} overs (RR ${info.runRate}), short of target ${info.target}.`;
  } else {
    line1 = `${info.battingTeam} finished at ${info.runs}/${info.wickets} in ${info.overs} overs (RR ${info.runRate}).`;
  }

  let line2;
  if (
    info.topBatter &&
    (info.topBatter.runs > 0 || info.topBatter.ballsFaced > 0)
  ) {
    const b = info.topBatter;
    line2 = `Top batter: ${b.name} scored ${b.runs} off ${b.ballsFaced} balls (${b.fours} fours, ${b.sixes} sixes, SR ${b.strikeRate}).`;
  } else {
    line2 = `${info.battingTeam} batters did not face a scoring delivery in Innings ${innings}.`;
  }

  let line3;
  if (info.topBowler && info.topBowler.wickets > 0) {
    const bw = info.topBowler;
    line3 = `Best bowler: ${bw.name} took ${bw.wickets} wicket${
      bw.wickets === 1 ? "" : "s"
    } for ${bw.runsConceded} runs in ${bw.overs} overs (econ ${bw.economy}).`;
  } else if (info.topBowler && info.topBowler.legalBalls > 0) {
    const bw = info.topBowler;
    line3 = `Bowling lead: ${bw.name} conceded ${bw.runsConceded} runs in ${bw.overs} overs (0 wickets, econ ${bw.economy}).`;
  } else {
    line3 = `No wickets fell to ${info.bowlingTeam} bowlers in Innings ${innings}.`;
  }

  return [line1, line2, line3].map((line) =>
    line.length > MAX_HIGHLIGHT_LENGTH
      ? `${line.slice(0, MAX_HIGHLIGHT_LENGTH - 3).trimEnd()}...`
      : line
  );
}

function cleanHighlight(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[*_`#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.length > MAX_HIGHLIGHT_LENGTH
    ? `${cleaned.slice(0, MAX_HIGHLIGHT_LENGTH - 3).trimEnd()}...`
    : cleaned;
}

/**
 * Generate 3 grounded highlights with numeric verification and deterministic fallback per highlight.
 */
export async function generateInningsHighlights({
  factSheet,
  innings,
  llmFn = generateJson,
  useLlm = Boolean(env.GEMINI_API_KEY),
}) {
  const fallback = buildFallbackHighlights({ factSheet, innings });
  const overview = extractInningsOverview(factSheet, innings);

  if (!useLlm) {
    return { highlights: fallback, source: "fallback" };
  }

  try {
    const llmPayload = {
      innings,
      overview,
      inningsBreakdown: factSheet.inningsBreakdown?.[innings] || {
        batters: [],
        bowlers: [],
      },
      fallOfWickets: (factSheet.fallOfWickets || []).filter(
        (f) => f.innings === innings
      ),
    };

    const res = await llmFn({
      systemPrompt: SUMMARY_SYSTEM_PROMPT,
      userPrompt: `inningsFactSheet:\n${JSON.stringify(llmPayload)}`,
    });

    if (
      !res?.ok ||
      !Array.isArray(res.data?.highlights) ||
      res.data.highlights.length === 0
    ) {
      return { highlights: fallback, source: "fallback" };
    }

    let validLlmCount = 0;
    const verified = [0, 1, 2].map((idx) => {
      const candidate = cleanHighlight(res.data.highlights[idx]);
      if (!candidate) {
        return fallback[idx];
      }
      const check = verifyAnswerNumbers(candidate, llmPayload, "");
      if (!check.valid) {
        console.warn(
          `[inningsSummary] Rejected ungrounded highlight numbers [${check.invalidNumbers.join(
            ", "
          )}]; using fallback`
        );
        return fallback[idx];
      }
      validLlmCount += 1;
      return candidate;
    });

    return {
      highlights: verified,
      source: validLlmCount === 3 ? "gemini" : "fallback",
    };
  } catch {
    return { highlights: fallback, source: "fallback" };
  }
}

/**
 * Idempotently generate, store, and broadcast a 3-highlight innings summary.
 */
export async function generateAndStoreInningsSummary({
  matchId,
  roundNumber,
  innings,
}) {
  const existing = await InningsSummary.findOne({
    matchId,
    roundNumber,
    innings,
  }).lean();
  if (existing) {
    return {
      summary: {
        id: existing._id.toString(),
        matchId: existing.matchId,
        roundNumber: existing.roundNumber,
        innings: existing.innings,
        highlights: existing.highlights,
        createdAt: existing.createdAt ?? null,
      },
      created: false,
      source: "fallback",
    };
  }

  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    return null;
  }

  const balls = await Ball.find({ matchId, roundNumber })
    .sort({ seq: 1 })
    .lean();
  const roundMatchSnapshot = {
    ...match,
    roundNumber,
  };
  const factSheet = buildFactSheetFromDocs({
    match: roundMatchSnapshot,
    balls,
    predictionLeaders: [],
  });

  const { highlights, source } = await generateInningsHighlights({
    factSheet,
    innings,
  });

  const doc = await InningsSummary.findOneAndUpdate(
    { matchId, roundNumber, innings },
    {
      $setOnInsert: {
        matchId,
        roundNumber,
        innings,
        highlights,
      },
    },
    { upsert: true, returnDocument: "after", runValidators: true }
  ).lean();

  const dto = {
    id: doc._id.toString(),
    matchId: doc.matchId,
    roundNumber: doc.roundNumber,
    innings: doc.innings,
    highlights: doc.highlights,
    createdAt: doc.createdAt ?? null,
  };

  broadcast(matchId, {
    type: "innings_summary",
    matchId,
    roundNumber,
    innings,
    highlights: dto.highlights,
    source,
  });

  return { summary: dto, created: true, source };
}

/**
 * Fire-and-forget async trigger called when an innings completes.
 */
export function enqueueInningsSummary({ matchId, roundNumber, innings }) {
  const job = new Promise((resolve) => {
    setImmediate(() => {
      void generateAndStoreInningsSummary({ matchId, roundNumber, innings })
        .catch((err) => {
          console.error(
            `[inningsSummary] Failed for ${matchId} R${roundNumber} Inn${innings}:`,
            err?.message || err
          );
        })
        .finally(resolve);
    });
  });
  scheduleBackground(job);
}

/**
 * Fetch active-round innings summaries sorted by innings ascending.
 */
export async function getMatchSummaries(matchId) {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    const err = new Error("Match not found");
    err.statusCode = 404;
    throw err;
  }

  const docs = await InningsSummary.find({
    matchId,
    roundNumber: match.roundNumber,
  })
    .sort({ innings: 1 })
    .lean();

  return {
    matchId,
    roundNumber: match.roundNumber,
    summaries: docs.map((d) => ({
      id: d._id.toString(),
      matchId: d.matchId,
      roundNumber: d.roundNumber,
      innings: d.innings,
      highlights: d.highlights,
      createdAt: d.createdAt ?? null,
    })),
  };
}
