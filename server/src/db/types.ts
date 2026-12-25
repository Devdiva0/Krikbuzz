export type UserRole = 'fan' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  passwordHash: string;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export type MatchStatus = 'live' | 'innings_break' | 'completed' | 'upcoming';
export type ExtraType = 'wide' | 'no_ball' | 'bye' | 'leg_bye' | null;
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped' | null;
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
  createdAt: string;
}

export interface Ball {
  id: string;
  matchId: string;
  cycle: number;
  seq: number;
  innings: 1 | 2;
  over: number; // 1-based over number (1..maxOvers)
  ballInOver: number; // 1..6 for legal deliveries (or current legal count + 1 for extras)
  legalBallNumber: number; // 1..120 in T20 innings
  battingTeam: string;
  bowlingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  runsExtra: number;
  totalRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketKind: WicketKind;
  dismissedBatter: string | null;
  shotType: string | null;
  commentary: string | null;
  totalInningsRuns: number;
  totalInningsWickets: number;
  oversDisplay: string;
  runRate: number;
  createdAt: string;
}

export interface NewBallInput {
  matchId: string;
  cycle: number;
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
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketKind: WicketKind;
  dismissedBatter: string | null;
  shotType: string | null;
  commentary: string | null;
  totalInningsRuns: number;
  totalInningsWickets: number;
  oversDisplay: string;
  runRate: number;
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

export interface PushSubscriptionRecord {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userId: string | null;
  matchId: string;
  createdAt: string;
}

export interface StorageAdapter {
  init(): Promise<void>;
  close(): Promise<void>;

  // Users
  createUser(user: Omit<User, 'createdAt'>): Promise<User>;
  findUserByEmail(email: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;

  // Matches
  upsertMatch(match: Omit<Match, 'createdAt'>): Promise<Match>;
  getMatches(): Promise<Match[]>;
  getMatch(id: string): Promise<Match | null>;
  updateMatchState(
    matchId: string,
    patch: Partial<Pick<Match, 'status' | 'currentInnings' | 'currentCycle' | 'resultText'>>
  ): Promise<Match>;

  // Balls
  appendBall(ball: NewBallInput): Promise<Ball>;
  getBallsSince(
    matchId: string,
    sinceSeq: number,
    options?: { cycle?: number; limit?: number }
  ): Promise<Ball[]>;
  getBallsForCycle(matchId: string, cycle: number): Promise<Ball[]>;
  deleteBallsBeforeCycle(matchId: string, cycle: number): Promise<void>;
  updateBallCommentary(matchId: string, seq: number, commentary: string): Promise<void>;
  hasOverStarted(matchId: string, cycle: number, innings: 1 | 2, over: number): Promise<boolean>;

  // Predictions & Leaderboard
  createPrediction(input: {
    id: string;
    matchId: string;
    cycle: number;
    userId: string;
    userName: string;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }): Promise<Prediction>;
  getPredictionsForUser(matchId: string, cycle: number, userId: string): Promise<Prediction[]>;
  getPendingPredictionsForOver(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number
  ): Promise<Prediction[]>;
  scorePrediction(
    predictionId: string,
    pointsAwarded: number,
    actualRuns: number,
    actualBucket: PredictionBucket
  ): Promise<void>;
  getLeaderboard(matchId: string, cycle?: number): Promise<LeaderboardEntry[]>;

  // Chat
  createChatMessage(msg: Omit<ChatMessage, 'createdAt'>): Promise<ChatMessage>;
  getRecentChatMessages(matchId: string, limit?: number): Promise<ChatMessage[]>;

  // Innings summaries
  saveInningsSummary(summary: Omit<InningsSummary, 'createdAt'>): Promise<InningsSummary>;
  getInningsSummaries(matchId: string, cycle?: number): Promise<InningsSummary[]>;

  // Web Push
  savePushSubscription(sub: Omit<PushSubscriptionRecord, 'createdAt'>): Promise<void>;
  getPushSubscriptions(matchId: string): Promise<PushSubscriptionRecord[]>;
  deletePushSubscription(endpoint: string): Promise<void>;
}
