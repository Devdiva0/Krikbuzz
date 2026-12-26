# Krikbuzz Live

A mobile-first, real-time cricket match centre with ball-by-ball WebSocket streaming, missed-ball reconnect replay, over predictions & live leaderboard, AI-moderated fan chat, grounded ball commentary, grounded "Ask the Match" Q&A, and offline PWA + wicket push notifications.

## Architecture

- **Client (`client/`)**: React 18 + Vite + TypeScript PWA (`manifest.webmanifest`, `sw.js`) with mobile bottom-tab navigation, desktop split broadcast grid, offline scorecard caching, Web Push wicket alerts, and Web Speech API voice Q&A.
- **API & WebSocket Hub (`server/src/`)**: Express REST API + native `ws` WebSocket hub at `/ws?matchId=<id>&since=<seq>`.
- **Persistence (`server/src/db/`)**: Storage adapter supporting **SQLite** (`better-sqlite3` in WAL mode by default, zero external setup) and **PostgreSQL** (`pg` when `DATABASE_URL` is set), with atomic per-match sequence assignment (`seq`).
- **Pub/Sub Scaling (`server/src/pubsub/bus.ts`)**: Abstracts `PubSubBus` across `InMemoryPubSubBus` (default single-node) and `RedisPubSubBus` (`ioredis` when `REDIS_URL` is set) to fan out balls, commentary, chat, leaderboard updates, and innings summaries across multiple API/WS instances.
- **Ball Simulator (`server/src/cricket/simulator.ts`)**: Drives the always-live `demo` match (India vs Australia T20I) at 1 ball every 2.5 seconds, looping seamlessly across cycles while keeping `seq` strictly monotonic.
- **AI Layer (`server/src/ai/`)**: Supports Gemini, Groq, OpenRouter, or OpenAI when API keys are set, with a deterministic, strictly data-grounded local fallback engine when offline or unconfigured:
  - **Commentary (M6a)**: Non-blocking async 1-line commentary generated strictly from each ball's JSON facts.
  - **Ask the Match (M6b)**: Grounded Q&A over recorded match data; refuses stats or facts absent from stored data (weather, ball speed, career stats, future outcomes).
  - **Moderation (M5)**: Fast rule-based + LLM abuse screening returning HTTP `422` on profanity, slurs, harassment, threats, or scam links.
  - **Innings Summary (G2)**: 3 grounded highlights emitted when an innings concludes.

## Quick Start

Live deployment:
- **Primary (UI + REST API + WebSocket):** https://krikbuzz-i1iq.onrender.com
- **Optional frontend preview:** https://krikbuzz-psi-orpin.vercel.app

Configuration template: see [`.env.example`](./.env.example) (and [`.env.docker.example`](./.env.docker.example) for multi-instance Docker).

```bash
npm install
npm run dev
```

The backend runs on Render's free tier, so it may take a few seconds to wake after idle, and the free managed Postgres expires after 30 days unless upgraded or replaced.

## Feature Status

| Requirement | Status | Notes |
| --- | --- | --- |
| **M1** Auth & roles | ✅ Complete | Signup/login Bearer JWT, `scrypt` hashing, server-enforced `fan`/`admin`, production secret guard |
| **M2** Live feed & scorecard | ✅ Complete | Atomic monotonic `seq`, legal-ball overs & run rate, looping `demo` simulator, `scorecardCache` |
| **M3** Realtime & replay | ✅ Complete | Native WS fan-out `< 1s` (50 clients tested), uncapped ordered replay for `since > 0`, 250-ball cap for `since=0` |
| **M4** Predictions & leaderboard | ✅ Complete | Next unstarted over only, transactional lock check, unique constraint, `10`/`3`/`0` scoring, live leaderboard |
| **M5** Fan chat | ✅ Complete | Realtime WS broadcast, `5 msgs / 10s` (`429`), AI + rule moderation (`422`), stale-session `401` handling |
| **M6** AI commentary & Q&A | ✅ Complete | Non-blocking 1-line ball commentary, grounded Ask the Match with out-of-scope refusal & numeric post-check |
| **M7** Product quality | ✅ Complete | Mobile-first responsive UI, loading/empty/error states, keyboard & screen-reader basics |
| **G1** Multi-instance WS scaling | ✅ Complete | Redis Pub/Sub (`ioredis`), `Dockerfile`, `docker-compose.yml`, `nginx.conf`, `render.yaml` |
| **G2** Innings summary | ✅ Complete | 3 grounded highlights emitted asynchronously when each innings ends |
| **Bonus** PWA, Push, Voice | ✅ Complete | Offline scorecard (`sw.js`, `manifest.webmanifest`), Web Push wicket alerts, Web Speech API voice Q&A |

## AI Usage Log

- **AI Coding Assistant (Antigravity / Copilot)**: Used during development to scaffold TypeScript modules, write unit/contract/realtime tests, refine Ask-the-Match numeric grounding & word-boundary matching, add SQLite/Postgres schema migrations, diagnose live UI bundle crash guards, and author documentation. All generated code was reviewed, typechecked, built, and verified against automated tests and live deployment checks.
- **Runtime AI Provider**: Supports Gemini (`gemini-2.5-flash` / `gemini-3.5-flash-lite`), Groq, OpenRouter, or OpenAI for ball commentary, fan chat moderation, Ask the Match Q&A, and innings summaries — with deterministic grounded fallback and 60s `429` cooldown.

- Web client: http://localhost:5173
- API & WebSocket server: http://localhost:3001
- Production build + run:

```bash
npm run build
npm start
```

