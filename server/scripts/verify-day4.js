import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { connectDB, disconnectDB } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { Ball } from "../src/models/Ball.js";
import { ChatMessage } from "../src/models/ChatMessage.js";
import { Match } from "../src/models/Match.js";
import { Prediction } from "../src/models/Prediction.js";

const BASE_URL = (
  process.env.VERIFY_BASE_URL || `http://127.0.0.1:${env.PORT}`
).replace(/\/+$/, "");
const WS_BASE_URL = BASE_URL.replace(/^http/i, "ws");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(predicate, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await sleep(60);
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

function openWsClient(matchId) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `${WS_BASE_URL}/ws?matchId=${encodeURIComponent(matchId)}&since=0`
    );
    const messages = [];
    let gotSnapshot = false;

    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`WS connect timeout for ${matchId}`));
    }, 8000);

    ws.on("open", () => {
      clearTimeout(timer);
      resolve({
        ws,
        messages,
        hasSnapshot: () => gotSnapshot,
        closeCleanly: () =>
          new Promise((done) => {
            if (ws.readyState === WebSocket.CLOSED) return done();
            ws.once("close", () => done());
            ws.close();
          }),
      });
    });

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      messages.push(msg);
      if (msg.type === "snapshot") {
        gotSnapshot = true;
      } else if (msg.type !== "ball") {
        assert.equal(
          "seq" in msg,
          false,
          `Non-ball WS message "${msg.type}" unexpectedly contained seq`
        );
      }
    });

    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function run() {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  assert.ok(adminEmail && adminPassword, "ADMIN_EMAIL and ADMIN_PASSWORD required");

  const stamp = Date.now();
  const testMatchId = `test-d4-${stamp}`;
  let wsClient = null;

  await connectDB();

  try {
    await Match.create({
      matchId: testMatchId,
      title: "Day 4 Grounded AI & Commentary Match",
      teamA: "India",
      teamB: "Australia",
      status: "live",
      oversPerInnings: 2,
      roundNumber: 1,
      innings: 1,
      lastSeq: 0,
      currentState: {
        striker: "R. Sharma",
        nonStriker: "Y. Jaiswal",
        currentBowler: "P. Cummins",
        nextBatterIndex: 2,
        dismissedBatters: [],
        bowlerIndex: 0,
      },
      rosterA: [
        { name: "R. Sharma", role: "batter" },
        { name: "Y. Jaiswal", role: "batter" },
        { name: "V. Kohli", role: "batter" },
        { name: "J. Bumrah", role: "bowler" },
      ],
      rosterB: [
        { name: "T. Head", role: "batter" },
        { name: "M. Marsh", role: "batter" },
        { name: "P. Cummins", role: "bowler" },
        { name: "M. Starc", role: "bowler" },
      ],
    });

    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    assert.equal(loginRes.status, 200);
    const adminAuth = await loginRes.json();

    wsClient = await openWsClient(testMatchId);
    await waitUntil(() => wsClient.hasSnapshot(), 5000, "WS initial snapshot");

    // 1. Inject controlled deliveries (4, 6, wide, no-ball, bye, wicket)
    const deliveries = [
      { runsOffBat: 4, extraType: "none" },
      { runsOffBat: 6, extraType: "none" },
      { runsOffBat: 0, extraType: "wide", extraRuns: 1 },
      { runsOffBat: 0, extraType: "no_ball", extraRuns: 1 },
      { runsOffBat: 0, extraType: "bye", extraRuns: 1 },
      { runsOffBat: 0, extraType: "none", isWicket: true, wicketType: "bowled" },
    ];

    const simulateLatencies = [];
    for (const delivery of deliveries) {
      const t0 = Date.now();
      const simRes = await fetch(
        `${BASE_URL}/api/matches/${testMatchId}/simulate`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminAuth.token}`,
          },
          body: JSON.stringify(delivery),
        }
      );
      const elapsed = Date.now() - t0;
      simulateLatencies.push(elapsed);
      assert.equal(simRes.status, 201);
      assert.equal(
        elapsed < 1000,
        true,
        `/simulate took ${elapsed}ms (expected < 1000ms)`
      );
    }

    // Wait for all 6 ball + 6 commentary WS messages
    await waitUntil(
      () =>
        wsClient.messages.filter((m) => m.type === "commentary").length >=
        deliveries.length,
      8000,
      "All 6 commentary WS patches"
    );

    // Verify ball precedes commentary patch for every seq 1..6 and commentary uses ballSeq (no seq)
    for (let seq = 1; seq <= deliveries.length; seq += 1) {
      const ballIdx = wsClient.messages.findIndex(
        (m) => m.type === "ball" && m.seq === seq
      );
      const commIdx = wsClient.messages.findIndex(
        (m) => m.type === "commentary" && m.ballSeq === seq
      );
      assert.equal(ballIdx !== -1, true, `Missing ball frame seq=${seq}`);
      assert.equal(commIdx !== -1, true, `Missing commentary frame ballSeq=${seq}`);
      assert.equal(
        ballIdx < commIdx,
        true,
        `Commentary frame arrived before ball frame for seq=${seq}`
      );
      const commMsg = wsClient.messages[commIdx];
      assert.equal("seq" in commMsg, false);
      assert.equal(typeof commMsg.commentary, "string");
      assert.equal(commMsg.commentary.length > 0, true);
    }

    // Verify persisted commentary on GET /balls?since=0
    await sleep(100);
    const ballsRes = await fetch(
      `${BASE_URL}/api/matches/${testMatchId}/balls?since=0`
    );
    assert.equal(ballsRes.status, 200);
    const ballsData = await ballsRes.json();
    assert.equal(ballsData.balls.length, deliveries.length);
    for (const b of ballsData.balls) {
      assert.equal(
        typeof b.commentary === "string" && b.commentary.length > 0,
        true,
        `Expected persisted commentary on seq=${b.seq}`
      );
    }

    console.log(
      "1. Non-blocking commentary verified -> simulate latencies (ms):",
      simulateLatencies,
      "| sample commentary:",
      ballsData.balls[0].commentary
    );

    // Fetch current scorecard to assert exact computed numbers in /ask
    const matchRes = await fetch(`${BASE_URL}/api/matches/${testMatchId}`);
    const matchData = (await matchRes.json()).match;

    // 2. Test POST /api/matches/:id/ask
    async function callAsk(question) {
      const res = await fetch(`${BASE_URL}/api/matches/${testMatchId}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      return { status: res.status, body: await res.json() };
    }

    const qTopScorer = await callAsk("Who is the top scorer?");
    assert.equal(qTopScorer.status, 200);
    assert.equal(qTopScorer.body.answerable, true);
    assert.equal(qTopScorer.body.answer.includes("R. Sharma"), true);
    assert.equal(qTopScorer.body.answer.includes("10"), true);

    const qRunRate = await callAsk("What is the current run rate?");
    assert.equal(qRunRate.status, 200);
    assert.equal(qRunRate.body.answerable, true);
    assert.equal(
      qRunRate.body.answer.includes(String(matchData.runRate)),
      true
    );

    const qSpeed = await callAsk("What was the fastest ball speed in km/h?");
    assert.equal(qSpeed.status, 200);
    assert.equal(qSpeed.body.answerable, false);
    assert.equal(qSpeed.body.source, "refusal");
    assert.equal(/\d/.test(qSpeed.body.answer), false);

    const qWeather = await callAsk("What is the weather and crowd attendance?");
    assert.equal(qWeather.status, 200);
    assert.equal(qWeather.body.answerable, false);
    assert.equal(qWeather.body.source, "refusal");

    const qInvalid = await callAsk("a");
    assert.equal(qInvalid.status, 400);

    console.log("2. /ask grounded outputs:");
    console.log("   - top scorer:", qTopScorer.body);
    console.log("   - run rate:", qRunRate.body);
    console.log("   - ball speed refusal:", qSpeed.body);
    console.log("   - weather/crowd refusal:", qWeather.body);
    console.log("   - 1-char validation status:", qInvalid.status);
  } finally {
    await wsClient?.closeCleanly();
    await Promise.all([
      Match.deleteMany({ matchId: testMatchId }),
      Ball.deleteMany({ matchId: testMatchId }),
      Prediction.deleteMany({ matchId: testMatchId }),
      ChatMessage.deleteMany({ matchId: testMatchId }),
    ]);
    await disconnectDB();
  }
}

run()
  .then(() => {
    console.log("DAY 4 VERIFICATION PASSED");
    process.exit(0);
  })
  .catch((err) => {
    console.error("DAY 4 VERIFICATION FAILED:", err);
    process.exit(1);
  });
