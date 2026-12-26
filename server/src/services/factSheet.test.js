import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildFactSheetFromDocs } from "./factSheet.service.js";

describe("factSheet.service deterministic match stats builder", () => {
  it("computes batter ballsFaced, bowler runsConceded, SR/economy divide-by-zero guards, and fall of wickets accurately", () => {
    const match = {
      matchId: "demo",
      title: "India vs Australia",
      teamA: "India",
      teamB: "Australia",
      status: "live",
      oversPerInnings: 5,
      roundNumber: 2,
      innings: 1,
      lastSeq: 6,
      target: null,
      score: {
        runs: 14,
        wickets: 1,
        legalBalls: 4,
        extras: 4,
        wides: 1,
        noBalls: 1,
        byes: 1,
        legByes: 1,
      },
      innings1Summary: { battingTeam: null, runs: 0, wickets: 0, legalBalls: 0 },
      currentState: {
        striker: "V. Kohli",
        nonStriker: "Y. Jaiswal",
        currentBowler: "P. Cummins",
      },
    };

    const balls = [
      // 1.1: 4 runs off bat (legal)
      {
        roundNumber: 2,
        seq: 1,
        innings: 1,
        overNumber: 1,
        ballInOver: 1,
        isLegal: true,
        runsOffBat: 4,
        extraType: "none",
        extraRuns: 0,
        totalRuns: 4,
        isWicket: false,
        batter: "R. Sharma",
        bowler: "P. Cummins",
      },
      // Wide: must NOT increment R. Sharma ballsFaced; adds 1 to Cummins runsConceded
      {
        roundNumber: 2,
        seq: 2,
        innings: 1,
        overNumber: 1,
        ballInOver: 2,
        isLegal: false,
        runsOffBat: 0,
        extraType: "wide",
        extraRuns: 1,
        totalRuns: 1,
        isWicket: false,
        batter: "R. Sharma",
        bowler: "P. Cummins",
      },
      // No-ball + 6 off bat: DOES increment R. Sharma ballsFaced; adds 7 to Cummins runsConceded
      {
        roundNumber: 2,
        seq: 3,
        innings: 1,
        overNumber: 1,
        ballInOver: 2,
        isLegal: false,
        runsOffBat: 6,
        extraType: "no_ball",
        extraRuns: 1,
        totalRuns: 7,
        isWicket: false,
        batter: "R. Sharma",
        bowler: "P. Cummins",
      },
      // Bye (1): increments ballsFaced, 0 runs for batter, EXCLUDED from Cummins runsConceded
      {
        roundNumber: 2,
        seq: 4,
        innings: 1,
        overNumber: 1,
        ballInOver: 2,
        isLegal: true,
        runsOffBat: 0,
        extraType: "bye",
        extraRuns: 1,
        totalRuns: 1,
        isWicket: false,
        batter: "R. Sharma",
        bowler: "P. Cummins",
      },
      // Leg-bye (1): increments ballsFaced, 0 runs for batter, EXCLUDED from Cummins runsConceded
      {
        roundNumber: 2,
        seq: 5,
        innings: 1,
        overNumber: 1,
        ballInOver: 3,
        isLegal: true,
        runsOffBat: 0,
        extraType: "leg_bye",
        extraRuns: 1,
        totalRuns: 1,
        isWicket: false,
        batter: "Y. Jaiswal",
        bowler: "P. Cummins",
      },
      // Wicket: R. Sharma out bowled
      {
        roundNumber: 2,
        seq: 6,
        innings: 1,
        overNumber: 1,
        ballInOver: 4,
        isLegal: true,
        runsOffBat: 0,
        extraType: "none",
        extraRuns: 0,
        totalRuns: 0,
        isWicket: true,
        wicketType: "bowled",
        batter: "R. Sharma",
        bowler: "P. Cummins",
      },
    ];

    const sheet = buildFactSheetFromDocs({
      match,
      balls,
      predictionLeaders: [{ rank: 1, name: "Fan One", points: 10, exactHits: 1, adjacentHits: 0 }],
    });

    assert.equal(sheet.match.roundNumber, 2);
    assert.equal(sheet.topScorer.name, "R. Sharma");
    assert.equal(sheet.topScorer.runs, 10);
    // Balls faced: seq 1, 3 (no_ball), 4 (bye), 6 (wicket) => 4 (wide seq 2 excluded)
    assert.equal(sheet.topScorer.ballsFaced, 4);
    assert.equal(sheet.topScorer.fours, 1);
    assert.equal(sheet.topScorer.sixes, 1);
    assert.equal(sheet.topScorer.strikeRate, 250);
    assert.equal(sheet.topScorer.out, true);
    assert.equal(sheet.topScorer.wicketType, "bowled");

    // V. Kohli on crease with 0 balls faced -> SR guarded to 0
    const kohli = sheet.inningsBreakdown[1].batters.find((b) => b.name === "V. Kohli");
    assert.ok(kohli);
    assert.equal(kohli.ballsFaced, 0);
    assert.equal(kohli.strikeRate, 0);

    // P. Cummins: 4 legal balls, conceded 4 + 1 (wide) + 7 (nb+6) = 12 (byes/leg-byes excluded)
    assert.equal(sheet.topBowler.name, "P. Cummins");
    assert.equal(sheet.topBowler.legalBalls, 4);
    assert.equal(sheet.topBowler.overs, "0.4");
    assert.equal(sheet.topBowler.runsConceded, 12);
    assert.equal(sheet.topBowler.wickets, 1);
    assert.equal(sheet.topBowler.economy, 18);

    // Fall of wickets
    assert.equal(sheet.fallOfWickets.length, 1);
    assert.deepEqual(sheet.fallOfWickets[0], {
      innings: 1,
      wicketNumber: 1,
      scoreAtFall: "14/1",
      overs: "0.4",
      batter: "R. Sharma",
      bowler: "P. Cummins",
      wicketType: "bowled",
    });
  });

  it("guards bowler economy divide-by-zero when 0 legal balls have been bowled", () => {
    const match = {
      matchId: "demo",
      title: "India vs Australia",
      teamA: "India",
      teamB: "Australia",
      status: "live",
      oversPerInnings: 5,
      roundNumber: 1,
      innings: 1,
      lastSeq: 1,
      score: { runs: 1, wickets: 0, legalBalls: 0, extras: 1, wides: 1 },
      currentState: { striker: "R. Sharma", nonStriker: "Y. Jaiswal", currentBowler: "P. Cummins" },
    };

    const sheet = buildFactSheetFromDocs({
      match,
      balls: [
        {
          roundNumber: 1,
          seq: 1,
          innings: 1,
          overNumber: 1,
          ballInOver: 1,
          isLegal: false,
          runsOffBat: 0,
          extraType: "wide",
          extraRuns: 1,
          totalRuns: 1,
          isWicket: false,
          batter: "R. Sharma",
          bowler: "P. Cummins",
        },
      ],
    });

    assert.equal(sheet.topBowler.legalBalls, 0);
    assert.equal(sheet.topBowler.economy, 0);
  });
});
