import { env } from "../config/env.js";
import { Ball } from "../models/Ball.js";
import { Match } from "../models/Match.js";
import {
  applyDeliveryToScore,
  buildMatchSnapshot,
  computeTotalRuns,
  getOverAndBall,
  isInningsComplete,
  isLegalDelivery,
  normalizeExtraRuns,
  toBallDto,
} from "../utils/cricket.js";
import { broadcast } from "../ws/broadcaster.js";
import { enqueueCommentary } from "./commentary.service.js";
import { enqueueInningsSummary } from "./inningsSummary.service.js";
import { getLeaderboard, scoreOverPredictions } from "./prediction.service.js";

// In-process per-match serialization queue to prevent concurrent seq/score races.
// Day 5 multi-instance scaling will replace/augment this with Redis/distributed coordination.
const matchQueues = new Map();

function withMatchLock(matchId, task) {
  const prev = matchQueues.get(matchId) || Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  const cleanup = next.finally(() => {
    if (matchQueues.get(matchId) === cleanup) {
      matchQueues.delete(matchId);
    }
  });
  matchQueues.set(matchId, cleanup);
  return next;
}

function getTeamsForInnings(match, innings = match.innings) {
  if (innings === 1) {
    return {
      battingTeam: match.teamA,
      bowlingTeam: match.teamB,
      battingRoster: match.rosterA || [],
      bowlingRoster: match.rosterB || [],
    };
  }
  return {
    battingTeam: match.teamB,
    bowlingTeam: match.teamA,
    battingRoster: match.rosterB || [],
    bowlingRoster: match.rosterA || [],
  };
}

function getBowlers(bowlingRoster) {
  const designated = bowlingRoster.filter((player) => player.role === "bowler");
  return designated.length > 0 ? designated : bowlingRoster;
}

function createInitialState(battingRoster, bowlingRoster) {
  const bowlers = getBowlers(bowlingRoster);
  return {
    striker: battingRoster[0]?.name || "Batter 1",
    nonStriker: battingRoster[1]?.name || "Batter 2",
    currentBowler: bowlers[0]?.name || "Bowler 1",
    nextBatterIndex: Math.min(2, battingRoster.length),
    dismissedBatters: [],
    bowlerIndex: 0,
  };
}

function resolveCurrentState(match) {
  const { battingRoster, bowlingRoster } = getTeamsForInnings(match);
  const fallback = createInitialState(battingRoster, bowlingRoster);
  const existing = match.currentState || {};

  if (!existing.striker || !existing.nonStriker || !existing.currentBowler) {
    return fallback;
  }

  return {
    striker: existing.striker,
    nonStriker: existing.nonStriker,
    currentBowler: existing.currentBowler,
    nextBatterIndex:
      typeof existing.nextBatterIndex === "number"
        ? existing.nextBatterIndex
        : fallback.nextBatterIndex,
    dismissedBatters: Array.isArray(existing.dismissedBatters)
      ? [...existing.dismissedBatters]
      : [],
    bowlerIndex:
      typeof existing.bowlerIndex === "number" ? existing.bowlerIndex : 0,
  };
}

function computeCrossingRuns(runsOffBat, extraType, normalizedExtras) {
  if (extraType === "none") {
    return runsOffBat;
  }
  if (extraType === "bye" || extraType === "leg_bye") {
    return normalizedExtras;
  }
  if (extraType === "no_ball") {
    return runsOffBat > 0 ? runsOffBat : Math.max(0, normalizedExtras - 1);
  }
  if (extraType === "wide") {
    return Math.max(0, normalizedExtras - 1);
  }
  return 0;
}

function advanceStateAfterDelivery({
  state,
  battingRoster,
  bowlingRoster,
  delivery,
  isLegal,
  legalBallsAfter,
  normalizedExtras,
}) {
  const nextState = {
    striker: state.striker,
    nonStriker: state.nonStriker,
    currentBowler: state.currentBowler,
    nextBatterIndex: state.nextBatterIndex,
    dismissedBatters: [...state.dismissedBatters],
    bowlerIndex: state.bowlerIndex,
  };

  if (delivery.isWicket) {
    const outBatter = delivery.batter || nextState.striker;
    nextState.dismissedBatters.push(outBatter);

    if (nextState.nextBatterIndex < battingRoster.length) {
      const incoming = battingRoster[nextState.nextBatterIndex].name;
      nextState.nextBatterIndex += 1;
      if (outBatter === nextState.nonStriker) {
        nextState.nonStriker = incoming;
      } else {
        nextState.striker = incoming;
      }
    }
  } else {
    const crossingRuns = computeCrossingRuns(
      delivery.runsOffBat,
      delivery.extraType,
      normalizedExtras
    );
    if (crossingRuns % 2 === 1) {
      const tmp = nextState.striker;
      nextState.striker = nextState.nonStriker;
      nextState.nonStriker = tmp;
    }
  }

  if (isLegal && legalBallsAfter > 0 && legalBallsAfter % 6 === 0) {
    const tmp = nextState.striker;
    nextState.striker = nextState.nonStriker;
    nextState.nonStriker = tmp;

    const bowlers = getBowlers(bowlingRoster);
    if (bowlers.length > 0) {
      nextState.bowlerIndex = (nextState.bowlerIndex + 1) % bowlers.length;
      nextState.currentBowler = bowlers[nextState.bowlerIndex].name;
    }
  }

  return nextState;
}

