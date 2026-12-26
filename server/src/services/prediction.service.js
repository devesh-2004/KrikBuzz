import { Ball } from "../models/Ball.js";
import { Match } from "../models/Match.js";
import { Prediction } from "../models/Prediction.js";
import {
  getBucketForRuns,
  isOverLocked,
  scorePrediction,
} from "../utils/predictions.js";

function createHttpError(statusCode, message, errorCode = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (errorCode) {
    err.errorCode = errorCode;
  }
  return err;
}

export function toPredictionDto(doc) {
  const p = typeof doc?.toObject === "function" ? doc.toObject() : doc;
  return {
    id: p._id.toString(),
    matchId: p.matchId,
    roundNumber: p.roundNumber,
    innings: p.innings,
    over: p.overNumber,
    bucket: p.bucket,
    pointsAwarded: p.pointsAwarded ?? null,
    scoredAt: p.scoredAt ?? null,
    createdAt: p.createdAt ?? null,
  };
}

/**
 * Submit a fan prediction for a specific match round, innings, and 1-indexed over.
 */
export async function createPrediction({
  matchId,
  userId,
  innings,
  over,
  bucket,
}) {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    throw createHttpError(404, "Match not found");
  }

  if (over > match.oversPerInnings) {
    throw createHttpError(
      400,
      `Over must be between 1 and ${match.oversPerInnings}`,
      "invalid_over"
    );
  }

  const firstBall = await Ball.exists({
    matchId,
    roundNumber: match.roundNumber,
    innings,
    overNumber: over,
  });

  const lockStatus = isOverLocked({
    match,
    innings,
    overNumber: over,
    firstBallExists: Boolean(firstBall),
  });

  if (lockStatus.locked) {
    const reasonText =
      lockStatus.reason === "over_already_started"
        ? "Predictions locked: over has already started"
        : "Predictions locked: innings has already finished";
    throw createHttpError(409, reasonText, lockStatus.reason);
  }

  try {
    const created = await Prediction.create({
      matchId,
      roundNumber: match.roundNumber,
      userId,
      innings,
      overNumber: over,
      bucket,
    });
    return toPredictionDto(created);
  } catch (err) {
    if (err?.code === 11000) {
      throw createHttpError(
        409,
        "Prediction already submitted for this over",
        "duplicate_prediction"
      );
    }
    throw err;
  }
}

/**
 * Return the authenticated user's predictions for the active round of a match.
 */
export async function getUserPredictions({ matchId, userId }) {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    throw createHttpError(404, "Match not found");
  }

  const docs = await Prediction.find({
    matchId,
    roundNumber: match.roundNumber,
    userId,
  })
    .sort({ innings: 1, overNumber: 1 })
    .lean();

  return {
    matchId,
    roundNumber: match.roundNumber,
    predictions: docs.map(toPredictionDto),
  };
}

/**
 * Idempotently score all unscored predictions for a completed or innings-ending over.
 */
export async function scoreOverPredictions({
  matchId,
  roundNumber,
  innings,
  overNumber,
}) {
  const [agg] = await Ball.aggregate([
    { $match: { matchId, roundNumber, innings, overNumber } },
    { $group: { _id: null, actualRuns: { $sum: "$totalRuns" } } },
  ]);

  const actualRuns = agg?.actualRuns ?? 0;
  const actualBucket = getBucketForRuns(actualRuns);

  const unscored = await Prediction.find({
    matchId,
    roundNumber,
    innings,
    overNumber,
    scoredAt: null,
  }).lean();

  let scoredCount = 0;
  for (const pred of unscored) {
    const points = scorePrediction(pred.bucket, actualRuns);
    const result = await Prediction.updateOne(
      { _id: pred._id, scoredAt: null },
      { $set: { pointsAwarded: points, scoredAt: new Date() } }
    );
    scoredCount += result.modifiedCount || 0;
  }

  return {
    scoredCount,
    actualRuns,
    actualBucket,
  };
}

/**
 * Compute sorted prediction standings for a match (current round or all rounds).
 */
export async function getLeaderboard(matchId, { scope = "round" } = {}) {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    throw createHttpError(404, "Match not found");
  }

  const matchFilter = {
    matchId,
    scoredAt: { $ne: null },
  };
  if (scope === "round") {
    matchFilter.roundNumber = match.roundNumber;
  }

  const rows = await Prediction.aggregate([
    { $match: matchFilter },
    {
      $group: {
        _id: "$userId",
        points: { $sum: "$pointsAwarded" },
        predictionsCount: { $sum: 1 },
        exactHits: {
          $sum: { $cond: [{ $eq: ["$pointsAwarded", 10] }, 1, 0] },
        },
        adjacentHits: {
          $sum: { $cond: [{ $eq: ["$pointsAwarded", 3] }, 1, 0] },
        },
      },
    },
    {
      $lookup: {
        from: "users",
        localField: "_id",
        foreignField: "_id",
        as: "user",
      },
    },
    { $unwind: "$user" },
    {
      $project: {
        _id: 0,
        userId: { $toString: "$_id" },
        name: "$user.name",
        points: 1,
        predictionsCount: 1,
        exactHits: 1,
        adjacentHits: 1,
      },
    },
    {
      $sort: {
        points: -1,
        exactHits: -1,
        predictionsCount: 1,
        name: 1,
      },
    },
  ]);

  const leaderboard = rows.map((row, idx) => ({
    rank: idx + 1,
    ...row,
  }));

  return {
    matchId,
    roundNumber: match.roundNumber,
    scope,
    leaderboard,
  };
}
