import { Ball, Match, PredictionBucket } from '../db/types.js';

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissalText: string | null;
}

export interface BowlerStats {
  name: string;
  balls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
}

export interface OverSummary {
  over: number;
  runs: number;
  wickets: number;
  balls: string[];
  bucket: PredictionBucket;
  completed: boolean;
}

export interface FallOfWicket {
  wicketNumber: number;
  score: number;
  overs: string;
  batter: string;
  bowler: string;
  kind: string;
}

export interface InningsScorecard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  batters: BatterStats[];
  bowlers: BowlerStats[];
  fallOfWickets: FallOfWicket[];
  oversList: OverSummary[];
}

export interface MatchScorecard {
  matchId: string;
  cycle: number;
  status: Match['status'];
  currentInnings: 1 | 2;
  currentOver: number;
  nextPredictableOver: number;
  maxOvers: number;
  resultText: string | null;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
  striker: string | null;
  nonStriker: string | null;
  bowler: string | null;
  recentBalls: string[];
  innings1: InningsScorecard;
  innings2: InningsScorecard | null;
  activeInnings: InningsScorecard;
}

const BUCKET_ORDER: PredictionBucket[] = ['0-5', '6-10', '11+'];

export function runsToBucket(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePredictionBucket(
  predicted: PredictionBucket,
  actual: PredictionBucket
): number {
  const idxPred = BUCKET_ORDER.indexOf(predicted);
  const idxActual = BUCKET_ORDER.indexOf(actual);
  if (idxPred === -1 || idxActual === -1) return 0;
  const diff = Math.abs(idxPred - idxActual);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export function formatOvers(legalBalls: number): string {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs / legalBalls) * 6).toFixed(2));
}

export function formatBallBadge(ball: Ball): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') {
    return ball.totalRuns > 1 ? `${ball.totalRuns}wd` : 'wd';
  }
  if (ball.extraType === 'no_ball') {
    return ball.runsBat > 0 ? `${ball.runsBat}+nb` : 'nb';
  }
  if (ball.extraType === 'bye') return `${ball.totalRuns}b`;
  if (ball.extraType === 'leg_bye') return `${ball.totalRuns}lb`;
  return String(ball.runsBat);
}

function buildInningsScorecard(
  innings: 1 | 2,
  battingTeam: string,
  bowlingTeam: string,
  balls: Ball[]
): InningsScorecard {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras = { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 };

  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const overMap = new Map<number, { runs: number; wickets: number; legal: number; balls: string[] }>();
  const fallOfWickets: FallOfWicket[] = [];

  const ensureBatter = (name: string): BatterStats => {
    let b = batterMap.get(name);
    if (!b) {
      b = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissalText: null,
      };
      batterMap.set(name, b);
    }
    return b;
  };

  const ensureBowler = (name: string): BowlerStats => {
    let bw = bowlerMap.get(name);
    if (!bw) {
      bw = {
        name,
        balls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        economy: 0,
        wides: 0,
        noBalls: 0,
      };
      bowlerMap.set(name, bw);
    }
    return bw;
  };

  for (const ball of balls) {
    runs += ball.totalRuns;
    if (ball.isLegal) legalBalls += 1;
    if (ball.isWicket) wickets += 1;

    extras.total += ball.runsExtra;
    if (ball.extraType === 'wide') extras.wides += ball.runsExtra;
    if (ball.extraType === 'no_ball') extras.noBalls += ball.runsExtra;
    if (ball.extraType === 'bye') extras.byes += ball.runsExtra;
    if (ball.extraType === 'leg_bye') extras.legByes += ball.runsExtra;

    const striker = ensureBatter(ball.striker);
    ensureBatter(ball.nonStriker);

    // Wides do not count as a ball faced by the batter; no-balls do count as faced
    if (ball.extraType !== 'wide') {
      striker.balls += 1;
    }
    striker.runs += ball.runsBat;
    if (ball.runsBat === 4) striker.fours += 1;
    if (ball.runsBat === 6) striker.sixes += 1;
    striker.strikeRate =
      striker.balls > 0 ? Number(((striker.runs / striker.balls) * 100).toFixed(1)) : 0;

    const bowler = ensureBowler(ball.bowler);
    if (ball.isLegal) bowler.balls += 1;
    if (ball.extraType === 'wide') bowler.wides += 1;
    if (ball.extraType === 'no_ball') bowler.noBalls += 1;
    // Byes and leg-byes are not charged against the bowler
    const bowlerConceded =
      ball.extraType === 'bye' || ball.extraType === 'leg_bye' ? 0 : ball.totalRuns;
    bowler.runs += bowlerConceded;
    if (ball.isWicket && ball.wicketKind !== 'run_out') {
      bowler.wickets += 1;
    }
    bowler.overs = formatOvers(bowler.balls);
    bowler.economy = bowler.balls > 0 ? Number(((bowler.runs / bowler.balls) * 6).toFixed(2)) : 0;

    if (ball.isWicket && ball.dismissedBatter) {
      const dismissed = ensureBatter(ball.dismissedBatter);
      dismissed.isOut = true;
      dismissed.dismissalText =
        ball.wicketKind === 'bowled'
          ? `b ${ball.bowler}`
          : ball.wicketKind === 'lbw'
            ? `lbw b ${ball.bowler}`
            : ball.wicketKind === 'caught'
              ? `c field b ${ball.bowler}`
              : ball.wicketKind === 'stumped'
                ? `st wk b ${ball.bowler}`
                : `run out (${ball.bowler})`;
      fallOfWickets.push({
        wicketNumber: wickets,
        score: runs,
        overs: formatOvers(legalBalls),
        batter: ball.dismissedBatter,
        bowler: ball.bowler,
        kind: ball.wicketKind || 'out',
      });
    }

    let ov = overMap.get(ball.over);
    if (!ov) {
      ov = { runs: 0, wickets: 0, legal: 0, balls: [] };
      overMap.set(ball.over, ov);
    }
    ov.runs += ball.totalRuns;
    if (ball.isWicket) ov.wickets += 1;
    if (ball.isLegal) ov.legal += 1;
    ov.balls.push(formatBallBadge(ball));
  }

  const oversList: OverSummary[] = Array.from(overMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([over, ov]) => ({
      over,
      runs: ov.runs,
      wickets: ov.wickets,
      balls: ov.balls,
      bucket: runsToBucket(ov.runs),
      completed: ov.legal >= 6,
    }));

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: computeRunRate(runs, legalBalls),
    extras,
    batters: Array.from(batterMap.values()),
    bowlers: Array.from(bowlerMap.values()),
    fallOfWickets,
    oversList,
  };
}

