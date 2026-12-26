import { Ball, ChatMessage, Match } from './db/types.js';
import { InningsScorecard, MatchScorecard } from './cricket/engine.js';

export interface LegacyBallFields {
  batter: string;
  extras: number;
  legal: boolean;
  wicket: boolean;
  dismissed: string | null;
  score: {
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
  };
  commentarySource: string | null;
}

export type LegacyBall = Omit<Ball, 'extraType' | 'over'> &
  LegacyBallFields & {
    over: number;
    extraType: 'wd' | 'nb' | 'b' | 'lb' | null;
  };

const LEGACY_TEAM_NAMES: Record<string, string> = {
  India: 'Mumbai Mavericks',
  Australia: 'Chennai Chargers',
};

const LEGACY_PLAYER_NAMES: Record<string, string> = {
  'Rohit Sharma': 'Rohan Desai',
  'Yashasvi Jaiswal': 'Arjun Mehta',
  'Virat Kohli': 'Kabir Shah',
  'Suryakumar Yadav': 'Vikram Rao',
  'Rishabh Pant': 'Ishaan Kulkarni',
  'Hardik Pandya': 'Neel Patil',
  'Ravindra Jadeja': 'Aditya Joshi',
  'Axar Patel': 'Sameer Khan',
  'Kuldeep Yadav': 'Yash Pawar',
  'Jasprit Bumrah': 'Dev Nair',
  'Arshdeep Singh': 'Tanmay Gokhale',
  'Travis Head': 'Karthik Iyer',
  'Mitchell Marsh': 'Pranav Raghavan',
  'Steve Smith': 'Siddharth Menon',
  'Glenn Maxwell': 'Aravind Kumar',
  'Marcus Stoinis': 'Harish Babu',
  'Tim David': 'Naveen Subramanian',
  'Josh Inglis': 'Gokul Rajan',
  'Pat Cummins': 'Vignesh Murali',
  'Mitchell Starc': 'Ashwath Ramesh',
  'Adam Zampa': 'Surya Prakash',
  'Josh Hazlewood': 'Balaji Venkat',
};

function mapTeam(name: string): string {
  return LEGACY_TEAM_NAMES[name] ?? name;
}

function mapPlayer(name: string): string {
  return LEGACY_PLAYER_NAMES[name] ?? name;
}

function mapExtraType(
  extraType: Ball['extraType']
): 'wd' | 'nb' | 'b' | 'lb' | null {
  if (extraType === 'wide') return 'wd';
  if (extraType === 'no_ball') return 'nb';
  if (extraType === 'bye') return 'b';
  if (extraType === 'leg_bye') return 'lb';
  return null;
}

export function toLegacyBall(ball: Ball): LegacyBall {
  const legacyOver = ball.over > 10 ? ((ball.over - 1) % 10) + 1 : ball.over;
  return {
    ...ball,
    over: Math.max(0, legacyOver - 1),
    extraType: mapExtraType(ball.extraType),
    battingTeam: mapTeam(ball.battingTeam),
    bowlingTeam: mapTeam(ball.bowlingTeam),
    batter: mapPlayer(ball.striker),
    nonStriker: mapPlayer(ball.nonStriker),
    bowler: mapPlayer(ball.bowler),
    extras: ball.runsExtra,
    legal: ball.isLegal,
    wicket: ball.isWicket,
    dismissed: ball.dismissedBatter ? mapPlayer(ball.dismissedBatter) : null,
    score: {
      runs: ball.totalInningsRuns,
      wickets: ball.totalInningsWickets,
      overs: ball.oversDisplay,
      runRate: ball.runRate,
    },
    commentarySource: null,
  };
}

