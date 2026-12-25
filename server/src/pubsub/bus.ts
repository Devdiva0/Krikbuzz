import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';

export type PubSubHandler = (channel: string, message: string) => void;

export interface PubSubBus {
  readonly mode: 'memory' | 'redis';
  publish(channel: string, payload: unknown): Promise<void>;
  subscribe(channelPrefixOrName: string, handler: PubSubHandler): Promise<void>;
  close(): Promise<void>;
}

/**
 * Single-instance in-memory pub/sub bus (also supports sharing a single EventEmitter
 * across multiple server instances in tests when simulating a message broker).
 */
export class InMemoryPubSubBus implements PubSubBus {
  readonly mode = 'memory' as const;
  private emitter: EventEmitter;
  private handlers = new Map<string, Set<PubSubHandler>>();

  constructor(sharedEmitter?: EventEmitter) {
    this.emitter = sharedEmitter ?? new EventEmitter();
    this.emitter.setMaxListeners(200);
  }

  async publish(channel: string, payload: unknown): Promise<void> {
    const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
    this.emitter.emit('message', channel, serialized);
  }

  async subscribe(channelPrefixOrName: string, handler: PubSubHandler): Promise<void> {
    let set = this.handlers.get(channelPrefixOrName);
    if (!set) {
      set = new Set();
      this.handlers.set(channelPrefixOrName, set);
      this.emitter.on('message', (channel: string, message: string) => {
        if (channel === channelPrefixOrName || channel.startsWith(channelPrefixOrName)) {
          for (const h of set!) {
            h(channel, message);
          }
        }
      });
    }
    set.add(handler);
  }

  async close(): Promise<void> {
    this.handlers.clear();
  }
}

/**
 * Redis Pub/Sub bus for horizontal WebSocket scaling across 2+ API/WS instances (G1).
 */
export class RedisPubSubBus implements PubSubBus {
  readonly mode = 'redis' as const;
  private pub: Redis;
  private sub: Redis;
  private handlers = new Map<string, Set<PubSubHandler>>();

  constructor(redisUrl: string) {
    this.pub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
    this.sub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
    this.sub.on('pmessage', (_pattern, channel, message) => {
      for (const [prefix, set] of this.handlers.entries()) {
        if (channel === prefix || channel.startsWith(prefix)) {
          for (const h of set) {
            h(channel, message);
          }
        }
      }
    });
  }

  async publish(channel: string, payload: unknown): Promise<void> {
    const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
    await this.pub.publish(channel, serialized);
  }

  async subscribe(channelPrefixOrName: string, handler: PubSubHandler): Promise<void> {
    let set = this.handlers.get(channelPrefixOrName);
    if (!set) {
      set = new Set();
      this.handlers.set(channelPrefixOrName, set);
      await this.sub.psubscribe(`${channelPrefixOrName}*`);
    }
    set.add(handler);
  }

  async close(): Promise<void> {
    await this.sub.quit();
    await this.pub.quit();
  }
}

export function createPubSubBus(redisUrl?: string, sharedEmitter?: EventEmitter): PubSubBus {
  if (redisUrl) {
    return new RedisPubSubBus(redisUrl);
  }
  return new InMemoryPubSubBus(sharedEmitter);
}
