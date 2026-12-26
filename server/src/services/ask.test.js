import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  answerFromFactSheetFallback,
  detectUnsupportedTopic,
  verifyAnswerNumbers,
} from "./ask.service.js";
import { buildFactSheetFromDocs } from "./factSheet.service.js";

const sampleFactSheet = buildFactSheetFromDocs({
  match: {
    matchId: "demo",
    title: "India vs Australia",
    teamA: "India",
    teamB: "Australia",
    status: "live",
    oversPerInnings: 5,
    roundNumber: 1,
    innings: 1,
    lastSeq: 3,
    score: { runs: 10, wickets: 0, legalBalls: 3, extras: 0 },
    currentState: {
      striker: "R. Sharma",
      nonStriker: "Y. Jaiswal",
      currentBowler: "P. Cummins",
    },
  },
  balls: [
    {
      roundNumber: 1,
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
    {
      roundNumber: 1,
      seq: 2,
      innings: 1,
      overNumber: 1,
      ballInOver: 2,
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
      seq: 3,
      innings: 1,
      overNumber: 1,
      ballInOver: 3,
      isLegal: true,
      runsOffBat: 0,
      extraType: "none",
      extraRuns: 0,
      totalRuns: 0,
      isWicket: false,
      batter: "R. Sharma",
      bowler: "P. Cummins",
    },
  ],
});

describe("ask.service grounding and numeric guardrails", () => {
  it("detects out-of-scope topics before calling an LLM", () => {
    assert.equal(detectUnsupportedTopic("What was the ball speed in km/h?").unsupported, true);
    assert.equal(detectUnsupportedTopic("What is the weather and humidity?").unsupported, true);
    assert.equal(detectUnsupportedTopic("Is Kohli carrying an injury?").unsupported, true);
    assert.equal(detectUnsupportedTopic("What are the betting odds?").unsupported, true);

    assert.equal(detectUnsupportedTopic("Who is the top scorer?").unsupported, false);
    assert.equal(detectUnsupportedTopic("What is the current run rate?").unsupported, false);
  });

  it("allows grounded numbers and question numbers while rejecting invented stats", () => {
    const valid = verifyAnswerNumbers(
      "In the 1st innings, R. Sharma leads with 10 runs off 3 balls (SR 333.33) in Over 1.",
      sampleFactSheet,
      "Who is the top scorer in over 1?"
    );
    assert.equal(valid.valid, true);

    const inventedSpeed = verifyAnswerNumbers(
      "Cummins bowled at 145 km/h to dismiss him.",
      sampleFactSheet,
      "How fast was that ball?"
    );
    assert.equal(inventedSpeed.valid, false);
    assert.deepEqual(inventedSpeed.invalidNumbers, ["145"]);

    const inventedRuns = verifyAnswerNumbers(
      "R. Sharma has scored 68 runs.",
      sampleFactSheet,
      "Who is the top scorer?"
    );
    assert.equal(inventedRuns.valid, false);
    assert.deepEqual(inventedRuns.invalidNumbers, ["68"]);

    const inventedPct = verifyAnswerNumbers(
      "India has a 52% chance of winning.",
      sampleFactSheet,
      "Who will win?"
    );
    assert.equal(inventedPct.valid, false);
    assert.deepEqual(inventedPct.invalidNumbers, ["52"]);
  });

  it("answers core deterministic queries accurately via fallback", () => {
    const topRes = answerFromFactSheetFallback(
      "Who is the top scorer?",
      sampleFactSheet
    );
    assert.equal(topRes.matched, true);
    assert.equal(topRes.answerable, true);
    assert.equal(topRes.answer.includes("R. Sharma"), true);
    assert.equal(topRes.answer.includes("10"), true);

    const rrRes = answerFromFactSheetFallback(
      "What is the current run rate?",
      sampleFactSheet
    );
    assert.equal(rrRes.matched, true);
    assert.equal(rrRes.answerable, true);
    assert.equal(rrRes.answer.includes("20"), true);
  });
});
