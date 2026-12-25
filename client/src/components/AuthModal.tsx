import { FormEvent, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { api, ApiError } from '../api';
import { User } from '../types';

interface AuthModalProps {
  onClose: () => void;
  onAuthenticated: (token: string, user: User) => void;
}

export function AuthModal({ onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res =
        mode === 'signup'
          ? await api.signup(email, password, name)
          : await api.login(email, password);
      onAuthenticated(res.token, res.user);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Authentication failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleQuickFanJoin = async () => {
    setLoading(true);
    setError(null);
    const id = Math.floor(1000 + Math.random() * 9000);
    try {
      const res = await api.signup(
        `fan${id}@krikbuzz.live`,
        `FanPass@${id}`,
        `Cricket Fan #${id}`
      );
      onAuthenticated(res.token, res.user);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Quick sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Account authentication">
      <div className="modal-card">
        <div className="card-header">
          <h2 className="card-title">
            {mode === 'login' ? 'Join Krikbuzz Live' : 'Create Fan Account'}
          </h2>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          style={{ width: '100%', marginBottom: 14 }}
          disabled={loading}
          onClick={() => void handleQuickFanJoin()}
        >
          <Sparkles size={15} />
          1-Click Instant Fan Pass (Predict & Chat)
        </button>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            marginBottom: 14,
            fontSize: '0.74rem',
            color: 'var(--text-muted)',
          }}
        >
          <span style={{ flex: 1, height: 1, background: 'var(--border)' }} />
          <span>OR USE EMAIL</span>
          <span style={{ flex: 1, height: 1, background: 'var(--border)' }} />
        </div>

        <div className="desktop-subtabs" style={{ marginBottom: 14 }}>
          <button
            type="button"
            className={`subtab-btn ${mode === 'login' ? 'active' : ''}`}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
          >
            Log In
          </button>
          <button
            type="button"
            className={`subtab-btn ${mode === 'signup' ? 'active' : ''}`}
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
          >
            Sign Up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="stack">
          {mode === 'signup' && (
            <label style={{ fontSize: '0.82rem' }}>
              Display Name
              <input
                type="text"
                className="input"
                style={{ marginTop: 4 }}
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Virat Fan"
              />
            </label>
          )}
          <label style={{ fontSize: '0.82rem' }}>
            Email
            <input
              type="email"
              className="input"
              style={{ marginTop: 4 }}
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@krikbuzz.live"
            />
          </label>
          <label style={{ fontSize: '0.82rem' }}>
            Password
            <input
              type="password"
              className="input"
              style={{ marginTop: 4 }}
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
            />
          </label>

          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="btn" disabled={loading}>
            {loading ? 'Please wait...' : mode === 'login' ? 'Log In' : 'Create Fan Account'}
          </button>
        </form>
      </div>
    </div>
  );
}
