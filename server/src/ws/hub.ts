import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { StorageAdapter } from '../db/types.js';
import { LegacyBall, toLegacyBall } from '../legacy.js';
import { PubSubBus } from '../pubsub/bus.js';

export type MatchWsEvent =
  | ({ type: 'ball' } & LegacyBall)
  | {
      type: 'commentary';
      matchId: string;
      seq: number;
      commentary: string;
      text?: string;
      source?: string | null;
    }
  | { type: 'chat'; matchId: string; message: unknown }
  | { type: 'leaderboard'; matchId: string; leaderboard: unknown; scoredOver: unknown }
  | {
      type: 'innings_summary';
      matchId: string;
      summary: unknown;
      cycle?: number;
      innings?: 1 | 2;
      text?: string;
      highlights?: string[];
      source?: string;
    }
  | { type: 'match_state'; matchId: string; match: unknown };

interface ClientSession {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  lastSentSeq: number;
  buffer: MatchWsEvent[];
  isAlive: boolean;
}

const CHANNEL_PREFIX = 'krikbuzz:match:';

export class MatchWebSocketHub {
  private wss: WebSocketServer;
  private clientsByMatch = new Map<string, Set<ClientSession>>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor(
    server: http.Server,
    private readonly db: StorageAdapter,
    private readonly pubsub: PubSubBus
  ) {
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req, socket, head) => {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      if (reqUrl.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    });

    this.wss.on('connection', (ws, req) => {
      void this.handleConnection(ws, req);
    });

    void this.pubsub.subscribe(CHANNEL_PREFIX, (channel, raw) => {
      const matchId = channel.slice(CHANNEL_PREFIX.length);
      try {
        const event = JSON.parse(raw) as MatchWsEvent;
        this.dispatchToLocalClients(matchId, event);
      } catch {
        // Ignore malformed pub/sub message
      }
    });

    this.heartbeatTimer = setInterval(() => {
      for (const set of this.clientsByMatch.values()) {
        for (const client of set) {
          if (!client.isAlive) {
            client.ws.terminate();
            continue;
          }
          client.isAlive = false;
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.ping();
          }
        }
      }
    }, 25000);
    this.heartbeatTimer.unref?.();
  }

  async publish(matchId: string, event: MatchWsEvent): Promise<void> {
    await this.pubsub.publish(`${CHANNEL_PREFIX}${matchId}`, event);
  }

  getConnectedCount(matchId?: string): number {
    if (matchId) {
      return this.clientsByMatch.get(matchId)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.clientsByMatch.values()) {
      total += set.size;
    }
    return total;
  }

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const set of this.clientsByMatch.values()) {
      for (const client of set) {
        client.ws.close(1001, 'Server shutting down');
      }
    }
    this.clientsByMatch.clear();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }

  private async handleConnection(ws: WebSocket, req: http.IncomingMessage): Promise<void> {
    const reqUrl = new URL(req.url || '/ws', 'http://localhost');
    const matchId = reqUrl.searchParams.get('matchId') || 'demo';
    const sinceParam = reqUrl.searchParams.get('since');
    const sinceSeq = sinceParam !== null && !Number.isNaN(Number(sinceParam))
      ? Math.max(0, Math.floor(Number(sinceParam)))
      : 0;

    const match = await this.db.getMatch(matchId);
    if (!match) {
      ws.close(1008, `Unknown matchId: ${matchId}`);
      return;
    }

    const session: ClientSession = {
      ws,
      matchId,
      replaying: true,
      lastSentSeq: sinceSeq,
      buffer: [],
      isAlive: true,
    };

    let set = this.clientsByMatch.get(matchId);
    if (!set) {
      set = new Set();
      this.clientsByMatch.set(matchId, set);
    }
    set.add(session);

    ws.on('pong', () => {
      session.isAlive = true;
    });

    ws.on('close', () => {
      const matchSet = this.clientsByMatch.get(matchId);
      if (matchSet) {
        matchSet.delete(session);
        if (matchSet.size === 0) {
          this.clientsByMatch.delete(matchId);
        }
      }
    });

    ws.on('error', () => {
      ws.terminate();
    });

    try {
      // Step 1: Replay missed balls strictly in seq order.
      // When sinceSeq > 0 (reconnecting client), send EVERY missed ball with no cap so zero balls are dropped.
      // When sinceSeq === 0 (initial connect without cursor), cap to the current cycle (last 250 balls).
      const INITIAL_REPLAY_CAP = 250;
      const rawMissed = await this.db.getBallsSince(
        matchId,
        sinceSeq,
        sinceSeq === 0
          ? { cycle: match.currentCycle, limit: INITIAL_REPLAY_CAP }
          : undefined
      );
      const missedBalls = rawMissed;
      for (const ball of missedBalls) {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ball.seq > session.lastSentSeq) {
          this.sendRaw(ws, JSON.stringify({ type: 'ball', ...toLegacyBall(ball) }));
          session.lastSentSeq = ball.seq;
        }
      }

      // Step 2: Drain any live events that arrived while DB query was in flight
      // Sort buffered ball events by seq ASC and deduplicate
      const ballBuffer = session.buffer
        .filter((e): e is { type: 'ball' } & LegacyBall => e.type === 'ball')
        .sort((a, b) => a.seq - b.seq);
      const otherBuffer = session.buffer.filter((e) => e.type !== 'ball');
      session.buffer = [];

      for (const ballEvent of ballBuffer) {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ballEvent.seq > session.lastSentSeq) {
          this.sendRaw(ws, JSON.stringify(ballEvent));
          session.lastSentSeq = ballEvent.seq;
        }
      }
      for (const otherEvent of otherBuffer) {
        if (ws.readyState !== WebSocket.OPEN) return;
        this.sendRaw(ws, JSON.stringify(otherEvent));
      }

      // Step 3: Transition client to live stream
      session.replaying = false;
      this.sendRaw(
        ws,
        JSON.stringify({
          type: 'replay_complete',
          matchId,
          lastSeq: session.lastSentSeq,
        })
      );
    } catch {
      ws.close(1011, 'Replay failed');
    }
  }

  private dispatchToLocalClients(matchId: string, event: MatchWsEvent): void {
    const set = this.clientsByMatch.get(matchId);
    if (!set || set.size === 0) return;

    // Serialize ONCE per event rather than once per connected client
    const serialized = JSON.stringify(event);

    for (const client of set) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (client.replaying) {
        client.buffer.push(event);
        continue;
      }

      if (event.type === 'ball') {
        if (event.seq <= client.lastSentSeq) {
          continue;
        }
        client.lastSentSeq = event.seq;
      }

      this.sendRaw(client.ws, serialized);
    }
  }

  private sendRaw(ws: WebSocket, serialized: string): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(serialized);
    }
  }
}
