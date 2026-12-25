import { Router } from 'express';
import { StorageAdapter } from '../db/types.js';
import { AIProvider } from '../ai/provider.js';
import { answerMatchQuestion } from '../ai/ask.js';
import { NotFoundError, ValidationError } from '../db/errors.js';
import { SlidingWindowRateLimiter } from '../utils/rateLimiter.js';

export function createAskRouter(db: StorageAdapter, ai: AIProvider): Router {
  const router = Router();
  const askLimiter = new SlidingWindowRateLimiter(20, 60_000);

  router.post('/:id/ask', async (req, res, next) => {
    try {
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const rate = askLimiter.checkAndRecord(`ask:${ip}`);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        res.status(429).json({
          error: 'Too many Ask the Match questions. Please wait a moment.',
          retryAfterSec: rate.retryAfterSec,
        });
        return;
      }

      const match = await db.getMatch(req.params.id);
      if (!match) throw new NotFoundError(`Match ${req.params.id} not found`);

      const { question } = req.body ?? {};
      if (typeof question !== 'string' || question.trim().length === 0) {
        throw new ValidationError('question is required');
      }
      if (question.trim().length > 400) {
        throw new ValidationError('question must be 400 characters or fewer');
      }

      const [balls, leaderboard] = await Promise.all([
        db.getBallsForCycle(match.id, match.currentCycle),
        db.getLeaderboard(match.id, match.currentCycle),
      ]);

      const answer = await answerMatchQuestion(ai, match, balls, leaderboard, question.trim());
      res.json({ answer });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
