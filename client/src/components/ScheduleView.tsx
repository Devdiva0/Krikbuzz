import { useEffect, useState } from 'react';
import { Bell, BellRing, Calendar, Clock, MapPin, Play, Radio, Trophy } from 'lucide-react';
import { EnrichedMatch, User } from '../types';

interface ScheduleViewProps {
  matches: EnrichedMatch[];
  hasLiveMatch: boolean;
  user: User | null;
  onWatchLive: () => void;
  onViewCompletedMatch: (matchId: string) => void;
  onStartDemoLive?: () => void;
}

const REMINDERS_KEY = 'krikbuzz_reminders_v1';

function formatCountdown(iso: string | null, nowMs: number): string {
  if (!iso) return 'TBA';
  const targetMs = new Date(iso).getTime();
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  if (diffSec === 0) return 'Starting soon';
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) return `Starts in ${days}d ${hours}h`;
  if (hours > 0) return `Starts in ${hours}h ${mins}m`;
  return `Starts in ${mins}m`;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return 'Schedule TBA';
  return new Date(iso).toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ScheduleView({
  matches,
  hasLiveMatch,
  user,
  onWatchLive,
  onViewCompletedMatch,
  onStartDemoLive,
}: ScheduleViewProps) {
  const [formatFilter, setFormatFilter] = useState<string>('ALL');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [reminders, setReminders] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(REMINDERS_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const toggleReminder = async (matchId: string) => {
    const exists = reminders.includes(matchId);
    const next = exists ? reminders.filter((id) => id !== matchId) : [...reminders, matchId];
    setReminders(next);
    try {
      localStorage.setItem(REMINDERS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    if (!exists && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // ignore
      }
    }
  };

  const upcomingMatches = matches
    .filter((m) => m.status === 'upcoming')
    .sort((a, b) => {
      const ta = a.scheduledAt ? new Date(a.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
      const tb = b.scheduledAt ? new Date(b.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
      return ta - tb;
    });

  const completedMatches = matches.filter((m) => m.status === 'completed');
  const liveMatches = matches.filter(
    (m) => m.status === 'live' || m.status === 'innings_break'
  );

  const formats = ['ALL', ...Array.from(new Set(upcomingMatches.map((m) => m.format)))];
  const filteredUpcoming =
    formatFilter === 'ALL'
      ? upcomingMatches
      : upcomingMatches.filter((m) => m.format === formatFilter);

  return (
    <section className="stack" style={{ marginTop: 14 }} aria-label="Match Schedule and Upcoming Fixtures">
      {/* Status Banner when no match is live */}
      <div className="card hero-scoreboard">
        <div className="card-header" style={{ marginBottom: 6 }}>
          <div>
            <span className={`pill ${hasLiveMatch ? 'pill-live' : 'pill-warn'}`}>
              {hasLiveMatch ? (
                <>
                  <Radio size={13} /> {liveMatches.length} Live Match Active
                </>
              ) : (
                <>
                  <Calendar size={13} /> No Match Live Right Now
                </>
              )}
            </span>
            <h1
              style={{
                margin: '10px 0 4px',
                fontSize: 'clamp(1.25rem, 3vw, 1.65rem)',
                fontWeight: 800,
              }}
            >
              {hasLiveMatch
                ? 'Cricket Match Schedule & Upcoming Fixtures'
                : 'No Live Match in Progress — Upcoming Schedule'}
            </h1>
            <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-muted)' }}>
              {hasLiveMatch
                ? 'Browse upcoming international fixtures or jump back to the live ball-by-ball match centre.'
                : 'There is no live match being played right now. Set reminders for upcoming fixtures or review recent results below.'}
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {hasLiveMatch && (
              <button type="button" className="btn btn-primary" onClick={onWatchLive}>
                <Radio size={15} /> Back to Live Match
              </button>
            )}
            {!hasLiveMatch && user?.role === 'admin' && onStartDemoLive && (
              <button type="button" className="btn btn-primary" onClick={onStartDemoLive}>
                <Play size={15} /> Start Live Match
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Upcoming Fixtures */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Calendar size={17} color="#38bdf8" />
            Upcoming Matches ({filteredUpcoming.length})
          </h2>

          <div className="filter-pills" role="tablist" aria-label="Filter upcoming matches by format">
            {formats.map((fmt) => (
              <button
                key={fmt}
                type="button"
                role="tab"
                aria-selected={formatFilter === fmt}
                className={`filter-pill ${formatFilter === fmt ? 'active' : ''}`}
                onClick={() => setFormatFilter(fmt)}
              >
                {fmt}
              </button>
            ))}
          </div>
        </div>

        {filteredUpcoming.length === 0 ? (
          <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', margin: 0 }}>
            No upcoming fixtures found for this format.
          </p>
        ) : (
          <div className="schedule-grid">
            {filteredUpcoming.map((m) => {
              const reminded = reminders.includes(m.id);
              return (
                <article key={m.id} className="schedule-card">
                  <div className="schedule-card-top">
                    <span className="pill" style={{ fontSize: '0.71rem' }}>
                      {m.format} · {m.maxOvers} ov
                    </span>
                    <span className="pill pill-warn tabular" style={{ fontSize: '0.71rem' }}>
                      <Clock size={11} /> {formatCountdown(m.scheduledAt, nowMs)}
                    </span>
                  </div>

                  {m.series && (
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 6 }}>
                      {m.series}
                    </div>
                  )}

                  <div className="schedule-teams">
                    <span className="team-crest">{m.teamAShort}</span>
                    <span style={{ color: 'var(--text-muted)', fontWeight: 700, fontSize: '0.78rem' }}>
                      vs
                    </span>
                    <span className="team-crest">{m.teamBShort}</span>
                    <span style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                      {m.teamA} vs {m.teamB}
                    </span>
                  </div>

                  <div className="schedule-meta">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <Calendar size={13} /> {formatDateTime(m.scheduledAt)}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <MapPin size={13} /> {m.venue}
                    </span>
                  </div>

                  <div style={{ marginTop: 10, display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${reminded ? 'btn-primary' : 'btn-ghost'}`}
                      onClick={() => void toggleReminder(m.id)}
                      aria-pressed={reminded}
                    >
                      {reminded ? <BellRing size={13} /> : <Bell size={13} />}
                      {reminded ? 'Reminder Set' : 'Remind Me'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Recently Completed Matches */}
      {completedMatches.length > 0 && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Trophy size={17} color="#f59e0b" />
              Recent Results
            </h2>
          </div>

          <div className="schedule-grid">
            {completedMatches.map((m) => (
              <article key={m.id} className="schedule-card">
                <div className="schedule-card-top">
                  <span className="pill">{m.format}</span>
                  <span className="pill pill-live">COMPLETED</span>
                </div>
                <div style={{ fontWeight: 700, fontSize: '0.95rem', marginTop: 8 }}>
                  {m.shortTitle} · {m.title}
                </div>
                {m.scorecard && (
                  <div
                    className="tabular"
                    style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: 6 }}
                  >
                    {m.teamAShort}: {m.scorecard.innings1.runs}/{m.scorecard.innings1.wickets} (
                    {m.scorecard.innings1.overs})
                    {m.scorecard.innings2
                      ? ` · ${m.teamBShort}: ${m.scorecard.innings2.runs}/${m.scorecard.innings2.wickets} (${m.scorecard.innings2.overs})`
                      : ''}
                  </div>
                )}
                {m.resultText && (
                  <div className="alert alert-success" style={{ marginTop: 8, padding: '6px 10px' }}>
                    {m.resultText}
                  </div>
                )}
                <div style={{ marginTop: 10 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onViewCompletedMatch(m.id)}
                  >
                    View Scorecard & AI Q&A
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
