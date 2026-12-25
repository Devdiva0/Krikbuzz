import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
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

export class SqliteStorage implements StorageAdapter {
  private db!: Database.Database;

  constructor(private readonly dbPath: string) {}

  async init(): Promise<void> {
    if (this.dbPath !== ':memory:') {
      const dir = path.dirname(path.resolve(this.dbPath));
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new Database(this.dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('fan', 'admin')),
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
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
        created_at TEXT NOT NULL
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
        is_legal INTEGER NOT NULL,
        is_wicket INTEGER NOT NULL,
        wicket_kind TEXT,
        dismissed_batter TEXT,
        shot_type TEXT,
        commentary TEXT,
        total_innings_runs INTEGER NOT NULL,
        total_innings_wickets INTEGER NOT NULL,
        overs_display TEXT NOT NULL,
        run_rate REAL NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(match_id, seq)
      );
      CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
      CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_innings_over ON balls(match_id, cycle, innings, over_num);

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
        scored_at TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(match_id, cycle, user_id, innings, over_num)
      );
      CREATE INDEX IF NOT EXISTS idx_predictions_lookup ON predictions(match_id, cycle, innings, over_num);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_name TEXT NOT NULL,
        user_role TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chat_match_time ON chat_messages(match_id, created_at);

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
        created_at TEXT NOT NULL,
        UNIQUE(match_id, cycle, innings)
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_id TEXT,
        match_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    this.migrateMatchesTableIfNeeded();
  }

  private migrateMatchesTableIfNeeded(): void {
    const cols = this.db.prepare(`PRAGMA table_info(matches)`).all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    const tableDef = this.db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'matches'`)
      .get() as { sql?: string } | undefined;
    const hasUpcomingCheck = tableDef?.sql?.includes("'upcoming'") ?? false;

    if (colNames.has('series') && colNames.has('scheduled_at') && hasUpcomingCheck) {
      return;
    }

    const seriesExpr = colNames.has('series') ? 'series' : 'NULL';
    const scheduledAtExpr = colNames.has('scheduled_at') ? 'scheduled_at' : 'NULL';

    this.db.pragma('foreign_keys = OFF');
    const migrate = this.db.transaction(() => {
      this.db.exec(`
        CREATE TABLE matches_migrated (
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
          created_at TEXT NOT NULL
        );

        INSERT INTO matches_migrated (
          id, title, short_title, format, series, venue, team_a, team_b, team_a_short, team_b_short,
          max_overs, status, current_innings, current_cycle, last_seq, result_text, scheduled_at, created_at
        )
        SELECT
          id, title, short_title, format, ${seriesExpr}, venue, team_a, team_b, team_a_short, team_b_short,
          max_overs, status, current_innings, current_cycle, last_seq, result_text, ${scheduledAtExpr}, created_at
        FROM matches;

        DROP TABLE matches;
        ALTER TABLE matches_migrated RENAME TO matches;
      `);
    });
    try {
      migrate();
    } finally {
      this.db.pragma('foreign_keys = ON');
    }
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
    }
  }

  async createUser(user: Omit<User, 'createdAt'>): Promise<User> {
    const createdAt = new Date().toISOString();
    const normalizedEmail = user.email.toLowerCase().trim();
    try {
      this.db
        .prepare(
          `INSERT INTO users (id, email, name, role, password_hash, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(user.id, normalizedEmail, user.name.trim(), user.role, user.passwordHash, createdAt);
    } catch (err: unknown) {
      if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
        throw new ConflictError('An account with this email already exists');
      }
      throw err;
    }
    return {
      id: user.id,
      email: normalizedEmail,
      name: user.name.trim(),
      role: user.role,
      passwordHash: user.passwordHash,
      createdAt,
    };
  }

  async findUserByEmail(email: string): Promise<User | null> {
    const row = this.db
      .prepare(`SELECT * FROM users WHERE email = ?`)
      .get(email.toLowerCase().trim()) as Record<string, unknown> | undefined;
    return row ? this.mapUser(row) : null;
  }

  async findUserById(id: string): Promise<User | null> {
    const row = this.db
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapUser(row) : null;
  }

  async upsertMatch(match: Omit<Match, 'createdAt'>): Promise<Match> {
    const existing = await this.getMatch(match.id);
    if (existing) {
      return existing;
    }
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO matches (
          id, title, short_title, format, series, venue, team_a, team_b, team_a_short, team_b_short,
          max_overs, status, current_innings, current_cycle, last_seq, result_text, scheduled_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
        createdAt
      );
    return (await this.getMatch(match.id))!;
  }

  async getMatches(): Promise<Match[]> {
    const rows = this.db
      .prepare(`SELECT * FROM matches ORDER BY created_at ASC`)
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapMatch(r));
  }

  async getMatch(id: string): Promise<Match | null> {
    const row = this.db
      .prepare(`SELECT * FROM matches WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapMatch(row) : null;
  }

  async updateMatchState(
    matchId: string,
    patch: Partial<Pick<Match, 'status' | 'currentInnings' | 'currentCycle' | 'resultText'>>
  ): Promise<Match> {
    const existing = await this.getMatch(matchId);
    if (!existing) throw new NotFoundError(`Match ${matchId} not found`);

    const nextStatus = patch.status ?? existing.status;
    const nextInnings = patch.currentInnings ?? existing.currentInnings;
    const nextCycle = patch.currentCycle ?? existing.currentCycle;
    const nextResult = patch.resultText !== undefined ? patch.resultText : existing.resultText;

    this.db
      .prepare(
        `UPDATE matches SET status = ?, current_innings = ?, current_cycle = ?, result_text = ? WHERE id = ?`
      )
      .run(nextStatus, nextInnings, nextCycle, nextResult, matchId);

    return (await this.getMatch(matchId))!;
  }

  async appendBall(input: NewBallInput): Promise<Ball> {
    const tx = this.db.transaction((): Ball => {
      const matchRow = this.db
        .prepare(`SELECT last_seq FROM matches WHERE id = ?`)
        .get(input.matchId) as { last_seq: number } | undefined;
      if (!matchRow) {
        throw new NotFoundError(`Match ${input.matchId} not found`);
      }

      const nextSeq = matchRow.last_seq + 1;
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();

      this.db
        .prepare(`UPDATE matches SET last_seq = ? WHERE id = ?`)
        .run(nextSeq, input.matchId);

      this.db
        .prepare(
          `INSERT INTO balls (
            id, match_id, cycle, seq, innings, over_num, ball_in_over, legal_ball_number,
            batting_team, bowling_team, striker, non_striker, bowler,
            runs_bat, runs_extra, total_runs, extra_type, is_legal, is_wicket,
            wicket_kind, dismissed_batter, shot_type, commentary,
            total_innings_runs, total_innings_wickets, overs_display, run_rate, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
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
          input.isLegal ? 1 : 0,
          input.isWicket ? 1 : 0,
          input.wicketKind,
          input.dismissedBatter,
          input.shotType,
          input.commentary,
          input.totalInningsRuns,
          input.totalInningsWickets,
          input.oversDisplay,
          input.runRate,
          createdAt
        );

      return {
        ...input,
        id,
        seq: nextSeq,
        createdAt,
      };
    });

    return tx();
  }

  async getBallsSince(
    matchId: string,
    sinceSeq: number,
    options?: { cycle?: number; limit?: number }
  ): Promise<Ball[]> {
    const cycleClause = options?.cycle !== undefined ? ' AND cycle = ?' : '';
    const limitClause = options?.limit !== undefined ? ' LIMIT ?' : '';
    const params: Array<string | number> = [matchId, sinceSeq];
    if (options?.cycle !== undefined) params.push(options.cycle);
    if (options?.limit !== undefined) params.push(options.limit);
    const rows = this.db
      .prepare(
        `SELECT * FROM (
          SELECT * FROM balls
          WHERE match_id = ? AND seq > ?${cycleClause}
          ORDER BY seq DESC${limitClause}
        ) ORDER BY seq ASC`
      )
      .all(...params) as Record<string, unknown>[];
    return rows.map((r) => this.mapBall(r));
  }

  async getBallsForCycle(matchId: string, cycle: number): Promise<Ball[]> {
    const rows = this.db
      .prepare(`SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC`)
      .all(matchId, cycle) as Record<string, unknown>[];
    return rows.map((r) => this.mapBall(r));
  }

  async deleteBallsBeforeCycle(matchId: string, cycle: number): Promise<void> {
    this.db.prepare('DELETE FROM balls WHERE match_id = ? AND cycle < ?').run(matchId, cycle);
  }

  async updateBallCommentary(matchId: string, seq: number, commentary: string): Promise<void> {
    this.db
      .prepare(`UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?`)
      .run(commentary, matchId, seq);
  }

  async hasOverStarted(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number
  ): Promise<boolean> {
    const row = this.db
      .prepare(
        `SELECT 1 FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? LIMIT 1`
      )
      .get(matchId, cycle, innings, over);
    return Boolean(row);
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
    const createdAt = new Date().toISOString();
    const tx = this.db.transaction(() => {
      const started = this.db
        .prepare(
          `SELECT 1 FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? LIMIT 1`
        )
        .get(input.matchId, input.cycle, input.innings, input.over);
      if (started) {
        throw new ConflictError(
          `Over ${input.over} (Innings ${input.innings}) has already started; predictions are locked`
        );
      }

      try {
        this.db
          .prepare(
            `INSERT INTO predictions (
              id, match_id, cycle, user_id, user_name, innings, over_num, bucket, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            input.id,
            input.matchId,
            input.cycle,
            input.userId,
            input.userName,
            input.innings,
            input.over,
            input.bucket,
            createdAt
          );
      } catch (err: unknown) {
        if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
          throw new ConflictError(
            `You already predicted over ${input.over} in innings ${input.innings}`
          );
        }
        throw err;
      }
    });
    tx();

    return {
      ...input,
      pointsAwarded: null,
      actualRuns: null,
      actualBucket: null,
      scoredAt: null,
      createdAt,
    };
  }

  async getPredictionsForUser(matchId: string, cycle: number, userId: string): Promise<Prediction[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM predictions WHERE match_id = ? AND cycle = ? AND user_id = ? ORDER BY innings DESC, over_num DESC`
      )
      .all(matchId, cycle, userId) as Record<string, unknown>[];
    return rows.map((r) => this.mapPrediction(r));
  }

  async getPendingPredictionsForOver(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number
  ): Promise<Prediction[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM predictions
         WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? AND scored_at IS NULL`
      )
      .all(matchId, cycle, innings, over) as Record<string, unknown>[];
    return rows.map((r) => this.mapPrediction(r));
  }

  async scorePrediction(
    predictionId: string,
    pointsAwarded: number,
    actualRuns: number,
    actualBucket: PredictionBucket
  ): Promise<void> {
    const scoredAt = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE predictions
         SET points_awarded = ?, actual_runs = ?, actual_bucket = ?, scored_at = ?
         WHERE id = ?`
      )
      .run(pointsAwarded, actualRuns, actualBucket, scoredAt, predictionId);
  }

  async getLeaderboard(matchId: string, cycle?: number): Promise<LeaderboardEntry[]> {
    const query =
      cycle !== undefined
        ? `SELECT user_id, MAX(user_name) as name,
             COALESCE(SUM(COALESCE(points_awarded, 0)), 0) as points,
             COUNT(*) as predictions_count,
             SUM(CASE WHEN points_awarded = 10 THEN 1 ELSE 0 END) as exact_hits,
             SUM(CASE WHEN points_awarded = 3 THEN 1 ELSE 0 END) as close_hits
           FROM predictions
           WHERE match_id = ? AND cycle = ?
           GROUP BY user_id
           ORDER BY points DESC, exact_hits DESC, close_hits DESC, predictions_count ASC, name ASC`
        : `SELECT user_id, MAX(user_name) as name,
             COALESCE(SUM(COALESCE(points_awarded, 0)), 0) as points,
             COUNT(*) as predictions_count,
             SUM(CASE WHEN points_awarded = 10 THEN 1 ELSE 0 END) as exact_hits,
             SUM(CASE WHEN points_awarded = 3 THEN 1 ELSE 0 END) as close_hits
           FROM predictions
           WHERE match_id = ?
           GROUP BY user_id
           ORDER BY points DESC, exact_hits DESC, close_hits DESC, predictions_count ASC, name ASC`;

    const rows = (
      cycle !== undefined
        ? this.db.prepare(query).all(matchId, cycle)
        : this.db.prepare(query).all(matchId)
    ) as Record<string, unknown>[];

    return rows.map((row, idx) => ({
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
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(msg.id, msg.matchId, msg.userId, msg.userName, msg.userRole, msg.text, createdAt);
    return { ...msg, createdAt };
  }

  async getRecentChatMessages(matchId: string, limit = 50): Promise<ChatMessage[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT * FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT ?
         ) sub ORDER BY created_at ASC`
      )
      .all(matchId, limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      userRole: String(r.user_role) as ChatMessage['userRole'],
      text: String(r.text),
      createdAt: String(r.created_at),
    }));
  }

  async saveInningsSummary(summary: Omit<InningsSummary, 'createdAt'>): Promise<InningsSummary> {
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO innings_summaries (
          id, match_id, cycle, innings, batting_team, runs, wickets, overs, highlights_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(match_id, cycle, innings) DO UPDATE SET
          highlights_json = excluded.highlights_json,
          runs = excluded.runs,
          wickets = excluded.wickets,
          overs = excluded.overs`
      )
      .run(
        summary.id,
        summary.matchId,
        summary.cycle,
        summary.innings,
        summary.battingTeam,
        summary.runs,
        summary.wickets,
        summary.overs,
        JSON.stringify(summary.highlights),
        createdAt
      );
    return { ...summary, createdAt };
  }

  async getInningsSummaries(matchId: string, cycle?: number): Promise<InningsSummary[]> {
    const rows = (
      cycle !== undefined
        ? this.db
            .prepare(
              `SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC`
            )
            .all(matchId, cycle)
        : this.db
            .prepare(`SELECT * FROM innings_summaries WHERE match_id = ? ORDER BY cycle DESC, innings ASC`)
            .all(matchId)
    ) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      cycle: Number(r.cycle),
      innings: Number(r.innings) as 1 | 2,
      battingTeam: String(r.batting_team),
      runs: Number(r.runs),
      wickets: Number(r.wickets),
      overs: String(r.overs),
      highlights: JSON.parse(String(r.highlights_json)) as string[],
      createdAt: String(r.created_at),
    }));
  }

  async savePushSubscription(sub: Omit<PushSubscriptionRecord, 'createdAt'>): Promise<void> {
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, user_id, match_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           user_id = excluded.user_id,
           match_id = excluded.match_id`
      )
      .run(sub.id, sub.endpoint, sub.p256dh, sub.auth, sub.userId, sub.matchId, createdAt);
  }

  async getPushSubscriptions(matchId: string): Promise<PushSubscriptionRecord[]> {
    const rows = this.db
      .prepare(`SELECT * FROM push_subscriptions WHERE match_id = ?`)
      .all(matchId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      endpoint: String(r.endpoint),
      p256dh: String(r.p256dh),
      auth: String(r.auth),
      userId: r.user_id ? String(r.user_id) : null,
      matchId: String(r.match_id),
      createdAt: String(r.created_at),
    }));
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    this.db.prepare(`DELETE FROM push_subscriptions WHERE endpoint = ?`).run(endpoint);
  }

  private mapUser(r: Record<string, unknown>): User {
    return {
      id: String(r.id),
      email: String(r.email),
      name: String(r.name),
      role: String(r.role) as User['role'],
      passwordHash: String(r.password_hash),
      createdAt: String(r.created_at),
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
      createdAt: String(r.created_at),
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
      createdAt: String(r.created_at),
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
      scoredAt: r.scored_at ? String(r.scored_at) : null,
      createdAt: String(r.created_at),
    };
  }
}
