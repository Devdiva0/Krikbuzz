import crypto from 'node:crypto';
import { Router } from 'express';
import { StorageAdapter } from '../db/types.js';
import {
  AuthenticatedRequest,
  createAuthMiddleware,
  hashPassword,
  signAuthToken,
  toPublicUser,
  verifyPassword,
} from '../auth/auth.js';
import { ValidationError } from '../db/errors.js';
import { SlidingWindowRateLimiter } from '../utils/rateLimiter.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createAuthRouter(db: StorageAdapter, jwtSecret: string): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(jwtSecret);
  const signupLimiter = new SlidingWindowRateLimiter(100, 60_000);
  const failedLoginLimiter = new SlidingWindowRateLimiter(10, 5 * 60_000);

  router.post('/signup', async (req, res, next) => {
    try {
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const rate = signupLimiter.checkAndRecord(`signup:${ip}`);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        res.status(429).json({
          error: 'Too many signup attempts. Please try again shortly.',
          retryAfterSec: rate.retryAfterSec,
        });
        return;
      }

      const { email, password, name } = req.body ?? {};
      if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) {
        throw new ValidationError('A valid email address is required');
      }
      if (typeof password !== 'string' || password.length < 6) {
        throw new ValidationError('Password must be at least 6 characters');
      }
      if (typeof name !== 'string' || name.trim().length < 2) {
        throw new ValidationError('Name must be at least 2 characters');
      }

      const passwordHash = await hashPassword(password);
      // Role is always enforced server-side as 'fan' on public signup
      const user = await db.createUser({
        id: crypto.randomUUID(),
        email: email.trim().toLowerCase(),
        name: name.trim(),
        role: 'fan',
        passwordHash,
      });

      const publicUser = toPublicUser(user);
      const token = signAuthToken(publicUser, jwtSecret);
      res.status(201).json({ token, user: publicUser });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const { email, password } = req.body ?? {};
      if (typeof email !== 'string' || typeof password !== 'string') {
        throw new ValidationError('Email and password are required');
      }

      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const normalizedEmail = email.trim().toLowerCase();
      const loginKey = `login:${ip}:${normalizedEmail}`;

      const rate = failedLoginLimiter.check(loginKey);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        res.status(429).json({
          error: 'Too many failed login attempts. Please wait a few minutes.',
          retryAfterSec: rate.retryAfterSec,
        });
        return;
      }

      const user = await db.findUserByEmail(normalizedEmail);
      if (!user) {
        failedLoginLimiter.record(loginKey);
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      const valid = await verifyPassword(password, user.passwordHash);
      if (!valid) {
        failedLoginLimiter.record(loginKey);
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      failedLoginLimiter.clear(loginKey);
      const publicUser = toPublicUser(user);
      const token = signAuthToken(publicUser, jwtSecret);
      res.json({ token, user: publicUser });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  return router;
}
