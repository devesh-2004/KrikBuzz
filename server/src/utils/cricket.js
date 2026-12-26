const NON_LEGAL_EXTRAS = new Set(["wide", "no_ball"]);

/**
 * Format legal deliveries into standard cricket overs notation (e.g. 14 -> "2.2").
 */
export function formatOvers(legalBalls) {
  const safeBalls = Math.max(
    0,
    Number.isFinite(Number(legalBalls)) ? Math.floor(Number(legalBalls)) : 0
  );
  return `${Math.floor(safeBalls / 6)}.${safeBalls % 6}`;
}

/**
 * Compute current run rate (runs per 6 legal balls), returning 0 when legalBalls is 0.
 */
export function computeRunRate(runs, legalBalls) {
  const safeBalls = Number(legalBalls) || 0;
  if (safeBalls <= 0) {
    return 0;
  }
  const safeRuns = Number(runs) || 0;
  return Number(((safeRuns * 6) / safeBalls).toFixed(2));
}

/**
 * Return true for legal deliveries ("none", "bye", "leg_bye") and false for "wide" / "no_ball".
 */
export function isLegalDelivery(extraType = "none") {
  return !NON_LEGAL_EXTRAS.has(extraType);
}

/**
 * Normalize extra runs so wides and no-balls always contribute at least 1 extra run.
 */
export function normalizeExtraRuns(extraType = "none", extraRuns) {
  const parsed =
    extraRuns === undefined || extraRuns === null ? null : Number(extraRuns);
  const safe =
    parsed !== null && Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : null;

  if (extraType === "wide" || extraType === "no_ball") {
    return Math.max(1, safe ?? 1);
  }
  if (extraType === "bye" || extraType === "leg_bye") {
    return safe ?? 0;
  }
  return 0;
}

/**
 * Compute total runs for a delivery (runsOffBat + normalized extraRuns).
 */
export function computeTotalRuns(runsOffBat = 0, extraType = "none", extraRuns) {
  const safeBat = Math.max(0, Math.floor(Number(runsOffBat) || 0));
  return safeBat + normalizeExtraRuns(extraType, extraRuns);
}

/**
 * Compute 1-indexed overNumber and ballInOver from legalBallsBefore.
 */
export function getOverAndBall(legalBallsBefore, _isLegal = true) {
  const safeBalls = Math.max(0, Math.floor(Number(legalBallsBefore) || 0));
  return {
    overNumber: Math.floor(safeBalls / 6) + 1,
    ballInOver: (safeBalls % 6) + 1,
  };
}

/**
 * Return a new score object with the delivery applied (pure / immutable).
 */
export function applyDeliveryToScore(score = {}, delivery = {}) {
  const extraType = delivery.extraType ?? "none";
  const runsOffBat = Math.max(0, Math.floor(Number(delivery.runsOffBat ?? 0) || 0));
  const extraRuns = normalizeExtraRuns(extraType, delivery.extraRuns);
  const legal = isLegalDelivery(extraType);
  const totalRuns = runsOffBat + extraRuns;
  const prevWickets = Math.max(0, Math.floor(Number(score.wickets ?? 0) || 0));

  return {
    runs: Math.max(0, Math.floor(Number(score.runs ?? 0) || 0)) + totalRuns,
    wickets: delivery.isWicket ? Math.min(10, prevWickets + 1) : prevWickets,
    legalBalls:
      Math.max(0, Math.floor(Number(score.legalBalls ?? 0) || 0)) +
      (legal ? 1 : 0),
    extras: Math.max(0, Math.floor(Number(score.extras ?? 0) || 0)) + extraRuns,
    wides:
      Math.max(0, Math.floor(Number(score.wides ?? 0) || 0)) +
      (extraType === "wide" ? extraRuns : 0),
    noBalls:
      Math.max(0, Math.floor(Number(score.noBalls ?? 0) || 0)) +
      (extraType === "no_ball" ? extraRuns : 0),
    byes:
      Math.max(0, Math.floor(Number(score.byes ?? 0) || 0)) +
      (extraType === "bye" ? extraRuns : 0),
    legByes:
      Math.max(0, Math.floor(Number(score.legByes ?? 0) || 0)) +
      (extraType === "leg_bye" ? extraRuns : 0),
  };
}