function mapInnings(
  innings: InningsScorecard,
  scorecard: MatchScorecard,
  active: boolean
) {
  const overRuns = innings.oversList.slice(-10);
  const runs = overRuns.reduce((sum, over) => sum + over.runs, 0);
  const wickets = overRuns.reduce((sum, over) => sum + over.wickets, 0);
  const legalBalls = Math.min(60, innings.legalBalls);
  const fours = innings.batters.reduce((sum, batter) => sum + batter.fours, 0);
  const sixes = innings.batters.reduce((sum, batter) => sum + batter.sixes, 0);

  return {
    innings: innings.innings,
    battingTeam: mapTeam(innings.battingTeam),
    bowlingTeam: mapTeam(innings.bowlingTeam),
    runs,
    wickets,
    legalBalls,
    overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
    runRate: legalBalls === 0 ? 0 : Number(((runs / legalBalls) * 6).toFixed(2)),
    extras: {
      wd: innings.extras.wides,
      nb: innings.extras.noBalls,
      b: innings.extras.byes,
      lb: innings.extras.legByes,
      total: innings.extras.total,
    },
    fours,
    sixes,
    batters: innings.batters.map((batter) => ({
      name: mapPlayer(batter.name),
      runs: batter.runs,
      balls: batter.balls,
      fours: batter.fours,
      sixes: batter.sixes,
      out: batter.isOut,
      howOut: batter.dismissalText,
      strikeRate: batter.strikeRate,
    })),
    bowlers: innings.bowlers.map((bowler) => ({
      name: mapPlayer(bowler.name),
      legalBalls: bowler.balls,
      overs: bowler.overs,
      runs: bowler.runs,
      wickets: bowler.wickets,
      economy: bowler.economy,
    })),
    striker: active && scorecard.striker ? mapPlayer(scorecard.striker) : null,
    nonStriker: active && scorecard.nonStriker ? mapPlayer(scorecard.nonStriker) : null,
    currentBowler: active && scorecard.bowler ? mapPlayer(scorecard.bowler) : null,
    overRuns: overRuns.map((over) => ({
      over: (over.over - 1) % 10,
      runs: over.runs,
      wickets: over.wickets,
      complete: over.completed,
    })),
    fallOfWickets: innings.fallOfWickets.map((wicket) => ({
      wicketNumber: wicket.wicketNumber,
      score: wicket.score,
      overLabel: wicket.overs,
      batter: mapPlayer(wicket.batter),
      kind: wicket.kind,
    })),
    partnerships: [],
  };
}

export function toLegacyMatchState(
  match: Match,
  scorecard: MatchScorecard,
  balls: Ball[]
) {
  const innings = [mapInnings(scorecard.innings1, scorecard, match.currentInnings === 1)];
  if (scorecard.innings2) {
    innings.push(mapInnings(scorecard.innings2, scorecard, match.currentInnings === 2));
  }

  const legacyMaxOvers = match.id === 'demo' ? 10 : match.maxOvers;
  const activeOver =
    match.id === 'demo'
      ? ((scorecard.nextPredictableOver - 1) % legacyMaxOvers) + 1
      : scorecard.nextPredictableOver;
  const nextOver =
    activeOver <= legacyMaxOvers
      ? { innings: match.currentInnings, over: activeOver - 1 }
      : null;
  const activeInnings = innings[innings.length - 1];
  const target =
    match.currentInnings === 2 ? innings[0].runs + 1 : null;
  const runsNeeded = target === null ? null : Math.max(0, target - activeInnings.runs);
  const ballsRemaining =
    target === null ? null : Math.max(0, legacyMaxOvers * 6 - activeInnings.legalBalls);
  const requiredRunRate =
    runsNeeded !== null && ballsRemaining !== null && ballsRemaining > 0
      ? Number(((runsNeeded / ballsRemaining) * 6).toFixed(2))
      : null;

  return {
    matchId: match.id,
    cycle: match.currentCycle,
    teams: [mapTeam(match.teamA), mapTeam(match.teamB)],
    oversPerInnings: legacyMaxOvers,
    innings,
    currentInnings: match.currentInnings,
    target,
    requiredRunRate,
    result: match.resultText,
    firstSeq: balls[0]?.seq ?? null,
    lastSeq: match.lastSeq,
    nextOver,
    nextMatchOver:
      match.id === 'demo' && match.currentInnings === 2
        ? { cycle: match.currentCycle + 1, innings: 1, over: 0 }
        : null,
  };
}

export function toLegacyChatMessage(message: ChatMessage) {
  return {
    ...message,
    name: message.userName,
    role: message.userRole,
  };
}
