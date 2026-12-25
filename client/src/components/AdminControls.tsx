import { useState } from 'react';
import { FastForward, Pause, Play, RotateCcw, Shield } from 'lucide-react';
import { api, ApiError } from '../api';

interface AdminControlsProps {
  matchId: string;
  token: string;
  simulatorRunning: boolean;
  onSimulatorToggle: (running: boolean) => void;
}

export function AdminControls({
  matchId,
  token,
  simulatorRunning,
  onSimulatorToggle,
}: AdminControlsProps) {
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const runAction = async (body: Record<string, unknown>, label: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.simulate(matchId, body, token);
      if (typeof res.simulatorRunning === 'boolean') {
        onSimulatorToggle(res.simulatorRunning);
      }
      setStatusMsg(`${label} executed.`);
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : 'Admin action failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="card"
      style={{ borderColor: 'rgba(245, 158, 11, 0.35)' }}
      aria-label="Admin Match Simulator Controls"
    >
      <div className="card-header">
        <h2 className="card-title">
          <Shield size={16} color="#fbbf24" />
          Admin Match Controls
        </h2>
        <span className="pill pill-warn">{simulatorRunning ? 'Auto-Sim On' : 'Paused'}</span>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={busy}
          onClick={() => void runAction({ action: 'ball' }, 'Next ball')}
        >
          <FastForward size={14} /> Bowl Ball
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => void runAction({ action: 'ball', runsBat: 6 }, 'Sixer')}
        >
          +6 Six
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => void runAction({ action: 'ball', isWicket: true, wicketKind: 'bowled' }, 'Wicket')}
        >
          Wicket!
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() =>
            void runAction(
              { action: simulatorRunning ? 'stop' : 'start' },
              simulatorRunning ? 'Pause simulator' : 'Start simulator'
            )
          }
        >
          {simulatorRunning ? <Pause size={14} /> : <Play size={14} />}
          {simulatorRunning ? 'Pause' : 'Resume'}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          disabled={busy}
          onClick={() => void runAction({ action: 'reset' }, 'New match cycle')}
        >
          <RotateCcw size={14} /> New Cycle
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          disabled={busy}
          onClick={() =>
            void runAction(
              { action: 'end', resultText: 'Match concluded — upcoming fixtures available' },
              'End live match (show schedule)'
            )
          }
        >
          End Live (Show Schedule)
        </button>
      </div>

      {statusMsg && (
        <div style={{ marginTop: 8, fontSize: '0.76rem', color: 'var(--text-muted)' }}>
          {statusMsg}
        </div>
      )}
    </section>
  );
}
