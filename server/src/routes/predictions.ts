import crypto from 'node:crypto';
import { Router } from 'express';
import { PredictionBucket, StorageAdapter } from '../db/types.js';
import { AuthenticatedRequest, createAuthMiddleware } from '../auth/auth.js';
import { ConflictError, NotFoundError, ValidationError } from '../db/errors.js';

const VALID_BUCKETS = new Set<PredictionBucket>(['0-5', '6-10', '11+']);

export function createPredictionsRouter(db: StorageAdapter, jwtSecret: string): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(jwtSecret);

  router.get('/:id/predictions', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const match = await db.getMatch(req.params.id);
      if (!match) throw new NotFoundError(`Match ${req.params.id} not found`);

      const predictions = await db.getPredictionsForUser(
        match.id,
        match.currentCycle,
        req.user!.id
      );
      res.json({ predictions });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/predictions/me', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const match = await db.getMatch(req.params.id);
      if (!match) throw new NotFoundError(`Match ${req.params.id} not found`);

      const predictions = await db.getPredictionsForUser(
        match.id,
        match.currentCycle,
        req.user!.id
      );
      res.json({ predictions });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/predictions', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const match = await db.getMatch(req.params.id);
      if (!match) throw new NotFoundError(`Match ${req.params.id} not found`);

      const existingUser = await db.findUserById(req.user!.id);
      if (!existingUser) {
        res.status(401).json({
          error: 'Your session expired. Please sign in again to predict.',
        });
        return;
      }

      const { innings, over, bucket } = req.body ?? {};
      const parsedInnings = Number(innings);
      const parsedOver = Number(over);

      if (parsedInnings !== 1 && parsedInnings !== 2) {
        throw new ValidationError('innings must be 1 or 2');
      }
      if (
        !Number.isInteger(parsedOver) ||
        parsedOver < 1 ||
        parsedOver > match.maxOvers
      ) {
        throw new ValidationError(`over must be an integer between 1 and ${match.maxOvers}`);
      }
      if (typeof bucket !== 'string' || !VALID_BUCKETS.has(bucket as PredictionBucket)) {
        throw new ValidationError('bucket must be one of "0-5", "6-10", or "11+"');
      }

      if (match.status === 'completed') {
        throw new ConflictError('Match is already completed; predictions are closed');
      }
      if (match.status === 'upcoming') {
        throw new ConflictError('Match has not started yet; predictions open when play begins');
      }
      if (parsedInnings < match.currentInnings) {
        throw new ConflictError(`Innings ${parsedInnings} has already ended; predictions are locked`);
      }
      if (parsedInnings > match.currentInnings) {
        throw new ValidationError(
          `Innings ${parsedInnings} has not started yet; predictions are only open for Innings ${match.currentInnings}`
        );
      }
      if (parsedInnings === 1 && match.status === 'innings_break') {
        throw new ConflictError('Innings 1 has already ended; predictions are locked');
      }

      // O(1) indexed checks instead of loading all cycle balls
      const alreadyStarted = await db.hasOverStarted(
        match.id,
        match.currentCycle,
        parsedInnings as 1 | 2,
        parsedOver
      );
      if (alreadyStarted) {
        throw new ConflictError(
          `Over ${parsedOver} (Innings ${parsedInnings}) has already started; predictions are locked`
        );
      }

      if (parsedOver > 1) {
        const prevStarted = await db.hasOverStarted(
          match.id,
          match.currentCycle,
          parsedInnings as 1 | 2,
          parsedOver - 1
        );
        if (!prevStarted) {
          throw new ValidationError(
            `Predictions are only open for the next unstarted over (Over ${parsedOver} is too far ahead)`
          );
        }
      }

      const prediction = await db.createPrediction({
        id: crypto.randomUUID(),
        matchId: match.id,
        cycle: match.currentCycle,
        userId: req.user!.id,
        userName: req.user!.name,
        innings: parsedInnings as 1 | 2,
        over: parsedOver,
        bucket: bucket as PredictionBucket,
      });

      res.status(201).json({ prediction });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/leaderboard', async (req, res, next) => {
    try {
      const match = await db.getMatch(req.params.id);
      if (!match) throw new NotFoundError(`Match ${req.params.id} not found`);

      const leaderboard = await db.getLeaderboard(match.id, match.currentCycle);
      res.json({ leaderboard });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
