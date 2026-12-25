import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  Calendar,
  ClipboardList,
  MessageSquare,
  Target,
  WifiOff,
} from 'lucide-react';
import { api, loadOfflineSnapshot, saveOfflineSnapshot } from './api';
import { AdminControls } from './components/AdminControls';
import { AskMatch } from './components/AskMatch';
import { AuthModal } from './components/AuthModal';
import { BallFeed } from './components/BallFeed';
import { FanChat } from './components/FanChat';
import { Header } from './components/Header';
import { PredictionsPanel } from './components/PredictionsPanel';
import { ScheduleView } from './components/ScheduleView';
import { Scoreboard } from './components/Scoreboard';
import { useMatchSocket } from './hooks/useMatchSocket';
import {
  Ball,
  ChatMessage,
  EnrichedMatch,
  InningsSummary,
  LeaderboardEntry,
  Match,
  Prediction,
  User,
} from './types';
import { computeClientScorecard } from './utils/scorecard';

const MATCH_ID = 'demo';
const AUTH_STORAGE_KEY = 'krikbuzz_auth_v1';

type MobileTab = 'feed' | 'scorecard' | 'predict' | 'chat' | 'ask';
type DesktopLeftTab = 'feed' | 'scorecard';
type DesktopRightTab = 'predict' | 'chat' | 'ask';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function App() {
  const [auth, setAuth] = useState<{ token: string; user: User } | null>(() => {
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as { token: string; user: User }) : null;
    } catch {
      return null;
    }
  });

  const [showAuthModal, setShowAuthModal] = useState(false);
  const [allMatches, setAllMatches] = useState<EnrichedMatch[]>([]);
  const [match, setMatch] = useState<Match | null>(null);
  const [viewMode, setViewMode] = useState<'live' | 'schedule'>('live');
  const [inspectCompleted, setInspectCompleted] = useState(false);
  const [balls, setBalls] = useState<Ball[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [predictions, setPredictions] = useState<Prediction[]>([]);
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const [simulatorRunning, setSimulatorRunning] = useState(true);
  const [initialSeq, setInitialSeq] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(null);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 960 : true
  );

  const [mobileTab, setMobileTab] = useState<MobileTab>('feed');
  const [desktopLeftTab, setDesktopLeftTab] = useState<DesktopLeftTab>('feed');
  const [desktopRightTab, setDesktopRightTab] = useState<DesktopRightTab>('predict');
  const [selectedOver, setSelectedOver] = useState<number | null>(null);

  const [wicketAlertsEnabled, setWicketAlertsEnabled] = useState(false);
  const [wicketToast, setWicketToast] = useState<Ball | null>(null);

  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= 960);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [matchesRes, details, ballsRes] = await Promise.all([
        api.getMatches(),
        api.getMatchDetails(MATCH_ID),
        api.getBallsSince(MATCH_ID, 0),
      ]);
      const cycleBalls = ballsRes.balls.filter((b) => b.cycle === details.match.currentCycle);
      setAllMatches(matchesRes.matches);
      setMatch(details.match);
      setBalls(cycleBalls);
      setChatMessages(details.recentChat);
      setLeaderboard(details.leaderboard);
      setSummaries(details.inningsSummaries);
      setSimulatorRunning(details.simulatorRunning);
      setInitialSeq(details.match.lastSeq);
      setOfflineSavedAt(null);
      saveOfflineSnapshot(details);

      const liveExists = matchesRes.matches.some(
        (m) => m.status === 'live' || m.status === 'innings_break'
      );
      setViewMode(liveExists ? 'live' : 'schedule');
    } catch {
      const cached = loadOfflineSnapshot();
      if (cached) {
        setMatch(cached.snapshot.match);
        setChatMessages(cached.snapshot.recentChat);
        setLeaderboard(cached.snapshot.leaderboard);
        setSummaries(cached.snapshot.inningsSummaries);
        setOfflineSavedAt(cached.savedAt);
        setLoadError('You are offline. Showing last cached scorecard.');
      } else {
        setLoadError('Unable to reach Krikbuzz Live server. Retrying...');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  useEffect(() => {
    if (!auth?.token) {
      setPredictions([]);
      return;
    }
    api
      .getPredictions(MATCH_ID, auth.token)
      .then((res) => setPredictions(res.predictions))
      .catch(() => {});
  }, [auth?.token, match?.currentCycle]);

  const showWicketNotification = useCallback(
    (ball: Ball) => {
      setWicketToast(ball);
      window.setTimeout(() => {
        setWicketToast((curr) => (curr?.seq === ball.seq ? null : curr));
      }, 6000);

      if (!wicketAlertsEnabled || typeof Notification === 'undefined') return;
      if (Notification.permission === 'granted') {
        const title = `WICKET! ${ball.dismissedBatter ?? ball.striker} OUT`;
        const body = `${ball.bowler} strikes (${ball.wicketKind ?? 'out'}). ${ball.battingTeam} ${
          ball.totalInningsRuns
        }/${ball.totalInningsWickets} (${ball.oversDisplay} ov)`;
        if ('serviceWorker' in navigator) {
          navigator.serviceWorker.ready
            .then((reg) => reg.showNotification(title, { body, icon: '/icon.svg', tag: 'krikbuzz-wicket' }))
            .catch(() => new Notification(title, { body }));
        } else {
          new Notification(title, { body });
        }
      }
    },
    [wicketAlertsEnabled]
  );

  const handleBall = useCallback(
    (ball: Ball, isLive: boolean) => {
      setMatch((prev) => {
        if (!prev) return prev;
        if (ball.cycle > prev.currentCycle) {
          return {
            ...prev,
            currentCycle: ball.cycle,
            currentInnings: ball.innings,
            status: 'live',
            resultText: null,
            lastSeq: ball.seq,
          };
        }
        return {
          ...prev,
          currentInnings: ball.innings,
          lastSeq: Math.max(prev.lastSeq, ball.seq),
        };
      });

      setBalls((prev) => {
        // When a new demo cycle starts, clear old cycle balls from live view
        const base = prev.length > 0 && prev[0].cycle < ball.cycle ? [] : prev;
        if (base.some((b) => b.seq === ball.seq)) return base;
        return [...base, ball];
      });

      if (isLive && ball.isWicket) {
        showWicketNotification(ball);
      }
    },
    [showWicketNotification]
  );

  const handleCommentary = useCallback((seq: number, commentary: string) => {
    setBalls((prev) =>
      prev.map((b) => (b.seq === seq ? { ...b, commentary } : b))
    );
  }, []);

  const handleChat = useCallback((msg: ChatMessage) => {
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === msg.id)) return prev;
      return [...prev.slice(-49), msg];
    });
  }, []);

  const handleLeaderboard = useCallback(
    (nextBoard: LeaderboardEntry[]) => {
      setLeaderboard(nextBoard);
      if (auth?.token) {
        api
          .getPredictions(MATCH_ID, auth.token)
          .then((res) => setPredictions(res.predictions))
          .catch(() => {});
      }
    },
    [auth?.token]
  );

  const handleInningsSummary = useCallback((summary: InningsSummary) => {
    setSummaries((prev) => {
      const filtered = prev.filter(
        (s) => !(s.cycle === summary.cycle && s.innings === summary.innings)
      );
      return [...filtered, summary].sort((a, b) => a.innings - b.innings);
    });
  }, []);

  const handleMatchState = useCallback((updated: Match) => {
    setMatch(updated);
    setAllMatches((prev) => {
      const next = prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m));
      const anyLive = next.some((m) => m.status === 'live' || m.status === 'innings_break');
      if (!anyLive) {
        setInspectCompleted(false);
        setViewMode('schedule');
      } else if (updated.status === 'live' && updated.currentInnings === 1) {
        setViewMode('live');
      }
      return next;
    });
    if (updated.status === 'live' && updated.currentInnings === 1) {
      setBalls((prev) => prev.filter((b) => b.cycle === updated.currentCycle));
      setSummaries((prev) => prev.filter((s) => s.cycle === updated.currentCycle));
    }
  }, []);

  const hasLiveMatch = useMemo(() => {
    if (allMatches.length > 0) {
      return allMatches.some((m) => m.status === 'live' || m.status === 'innings_break');
    }
    return match ? match.status === 'live' || match.status === 'innings_break' : false;
  }, [allMatches, match]);

  const effectiveView: 'live' | 'schedule' =
    hasLiveMatch ? viewMode : inspectCompleted ? 'live' : 'schedule';

  const { wsStatus, lastSeq } = useMatchSocket({
    matchId: MATCH_ID,
    initialSeq,
    enabled: Boolean(match),
    onBall: handleBall,
    onCommentary: handleCommentary,
    onChat: handleChat,
    onLeaderboard: handleLeaderboard,
    onInningsSummary: handleInningsSummary,
    onMatchState: handleMatchState,
  });

  const scorecard = useMemo(() => {
    if (!match) return null;
    const cycleBalls = balls.filter((b) => b.cycle === match.currentCycle);
    const computed = computeClientScorecard(match, cycleBalls);
    return computed;
  }, [match, balls]);

  const latestBall = useMemo(() => {
    if (!match) return null;
    const cycleBalls = balls.filter((b) => b.cycle === match.currentCycle);
    return cycleBalls.length > 0 ? cycleBalls[cycleBalls.length - 1] : null;
  }, [match, balls]);

  // Periodically persist offline snapshot as match progresses
  useEffect(() => {
    if (!match || !scorecard || offlineSavedAt) return;
    saveOfflineSnapshot({
      match,
      scorecard,
      recentChat: chatMessages,
      leaderboard,
      inningsSummaries: summaries,
      simulatorRunning,
    });
  }, [match, scorecard, chatMessages, leaderboard, summaries, simulatorRunning, offlineSavedAt]);

  const handleToggleWicketAlerts = async () => {
    if (wicketAlertsEnabled) {
      setWicketAlertsEnabled(false);
      return;
    }
    if (typeof Notification === 'undefined') {
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return;
    setWicketAlertsEnabled(true);

    if ('serviceWorker' in navigator && 'PushManager' in window) {
      try {
        const reg = await navigator.serviceWorker.ready;
        const { publicKey } = await api.getVapidKey();
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
        });
        await api.subscribePush(sub.toJSON(), MATCH_ID, auth?.token);
      } catch {
        // Fallback to local Service Worker / Browser Notifications when push service isn't reachable
      }
    }
  };

  const handleAuthenticated = (token: string, user: User) => {
    const next = { token, user };
    setAuth(next);
    try {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleLogout = () => {
    setAuth(null);
    setPredictions([]);
    try {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  return (
    <div className="app-shell">
      <Header
        user={auth?.user ?? null}
        wsStatus={wsStatus}
        lastSeq={lastSeq}
        hasLiveMatch={hasLiveMatch}
        viewMode={effectiveView}
        onChangeViewMode={(mode) => {
          setInspectCompleted(false);
          setViewMode(mode);
        }}
        wicketAlertsEnabled={wicketAlertsEnabled}
        onToggleWicketAlerts={() => void handleToggleWicketAlerts()}
        onOpenAuth={() => setShowAuthModal(true)}
        onLogout={handleLogout}
      />

      {wicketToast && (
        <div className="wicket-toast" role="alert" aria-live="assertive">
          <div style={{ fontWeight: 800, fontSize: '0.92rem' }}>
            WICKET! {wicketToast.dismissedBatter ?? wicketToast.striker} OUT
          </div>
          <div style={{ fontSize: '0.8rem', marginTop: 3 }}>
            {wicketToast.bowler} ({wicketToast.wicketKind ?? 'out'}) · {wicketToast.battingTeam}{' '}
            {wicketToast.totalInningsRuns}/{wicketToast.totalInningsWickets} (
            {wicketToast.oversDisplay} ov)
          </div>
        </div>
      )}

      {(offlineSavedAt || wsStatus === 'offline') && (
        <div className="offline-banner" role="status">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <WifiOff size={16} />
            Offline PWA Mode — showing cached scorecard
            {offlineSavedAt ? ` (saved ${new Date(offlineSavedAt).toLocaleTimeString()})` : ''}.
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void loadInitialData()}
          >
            Retry
          </button>
        </div>
      )}

      {loadError && !offlineSavedAt && (
        <div className="alert alert-error" role="alert">
          {loadError}
        </div>
      )}

      <main>
        {loading && !scorecard && allMatches.length === 0 ? (
          <div className="stack" style={{ marginTop: 14 }}>
            <div className="skeleton" style={{ height: 180 }} />
            <div className="skeleton" />
            <div className="skeleton" />
          </div>
        ) : effectiveView === 'schedule' ? (
          <ScheduleView
            matches={allMatches}
            hasLiveMatch={hasLiveMatch}
            user={auth?.user ?? null}
            onWatchLive={() => setViewMode('live')}
            onViewCompletedMatch={() => {
              setInspectCompleted(true);
              setViewMode('live');
            }}
            onStartDemoLive={
              auth?.user.role === 'admin' && auth.token
                ? () => {
                    void api.simulate(MATCH_ID, { action: 'start' }, auth.token).then(() => {
                      setSimulatorRunning(true);
                      setInspectCompleted(false);
                      setViewMode('live');
                    });
                  }
                : undefined
            }
          />
        ) : match && scorecard ? (
          <>
            <Scoreboard
              match={match}
              scorecard={scorecard}
              latestBall={latestBall}
              selectedOver={selectedOver}
              onSelectOver={(ov) => {
                setSelectedOver(ov);
                if (ov !== null) {
                  setDesktopLeftTab('feed');
                  setMobileTab('feed');
                }
              }}
              showFullTables={
                isDesktop ? desktopLeftTab === 'scorecard' : mobileTab === 'scorecard'
              }
            />

            {auth?.user.role === 'admin' && auth.token && (
              <div style={{ marginTop: 14 }}>
                <AdminControls
                  matchId={match.id}
                  token={auth.token}
                  simulatorRunning={simulatorRunning}
                  onSimulatorToggle={setSimulatorRunning}
                />
              </div>
            )}

            {isDesktop ? (
              <div className="main-grid">
                <div className="stack">
                  <div className="desktop-subtabs" role="tablist" aria-label="Match view">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={desktopLeftTab === 'feed'}
                      className={`subtab-btn ${desktopLeftTab === 'feed' ? 'active' : ''}`}
                      onClick={() => setDesktopLeftTab('feed')}
                    >
                      Live Commentary
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={desktopLeftTab === 'scorecard'}
                      className={`subtab-btn ${desktopLeftTab === 'scorecard' ? 'active' : ''}`}
                      onClick={() => setDesktopLeftTab('scorecard')}
                    >
                      Full Scorecard
                    </button>
                  </div>

                  {desktopLeftTab === 'feed' ? (
                    <BallFeed
                      balls={balls}
                      summaries={summaries}
                      loading={loading}
                      selectedOver={selectedOver}
                      onClearOver={() => setSelectedOver(null)}
                    />
                  ) : null}
                </div>

                <div className="stack">
                  <div className="desktop-subtabs" role="tablist" aria-label="Fan engagement">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={desktopRightTab === 'predict'}
                      className={`subtab-btn ${desktopRightTab === 'predict' ? 'active' : ''}`}
                      onClick={() => setDesktopRightTab('predict')}
                    >
                      Predict & Leaderboard
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={desktopRightTab === 'chat'}
                      className={`subtab-btn ${desktopRightTab === 'chat' ? 'active' : ''}`}
                      onClick={() => setDesktopRightTab('chat')}
                    >
                      Fan Chat ({chatMessages.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={desktopRightTab === 'ask'}
                      className={`subtab-btn ${desktopRightTab === 'ask' ? 'active' : ''}`}
                      onClick={() => setDesktopRightTab('ask')}
                    >
                      Ask the Match
                    </button>
                  </div>

                  {desktopRightTab === 'predict' && (
                    <PredictionsPanel
                      matchId={match.id}
                      scorecard={scorecard}
                      user={auth?.user ?? null}
                      token={auth?.token ?? null}
                      predictions={predictions}
                      leaderboard={leaderboard}
                      onPredictionCreated={(p) => setPredictions((prev) => [p, ...prev])}
                      onOpenAuth={() => setShowAuthModal(true)}
                    />
                  )}
                  {desktopRightTab === 'chat' && (
                    <FanChat
                      matchId={match.id}
                      messages={chatMessages}
                      user={auth?.user ?? null}
                      token={auth?.token ?? null}
                      onMessageSent={handleChat}
                      onOpenAuth={() => setShowAuthModal(true)}
                    />
                  )}
                  {desktopRightTab === 'ask' && <AskMatch matchId={match.id} />}
                </div>
              </div>
            ) : (
              <div style={{ marginTop: 14 }}>
                {mobileTab === 'feed' && (
                  <BallFeed
                    balls={balls}
                    summaries={summaries}
                    loading={loading}
                    selectedOver={selectedOver}
                    onClearOver={() => setSelectedOver(null)}
                  />
                )}
                {mobileTab === 'predict' && (
                  <PredictionsPanel
                    matchId={match.id}
                    scorecard={scorecard}
                    user={auth?.user ?? null}
                    token={auth?.token ?? null}
                    predictions={predictions}
                    leaderboard={leaderboard}
                    onPredictionCreated={(p) => setPredictions((prev) => [p, ...prev])}
                    onOpenAuth={() => setShowAuthModal(true)}
                  />
                )}
                {mobileTab === 'chat' && (
                  <FanChat
                    matchId={match.id}
                    messages={chatMessages}
                    user={auth?.user ?? null}
                    token={auth?.token ?? null}
                    onMessageSent={handleChat}
                    onOpenAuth={() => setShowAuthModal(true)}
                  />
                )}
                {mobileTab === 'ask' && <AskMatch matchId={match.id} />}
              </div>
            )}
          </>
        ) : null}
      </main>

      {!isDesktop && effectiveView === 'live' && (
        <nav className="mobile-tabs" aria-label="Primary navigation">
          <button
            type="button"
            className={`mobile-tab-btn ${mobileTab === 'feed' ? 'active' : ''}`}
            onClick={() => setMobileTab('feed')}
          >
            <Activity size={18} />
            <span>Feed</span>
          </button>
          <button
            type="button"
            className={`mobile-tab-btn ${mobileTab === 'scorecard' ? 'active' : ''}`}
            onClick={() => setMobileTab('scorecard')}
          >
            <ClipboardList size={18} />
            <span>Scorecard</span>
          </button>
          <button
            type="button"
            className={`mobile-tab-btn ${mobileTab === 'predict' ? 'active' : ''}`}
            onClick={() => setMobileTab('predict')}
          >
            <Target size={18} />
            <span>Predict</span>
          </button>
          <button
            type="button"
            className={`mobile-tab-btn ${mobileTab === 'chat' ? 'active' : ''}`}
            onClick={() => setMobileTab('chat')}
          >
            <MessageSquare size={18} />
            <span>Chat</span>
          </button>
          <button
            type="button"
            className={`mobile-tab-btn ${mobileTab === 'ask' ? 'active' : ''}`}
            onClick={() => setMobileTab('ask')}
          >
            <Bot size={18} />
            <span>Ask AI</span>
          </button>
        </nav>
      )}

      {!isDesktop && effectiveView === 'schedule' && !hasLiveMatch && (
        <nav className="mobile-tabs" aria-label="Primary navigation" style={{ gridTemplateColumns: '1fr' }}>
          <button type="button" className="mobile-tab-btn active" onClick={() => setViewMode('schedule')}>
            <Calendar size={18} />
            <span>Match Schedule & Upcoming</span>
          </button>
        </nav>
      )}

      {showAuthModal && (
        <AuthModal
          onClose={() => setShowAuthModal(false)}
          onAuthenticated={handleAuthenticated}
        />
      )}
    </div>
  );
}
export default App;
