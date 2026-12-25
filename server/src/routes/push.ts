import crypto from 'node:crypto';
import { Router } from 'express';
import { StorageAdapter } from '../db/types.js';
import { AuthenticatedRequest, createAuthMiddleware } from '../auth/auth.js';
import { WebPushService } from '../push/webpush.js';
import { ValidationError } from '../db/errors.js';

export function createPushRouter(
  db: StorageAdapter,
  pushService: WebPushService,
  jwtSecret: string
): Router {
  const router = Router();
  const { optionalAuth } = createAuthMiddleware(jwtSecret);

  router.get('/vapid-key', (_req, res) => {
    res.json({ publicKey: pushService.getPublicKey() });
  });

  router.post('/subscribe', optionalAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const { subscription, matchId } = req.body ?? {};
      if (
        !subscription ||
        typeof subscription.endpoint !== 'string' ||
        !subscription.keys ||
        typeof subscription.keys.p256dh !== 'string' ||
        typeof subscription.keys.auth !== 'string'
      ) {
        throw new ValidationError('Valid PushSubscription object is required');
      }

      await db.savePushSubscription({
        id: crypto.randomUUID(),
        endpoint: subscription.endpoint,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        userId: req.user?.id ?? null,
        matchId: typeof matchId === 'string' && matchId ? matchId : 'demo',
      });

      res.status(201).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
