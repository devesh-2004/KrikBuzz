import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BUCKETS,
  getBucketForRuns,
  isOverLocked,
  scorePrediction,
} from "./predictions.js";

describe("prediction bucket and scoring helpers", () => {
  it("maps run totals to exact prediction buckets across boundaries", () => {
    assert.deepEqual(BUCKETS, ["0-5", "6-10", "11+"]);
    assert.equal(getBucketForRuns(0), "0-5");
    assert.equal(getBucketForRuns(5), "0-5");
    assert.equal(getBucketForRuns(6), "6-10");
    assert.equal(getBucketForRuns(10), "6-10");
    assert.equal(getBucketForRuns(11), "11+");
    assert.equal(getBucketForRuns(24), "11+");
  });

  it("awards 10 for exact, 3 for adjacent, and 0 for opposite bucket", () => {
    assert.equal(scorePrediction("0-5", 4), 10);
    assert.equal(scorePrediction("0-5", 8), 3);
    assert.equal(scorePrediction("0-5", 15), 0);

    assert.equal(scorePrediction("6-10", 7), 10);
    assert.equal(scorePrediction("6-10", 2), 3);
    assert.equal(scorePrediction("6-10", 12), 3);

    assert.equal(scorePrediction("11+", 14), 10);
    assert.equal(scorePrediction("11+", 9), 3);
    assert.equal(scorePrediction("11+", 3), 0);
  });

  it("evaluates over lock states accurately", () => {
    assert.deepEqual(
      isOverLocked({
        match: { status: "live", innings: 1 },
        innings: 1,
        overNumber: 1,
        firstBallExists: true,
      }),
      { locked: true, reason: "over_already_started" }
    );

    assert.deepEqual(
      isOverLocked({
        match: { status: "live", innings: 2 },
        innings: 1,
        overNumber: 3,
        firstBallExists: false,
      }),
      { locked: true, reason: "innings_already_finished" }
    );

    assert.deepEqual(
      isOverLocked({
        match: { status: "innings_break", innings: 1 },
        innings: 1,
        overNumber: 5,
        firstBallExists: false,
      }),
      { locked: true, reason: "innings_already_finished" }
    );

    assert.deepEqual(
      isOverLocked({
        match: { status: "completed", innings: 2 },
        innings: 2,
        overNumber: 5,
        firstBallExists: false,
      }),
      { locked: true, reason: "innings_already_finished" }
    );

    assert.deepEqual(
      isOverLocked({
        match: { status: "live", innings: 1 },
        innings: 1,
        overNumber: 2,
        firstBallExists: false,
      }),
      { locked: false, reason: null }
    );

    assert.deepEqual(
      isOverLocked({
        match: { status: "innings_break", innings: 1 },
        innings: 2,
        overNumber: 1,
        firstBallExists: false,
      }),
      { locked: false, reason: null }
    );
  });
});
