import { Router } from 'express';
import { StorageAdapter } from '../db/types.js';
import { createAuthMiddleware } from '../auth/auth.js';
import { computeScorecard, MatchScorecard } from '../cricket/engine.js';
import { CustomBallOverride, MatchSimulator } from '../cricket/simulator.js';
import { NotFoundError, ValidationError } from '../db/errors.js';
import { toLegacyBall, toLegacyChatMessage, toLegacyMatchState } from '../legacy.js';

export interface CachedScorecardEntry {
  cycle: number;
  lastSeq: number;
  status: string;
  currentInnings: number;
  scorecard: MatchScorecard;
}

export function createMatchesRouter(
  db: StorageAdapter,
  simulator: MatchSimulator,
  jwtSecret: string,
  scorecardCache = new Map<string, CachedScorecardEntry>()
): Router {
  const router = Router();
  const { requireAdmin } = createAuthMiddleware(jwtSecret);

  const getScorecardCached = async (match: Awaited<ReturnType<StorageAdapter['getMatch']>>) => {
    if (!match) throw new NotFoundError('Match not found');
    const cached = scorecardCache.get(match.id);
    if (
      cached &&
      cached.cycle === match.currentCycle &&
      cached.lastSeq === match.lastSeq &&
      cached.status === match.status &&
      cached.currentInnings === match.currentInnings
    ) {
      return cached.scorecard;
    }
    const cycleBalls = await db.getBallsForCycle(match.id, match.currentCycle);
    const scorecard = computeScorecard(match, cycleBalls);
    scorecardCache.set(match.id, {
      cycle: match.currentCycle,
      lastSeq: match.lastSeq,
      status: match.status,
      currentInnings: match.currentInnings,
      scorecard,
    });
    return scorecard;
  };

  router.get('/', async (_req, res, next) => {
    try {
      const matches = await db.getMatches();
      const enriched = await Promise.all(
        matches.map(async (match) => ({
          ...match,
          teams: [match.teamA, match.teamB],
          oversPerInnings: match.maxOvers,
          cycle: match.currentCycle,
          scorecard: await getScorecardCached(match),
        }))
      );
      res.json({ matches: enriched });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const match = await db.getMatch(req.params.id);
      if (!match) throw new NotFoundError(`Match ${req.params.id} not found`);

      const [scorecard, recentChat, leaderboard, inningsSummaries] = await Promise.all([
        getScorecardCached(match),
        db.getRecentChatMessages(match.id, 50),
        db.getLeaderboard(match.id, match.currentCycle),
        db.getInningsSummaries(match.id, match.currentCycle),
      ]);

      if (req.query.balls === '1') {
        const balls = await db.getBallsForCycle(match.id, match.currentCycle);
        res.json({
          state: toLegacyMatchState(match, scorecard, balls),
          balls: balls.map(toLegacyBall),
          events: [],
          at: Date.now(),
          again: false,
          chat: recentChat.map(toLegacyChatMessage),
          summaries: inningsSummaries.map((s) => ({
            ...s,
            text: `${s.battingTeam} posted ${s.runs}/${s.wickets} in ${s.overs} overs.`,
            highlights: Array.isArray(s.highlights) ? s.highlights : [],
            source: 'ai',
          })),
        });
        return;
      }

      res.json({
        match,
        scorecard,
        recentChat,
        leaderboard,
        inningsSummaries,
        simulatorRunning: simulator.isRunning(),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/balls', async (req, res, next) => {
    try {
      const match = await db.getMatch(req.params.id);
      if (!match) throw new NotFoundError(`Match ${req.params.id} not found`);

      const rawSince = req.query.since;
      let since = 0;
      if (rawSince !== undefined) {
        const parsed = Number(rawSince);
        if (Number.isNaN(parsed) || parsed < 0) {
          throw new ValidationError('since query parameter must be a non-negative integer');
        }
        since = Math.floor(parsed);
      }

      const balls = await db.getBallsSince(match.id, since);
      res.json({ balls });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/simulate', requireAdmin, async (req, res, next) => {
    try {
      const match = await db.getMatch(req.params.id);
      if (!match) throw new NotFoundError(`Match ${req.params.id} not found`);

      const body = (req.body ?? {}) as {
        action?: 'ball' | 'start' | 'stop' | 'reset' | 'end';
        resultText?: string;
      } & CustomBallOverride;

      const action = body.action ?? 'ball';

      if (action === 'start') {
        const updated =
          match.status === 'completed' || match.status === 'upcoming'
            ? await simulator.resetMatchCycle(match.id)
            : match;
        simulator.start();
        res.json({ ok: true, simulatorRunning: true, match: updated });
        return;
      }
      if (action === 'stop') {
        simulator.stop();
        res.json({ ok: true, simulatorRunning: false, match });
        return;
      }
      if (action === 'end') {
        const updated = await simulator.endMatch(match.id, body.resultText);
        res.json({ ok: true, simulatorRunning: false, match: updated });
        return;
      }
      if (action === 'reset') {
        const updated = await simulator.resetMatchCycle(match.id);
        res.json({ ok: true, match: updated });
        return;
      }

      const override: CustomBallOverride | undefined =
        body.runsBat !== undefined ||
        body.extraType !== undefined ||
        body.isWicket !== undefined
          ? {
              runsBat: body.runsBat,
              extraType: body.extraType,
              runsExtra: body.runsExtra,
              isWicket: body.isWicket,
              wicketKind: body.wicketKind,
              shotType: body.shotType,
            }
          : undefined;

      const result = await simulator.stepMatch(match.id, override);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
