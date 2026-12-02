import { useEffect, useState, useCallback, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import api, { setAccessToken } from '../services/api';
import Sidebar from '../components/Sidebar';
import { useNotification } from '../context/NotificationContext';
import ConfirmDialog from '../components/ConfirmDialog';
import SessionRow from '../components/security/SessionRow';
import SessionGroup from '../components/security/SessionGroup';
import PasswordForm from '../components/security/PasswordForm';
import { parseUserAgent } from '../utils/userAgent';
import {
  Laptop,
  KeyRound,
  RefreshCw,
  LogOut,
  AlertCircle,
  ShieldCheck,
} from 'lucide-react';
import './ActiveSessions.css';

const INITIAL_OTHER_LIMIT = 10;

const ActiveSessions = () => {
  const { success, error: notifyError } = useNotification();
  const navigate = useNavigate();
  const location = useLocation();

  const [activeTab, setActiveTab] = useState(() =>
    location.hash === '#password' ? 'password' : 'sessions'
  );

  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revokingId, setRevokingId] = useState(null);
  const [revokingBulk, setRevokingBulk] = useState(false);
  const [removingIds, setRemovingIds] = useState(() => new Set());
  const [showAllOther, setShowAllOther] = useState(false);

  const [confirmState, setConfirmState] = useState(null);
  const [changingPw, setChangingPw] = useState(false);

  const selectTab = (tab) => {
    setActiveTab(tab);
    window.history.replaceState(null, '', `#${tab}`);
  };

  const fetchSessions = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const res = await api.get('/auth/sessions');
      setSessions(res.data?.sessions || []);
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to load active sessions.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .get('/auth/sessions')
      .then((res) => {
        if (active) setSessions(res.data?.sessions || []);
      })
      .catch((err) => {
        if (active) {
          setError(err.response?.data?.message || 'Failed to load active sessions.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const currentSession = useMemo(
    () => sessions.find((s) => s.is_current) || null,
    [sessions]
  );

  const otherSessions = useMemo(
    () => sessions.filter((s) => !s.is_current),
    [sessions]
  );

  const currentLocationKey = currentSession
    ? currentSession.location || currentSession.ip || ''
    : '';

  // Partition other sessions into browser/device rows and grouped API/script clients
  const { regularOtherSessions, scriptClients } = useMemo(() => {
    const regular = [];
    const scripts = [];
    for (const s of otherSessions) {
      const isApi = s.deviceType === 'api' || parseUserAgent(s.user_agent).isScriptClient;
      if (isApi) {
        scripts.push(s);
      } else {
        regular.push(s);
      }
    }
    if (scripts.length < 2) {
      return { regularOtherSessions: otherSessions, scriptClients: [] };
    }
    return { regularOtherSessions: regular, scriptClients: scripts };
  }, [otherSessions]);

  const visibleRegularSessions = showAllOther
    ? regularOtherSessions
    : regularOtherSessions.slice(0, INITIAL_OTHER_LIMIT);
  const hiddenCount = Math.max(0, regularOtherSessions.length - visibleRegularSessions.length);

  const animateRemoveSessions = (idsToRemove) => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setSessions((prev) => prev.filter((s) => !idsToRemove.includes(s.id)));
      return;
    }

    setRemovingIds((prev) => {
      const next = new Set(prev);
      idsToRemove.forEach((id) => next.add(id));
      return next;
    });

    setTimeout(() => {
      setSessions((prev) => prev.filter((s) => !idsToRemove.includes(s.id)));
      setRemovingIds((prev) => {
        const next = new Set(prev);
        idsToRemove.forEach((id) => next.delete(id));
        return next;
      });
    }, 200);
  };

  const executeSingleRevoke = async (session, label) => {
    try {
      setRevokingId(session.id);
      await api.delete(`/auth/sessions/${session.id}`);
      setConfirmState(null);
      success(`Signed out ${label}.`);
      animateRemoveSessions([session.id]);
    } catch (err) {
      notifyError(err.response?.data?.message || 'Failed to revoke session.');
    } finally {
      setRevokingId(null);
    }
  };

  const executeBulkRevoke = async (targetSessions, successMessage) => {
    try {
      setRevokingBulk(true);
      await Promise.all(
        targetSessions.map((s) => api.delete(`/auth/sessions/${s.id}`))
      );
      setConfirmState(null);
      success(successMessage);
      animateRemoveSessions(targetSessions.map((s) => s.id));
    } catch (err) {
      notifyError(err.response?.data?.message || 'Failed to revoke one or more sessions.');
      fetchSessions();
    } finally {
      setRevokingBulk(false);
    }
  };

  const handleRequestRevokeSingle = (session, label) => {
    setConfirmState({
      type: 'single',
      title: `Sign out ${label}?`,
      description:
        'This will immediately end that session. Anyone using that device will need to sign in again.',
      confirmLabel: 'Sign out',
      onConfirm: () => executeSingleRevoke(session, label),
    });
  };

  const handleRequestRevokeGroup = (groupSessions) => {
    const count = groupSessions.length;
    setConfirmState({
      type: 'group',
      title: `Revoke all ${count} API / Script clients?`,
      description: `All ${count} non-browser sessions will be signed out immediately. Any active scripts using those tokens will need to re-authenticate.`,
      confirmLabel: `Revoke all (${count})`,
      onConfirm: () =>
        executeBulkRevoke(
          groupSessions,
          `Revoked ${count} API / Script client sessions.`
        ),
    });
  };

  const handleRequestSignOutOthers = () => {
    if (otherSessions.length === 0) return;
    const count = otherSessions.length;
    setConfirmState({
      type: 'others',
      title: 'Sign out of all other devices?',
      description: `This will immediately sign out ${count} other active ${
        count === 1 ? 'session' : 'sessions'
      }. Your current session on this device will stay signed in.`,
      confirmLabel: 'Sign out other devices',
      onConfirm: () =>
        executeBulkRevoke(
          otherSessions,
          `Signed out of ${count} other ${count === 1 ? 'device' : 'devices'}.`
        ),
    });
  };

  const handleChangePassword = async ({ currentPassword, newPassword }) => {
    try {
      setChangingPw(true);
      await api.post('/auth/change-password', { currentPassword, newPassword });
      const otherCount = otherSessions.length;
      success(
        `Password updated. ${otherCount} other ${
          otherCount === 1 ? 'device was' : 'devices were'
        } signed out.`
      );
      setAccessToken(null);
      navigate('/login');
    } catch (err) {
      notifyError(err.response?.data?.message || 'Failed to change password.');
    } finally {
      setChangingPw(false);
    }
  };

  const totalCount = sessions.length;
  const currentCount = currentSession ? 1 : 0;
  const summaryText = `${totalCount} active ${totalCount === 1 ? 'session' : 'sessions'} · ${currentCount} this device`;

  const handleTabKeyDown = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      selectTab(activeTab === 'sessions' ? 'password' : 'sessions');
    }
  };

  return (
    <div className="app-container">
      <Sidebar />
      <main className="page-shell sessions-main">
        <header className="sessions-page-header">
          <div>
            <h1 className="sessions-title">Security</h1>
            <p className="sessions-subtitle">
              Manage your signed-in devices, active sessions, and account password.
            </p>
          </div>
        </header>

        {/* Tabs */}
        <div className="sessions-tabs" role="tablist" aria-label="Security settings">
          <button
            type="button"
            role="tab"
            id="tab-sessions"
            aria-selected={activeTab === 'sessions'}
            aria-controls="panel-sessions"
            className={`sessions-tab ${activeTab === 'sessions' ? 'is-active' : ''}`}
            onClick={() => selectTab('sessions')}
            onKeyDown={handleTabKeyDown}
          >
            <Laptop size={16} aria-hidden="true" />
            <span>Sessions</span>
            {!loading && <span className="sessions-tab-count">{totalCount}</span>}
          </button>
          <button
            type="button"
            role="tab"
            id="tab-password"
            aria-selected={activeTab === 'password'}
            aria-controls="panel-password"
            className={`sessions-tab ${activeTab === 'password' ? 'is-active' : ''}`}
            onClick={() => selectTab('password')}
            onKeyDown={handleTabKeyDown}
          >
            <KeyRound size={16} aria-hidden="true" />
            <span>Password</span>
          </button>
        </div>

        {/* Sessions Tab Panel */}
        {activeTab === 'sessions' && (
          <section
            id="panel-sessions"
            role="tabpanel"
            aria-labelledby="tab-sessions"
            className="sessions-card"
          >
            <div className="sessions-card-header">
              <div>
                <h2 className="sessions-card-title">Active sessions</h2>
                <p className="sessions-summary-line">
                  {loading && sessions.length === 0 ? 'Checking active sessions...' : summaryText}
                </p>
              </div>
              <div className="sessions-header-actions">
                <button
                  type="button"
                  className="sessions-btn-neutral"
                  onClick={fetchSessions}
                  disabled={loading}
                  aria-label="Refresh active sessions"
                >
                  <RefreshCw size={14} className={loading ? 'spin' : ''} aria-hidden="true" />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  className="sessions-btn-quiet-danger"
                  onClick={handleRequestSignOutOthers}
                  disabled={loading || otherSessions.length === 0 || revokingBulk}
                >
                  <LogOut size={14} aria-hidden="true" />
                  <span>Sign out of all other devices</span>
                </button>
              </div>
            </div>

            {loading && sessions.length === 0 ? (
              <div className="sessions-skeleton-list" aria-busy="true" aria-label="Loading sessions">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="session-skeleton-row">
                    <div className="skeleton-circle" />
                    <div className="skeleton-lines">
                      <div className="skeleton-line skeleton-line-lg" />
                      <div className="skeleton-line skeleton-line-sm" />
                    </div>
                    <div className="skeleton-pill" />
                  </div>
                ))}
              </div>
            ) : error ? (
              <div className="sessions-state is-error" role="alert">
                <AlertCircle size={20} aria-hidden="true" />
                <span>{error}</span>
                <button type="button" className="sessions-btn-neutral" onClick={fetchSessions}>
                  Try again
                </button>
              </div>
            ) : (
              <div className="sessions-sections">
                {/* This device */}
                {currentSession && (
                  <div className="sessions-section">
                    <h3 className="sessions-section-heading">This device</h3>
                    <div className="sessions-table-head" aria-hidden="true">
                      <span>Device</span>
                      <span>Location / IP</span>
                      <span>Last active</span>
                      <span className="align-right">Actions</span>
                    </div>
                    <div className="sessions-table-body">
                      <SessionRow session={currentSession} />
                    </div>
                  </div>
                )}

                {/* Other sessions */}
                <div className="sessions-section">
                  <h3 className="sessions-section-heading">
                    Other sessions {otherSessions.length > 0 ? `(${otherSessions.length})` : ''}
                  </h3>

                  {otherSessions.length === 0 ? (
                    <div className="sessions-empty-state">
                      <ShieldCheck size={20} aria-hidden="true" />
                      <span>No other active sessions. You&apos;re only signed in here.</span>
                    </div>
                  ) : (
                    <>
                      <div className="sessions-table-head" aria-hidden="true">
                        <span>Device</span>
                        <span>Location / IP</span>
                        <span>Last active</span>
                        <span className="align-right">Actions</span>
                      </div>
                      <div className="sessions-table-body">
                        {scriptClients.length > 0 && (
                          <SessionGroup
                            sessions={scriptClients}
                            currentLocationKey={currentLocationKey}
                            revokingId={revokingId}
                            removingIds={removingIds}
                            isRevokingGroup={revokingBulk}
                            onRequestRevoke={handleRequestRevokeSingle}
                            onRequestRevokeGroup={handleRequestRevokeGroup}
                          />
                        )}

                        {visibleRegularSessions.map((s) => {
                          const loc = s.location || s.ip || '';
                          const isNewLoc = Boolean(
                            currentLocationKey && loc && loc !== currentLocationKey
                          );
                          return (
                            <SessionRow
                              key={s.id}
                              session={s}
                              isNewLocation={isNewLoc}
                              isRevoking={revokingId === s.id || revokingBulk}
                              isRemoving={removingIds.has(s.id)}
                              onRequestRevoke={handleRequestRevokeSingle}
                            />
                          );
                        })}
                      </div>

                      {hiddenCount > 0 && (
                        <div className="sessions-pagination">
                          <button
                            type="button"
                            className="sessions-btn-neutral"
                            onClick={() => setShowAllOther(true)}
                          >
                            Show older sessions ({hiddenCount} more)
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Password Tab Panel */}
        {activeTab === 'password' && (
          <section
            id="panel-password"
            role="tabpanel"
            aria-labelledby="tab-password"
            className="sessions-card"
          >
            <div className="sessions-card-header">
              <div>
                <h2 className="sessions-card-title">Change password</h2>
                <p className="sessions-summary-line">
                  Use a strong, unique password to protect your account.
                </p>
              </div>
            </div>
            <PasswordForm
              onSubmit={handleChangePassword}
              submitting={changingPw}
              otherSessionsCount={otherSessions.length}
            />
          </section>
        )}

        <ConfirmDialog
          isOpen={Boolean(confirmState)}
          title={confirmState?.title || ''}
          description={confirmState?.description || ''}
          confirmLabel={confirmState?.confirmLabel || 'Confirm'}
          variant="danger"
          loading={Boolean(revokingId) || revokingBulk}
          onConfirm={() => confirmState?.onConfirm?.()}
          onCancel={() => setConfirmState(null)}
        />
      </main>
    </div>
  );
};

export default ActiveSessions;
