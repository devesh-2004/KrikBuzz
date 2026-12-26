# AGENTS.md — Krikbuzz Live Engineering Rules & 5-Day Contract

This file is the persistent source of truth for **Krikbuzz Live** across Days 1–5. Every contributor and AI agent working in this repository MUST follow these rules.

---

## 1. Hard Tech Stack Constraints (STRICT)

- **Stack**: MERN only (MongoDB + Express + React + Node.js).
- **Language**: Plain JavaScript ONLY (ES Modules, `"type": "module"` in both `server/package.json` and `client/package.json`).
- **Zero TypeScript**: Never create `.ts`, `.tsx`, `tsconfig.json`, or install `@types/*` packages. Use `.js` and `.jsx` exclusively.
- **Backend**:
  - Node.js (`>= 20`)
  - Express 5 (`express@^5`): async route handlers propagate rejected promises to `errorHandler` automatically. Do NOT use Express 4 wildcard strings like `app.all("*")` or `app.get("*")`; use middleware `(req, res) => ...` for 404s. Note that `req.query` is a read-only getter in Express 5 — never reassign `req.query` directly.
  - Mongoose 9 (`mongoose@^9`): design schemas and indexes so atomic single-document operations (`findOneAndUpdate` + unique compound indexes) work on standalone local MongoDB without requiring multi-document replica-set transactions.
  - Native `ws` package for WebSockets (`WebSocketServer` attached to the HTTP server at `/ws` on Day 2). Never install `socket.io` or `next`.
  - Auth & validation: `bcryptjs`, `jsonwebtoken`, `zod`, `cors`, `dotenv`.
- **Frontend**:
  - React + Vite + Tailwind CSS v4 (`tailwindcss` + `@tailwindcss/vite`).
  - Configure `tailwindcss()` plugin in `client/vite.config.js` and put `@import "tailwindcss";` in `client/src/index.css`.
  - Never create `tailwind.config.js`, `postcss.config.js`, or run `npx tailwindcss init -p`.
- **Secrets**: Never hardcode secrets or weak production defaults in source code. Maintain `.env.example` templates and keep `.env` files gitignored.

---

## 2. Full 5-Day API & WebSocket Contract

| Endpoint / Channel | Auth / Role | Request / Query | Response / Semantics |
| --- | --- | --- | --- |
| `GET /api/health` | Public | — | `200 { "status": "ok" }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` | `201 { "token": "...", "user": { id, name, email, role } }`. Always forces `role: "fan"` and ignores any client-supplied `role`. `409` on duplicate email. |
| `POST /api/auth/login` | Public | `{ email, password }` | `200 { "token": "...", "user": { id, name, email, role } }`. `401` on bad credentials. Never expose `passwordHash`. |
| `GET /api/auth/me` | `requireAuth` | Bearer JWT | `200 { "user": { id, name, email, role } }`. `401` if unauthenticated. |
| `GET /api/matches` | Public | — | Lists matches with current status & scorecard snapshot (Day 2). |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `since` (integer `>= 0`) | `200 { "balls": [...] }` — every ball strictly after `since` (`seq > since`), sorted ascending by `seq` (Day 2). |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Query `matchId`, `since` | Streams JSON messages including `{ "type": "ball", "seq": <int>, ... }` with strictly increasing integer `seq` and gapless replay for missed sequences (Day 2). |
| `POST /api/matches/:id/predictions` | `requireAuth` | `{ innings, over, bucket }` (`"0-5" \| "6-10" \| "11+"`) | Locks prediction once the first ball of that over exists; enforces uniqueness per user/match/round/innings/over (Day 3). |
| `GET /api/matches/:id/leaderboard` | Public | — | Returns prediction standings for the match/round (Day 3). |
| `POST /api/matches/:id/chat` | `requireAuth` | `{ text }` | Broadcasts realtime chat. Rate limit `5 msgs / 10s -> 429`; AI moderation block `-> 422` (Day 3). |
| `POST /api/matches/:id/ask` | Public or Auth | `{ question }` | `200 { "answer": "..." }` grounded strictly in MongoDB match/ball stats; refuses unanswerable questions (Day 4). |
| `POST /api/matches/:id/simulate` | `requireAuth` + `requireRole("admin")` | Admin command payload | `401` if unauthenticated, `403` for `"fan"`, `200` for `"admin"` (Day 2). |

*(Note: `GET /api/auth/admin-check` exists on Day 1 as a temporary RBAC verification route.)*

---

## 3. Key Architecture Invariants

1. **Monotonic `seq` + `roundNumber` Scoping**:
   - The seeded `"demo"` match loops continuously across rounds so the match centre stays live.
   - `Ball.seq` MUST keep increasing monotonically forever per `matchId` across loops (never reset `seq` back to `1`).
   - Use `roundNumber` on `Match`, `Ball`, `Prediction`, and `InningsSummary` to scope scorecards, predictions, leaderboards, and `/ask` aggregations to the active cycle.
2. **Legal Deliveries & Overs**:
   - Overs count legal deliveries only (`isLegal: true`).
   - Wides and no-balls add runs (`extraRuns` + `runsOffBat`) without incrementing `score.legalBalls`.
3. **Non-Blocking AI Commentary**:
   - Never delay live `Ball` persistence or WebSocket broadcast waiting on an LLM call.
   - Broadcast the ball immediately with empty/template commentary, generate AI commentary asynchronously, persist the update, and broadcast a commentary patch event.
4. **1-Indexed Overs & Prediction Locking**:
   - `overNumber` is 1-indexed (`1..oversPerInnings`).
   - A prediction for `(innings, overNumber)` is rejected once any ball with `(roundNumber, innings, overNumber)` exists in `Ball`.
5. **Strict Server-Side RBAC & Data Hygiene**:
   - Enforce `requireAuth` and `requireRole` strictly on the server; never trust client-supplied `role`.
   - `User.passwordHash` must stay `select: false` and must never be serialized in any response or WebSocket payload.

---

## 4. 5-Day Build Roadmap

- **Day 1 (Current)**: Project scaffolding, `AGENTS.md`, `docker-compose.yml`, all 6 Mongoose 9 models + indexes, idempotent seed script (`admin` user + `"demo"` match), Zod validation, centralized error handler, JWT auth + RBAC, and Vite + React + Tailwind v4 test UI.
- **Day 2**: Pure scorecard reducer, atomic ball ingestion, `GET /api/matches`, `GET /api/matches/:id/balls?since=`, admin `POST /api/matches/:id/simulate`, native `ws` hub with gapless replay buffer, and looping `"demo"` simulator.
- **Day 3**: Over predictions (over-start lock + unique compound index + over-end scoring), leaderboard endpoint, realtime chat over `ws`, sliding-window rate limit (`5/10s -> 429`), and AI moderation (`422`).
- **Day 4**: Non-blocking async AI commentary patches, grounded `/ask` fact-sheet builder + numeric guardrail, full mobile-first live match UI, accessibility audit, and exponential-backoff WebSocket reconnect with `since` catch-up.
- **Day 5**: Unit & contract test suites, 50-client WebSocket load & replay verification, Redis Pub/Sub multi-instance fanout (G1), AI `InningsSummary` generator (G2), bonus UX features (Voice Ask / PWA offline scorecard), final README, and deployment prep.
