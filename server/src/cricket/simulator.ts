import crypto from 'node:crypto';
import {
  Ball,
  ExtraType,
  InningsSummary,
  LeaderboardEntry,
  Match,
  NewBallInput,
  PredictionBucket,
  StorageAdapter,
  WicketKind,
} from '../db/types.js';
import {
  computeRunRate,
  computeScorecard,
  formatOvers,
  runsToBucket,
  scorePredictionBucket,
} from './engine.js';

export interface Squad {
  teamName: string;
  shortName: string;
  batters: string[];
  bowlers: string[];
}

export const DEMO_MATCH_SEED: Omit<Match, 'createdAt'> = {
  id: 'demo',
  title: 'India vs Australia · Live T20 International',
  shortTitle: 'IND vs AUS',
  format: 'T20I',
  series: 'Border-Gavaskar T20I Trophy · Match 3',
  venue: 'M. Chinnaswamy Stadium, Bengaluru',
  teamA: 'India',
  teamB: 'Australia',
  teamAShort: 'IND',
  teamBShort: 'AUS',
  maxOvers: 20,
  status: 'live',
  currentInnings: 1,
  currentCycle: 1,
  lastSeq: 0,
  resultText: null,
  scheduledAt: null,
};

function hoursFromNow(hours: number): string {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString();
}

export function getUpcomingMatchesSeed(): Array<Omit<Match, 'createdAt'>> {
  return [
    {
      id: 'sched-ind-eng',
      title: 'India vs England · 1st T20I',
      shortTitle: 'IND vs ENG',
      format: 'T20I',
      series: 'Paytm T20I Series 2026',
      venue: 'Wankhede Stadium, Mumbai',
      teamA: 'India',
      teamB: 'England',
      teamAShort: 'IND',
      teamBShort: 'ENG',
      maxOvers: 20,
      status: 'upcoming',
      currentInnings: 1,
      currentCycle: 1,
      lastSeq: 0,
      resultText: null,
      scheduledAt: hoursFromNow(3),
    },
    {
      id: 'sched-aus-sa',
      title: 'Australia vs South Africa · 2nd ODI',
      shortTitle: 'AUS vs SA',
      format: 'ODI',
      series: 'Dettol ODI Series 2026',
      venue: 'Melbourne Cricket Ground, Melbourne',
      teamA: 'Australia',
      teamB: 'South Africa',
      teamAShort: 'AUS',
      teamBShort: 'SA',
      maxOvers: 50,
      status: 'upcoming',
      currentInnings: 1,
      currentCycle: 1,
      lastSeq: 0,
      resultText: null,
      scheduledAt: hoursFromNow(22),
    },
    {
      id: 'sched-ind-nz',
      title: 'India vs New Zealand · 1st Test (Day 1)',
      shortTitle: 'IND vs NZ',
      format: 'Test',
      series: 'ICC World Test Championship',
      venue: 'Eden Gardens, Kolkata',
      teamA: 'India',
      teamB: 'New Zealand',
      teamAShort: 'IND',
      teamBShort: 'NZ',
      maxOvers: 90,
      status: 'upcoming',
      currentInnings: 1,
      currentCycle: 1,
      lastSeq: 0,
      resultText: null,
      scheduledAt: hoursFromNow(48),
    },
    {
      id: 'sched-pak-sl',
      title: 'Pakistan vs Sri Lanka · 3rd T20I',
      shortTitle: 'PAK vs SL',
      format: 'T20I',
      series: 'Asia T20 Tri-Series',
      venue: 'Gaddafi Stadium, Lahore',
      teamA: 'Pakistan',
      teamB: 'Sri Lanka',
      teamAShort: 'PAK',
      teamBShort: 'SL',
      maxOvers: 20,
      status: 'upcoming',
      currentInnings: 1,
      currentCycle: 1,
      lastSeq: 0,
      resultText: null,
      scheduledAt: hoursFromNow(76),
    },
  ];
}

const INDIA_SQUAD: Squad = {
  teamName: 'India',
  shortName: 'IND',
  batters: [
    'Rohit Sharma',
    'Yashasvi Jaiswal',
    'Virat Kohli',
    'Suryakumar Yadav',
    'Rishabh Pant',
    'Hardik Pandya',
    'Ravindra Jadeja',
    'Axar Patel',
    'Kuldeep Yadav',
    'Jasprit Bumrah',
    'Arshdeep Singh',
  ],
  bowlers: [
    'Jasprit Bumrah',
    'Arshdeep Singh',
    'Hardik Pandya',
    'Kuldeep Yadav',
    'Axar Patel',
    'Ravindra Jadeja',
  ],
};