export function computeScorecard(match: Match, cycleBalls: Ball[]): MatchScorecard {
  const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
  const inn2Balls = cycleBalls.filter((b) => b.innings === 2);

  const innings1 = buildInningsScorecard(1, match.teamA, match.teamB, inn1Balls);
  const hasInnings2 = match.currentInnings === 2 || inn2Balls.length > 0;
  const innings2 = hasInnings2
    ? buildInningsScorecard(2, match.teamB, match.teamA, inn2Balls)
    : null;

  const activeInnings = match.currentInnings === 2 && innings2 ? innings2 : innings1;
  const activeBalls = match.currentInnings === 2 ? inn2Balls : inn1Balls;

  const completedOvers = Math.floor(activeInnings.legalBalls / 6);
  const currentOver = Math.min(match.maxOvers, completedOvers + 1);

  // An over is locked as soon as any ball in that over has been bowled.
  const startedOvers = new Set(activeBalls.map((b) => b.over));
  let nextPredictableOver = 1;
  while (startedOvers.has(nextPredictableOver) && nextPredictableOver <= match.maxOvers) {
    nextPredictableOver += 1;
  }

  const lastBall = activeBalls[activeBalls.length - 1] ?? null;
  const target = match.currentInnings === 2 ? innings1.runs + 1 : null;
  const runsNeeded =
    target !== null && innings2 ? Math.max(0, target - innings2.runs) : null;
  const ballsRemaining =
    match.currentInnings === 2 && innings2
      ? Math.max(0, match.maxOvers * 6 - innings2.legalBalls)
      : null;
  const requiredRunRate =
    runsNeeded !== null && ballsRemaining !== null && ballsRemaining > 0
      ? Number(((runsNeeded / ballsRemaining) * 6).toFixed(2))
      : null;

  return {
    matchId: match.id,
    cycle: match.currentCycle,
    status: match.status,
    currentInnings: match.currentInnings,
    currentOver,
    nextPredictableOver,
    maxOvers: match.maxOvers,
    resultText: match.resultText,
    target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    striker: lastBall?.striker ?? null,
    nonStriker: lastBall?.nonStriker ?? null,
    bowler: lastBall?.bowler ?? null,
    recentBalls: activeBalls.slice(-12).map(formatBallBadge),
    innings1,
    innings2,
    activeInnings,
  };
}
