import { Ball } from "../models/Ball.js";
import { Match } from "../models/Match.js";
import { ingestBall } from "../services/ball.service.js";
import { getMatchSummaries } from "../services/inningsSummary.service.js";
import { generateWeightedDelivery } from "../services/simulator.service.js";
import { buildMatchSnapshot, toBallDto } from "../utils/cricket.js";

/**
 * GET /api/matches
 */
export async function listMatches(req, res) {
  const matches = await Match.find().sort({ createdAt: 1 }).lean();
  return res.status(200).json({
    matches: matches.map(buildMatchSnapshot),
  });
}

/**
 * GET /api/matches/:id
 */
export async function getMatchById(req, res) {
  const match = await Match.findOne({ matchId: req.params.id }).lean();
  if (!match) {
    return res.status(404).json({ error: "Match not found" });
  }

  return res.status(200).json({
    match: buildMatchSnapshot(match),
  });
}

/**
 * GET /api/matches/:id/balls?since=<seq>
 */
export async function getMatchBalls(req, res) {
  const matchId = req.params.id;
  const since = req.validated?.query?.since ?? 0;

  const exists = await Match.exists({ matchId });
  if (!exists) {
    return res.status(404).json({ error: "Match not found" });
  }

  const balls = await Ball.find({ matchId, seq: { $gt: since } })
    .sort({ seq: 1 })
    .lean();

  return res.status(200).json({
    balls: balls.map(toBallDto),
  });
}

/**
 * GET /api/matches/:id/summaries
 */
export async function listMatchSummaries(req, res) {
  const result = await getMatchSummaries(req.params.id);
  return res.status(200).json(result);
}

/**
 * POST /api/matches/:id/simulate
 * Admin-only endpoint to inject a custom or random delivery.
 */
export async function simulateMatchBall(req, res) {
  const matchId = req.params.id;
  const input = req.validated?.body || {};

  const hasCustomFields =
    input.runsOffBat !== undefined ||
    input.extraType !== undefined ||
    input.extraRuns !== undefined ||
    input.isWicket !== undefined ||
    input.wicketType !== undefined;

  const base = hasCustomFields
    ? {
        runsOffBat: input.runsOffBat ?? 0,
        extraType: input.extraType ?? "none",
        extraRuns: input.extraRuns,
        isWicket: input.isWicket ?? false,
        wicketType: input.wicketType ?? null,
      }
    : generateWeightedDelivery();

  if (base.extraType === "bye" || base.extraType === "leg_bye") {
    if (base.extraRuns === undefined) {
      base.extraRuns = 1;
    }
  }

  if (input.batter) base.batter = input.batter;
  if (input.bowler) base.bowler = input.bowler;

  const result = await ingestBall(matchId, base, { fromAdmin: true });
  return res.status(201).json({
    ball: result.ball,
    scorecard: result.scorecard,
  });
}