const AUSTRALIA_SQUAD: Squad = {
  teamName: 'Australia',
  shortName: 'AUS',
  batters: [
    'Travis Head',
    'Mitchell Marsh',
    'Steve Smith',
    'Glenn Maxwell',
    'Marcus Stoinis',
    'Tim David',
    'Josh Inglis',
    'Pat Cummins',
    'Mitchell Starc',
    'Adam Zampa',
    'Josh Hazlewood',
  ],
  bowlers: [
    'Mitchell Starc',
    'Pat Cummins',
    'Josh Hazlewood',
    'Adam Zampa',
    'Glenn Maxwell',
    'Marcus Stoinis',
  ],
};

export interface SimulatorHooks {
  onBallCommitted: (ball: Ball, match: Match) => void;
  onLeaderboardUpdated: (
    matchId: string,
    leaderboard: LeaderboardEntry[],
    scoredOver: { innings: 1 | 2; over: number; actualRuns: number; actualBucket: PredictionBucket }
  ) => void;
  onInningsEnded: (
    match: Match,
    innings: 1 | 2,
    battingTeam: string,
    runs: number,
    wickets: number,
    overs: string,
    balls: Ball[]
  ) => Promise<InningsSummary | null>;
  onMatchStateChanged: (match: Match) => void;
}

export interface CustomBallOverride {
  runsBat?: number;
  extraType?: ExtraType;
  runsExtra?: number;
  isWicket?: boolean;
  wicketKind?: WicketKind;
  shotType?: string;
}

interface DeliveryOutcome {
  runsBat: number;
  extraType: ExtraType;
  runsExtra: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketKind: WicketKind;
  shotType: string | null;
}

const SHOTS_BY_RUNS: Record<number, string[]> = {
  0: ['defensive block', 'solid forward defence', 'swing and a miss', 'punched to cover'],
  1: ['tucked to square leg', 'pushed into mid-off', 'guided to third man', 'worked to deep midwicket'],
  2: ['clipped through midwicket', 'placed into the gap at deep cover', 'worked past backward square'],
  3: ['timed into the deep extra-cover pocket'],
  4: ['crisp cover drive', 'pull shot to the square fence', 'cut past point', 'flicked off the pads'],
  6: ['lofted straight over long-on', 'slog sweep over deep midwicket', 'pulled high over square leg', 'inside-out over extra cover'],
};

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function generateWeightedOutcome(over: number, wickets: number): DeliveryOutcome {
  const r = Math.random();
  const isPowerplay = over <= 6;
  const isDeath = over >= 16;

  // Wides & no-balls (~6% combined)
  if (r < 0.04) {
    return {
      runsBat: 0,
      extraType: 'wide',
      runsExtra: 1,
      isLegal: false,
      isWicket: false,
      wicketKind: null,
      shotType: 'wide delivery down leg',
    };
  }
  if (r < 0.055) {
    const bat = Math.random() < 0.3 ? 4 : Math.random() < 0.5 ? 1 : 0;
    return {
      runsBat: bat,
      extraType: 'no_ball',
      runsExtra: 1,
      isLegal: false,
      isWicket: false,
      wicketKind: null,
      shotType: bat > 0 ? pickRandom(SHOTS_BY_RUNS[bat]) : 'overstepped no-ball',
    };
  }

  // Wicket chance slightly higher in death overs or after 6+ wickets
  const wicketThreshold = isDeath ? 0.115 : wickets >= 6 ? 0.105 : 0.095;
  if (r < wicketThreshold) {
    const kinds: WicketKind[] = ['caught', 'bowled', 'lbw', 'caught', 'stumped', 'run_out'];
    const kind = pickRandom(kinds);
    return {
      runsBat: 0,
      extraType: null,
      runsExtra: 0,
      isLegal: true,
      isWicket: true,
      wicketKind: kind,
      shotType: kind === 'bowled' ? 'beat the inside edge' : 'lofted straight to the fielder',
    };
  }

  // Scoring distribution tuned for exciting T20 run rates (~8-10 RPO)
  const scoreRoll = Math.random();
  const boundaryBoost = isPowerplay ? 0.04 : isDeath ? 0.08 : 0;
  let runsBat = 0;
  if (scoreRoll < 0.28 - boundaryBoost) runsBat = 0;
  else if (scoreRoll < 0.66 - boundaryBoost) runsBat = 1;
  else if (scoreRoll < 0.77 - boundaryBoost * 0.5) runsBat = 2;
  else if (scoreRoll < 0.91) runsBat = 4;
  else runsBat = 6;

  // Occasional leg bye
  if (runsBat === 0 && Math.random() < 0.05) {
    return {
      runsBat: 0,
      extraType: 'leg_bye',
      runsExtra: 1,
      isLegal: true,
      isWicket: false,
      wicketKind: null,
      shotType: 'deflected off the thigh pad',
    };
  }

  return {
    runsBat,
    extraType: null,
    runsExtra: 0,
    isLegal: true,
    isWicket: false,
    wicketKind: null,
    shotType: pickRandom(SHOTS_BY_RUNS[runsBat] ?? SHOTS_BY_RUNS[0]),
  };
}

