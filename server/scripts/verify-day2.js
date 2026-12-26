import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { connectDB, disconnectDB } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { User } from "../src/models/User.js";

const BASE_URL = (
  process.env.VERIFY_BASE_URL || `http://127.0.0.1:${env.PORT}`
).replace(/\/+$/, "");
const WS_BASE_URL = BASE_URL.replace(/^http/i, "ws");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertStrictlyIncreasingUnique(seqs, label) {
  const seen = new Set();
  for (let i = 0; i < seqs.length; i += 1) {
    const seq = seqs[i];
    assert.equal(
      Number.isInteger(seq) && seq > 0,
      true,
      `${label}: invalid seq ${seq}`
    );
    assert.equal(seen.has(seq), false, `${label}: duplicate seq ${seq}`);
    seen.add(seq);
    if (i > 0) {
      assert.equal(
        seq > seqs[i - 1],
        true,
        `${label}: seq ${seq} not > ${seqs[i - 1]}`
      );
    }
  }
}

function assertContiguousAfter(seqs, startAfterSeq, label) {
  assertStrictlyIncreasingUnique(seqs, label);
  for (let i = 0; i < seqs.length; i += 1) {
    const expected = startAfterSeq + i + 1;
    assert.equal(
      seqs[i],
      expected,
      `${label}: expected seq ${expected}, got ${seqs[i]}`
    );
  }
}

