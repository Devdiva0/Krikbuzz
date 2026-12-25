import {
  Ball,
  ChatMessage,
  EnrichedMatch,
  LeaderboardEntry,
  MatchDetailsResponse,
  Prediction,
  PredictionBucket,
  User,
} from './types';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly reason?: string
  ) {
    super(message);
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data.error || `Request failed (${res.status})`,
      data.reason
    );
  }
  return data as T;
}

export const api = {
  signup: (email: string, password: string, name: string) =>
    request<{ token: string; user: User }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    }),

  login: (email: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  getMatches: () => request<{ matches: EnrichedMatch[] }>('/api/matches'),

  getMatchDetails: (matchId: string) =>
    request<MatchDetailsResponse>(`/api/matches/${encodeURIComponent(matchId)}`),

  getBallsSince: (matchId: string, since: number) =>
    request<{ balls: Ball[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`
    ),

  getPredictions: (matchId: string, token: string) =>
    request<{ predictions: Prediction[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {},
      token
    ),

  createPrediction: (
    matchId: string,
    innings: 1 | 2,
    over: number,
    bucket: PredictionBucket,
    token: string
  ) =>
    request<{ prediction: Prediction }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {
        method: 'POST',
        body: JSON.stringify({ innings, over, bucket }),
      },
      token
    ),

  getLeaderboard: (matchId: string) =>
    request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    ),

  sendChat: (matchId: string, text: string, token: string) =>
    request<{ message: ChatMessage }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      },
      token
    ),

  askMatch: (matchId: string, question: string) =>
    request<{ answer: string }>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),

  simulate: (
    matchId: string,
    body: Record<string, unknown>,
    token: string
  ) =>
    request<{ ball?: Ball | null; match: unknown; simulatorRunning?: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      token
    ),

  getVapidKey: () => request<{ publicKey: string }>('/api/push/vapid-key'),

  subscribePush: (subscription: PushSubscriptionJSON, matchId: string, token?: string | null) =>
    request<{ ok: boolean }>(
      '/api/push/subscribe',
      {
        method: 'POST',
        body: JSON.stringify({ subscription, matchId }),
      },
      token
    ),
};

const OFFLINE_SNAPSHOT_KEY = 'krikbuzz_offline_snapshot_v1';

export function saveOfflineSnapshot(snapshot: MatchDetailsResponse): void {
  try {
    localStorage.setItem(
      OFFLINE_SNAPSHOT_KEY,
      JSON.stringify({ savedAt: new Date().toISOString(), snapshot })
    );
  } catch {
    // Ignore quota errors
  }
}

export function loadOfflineSnapshot(): {
  savedAt: string;
  snapshot: MatchDetailsResponse;
} | null {
  try {
    const raw = localStorage.getItem(OFFLINE_SNAPSHOT_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as { savedAt: string; snapshot: MatchDetailsResponse };
  } catch {
    return null;
  }
}