export class MatchSimulator {
  private timer: NodeJS.Timeout | null = null;
  private locks = new Map<string, Promise<unknown>>();
  private pauseTicks = new Map<string, number>();
  private running = false;

  constructor(
    private readonly db: StorageAdapter,
    private readonly hooks: SimulatorHooks,
    private readonly intervalMs: number = 2500
  ) {}

  async ensureDemoMatch(): Promise<Match> {
    const demo = await this.db.upsertMatch(DEMO_MATCH_SEED);
    await this.db.deleteBallsBeforeCycle(demo.id, demo.currentCycle);
    for (const upcoming of getUpcomingMatchesSeed()) {
      await this.db.upsertMatch(upcoming);
    }
    return demo;
  }

  async endMatch(matchId: string, resultText?: string): Promise<Match> {
    return this.withMatchLock(matchId, async () => {
      const match = await this.db.getMatch(matchId);
      if (!match) throw new Error(`Match ${matchId} not found`);
      this.stop();
      const updated = await this.db.updateMatchState(matchId, {
        status: 'completed',
        resultText: resultText ?? match.resultText ?? 'Match concluded — check upcoming schedule',
      });
      this.hooks.onMatchStateChanged(updated);
      return updated;
    });
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => {
      void this.tickDemo().catch((err) => {
        console.error('[simulator] tick error:', err);
      });
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  private async withMatchLock<T>(matchId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(matchId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.locks.set(matchId, next);
    try {
      return await next;
    } finally {
      if (this.locks.get(matchId) === next) {
        this.locks.delete(matchId);
      }
    }
  }

  private async tickDemo(): Promise<void> {
    await this.stepMatch('demo');
  }

  async resetMatchCycle(matchId: string): Promise<Match> {
    return this.withMatchLock(matchId, async () => {
      const match = await this.db.getMatch(matchId);
      if (!match) throw new Error(`Match ${matchId} not found`);
      const updated = await this.db.updateMatchState(matchId, {
        status: 'live',
        currentInnings: 1,
        currentCycle: match.currentCycle + 1,
        resultText: null,
      });
      await this.db.deleteBallsBeforeCycle(matchId, updated.currentCycle);
      this.pauseTicks.delete(matchId);
      this.hooks.onMatchStateChanged(updated);
      return updated;
    });
  }

  async stepMatch(
    matchId: string,
    override?: CustomBallOverride
  ): Promise<{ ball: Ball | null; match: Match }> {
    return this.withMatchLock(matchId, async () => {
      let match = await this.db.getMatch(matchId);
      if (!match) throw new Error(`Match ${matchId} not found`);

      // Handle brief transitions cleanly when auto-looping demo
      if (match.status === 'innings_break') {
        match = await this.db.updateMatchState(matchId, {
          status: 'live',
          currentInnings: 2,
        });
        this.hooks.onMatchStateChanged(match);
      } else if (match.status === 'completed') {
        match = await this.db.updateMatchState(matchId, {
          status: 'live',
          currentInnings: 1,
          currentCycle: match.currentCycle + 1,
          resultText: null,
        });
        await this.db.deleteBallsBeforeCycle(matchId, match.currentCycle);
        this.pauseTicks.delete(matchId);
        this.hooks.onMatchStateChanged(match);
      }

      const cycleBalls = await this.db.getBallsForCycle(matchId, match.currentCycle);
      const scorecard = computeScorecard(match, cycleBalls);
      const innings = match.currentInnings;
      const innBalls = cycleBalls.filter((b) => b.innings === innings);
      const innCard = innings === 1 ? scorecard.innings1 : scorecard.innings2!;

      const battingSquad = innings === 1 ? INDIA_SQUAD : AUSTRALIA_SQUAD;
      const bowlingSquad = innings === 1 ? AUSTRALIA_SQUAD : INDIA_SQUAD;

      // Determine striker, non-striker, and bowler from previous ball state
      const { striker, nonStriker, bowler } = this.deriveCreaseParticipants(
        innBalls,
        battingSquad,
        bowlingSquad
      );

      const currentOver = Math.floor(innCard.legalBalls / 6) + 1;
      const currentLegalInOver = innCard.legalBalls % 6;

      const outcome: DeliveryOutcome = override
        ? {
            runsBat: override.runsBat ?? 1,
            extraType: override.extraType ?? null,
            runsExtra:
              override.runsExtra ??
              (override.extraType === 'wide' || override.extraType === 'no_ball' ? 1 : 0),
            isLegal: override.extraType !== 'wide' && override.extraType !== 'no_ball',
            isWicket: Boolean(override.isWicket),
            wicketKind: override.isWicket ? override.wicketKind ?? 'caught' : null,
            shotType: override.shotType ?? 'clean strike',
          }
        : generateWeightedOutcome(currentOver, innCard.wickets);

      const totalRunsThisBall = outcome.runsBat + outcome.runsExtra;
      const newInningsRuns = innCard.runs + totalRunsThisBall;
      const newInningsWickets = innCard.wickets + (outcome.isWicket ? 1 : 0);
      const newLegalBalls = innCard.legalBalls + (outcome.isLegal ? 1 : 0);
      const ballInOver = outcome.isLegal ? currentLegalInOver + 1 : currentLegalInOver;
      const oversDisplay = formatOvers(newLegalBalls);
      const runRate = computeRunRate(newInningsRuns, newLegalBalls);

      const dismissedBatter = outcome.isWicket ? striker : null;

      const ballInput: NewBallInput = {
        matchId,
        cycle: match.currentCycle,
        innings,
        over: currentOver,
        ballInOver,
        legalBallNumber: newLegalBalls,
        battingTeam: battingSquad.teamName,
        bowlingTeam: bowlingSquad.teamName,
        striker,
        nonStriker,
        bowler,
        runsBat: outcome.runsBat,
        runsExtra: outcome.runsExtra,
        totalRuns: totalRunsThisBall,
        extraType: outcome.extraType,
        isLegal: outcome.isLegal,
        isWicket: outcome.isWicket,
        wicketKind: outcome.wicketKind,
        dismissedBatter,
        shotType: outcome.shotType,
        commentary: null,
        totalInningsRuns: newInningsRuns,
        totalInningsWickets: newInningsWickets,
        oversDisplay,
        runRate,
      };

      const savedBall = await this.db.appendBall(ballInput);
      this.hooks.onBallCommitted(savedBall, match);

      const overCompleted = outcome.isLegal && newLegalBalls % 6 === 0;
      const allOut = newInningsWickets >= 10;
      const maxOversReached = newLegalBalls >= match.maxOvers * 6;
      const targetChased =
        innings === 2 && scorecard.target !== null && newInningsRuns >= scorecard.target;
      const inningsEnded = allOut || maxOversReached || targetChased;

      // Score predictions when the over finishes OR the innings ends mid-over
      if (overCompleted || inningsEnded) {
        const allInningsBalls = [...innBalls, savedBall];
        const overRuns = allInningsBalls
          .filter((b) => b.over === currentOver)
          .reduce((sum, b) => sum + b.totalRuns, 0);
        await this.scoreOverPredictions(matchId, match.currentCycle, innings, currentOver, overRuns);
      }

      if (inningsEnded) {
        const allInningsBalls = [...innBalls, savedBall];
        if (innings === 1) {
          void this.hooks
            .onInningsEnded(
              match,
              1,
              battingSquad.teamName,
              newInningsRuns,
              newInningsWickets,
              oversDisplay,
              allInningsBalls
            )
            .catch((err) => {
              console.error('[simulator] innings 1 summary failed:', err);
            });
          match = await this.db.updateMatchState(matchId, {
            status: 'innings_break',
            currentInnings: 2,
          });
          this.hooks.onMatchStateChanged(match);
        } else {
          void this.hooks
            .onInningsEnded(
              match,
              2,
              battingSquad.teamName,
              newInningsRuns,
              newInningsWickets,
              oversDisplay,
              allInningsBalls
            )
            .catch((err) => {
              console.error('[simulator] innings 2 summary failed:', err);
            });
          const inn1Runs = scorecard.innings1.runs;
          let resultText: string;
          if (newInningsRuns > inn1Runs) {
            resultText = `${battingSquad.teamName} won by ${10 - newInningsWickets} wickets`;
          } else if (newInningsRuns === inn1Runs) {
            resultText = 'Match Tied';
          } else {
            resultText = `${bowlingSquad.teamName} won by ${inn1Runs - newInningsRuns} runs`;
          }
          match = await this.db.updateMatchState(matchId, {
            status: 'completed',
            resultText,
          });
          this.hooks.onMatchStateChanged(match);
        }
      }

      return { ball: savedBall, match };
    });
  }

  private async scoreOverPredictions(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number,
    actualRuns: number
  ): Promise<void> {
    const pending = await this.db.getPendingPredictionsForOver(matchId, cycle, innings, over);
    if (pending.length === 0) return;

    const actualBucket = runsToBucket(actualRuns);
    for (const pred of pending) {
      const pts = scorePredictionBucket(pred.bucket, actualBucket);
      await this.db.scorePrediction(pred.id, pts, actualRuns, actualBucket);
    }

    const leaderboard = await this.db.getLeaderboard(matchId, cycle);
    this.hooks.onLeaderboardUpdated(matchId, leaderboard, {
      innings,
      over,
      actualRuns,
      actualBucket,
    });
  }

  private deriveCreaseParticipants(
    innBalls: Ball[],
    battingSquad: Squad,
    bowlingSquad: Squad
  ): { striker: string; nonStriker: string; bowler: string } {
    if (innBalls.length === 0) {
      return {
        striker: battingSquad.batters[0],
        nonStriker: battingSquad.batters[1],
        bowler: bowlingSquad.bowlers[0],
      };
    }

    const dismissed = new Set<string>();
    let striker = battingSquad.batters[0];
    let nonStriker = battingSquad.batters[1];
    let nextBatterIdx = 2;

    for (const b of innBalls) {
      striker = b.striker;
      nonStriker = b.nonStriker;

      // Rotate strike on odd bat/bye/leg-bye runs
      const runningRuns = b.extraType === 'wide' ? Math.max(0, b.runsExtra - 1) : b.runsBat + (b.extraType === 'bye' || b.extraType === 'leg_bye' ? b.runsExtra : 0);
      if (runningRuns % 2 === 1) {
        [striker, nonStriker] = [nonStriker, striker];
      }

      if (b.isWicket && b.dismissedBatter) {
        dismissed.add(b.dismissedBatter);
        const incoming =
          battingSquad.batters[nextBatterIdx] ??
          battingSquad.batters.find((p) => !dismissed.has(p) && p !== striker && p !== nonStriker) ??
          `Batter ${nextBatterIdx + 1}`;
        nextBatterIdx += 1;
        if (b.dismissedBatter === striker) {
          striker = incoming;
        } else {
          nonStriker = incoming;
        }
      }

      // End of over strike swap
      if (b.isLegal && b.legalBallNumber % 6 === 0) {
        [striker, nonStriker] = [nonStriker, striker];
      }
    }

    const lastBall = innBalls[innBalls.length - 1];
    const legalBalls = innBalls.filter((b) => b.isLegal).length;
    const currentOverIndex = Math.floor(legalBalls / 6);
    const prevOverIndex = Math.floor((legalBalls - (lastBall.isLegal ? 1 : 0)) / 6);
    let bowler = lastBall.bowler;
    if (legalBalls % 6 === 0 && legalBalls > 0 && currentOverIndex !== prevOverIndex) {
      // Pick a different bowler for the new over
      const candidates = bowlingSquad.bowlers.filter((bw) => bw !== lastBall.bowler);
      bowler = candidates[currentOverIndex % candidates.length];
    } else if (legalBalls === 0) {
      bowler = bowlingSquad.bowlers[0];
    } else {
      // Ensure bowler rotates cleanly per over
      const overBowlerIdx = currentOverIndex % bowlingSquad.bowlers.length;
      const expected = bowlingSquad.bowlers[overBowlerIdx];
      if (lastBall.legalBallNumber % 6 === 0 && lastBall.isLegal) {
        bowler = expected === lastBall.bowler
          ? bowlingSquad.bowlers[(overBowlerIdx + 1) % bowlingSquad.bowlers.length]
          : expected;
      }
    }

    return { striker, nonStriker, bowler };
  }
}

export function createMatchId(): string {
  return crypto.randomUUID();
}
