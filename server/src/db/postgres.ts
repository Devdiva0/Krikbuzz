import { Pool } from 'pg';
import crypto from 'node:crypto';
import {
  Ball,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  Match,
  NewBallInput,
  Prediction,
  PredictionBucket,
  PushSubscriptionRecord,
  StorageAdapter,
  User,
} from './types.js';
import { ConflictError, NotFoundError } from './errors.js';

export class PostgresStorage implements StorageAdapter {
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
  }

  async init(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('fan', 'admin')),
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        short_title TEXT NOT NULL,
        format TEXT NOT NULL,
        series TEXT,
        venue TEXT NOT NULL,
        team_a TEXT NOT NULL,
        team_b TEXT NOT NULL,
        team_a_short TEXT NOT NULL,
        team_b_short TEXT NOT NULL,
        max_overs INTEGER NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('live', 'innings_break', 'completed', 'upcoming')),
        current_innings INTEGER NOT NULL CHECK(current_innings IN (1, 2)),
        current_cycle INTEGER NOT NULL DEFAULT 1,
        last_seq INTEGER NOT NULL DEFAULT 0,
        result_text TEXT,
        scheduled_at TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS balls (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        cycle INTEGER NOT NULL,
        seq INTEGER NOT NULL,
        innings INTEGER NOT NULL CHECK(innings IN (1, 2)),
        over_num INTEGER NOT NULL,
        ball_in_over INTEGER NOT NULL,
        legal_ball_number INTEGER NOT NULL,
        batting_team TEXT NOT NULL,
        bowling_team TEXT NOT NULL,
        striker TEXT NOT NULL,
        non_striker TEXT NOT NULL,
        bowler TEXT NOT NULL,
        runs_bat INTEGER NOT NULL,
        runs_extra INTEGER NOT NULL,
        total_runs INTEGER NOT NULL,
        extra_type TEXT,
        is_legal BOOLEAN NOT NULL,
        is_wicket BOOLEAN NOT NULL,
        wicket_kind TEXT,
        dismissed_batter TEXT,
        shot_type TEXT,
        commentary TEXT,
        total_innings_runs INTEGER NOT NULL,
        total_innings_wickets INTEGER NOT NULL,
        overs_display TEXT NOT NULL,
        run_rate DOUBLE PRECISION NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(match_id, seq)
      );
      CREATE INDEX IF NOT EXISTS idx_pg_balls_match_seq ON balls(match_id, seq);
      CREATE INDEX IF NOT EXISTS idx_pg_balls_match_cycle_innings_over ON balls(match_id, cycle, innings, over_num);

      CREATE TABLE IF NOT EXISTS predictions (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        cycle INTEGER NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_name TEXT NOT NULL,
        innings INTEGER NOT NULL CHECK(innings IN (1, 2)),
        over_num INTEGER NOT NULL,
        bucket TEXT NOT NULL CHECK(bucket IN ('0-5', '6-10', '11+')),
        points_awarded INTEGER,
        actual_runs INTEGER,
        actual_bucket TEXT,
        scored_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(match_id, cycle, user_id, innings, over_num)
      );
      CREATE INDEX IF NOT EXISTS idx_pg_predictions_lookup ON predictions(match_id, cycle, innings, over_num);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_name TEXT NOT NULL,
        user_role TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_pg_chat_match_time ON chat_messages(match_id, created_at);

      CREATE TABLE IF NOT EXISTS innings_summaries (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        cycle INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        batting_team TEXT NOT NULL,
        runs INTEGER NOT NULL,
        wickets INTEGER NOT NULL,
        overs TEXT NOT NULL,
        highlights_json TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(match_id, cycle, innings)
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_id TEXT,
        match_id TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE matches ADD COLUMN IF NOT EXISTS series TEXT;
      ALTER TABLE matches ADD COLUMN IF NOT EXISTS scheduled_at TEXT;
      ALTER TABLE matches DROP CONSTRAINT IF EXISTS matches_status_check;
      ALTER TABLE matches ADD CONSTRAINT matches_status_check
        CHECK(status IN ('live', 'innings_break', 'completed', 'upcoming'));
    `);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async createUser(user: Omit<User, 'createdAt'>): Promise<User> {
    const normalizedEmail = user.email.toLowerCase().trim();
    try {
      const res = await this.pool.query(
        `INSERT INTO users (id, email, name, role, password_hash)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [user.id, normalizedEmail, user.name.trim(), user.role, user.passwordHash]
      );
      return this.mapUser(res.rows[0]);
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === '23505') {
        throw new ConflictError('An account with this email already exists');
      }
      throw err;
    }
  }

  async findUserByEmail(email: string): Promise<User | null> {
    const res = await this.pool.query(`SELECT * FROM users WHERE email = $1`, [
      email.toLowerCase().trim(),
    ]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async findUserById(id: string): Promise<User | null> {
    const res = await this.pool.query(`SELECT * FROM users WHERE id = $1`, [id]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async upsertMatch(match: Omit<Match, 'createdAt'>): Promise<Match> {
    await this.pool.query(
      `INSERT INTO matches (
        id, title, short_title, format, series, venue, team_a, team_b, team_a_short, team_b_short,
        max_overs, status, current_innings, current_cycle, last_seq, result_text, scheduled_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
      ON CONFLICT (id) DO NOTHING`,
      [
        match.id,
        match.title,
        match.shortTitle,
        match.format,
        match.series,
        match.venue,
        match.teamA,
        match.teamB,
        match.teamAShort,
        match.teamBShort,
        match.maxOvers,
        match.status,
        match.currentInnings,
        match.currentCycle,
        match.lastSeq,
        match.resultText,
        match.scheduledAt,
      ]
    );
    return (await this.getMatch(match.id))!;
  }

  async getMatches(): Promise<Match[]> {
    const res = await this.pool.query(`SELECT * FROM matches ORDER BY created_at ASC`);
    return res.rows.map((r) => this.mapMatch(r));
  }

  async getMatch(id: string): Promise<Match | null> {
    const res = await this.pool.query(`SELECT * FROM matches WHERE id = $1`, [id]);
    return res.rows[0] ? this.mapMatch(res.rows[0]) : null;
  }

  async updateMatchState(
    matchId: string,
    patch: Partial<Pick<Match, 'status' | 'currentInnings' | 'currentCycle' | 'resultText'>>
  ): Promise<Match> {
    const existing = await this.getMatch(matchId);
    if (!existing) throw new NotFoundError(`Match ${matchId} not found`);

    const res = await this.pool.query(
      `UPDATE matches SET status = $1, current_innings = $2, current_cycle = $3, result_text = $4
       WHERE id = $5 RETURNING *`,
      [
        patch.status ?? existing.status,
        patch.currentInnings ?? existing.currentInnings,
        patch.currentCycle ?? existing.currentCycle,
        patch.resultText !== undefined ? patch.resultText : existing.resultText,
        matchId,
      ]
    );
    return this.mapMatch(res.rows[0]);
  }

  async appendBall(input: NewBallInput): Promise<Ball> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const lockRes = await client.query(
        `SELECT last_seq FROM matches WHERE id = $1 FOR UPDATE`,
        [input.matchId]
      );
      if (lockRes.rowCount === 0) {
        throw new NotFoundError(`Match ${input.matchId} not found`);
      }
      const nextSeq = Number(lockRes.rows[0].last_seq) + 1;
      const id = crypto.randomUUID();

      await client.query(`UPDATE matches SET last_seq = $1 WHERE id = $2`, [nextSeq, input.matchId]);
      const insertRes = await client.query(
        `INSERT INTO balls (
          id, match_id, cycle, seq, innings, over_num, ball_in_over, legal_ball_number,
          batting_team, bowling_team, striker, non_striker, bowler,
          runs_bat, runs_extra, total_runs, extra_type, is_legal, is_wicket,
          wicket_kind, dismissed_batter, shot_type, commentary,
          total_innings_runs, total_innings_wickets, overs_display, run_rate
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27
        ) RETURNING *`,
        [
          id,
          input.matchId,
          input.cycle,
          nextSeq,
          input.innings,
          input.over,
          input.ballInOver,
          input.legalBallNumber,
          input.battingTeam,
          input.bowlingTeam,
          input.striker,
          input.nonStriker,
          input.bowler,
          input.runsBat,
          input.runsExtra,
          input.totalRuns,
          input.extraType,
          input.isLegal,
          input.isWicket,
          input.wicketKind,
          input.dismissedBatter,
          input.shotType,
          input.commentary,
          input.totalInningsRuns,
          input.totalInningsWickets,
          input.oversDisplay,
          input.runRate,
        ]
      );
      await client.query('COMMIT');
      return this.mapBall(insertRes.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getBallsSince(
    matchId: string,
    sinceSeq: number,
    options?: { cycle?: number; limit?: number }
  ): Promise<Ball[]> {
    const params: Array<string | number> = [matchId, sinceSeq];
    let cycleClause = '';
    if (options?.cycle !== undefined) {
      params.push(options.cycle);
      cycleClause = ` AND cycle = $${params.length}`;
    }
    let limitClause = '';
    if (options?.limit !== undefined) {
      params.push(options.limit);
      limitClause = ` LIMIT $${params.length}`;
    }
    const res = await this.pool.query(
      `SELECT * FROM (
        SELECT * FROM balls
        WHERE match_id = $1 AND seq > $2${cycleClause}
        ORDER BY seq DESC${limitClause}
      ) AS recent_balls ORDER BY seq ASC`,
      params
    );
    return res.rows.map((r) => this.mapBall(r));
  }

  async getBallsForCycle(matchId: string, cycle: number): Promise<Ball[]> {
    const res = await this.pool.query(
      `SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC`,
      [matchId, cycle]
    );
    return res.rows.map((r) => this.mapBall(r));
  }

  async deleteBallsBeforeCycle(matchId: string, cycle: number): Promise<void> {
    await this.pool.query('DELETE FROM balls WHERE match_id = $1 AND cycle < $2', [
      matchId,
      cycle,
    ]);
  }

  async updateBallCommentary(matchId: string, seq: number, commentary: string): Promise<void> {
    await this.pool.query(`UPDATE balls SET commentary = $1 WHERE match_id = $2 AND seq = $3`, [
      commentary,
      matchId,
      seq,
    ]);
  }

  async hasOverStarted(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number
  ): Promise<boolean> {
    const res = await this.pool.query(
      `SELECT 1 FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4 LIMIT 1`,
      [matchId, cycle, innings, over]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async createPrediction(input: {
    id: string;
    matchId: string;
    cycle: number;
    userId: string;
    userName: string;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }): Promise<Prediction> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT last_seq FROM matches WHERE id = $1 FOR UPDATE`, [input.matchId]);
      const started = await client.query(
        `SELECT 1 FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4 LIMIT 1`,
        [input.matchId, input.cycle, input.innings, input.over]
      );
      if ((started.rowCount ?? 0) > 0) {
        throw new ConflictError(
          `Over ${input.over} (Innings ${input.innings}) has already started; predictions are locked`
        );
      }

      const res = await client.query(
        `INSERT INTO predictions (id, match_id, cycle, user_id, user_name, innings, over_num, bucket)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [
          input.id,
          input.matchId,
          input.cycle,
          input.userId,
          input.userName,
          input.innings,
          input.over,
          input.bucket,
        ]
      );
      await client.query('COMMIT');
      return this.mapPrediction(res.rows[0]);
    } catch (err: unknown) {
      await client.query('ROLLBACK');
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === '23505') {
        throw new ConflictError(`You already predicted over ${input.over} in innings ${input.innings}`);
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async getPredictionsForUser(matchId: string, cycle: number, userId: string): Promise<Prediction[]> {
    const res = await this.pool.query(
      `SELECT * FROM predictions WHERE match_id = $1 AND cycle = $2 AND user_id = $3 ORDER BY innings DESC, over_num DESC`,
      [matchId, cycle, userId]
    );
    return res.rows.map((r) => this.mapPrediction(r));
  }

  async getPendingPredictionsForOver(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number
  ): Promise<Prediction[]> {
    const res = await this.pool.query(
      `SELECT * FROM predictions
       WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4 AND scored_at IS NULL`,
      [matchId, cycle, innings, over]
    );
    return res.rows.map((r) => this.mapPrediction(r));
  }

  async scorePrediction(
    predictionId: string,
    pointsAwarded: number,
    actualRuns: number,
    actualBucket: PredictionBucket
  ): Promise<void> {
    await this.pool.query(
      `UPDATE predictions SET points_awarded = $1, actual_runs = $2, actual_bucket = $3, scored_at = NOW()
       WHERE id = $4`,
      [pointsAwarded, actualRuns, actualBucket, predictionId]
    );
  }

  async getLeaderboard(matchId: string, cycle?: number): Promise<LeaderboardEntry[]> {
    const res =
      cycle !== undefined
        ? await this.pool.query(
            `SELECT user_id, MAX(user_name) as name,
               COALESCE(SUM(COALESCE(points_awarded, 0)), 0) as points,
               COUNT(*) as predictions_count,
               SUM(CASE WHEN points_awarded = 10 THEN 1 ELSE 0 END) as exact_hits,
               SUM(CASE WHEN points_awarded = 3 THEN 1 ELSE 0 END) as close_hits
             FROM predictions WHERE match_id = $1 AND cycle = $2
             GROUP BY user_id
             ORDER BY points DESC, exact_hits DESC, close_hits DESC, predictions_count ASC, name ASC`,
            [matchId, cycle]
          )
        : await this.pool.query(
            `SELECT user_id, MAX(user_name) as name,
               COALESCE(SUM(COALESCE(points_awarded, 0)), 0) as points,
               COUNT(*) as predictions_count,
               SUM(CASE WHEN points_awarded = 10 THEN 1 ELSE 0 END) as exact_hits,
               SUM(CASE WHEN points_awarded = 3 THEN 1 ELSE 0 END) as close_hits
             FROM predictions WHERE match_id = $1
             GROUP BY user_id
             ORDER BY points DESC, exact_hits DESC, close_hits DESC, predictions_count ASC, name ASC`,
            [matchId]
          );

    return res.rows.map((row, idx) => ({
      rank: idx + 1,
      userId: String(row.user_id),
      name: String(row.name),
      points: Number(row.points),
      predictionsCount: Number(row.predictions_count),
      exactHits: Number(row.exact_hits),
      closeHits: Number(row.close_hits),
    }));
  }

  async createChatMessage(msg: Omit<ChatMessage, 'createdAt'>): Promise<ChatMessage> {
    const res = await this.pool.query(
      `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [msg.id, msg.matchId, msg.userId, msg.userName, msg.userRole, msg.text]
    );
    const r = res.rows[0];
    return {
      id: String(r.id),
      matchId: String(r.match_id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      userRole: String(r.user_role) as ChatMessage['userRole'],
      text: String(r.text),
      createdAt: new Date(r.created_at).toISOString(),
    };
  }

  async getRecentChatMessages(matchId: string, limit = 50): Promise<ChatMessage[]> {
    const res = await this.pool.query(
      `SELECT * FROM (
         SELECT * FROM chat_messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT $2
       ) sub ORDER BY created_at ASC`,
      [matchId, limit]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      userRole: String(r.user_role) as ChatMessage['userRole'],
      text: String(r.text),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async saveInningsSummary(summary: Omit<InningsSummary, 'createdAt'>): Promise<InningsSummary> {
    const res = await this.pool.query(
      `INSERT INTO innings_summaries (
        id, match_id, cycle, innings, batting_team, runs, wickets, overs, highlights_json
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT(match_id, cycle, innings) DO UPDATE SET
        highlights_json = EXCLUDED.highlights_json,
        runs = EXCLUDED.runs,
        wickets = EXCLUDED.wickets,
        overs = EXCLUDED.overs
      RETURNING *`,
      [
        summary.id,
        summary.matchId,
        summary.cycle,
        summary.innings,
        summary.battingTeam,
        summary.runs,
        summary.wickets,
        summary.overs,
        JSON.stringify(summary.highlights),
      ]
    );
    return {
      ...summary,
      createdAt: new Date(res.rows[0].created_at).toISOString(),
    };
  }

  async getInningsSummaries(matchId: string, cycle?: number): Promise<InningsSummary[]> {
    const res =
      cycle !== undefined
        ? await this.pool.query(
            `SELECT * FROM innings_summaries WHERE match_id = $1 AND cycle = $2 ORDER BY innings ASC`,
            [matchId, cycle]
          )
        : await this.pool.query(
            `SELECT * FROM innings_summaries WHERE match_id = $1 ORDER BY cycle DESC, innings ASC`,
            [matchId]
          );
    return res.rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      cycle: Number(r.cycle),
      innings: Number(r.innings) as 1 | 2,
      battingTeam: String(r.batting_team),
      runs: Number(r.runs),
      wickets: Number(r.wickets),
      overs: String(r.overs),
      highlights: JSON.parse(String(r.highlights_json)) as string[],
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async savePushSubscription(sub: Omit<PushSubscriptionRecord, 'createdAt'>): Promise<void> {
    await this.pool.query(
      `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, user_id, match_id)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT(endpoint) DO UPDATE SET
         p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth,
         user_id = EXCLUDED.user_id,
         match_id = EXCLUDED.match_id`,
      [sub.id, sub.endpoint, sub.p256dh, sub.auth, sub.userId, sub.matchId]
    );
  }

  async getPushSubscriptions(matchId: string): Promise<PushSubscriptionRecord[]> {
    const res = await this.pool.query(`SELECT * FROM push_subscriptions WHERE match_id = $1`, [
      matchId,
    ]);
    return res.rows.map((r) => ({
      id: String(r.id),
      endpoint: String(r.endpoint),
      p256dh: String(r.p256dh),
      auth: String(r.auth),
      userId: r.user_id ? String(r.user_id) : null,
      matchId: String(r.match_id),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    await this.pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [endpoint]);
  }

  private mapUser(r: Record<string, unknown>): User {
    return {
      id: String(r.id),
      email: String(r.email),
      name: String(r.name),
      role: String(r.role) as User['role'],
      passwordHash: String(r.password_hash),
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }

  private mapMatch(r: Record<string, unknown>): Match {
    return {
      id: String(r.id),
      title: String(r.title),
      shortTitle: String(r.short_title),
      format: String(r.format),
      series: r.series ? String(r.series) : null,
      venue: String(r.venue),
      teamA: String(r.team_a),
      teamB: String(r.team_b),
      teamAShort: String(r.team_a_short),
      teamBShort: String(r.team_b_short),
      maxOvers: Number(r.max_overs),
      status: String(r.status) as Match['status'],
      currentInnings: Number(r.current_innings) as 1 | 2,
      currentCycle: Number(r.current_cycle),
      lastSeq: Number(r.last_seq),
      resultText: r.result_text ? String(r.result_text) : null,
      scheduledAt: r.scheduled_at ? String(r.scheduled_at) : null,
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }

  private mapBall(r: Record<string, unknown>): Ball {
    return {
      id: String(r.id),
      matchId: String(r.match_id),
      cycle: Number(r.cycle),
      seq: Number(r.seq),
      innings: Number(r.innings) as 1 | 2,
      over: Number(r.over_num),
      ballInOver: Number(r.ball_in_over),
      legalBallNumber: Number(r.legal_ball_number),
      battingTeam: String(r.batting_team),
      bowlingTeam: String(r.bowling_team),
      striker: String(r.striker),
      nonStriker: String(r.non_striker),
      bowler: String(r.bowler),
      runsBat: Number(r.runs_bat),
      runsExtra: Number(r.runs_extra),
      totalRuns: Number(r.total_runs),
      extraType: (r.extra_type ? String(r.extra_type) : null) as Ball['extraType'],
      isLegal: Boolean(r.is_legal),
      isWicket: Boolean(r.is_wicket),
      wicketKind: (r.wicket_kind ? String(r.wicket_kind) : null) as Ball['wicketKind'],
      dismissedBatter: r.dismissed_batter ? String(r.dismissed_batter) : null,
      shotType: r.shot_type ? String(r.shot_type) : null,
      commentary: r.commentary ? String(r.commentary) : null,
      totalInningsRuns: Number(r.total_innings_runs),
      totalInningsWickets: Number(r.total_innings_wickets),
      oversDisplay: String(r.overs_display),
      runRate: Number(r.run_rate),
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }

  private mapPrediction(r: Record<string, unknown>): Prediction {
    return {
      id: String(r.id),
      matchId: String(r.match_id),
      cycle: Number(r.cycle),
      userId: String(r.user_id),
      userName: String(r.user_name),
      innings: Number(r.innings) as 1 | 2,
      over: Number(r.over_num),
      bucket: String(r.bucket) as PredictionBucket,
      pointsAwarded: r.points_awarded !== null && r.points_awarded !== undefined ? Number(r.points_awarded) : null,
      actualRuns: r.actual_runs !== null && r.actual_runs !== undefined ? Number(r.actual_runs) : null,
      actualBucket: r.actual_bucket ? (String(r.actual_bucket) as PredictionBucket) : null,
      scoredAt: r.scored_at ? new Date(String(r.scored_at)).toISOString() : null,
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }
}
