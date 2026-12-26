import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeRunRate,
  computeScorecard,
  formatOvers,
  runsToBucket,
  scorePredictionBucket,
} from '../src/cricket/engine.js';
import { SlidingWindowRateLimiter } from '../src/routes/chat.js';
import { AIProvider } from '../src/ai/provider.js';
import { getConfig } from '../src/config.js';
import { moderateChatMessage } from '../src/ai/moderation.js';
import { buildGroundedCommentary, generateBallCommentary } from '../src/ai/commentary.js';
import { answerMatchQuestion, areNumbersGrounded } from '../src/ai/ask.js';
import { Ball, Match } from '../src/db/types.js';

function makeLocalAi(): AIProvider {
  return new AIProvider({
    ...getConfig(),
    aiProvider: 'local',
    geminiApiKey: undefined,
    groqApiKey: undefined,
    openrouterApiKey: undefined,
    openaiApiKey: undefined,
  });
}

class StubAIProvider extends AIProvider {
  constructor(private readonly reply: string) {
    super({
      ...getConfig(),
      aiProvider: 'gemini',
      geminiApiKey: 'test-key',
    });
  }

  override async complete(): Promise<string | null> {
    return this.reply;
  }
}

function makeMatch(): Match {
  return {
    id: 'demo',
    title: 'India vs Australia',
    shortTitle: 'IND vs AUS',
    format: 'T20I',
    venue: 'Bengaluru',
    teamA: 'India',
    teamB: 'Australia',
    teamAShort: 'IND',
    teamBShort: 'AUS',
    maxOvers: 20,
    status: 'live',
    currentInnings: 1,
    currentCycle: 1,
    lastSeq: 2,
    resultText: null,
    createdAt: new Date().toISOString(),
  };
}

function makeBall(overrides: Partial<Ball>): Ball {
  return {
    id: 'b1',
    matchId: 'demo',
    cycle: 1,
    seq: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    legalBallNumber: 1,
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    striker: 'Rohit Sharma',
    nonStriker: 'Yashasvi Jaiswal',
    bowler: 'Mitchell Starc',
    runsBat: 4,
    runsExtra: 0,
    totalRuns: 4,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketKind: null,
    dismissedBatter: null,
    shotType: 'cover drive',
    commentary: null,
    totalInningsRuns: 4,
    totalInningsWickets: 0,
    oversDisplay: '0.1',
    runRate: 24,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('Cricket Engine Unit Tests', () => {
  it('formats overs and run rate strictly on legal deliveries', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(13)).toBe('2.1');
    expect(computeRunRate(18, 12)).toBe(9);
    expect(computeRunRate(5, 0)).toBe(0);
  });

  it('computes scorecard accurately across wides, boundaries, and wickets', () => {
    const match = makeMatch();
    const balls: Ball[] = [
      makeBall({ seq: 1, runsBat: 4, totalRuns: 4, legalBallNumber: 1, totalInningsRuns: 4, oversDisplay: '0.1' }),
      makeBall({
        id: 'b2',
        seq: 2,
        runsBat: 0,
        runsExtra: 1,
        totalRuns: 1,
        extraType: 'wide',
        isLegal: false,
        ballInOver: 2,
        legalBallNumber: 1,
        totalInningsRuns: 5,
        oversDisplay: '0.1',
      }),
      makeBall({
        id: 'b3',
        seq: 3,
        runsBat: 0,
        totalRuns: 0,
        isLegal: true,
        isWicket: true,
        wicketKind: 'bowled',
        dismissedBatter: 'Rohit Sharma',
        ballInOver: 2,
        legalBallNumber: 2,
        totalInningsRuns: 5,
        totalInningsWickets: 1,
        oversDisplay: '0.2',
      }),
    ];

    const scorecard = computeScorecard(match, balls);
    expect(scorecard.innings1.runs).toBe(5);
    expect(scorecard.innings1.wickets).toBe(1);
    expect(scorecard.innings1.legalBalls).toBe(2);
    expect(scorecard.innings1.overs).toBe('0.2');
    expect(scorecard.innings1.runRate).toBe(15);
    expect(scorecard.innings1.extras.wides).toBe(1);
    expect(scorecard.innings1.batters[0].runs).toBe(4);
    expect(scorecard.innings1.batters[0].balls).toBe(2); // wide does not count as ball faced
    expect(scorecard.innings1.batters[0].isOut).toBe(true);
    expect(scorecard.nextPredictableOver).toBe(2);
  });

  it('scores prediction buckets accurately (10 exact, 3 adjacent, 0 far)', () => {
    expect(runsToBucket(0)).toBe('0-5');
    expect(runsToBucket(5)).toBe('0-5');
    expect(runsToBucket(6)).toBe('6-10');
    expect(runsToBucket(10)).toBe('6-10');
    expect(runsToBucket(11)).toBe('11+');

    expect(scorePredictionBucket('0-5', '0-5')).toBe(10);
    expect(scorePredictionBucket('0-5', '6-10')).toBe(3);
    expect(scorePredictionBucket('0-5', '11+')).toBe(0);
    expect(scorePredictionBucket('6-10', '11+')).toBe(3);
    expect(scorePredictionBucket('11+', '0-5')).toBe(0);
  });
});

