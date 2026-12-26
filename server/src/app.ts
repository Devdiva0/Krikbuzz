import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { AIProvider } from './ai/provider.js';
import { generateBallCommentary } from './ai/commentary.js';
import { generateInningsSummary } from './ai/summary.js';
import { hashPassword } from './auth/auth.js';
import { Config, getConfig } from './config.js';
import { MatchSimulator } from './cricket/simulator.js';
import { createStorage } from './db/index.js';
import { AppError, ConflictError } from './db/errors.js';
import { Ball, Match, StorageAdapter } from './db/types.js';
import { WebPushService } from './push/webpush.js';
import { toLegacyBall } from './legacy.js';
import { createPubSubBus, PubSubBus } from './pubsub/bus.js';
import { createAskRouter } from './routes/ask.js';
import { createAuthRouter } from './routes/auth.js';
import { createChatRouter } from './routes/chat.js';
import { createMatchesRouter } from './routes/matches.js';
import { createPredictionsRouter } from './routes/predictions.js';
import { createPushRouter } from './routes/push.js';
import { MatchWebSocketHub } from './ws/hub.js';

export interface ServerInstanceOptions {
  config?: Partial<Config>;
  sqlitePath?: string;
  sharedPubSubEmitter?: EventEmitter;
  startSimulator?: boolean;
}

export interface KrikbuzzRuntime {
  app: express.Express;
  server: http.Server;
  db: StorageAdapter;
  pubsub: PubSubBus;
  hub: MatchWebSocketHub;
  simulator: MatchSimulator;
  ai: AIProvider;
  config: Config;
  startListening: (port?: number) => Promise<number>;
  shutdown: () => Promise<void>;
}

