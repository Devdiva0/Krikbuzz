import { Bell, BellRing, Calendar, LogIn, LogOut, Radio, Shield, Wifi, WifiOff } from 'lucide-react';
import { User } from '../types';
import { WsStatus } from '../hooks/useMatchSocket';

interface HeaderProps {
  user: User | null;
  wsStatus: WsStatus;
  lastSeq: number;
  hasLiveMatch: boolean;
  viewMode: 'live' | 'schedule';
  onChangeViewMode: (mode: 'live' | 'schedule') => void;
  wicketAlertsEnabled: boolean;
  onToggleWicketAlerts: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function Header({
  user,
  wsStatus,
  lastSeq,
  hasLiveMatch,
  viewMode,
  onChangeViewMode,
  wicketAlertsEnabled,
  onToggleWicketAlerts,
  onOpenAuth,
  onLogout,
}: HeaderProps) {
  return (
    <header className="top-header">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">
          KB
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="brand-title">
            <span>Krikbuzz Live</span>
            <span
              className={`pill ${
                !hasLiveMatch
                  ? 'pill-warn'
                  : wsStatus === 'connected'
                    ? 'pill-live'
                    : wsStatus === 'offline'
                      ? 'pill-danger'
                      : 'pill-warn'
              }`}
              aria-live="polite"
            >
              {!hasLiveMatch ? (
                <>
                  <Calendar size={12} aria-hidden="true" />
                  SCHEDULE
                </>
              ) : wsStatus === 'connected' ? (
                <>
                  <span className="dot-pulse" aria-hidden="true" />
                  LIVE
                </>
              ) : wsStatus === 'offline' ? (
                <>
                  <WifiOff size={12} aria-hidden="true" />
                  OFFLINE
                </>
              ) : (
                <>
                  <Wifi size={12} aria-hidden="true" />
                  SYNCING
                </>
              )}
            </span>
          </div>
          <div className="brand-sub tabular">
            {hasLiveMatch
              ? `Ball-by-ball AI Match Centre · Seq #${lastSeq}`
              : 'No match live right now · Upcoming cricket schedule'}
          </div>
        </div>
      </div>

      <div className="header-actions">
        <div className="desktop-subtabs" role="group" aria-label="Switch Live or Schedule">
          {hasLiveMatch && (
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'live' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => onChangeViewMode('live')}
            >
              <Radio size={13} />
              <span>Live</span>
            </button>
          )}
          <button
            type="button"
            className={`btn btn-sm ${viewMode === 'schedule' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => onChangeViewMode('schedule')}
          >
            <Calendar size={13} />
            <span>Schedule</span>
          </button>
        </div>

        <button
          type="button"
          className={`btn btn-sm ${wicketAlertsEnabled ? 'btn-primary' : 'btn-ghost'}`}
          onClick={onToggleWicketAlerts}
          aria-pressed={wicketAlertsEnabled}
          aria-label="Toggle wicket push notifications"
          title="Get push alerts whenever a wicket falls"
        >
          {wicketAlertsEnabled ? <BellRing size={14} /> : <Bell size={14} />}
          <span className="hide-on-mobile">
            {wicketAlertsEnabled ? 'Wicket Alerts On' : 'Wicket Alerts'}
          </span>
        </button>

        {user ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="pill">
              {user.role === 'admin' && <Shield size={12} color="#fbbf24" />}
              <span>{user.name}</span>
            </span>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={onLogout}
              aria-label="Log out"
            >
              <LogOut size={14} />
              <span className="hide-on-mobile">Log out</span>
            </button>
          </div>
        ) : (
          <button type="button" className="btn btn-sm btn-primary" onClick={onOpenAuth}>
            <LogIn size={14} />
            <span>Sign In</span>
          </button>
        )}
      </div>
    </header>
  );
}
