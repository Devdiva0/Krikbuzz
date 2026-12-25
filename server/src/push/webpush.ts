import webpush from 'web-push';
import fs from 'node:fs';
import path from 'node:path';
import { Ball, StorageAdapter } from '../db/types.js';

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

export class WebPushService {
  private keys: VapidKeys;
  private enabled = false;

  constructor(
    private readonly db: StorageAdapter,
    dataDir?: string
  ) {
    this.keys = this.loadOrGenerateKeys(dataDir);
    try {
      webpush.setVapidDetails(
        'mailto:alerts@krikbuzz.live',
        this.keys.publicKey,
        this.keys.privateKey
      );
      this.enabled = true;
    } catch {
      this.enabled = false;
    }
  }

  private loadOrGenerateKeys(dataDir?: string): VapidKeys {
    if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
      return {
        publicKey: process.env.VAPID_PUBLIC_KEY,
        privateKey: process.env.VAPID_PRIVATE_KEY,
      };
    }

    if (dataDir) {
      const vapidPath = path.join(dataDir, 'vapid.json');
      try {
        if (fs.existsSync(vapidPath)) {
          const parsed = JSON.parse(fs.readFileSync(vapidPath, 'utf8')) as VapidKeys;
          if (parsed.publicKey && parsed.privateKey) return parsed;
        }
        const generated = webpush.generateVAPIDKeys();
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(vapidPath, JSON.stringify(generated, null, 2));
        return generated;
      } catch {
        return webpush.generateVAPIDKeys();
      }
    }

    return webpush.generateVAPIDKeys();
  }

  getPublicKey(): string {
    return this.keys.publicKey;
  }

  async notifyWicket(ball: Ball): Promise<void> {
    if (!this.enabled || !ball.isWicket) return;
    const subs = await this.db.getPushSubscriptions(ball.matchId);
    if (subs.length === 0) return;

    const payload = JSON.stringify({
      title: `WICKET! ${ball.dismissedBatter ?? ball.striker} OUT`,
      body: `${ball.bowler} strikes (${ball.wicketKind ?? 'out'}). ${ball.battingTeam} ${
        ball.totalInningsRuns
      }/${ball.totalInningsWickets} (${ball.oversDisplay} ov)`,
      matchId: ball.matchId,
      seq: ball.seq,
    });

    await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload
          );
        } catch (err: unknown) {
          const status =
            typeof err === 'object' && err !== null && 'statusCode' in err
              ? Number((err as { statusCode: unknown }).statusCode)
              : 0;
          if (status === 404 || status === 410) {
            await this.db.deletePushSubscription(sub.endpoint);
          }
        }
      })
    );
  }
}
