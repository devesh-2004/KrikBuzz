import assert from "node:assert/strict";
import { WebSocket } from "ws";

const API1_URL = (process.env.API1_URL || "http://127.0.0.1:5001").replace(/\/+$/, "");
const API2_URL = (process.env.API2_URL || "http://127.0.0.1:5002").replace(/\/+$/, "");
const WS2_URL = API2_URL.replace(/^http/i, "ws");

async function run() {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  assert.ok(adminEmail && adminPassword, "ADMIN_EMAIL and ADMIN_PASSWORD must be set");

  const matchRes = await fetch(`${API1_URL}/api/matches/demo`);
  assert.equal(matchRes.status, 200);
  const { match } = await matchRes.json();

  const loginRes = await fetch(`${API1_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: adminEmail, password: adminPassword }),
  });
  assert.equal(loginRes.status, 200);
  const { token } = await loginRes.json();

  const ws = new WebSocket(`${WS2_URL}/ws?matchId=demo&since=${match.lastSeq}`);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("WS connect timeout on api-2")), 5000);
    ws.on("open", () => {
      clearTimeout(t);
      resolve();
    });
    ws.on("error", (err) => {
      clearTimeout(t);
      reject(err);
    });
  });

  // Wait for initial snapshot from api-2
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Snapshot timeout on api-2")), 5000);
    ws.on("message", function onSnap(raw) {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "snapshot") {
        clearTimeout(t);
        ws.off("message", onSnap);
        resolve();
      }
    });
  });

  const startedAt = performance.now();
  const simRes = await fetch(`${API1_URL}/api/matches/demo/simulate`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ runsOffBat: 4, extraType: "none" }),
  });
  assert.equal(simRes.status, 201);
  const { ball } = await simRes.json();

  const latencyMs = await new Promise((resolve, reject) => {
    const t = setTimeout(
      () => reject(new Error(`Timed out waiting for seq=${ball.seq} on api-2`)),
      1000
    );
    ws.on("message", function onBall(raw) {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "ball" && msg.seq === ball.seq) {
        clearTimeout(t);
        ws.off("message", onBall);
        resolve(performance.now() - startedAt);
      }
    });
  });

  assert.equal(latencyMs < 1000, true, `Cross-instance latency ${latencyMs}ms >= 1000ms`);
  console.log(
    `G1 Redis Pub/Sub cross-instance fanout PASS: api-1 simulate seq=${ball.seq} received on api-2 in ${latencyMs.toFixed(1)}ms`
  );

  ws.close();
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("G1 Redis verification FAILED:", err);
    process.exit(1);
  });