function emptyScore() {
  return {
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
  };
}

async function performAdvanceCycle(match) {
  if (match.status === "innings_break" && match.innings === 1) {
    const { battingRoster, bowlingRoster } = getTeamsForInnings(match, 2);
    const nextState = createInitialState(battingRoster, bowlingRoster);
    const updatedMatch = await Match.findOneAndUpdate(
      { matchId: match.matchId },
      {
        $set: {
          innings: 2,
          status: "live",
          score: emptyScore(),
          currentState: nextState,
          inningsBreakUntil: null,
        },
      },
      { returnDocument: "after", runValidators: true }
    ).lean();

    const scorecard = buildMatchSnapshot(updatedMatch);
    broadcast(match.matchId, {
      type: "innings_start",
      matchId: match.matchId,
      innings: 2,
      scorecard,
    });
    return updatedMatch;
  }

  if (match.status === "completed") {
    const { battingRoster, bowlingRoster } = getTeamsForInnings(match, 1);
    const nextState = createInitialState(battingRoster, bowlingRoster);
    const nextRound = (match.roundNumber || 1) + 1;

    const updatedMatch = await Match.findOneAndUpdate(
      { matchId: match.matchId },
      {
        $set: {
          roundNumber: nextRound,
          innings: 1,
          status: "live",
          score: emptyScore(),
          innings1Summary: {
            battingTeam: null,
            runs: 0,
            wickets: 0,
            legalBalls: 0,
          },
          target: null,
          currentState: nextState,
          inningsBreakUntil: null,
        },
      },
      { returnDocument: "after", runValidators: true }
    ).lean();

    const scorecard = buildMatchSnapshot(updatedMatch);
    broadcast(match.matchId, {
      type: "match_reset",
      matchId: match.matchId,
      roundNumber: updatedMatch.roundNumber,
      lastSeq: updatedMatch.lastSeq,
      scorecard,
    });
    broadcast(match.matchId, {
      type: "leaderboard",
      matchId: match.matchId,
      roundNumber: updatedMatch.roundNumber,
      leaderboard: [],
    });
    return updatedMatch;
  }

  return match;
}

/**
 * Advance a demo/completed match out of an innings break or completed state.
 */
export function advanceDemoCycle(matchId) {
  return withMatchLock(matchId, async () => {
    const match = await Match.findOne({ matchId }).lean();
    if (!match) {
      const err = new Error("Match not found");
      err.statusCode = 404;
      throw err;
    }

    const updated = await performAdvanceCycle(match);
    return buildMatchSnapshot(updated);
  });
}

/**
 * Atomically ingest one ball for a match, update Match state, and broadcast to WS clients.
 */
