import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { connectDB, disconnectDB } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { Ball } from "../src/models/Ball.js";
import { ChatMessage } from "../src/models/ChatMessage.js";
import { Match } from "../src/models/Match.js";
import { Prediction } from "../src/models/Prediction.js";
import { User } from "../src/models/User.js";
import { moderateMessage } from "../src/services/moderation.service.js";
import { scoreOverPredictions } from "../src/services/prediction.service.js";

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
    await sleep(80);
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

async function signupFan(name, email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, email, password }),
  });
  assert.equal(res.status, 201, `Signup failed for ${email}`);
  return res.json();
}

async function run() {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  assert.ok(adminEmail && adminPassword, "ADMIN_EMAIL and ADMIN_PASSWORD required");

  const stamp = Date.now();
  const testMatchId = `test-d3-${stamp}`;
  const fanEmails = [
    `verify_d3_f1_${stamp}@example.com`,
    `verify_d3_f2_${stamp}@example.com`,
    `verify_d3_f3_${stamp}@example.com`,
  ];
  const tempPassword = "VerifyDay3Password123!";
  let wsClient = null;

  await connectDB();

  try {
    // Create isolated test match so demo simulator ticks never interfere
    await Match.create({
      matchId: testMatchId,
      title: "Day 3 Isolated Contract Match",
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

    const [fan1, fan2, fan3] = await Promise.all([
      signupFan("Day3 Fan One", fanEmails[0], tempPassword),
      signupFan("Day3 Fan Two", fanEmails[1], tempPassword),
      signupFan("Day3 Fan Three", fanEmails[2], tempPassword),
    ]);

    const adminLoginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminAuth = await adminLoginRes.json();

    // --- PREDICTIONS VERIFICATION ---
    const unauthPred = await fetch(
      `${BASE_URL}/api/matches/${testMatchId}/predictions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ innings: 1, over: 1, bucket: "0-5" }),
      }
    );
    assert.equal(unauthPred.status, 401);

    const badBucketRes = await fetch(
      `${BASE_URL}/api/matches/${testMatchId}/predictions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan1.token}`,
        },
        body: JSON.stringify({ innings: 1, over: 1, bucket: "12-20" }),
      }
    );
    assert.equal(badBucketRes.status, 400);

    const badOverRes = await fetch(
      `${BASE_URL}/api/matches/${testMatchId}/predictions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan1.token}`,
        },
        body: JSON.stringify({ innings: 1, over: 99, bucket: "0-5" }),
      }
    );
    assert.equal(badOverRes.status, 400);

    // Fan 1 predicts "0-5" for Over 1
    const pred1Res = await fetch(
      `${BASE_URL}/api/matches/${testMatchId}/predictions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan1.token}`,
        },
        body: JSON.stringify({ innings: 1, over: 1, bucket: "0-5" }),
      }
    );
    assert.equal(pred1Res.status, 201);

    // Fan 2 fires 2 parallel prediction requests for (innings: 1, over: 1) -> one 201, one 409
    const parallelResponses = await Promise.all([
      fetch(`${BASE_URL}/api/matches/${testMatchId}/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan2.token}`,
        },
        body: JSON.stringify({ innings: 1, over: 1, bucket: "6-10" }),
      }),
      fetch(`${BASE_URL}/api/matches/${testMatchId}/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan2.token}`,
        },
        body: JSON.stringify({ innings: 1, over: 1, bucket: "6-10" }),
      }),
    ]);
    const parallelStatuses = parallelResponses.map((r) => r.status).sort();
    assert.deepEqual(parallelStatuses, [201, 409]);
    console.log("1. Parallel prediction race check ->", parallelStatuses, "OK");

    // Simulate Ball 1.1 (1 run) -> Over 1 locks
    const sim1Res = await fetch(
      `${BASE_URL}/api/matches/${testMatchId}/simulate`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminAuth.token}`,
        },
        body: JSON.stringify({ runsOffBat: 1, extraType: "none" }),
      }
    );
    assert.equal(sim1Res.status, 201);

    // Fan 3 attempts Over 1 prediction after ball 1.1 -> 409 locked
    const lockedPredRes = await fetch(
      `${BASE_URL}/api/matches/${testMatchId}/predictions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan3.token}`,
        },
        body: JSON.stringify({ innings: 1, over: 1, bucket: "11+" }),
      }
    );
    assert.equal(lockedPredRes.status, 409);
    const lockedBody = await lockedPredRes.json();
    assert.equal(lockedBody.code, "over_already_started");
    console.log("2. Over-start prediction lock -> 409", lockedBody.code, "OK");

    // Open WS client before completing over 1 & testing chat
    wsClient = await openWsClient(testMatchId);
    await waitUntil(() => wsClient.hasSnapshot(), 5000, "WS initial snapshot");

    // Simulate remaining 5 balls of Over 1 (1 run each -> 6 runs total => "6-10")
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(`${BASE_URL}/api/matches/${testMatchId}/simulate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminAuth.token}`,
        },
        body: JSON.stringify({ runsOffBat: 1, extraType: "none" }),
      });
      assert.equal(res.status, 201);
    }

    // Verify WS leaderboard frame arrived (without seq)
    await waitUntil(
      () => wsClient.messages.some((m) => m.type === "leaderboard"),
      5000,
      "WS leaderboard broadcast"
    );

    const lbRes = await fetch(
      `${BASE_URL}/api/matches/${testMatchId}/leaderboard`
    );
    assert.equal(lbRes.status, 200);
    const lbData = await lbRes.json();
    assert.equal(lbData.leaderboard.length, 2);
    assert.equal(lbData.leaderboard[0].name, "Day3 Fan Two");
    assert.equal(lbData.leaderboard[0].points, 10);
    assert.equal(lbData.leaderboard[0].exactHits, 1);
    assert.equal("email" in lbData.leaderboard[0], false);
    assert.equal("passwordHash" in lbData.leaderboard[0], false);
    assert.equal(lbData.leaderboard[1].name, "Day3 Fan One");
    assert.equal(lbData.leaderboard[1].points, 3);
    assert.equal(lbData.leaderboard[1].adjacentHits, 1);

    // Idempotency check: re-running scoreOverPredictions must change 0 docs
    const rescore = await scoreOverPredictions({
      matchId: testMatchId,
      roundNumber: 1,
      innings: 1,
      overNumber: 1,
    });
    assert.equal(rescore.scoredCount, 0);
    assert.equal(rescore.actualRuns, 6);
    assert.equal(rescore.actualBucket, "6-10");
    console.log("3. Over-end scoring + idempotency + leaderboard -> OK");

    // Check demo leaderboard endpoint
    const demoLbRes = await fetch(`${BASE_URL}/api/matches/demo/leaderboard`);
    assert.equal(demoLbRes.status, 200);

    // --- CHAT, MODERATION & RATE LIMIT VERIFICATION ---
    const unauthChat = await fetch(`${BASE_URL}/api/matches/${testMatchId}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Hello" }),
    });
    assert.equal(unauthChat.status, 401);

    const modCheck = await moderateMessage(
      "What a terrible shot, Aus is getting smashed!"
    );
    console.log(
      "4. Moderation check mode ->",
      env.GEMINI_API_KEY ? "gemini_configured" : "no_gemini_key",
      "| clean banter source =",
      modCheck.source
    );

    // Abusive message -> 422, not saved, not broadcast
    const abuseRes = await fetch(`${BASE_URL}/api/matches/${testMatchId}/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fan1.token}`,
      },
      body: JSON.stringify({ text: "You are a sh1t asshole" }),
    });
    assert.equal(abuseRes.status, 422);
    assert.equal(await ChatMessage.countDocuments({ matchId: testMatchId }), 0);

    // Clean competitive banter -> 201, saved, received on WS without seq
    const banterText = "What a terrible shot, Aus is getting smashed!";
    const cleanRes = await fetch(`${BASE_URL}/api/matches/${testMatchId}/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fan1.token}`,
      },
      body: JSON.stringify({ text: banterText }),
    });
    assert.equal(cleanRes.status, 201);
    assert.equal(await ChatMessage.countDocuments({ matchId: testMatchId }), 1);

    await waitUntil(
      () =>
        wsClient.messages.some(
          (m) => m.type === "chat" && m.message?.text === banterText
        ),
      5000,
      "WS chat broadcast"
    );
    const chatFrame = wsClient.messages.find(
      (m) => m.type === "chat" && m.message?.text === banterText
    );
    assert.equal("seq" in chatFrame, false);
    console.log("5. Chat moderation (422) + clean banter WS broadcast -> OK");

    // 6 rapid messages from Fan 2 inside 10s -> 5x 201, 6th -> 429 with Retry-After
    const rapidStatuses = [];
    let retryAfterHeader = null;
    for (let i = 1; i <= 6; i += 1) {
      const r = await fetch(`${BASE_URL}/api/matches/${testMatchId}/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan2.token}`,
        },
        body: JSON.stringify({ text: `Go India rapid msg #${i}!` }),
      });
      rapidStatuses.push(r.status);
      if (r.status === 429) {
        retryAfterHeader = r.headers.get("retry-after");
      }
    }
    assert.deepEqual(rapidStatuses, [201, 201, 201, 201, 201, 429]);
    assert.ok(
      retryAfterHeader && Number(retryAfterHeader) >= 1,
      "Expected Retry-After header >= 1 on 429"
    );

    const chatHistRes = await fetch(
      `${BASE_URL}/api/matches/${testMatchId}/chat?limit=50`
    );
    assert.equal(chatHistRes.status, 200);
    const chatHistData = await chatHistRes.json();
    assert.equal(chatHistData.messages.length, 6);
    assert.equal(chatHistData.messages[0].text, banterText);

    console.log(
      "6. Chat sliding-window 5/10s rate limit + GET /chat ->",
      rapidStatuses,
      "Retry-After=",
      retryAfterHeader,
      "OK"
    );
  } finally {
    await wsClient?.closeCleanly();
    await Promise.all([
      Match.deleteMany({ matchId: testMatchId }),
      Ball.deleteMany({ matchId: testMatchId }),
      Prediction.deleteMany({ matchId: testMatchId }),
      ChatMessage.deleteMany({ matchId: testMatchId }),
      User.deleteMany({ email: { $in: fanEmails } }),
    ]);
    await disconnectDB();
  }
}

run()
  .then(() => {
    console.log("DAY 3 VERIFICATION PASSED");
    process.exit(0);
  })
  .catch((err) => {
    console.error("DAY 3 VERIFICATION FAILED:", err);
    process.exit(1);
  });
