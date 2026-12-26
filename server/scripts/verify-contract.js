import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { connectDB, disconnectDB } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { Ball } from "../src/models/Ball.js";
import { ChatMessage } from "../src/models/ChatMessage.js";
import { InningsSummary } from "../src/models/InningsSummary.js";
import { Match } from "../src/models/Match.js";
import { Prediction } from "../src/models/Prediction.js";
import { User } from "../src/models/User.js";

const BASE_URL = (
  process.env.VERIFY_BASE_URL || `http://127.0.0.1:${env.PORT}`
).replace(/\/+$/, "");
const WS_BASE_URL = BASE_URL.replace(/^http/i, "ws");

const results = [];

async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, status: "PASS", detail: detail || "OK" });
  } catch (err) {
    results.push({ name, status: "FAIL", detail: err?.message || String(err) });
    throw err;
  }
}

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

function openWs(matchId, since = 0) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `${WS_BASE_URL}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`
    );
    const messages = [];
    const seqs = [];
    let gotSnapshot = false;

    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`WS open timeout (${matchId})`));
    }, 8000);

    ws.on("open", () => {
      clearTimeout(timer);
      resolve({
        ws,
        messages,
        seqs,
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
        assert.equal("seq" in msg, false, `Non-ball frame "${msg.type}" had seq`);
        if (msg.type === "snapshot") gotSnapshot = true;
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
    body: JSON.stringify({ name, email, password, role: "admin" }),
  });
  return { status: res.status, body: await res.json() };
}

async function run() {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  assert.ok(adminEmail && adminPassword, "ADMIN_EMAIL and ADMIN_PASSWORD must be set");

  const stamp = Date.now();
  const matchId = `test-contract-${stamp}`;
  const fanEmails = [
    `verify_contract_1_${stamp}@example.com`,
    `verify_contract_2_${stamp}@example.com`,
    `verify_contract_3_${stamp}@example.com`,
  ];
  const tempPassword = "ContractTestPassword123!";
  let ws1 = null;
  let ws2 = null;

  await connectDB();

  try {
    await Match.create({
      matchId,
      title: "Contract Verification Match",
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

    await check("GET /api/health -> 200", async () => {
      const res = await fetch(`${BASE_URL}/api/health`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body, { status: "ok" });
      return "200 { status: ok }";
    });

    let fan1;
    let fan2;
    let fan3;
    await check("POST /api/auth/signup role force & 409 dup", async () => {
      const s1 = await signupFan("Contract Fan One", fanEmails[0], tempPassword);
      assert.equal(s1.status, 201);
      assert.equal(s1.body.user.role, "fan");
      assert.equal("passwordHash" in s1.body.user, false);
      fan1 = s1.body;

      const dup = await signupFan("Contract Fan One", fanEmails[0], tempPassword);
      assert.equal(dup.status, 409);

      fan2 = (await signupFan("Contract Fan Two", fanEmails[1], tempPassword)).body;
      fan3 = (await signupFan("Contract Fan Three", fanEmails[2], tempPassword)).body;
      return "201 role=fan, no passwordHash, dup=409";
    });

    let adminAuth;
    await check("POST /api/auth/login (fan + admin)", async () => {
      const lf = await fetch(`${BASE_URL}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: fanEmails[0], password: tempPassword }),
      });
      assert.equal(lf.status, 200);
      const lfBody = await lf.json();
      assert.ok(lfBody.token);

      const la = await fetch(`${BASE_URL}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: adminEmail, password: adminPassword }),
      });
      assert.equal(la.status, 200);
      adminAuth = await la.json();
      assert.equal(adminAuth.user.role, "admin");
      return "fan=200, admin=200";
    });

    await check("GET /api/matches includes demo & temp match", async () => {
      const res = await fetch(`${BASE_URL}/api/matches`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(body.matches.some((m) => m.matchId === "demo"));
      assert.ok(body.matches.some((m) => m.matchId === matchId));
      return `count=${body.matches.length}`;
    });

    await check("Predictions pre-over (401/400/201/parallel race)", async () => {
      const unauth = await fetch(`${BASE_URL}/api/matches/${matchId}/predictions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ innings: 1, over: 1, bucket: "0-5" }),
      });
      assert.equal(unauth.status, 401);

      const bad = await fetch(`${BASE_URL}/api/matches/${matchId}/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan1.token}`,
        },
        body: JSON.stringify({ innings: 1, over: 1, bucket: "bad" }),
      });
      assert.equal(bad.status, 400);

      // Fan 1 predicts 0-5 for Over 1 (will earn 3 pts adjacent when Over 1 scores 6)
      const p1 = await fetch(`${BASE_URL}/api/matches/${matchId}/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan1.token}`,
        },
        body: JSON.stringify({ innings: 1, over: 1, bucket: "0-5" }),
      });
      assert.equal(p1.status, 201);

      // Fan 2 parallel duplicate -> one 201, one 409 (6-10 earns 10 pts exact)
      const par = await Promise.all([
        fetch(`${BASE_URL}/api/matches/${matchId}/predictions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${fan2.token}`,
          },
          body: JSON.stringify({ innings: 1, over: 1, bucket: "6-10" }),
        }),
        fetch(`${BASE_URL}/api/matches/${matchId}/predictions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${fan2.token}`,
          },
          body: JSON.stringify({ innings: 1, over: 1, bucket: "6-10" }),
        }),
      ]);
      const statuses = par.map((r) => r.status).sort();
      assert.deepEqual(statuses, [201, 409]);

      // Fan 3 predicts Over 2 "11+" (will miss -> 0 pts when Over 2 scores 0)
      const p3 = await fetch(`${BASE_URL}/api/matches/${matchId}/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan3.token}`,
        },
        body: JSON.stringify({ innings: 1, over: 2, bucket: "11+" }),
      });
      assert.equal(p3.status, 201);

      return "401/400/201 + parallel [201, 409]";
    });

    await check("POST /simulate RBAC + wide & wicket math", async () => {
      const noTok = await fetch(`${BASE_URL}/api/matches/${matchId}/simulate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(noTok.status, 401);

      const fanTok = await fetch(`${BASE_URL}/api/matches/${matchId}/simulate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan1.token}`,
        },
        body: JSON.stringify({}),
      });
      assert.equal(fanTok.status, 403);

      const wide = await fetch(`${BASE_URL}/api/matches/${matchId}/simulate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminAuth.token}`,
        },
        body: JSON.stringify({ extraType: "wide", runsOffBat: 0 }),
      });
      assert.equal(wide.status, 201);
      const wideBody = await wide.json();
      assert.equal(wideBody.scorecard.score.legalBalls, 0);

      const wicket = await fetch(`${BASE_URL}/api/matches/${matchId}/simulate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminAuth.token}`,
        },
        body: JSON.stringify({ isWicket: true, wicketType: "bowled" }),
      });
      assert.equal(wicket.status, 201);
      const wicketBody = await wicket.json();
      assert.equal(wicketBody.scorecard.score.wickets, 1);
      assert.equal(wicketBody.scorecard.score.legalBalls, 1);
      return "401/403/201 (wide legalBalls=0, wicket=1)";
    });

    await check("Over-start prediction lock -> 409", async () => {
      const locked = await fetch(`${BASE_URL}/api/matches/${matchId}/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan3.token}`,
        },
        body: JSON.stringify({ innings: 1, over: 1, bucket: "11+" }),
      });
      assert.equal(locked.status, 409);
      return "409 locked after ball 1.1";
    });

    await check("GET /balls?since=1 & WS replay + 4004 close", async () => {
      const ballsRes = await fetch(`${BASE_URL}/api/matches/${matchId}/balls?since=1`);
      assert.equal(ballsRes.status, 200);
      const ballsBody = await ballsRes.json();
      assert.deepEqual(
        ballsBody.balls.map((b) => b.seq),
        [2]
      );

      const badClose = await new Promise((resolve, reject) => {
        const bws = new WebSocket(`${WS_BASE_URL}/ws?matchId=nope&since=0`);
        const t = setTimeout(() => reject(new Error("4004 timeout")), 5000);
        bws.on("close", (code) => {
          clearTimeout(t);
          resolve(code);
        });
        bws.on("error", (e) => {
          clearTimeout(t);
          reject(e);
        });
      });
      assert.equal(badClose, 4004);

      ws1 = await openWs(matchId, 1);
      await waitUntil(() => ws1.hasSnapshot() && ws1.seqs.includes(2), 5000, "WS initial replay");
      await ws1.closeCleanly();
      ws1 = null;

      // Simulate 3 balls while disconnected (seq 3, 4, 5)
      for (let i = 0; i < 3; i += 1) {
        const r = await fetch(`${BASE_URL}/api/matches/${matchId}/simulate`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminAuth.token}`,
          },
          body: JSON.stringify({ runsOffBat: 1, extraType: "none" }),
        });
        assert.equal(r.status, 201);
      }

      ws2 = await openWs(matchId, 2);
      await waitUntil(
        () => ws2.hasSnapshot() && ws2.seqs.length === 3,
        5000,
        "WS reconnect catch-up"
      );
      assert.deepEqual(ws2.seqs, [3, 4, 5]);
      return "since=1 -> [2], reconnect=[3,4,5], unknown=4004";
    });

    await check("Over scoring (10/3/0) & GET /leaderboard", async () => {
      // Finish Over 1 (balls 5 & 6 = 1 run each -> total 6 runs -> "6-10")
      for (let i = 0; i < 2; i += 1) {
        const r = await fetch(`${BASE_URL}/api/matches/${matchId}/simulate`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminAuth.token}`,
          },
          body: JSON.stringify({ runsOffBat: 1, extraType: "none" }),
        });
        assert.equal(r.status, 201);
      }

      // Finish Over 2 (6 dots = 0 runs -> "0-5", so Fan 3 "11+" gets 0 pts)
      for (let i = 0; i < 6; i += 1) {
        const r = await fetch(`${BASE_URL}/api/matches/${matchId}/simulate`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminAuth.token}`,
          },
          body: JSON.stringify({ runsOffBat: 0, extraType: "none" }),
        });
        assert.equal(r.status, 201);
      }

      const lbRes = await fetch(`${BASE_URL}/api/matches/${matchId}/leaderboard`);
      assert.equal(lbRes.status, 200);
      const lb = (await lbRes.json()).leaderboard;
      assert.equal(lb.length, 3);
      assert.equal(lb[0].name, "Contract Fan Two");
      assert.equal(lb[0].points, 10);
      assert.equal(lb[1].name, "Contract Fan One");
      assert.equal(lb[1].points, 3);
      assert.equal(lb[2].name, "Contract Fan Three");
      assert.equal(lb[2].points, 0);
      for (const row of lb) {
        assert.equal("email" in row, false);
        assert.equal("passwordHash" in row, false);
      }
      return "points [10, 3, 0], no email/passwordHash";
    });

    await check("Chat (401/422/201 WS no-seq/429 Retry-After)", async () => {
      const noTok = await fetch(`${BASE_URL}/api/matches/${matchId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Hi" }),
      });
      assert.equal(noTok.status, 401);

      const abuse = await fetch(`${BASE_URL}/api/matches/${matchId}/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan1.token}`,
        },
        body: JSON.stringify({ text: "You sh1t asshole" }),
      });
      assert.equal(abuse.status, 422);
      assert.equal(await ChatMessage.countDocuments({ matchId }), 0);

      const cleanText = "What a terrible shot, Aus is getting smashed!";
      const clean = await fetch(`${BASE_URL}/api/matches/${matchId}/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan1.token}`,
        },
        body: JSON.stringify({ text: cleanText }),
      });
      assert.equal(clean.status, 201);
      assert.equal(await ChatMessage.countDocuments({ matchId }), 1);

      await waitUntil(
        () => ws2.messages.some((m) => m.type === "chat" && m.message?.text === cleanText),
        5000,
        "WS chat event"
      );

      const rapid = [];
      let retryAfter = null;
      for (let i = 1; i <= 6; i += 1) {
        const r = await fetch(`${BASE_URL}/api/matches/${matchId}/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${fan2.token}`,
          },
          body: JSON.stringify({ text: `Rapid cheer #${i}` }),
        });
        rapid.push(r.status);
        if (r.status === 429) retryAfter = r.headers.get("retry-after");
      }
      assert.deepEqual(rapid, [201, 201, 201, 201, 201, 429]);
      assert.ok(retryAfter && Number(retryAfter) >= 1);
      return "401/422/201 + 429 Retry-After=" + retryAfter;
    });

    await check("POST /api/matches/:id/ask grounded + refusal", async () => {
      const qStats = await fetch(`${BASE_URL}/api/matches/${matchId}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: "Who took the most wickets?" }),
      });
      assert.equal(qStats.status, 200);
      const bStats = await qStats.json();
      assert.equal(bStats.answerable, true);
      assert.equal(bStats.answer.includes("P. Cummins"), true);

      const qSpeed = await fetch(`${BASE_URL}/api/matches/${matchId}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: "What was the fastest ball speed in km/h?" }),
      });
      assert.equal(qSpeed.status, 200);
      const bSpeed = await qSpeed.json();
      assert.equal(bSpeed.answerable, false);

      const qWeather = await fetch(`${BASE_URL}/api/matches/${matchId}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: "What is the weather forecast?" }),
      });
      assert.equal(qWeather.status, 200);
      assert.equal((await qWeather.json()).answerable, false);
      return "stats=answerable, speed/weather=refused";
    });
  } finally {
    await Promise.all([ws1?.closeCleanly(), ws2?.closeCleanly()]);
    await Promise.all([
      Match.deleteMany({ matchId }),
      Ball.deleteMany({ matchId }),
      Prediction.deleteMany({ matchId }),
      ChatMessage.deleteMany({ matchId }),
      InningsSummary.deleteMany({ matchId }),
      User.deleteMany({ email: { $in: fanEmails } }),
    ]);
    await disconnectDB();

    console.log("\n=== CONTRACT SUITE RESULTS ===");
    for (const r of results) {
      console.log(`[${r.status}] ${r.name} :: ${r.detail}`);
    }
  }
}

run()
  .then(() => {
    console.log("CONTRACT SUITE PASSED");
    process.exit(0);
  })
  .catch((err) => {
    console.error("CONTRACT SUITE FAILED:", err?.message || err);
    process.exit(1);
  });
