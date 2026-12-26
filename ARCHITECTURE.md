# Krikbuzz Live — Architecture

## High-Level System Diagram

```mermaid
flowchart LR
  subgraph Client["Web Client (Mobile-First PWA)"]
    UI["React UI / Scoreboard / Feed / Chat / Predict / Ask"]
    SW["Service Worker (sw.js) · Offline Cache & Push"]
  end

  subgraph Edge["Edge / Load Balancer"]
    NG["Render / Nginx LB (/api & /ws)"]
  end

  subgraph Nodes["API & WebSocket Hub (Stateless Nodes)"]
    API1["Express + ws Node 1 (Simulator Owner)"]
    API2["Express + ws Node 2"]
  end

  subgraph Infra["Shared Infrastructure"]
    REDIS[("Redis Pub/Sub\n(krikbuzz:match:*)")]
    DB[("PostgreSQL / SQLite\n(Users, Matches, Balls, Predictions, Chat)")]
    LLM["LLM Provider\n(Gemini / Groq / OpenRouter / OpenAI)"]
  end

  UI <-->|"REST /api/* + WS /ws?matchId&since"| NG
  SW -.->|"Web Push / Cached Scorecard"| UI
  NG <--> API1
  NG <--> API2
  API1 <-->|"Publish / Subscribe"| REDIS
  API2 <-->|"Publish / Subscribe"| REDIS
  API1 <--> DB
  API2 <--> DB
  API1 -.->|"Async Commentary / Q&A / Moderation / Summary"| LLM
```

## Real-Time Delivery & Reconnect Replay Flow

```mermaid
sequenceDiagram
  participant C as Client
  participant WS as MatchWebSocketHub
  participant DB as StorageAdapter
  participant PS as Redis Pub/Sub

  C->>WS: Connect /ws?matchId=demo&since=lastSeq
  Note over WS: Set session.replaying = true, buffer incoming live events
  WS->>DB: getBallsSince(matchId, lastSeq) ORDER BY seq ASC
  DB-->>WS: Missed balls (all rows when since > 0; last 250 in cycle when since = 0)
  WS-->>C: Send missed { type: "ball", seq } in order
  PS-->>WS: Live ball arrives mid-replay (buffered)
  WS-->>C: Drain sorted buffer where seq > lastSentSeq (deduplicated)
  WS-->>C: Send { type: "replay_complete", lastSeq }
  Note over WS: Set session.replaying = false
  PS-->>WS: Subsequent live events (serialized once per broadcast)
  WS-->>C: Live { type: "ball" | "commentary" | "chat" | "leaderboard" | "innings_summary" }
```

## Data Model

Shared `StorageAdapter` interface backed by **PostgreSQL** (`DATABASE_URL`) in production and **SQLite** (WAL mode) in local development/tests:

- **`users`**: `id` (PK), `email` (UNIQUE), `name`, `role` (`'fan' | 'admin'`), `password_hash` (`scrypt`), `created_at`
- **`matches`**: `id` (PK), `title`, `short_title`, `format`, `series`, `venue`, `team_a`, `team_b`, `team_a_short`, `team_b_short`, `max_overs`, `status` (`'live' | 'innings_break' | 'completed' | 'upcoming'`), `current_innings`, `current_cycle`, `last_seq`, `result_text`, `scheduled_at`, `created_at`
- **`balls`**: `id` (PK), `match_id` (FK), `cycle`, `seq` (`UNIQUE(match_id, seq)`), `innings`, `over_num`, `ball_in_over`, `legal_ball_number`, `batting_team`, `bowling_team`, `striker`, `non_striker`, `bowler`, `runs_bat`, `runs_extra`, `total_runs`, `extra_type`, `is_legal`, `is_wicket`, `wicket_kind`, `dismissed_batter`, `shot_type`, `commentary`, `total_innings_runs`, `total_innings_wickets`, `overs_display`, `run_rate`, `created_at`
  - Indexed on `(match_id, seq)` for fast replay and `(match_id, cycle, innings, over_num)` for prediction locking & over scoring.