describe('Rate Limiter & AI Grounding Unit Tests', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('backs off for 60 seconds after an external provider returns HTTP 429', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      text: async () => 'quota exceeded',
    });
    vi.stubGlobal('fetch', fetchMock);

    const ai = new AIProvider({
      ...getConfig(),
      aiProvider: 'gemini',
      geminiApiKey: 'test-key',
    });

    expect(await ai.complete([{ role: 'user', content: 'test' }])).toBeNull();
    expect(await ai.complete([{ role: 'user', content: 'test again' }])).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(ai.getProviderName()).toBe('grounded-local');
  });

  it('enforces 5 messages per 10 seconds sliding window', () => {
    const limiter = new SlidingWindowRateLimiter(5, 10_000);
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) {
      expect(limiter.checkAndRecord('u1', t0 + i * 500).allowed).toBe(true);
    }
    const sixth = limiter.checkAndRecord('u1', t0 + 3000);
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSec).toBeGreaterThan(0);

    // After 10 seconds pass, messages are allowed again
    expect(limiter.checkAndRecord('u1', t0 + 10_001).allowed).toBe(true);
  });

  it('moderates abusive chat while allowing enthusiastic cricket banter', async () => {
    const ai = makeLocalAi();
    expect((await moderateChatMessage(ai, 'What a six by Rohit! Go India!')).allowed).toBe(true);
    expect((await moderateChatMessage(ai, 'You are an idiot loser, go die')).allowed).toBe(false);
    expect((await moderateChatMessage(ai, 'f*ck you moron')).allowed).toBe(false);
    expect((await moderateChatMessage(ai, 'bhenchod')).allowed).toBe(false);
    expect((await moderateChatMessage(ai, 'f u c k you')).allowed).toBe(false);
    expect((await moderateChatMessage(ai, 'bc')).allowed).toBe(false);
    expect((await moderateChatMessage(ai, 'ch00tiya')).allowed).toBe(false);
  });

  it('generates 1-line ball commentary strictly from ball data', () => {
    const ball = makeBall({ runsBat: 6, totalRuns: 6, totalInningsRuns: 10, shotType: 'lofted straight' });
    const line = buildGroundedCommentary(ball);
    expect(line).toContain('Rohit Sharma');
    expect(line).toContain('Mitchell Starc');
    expect(line).toContain('10/0');
  });

  it('rejects ungrounded numeric AI commentary', async () => {
    const ball = makeBall({ runsBat: 6, totalRuns: 6, totalInningsRuns: 10 });
    const ai = new StubAIProvider('Rohit Sharma scores 99 runs from 1 ball.');
    const line = await generateBallCommentary(ai, ball);
    expect(line).toContain('SIX!');
    expect(line).toContain('10/0');
    expect(line).not.toContain('99');
  });

  it('answers Ask the Match from stored stats and refuses unrecorded facts', async () => {
    const ai = makeLocalAi();
    const match = makeMatch();
    const balls = [
      makeBall({ seq: 1, striker: 'Virat Kohli', runsBat: 6, totalRuns: 6, totalInningsRuns: 6 }),
      makeBall({
        seq: 2,
        striker: 'Rohit Sharma',
        runsBat: 2,
        totalRuns: 2,
        totalInningsRuns: 8,
        legalBallNumber: 2,
        oversDisplay: '0.2',
      }),
    ];

    const topScorerAns = await answerMatchQuestion(ai, match, balls, [], 'Who is the top scorer?');
    expect(topScorerAns).toContain('Virat Kohli');
    expect(topScorerAns).toContain('6 runs');

    const weatherAns = await answerMatchQuestion(
      ai,
      match,
      balls,
      [],
      'What is the weather and ball speed right now?'
    );
    expect(weatherAns.toLowerCase()).toContain('not available');

    // Word-boundary check: "average" must NOT trigger out-of-scope keyword "age"
    const avgRunRateAns = await answerMatchQuestion(
      ai,
      match,
      balls,
      [],
      'What is the average run rate?'
    );
    expect(avgRunRateAns).toContain('Run Rate:');

    // Dot balls and strike rate are computable from recorded data
    const srAns = await answerMatchQuestion(ai, match, balls, [], 'Who has the best strike rate?');
    expect(srAns).toContain('Virat Kohli');
    const dotAns = await answerMatchQuestion(ai, match, balls, [], 'How many dot balls?');
    expect(dotAns).toContain('0 dot ball');

    const battingNowAns = await answerMatchQuestion(
      ai,
      match,
      balls,
      [],
      'Who is on batting now?'
    );
    expect(battingNowAns).toContain('Rohit Sharma');
    expect(battingNowAns).toContain('Mitchell Starc');

    const relationshipAns = await answerMatchQuestion(
      ai,
      match,
      balls,
      [],
      'How many runs did Rohit score off Starc?'
    );
    expect(relationshipAns).toContain('Rohit Sharma scored 2 runs off Mitchell Starc');

    const lastOverAns = await answerMatchQuestion(
      ai,
      match,
      balls,
      [],
      'Runs in the last over?'
    );
    expect(lastOverAns).toContain('latest recorded over');
    expect(lastOverAns).toContain('8 run');

    const requiredRunRateAns = await answerMatchQuestion(
      ai,
      match,
      balls,
      [],
      'Required run rate?'
    );
    expect(requiredRunRateAns.toLowerCase()).toContain('not available');

    const neededAns = await answerMatchQuestion(
      ai,
      match,
      balls,
      [],
      'How many runs are needed to win?'
    );
    expect(neededAns.toLowerCase()).toContain('not available');

    const lastOverAns2 = await answerMatchQuestion(
      ai,
      match,
      balls,
      [],
      'What happened in the last over?'
    );
    expect(lastOverAns2).toContain('latest recorded over');

    const summaryAns = await answerMatchQuestion(
      ai,
      match,
      balls,
      [],
      'Give me a quick summary'
    );
    expect(summaryAns).toContain('India');
    expect(summaryAns).toContain('Run Rate');
    expect(summaryAns.match(/India are/g)?.length).toBe(1);

    // Post-check rejects invented numbers not in grounding context
    expect(areNumbersGrounded('Virat scored 6 runs off 1 ball.', { runs: 6, balls: 1 })).toBe(true);
    expect(areNumbersGrounded('Virat scored 97 runs off 1 ball.', { runs: 6, balls: 1 })).toBe(false);
  });

  it('asks for clarification when a partial player name is ambiguous', async () => {
    const ai = makeLocalAi();
    const match = makeMatch();
    const balls = [
      makeBall({ seq: 1, striker: 'Suryakumar Yadav', runsBat: 4, totalRuns: 4, totalInningsRuns: 4 }),
      makeBall({
        seq: 2,
        striker: 'Kuldeep Yadav',
        runsBat: 1,
        totalRuns: 1,
        totalInningsRuns: 5,
        legalBallNumber: 2,
        oversDisplay: '0.2',
      }),
    ];

    const ans = await answerMatchQuestion(ai, match, balls, [], 'How many runs has Yadav scored?');
    expect(ans).toContain('Multiple players match');
    expect(ans).toContain('Suryakumar Yadav');
    expect(ans).toContain('Kuldeep Yadav');
  });

  it('refuses to start in production with default or example placeholder secrets', () => {
    const origEnv = process.env.NODE_ENV;
    const origJwt = process.env.JWT_SECRET;
    const origAdmin = process.env.ADMIN_PASSWORD;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.JWT_SECRET;
      delete process.env.ADMIN_PASSWORD;
      expect(() => getConfig()).toThrow(/Refusing to start in production/);

      process.env.JWT_SECRET = 'change-this-in-production-krikbuzz-secret';
      process.env.ADMIN_PASSWORD = 'StrongUniquePassword#2026';
      expect(() => getConfig()).toThrow(/Refusing to start in production/);

      process.env.JWT_SECRET = 'replace-with-32-byte-random-hex-secret';
      expect(() => getConfig()).toThrow(/Refusing to start in production/);

      process.env.JWT_SECRET = 'a9f8e7d6c5b4a3928172635445566778';
      expect(() => getConfig()).not.toThrow();
    } finally {
      process.env.NODE_ENV = origEnv;
      if (origJwt === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = origJwt;
      if (origAdmin === undefined) delete process.env.ADMIN_PASSWORD;
      else process.env.ADMIN_PASSWORD = origAdmin;
    }

    // Strict number check: does NOT blindly allow 0-6 unless present in context
    expect(areNumbersGrounded('Virat hit 5 sixes.', { runs: 10, balls: 4 })).toBe(false);
    expect(areNumbersGrounded('Virat hit 4 off 4 balls.', { runs: 10, balls: 4 })).toBe(true);
  });

  it('uses current supported default AI models', () => {
    const config = getConfig();
    expect(config.geminiModel).toBe('gemini-3.5-flash-lite');
    expect(config.groqModel).toBe('openai/gpt-oss-20b');
    expect(config.openrouterModel).toBe('google/gemini-3.5-flash-lite');
  });
});
