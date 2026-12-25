import { Flame, MapPin, Zap } from 'lucide-react';
import { Ball, Match, MatchScorecard } from '../types';
import { formatBallBadge } from '../utils/scorecard';

interface ScoreboardProps {
  match: Match;
  scorecard: MatchScorecard;
  latestBall: Ball | null;
  selectedOver: number | null;
  onSelectOver: (over: number | null) => void;
  showFullTables: boolean;
}

function getSlotClass(badge: string | null): string {
  if (!badge) return 'over-slot';
  if (badge === 'W') return 'over-slot filled slot-W';
  if (badge === '4' || badge === '4+nb') return 'over-slot filled slot-4';
  if (badge === '6' || badge === '6+nb') return 'over-slot filled slot-6';
  return 'over-slot filled';
}

function getTeamCrestClass(short: string, isBatting: boolean): string {
  const base =
    short === 'IND' ? 'team-crest team-ind' : short === 'AUS' ? 'team-crest team-aus' : 'team-crest';
  return isBatting ? `${base} batting-now` : base;
}

export function Scoreboard({
  match,
  scorecard,
  latestBall,
  selectedOver,
  onSelectOver,
  showFullTables,
}: ScoreboardProps) {
  const active = scorecard.activeInnings;
  const activeOverObj = active.oversList.find((o) => o.over === scorecard.currentOver);
  const currentOverBadges = activeOverObj?.balls ?? [];

  // Build 6 visual slots for the current over
  const overSlots: Array<string | null> = Array.from({ length: 6 }, (_, i) => {
    return currentOverBadges[i] ?? null;
  });

  const maxOverRuns = Math.max(
    12,
    ...active.oversList.map((o) => o.runs)
  );

  const flashBadge =
    latestBall && latestBall.isWicket
      ? { label: 'WICKET!', cls: 'event-flash event-flash-wicket', icon: <Zap size={14} /> }
      : latestBall && latestBall.runsBat === 6
        ? { label: 'MAXIMUM SIX!', cls: 'event-flash event-flash-six', icon: <Flame size={14} /> }
        : latestBall && latestBall.runsBat === 4
          ? { label: 'CRACKING FOUR!', cls: 'event-flash event-flash-four', icon: <Flame size={14} /> }
          : null;

  const strikerStats = active.batters.find((b) => b.name === scorecard.striker);
  const nonStrikerStats = active.batters.find((b) => b.name === scorecard.nonStriker);
  const bowlerStats = active.bowlers.find((bw) => bw.name === scorecard.bowler);

  const isTeamABatting = active.battingTeam === match.teamA;

  return (
    <>
      <section className="card hero-scoreboard" aria-label="Live Scoreboard">
        <div className="match-strip">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <MapPin size={13} aria-hidden="true" />
            <span>
              <strong>{match.format}</strong> · {match.venue}
            </span>
          </span>
          <span className="pill pill-live">
            Innings {scorecard.currentInnings} ·{' '}
            {scorecard.status === 'completed'
              ? 'Match Complete'
              : scorecard.status === 'innings_break'
                ? 'Innings Break'
                : `Over ${scorecard.currentOver} Live`}
          </span>
        </div>

        <div className="teams-battle">
          <div>
            <div className="team-cards-row">
              <span className={getTeamCrestClass(match.teamAShort, isTeamABatting)}>
                {match.teamAShort}
                {isTeamABatting ? ' · BATTING' : ''}
              </span>
              <span style={{ color: 'var(--text-muted)', fontSize: '0.78rem', fontWeight: 700 }}>
                VS
              </span>
              <span className={getTeamCrestClass(match.teamBShort, !isTeamABatting)}>
                {match.teamBShort}
                {!isTeamABatting ? ' · BATTING' : ''}
              </span>
              {flashBadge && (
                <span className={flashBadge.cls} key={latestBall?.seq}>
                  {flashBadge.icon}
                  {flashBadge.label}
                </span>
              )}
            </div>

            <div className="score-main-block" aria-live="polite">
              <span className="big-score tabular">
                {active.runs}/{active.wickets}
              </span>
              <span className="overs-text tabular">
                ({active.overs} / {match.maxOvers} ov)
              </span>
              {scorecard.innings2 && (
                <span className="pill tabular">
                  {match.teamAShort}: {scorecard.innings1.runs}/{scorecard.innings1.wickets} (
                  {scorecard.innings1.overs})
                </span>
              )}
            </div>

            <div className="metrics-row tabular">
              <div className="metric-chip">
                CRR<strong>{active.runRate.toFixed(2)}</strong>
              </div>
              {scorecard.target !== null && (
                <>
                  <div className="metric-chip">
                    Target<strong>{scorecard.target}</strong>
                  </div>
                  <div className="metric-chip">
                    Need<strong>{scorecard.runsNeeded}</strong> off{' '}
                    <strong>{scorecard.ballsRemaining}</strong> balls
                  </div>
                  <div className="metric-chip">
                    RRR<strong>{(scorecard.requiredRunRate ?? 0).toFixed(2)}</strong>
                  </div>
                </>
              )}
              <div className="metric-chip">
                Extras<strong>{active.extras.total}</strong>
              </div>
            </div>
          </div>

          {/* Interactive Current Over 6-Ball Slot Tracker */}
          <div className="over-tracker-box" aria-label="Current Over Delivery Tracker">
            <div className="over-tracker-head">
              <strong>This Over (Over {scorecard.currentOver})</strong>
              <span className="tabular">
                {activeOverObj ? `${activeOverObj.runs} runs` : '0 runs'}
                {currentOverBadges.length > 6 ? ` (+${currentOverBadges.length - 6} extra)` : ''}
              </span>
            </div>
            <div className="over-slots">
              {overSlots.map((badge, idx) => (
                <div key={idx} className={getSlotClass(badge)}>
                  {badge ?? '•'}
                </div>
              ))}
            </div>
            {latestBall && (
              <div
                style={{
                  marginTop: 8,
                  fontSize: '0.74rem',
                  color: 'var(--text-muted)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                Last: <strong style={{ color: 'var(--text)' }}>{formatBallBadge(latestBall)}</strong>{' '}
                — {latestBall.bowler} to {latestBall.striker}
              </div>
            )}
          </div>
        </div>

        {match.resultText && (
          <div className="alert alert-success" role="status">
            <strong>Match Result:</strong> {match.resultText}
          </div>
        )}

        <div className="crease-grid">
          <div className="crease-box active-striker">
            <div>
              <div style={{ fontSize: '0.7rem', color: '#34d399', fontWeight: 700 }}>STRIKER *</div>
              <strong>{scorecard.striker ?? 'Waiting for ball...'}</strong>
            </div>
            {strikerStats && (
              <span className="tabular" style={{ fontWeight: 700 }}>
                {strikerStats.runs} ({strikerStats.balls})
              </span>
            )}
          </div>
          <div className="crease-box">
            <div>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 700 }}>
                NON-STRIKER
              </div>
              <strong>{scorecard.nonStriker ?? '—'}</strong>
            </div>
            {nonStrikerStats && (
              <span className="tabular" style={{ fontWeight: 700 }}>
                {nonStrikerStats.runs} ({nonStrikerStats.balls})
              </span>
            )}
          </div>
          <div className="crease-box">
            <div>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 700 }}>
                BOWLER
              </div>
              <strong>{scorecard.bowler ?? '—'}</strong>
            </div>
            {bowlerStats && (
              <span className="tabular" style={{ fontWeight: 700 }}>
                {bowlerStats.wickets}/{bowlerStats.runs} ({bowlerStats.overs})
              </span>
            )}
          </div>
        </div>

        {/* Interactive Over-by-Over Run Chart */}
        {active.oversList.length > 0 && (
          <div className="manhattan-wrap">
            <div className="manhattan-head">
              <span>
                <strong>Over-by-Over Runs</strong> (click an over to filter commentary)
              </span>
              <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <span style={{ color: '#7dd3fc' }}>■ 0–5</span>
                <span style={{ color: '#34d399' }}>■ 6–10</span>
                <span style={{ color: '#fbbf24' }}>■ 11+</span>
                {selectedOver !== null && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ padding: '2px 8px', fontSize: '0.7rem' }}
                    onClick={() => onSelectOver(null)}
                  >
                    Clear Over {selectedOver}
                  </button>
                )}
              </span>
            </div>
            <div className="manhattan-bars" role="group" aria-label="Runs per over chart">
              {active.oversList.map((ov) => {
                const heightPct = Math.max(16, Math.round((ov.runs / maxOverRuns) * 100));
                const bucketCls =
                  ov.bucket === '0-5'
                    ? 'bucket-low'
                    : ov.bucket === '6-10'
                      ? 'bucket-mid'
                      : 'bucket-high';
                const isSelected = selectedOver === ov.over;
                return (
                  <button
                    key={ov.over}
                    type="button"
                    className={`manhattan-bar-btn ${isSelected ? 'selected' : ''}`}
                    onClick={() => onSelectOver(isSelected ? null : ov.over)}
                    title={`Over ${ov.over}: ${ov.runs} runs (${ov.bucket}), ${ov.wickets} wicket(s)`}
                    aria-pressed={isSelected}
                  >
                    <span style={{ fontSize: '0.66rem', fontWeight: 700 }} className="tabular">
                      {ov.runs}
                    </span>
                    <div
                      className={`manhattan-bar-col ${bucketCls}`}
                      style={{ height: `${Math.round(heightPct * 0.48)}px` }}
                    >
                      {ov.wickets > 0 && <span className="manhattan-wicket-dot" />}
                    </div>
                    <span className="manhattan-label">O{ov.over}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {showFullTables && (
        <section className="card" aria-label="Detailed Batting and Bowling Scorecard">
          <div className="card-header">
            <h2 className="card-title">
              Full Scorecard · {active.battingTeam} ({active.runs}/{active.wickets})
            </h2>
          </div>

          {active.batters.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', margin: 0 }}>
              Waiting for the first delivery of the innings...
            </p>
          ) : (
            <div className="stack">
              <div className="table-wrap">
                <table className="stats-table">
                  <thead>
                    <tr>
                      <th>Batter</th>
                      <th className="num">R</th>
                      <th className="num">B</th>
                      <th className="num">4s</th>
                      <th className="num">6s</th>
                      <th className="num">SR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {active.batters.map((b) => (
                      <tr key={b.name}>
                        <td>
                          <div style={{ fontWeight: 600 }}>
                            {b.name}
                            {!b.isOut && b.name === scorecard.striker ? ' *' : ''}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                            {b.isOut ? b.dismissalText : 'not out'}
                          </div>
                        </td>
                        <td className="num" style={{ fontWeight: 700 }}>
                          {b.runs}
                        </td>
                        <td className="num">{b.balls}</td>
                        <td className="num">{b.fours}</td>
                        <td className="num">{b.sixes}</td>
                        <td className="num">{b.strikeRate.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="table-wrap">
                <table className="stats-table">
                  <thead>
                    <tr>
                      <th>Bowler</th>
                      <th className="num">O</th>
                      <th className="num">R</th>
                      <th className="num">W</th>
                      <th className="num">Econ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {active.bowlers.map((bw) => (
                      <tr key={bw.name}>
                        <td style={{ fontWeight: 600 }}>{bw.name}</td>
                        <td className="num">{bw.overs}</td>
                        <td className="num">{bw.runs}</td>
                        <td className="num" style={{ fontWeight: 700 }}>
                          {bw.wickets}
                        </td>
                        <td className="num">{bw.economy.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {active.fallOfWickets.length > 0 && (
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  <strong style={{ color: 'var(--text)' }}>Fall of Wickets: </strong>
                  {active.fallOfWickets
                    .map((f) => `${f.wicketNumber}-${f.score} (${f.batter}, ${f.overs} ov)`)
                    .join(' · ')}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}