export function ingestBall(
  matchId,
  deliveryInput = {},
  options = { fromAdmin: false }
) {
  return withMatchLock(matchId, async () => {
    let match = await Match.findOne({ matchId }).lean();
    if (!match) {
      const err = new Error("Match not found");
      err.statusCode = 404;
      throw err;
    }

    if (match.status === "innings_break" || match.status === "completed") {
      if (options.fromAdmin) {
        match = await performAdvanceCycle(match);
      } else {
        const breakUntilMs = match.inningsBreakUntil
          ? new Date(match.inningsBreakUntil).getTime()
          : 0;
        if (breakUntilMs && Date.now() < breakUntilMs) {
          return {
            skipped: true,
            reason: match.status,
            scorecard: buildMatchSnapshot(match),
          };
        }
        match = await performAdvanceCycle(match);
      }
    }

    const { battingTeam, battingRoster, bowlingRoster } =
      getTeamsForInnings(match);
    const currentState = resolveCurrentState(match);

    const extraType = deliveryInput.extraType ?? "none";
    const runsOffBat = Math.max(
      0,
      Math.floor(Number(deliveryInput.runsOffBat ?? 0) || 0)
    );
    const normalizedExtras = normalizeExtraRuns(
      extraType,
      deliveryInput.extraRuns
    );
    const isLegal = isLegalDelivery(extraType);
    const totalRuns = computeTotalRuns(runsOffBat, extraType, normalizedExtras);
    const isWicket = Boolean(deliveryInput.isWicket);
    const wicketType = isWicket ? deliveryInput.wicketType || "caught" : null;
    const batter = deliveryInput.batter || currentState.striker;
    const bowler = deliveryInput.bowler || currentState.currentBowler;

    const seq = (match.lastSeq || 0) + 1;
    const legalBallsBefore = match.score?.legalBalls || 0;
    const { overNumber, ballInOver } = getOverAndBall(legalBallsBefore, isLegal);

    const nextScore = applyDeliveryToScore(match.score, {
      runsOffBat,
      extraType,
      extraRuns: normalizedExtras,
      isWicket,
    });

    const nextState = advanceStateAfterDelivery({
      state: currentState,
      battingRoster,
      bowlingRoster,
      delivery: { runsOffBat, extraType, isWicket, batter },
      isLegal,
      legalBallsAfter: nextScore.legalBalls,
      normalizedExtras,
    });

    const inningsEnded = isInningsComplete({
      score: nextScore,
      oversPerInnings: match.oversPerInnings,
      innings: match.innings,
      target: match.target ?? null,
    });

    let nextStatus = "live";
    let nextTarget = match.target ?? null;
    let nextInnings1Summary = match.innings1Summary || {
      battingTeam: null,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
    };
    let nextInningsBreakUntil = null;

    if (inningsEnded && match.innings === 1) {
      nextStatus = "innings_break";
      nextTarget = nextScore.runs + 1;
      nextInnings1Summary = {
        battingTeam,
        runs: nextScore.runs,
        wickets: nextScore.wickets,
        legalBalls: nextScore.legalBalls,
      };
      nextInningsBreakUntil = new Date(Date.now() + env.SIM_BREAK_MS);
    } else if (inningsEnded && match.innings === 2) {
      nextStatus = "completed";
      nextInningsBreakUntil = new Date(Date.now() + env.SIM_BREAK_MS);
    }

    // Persist Ball FIRST, then update Match, then broadcast
    const createdBall = await Ball.create({
      matchId,
      roundNumber: match.roundNumber,
      seq,
      innings: match.innings,
      overNumber,
      ballInOver,
      isLegal,
      runsOffBat,
      extraType,
      extraRuns: normalizedExtras,
      totalRuns,
      isWicket,
      wicketType,
      batter,
      bowler,
      commentary: "",
    });

    const updatedMatch = await Match.findOneAndUpdate(
      { matchId },
      {
        $set: {
          lastSeq: seq,
          score: nextScore,
          currentState: nextState,
          status: nextStatus,
          target: nextTarget,
          innings1Summary: nextInnings1Summary,
          inningsBreakUntil: nextInningsBreakUntil,
        },
      },
      { returnDocument: "after", runValidators: true }
    ).lean();

    const ballDto = toBallDto(createdBall);
    const scorecard = buildMatchSnapshot(updatedMatch);

    broadcast(matchId, {
      type: "ball",
      seq: ballDto.seq,
      ball: ballDto,
      scorecard,
    });

    // Fire-and-forget async commentary patch (must never delay live ball fan-out)
    enqueueCommentary(ballDto);

    if (nextStatus === "innings_break" || nextStatus === "completed") {
      broadcast(matchId, {
        type: "status",
        matchId,
        status: nextStatus,
        scorecard,
      });
      enqueueInningsSummary({
        matchId,
        roundNumber: match.roundNumber,
        innings: match.innings,
      });
    }

    const overCompleted = isLegal && ballInOver === 6;
    if (overCompleted || inningsEnded) {
      const scoring = await scoreOverPredictions({
        matchId,
        roundNumber: match.roundNumber,
        innings: match.innings,
        overNumber,
      });
      const lb = await getLeaderboard(matchId, { scope: "round" });
      broadcast(matchId, {
        type: "leaderboard",
        matchId,
        roundNumber: match.roundNumber,
        innings: match.innings,
        over: overNumber,
        actualRuns: scoring.actualRuns,
        actualBucket: scoring.actualBucket,
        leaderboard: lb.leaderboard,
      });
    }

    return {
      skipped: false,
      ball: ballDto,
      scorecard,
    };
  });
}
