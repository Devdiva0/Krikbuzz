import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKrikbuzzRuntime, KrikbuzzRuntime } from '../src/app.js';

describe('API Contract & Core Flows', () => {
  let runtime: KrikbuzzRuntime;
  let baseUrl: string;
  let fanToken: string;
  let adminToken: string;

  beforeAll(async () => {
    runtime = await createKrikbuzzRuntime({
      sqlitePath: ':memory:',
      startSimulator: false,
      config: { simulatorEnabled: false },
    });
    const port = await runtime.startListening(0);
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await runtime.shutdown();
  });

  it('GET /api/health returns { status: "ok" }', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ok');
  });

  it('enforces auth signup, login, and server-side fan/admin roles', async () => {
    // Attempt privilege escalation on signup
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fan1@test.com',
        password: 'password123',
        name: 'Fan One',
        role: 'admin',
      }),
    });
    expect(signupRes.status).toBe(201);
    const signupData = await signupRes.json();
    expect(signupData.token).toBeTruthy();
    expect(signupData.user.role).toBe('fan');

    // Login as fan
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fan1@test.com', password: 'password123' }),
    });
    expect(loginRes.status).toBe(200);
    const loginData = await loginRes.json();
    fanToken = loginData.token;
    expect(loginData.user.role).toBe('fan');

    // Login as seeded admin
    const adminRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: runtime.config.adminEmail,
        password: runtime.config.adminPassword,
      }),
    });
    expect(adminRes.status).toBe(200);
    const adminData = await adminRes.json();
    adminToken = adminData.token;
    expect(adminData.user.role).toBe('admin');

    // Fan and unauthenticated user cannot hit /simulate
    const unauthSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
    expect(unauthSim.status).toBe(401);

    const fanSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    expect(fanSim.status).toBe(403);
  });

  it('handles predictions, locking after over starts, double-prediction rejection, and leaderboard scoring', async () => {
    // Predict Over 1 before ball 1 is bowled -> allowed
    // Arbitrary future over (Over 5 while Over 1 hasn't started) -> rejected (400)
    const futurePred = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ innings: 1, over: 5, bucket: '6-10' }),
    });
    expect(futurePred.status).toBe(400);

    // Innings 2 prediction while Innings 1 is still running -> rejected (400)
    const futureInnPred = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ innings: 2, over: 1, bucket: '6-10' }),
    });
    expect(futureInnPred.status).toBe(400);

    const pred1 = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    expect(pred1.status).toBe(201);

    // Duplicate prediction for same over -> 409
    const dupPred = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });
    expect(dupPred.status).toBe(409);

    // Simulate 6 legal balls of 1 run each (total = 6 runs -> bucket '6-10' -> 10 points!)
    for (let i = 0; i < 6; i++) {
      const simRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'ball', runsBat: 1 }),
      });
      expect(simRes.status).toBe(201);

      if (i === 0) {
        // After ball 1 of Over 1, Over 1 is locked for any new user
        const fan2Signup = await fetch(`${baseUrl}/api/auth/signup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'fan2@test.com',
            password: 'password123',
            name: 'Fan Two',
          }),
        });
        const fan2 = await fan2Signup.json();
        const lockedRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${fan2.token}`,
          },
          body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
        });
        expect(lockedRes.status).toBe(409);
      }
    }

    // Check balls?since=3 returns balls 4, 5, 6 in seq order
    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=3`);
    expect(ballsRes.status).toBe(200);
    const ballsBody = await ballsRes.json();
    expect(ballsBody.balls.map((b: { seq: number }) => b.seq)).toEqual([4, 5, 6]);

    // Check leaderboard reflects 10 points for exact '6-10' prediction
    const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    expect(lbRes.status).toBe(200);
    const lbBody = await lbRes.json();
    expect(lbBody.leaderboard[0].name).toBe('Fan One');
    expect(lbBody.leaderboard[0].points).toBe(10);
  });

  it('enforces chat moderation (422) and rate limit (5 messages / 10s -> 429)', async () => {
    // Abusive messages -> 422, including compact and separator-obfuscated profanity
    const abuseRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ text: 'bhenchod' }),
    });
    expect(abuseRes.status).toBe(422);

    const spacedAbuseRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ text: 'f u c k you' }),
    });
    expect(spacedAbuseRes.status).toBe(422);

    // 3 more valid messages (note: 5 total including the two attempts above)
    for (let i = 1; i <= 3; i++) {
      const okRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fanToken}`,
        },
        body: JSON.stringify({ text: `Go India! Shot #${i}` }),
      });
      expect(okRes.status).toBe(201);
    }

    // 6th message within 10s -> 429
    const rateRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ text: 'Too fast!' }),
    });
    expect(rateRes.status).toBe(429);

    // Stale JWT for a user missing from DB -> clean 401 (never 500 FK error)
    const { signAuthToken } = await import('../src/auth/auth.js');
    const staleToken = signAuthToken(
      { id: 'deleted-user-id', email: 'ghost@test.com', name: 'Ghost', role: 'fan' },
      runtime.config.jwtSecret
    );
    const staleRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staleToken}`,
      },
      body: JSON.stringify({ text: 'Hello!' }),
    });
    expect(staleRes.status).toBe(401);
  });

  it('answers Ask the Match from stored balls and refuses missing data', async () => {
    const askScore = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the current score and top scorer?' }),
    });
    expect(askScore.status).toBe(200);
    const ans1 = await askScore.json();
    expect(ans1.answer).toContain('6/0');

    const askWeather = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the stadium temperature and pitch report?' }),
    });
    expect(askWeather.status).toBe(200);
    const ans2 = await askWeather.json();
    expect(ans2.answer.toLowerCase()).toContain('not available');
  });

  it('returns upcoming scheduled matches and allows admin to end live match to show schedule state', async () => {
    const matchesRes = await fetch(`${baseUrl}/api/matches`);
    expect(matchesRes.status).toBe(200);
    const matchesBody = await matchesRes.json();
    const upcoming = matchesBody.matches.filter((m: { status: string }) => m.status === 'upcoming');
    expect(upcoming.length).toBeGreaterThanOrEqual(3);

    // Admin ends live match -> no live match active
    const endRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: 'end' }),
    });
    expect(endRes.status).toBe(200);
    const endBody = await endRes.json();
    expect(endBody.match.status).toBe('completed');

    const afterEndRes = await fetch(`${baseUrl}/api/matches`);
    const afterEndBody = await afterEndRes.json();
    const liveMatches = afterEndBody.matches.filter(
      (m: { status: string }) => m.status === 'live' || m.status === 'innings_break'
    );
    expect(liveMatches.length).toBe(0);
  });

  it('allows 50 signups from a single IP without hitting rate limits', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 50; i++) {
      const res = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: `bulkfan${i}@test.com`,
          password: 'password123',
          name: `Bulk Fan ${i}`,
        }),
      });
      statuses.push(res.status);
    }
    expect(statuses.every((s) => s === 201)).toBe(true);
  });
});