- **`predictions`**: `id` (PK), `match_id` (FK), `cycle`, `user_id` (FK), `user_name`, `innings`, `over_num`, `bucket` (`'0-5' | '6-10' | '11+'`), `points_awarded`, `actual_runs`, `actual_bucket`, `scored_at`, `created_at`
  - `UNIQUE(match_id, cycle, user_id, innings, over_num)` guarantees one prediction per fan per over.
- **`chat_messages`**: `id` (PK), `match_id` (FK), `user_id` (FK), `user_name`, `user_role`, `text`, `created_at`
- **`innings_summaries`**: `id` (PK), `match_id` (FK), `cycle`, `innings`, `batting_team`, `runs`, `wickets`, `overs`, `highlights_json`, `created_at`
- **`push_subscriptions`**: `id` (PK), `endpoint` (UNIQUE), `p256dh`, `auth`, `user_id`, `match_id`, `created_at`

## Key Design Decisions & Trade-Offs

| Decision | Trade-Off / Rationale |
| --- | --- |
| **Atomic `seq` assigned inside DB transaction (`FOR UPDATE` in Postgres / `tx` in SQLite)** | Guarantees gapless, strictly increasing sequence numbers per match under concurrent writes, at the cost of serializing ball appends per match (trivial for ~1 ball / 2.5s). |
| **Native `ws` + Redis Pub/Sub instead of Socket.IO** | Smaller payload overhead, exact control over `replaying` buffer/dedupe and single `JSON.stringify` per broadcast, easy horizontal fan-out across stateless nodes via `RedisPubSubBus`. |
| **Non-blocking async AI commentary & innings summaries** | Ball commit and WS fan-out never wait on external LLM latency or outages; commentary arrives shortly after as a separate `{ type: "commentary", seq }` frame. `AIProvider` also applies a 60s cooldown on HTTP `429`. |
| **Grounded AI with deterministic fallback + numeric post-check** | Pre-computed JSON stats + `temperature: 0` + word-boundary out-of-scope refusal + `areNumbersGrounded()` check prevents hallucinated statistics, even if an LLM drifts or is rate-limited. |
| **In-memory `scorecardCache` keyed by `(cycle, lastSeq, status, currentInnings)`** | Avoids recomputing the full scorecard from all balls on HTTP page-load/reconnect surges (the first bottleneck at 100k concurrent fans). |
| **In-memory sliding-window rate limiters** | Zero extra latency in single-node dev/free tier; trade-off is per-instance state — at multi-instance scale, limits move to Redis (`INCR` + `PEXPIRE` / Lua script). |
| **Transact-checked predictions (next unstarted over only)** | Re-checks `balls` for `over_num` inside the `createPrediction` transaction + `UNIQUE` constraint eliminates check-and-insert races between over start and prediction submission. |
| **Dual SQLite / PostgreSQL adapter** | Zero-dependency local development & fast in-memory Vitest runs, with identical contract on managed PostgreSQL in production. |

## What Breaks First at 100,000 Fans

1. **HTTP Scorecard Read Path**: Page-load or reconnect surges hitting `GET /api/matches` and `GET /api/matches/:id` would hammer the DB and CPU if recomputing scorecards on every request (mitigated via `scorecardCache`).
2. **WebSocket Replay & Serialization**: Connecting clients without a cursor (`since=0`) are capped to 250 current-cycle balls, and each live event is serialized once via `JSON.stringify` instead of per socket.
3. **Single-Node Socket Limits, DB Writes & Rate Limits**: Scaled out with multiple stateless WS nodes behind Nginx/LB using Redis Pub/Sub, Postgres read replicas + Redis stream/sorted-set cache for recent balls, and Redis-backed rate limiters.
