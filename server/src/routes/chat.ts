import crypto from 'node:crypto';
import { Router } from 'express';
import { StorageAdapter } from '../db/types.js';
import { AuthenticatedRequest, createAuthMiddleware } from '../auth/auth.js';
import { AIProvider } from '../ai/provider.js';
import { moderateChatMessage } from '../ai/moderation.js';
import { MatchWebSocketHub } from '../ws/hub.js';
import { NotFoundError, ValidationError } from '../db/errors.js';
import { SlidingWindowRateLimiter } from '../utils/rateLimiter.js';
import { toLegacyChatMessage } from '../legacy.js';

export { SlidingWindowRateLimiter };

export function createChatRouter(
  db: StorageAdapter,
  ai: AIProvider,
  hub: MatchWebSocketHub,
  jwtSecret: string
): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(jwtSecret);
  const limiter = new SlidingWindowRateLimiter(5, 10_000);

  router.get('/:id/chat', async (req, res, next) => {
    try {
      const match = await db.getMatch(req.params.id);
      if (!match) throw new NotFoundError(`Match ${req.params.id} not found`);

      const messages = await db.getRecentChatMessages(match.id, 50);
      res.json({ messages: messages.map(toLegacyChatMessage) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/chat', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const match = await db.getMatch(req.params.id);
      if (!match) throw new NotFoundError(`Match ${req.params.id} not found`);

      const existingUser = await db.findUserById(req.user!.id);
      if (!existingUser) {
        res.status(401).json({
          error: 'Your session expired. Please sign in again to chat.',
        });
        return;
      }

      const { text } = req.body ?? {};
      if (typeof text !== 'string' || text.trim().length === 0) {
        throw new ValidationError('Chat message text is required');
      }
      if (text.trim().length > 500) {
        throw new ValidationError('Chat message must be 500 characters or fewer');
      }

      const rate = limiter.checkAndRecord(`${existingUser.id}:${match.id}`);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        res.status(429).json({
          error: 'Rate limit exceeded: maximum 5 messages per 10 seconds',
          retryAfterSec: rate.retryAfterSec,
        });
        return;
      }

      const moderation = await moderateChatMessage(ai, text);
      if (!moderation.allowed) {
        res.status(422).json({
          error: 'Message blocked by AI moderation',
          reason: moderation.reason || 'Abusive or inappropriate content detected',
        });
        return;
      }

      const message = await db.createChatMessage({
        id: crypto.randomUUID(),
        matchId: match.id,
        userId: existingUser.id,
        userName: existingUser.name,
        userRole: existingUser.role,
        text: text.trim(),
      });

      const legacyMessage = toLegacyChatMessage(message);

      try {
        await hub.publish(match.id, {
          type: 'chat',
          matchId: match.id,
          message: legacyMessage,
        });
      } catch (pubErr) {
        console.error('[ws] publish chat failed:', pubErr);
      }

      res.status(201).json({ message: legacyMessage });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
