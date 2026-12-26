# Krikbuzz Live

Real-time live cricket match centre featuring gapless WebSocket ball-by-ball streaming, over-by-over predictions & live leaderboards, rate-limited & AI-moderated fan chat, non-blocking AI commentary, stats-grounded Match Q&A (`/ask`), grounded AI innings summaries, Voice Ask, PWA offline scorecard caching, and optional Redis Pub/Sub horizontal scaling.

Built strictly on a **plain JavaScript (ESM)** MERN stack (`MongoDB` + `Express 5` + `React 19` + `Node.js` + `ws` + `Tailwind CSS v4`) with zero TypeScript.

---

## Architecture Overview

```text
+--------------------+         HTTP REST + Native WS (/ws?matchId=&since=)         +-----------------------------+
|  React + Vite PWA  | <=========================================================> |  Express 5 + ws Hub (api-1) |
|  (Vercel / Static) |                                                             |  (Demo Sim + Ingestion Q)   |
+--------------------+                                                             +--------------+--------------+
                                                                                                  |
                          +-----------------------------------------------------------------------+
                          |                                   |                                   |
                          v                                   v                                   v
               +---------------------+             +---------------------+             +---------------------+
               |   MongoDB 7 / Atlas |             | Redis Pub/Sub (G1)  |             |  Async LLM Workers  |
               | Match, Ball, Pred,  |             | krikbuzz:match_events|            | Gemini REST +       |
               | Chat, InningsSummary|             | + Shared Rate Limit |             | Deterministic Fallb.|
               +---------------------+             +----------+----------+             +---------------------+
                                                              |
                                                              v
                                                   +---------------------+
                                                   | Express + ws (api-2)|
                                                   | Sibling Fanout Node |
                                                   +---------------------+
```

---

## Complete API & WebSocket Contract

| Endpoint / Channel | Auth / Role | Request / Query | Response / Semantics |
| --- | --- | --- | --- |
| `GET /api/health` | Public | — | `200 { "status": "ok" }` |
| `POST /api/auth/signup` | Public | `{ name, email, password }` | `201 { token, user }` (always forces `role: "fan"`, `409` on duplicate email) |
| `POST /api/auth/login` | Public | `{ email, password }` | `200 { token, user }` (`401` on invalid credentials; never exposes `passwordHash`) |
| `GET /api/auth/me` | `requireAuth` | Bearer JWT | `200 { user }` (`401` if unauthenticated) |
| `GET /api/matches` | Public | — | `200 { matches }` with computed `overs`, `runRate`, `lastSeq`, `roundNumber`, `innings`, `status` |
| `GET /api/matches/:id` | Public | — | `200 { match }` (`404` if not found) |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `since` (int `>= 0`) | `200 { balls }` strictly where `seq > since`, sorted ascending (`400` invalid `since`, `404` missing match) |
| `GET /api/matches/:id/summaries` | Public | — | `200 { matchId, roundNumber, summaries }` sorted by `innings ASC` |
| `POST /api/matches/:id/simulate` | `requireAuth` + `requireRole("admin")` | Optional `{ runsOffBat?, extraType?, extraRuns?, isWicket?, wicketType?, batter?, bowler? }` | `401` unauthenticated, `403` fan, `201 { ball, scorecard }` admin |
| `POST /api/matches/:id/predictions` | `requireAuth` | `{ innings, over, bucket }` (`"0-5" \| "6-10" \| "11+"`) | `201 { prediction }`; locks once over starts or innings finishes (`409`); unique per user/match/round/innings/over (`409`) |
| `GET /api/matches/:id/predictions/me` | `requireAuth` | — | `200 { matchId, roundNumber, predictions }` for active round |
| `GET /api/matches/:id/leaderboard` | Public | `?scope=round\|all` | `200 { matchId, roundNumber, scope, leaderboard }` (name + stats only, never `email`/`passwordHash`) |
| `GET /api/matches/:id/chat` | Public | `?limit=50` (`1..100`) | `200 { messages }` chronological (`oldest -> newest`) |
| `POST /api/matches/:id/chat` | `requireAuth` | `{ text }` (`1..500`) | `429` + `Retry-After` above `5/10s` (checked before moderation), `422` moderation block, `201 { message }` + WS `chat` broadcast |
| `POST /api/matches/:id/ask` | Public or `optionalAuth` | `{ question }` (`2..300`) | `200 { answer, answerable, source, asOfSeq }` (`15 req / 60s -> 429`) |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Query `matchId`, `since` | Closes `4000` (bad params) or `4004` (unknown match). Only `type: "ball"` carries `"seq"`. Non-ball frames (`snapshot`, `status`, `innings_start`, `match_reset`, `leaderboard`, `chat`, `commentary`, `innings_summary`) omit `"seq"` (`commentary` uses `ballSeq`). |

