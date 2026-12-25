import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createKrikbuzzRuntime, KrikbuzzRuntime } from '../src/app.js';

function connectWs(url: string): Promise<{
  ws: WebSocket;
  messages: Array<Record<string, unknown>>;
  waitFor: (predicate: (msgs: Array<Record<string, unknown>>) => boolean, timeoutMs?: number) => Promise<void>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: Array<Record<string, unknown>> = [];
    const listeners = new Set<() => void>();

    ws.on('message', (data) => {
      try {
        messages.push(JSON.parse(data.toString()));
        for (const l of listeners) l();
      } catch {
        // ignore
      }
    });

    ws.on('open', () => {
      resolve({
        ws,
        messages,
        waitFor: (predicate, timeoutMs = 2000) =>
          new Promise<void>((res, rej) => {
            if (predicate(messages)) return res();
            const timer = setTimeout(() => {
              listeners.delete(check);
              rej(new Error(`Timed out waiting for WS predicate (received ${messages.length} msgs)`));
            }, timeoutMs);
            const check = () => {
              if (predicate(messages)) {
                clearTimeout(timer);
                listeners.delete(check);
                res();
              }
            };
            listeners.add(check);
          }),
      });
    });

    ws.on('error', reject);
  });
}

describe('Realtime WebSocket Fan-out, Replay, and Multi-Instance Scaling', () => {
  const runtimes: KrikbuzzRuntime[] = [];

  afterAll(async () => {
    for (const rt of runtimes) {
      await rt.shutdown();
    }
  });

  it('fans out every ball to 50 concurrent WebSocket clients within 1 second and replays missed balls on reconnect', async () => {
    const rt = await createKrikbuzzRuntime({
      sqlitePath: ':memory:',
      startSimulator: false,
      config: { simulatorEnabled: false },
    });
    runtimes.push(rt);
    const port = await rt.startListening(0);

    // Connect 50 clients simultaneously
    const clients = await Promise.all(
      Array.from({ length: 50 }, () =>
        connectWs(`http://127.0.0.1:${port}/ws?matchId=demo&since=0`.replace('http', 'ws'))
      )
    );

    // Wait for initial replay_complete
    await Promise.all(
      clients.map((c) => c.waitFor((msgs) => msgs.some((m) => m.type === 'replay_complete')))
    );

    // Simulate 3 balls and measure fan-out latency across all 50 clients
    const startMs = Date.now();
    await rt.simulator.stepMatch('demo', { runsBat: 4 });
    await rt.simulator.stepMatch('demo', { runsBat: 6 });
    await rt.simulator.stepMatch('demo', { runsBat: 1 });

    await Promise.all(
      clients.map((c) =>
        c.waitFor(
          (msgs) => msgs.filter((m) => m.type === 'ball').length >= 3,
          1000
        )
      )
    );
    const elapsedMs = Date.now() - startMs;
    expect(elapsedMs).toBeLessThan(1000);

    for (const c of clients) {
      const ballSeqs = c.messages
        .filter((m) => m.type === 'ball')
        .map((m) => m.seq);
      expect(ballSeqs).toEqual([1, 2, 3]);
    }

    // Disconnect client 0 (last seen seq = 1) and simulate 2 more balls while disconnected
    clients[0].ws.close();
    await rt.simulator.stepMatch('demo', { runsBat: 2 });
    await rt.simulator.stepMatch('demo', { isWicket: true, wicketKind: 'caught' });

    // Reconnect client 0 with ?since=1 -> must receive seq 2,3,4,5 in order BEFORE live seq 6
    const reconnected = await connectWs(`ws://127.0.0.1:${port}/ws?matchId=demo&since=1`);
    await reconnected.waitFor((msgs) => msgs.some((m) => m.type === 'replay_complete'));

    await rt.simulator.stepMatch('demo', { runsBat: 4 });
    await reconnected.waitFor((msgs) => msgs.some((m) => m.type === 'ball' && m.seq === 6));

    const replayedAndLiveSeqs = reconnected.messages
      .filter((m) => m.type === 'ball')
      .map((m) => m.seq);
    expect(replayedAndLiveSeqs).toEqual([2, 3, 4, 5, 6]);

    // Verify replay_complete happened before seq 6
    const idxReplayDone = reconnected.messages.findIndex((m) => m.type === 'replay_complete');
    const idxSeq5 = reconnected.messages.findIndex((m) => m.type === 'ball' && m.seq === 5);
    const idxSeq6 = reconnected.messages.findIndex((m) => m.type === 'ball' && m.seq === 6);
    expect(idxSeq5).toBeLessThan(idxReplayDone);
    expect(idxReplayDone).toBeLessThan(idxSeq6);

    reconnected.ws.close();
    for (const c of clients.slice(1)) {
      c.ws.close();
    }
  });

  it('scales WebSocket hub across 2 instances via Pub/Sub (G1)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-g1-'));
    const sharedDbPath = path.join(tmpDir, 'shared.db');
    const sharedBus = new EventEmitter();

    const instanceA = await createKrikbuzzRuntime({
      sqlitePath: sharedDbPath,
      sharedPubSubEmitter: sharedBus,
      startSimulator: false,
      config: { simulatorEnabled: false },
    });
    const instanceB = await createKrikbuzzRuntime({
      sqlitePath: sharedDbPath,
      sharedPubSubEmitter: sharedBus,
      startSimulator: false,
      config: { simulatorEnabled: false },
    });
    runtimes.push(instanceA, instanceB);

    const portA = await instanceA.startListening(0);
    const portB = await instanceB.startListening(0);
    expect(portA).not.toBe(portB);

    // Client connects ONLY to Instance B
    const clientOnB = await connectWs(`ws://127.0.0.1:${portB}/ws?matchId=demo&since=0`);
    await clientOnB.waitFor((msgs) => msgs.some((m) => m.type === 'replay_complete'));

    // Simulator commits ball ONLY on Instance A
    await instanceA.simulator.stepMatch('demo', { runsBat: 6 });

    // Client on Instance B receives the ball in real time via Pub/Sub
    await clientOnB.waitFor((msgs) => msgs.some((m) => m.type === 'ball' && m.seq === 1), 1000);
    const ballMsg = clientOnB.messages.find((m) => m.type === 'ball' && m.seq === 1);
    expect(ballMsg?.runsBat).toBe(6);

    clientOnB.ws.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('replays EVERY missed ball on a large reconnect gap (since=10 -> latest 320 returns 310 balls)', async () => {
    const rt = await createKrikbuzzRuntime({
      sqlitePath: ':memory:',
      startSimulator: false,
      config: { simulatorEnabled: false },
    });
    runtimes.push(rt);
    const port = await rt.startListening(0);

    // Seed 320 balls directly via atomic appendBall
    for (let i = 1; i <= 320; i++) {
      await rt.db.appendBall({
        matchId: 'demo',
        cycle: 1,
        innings: 1,
        over: Math.floor((i - 1) / 6) + 1,
        ballInOver: ((i - 1) % 6) + 1,
        legalBallNumber: i,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        striker: 'Rohit Sharma',
        nonStriker: 'Yashasvi Jaiswal',
        bowler: 'Mitchell Starc',
        runsBat: 1,
        runsExtra: 0,
        totalRuns: 1,
        extraType: null,
        isLegal: true,
        isWicket: false,
        wicketKind: null,
        dismissedBatter: null,
        shotType: 'push',
        commentary: null,
        totalInningsRuns: i,
        totalInningsWickets: 0,
        oversDisplay: `${Math.floor(i / 6)}.${i % 6}`,
        runRate: 6,
      });
    }

    const client = await connectWs(`ws://127.0.0.1:${port}/ws?matchId=demo&since=10`);
    await client.waitFor((msgs) => msgs.some((m) => m.type === 'replay_complete'), 4000);

    const ballSeqs = client.messages
      .filter((m) => m.type === 'ball')
      .map((m) => Number(m.seq));
    expect(ballSeqs.length).toBe(310);
    expect(ballSeqs[0]).toBe(11);
    expect(ballSeqs[ballSeqs.length - 1]).toBe(320);

    client.ws.close();
  });

  it('limits initial replay to the latest 250 balls from the current cycle', async () => {
    const rt = await createKrikbuzzRuntime({
      sqlitePath: ':memory:',
      startSimulator: false,
      config: { simulatorEnabled: false },
    });
    runtimes.push(rt);
    const port = await rt.startListening(0);

    for (let i = 1; i <= 320; i++) {
      await rt.db.appendBall({
        matchId: 'demo',
        cycle: 1,
        innings: 1,
        over: Math.floor((i - 1) / 6) + 1,
        ballInOver: ((i - 1) % 6) + 1,
        legalBallNumber: i,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        striker: 'Rohit Sharma',
        nonStriker: 'Yashasvi Jaiswal',
        bowler: 'Mitchell Starc',
        runsBat: 1,
        runsExtra: 0,
        totalRuns: 1,
        extraType: null,
        isLegal: true,
        isWicket: false,
        wicketKind: null,
        dismissedBatter: null,
        shotType: 'push',
        commentary: null,
        totalInningsRuns: i,
        totalInningsWickets: 0,
        oversDisplay: `${Math.floor(i / 6)}.${i % 6}`,
        runRate: 6,
      });
    }

    const client = await connectWs(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    await client.waitFor((msgs) => msgs.some((m) => m.type === 'replay_complete'), 4000);

    const ballSeqs = client.messages
      .filter((m) => m.type === 'ball')
      .map((m) => Number(m.seq));
    expect(ballSeqs.length).toBe(250);
    expect(ballSeqs[0]).toBe(71);
    expect(ballSeqs[ballSeqs.length - 1]).toBe(320);

    client.ws.close();
  });
});