Default **local dev** seeded admin credentials (override via `.env`; when `NODE_ENV=production`, the server refuses to boot with default or weak `JWT_SECRET` / `ADMIN_PASSWORD`):
- Email: `admin@krikbuzz.live`
- Password: `Admin@123` (dev only — must be overridden in production)

## Running Tests

```bash
npm test
npm run typecheck
```

Test suites in `server/tests/`:
- `unit.test.ts`: Cricket engine, overs/run-rate math, prediction bucket scoring, sliding-window rate limiter, AI moderation, and grounded Q&A.
- `contract.test.ts`: End-to-end REST contract (`/api/health`, `/api/auth/*`, `/api/matches/*`, `/balls?since=`, `/predictions`, `/leaderboard`, `/chat` 422/429, `/ask`, `/simulate` admin RBAC).
- `realtime.test.ts`: 50-client concurrent WebSocket fan-out (< 1s latency), reconnect replay ordering (`?since=<seq>`), and 2-instance Pub/Sub horizontal scaling.

## Required API Contract

| Endpoint | Auth | Notes |
| --- | --- | --- |
| `GET /api/health` | Public | Returns `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `{ token, user }` (server forces `role: "fan"`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `{ token, user }` |
| `GET /api/matches` | Public | Returns `{ matches }` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Returns `{ balls }` for all `seq > since` ordered ASC |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replays **every** missed `type: "ball"` frame when `since > 0` (no gap drops); initial `since=0` caps to current cycle (last 250 balls) |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`); next unstarted over only, locked when over starts; transactional check; `409` on duplicate/locked |
| `GET /api/matches/:id/leaderboard` | Public | Ranked points (`10` exact, `3` adjacent bucket) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }`; 5 msgs / 10s (`429`), AI moderation (`422`) |
| `POST /api/matches/:id/ask` | Public | `{ question }` → `{ answer }` strictly from stored match data (20 req / 60s / IP) |
| `POST /api/matches/:id/simulate` | Admin | Bowls a ball or controls simulator (`401`/`403` for non-admin) |

Auth rate limits:
- `POST /api/auth/signup`: **100 req / 60s / IP** (with `trust proxy` enabled for accurate client IPs behind proxies).
- `POST /api/auth/login`: limits **only failed attempts** keyed by `IP + email` (**10 failed / 5 min**), cleared on successful login.

## Docker Multi-Instance (G1)

```bash
cp .env.docker.example .env.docker
# Edit .env.docker with strong unique JWT_SECRET and ADMIN_PASSWORD
docker compose --env-file .env.docker up --build
```

Nginx fronts `api-1` and `api-2` at `http://localhost:8080` (with WebSocket upgrades on `/ws`), sharing PostgreSQL and Redis Pub/Sub.

## Walkthrough Notes

1. **How a reconnecting fan gets missed balls without gaps or duplicates:**
   - The client tracks `lastSeq` and reconnects to `/ws?matchId=<id>&since=<lastSeq>`.
   - On connection, `MatchWebSocketHub` registers the socket in `replaying = true` mode with an in-memory buffer and `lastSentSeq = since`.
   - It queries `db.getBallsSince(matchId, since)` ordered by `seq ASC`, sends those missed balls first, drains any live `ball` events that arrived in the buffer during the DB query (sorted by `seq` and skipping `seq <= lastSentSeq`), emits `replay_complete`, and transitions to live streaming.

2. **How we stop the AI from inventing stats:**
   - The backend pre-computes exact batting, bowling, extras, fall-of-wickets, dot balls, and over-by-over aggregates directly from stored `balls` rows and passes only that JSON snapshot to the LLM with zero-extrapolation instructions and `temperature: 0`.
   - Out-of-scope queries (weather, ball speed, career stats, toss, future winners) use word-boundary matching (so `"average"` does not trigger `"age"`) and return a hard refusal that the LLM is **never** allowed to override.
   - Every LLM response also passes an `areNumbersGrounded()` post-check verifying all cited numbers appear in the match context JSON; otherwise it falls back to the deterministic verified answer.
   - Ambiguous partial player names (e.g. `"Yadav"`, `"Mitchell"`) prompt the user to specify the full name instead of guessing.

3. **What breaks first at 100,000 concurrent fans (and how to scale):**
   - **First bottleneck (HTTP read path):** During a page-load or post-blip reconnect surge, `GET /api/matches` and `GET /api/matches/:id` previously reloaded every ball and rebuilt the full scorecard on each request. We added an in-memory per-match `scorecardCache` keyed by `(cycle, lastSeq, status, currentInnings)` so read surges serve in O(1).
   - **Second bottleneck (unbounded WS replay & serialization):** Reconnecting clients with `since=0` or omitted `since` are now capped to the current cycle (max 250 balls), and `hub.ts` calls `JSON.stringify(event)` once per broadcast rather than once per connected client.
   - **Third bottleneck (single-node WS + DB write lock + local rate limits):** At 100k sockets, a single Node thread saturates socket buffers and CPU; SQLite's single-writer lock stalls under concurrent writes; and in-memory rate limits diverge across nodes.
   - **Scale-out path:**
     1. Run multiple stateless WS edge nodes (see `Dockerfile` + `docker-compose.yml`) behind an L4/L7 load balancer connected via **Redis Pub/Sub** (`RedisPubSubBus`).
     2. Shard connections across clustered cores / uWebSockets.js (~10–20k sockets/core).
     3. Switch to **PostgreSQL** (`PostgresStorage`) with read replicas and a **Redis stream/sorted-set cache** for recent balls so reconnect replays hit Redis in O(log N).
     4. Move `/chat`, `/ask`, and `/auth` rate limiters into Redis (`INCR` + `PEXPIRE` / Lua sliding window).
# Krikbuzz
