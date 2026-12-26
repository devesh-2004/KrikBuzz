import assert from "node:assert/strict";
import { WebSocket } from "ws";

const rawLiveApi = process.env.LIVE_API_URL?.trim();
if (!rawLiveApi) {
  console.error(
    "Missing LIVE_API_URL.\nUsage:\n  LIVE_API_URL=https://your-api.onrender.com [LIVE_WEB_URL=https://your-app.vercel.app] [ADMIN_EMAIL=... ADMIN_PASSWORD=...] npm run test:live"
  );
  process.exit(1);
}

const normalizedRoot = rawLiveApi
  .replace(/\/+$/, "")
  .replace(/\/api$/i, "");
const API_BASE = `${normalizedRoot}/api`;
const WS_ORIGIN = normalizedRoot.replace(/^http/i, "ws");
const LIVE_WEB_URL = process.env.LIVE_WEB_URL?.trim().replace(/\/+$/, "") || "";
const ADMIN_EMAIL = process.env.ADMIN_EMAIL?.trim().toLowerCase() || "";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";

const table = [];

async function step(name, fn) {
  try {
    const detail = await fn();
    table.push({ name, status: "PASS", detail: detail || "OK" });
  } catch (err) {
    table.push({ name, status: "FAIL", detail: err?.message || String(err) });
    throw err;
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function run() {
  let demoLastSeq = 0;

  await step("1. GET /api/health (cold-start aware)", async () => {
    const t0 = Date.now();
    const res = await fetchWithTimeout(`${API_BASE}/health`, {}, 65000);
    const wakeMs = Date.now() - t0;
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { status: "ok" });
    return `200 OK (${wakeMs}ms)`;
  });

  if (LIVE_WEB_URL) {
    await step("2. CORS preflight for LIVE_WEB_URL", async () => {
      const res = await fetchWithTimeout(`${API_BASE}/matches`, {
        method: "OPTIONS",
        headers: {
          Origin: LIVE_WEB_URL,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "Content-Type,Authorization",
        },
      });
      const allowOrigin = res.headers.get("access-control-allow-origin");
      assert.ok(
        allowOrigin === LIVE_WEB_URL || allowOrigin === "*",
        `Expected Access-Control-Allow-Origin "${LIVE_WEB_URL}" or "*", got "${allowOrigin}"`
      );
      return `allow-origin=${allowOrigin}`;
    });
  } else {
    table.push({
      name: "2. CORS preflight for LIVE_WEB_URL",
      status: "SKIPPED",
      detail: "LIVE_WEB_URL not set",
    });
  }

  await step("3. GET /api/matches contains demo", async () => {
    const res = await fetchWithTimeout(`${API_BASE}/matches`);
    assert.equal(res.status, 200);
    const body = await res.json();
    const demo = body.matches?.find((m) => m.matchId === "demo");
    assert.ok(demo, "Missing demo match");
    assert.equal(typeof demo.overs, "string");
    assert.equal(typeof demo.runRate, "number");
    assert.equal(typeof demo.lastSeq, "number");
    demoLastSeq = demo.lastSeq;
    return `overs=${demo.overs}, rr=${demo.runRate}, lastSeq=${demo.lastSeq}`;
  });

  await step("4. GET /api/matches/demo/balls?since=0 ascending", async () => {
    const res = await fetchWithTimeout(`${API_BASE}/matches/demo/balls?since=0`);
    assert.equal(res.status, 200);
    const { balls } = await res.json();
    assert.equal(Array.isArray(balls), true);
    for (let i = 1; i < balls.length; i += 1) {
      assert.equal(
        balls[i].seq > balls[i - 1].seq,
        true,
        `Non-ascending seq at index ${i}`
      );
    }
    return `count=${balls.length}`;
  });

  await step("5. POST /api/matches/demo/simulate unauthenticated -> 401", async () => {
    const res = await fetchWithTimeout(`${API_BASE}/matches/demo/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 401);
    return "401 rejected";
  });

  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    await step("5b. Optional Admin RBAC verification", async () => {
      const loginRes = await fetchWithTimeout(`${API_BASE}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
      });
      assert.equal(loginRes.status, 200);
      const { token, user } = await loginRes.json();
      assert.equal(user.role, "admin");

      const checkRes = await fetchWithTimeout(`${API_BASE}/auth/admin-check`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(checkRes.status, 200);
      return "admin login + RBAC 200";
    });
  }

  await step("6. POST /api/matches/demo/ask stats + refusal", async () => {
    const q1 = await fetchWithTimeout(`${API_BASE}/matches/demo/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "Who is the top scorer?" }),
    });
    assert.equal(q1.status, 200);
    const b1 = await q1.json();
    assert.equal(typeof b1.answer === "string" && b1.answer.length > 0, true);

    const q2 = await fetchWithTimeout(`${API_BASE}/matches/demo/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: "What was the fastest ball speed in km/h?",
      }),
    });
    assert.equal(q2.status, 200);
    const b2 = await q2.json();
    assert.equal(b2.answerable, false);
    return `q1=${b1.source}, q2=${b2.source}`;
  });

  await step("7. WS /ws replay + 2 live balls (gapless)", async () => {
    const since = Math.max(0, demoLastSeq - 3);
    const wsUrl = `${WS_ORIGIN}/ws?matchId=demo&since=${since}`;

    const ws = new WebSocket(wsUrl);
    const replayedSeqs = [];
    const liveSeqs = [];
    const allSeqs = [];
    const seen = new Set();
    let gotSnapshot = false;

    await new Promise((resolve, reject) => {
      const openTimer = setTimeout(
        () => reject(new Error("WS connect timeout")),
        10000
      );
      const liveTimer = setTimeout(
        () =>
          reject(
            new Error(
              `Timed out waiting for 2 live balls (got ${liveSeqs.length})`
            )
          ),
        15000
      );

      ws.on("open", () => clearTimeout(openTimer));

      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "snapshot") {
          gotSnapshot = true;
          return;
        }
        if (msg.type === "ball") {
          const seq = msg.seq;
          assert.equal(seen.has(seq), false, `Duplicate seq ${seq}`);
          seen.add(seq);
          if (allSeqs.length > 0) {
            assert.equal(
              seq,
              allSeqs[allSeqs.length - 1] + 1,
              `Gap detected before seq ${seq}`
            );
          }
          allSeqs.push(seq);
          if (!gotSnapshot) {
            replayedSeqs.push(seq);
          } else {
            liveSeqs.push(seq);
            if (liveSeqs.length >= 2) {
              clearTimeout(liveTimer);
              resolve();
            }
          }
        }
      });

      ws.on("error", (err) => {
        clearTimeout(openTimer);
        clearTimeout(liveTimer);
        reject(err);
      });
    });

    await new Promise((done) => {
      if (ws.readyState === WebSocket.CLOSED) return done();
      ws.once("close", () => done());
      ws.close();
    });

    return `since=${since}, replayed=${replayedSeqs.length}, live=${liveSeqs.join(",")}`;
  });
}

run()
  .then(() => {
    console.log("\n=== LIVE SMOKE TEST SUMMARY ===");
    for (const row of table) {
      console.log(`[${row.status}] ${row.name} :: ${row.detail}`);
    }
    console.log("LIVE VERIFICATION PASSED");
    process.exit(0);
  })
  .catch((err) => {
    console.log("\n=== LIVE SMOKE TEST SUMMARY ===");
    for (const row of table) {
      console.log(`[${row.status}] ${row.name} :: ${row.detail}`);
    }
    console.error("LIVE VERIFICATION FAILED:", err?.message || err);
    process.exit(1);
  });
