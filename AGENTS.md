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
| `GET /api/matches/:id` | Public | — | Returns single match scorecard snapshot; `404` if not found (Day 2). |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `since` (integer `>= 0`) | `200 { "balls": [...] }` — every ball strictly after `since` (`seq > since`), sorted ascending by `seq` (Day 2). |
| `GET /api/matches/:id/summaries` | Public | — | `200 { matchId, roundNumber, summaries }` — grounded 3-bullet innings summaries for the active `roundNumber` sorted by `innings ASC` (Day 5, G2). |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Query `matchId`, `since` | Streams JSON messages including `{ "type": "ball", "seq": <int>, ... }` with strictly increasing integer `seq` and gapless replay for missed sequences (Day 2). Non-ball lifecycle/feature frames (`snapshot`, `status`, `innings_start`, `match_reset`, `leaderboard`, `chat`, `commentary`, `innings_summary`) never include `seq` (`commentary` uses `ballSeq`). |
| `POST /api/matches/:id/predictions` | `requireAuth` | `{ innings, over, bucket }` (`"0-5" \| "6-10" \| "11+"`) | Maps `over` -> `overNumber` (1-indexed). Locks prediction once the first ball of that over exists or innings/match finished (`409`); enforces uniqueness per user/match/round/innings/over (Day 3). |
| `GET /api/matches/:id/predictions/me` | `requireAuth` | — | Returns authenticated user's predictions for the active `roundNumber` (Day 3). |
| `GET /api/matches/:id/leaderboard` | Public | `?scope=round\|all` | Returns sorted prediction standings (`name` only, no `email`/`passwordHash`) for the match/round (Day 3). |
| `GET /api/matches/:id/chat` | Public | `?limit=50` (`1..100`) | Returns recent chat history sorted chronologically (Day 3). |
| `POST /api/matches/:id/chat` | `requireAuth` | `{ text }` | Broadcasts realtime chat (`type: "chat"`, no `seq`). Enforces `5 msgs / 10s -> 429` before AI moderation (`422`) (Day 3). |
| `POST /api/matches/:id/ask` | Public or Auth (`optionalAuth`) | `{ question }` (`2..300` chars) | `200 { answer, answerable, source, asOfSeq }` grounded strictly in round-scoped MongoDB match/ball stats with numeric verification guardrail; refuses out-of-scope questions (`429` above 15 req/60s) (Day 4). |
| `POST /api/matches/:id/simulate` | `requireAuth` + `requireRole("admin")` | Optional delivery payload `{ runsOffBat?, extraType?, extraRuns?, isWicket?, wicketType?, batter?, bowler? }` | `401` if unauthenticated, `403` for `"fan"`, `201 { ball, scorecard }` for `"admin"` (Day 2). |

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
   - Broadcast the ball immediately (`commentary: ""`), enqueue commentary asynchronously (`MAX_CONCURRENCY = 2`, `MAX_PENDING_QUEUE = 25`), persist onto `Ball.commentary`, and broadcast `{ type: "commentary", matchId, roundNumber, ballSeq, commentary, source }` (using `ballSeq`, never `seq`). Fall back deterministically from ball fields if `GEMINI_API_KEY` is unset, LLM fails, or sanitizer rejects ungrounded stats.
4. **1-Indexed Overs & Prediction Locking**:
   - API field `over` maps to DB field `overNumber`, which is 1-indexed (`1..oversPerInnings`).
   - A prediction for `(innings, overNumber)` is rejected (`409`) once any ball with `(roundNumber, innings, overNumber)` exists in `Ball`, or if that innings/match has already finished.
   - Completed overs—and partial innings-ending overs when an innings finishes early—are scored idempotently (`{ scoredAt: null }` atomic guard).
5. **Strict Server-Side RBAC & Data Hygiene**:
   - Enforce `requireAuth` and `requireRole` strictly on the server; never trust client-supplied `role`.
   - `User.passwordHash` must stay `select: false` and must never be serialized in any response or WebSocket payload. Never expose user `email` in public leaderboard/chat payloads.
6. **Chat Rate Limit, Moderation Fallback & WS Frame Discipline**:
   - `POST /api/matches/:id/chat` checks the `5 msgs / 10s` sliding-window rate limit (`429` + `Retry-After`) strictly **before** calling AI moderation (`422`), preventing spam bursts from consuming LLM quota.
   - Moderation fallback policy: fast local normalized pre-filter blocks explicit abuse immediately; when `GEMINI_API_KEY` is unset or Gemini times out/errors/returns invalid JSON, log a concise warning and fall back to the local pre-filter decision.
   - Non-ball WebSocket frames (`snapshot`, `status`, `innings_start`, `match_reset`, `leaderboard`, `chat`, `commentary`, `innings_summary`) MUST NEVER include a `"seq"` field.
7. **Grounded `/ask` Q&A & Numeric Guardrail**:
   - All match stats (`factSheet.service.js`) are computed deterministically from MongoDB `Match` + `Ball` docs scoped to `match.roundNumber`.
   - `/ask` accepts optional Bearer auth (`15 req / 60s` per user or IP -> `429`), rejects obviously unsupported topics upfront, verifies all numeric tokens in LLM responses against the fact sheet + question, and falls back deterministically when `GEMINI_API_KEY` is unset or an ungrounded number appears.

---

## 4. 5-Day Build Roadmap

- **Day 1 (Current)**: Project scaffolding, `AGENTS.md`, `docker-compose.yml`, all 6 Mongoose 9 models + indexes, idempotent seed script (`admin` user + `"demo"` match), Zod validation, centralized error handler, JWT auth + RBAC, and Vite + React + Tailwind v4 test UI.
- **Day 2**: Pure scorecard reducer, atomic ball ingestion (`Match.target`, `Match.currentState`, `Match.inningsBreakUntil`), `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=`, admin `POST /api/matches/:id/simulate`, native `ws` hub with gapless replay buffer, and looping `"demo"` simulator.
- **Day 3**: Over predictions (over-start lock + unique compound index + over-end scoring), leaderboard endpoint, realtime chat over `ws`, sliding-window rate limit (`5/10s -> 429`), and AI moderation (`422`).
- **Day 4**: Non-blocking async AI commentary patches, grounded `/ask` fact-sheet builder + numeric guardrail, full mobile-first live match UI, accessibility audit, and exponential-backoff WebSocket reconnect with `since` catch-up.
- **Day 5**: Unit & contract test suites, 50-client WebSocket load & replay verification, Redis Pub/Sub multi-instance fanout (G1), AI `InningsSummary` generator (G2), bonus UX features (Voice Ask / PWA offline scorecard), final README, and deployment prep.
