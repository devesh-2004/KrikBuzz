import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { connectDB, disconnectDB } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { Ball } from "../src/models/Ball.js";
import { InningsSummary } from "../src/models/InningsSummary.js";
import { Match } from "../src/models/Match.js";

const BASE_URL = (
  process.env.VERIFY_BASE_URL || `http://127.0.0.1:${env.PORT}`
).replace(/\/+$/, "");
const WS_BASE_URL = BASE_URL.replace(/^http/i, "ws");

const TOTAL_CLIENTS = 50;
const RECONNECT_COUNT = 20;
const PHASE1_BALLS = 8;
const PHASE2_BALLS = 5;
const PHASE3_BALLS = 3;
const TOTAL_BALLS = PHASE1_BALLS + PHASE2_BALLS + PHASE3_BALLS;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1
  );
  return sorted[Math.max(0, idx)];
}

function connectClient(clientId, matchId, since, sendTimes, liveLatencies) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `${WS_BASE_URL}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`
    );
    const seqs = [];
    const seen = new Set();
    let duplicates = 0;
    let gotSnapshot = false;

    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`Client ${clientId} connect timeout`));
    }, 10000);

    ws.on("open", () => {
      clearTimeout(timer);
      resolve({
        clientId,
        ws,
        seqs,
        hasDuplicates: () => duplicates > 0,
        getDuplicates: () => duplicates,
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
      const receivedAt = performance.now();
      const msg = JSON.parse(raw.toString());
      if (msg.type === "snapshot") {
        gotSnapshot = true;
        return;
      }
      if (msg.type === "ball") {
        const seq = msg.seq;
        if (seen.has(seq)) {
          duplicates += 1;
        } else {
          seen.add(seq);
          seqs.push(seq);
        }
        // Only record live fan-out latency once client has passed initial snapshot
        if (gotSnapshot && sendTimes.has(seq)) {
          liveLatencies.push(receivedAt - sendTimes.get(seq));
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
    await sleep(40);
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function run() {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  assert.ok(adminEmail && adminPassword, "ADMIN_EMAIL and ADMIN_PASSWORD must be set");

  const stamp = Date.now();
  const matchId = `test-load-${stamp}`;
  let clients = [];
  let reconnected = [];

  await connectDB();

  try {
    await Match.create({
      matchId,
      title: "50-Client WS Benchmark Match",
      teamA: "India",
      teamB: "Australia",
      status: "live",
      oversPerInnings: 4,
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
    const { token } = await loginRes.json();

    const sendTimes = new Map();
    const liveLatencies = [];

    clients = await Promise.all(
      Array.from({ length: TOTAL_CLIENTS }, (_, i) =>
        connectClient(i + 1, matchId, 0, sendTimes, liveLatencies)
      )
    );
    await waitUntil(
      () => clients.every((c) => c.hasSnapshot()),
      10000,
      "All 50 clients initial snapshot"
    );

    async function sendBall(expectedSeq) {
      sendTimes.set(expectedSeq, performance.now());
      const res = await fetch(`${BASE_URL}/api/matches/${matchId}/simulate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ runsOffBat: 1, extraType: "none" }),
      });
      assert.equal(res.status, 201);
      const data = await res.json();
      assert.equal(data.ball.seq, expectedSeq);
    }

    // Phase 1: 8 balls across all 50 clients
    let nextSeq = 1;
    for (let i = 0; i < PHASE1_BALLS; i += 1) {
      await sendBall(nextSeq);
      nextSeq += 1;
      await sleep(320);
    }

    await waitUntil(
      () => clients.every((c) => c.seqs.length === PHASE1_BALLS),
      8000,
      "All 50 clients phase 1 balls"
    );

    // Phase 2: close 20 clients, ingest 5 balls
    const disconnectedClients = clients.slice(0, RECONNECT_COUNT);
    const persistentClients = clients.slice(RECONNECT_COUNT);
    await Promise.all(disconnectedClients.map((c) => c.closeCleanly()));

    for (let i = 0; i < PHASE2_BALLS; i += 1) {
      await sendBall(nextSeq);
      nextSeq += 1;
      await sleep(320);
    }

    // Reconnect those 20 clients with ?since=<theirLastSeenSeq> (= 8)
    reconnected = await Promise.all(
      disconnectedClients.map((oldClient) => {
        const lastSeen = oldClient.seqs[oldClient.seqs.length - 1];
        return connectClient(
          oldClient.clientId,
          matchId,
          lastSeen,
          sendTimes,
          liveLatencies
        );
      })
    );

    await waitUntil(
      () =>
        reconnected.every(
          (c) => c.hasSnapshot() && c.seqs.length === PHASE2_BALLS
        ),
      10000,
      "20 reconnected clients catch-up (9..13)"
    );

    // Phase 3: 3 final live balls across all 50 active clients
    for (let i = 0; i < PHASE3_BALLS; i += 1) {
      await sendBall(nextSeq);
      nextSeq += 1;
      await sleep(320);
    }

    await waitUntil(
      () =>
        persistentClients.every((c) => c.seqs.length === TOTAL_BALLS) &&
        reconnected.every((c) => c.seqs.length === PHASE2_BALLS + PHASE3_BALLS),
      8000,
      "Final 3 live balls settled across all 50 clients"
    );

    // Assert zero gaps, zero duplicates, strictly ascending
    const expectedAll = Array.from({ length: TOTAL_BALLS }, (_, i) => i + 1);
    const expectedReconnected = Array.from(
      { length: PHASE2_BALLS + PHASE3_BALLS },
      (_, i) => PHASE1_BALLS + i + 1
    );

    let totalDupes = 0;
    for (const c of persistentClients) {
      totalDupes += c.getDuplicates();
      assert.deepEqual(c.seqs, expectedAll, `Persistent client ${c.clientId} missed balls`);
    }
    for (let i = 0; i < reconnected.length; i += 1) {
      const c = reconnected[i];
      totalDupes += c.getDuplicates();
      assert.deepEqual(
        c.seqs,
        expectedReconnected,
        `Reconnected client ${c.clientId} gap/order mismatch`
      );
      const combined = [...disconnectedClients[i].seqs, ...c.seqs];
      assert.deepEqual(combined, expectedAll);
    }

    const sortedLat = [...liveLatencies].sort((a, b) => a - b);
    const minMs = sortedLat[0] ?? 0;
    const p50Ms = percentile(sortedLat, 50);
    const p95Ms = percentile(sortedLat, 95);
    const p99Ms = percentile(sortedLat, 99);
    const maxMs = sortedLat[sortedLat.length - 1] ?? 0;

    console.log("\n=== 50-CLIENT WS BENCHMARK RESULTS ===");
    console.log(`Concurrent clients: ${TOTAL_CLIENTS} (${RECONNECT_COUNT} disconnected/reconnected mid-run)`);
    console.log(`Balls expected/received per client: ${TOTAL_BALLS}/${TOTAL_BALLS} (0 gaps, ${totalDupes} duplicates)`);
    console.log(`Live fan-out samples: ${sortedLat.length}`);
    console.log(
      `Latency (ms) -> min: ${minMs.toFixed(1)}, p50: ${p50Ms.toFixed(1)}, p95: ${p95Ms.toFixed(1)}, p99: ${p99Ms.toFixed(1)}, max: ${maxMs.toFixed(1)}`
    );

    assert.equal(
      maxMs < 1000,
      true,
      `Max live delivery latency ${maxMs.toFixed(1)}ms exceeded 1000ms`
    );
  } finally {
    await Promise.all([
      ...clients.map((c) => c.closeCleanly()),
      ...reconnected.map((c) => c.closeCleanly()),
    ]);
    await Promise.all([
      Match.deleteMany({ matchId }),
      Ball.deleteMany({ matchId }),
      InningsSummary.deleteMany({ matchId }),
    ]);
    await disconnectDB();
  }
}

run()
  .then(() => {
    console.log("LOAD BENCHMARK PASSED");
    process.exit(0);
  })
  .catch((err) => {
    console.error("LOAD BENCHMARK FAILED:", err);
    process.exit(1);
  });