export async function createKrikbuzzRuntime(
  options: ServerInstanceOptions = {}
): Promise<KrikbuzzRuntime> {
  const baseConfig = getConfig();
  const config: Config = {
    ...baseConfig,
    ...options.config,
    sqlitePath: options.sqlitePath ?? options.config?.sqlitePath ?? baseConfig.sqlitePath,
  };

  const db = createStorage({
    databaseUrl: config.databaseUrl,
    sqlitePath: config.sqlitePath,
  });
  await db.init();

  // Seed default admin user idempotently (safe if 2+ instances boot simultaneously)
  const existingAdmin = await db.findUserByEmail(config.adminEmail);
  if (!existingAdmin) {
    try {
      await db.createUser({
        id: crypto.randomUUID(),
        email: config.adminEmail,
        name: config.adminName,
        role: 'admin',
        passwordHash: await hashPassword(config.adminPassword),
      });
    } catch (err) {
      if (!(err instanceof ConflictError)) {
        throw err;
      }
    }
  }

  const pubsub = createPubSubBus(config.redisUrl, options.sharedPubSubEmitter);
  const ai = new AIProvider(config);
  const dataDir =
    config.sqlitePath !== ':memory:' ? path.dirname(path.resolve(config.sqlitePath)) : undefined;
  const pushService = new WebPushService(db, dataDir);

  const app = express();
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));
  app.use(cors());
  app.use(express.json({ limit: '256kb' }));

  const server = http.createServer(app);
  const hub = new MatchWebSocketHub(server, db, pubsub);

  const pendingBackgroundTasks = new Set<Promise<void>>();
  const trackTask = (p: Promise<void>): void => {
    pendingBackgroundTasks.add(p);
    void p.finally(() => pendingBackgroundTasks.delete(p));
  };

  const simulator = new MatchSimulator(
    db,
    {
      onBallCommitted: (ball: Ball) => {
        // 1. Immediately fan out the ball without waiting for AI commentary
        trackTask(
          hub.publish(ball.matchId, { type: 'ball', ...toLegacyBall(ball) }).catch((err) => {
            console.error('[ws] publish ball failed:', err);
          })
        );

        // 2. Dispatch wicket push notification asynchronously if wicket fell
        if (ball.isWicket) {
          trackTask(
            pushService.notifyWicket(ball).catch((err) => {
              console.error('[push] wicket notification failed:', err);
            })
          );
        }

        // 3. Generate grounded 1-line AI commentary asynchronously (never blocking live feed)
        trackTask(
          (async () => {
            try {
              const commentary = await generateBallCommentary(ai, ball);
              await db.updateBallCommentary(ball.matchId, ball.seq, commentary);
              await hub.publish(ball.matchId, {
                type: 'commentary',
                matchId: ball.matchId,
                seq: ball.seq,
                commentary,
                text: commentary,
                source: null,
              });
            } catch (err) {
              console.error('[ai] commentary failed:', err);
            }
          })()
        );
      },
      onLeaderboardUpdated: (matchId, leaderboard, scoredOver) => {
        trackTask(
          hub
            .publish(matchId, {
              type: 'leaderboard',
              matchId,
              leaderboard,
              scoredOver,
            })
            .catch(() => {})
        );
      },
      onInningsEnded: async (match, innings, battingTeam, runs, wickets, overs, balls) => {
        const task = (async () => {
          try {
            const summaryInput = await generateInningsSummary(
              ai,
              match,
              innings,
              battingTeam,
              runs,
              wickets,
              overs,
              balls
            );
            const saved = await db.saveInningsSummary(summaryInput);
            const summaryText = `${saved.battingTeam} posted ${saved.runs}/${saved.wickets} in ${saved.overs} overs.`;
            await hub.publish(match.id, {
              type: 'innings_summary',
              matchId: match.id,
              cycle: saved.cycle,
              innings: saved.innings,
              text: summaryText,
              highlights: saved.highlights,
              source: 'ai',
              summary: saved,
            });
            return saved;
          } catch (err) {
            console.error('[ai] innings summary failed:', err);
            return null;
          }
        })();
        trackTask(task.then(() => undefined));
        return task;
      },
      onMatchStateChanged: (match: Match) => {
        trackTask(
          hub
            .publish(match.id, {
              type: 'match_state',
              matchId: match.id,
              match,
            })
            .catch(() => {})
        );
      },
    },
    config.simulatorIntervalMs
  );

  await simulator.ensureDemoMatch();

  // API routes
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      pubsub: pubsub.mode,
      aiProvider: ai.getProviderName(),
      wsClients: hub.getConnectedCount(),
    });
  });

  app.use('/api/auth', createAuthRouter(db, config.jwtSecret));
  app.use('/api/matches', createMatchesRouter(db, simulator, config.jwtSecret));
  app.use('/api/matches', createPredictionsRouter(db, config.jwtSecret));
  app.use('/api/matches', createChatRouter(db, ai, hub, config.jwtSecret));
  app.use('/api/matches', createAskRouter(db, ai));
  app.use('/api/push', createPushRouter(db, pushService, config.jwtSecret));

  // Serve built client static assets in production
  const clientDistDir = path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  // Error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
      return;
    }
    console.error('[api] unhandled error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  const shouldStartSim = options.startSimulator ?? config.simulatorEnabled;
  if (shouldStartSim) {
    simulator.start();
  }

  return {
    app,
    server,
    db,
    pubsub,
    hub,
    simulator,
    ai,
    config,
    startListening: (port = config.port) =>
      new Promise<number>((resolve) => {
        server.listen(port, () => {
          const addr = server.address();
          const boundPort = typeof addr === 'object' && addr ? addr.port : port;
          resolve(boundPort);
        });
      }),
    shutdown: async () => {
      simulator.stop();
      await Promise.allSettled(Array.from(pendingBackgroundTasks));
      await hub.close();
      await new Promise<void>((resolve) => {
        if (server.listening) {
          server.close(() => resolve());
        } else {
          resolve();
        }
      });
      await pubsub.close();
      await db.close();
    },
  };
}