---

## Fallback & Safety Policies

- **Chat Moderation (`moderation.service.js`)**: Every message passes a normalized local pre-filter first (lowercased, leetspeak-mapped, collapsed repeated chars, punctuation-normalized) catching explicit abuse immediately. When `GEMINI_API_KEY` is configured, remaining messages are classified by Gemini while permitting normal sports banter. If `GEMINI_API_KEY` is unset or Gemini times out/errors/returns invalid JSON, the server logs a concise warning and falls back to the local pre-filter decision (`source: "fallback_local"`).
- **Async Ball Commentary (`commentary.service.js`)**: `Ball` persistence and `type: "ball"` WS broadcasts execute immediately without waiting on any LLM call. A bounded FIFO queue (`MAX_CONCURRENCY = 2`, `MAX_PENDING_QUEUE = 25`) fetches 1-line Gemini commentary or falls back deterministically from the ball's stored fields (`buildFallbackCommentary`) if `GEMINI_API_KEY` is unset, Gemini fails, the queue saturates, or `sanitizeCommentary` rejects ungrounded numbers/units.
- **Grounded `/ask` Q&A (`factSheet.service.js` + `ask.service.js`)**: All stats are computed deterministically from MongoDB `Match` + `Ball` docs scoped to `match.roundNumber`. Out-of-scope topics (ball speed, spin/swing, weather/pitch, crowd/umpires, DRS/Hawk-Eye, injuries/biographies/career stats, betting odds) are refused upfront (`answerable: false, source: "refusal"`). LLM outputs are checked with `verifyAnswerNumbers` against the fact sheet + question; ungrounded numbers or missing/failed LLM calls fall back to deterministic stats responders or safe refusal.
- **Innings Summaries (`inningsSummary.service.js`)**: Triggered asynchronously at the end of each innings; validates every bullet with `verifyAnswerNumbers`, replaces any ungrounded bullet with deterministic innings stats, and upserts idempotently into `InningsSummary`.
- **Redis Optionality (`pubsub.js`)**: When `REDIS_URL` is unset, the server runs cleanly in single-node mode with zero Redis dependency and uses the in-memory `SlidingWindowLimiter`.

---

## Quickstart

### 1. Local Single-Node Mode

```bash
# 1. Start MongoDB (Docker or use Atlas URI in server/.env)
docker compose up -d mongo

# 2. Configure environment files
cp server/.env.example server/.env
cp client/.env.example client/.env
# Edit server/.env (MONGODB_URI, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, optional GEMINI_API_KEY)

# 3. Install dependencies & seed admin + demo match
cd server && npm install && npm run seed
cd ../client && npm install

# 4. Run development servers
# Terminal 1 — Backend (http://localhost:5001)
cd server && npm run dev

# Terminal 2 — Frontend (http://localhost:5173)
cd client && npm run dev
```

> Note on macOS: default `PORT` uses `5001` because AirPlay Receiver commonly occupies port `5000`. Adjust `PORT` in `server/.env` and the proxy target in `client/vite.config.js` together if needed.

### 2. Multi-Instance Redis Pub/Sub Scale Mode (G1)

```bash
docker compose --profile scale up --build
```

This starts `mongo`, `redis`, `api-1` (port `5001`, `ENABLE_SIMULATOR=true`), and `api-2` (port `5002`, `ENABLE_SIMULATOR=false`). Verify cross-instance WS fanout (`api-1` simulate -> `api-2` WS client):

```bash
cd server && node scripts/verify-g1-redis.js
```

---

## Verification & Benchmark Results

All checks below were executed after the final implementation:

- **Unit Tests (`cd server && npm test`)**: **28/28 passed** across 8 suites (`334.22ms`) covering `cricket`, `predictions`, `rateLimiter`, `moderation`, `factSheet`, `ask`, `commentary`, and `inningsSummary`.
- **Full Contract Suite (`cd server && npm run test:contract`)**: **11/11 checks PASSED** (`health`, `signup`/`login`, `matches`, predictions race/lock/scoring, `simulate` RBAC + wide/wicket math, `/balls?since=`, WS replay + `4004`, leaderboard without `email`/`passwordHash`, chat `401`/`422`/`201`/`429`, `/ask` grounded + refusal).
- **50-Client WS Latency & Reconnect Benchmark (`cd server && npm run test:load`)**:
  - Concurrent clients: **50** (**20** disconnected mid-run after ball `8`, reconnected with `?since=8` after `5` missed balls, then received `3` live balls)
  - Expected / received per client: **16 / 16** (**0 gaps**, **0 duplicates**)
  - Live fan-out samples: **700**
  - Observed latency (ms): **min `3.3`**, **p50 `9.3`**, **p95 `10.8`**, **p99 `11.5`**, **max `11.7`** (`< 1000 ms` target)
