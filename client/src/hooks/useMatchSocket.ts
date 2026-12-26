import { useEffect, useRef, useState } from 'react';
import { Ball, ChatMessage, InningsSummary, LeaderboardEntry, Match } from '../types';

export type WsStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

interface UseMatchSocketOptions {
  matchId: string;
  initialSeq: number;
  enabled: boolean;
  onBall: (ball: Ball, isLive: boolean) => void;
  onCommentary: (seq: number, commentary: string) => void;
  onChat: (message: ChatMessage) => void;
  onLeaderboard: (
    leaderboard: LeaderboardEntry[],
    scoredOver?: { innings: 1 | 2; over: number; actualRuns: number; actualBucket: string }
  ) => void;
  onInningsSummary: (summary: InningsSummary) => void;
  onMatchState: (match: Match) => void;
}

export function useMatchSocket(options: UseMatchSocketOptions) {
  const {
    matchId,
    initialSeq,
    enabled,
    onBall,
    onCommentary,
    onChat,
    onLeaderboard,
    onInningsSummary,
    onMatchState,
  } = options;

  const [wsStatus, setWsStatus] = useState<WsStatus>('connecting');
  const [lastSeq, setLastSeq] = useState<number>(initialSeq);
  const lastSeqRef = useRef<number>(initialSeq);

  const callbacksRef = useRef({
    onBall,
    onCommentary,
    onChat,
    onLeaderboard,
    onInningsSummary,
    onMatchState,
  });
  callbacksRef.current = {
    onBall,
    onCommentary,
    onChat,
    onLeaderboard,
    onInningsSummary,
    onMatchState,
  };

  useEffect(() => {
    if (initialSeq > lastSeqRef.current) {
      lastSeqRef.current = initialSeq;
      setLastSeq(initialSeq);
    }
  }, [initialSeq]);

  useEffect(() => {
    if (!enabled) return;

    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      if (!navigator.onLine) {
        setWsStatus('offline');
        reconnectTimer = window.setTimeout(connect, 2500);
        return;
      }

      setWsStatus(attempt === 0 ? 'connecting' : 'reconnecting');
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const configuredWsBase = import.meta.env.VITE_WS_URL as string | undefined;
      const wsBase = configuredWsBase
        ? configuredWsBase.replace(/\/$/, '')
        : window.location.hostname.endsWith('.vercel.app')
          ? 'wss://krikbuzz-i1iq.onrender.com/ws'
          : `${proto}//${window.location.host}/ws`;
      const url = `${wsBase}?matchId=${encodeURIComponent(
        matchId
      )}&since=${lastSeqRef.current}`;

      let isReplayPhase = true;
      ws = new WebSocket(url);

      ws.onopen = () => {
        attempt = 0;
        setWsStatus('connected');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ball') {
            const ball = msg as Ball;
            if (ball.seq > lastSeqRef.current) {
              lastSeqRef.current = ball.seq;
              setLastSeq(ball.seq);
            }
            callbacksRef.current.onBall(ball, !isReplayPhase);
          } else if (msg.type === 'replay_complete') {
            isReplayPhase = false;
            if (typeof msg.lastSeq === 'number' && msg.lastSeq > lastSeqRef.current) {
              lastSeqRef.current = msg.lastSeq;
              setLastSeq(msg.lastSeq);
            }
          } else if (msg.type === 'commentary') {
            callbacksRef.current.onCommentary(msg.seq, msg.commentary);
          } else if (msg.type === 'chat') {
            callbacksRef.current.onChat(msg.message as ChatMessage);
          } else if (msg.type === 'leaderboard') {
            callbacksRef.current.onLeaderboard(
              msg.leaderboard as LeaderboardEntry[],
              msg.scoredOver
            );
          } else if (msg.type === 'innings_summary') {
            callbacksRef.current.onInningsSummary(msg.summary as InningsSummary);
          } else if (msg.type === 'match_state') {
            callbacksRef.current.onMatchState(msg.match as Match);
          }
        } catch {
          // Ignore invalid JSON frames
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        attempt += 1;
        setWsStatus(navigator.onLine ? 'reconnecting' : 'offline');
        const delay = Math.min(8000, 700 * Math.pow(1.4, attempt));
        reconnectTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const handleOnline = () => {
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        connect();
      }
    };

    const handleOffline = () => {
      setWsStatus('offline');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    connect();

    return () => {
      disposed = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [matchId, enabled]);

  return { wsStatus, lastSeq };
}
