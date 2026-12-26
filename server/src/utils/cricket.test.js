import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyDeliveryToScore,
  buildMatchSnapshot,
  computeRunRate,
  computeTotalRuns,
  formatOvers,
  getOverAndBall,
  isInningsComplete,
  isLegalDelivery,
} from "./cricket.js";

describe("cricket scorecard reducer utilities", () => {
  it("formats legal balls into standard overs notation", () => {
    assert.equal(formatOvers(0), "0.0");
    assert.equal(formatOvers(5), "0.5");
    assert.equal(formatOvers(6), "1.0");
    assert.equal(formatOvers(14), "2.2");
  });

  it("computes 1-indexed overNumber and ballInOver", () => {
    assert.deepEqual(getOverAndBall(0, true), { overNumber: 1, ballInOver: 1 });
    assert.deepEqual(getOverAndBall(5, true), { overNumber: 1, ballInOver: 6 });
    assert.deepEqual(getOverAndBall(6, true), { overNumber: 2, ballInOver: 1 });
    assert.deepEqual(getOverAndBall(14, false), { overNumber: 3, ballInOver: 3 });
  });

  it("identifies legal vs illegal delivery types", () => {
    assert.equal(isLegalDelivery("none"), true);
    assert.equal(isLegalDelivery("bye"), true);
    assert.equal(isLegalDelivery("leg_bye"), true);
    assert.equal(isLegalDelivery("wide"), false);
    assert.equal(isLegalDelivery("no_ball"), false);
  });

  it("computes total runs and ensures wides/no-balls add at least 1 extra when omitted", () => {
    assert.equal(computeTotalRuns(4, "none", 0), 4);
    assert.equal(computeTotalRuns(0, "wide"), 1);
    assert.equal(computeTotalRuns(0, "wide", 2), 2);
    assert.equal(computeTotalRuns(4, "no_ball"), 5);
    assert.equal(computeTotalRuns(0, "bye", 2), 2);
    assert.equal(computeTotalRuns(0, "leg_bye", 1), 1);
  });

  it("applies wides and no-balls without incrementing legalBalls", () => {
    const startScore = {
      runs: 10,
      wickets: 1,
      legalBalls: 6,
      extras: 0,
      wides: 0,
      noBalls: 0,
      byes: 0,
      legByes: 0,
    };

    const afterWide = applyDeliveryToScore(startScore, {
      runsOffBat: 0,
      extraType: "wide",
    });
    assert.equal(afterWide.runs, 11);
    assert.equal(afterWide.extras, 1);
    assert.equal(afterWide.wides, 1);
    assert.equal(afterWide.legalBalls, 6);

    const afterNoBall = applyDeliveryToScore(afterWide, {
      runsOffBat: 4,
      extraType: "no_ball",
    });
    assert.equal(afterNoBall.runs, 16);
    assert.equal(afterNoBall.extras, 2);
    assert.equal(afterNoBall.noBalls, 1);
    assert.equal(afterNoBall.legalBalls, 6);
  });

  it("applies byes and leg-byes and increments legalBalls", () => {
    const startScore = {
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      extras: 0,
      wides: 0,
      noBalls: 0,
      byes: 0,
      legByes: 0,
    };

    const afterBye = applyDeliveryToScore(startScore, {
      runsOffBat: 0,
      extraType: "bye",
      extraRuns: 2,
    });
    assert.equal(afterBye.runs, 2);
    assert.equal(afterBye.extras, 2);
    assert.equal(afterBye.byes, 2);
    assert.equal(afterBye.legalBalls, 1);

    const afterLegBye = applyDeliveryToScore(afterBye, {
      runsOffBat: 0,
      extraType: "leg_bye",
      extraRuns: 1,
    });
    assert.equal(afterLegBye.runs, 3);
    assert.equal(afterLegBye.extras, 3);
    assert.equal(afterLegBye.legByes, 1);
    assert.equal(afterLegBye.legalBalls, 2);
  });

  it("caps wickets at 10", () => {
    const score = { runs: 40, wickets: 10, legalBalls: 20 };
    const updated = applyDeliveryToScore(score, {
      runsOffBat: 0,
      extraType: "none",
      isWicket: true,
    });
    assert.equal(updated.wickets, 10);
  });

  it("guards divide-by-zero in computeRunRate", () => {
    assert.equal(computeRunRate(0, 0), 0);
    assert.equal(computeRunRate(5, 0), 0);
    assert.equal(computeRunRate(18, 12), 9);
    assert.equal(computeRunRate(25, 14), 10.71);
  });

  it("evaluates innings completion on 10 wickets, overs exhausted, and target chased", () => {
    assert.equal(
      isInningsComplete({
        score: { runs: 20, wickets: 10, legalBalls: 12 },
        oversPerInnings: 5,
        innings: 1,
        target: null,
      }),
      true
    );

    assert.equal(
      isInningsComplete({
        score: { runs: 42, wickets: 2, legalBalls: 30 },
        oversPerInnings: 5,
        innings: 1,
        target: null,
      }),
      true
    );

    assert.equal(
      isInningsComplete({
        score: { runs: 51, wickets: 3, legalBalls: 18 },
        oversPerInnings: 5,
        innings: 2,
        target: 51,
      }),
      true
    );

    assert.equal(
      isInningsComplete({
        score: { runs: 50, wickets: 3, legalBalls: 18 },
        oversPerInnings: 5,
        innings: 2,
        target: 51,
      }),
      false
    );
  });

  it("builds a clean match snapshot with computed overs and runRate", () => {
    const snapshot = buildMatchSnapshot({
      matchId: "demo",
      title: "India vs Australia — Live Demo",
      teamA: "India",
      teamB: "Australia",
      status: "live",
      oversPerInnings: 5,
      roundNumber: 1,
      innings: 1,
      lastSeq: 14,
      target: null,
      score: { runs: 25, wickets: 1, legalBalls: 14 },
      innings1Summary: { battingTeam: null, runs: 0, wickets: 0, legalBalls: 0 },
      currentState: { striker: "V. Kohli", nonStriker: "R. Sharma", currentBowler: "M. Starc" },
    });

    assert.equal(snapshot.overs, "2.2");
    assert.equal(snapshot.runRate, 10.71);
    assert.equal(snapshot.battingTeam, "India");
    assert.equal(snapshot.bowlingTeam, "Australia");
  });
});