function openWsClient(matchId, since = 0) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `${WS_BASE_URL}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`
    );
    const seqs = [];
    const messages = [];
    let gotSnapshot = false;

    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`WS open timeout for matchId=${matchId}`));
    }, 8000);

    ws.on("open", () => {
      clearTimeout(timer);
      resolve({
        ws,
        seqs,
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
      if (msg.type === "ball") {
        assert.equal(typeof msg.seq, "number");
        seqs.push(msg.seq);
      } else {
        assert.equal("seq" in msg, false, `Non-ball frame had seq: ${msg.type}`);
        if (msg.type === "snapshot") {
          gotSnapshot = true;
        }
      }
    });

    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function waitUntil(predicate, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function run() {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  assert.ok(adminEmail && adminPassword, "ADMIN_EMAIL and ADMIN_PASSWORD must be set");

  const tempFanEmail = `verify_day2_${Date.now()}@example.com`;
  const tempFanPassword = "VerifyDay2FanPassword123!";
  let clientA = null;
  let clientB = null;
  let clientB2 = null;

  await connectDB();

  try {
    // 1. GET /api/matches returns demo
    const matchesRes = await fetch(`${BASE_URL}/api/matches`);
    assert.equal(matchesRes.status, 200);
    const matchesData = await matchesRes.json();
    const demo = matchesData.matches?.find((m) => m.matchId === "demo");
    assert.ok(demo, "Expected demo match in GET /api/matches");
    console.log("1. GET /api/matches -> OK (found demo, lastSeq=", demo.lastSeq, ")");

    // Create temp fan + login admin
    const signupRes = await fetch(`${BASE_URL}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Day2 Verify Fan",
        email: tempFanEmail,
        password: tempFanPassword,
      }),
    });
    assert.equal(signupRes.status, 201);
    const fanAuth = await signupRes.json();

    const adminLoginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminAuth = await adminLoginRes.json();

    // 2. POST /api/matches/demo/simulate auth & RBAC checks
    const unauthSim = await fetch(`${BASE_URL}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(unauthSim.status, 401);

    const fanSim = await fetch(`${BASE_URL}/api/matches/demo/simulate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fanAuth.token}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(fanSim.status, 403);

    // Inject a wide delivery and verify legalBalls matches balls count up to wideSeq - 1
    const wideRes = await fetch(`${BASE_URL}/api/matches/demo/simulate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({ extraType: "wide", runsOffBat: 0 }),
    });
    assert.equal(wideRes.status, 201);
    const wideData = await wideRes.json();
    assert.equal(wideData.ball.extraType, "wide");
    assert.equal(wideData.ball.isLegal, false);
    assert.equal(wideData.ball.totalRuns >= 1, true);

    const priorBallsRes = await fetch(
      `${BASE_URL}/api/matches/demo/balls?since=0`
    );
    const priorBalls = (await priorBallsRes.json()).balls;
    const sameRoundBeforeWide = priorBalls.filter(
      (b) =>
        b.roundNumber === wideData.ball.roundNumber &&
        b.innings === wideData.ball.innings &&
        b.seq < wideData.ball.seq
    );
    const legalBeforeWide = sameRoundBeforeWide.filter((b) => b.isLegal).length;
    const wideBallRecord = priorBalls.find((b) => b.seq === wideData.ball.seq);
    assert.ok(wideBallRecord, "Wide ball must exist in /balls?since=0");
    assert.equal(wideData.scorecard.score.legalBalls, legalBeforeWide);

    const wicketRes = await fetch(`${BASE_URL}/api/matches/demo/simulate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({ isWicket: true, wicketType: "bowled" }),
    });
    assert.equal(wicketRes.status, 201);
    const wicketData = await wicketRes.json();
    assert.equal(wicketData.ball.isWicket, true);

    const postWicketBallsRes = await fetch(
      `${BASE_URL}/api/matches/demo/balls?since=0`
    );
    const postWicketBalls = (await postWicketBallsRes.json()).balls;
    const wicketsInInningsUpToBall = postWicketBalls.filter(
      (b) =>
        b.roundNumber === wicketData.ball.roundNumber &&
        b.innings === wicketData.ball.innings &&
        b.seq <= wicketData.ball.seq &&
        b.isWicket
    ).length;
    const updatedWickets =
      wicketData.scorecard.status === "innings_break"
        ? wicketData.scorecard.innings1Summary.wickets
        : wicketData.scorecard.score.wickets;
    assert.equal(updatedWickets, Math.min(10, wicketsInInningsUpToBall));
    console.log(
      "2. POST /api/matches/demo/simulate (401/403/201 wide + wicket) -> OK (wideSeq=",
      wideData.ball.seq,
      ", wicketSeq=",
      wicketData.ball.seq,
      ")"
    );

    // 3. GET /api/matches/demo/balls?since=0
    const ballsRes = await fetch(`${BASE_URL}/api/matches/demo/balls?since=0`);
    assert.equal(ballsRes.status, 200);
    const ballsData = await ballsRes.json();
    const restSeqs = ballsData.balls.map((b) => b.seq);
    assertContiguousAfter(restSeqs, 0, "REST /balls?since=0");
    console.log(
      "3. GET /api/matches/demo/balls?since=0 -> OK (count=",
      restSeqs.length,
      ", range=",
      restSeqs[0],
      "..",
      restSeqs[restSeqs.length - 1],
      ")"
    );

    // 4. Unknown match closes with 4004
    const closeCode = await new Promise((resolve, reject) => {
      const badWs = new WebSocket(`${WS_BASE_URL}/ws?matchId=nope&since=0`);
      const timer = setTimeout(() => {
        badWs.terminate();
        reject(new Error("Timed out waiting for 4004 close"));
      }, 5000);
      badWs.on("close", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
      badWs.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    assert.equal(closeCode, 4004);
    console.log("4. WS /ws?matchId=nope close code ->", closeCode, "OK");

    // 5. Dual WS clients: live + replay + disconnect catch-up
    clientA = await openWsClient("demo", 0);
    await waitUntil(() => clientA.hasSnapshot() && clientA.seqs.length >= 2, 10000, "Client A initial replay");

    const maxSeqA = clientA.seqs[clientA.seqs.length - 1];
    const cutSeq = Math.max(0, maxSeqA - 2);
    const baselineA = clientA.seqs.length;

    clientB = await openWsClient("demo", cutSeq);
    await waitUntil(
      () => clientB.hasSnapshot() && clientB.seqs.filter((s) => s > maxSeqA).length >= 3,
      20000,
      "Client B replay + 3 live balls"
    );

    assertContiguousAfter(clientB.seqs, cutSeq, "Client B phase 1");
    const lastSeqFromB = clientB.seqs[clientB.seqs.length - 1];
    console.log(
      "5a. WS Client B replay+live -> OK (cutSeq=",
      cutSeq,
      ", received=",
      clientB.seqs[0],
      "..",
      lastSeqFromB,
      ", count=",
      clientB.seqs.length,
      ")"
    );

    // Disconnect B, wait ~8s (3+ live balls), reconnect with ?since=<lastSeqFromB>
    await clientB.closeCleanly();
    clientB = null;
    await sleep(8500);

    clientB2 = await openWsClient("demo", lastSeqFromB);
    await waitUntil(
      () => clientB2.hasSnapshot() && clientB2.seqs.length >= 3,
      15000,
      "Client B reconnect catch-up"
    );
    // Also wait for 1 additional live ball on reconnected Client B2
    const afterReconnectCount = clientB2.seqs.length;
    await waitUntil(
      () => clientB2.seqs.length >= afterReconnectCount + 1,
      12000,
      "Client B2 live ball after catch-up"
    );

    assertContiguousAfter(clientB2.seqs, lastSeqFromB, "Client B2 phase 2 catch-up");
    assertStrictlyIncreasingUnique(clientA.seqs, "Client A full session");
    assert.equal(
      clientA.seqs.length >= baselineA + 4,
      true,
      "Expected Client A to observe continuous live balls"
    );

    // Cross-check Client B combined sequence vs Client A's slice > cutSeq up to Client B2's max
    const combinedB = [...new Set([...Array.from({ length: lastSeqFromB - cutSeq }, (_, idx) => cutSeq + idx + 1), ...clientB2.seqs])];
    const maxB2 = clientB2.seqs[clientB2.seqs.length - 1];
    const expectedFromA = clientA.seqs.filter((s) => s > cutSeq && s <= maxB2);
    assert.deepEqual(combinedB, expectedFromA);

    console.log(
      "5b. WS Client B reconnect catch-up -> OK (since=",
      lastSeqFromB,
      ", caughtUp=",
      clientB2.seqs[0],
      "..",
      maxB2,
      ", clientA=",
      clientA.seqs[0],
      "..",
      clientA.seqs[clientA.seqs.length - 1],
      ")"
    );
  } finally {
    await Promise.all([
      clientA?.closeCleanly(),
      clientB?.closeCleanly(),
      clientB2?.closeCleanly(),
    ]);
    await User.deleteOne({ email: tempFanEmail });
    await disconnectDB();
  }
}

run()
  .then(() => {
    console.log("DAY 2 VERIFICATION PASSED");
    process.exit(0);
  })
  .catch((err) => {
    console.error("DAY 2 VERIFICATION FAILED:", err);
    process.exit(1);
  });
