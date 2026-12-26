import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildFallbackCommentary,
  enqueueCommentary,
  sanitizeCommentary,
} from "./commentary.service.js";

const sampleBall = {
  matchId: "demo",
  roundNumber: 1,
  seq: 7,
  innings: 1,
  overNumber: 2,
  ballInOver: 1,
  batter: "V. Kohli",
  bowler: "M. Starc",
  runsOffBat: 4,
  extraType: "none",
  extraRuns: 0,
  totalRuns: 4,
  isWicket: false,
  wicketType: null,
};

describe("commentary.service fallback, sanitizer, and async queue", () => {
  it("builds deterministic commentary strictly from ball fields", () => {
    const fourLine = buildFallbackCommentary(sampleBall);
    assert.equal(fourLine.includes("2.1"), true);
    assert.equal(fourLine.includes("M. Starc"), true);
    assert.equal(fourLine.includes("V. Kohli"), true);
    assert.equal(fourLine.includes("FOUR"), true);

    const wideLine = buildFallbackCommentary({
      ...sampleBall,
      runsOffBat: 0,
      extraType: "wide",
      extraRuns: 1,
      totalRuns: 1,
    });
    assert.equal(wideLine.includes("Wide ball"), true);

    const wicketLine = buildFallbackCommentary({
      ...sampleBall,
      runsOffBat: 0,
      totalRuns: 0,
      isWicket: true,
      wicketType: "bowled",
    });
    assert.equal(wicketLine.includes("OUT (bowled)"), true);
  });

  it("sanitizes formatting, caps length, and rejects ungrounded stats", () => {
    const cleaned = sanitizeCommentary(
      '  "**2.1** M. Starc to V. Kohli:\n4 runs driven through cover!"  ',
      sampleBall
    );
    assert.equal(
      cleaned,
      "2.1 M. Starc to V. Kohli: 4 runs driven through cover!"
    );

    const longText = `2.1 ${"great shot ".repeat(20)}`;
    const capped = sanitizeCommentary(longText, sampleBall);
    assert.equal(capped.length <= 160, true);

    assert.equal(sanitizeCommentary("   ", sampleBall), null);
    assert.equal(
      sanitizeCommentary("145 km/h rocket driven for 4!", sampleBall),
      null
    );
    assert.equal(
      sanitizeCommentary("Kohli reaches 88 runs with a 4!", sampleBall),
      null
    );
  });

  it("catches LLM errors internally and emits deterministic fallback without throwing", async () => {
    const persisted = [];
    const broadcasted = [];

    enqueueCommentary(sampleBall, {
      useLlm: true,
      llmFn: async () => {
        throw new Error("Simulated Gemini outage");
      },
      persistFn: async (ball, commentary) => {
        persisted.push({ seq: ball.seq, commentary });
      },
      broadcastFn: (ball, commentary, source) => {
        broadcasted.push({ ballSeq: ball.seq, commentary, source });
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 40));

    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].seq, 7);
    assert.equal(persisted[0].commentary.includes("FOUR"), true);

    assert.equal(broadcasted.length, 1);
    assert.equal(broadcasted[0].ballSeq, 7);
    assert.equal(broadcasted[0].source, "fallback");
  });
});