- **G1 Redis 2-Instance Verification (`verify-g1-redis.js`)**: **SKIPPED (Docker unavailable locally)** — Docker daemon is stopped and `redis-server` is not installed locally; G1 Pub/Sub code, `server/Dockerfile`, `docker-compose.yml` `scale` profile, and `verify-g1-redis.js` are ready to run once Docker is started.
- **Client Production Build (`cd client && npm run build`)**: **PASS** (`41` modules built in `345ms`; `dist/manifest.webmanifest`, `dist/sw.js`, `dist/icon-192.svg`, `dist/icon-512.svg` present).

---

## Deployment Guide (Vercel + Render + MongoDB Atlas)

1. **Database**: Create a MongoDB Atlas cluster, allow Render outbound access (or network rules), and copy your `MONGODB_URI`. Seed once with `cd server && npm run seed`.
2. **Backend (Render)**: Deploy from [render.yaml](file:///Users/deveshpurohit/Desktop/Development/krikbuzz-live/render.yaml) (`rootDir: server`, `buildCommand: npm ci`, `startCommand: npm start`, `healthCheckPath: /api/health`). Set secret env vars (`MONGODB_URI`, `JWT_SECRET`, `CORS_ORIGINS`, optional `GEMINI_API_KEY`, optional `REDIS_URL`) in the Render dashboard.
   - *Free-tier sleep caveat*: Render free web services spin down after ~15 minutes of inactivity and take ~30–60s on the first cold-start wake-up request (`verify-live.js` accommodates this).
3. **Frontend (Vercel)**: Deploy `client/` (includes [client/vercel.json](file:///Users/deveshpurohit/Desktop/Development/krikbuzz-live/client/vercel.json) SPA fallback rewrite) with `VITE_API_URL=https://<your-render-service>.onrender.com/api` and `VITE_WS_URL=wss://<your-render-service>.onrender.com/ws`.
4. **Verify Live Deployment**:
   ```bash
   cd server && LIVE_API_URL=https://<your-api> LIVE_WEB_URL=https://<your-web> npm run test:live
   ```

---

## Walkthrough Answers

1. **How does a reconnecting fan get missed balls without gaps or duplicates?**
   - Each client tracks `lastSeqRef` monotonically (never resetting it on `match_reset`) and reconnects with `?matchId=<id>&since=<lastSeq>` using jittered exponential backoff.
   - On the server (`hub.js`), the socket is added to the match room in `"replaying"` state **before** querying MongoDB `Ball.find({ matchId, seq: { $gt: since } }).sort({ seq: 1 })`. Concurrent live broadcasts enter the socket's `liveBuffer`. After DB replay sends balls up to `highestSentSeq`, `liveBuffer` is drained synchronously sorted by `seq ASC`, skipping any `seq <= highestSentSeq`, before transitioning the socket to `"live"` and sending `"snapshot"`. Across continuous `"demo"` loops, `roundNumber` increments while `Ball.seq` keeps incrementing monotonically forever.

2. **How do you prevent the AI from inventing stats?**
   - All numeric stats are computed deterministically in Node/MongoDB (`factSheet.service.js`) scoped strictly to `{ matchId, roundNumber }` — the LLM never aggregates raw balls or calculates run rates/strike rates/economies.
   - `/ask` checks `detectUnsupportedTopic(question)` first to refuse telemetry/weather/crowd/injury/betting questions without an LLM call, passes only the JSON fact sheet to Gemini, and runs `verifyAnswerNumbers` on every numeric token in the LLM response against the fact sheet + question (falling back to `answerFromFactSheetFallback` or a polite refusal if any ungrounded number appears). Per-ball commentary and innings summaries use the same strict sanitizer/number verification + deterministic fallback pipeline.

3. **What breaks first at 100,000 concurrent fans, and how do you fix it?**
   - **First bottlenecks**: (a) Single Node process memory, file descriptors, and per-room `ws.send` loop CPU saturation at ~10k–50k sockets; (b) Reconnect thundering herd hitting MongoDB `Ball.find({ seq: { $gt: since } })` simultaneously after a network blip or server restart; (c) LLM API rate limits/cost spikes on `/ask` or commentary bursts, plus MongoDB write contention on the hot `Match` document.
   - **Mitigations**: Scale stateless WS gateway pods behind a WebSocket-capable load balancer linked via Redis Pub/Sub / Redis Streams (already prototyped in G1); serve recent-ball replay (`last N` balls) and scorecard snapshots from a Redis ring buffer / CDN cache instead of MongoDB on reconnect; enforce jittered exponential backoff on clients; and keep bounded async queues + response caches (`askCache`) + rate limits in Redis.
# KrikBuzz
