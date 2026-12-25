import { useState } from 'react';
import { Activity, Sparkles } from 'lucide-react';
import { Ball, InningsSummary } from '../types';
import { formatBallBadge, formatOverBallLabel } from '../utils/scorecard';

interface BallFeedProps {
  balls: Ball[];
  summaries: InningsSummary[];
  loading: boolean;
  selectedOver: number | null;
  onClearOver: () => void;
}

type FeedFilter = 'all' | 'boundaries' | 'wickets';

function getBadgeClass(badge: string): string {
  if (badge === 'W') return 'ball-pill ball-W';
  if (badge === '4' || badge === '4+nb') return 'ball-pill ball-4';
  if (badge === '6' || badge === '6+nb') return 'ball-pill ball-6';
  if (badge.includes('wd') || badge.includes('nb') || badge.includes('b')) {
    return 'ball-pill ball-extra';
  }
  return 'ball-pill';
}

export function BallFeed({
  balls,
  summaries,
  loading,
  selectedOver,
  onClearOver,
}: BallFeedProps) {
  const [filter, setFilter] = useState<FeedFilter>('all');

  const ordered = [...balls]
    .filter((b) => {
      if (selectedOver !== null && b.over !== selectedOver) return false;
      if (filter === 'boundaries') return b.runsBat === 4 || b.runsBat === 6;
      if (filter === 'wickets') return b.isWicket;
      return true;
    })
    .sort((a, b) => b.seq - a.seq);

  return (
    <section className="stack" aria-label="Ball-by-ball commentary feed">
      {summaries.map((sum) => (
        <article
          key={sum.id}
          className="card"
          style={{
            borderColor: 'rgba(16, 185, 129, 0.38)',
            background: 'linear-gradient(145deg, rgba(16,185,129,0.09), var(--surface))',
          }}
        >
          <div className="card-header" style={{ marginBottom: 8 }}>
            <h3 className="card-title">
              <Sparkles size={16} color="#34d399" />
              Innings {sum.innings} Summary · {sum.battingTeam} {sum.runs}/{sum.wickets} (
              {sum.overs} ov)
            </h3>
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.84rem', lineHeight: 1.55 }}>
            {sum.highlights.map((h, idx) => (
              <li key={idx}>{h}</li>
            ))}
          </ul>
        </article>
      ))}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Activity size={17} color="#38bdf8" />
            {selectedOver !== null
              ? `Over ${selectedOver} Commentary`
              : 'Live Ball-by-Ball Commentary'}
          </h2>

          <div className="filter-pills">
            <button
              type="button"
              className={`filter-pill ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              All
            </button>
            <button
              type="button"
              className={`filter-pill ${filter === 'boundaries' ? 'active' : ''}`}
              onClick={() => setFilter('boundaries')}
            >
              4s & 6s
            </button>
            <button
              type="button"
              className={`filter-pill ${filter === 'wickets' ? 'active' : ''}`}
              onClick={() => setFilter('wickets')}
            >
              Wickets
            </button>
            {selectedOver !== null && (
              <button type="button" className="filter-pill" onClick={onClearOver}>
                All Overs ×
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="stack">
            <div className="skeleton" />
            <div className="skeleton" />
            <div className="skeleton" />
          </div>
        ) : ordered.length === 0 ? (
          <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', margin: 0 }}>
            {balls.length === 0
              ? 'Live ball simulator is warming up — the opening delivery will appear in under 3 seconds.'
              : 'No deliveries match this filter yet.'}
          </p>
        ) : (
          <div className="feed-list">
            {ordered.map((ball) => {
              const badge = formatBallBadge(ball);
              const overDot = formatOverBallLabel(ball);
              const itemClass = ball.isWicket
                ? 'feed-item is-wicket'
                : ball.runsBat === 4 || ball.runsBat === 6
                  ? 'feed-item is-boundary'
                  : 'feed-item';
              return (
                <article key={ball.seq} className={itemClass}>
                  <div className="feed-meta">
                    <span className={getBadgeClass(badge)}>{badge}</span>
                    <span className="over-tag">{overDot}</span>
                  </div>
                  <div>
                    <p className="commentary-text">
                      {ball.commentary ? (
                        ball.commentary
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>
                          {ball.bowler} to {ball.striker}, {ball.totalRuns} run(s)...{' '}
                          <em>(AI commentary generating)</em>
                        </span>
                      )}
                    </p>
                    <div className="commentary-sub tabular">
                      <span>
                        {ball.bowler} → {ball.striker}
                      </span>
                      <span>
                        Score: {ball.totalInningsRuns}/{ball.totalInningsWickets} (Seq #{ball.seq})
                      </span>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
