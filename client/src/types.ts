export type UserRole = 'fan' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export type MatchStatus = 'live' | 'innings_break' | 'completed' | 'upcoming';
export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface Match {
  id: string;
  title: string;
  shortTitle: string;
  format: string;
  series: string | null;
  venue: string;
  teamA: string;
  teamB: string;
  teamAShort: string;
  teamBShort: string;
  maxOvers: number;
  status: MatchStatus;
  currentInnings: 1 | 2;
  currentCycle: number;
  lastSeq: number;
  resultText: string | null;
  scheduledAt: string | null;
}

export interface EnrichedMatch extends Match {
  scorecard?: MatchScorecard;
}

export interface Ball {
  id: string;
  matchId: string;
  cycle: number;
  seq: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  legalBallNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  runsExtra: number;
  totalRuns: number;
  extraType: 'wide' | 'no_ball' | 'bye' | 'leg_bye' | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketKind: string | null;
  dismissedBatter: string | null;
  shotType: string | null;
  commentary: string | null;
  totalInningsRuns: number;
  totalInningsWickets: number;
  oversDisplay: string;
  runRate: number;
  createdAt: string;
}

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
  status: MatchStatus;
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

export interface Prediction {
  id: string;
  matchId: string;
  cycle: number;
  userId: string;
  userName: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  pointsAwarded: number | null;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictionsCount: number;
  exactHits: number;
  closeHits: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  text: string;
  createdAt: string;
}

export interface InningsSummary {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  battingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  highlights: string[];
  createdAt: string;
}

export interface MatchDetailsResponse {
  match: Match;
  scorecard: MatchScorecard;
  recentChat: ChatMessage[];
  leaderboard: LeaderboardEntry[];
  inningsSummaries: InningsSummary[];
  simulatorRunning: boolean;
}
