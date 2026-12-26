export const BUCKETS = ["0-5", "6-10", "11+"];

/**
 * Map total runs scored in an over to one of the 3 prediction buckets.
 */
export function getBucketForRuns(runs) {
  const safeRuns = Math.max(0, Number(runs) || 0);
  if (safeRuns <= 5) {
    return "0-5";
  }
  if (safeRuns <= 10) {
    return "6-10";
  }
  return "11+";
}

/**
 * Score a prediction against actual runs scored in the over:
 * exact bucket -> 10 pts, adjacent bucket -> 3 pts, opposite -> 0 pts.
 */
export function scorePrediction(predictedBucket, actualRuns) {
  const predictedIdx = BUCKETS.indexOf(predictedBucket);
  const actualIdx = BUCKETS.indexOf(getBucketForRuns(actualRuns));

  if (predictedIdx === -1 || actualIdx === -1) {
    return 0;
  }

  const diff = Math.abs(predictedIdx - actualIdx);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

/**
 * Determine whether predictions for (innings, overNumber) are locked.
 */
export function isOverLocked({
  match,
  innings,
  overNumber: _overNumber,
  firstBallExists = false,
}) {
  if (!match) {
    return { locked: true, reason: "match_not_found" };
  }
  if (match.status === "completed") {
    return { locked: true, reason: "innings_already_finished" };
  }
  if (innings < match.innings) {
    return { locked: true, reason: "innings_already_finished" };
  }
  if (match.status === "innings_break" && innings === 1) {
    return { locked: true, reason: "innings_already_finished" };
  }
  if (firstBallExists) {
    return { locked: true, reason: "over_already_started" };
  }
  return { locked: false, reason: null };
}
