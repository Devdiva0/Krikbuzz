import { useState } from 'react';
import { Award, Lock, Target, Trophy } from 'lucide-react';
import {
  LeaderboardEntry,
  MatchScorecard,
  Prediction,
  PredictionBucket,
  User,
} from '../types';
import { api, ApiError } from '../api';

interface PredictionsPanelProps {
  matchId: string;
  scorecard: MatchScorecard;
  user: User | null;
  token: string | null;
  predictions: Prediction[];
  leaderboard: LeaderboardEntry[];
  onPredictionCreated: (prediction: Prediction) => void;
  onOpenAuth: () => void;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5', hint: 'Tight over' },
  { value: '6-10', label: '6–10', hint: 'Balanced' },
  { value: '11+', label: '11+', hint: 'Big over!' },
];

export function PredictionsPanel({
  matchId,
  scorecard,
  user,
  token,
  predictions,
  leaderboard,
  onPredictionCreated,
  onOpenAuth,
}: PredictionsPanelProps) {
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const targetOver = scorecard.nextPredictableOver;
  const isAllOversStarted = targetOver > scorecard.maxOvers || scorecard.status === 'completed';

  const existingForTarget = predictions.find(
    (p) => p.innings === scorecard.currentInnings && p.over === targetOver
  );

  const handleSubmit = async () => {
    if (!user || !token) {
      onOpenAuth();
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await api.createPrediction(
        matchId,
        scorecard.currentInnings,
        targetOver,
        selectedBucket,
        token
      );
      onPredictionCreated(res.prediction);
      setSuccess(
        `Locked in "${selectedBucket}" for Innings ${scorecard.currentInnings}, Over ${targetOver}!`
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Could not save prediction.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="stack">
      <section className="card" aria-label="Over Run Predictions">
        <div className="card-header">
          <h2 className="card-title">
            <Target size={17} color="#10b981" />
            Predict the Next Over
          </h2>
          <span className="pill">10 pts exact · 3 pts adjacent</span>
        </div>

        {isAllOversStarted ? (
          <div className="alert alert-info">
            All overs in this innings have started or the match is completed.
          </div>
        ) : (
          <>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Predicting for{' '}
              <strong style={{ color: 'var(--text)' }}>
                Innings {scorecard.currentInnings} · Over {targetOver}
              </strong>{' '}
              (locks automatically when ball 1 of Over {targetOver} is bowled).
            </div>

            {existingForTarget ? (
              <div className="alert alert-success" style={{ marginTop: 10 }}>
                <Lock size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                You predicted <strong>{existingForTarget.bucket} runs</strong> for Over{' '}
                {existingForTarget.over}. Waiting for over completion!
              </div>
            ) : (
              <>
                <div className="bucket-grid" role="radiogroup" aria-label="Select runs bucket">
                  {BUCKETS.map((b) => (
                    <button
                      key={b.value}
                      type="button"
                      role="radio"
                      aria-checked={selectedBucket === b.value}
                      className={`bucket-btn ${selectedBucket === b.value ? 'selected' : ''}`}
                      onClick={() => setSelectedBucket(b.value)}
                    >
                      <span>{b.label}</span>
                      <small>{b.hint}</small>
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: '100%' }}
                  disabled={submitting}
                  onClick={handleSubmit}
                >
                  {user
                    ? submitting
                      ? 'Submitting...'
                      : `Submit Prediction (${selectedBucket}) for Over ${targetOver}`
                    : 'Sign in to Predict'}
                </button>
              </>
            )}
          </>
        )}

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        {success && (
          <div className="alert alert-success" role="status">
            {success}
          </div>
        )}

        {predictions.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: 6 }}>
              Your Predictions
            </div>
            <div className="stack" style={{ gap: 6 }}>
              {predictions.slice(0, 6).map((p) => (
                <div
                  key={p.id}
                  className="crease-box"
                  style={{ fontSize: '0.78rem', padding: '7px 10px' }}
                >
                  <span>
                    Inn {p.innings} · Over {p.over}: <strong>{p.bucket}</strong>
                  </span>
                  {p.pointsAwarded !== null ? (
                    <span
                      className={`pill ${
                        p.pointsAwarded === 10
                          ? 'pill-live'
                          : p.pointsAwarded === 3
                            ? 'pill-warn'
                            : ''
                      }`}
                    >
                      +{p.pointsAwarded} pts (Actual: {p.actualRuns})
                    </span>
                  ) : (
                    <span className="pill">Pending</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="card" aria-label="Prediction Leaderboard">
        <div className="card-header">
          <h2 className="card-title">
            <Trophy size={17} color="#f59e0b" />
            Live Leaderboard
          </h2>
          <span className="pill tabular">{leaderboard.length} players</span>
        </div>

        {leaderboard.length === 0 ? (
          <p style={{ color: 'var(--text-muted)', fontSize: '0.84rem', margin: 0 }}>
            No predictions placed yet. Predict the next over to climb the leaderboard!
          </p>
        ) : (
          <div className="table-wrap">
            <table className="stats-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Fan</th>
                  <th className="num">Exact</th>
                  <th className="num">Close</th>
                  <th className="num">Pts</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((entry) => (
                  <tr key={entry.userId}>
                    <td className="tabular" style={{ fontWeight: 700 }}>
                      {entry.rank === 1 ? (
                        <Award size={14} color="#f59e0b" aria-label="Rank 1" />
                      ) : (
                        entry.rank
                      )}
                    </td>
                    <td style={{ fontWeight: entry.userId === user?.id ? 700 : 500 }}>
                      {entry.name}
                      {entry.userId === user?.id ? ' (You)' : ''}
                    </td>
                    <td className="num">{entry.exactHits}</td>
                    <td className="num">{entry.closeHits}</td>
                    <td className="num" style={{ fontWeight: 800, color: '#34d399' }}>
                      {entry.points}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
