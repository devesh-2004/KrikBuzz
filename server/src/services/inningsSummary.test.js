import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildFactSheetFromDocs } from "./factSheet.service.js";
import {
  buildFallbackHighlights,
  generateInningsHighlights,
} from "./inningsSummary.service.js";

describe("inningsSummary.service grounded highlights and fallback", () => {
  it("builds 3 deterministic highlights for innings 1 and handles 0-wicket innings 2", () => {
    const match = {
      matchId: "demo",
      title: "India vs Australia",
      teamA: "India",
      teamB: "Australia",
      status: "completed",
      oversPerInnings: 5,
      roundNumber: 1,
      innings: 2,
      lastSeq: 6,
      target: 17,
      score: { runs: 18, wickets: 0, legalBalls: 4, extras: 0 },
      innings1Summary: {
        battingTeam: "India",
        runs: 16,
        wickets: 1,
        legalBalls: 30,
      },
      currentState: {
        striker: "T. Head",
        nonStriker: "M. Marsh",
        currentBowler: "J. Bumrah",
      },
    };

    const balls = [
      {
        roundNumber: 1,
        seq: 1,
        innings: 1,
        overNumber: 1,
        ballInOver: 1,
        isLegal: true,
        runsOffBat: 6,
        extraType: "none",
        extraRuns: 0,
        totalRuns: 6,
        isWicket: false,
        batter: "R. Sharma",
        bowler: "P. Cummins",
      },
      {
        roundNumber: 1,
        seq: 2,
        innings: 1,
        overNumber: 5,
        ballInOver: 6,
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
      {
        roundNumber: 1,
        seq: 3,
        innings: 2,
        overNumber: 1,
        ballInOver: 1,
        isLegal: true,
        runsOffBat: 6,
        extraType: "none",
        extraRuns: 0,
        totalRuns: 6,
        isWicket: false,
        batter: "T. Head",
        bowler: "J. Bumrah",
      },
      {
        roundNumber: 1,
        seq: 4,
        innings: 2,
        overNumber: 1,
        ballInOver: 2,
        isLegal: true,
        runsOffBat: 6,
        extraType: "none",
        extraRuns: 0,
        totalRuns: 6,
        isWicket: false,
        batter: "T. Head",
        bowler: "J. Bumrah",
      },
      {
        roundNumber: 1,
        seq: 5,
        innings: 2,
        overNumber: 1,
        ballInOver: 3,
        isLegal: true,
        runsOffBat: 6,
        extraType: "none",
        extraRuns: 0,
        totalRuns: 6,
        isWicket: false,
        batter: "T. Head",
        bowler: "J. Bumrah",
      },
    ];

    const factSheet = buildFactSheetFromDocs({ match, balls });

    const inn1 = buildFallbackHighlights({ factSheet, innings: 1 });
    assert.equal(inn1.length, 3);
    assert.equal(inn1[0].includes("India posted 16/1"), true);
    assert.equal(inn1[1].includes("R. Sharma"), true);
    assert.equal(inn1[2].includes("P. Cummins"), true);

    const inn2 = buildFallbackHighlights({ factSheet, innings: 2 });
    assert.equal(inn2.length, 3);
    assert.equal(inn2[0].includes("chased target 17"), true);
    assert.equal(inn2[1].includes("T. Head scored 18"), true);
    assert.equal(inn2[2].includes("0 wickets"), true);
  });

  it("replaces any ungrounded LLM highlight with deterministic fallback while keeping grounded bullets", async () => {
    const factSheet = buildFactSheetFromDocs({
      match: {
        matchId: "demo",
        title: "India vs Australia",
        teamA: "India",
        teamB: "Australia",
        status: "innings_break",
        oversPerInnings: 5,
        roundNumber: 1,
        innings: 1,
        lastSeq: 1,
        target: 7,
        score: { runs: 6, wickets: 0, legalBalls: 6, extras: 0 },
        innings1Summary: {
          battingTeam: "India",
          runs: 6,
          wickets: 0,
          legalBalls: 6,
        },
        currentState: {},
      },
      balls: [
        {
          roundNumber: 1,
          seq: 1,
          innings: 1,
          overNumber: 1,
          ballInOver: 1,
          isLegal: true,
          runsOffBat: 6,
          extraType: "none",
          extraRuns: 0,
          totalRuns: 6,
          isWicket: false,
          batter: "R. Sharma",
          bowler: "P. Cummins",
        },
      ],
    });

    const result = await generateInningsHighlights({
      factSheet,
      innings: 1,
      useLlm: true,
      llmFn: async () => ({
        ok: true,
        data: {
          highlights: [
            "India finished at 6/0 in 1.0 overs.",
            "R. Sharma hit a massive 148 km/h ball for 6.",
            "P. Cummins conceded 6 runs in 1.0 overs.",
          ],
        },
      }),
    });

    assert.equal(result.highlights.length, 3);
    assert.equal(result.highlights[0], "India finished at 6/0 in 1.0 overs.");
    // Bullet 1 (index 1) had ungrounded "148", so replaced with fallback!
    assert.equal(result.highlights[1].includes("148"), false);
    assert.equal(result.highlights[1].includes("R. Sharma"), true);
    assert.equal(result.highlights[2], "P. Cummins conceded 6 runs in 1.0 overs.");
    assert.equal(result.source, "fallback");
  });
});
