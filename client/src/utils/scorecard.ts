import {
  Ball,
  BatterStats,
  BowlerStats,
  FallOfWicket,
  InningsScorecard,
  Match,
  MatchScorecard,
  OverSummary,
  PredictionBucket,
} from '../types';

function runsToBucket(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs / legalBalls) * 6).toFixed(2));
}

export function formatBallBadge(ball: Ball): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return ball.totalRuns > 1 ? `${ball.totalRuns}wd` : 'wd';
  if (ball.extraType === 'no_ball') return ball.runsBat > 0 ? `${ball.runsBat}+nb` : 'nb';
  if (ball.extraType === 'bye') return `${ball.totalRuns}b`;
  if (ball.extraType === 'leg_bye') return `${ball.totalRuns}lb`;
  return String(ball.runsBat);
}

export function formatOverBallLabel(ball: Ball): string {
  const overPrefix = `${ball.over - 1}.${ball.ballInOver}`;
  if (ball.extraType === 'wide') return `${overPrefix}wd`;
  if (ball.extraType === 'no_ball') return `${overPrefix}nb`;
  return overPrefix;
}

function buildInnings(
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
      b = { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, isOut: false, dismissalText: null };
      batterMap.set(name, b);
    }
    return b;
  };

  const ensureBowler = (name: string): BowlerStats => {
    let bw = bowlerMap.get(name);
    if (!bw) {
      bw = { name, balls: 0, overs: '0.0', runs: 0, wickets: 0, economy: 0, wides: 0, noBalls: 0 };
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
    if (ball.extraType !== 'wide') striker.balls += 1;
    striker.runs += ball.runsBat;
    if (ball.runsBat === 4) striker.fours += 1;
    if (ball.runsBat === 6) striker.sixes += 1;
    striker.strikeRate = striker.balls > 0 ? Number(((striker.runs / striker.balls) * 100).toFixed(1)) : 0;

    const bowler = ensureBowler(ball.bowler);
    if (ball.isLegal) bowler.balls += 1;
    if (ball.extraType === 'wide') bowler.wides += 1;
    if (ball.extraType === 'no_ball') bowler.noBalls += 1;
    const bowlerConceded = ball.extraType === 'bye' || ball.extraType === 'leg_bye' ? 0 : ball.totalRuns;
    bowler.runs += bowlerConceded;
    if (ball.isWicket && ball.wicketKind !== 'run_out') bowler.wickets += 1;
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

export function computeClientScorecard(match: Match, cycleBalls: Ball[]): MatchScorecard {
  const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
  const inn2Balls = cycleBalls.filter((b) => b.innings === 2);

  const innings1 = buildInnings(1, match.teamA, match.teamB, inn1Balls);
  const hasInnings2 = match.currentInnings === 2 || inn2Balls.length > 0;
  const innings2 = hasInnings2 ? buildInnings(2, match.teamB, match.teamA, inn2Balls) : null;

  const activeInnings = match.currentInnings === 2 && innings2 ? innings2 : innings1;
  const activeBalls = match.currentInnings === 2 ? inn2Balls : inn1Balls;

  const currentOver = Math.min(match.maxOvers, Math.floor(activeInnings.legalBalls / 6) + 1);
  const startedOvers = new Set(activeBalls.map((b) => b.over));
  let nextPredictableOver = 1;
  while (startedOvers.has(nextPredictableOver) && nextPredictableOver <= match.maxOvers) {
    nextPredictableOver += 1;
  }

  const lastBall = activeBalls[activeBalls.length - 1] ?? null;
  const target = match.currentInnings === 2 ? innings1.runs + 1 : null;
  const runsNeeded = target !== null && innings2 ? Math.max(0, target - innings2.runs) : null;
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