/**
 * Determine whether the current innings has finished.
 */
export function isInningsComplete({
  score,
  oversPerInnings,
  innings,
  target = null,
}) {
  const wickets = Number(score?.wickets ?? 0);
  const legalBalls = Number(score?.legalBalls ?? 0);
  const runs = Number(score?.runs ?? 0);

  if (wickets >= 10) {
    return true;
  }
  if (legalBalls >= oversPerInnings * 6) {
    return true;
  }
  if (
    innings === 2 &&
    target !== null &&
    target !== undefined &&
    runs >= target
  ) {
    return true;
  }
  return false;
}

/**
 * Convert a Ball document/lean record into a clean API/WS DTO.
 */
export function toBallDto(ballDoc) {
  const b = typeof ballDoc?.toObject === "function" ? ballDoc.toObject() : ballDoc;
  return {
    id: b._id ? b._id.toString() : b.id,
    matchId: b.matchId,
    roundNumber: b.roundNumber,
    seq: b.seq,
    innings: b.innings,
    overNumber: b.overNumber,
    ballInOver: b.ballInOver,
    isLegal: b.isLegal,
    runsOffBat: b.runsOffBat,
    extraType: b.extraType,
    extraRuns: b.extraRuns,
    totalRuns: b.totalRuns,
    isWicket: b.isWicket,
    wicketType: b.wicketType ?? null,
    batter: b.batter,
    bowler: b.bowler,
    commentary: b.commentary ?? "",
    createdAt: b.createdAt ?? null,
  };
}

/**
 * Build a clean API/WS scorecard snapshot from a Match document.
 */
export function buildMatchSnapshot(matchDoc) {
  const m =
    typeof matchDoc?.toObject === "function" ? matchDoc.toObject() : matchDoc;
  const score = {
    runs: m.score?.runs ?? 0,
    wickets: m.score?.wickets ?? 0,
    legalBalls: m.score?.legalBalls ?? 0,
    extras: m.score?.extras ?? 0,
    wides: m.score?.wides ?? 0,
    noBalls: m.score?.noBalls ?? 0,
    byes: m.score?.byes ?? 0,
    legByes: m.score?.legByes ?? 0,
  };
  const innings1Summary = {
    battingTeam: m.innings1Summary?.battingTeam ?? null,
    runs: m.innings1Summary?.runs ?? 0,
    wickets: m.innings1Summary?.wickets ?? 0,
    legalBalls: m.innings1Summary?.legalBalls ?? 0,
    overs: formatOvers(m.innings1Summary?.legalBalls ?? 0),
  };
  const currentState = {
    striker: m.currentState?.striker ?? null,
    nonStriker: m.currentState?.nonStriker ?? null,
    currentBowler: m.currentState?.currentBowler ?? null,
    nextBatterIndex: m.currentState?.nextBatterIndex ?? 2,
    dismissedBatters: Array.isArray(m.currentState?.dismissedBatters)
      ? [...m.currentState.dismissedBatters]
      : [],
    bowlerIndex: m.currentState?.bowlerIndex ?? 0,
  };

  return {
    matchId: m.matchId,
    title: m.title,
    teamA: m.teamA,
    teamB: m.teamB,
    battingTeam: m.innings === 1 ? m.teamA : m.teamB,
    bowlingTeam: m.innings === 1 ? m.teamB : m.teamA,
    status: m.status,
    oversPerInnings: m.oversPerInnings,
    roundNumber: m.roundNumber,
    innings: m.innings,
    lastSeq: m.lastSeq,
    target: m.target ?? null,
    inningsBreakUntil: m.inningsBreakUntil ?? null,
    overs: formatOvers(score.legalBalls),
    runRate: computeRunRate(score.runs, score.legalBalls),
    score,
    innings1Summary,
    currentState,
  };
}
