import { useEffect, useState, useCallback, useMemo, Fragment } from 'react';
import api from '../services/api';
import Sidebar from '../components/Sidebar';
import { useNotification } from '../context/NotificationContext';
import {
  ShieldAlert,
  AlertCircle,
  RefreshCw,
  Filter,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Lock,
  UserX,
  KeyRound,
  Gauge,
  Laptop,
  Ban,
  Copy,
  Check,
  Calendar,
} from 'lucide-react';
import './SecurityEvents.css';

const EVENT_TYPE_LABELS = {
  login_failed: { label: 'Login Failed', badge: 'warning', icon: UserX },
  lockout: { label: 'Account Lockout', badge: 'danger', icon: Lock },
  token_reuse: { label: 'Token Reuse', badge: 'danger', icon: KeyRound },
  rate_limit: { label: 'Rate Limit', badge: 'warning', icon: Gauge },
  new_device: { label: 'New Device', badge: 'info', icon: Laptop },
  permission_denied: { label: 'Permission Denied', badge: 'warning', icon: Ban },
};

const UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function formatShortTimestamp(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function formatFullTimestamp(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-US', {
    dateStyle: 'full',
    timeStyle: 'long',
  });
}

function formatPeriodLabel(startDate, endDate) {
  const fmt = (str) => {
    if (!str) return '';
    const d = new Date(`${str}T00:00:00`);
    if (Number.isNaN(d.getTime())) return str;
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  if (startDate && endDate) return `${fmt(startDate)} – ${fmt(endDate)}`;
  if (startDate) return `From ${fmt(startDate)}`;
  if (endDate) return `Until ${fmt(endDate)}`;
  return 'All time';
}

function summarizeDetails(details) {
  if (!details) return { summary: '—', uuids: [], isTruncated: false };
  const raw = String(details);
  const uuids = Array.from(new Set(raw.match(UUID_REGEX) || []));

  // Replace full UUIDs with short form in the summary text
  let compact = raw.replace(UUID_REGEX, (id) => `${id.slice(0, 8)}…${id.slice(-4)}`);
  const maxLen = 78;
  const isTruncated = compact.length > maxLen || raw.length > maxLen;
  const summary = compact.length > maxLen ? `${compact.slice(0, maxLen).trimEnd()}…` : compact;

  return { summary, uuids, isTruncated };
}

/**
 * Collapses identical consecutive events from the same user within 5 seconds into one group.
 */
function groupConsecutiveEvents(events) {
  if (!Array.isArray(events) || events.length === 0) return [];
  const groups = [];

  for (const ev of events) {
    const evTime = new Date(ev.created_at).getTime();
    const userKey = ev.user_id != null ? `id:${ev.user_id}` : `email:${ev.user_email || 'anon'}`;
    const prevGroup = groups[groups.length - 1];

    if (prevGroup) {
      const lastItem = prevGroup.items[prevGroup.items.length - 1];
      const lastTime = new Date(lastItem.created_at).getTime();
      const sameType = ev.type === prevGroup.type;
      const sameUser = userKey === prevGroup.userKey;
      const sameDetails = (ev.details || '') === (prevGroup.details || '');
      const within5s = !Number.isNaN(evTime) && !Number.isNaN(lastTime) && Math.abs(lastTime - evTime) <= 5000;

      if (sameType && sameUser && sameDetails && within5s) {
        prevGroup.items.push(ev);
        continue;
      }
    }

    groups.push({
      groupKey: `grp-${ev.id}`,
      type: ev.type,
      userKey,
      details: ev.details || '',
      primary: ev,
      items: [ev],
    });
  }

  return groups;
}

const CopyUuidButton = ({ uuid }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(uuid);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API may be unavailable in insecure contexts
    }
  };

  return (
    <button
      type="button"
      className={`se-uuid-chip ${copied ? 'copied' : ''}`}
      onClick={handleCopy}
      title={`Copy full UUID: ${uuid}`}
      aria-label={`Copy UUID ${uuid}`}
    >
      <span className="se-uuid-text">{uuid.slice(0, 8)}…{uuid.slice(-4)}</span>
      {copied ? <Check size={12} /> : <Copy size={12} />}
    </button>
  );
};

const SecurityEvents = () => {
  const { error: notifyError } = useNotification();

  const [events, setEvents] = useState([]);
  const [users, setUsers] = useState([]);
  const [stats, setStats] = useState({});
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });

  const [typeFilter, setTypeFilter] = useState('all');
  const [userFilter, setUserFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expandedGroups, setExpandedGroups] = useState({});
  const [expandedDetails, setExpandedDetails] = useState({});

  const fetchEvents = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const params = { page, limit: 20 };
      if (typeFilter !== 'all') params.type = typeFilter;
      if (userFilter !== 'all') params.userId = userFilter;
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;

      const res = await api.get('/security-events', { params });
      setEvents(res.data?.events || []);
      setPagination(res.data?.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 });
      setStats(res.data?.stats || {});
      if (Array.isArray(res.data?.users)) {
        setUsers(res.data.users);
      }
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to load security events.';
      setError(msg);
      notifyError(msg);
    } finally {
      setLoading(false);
    }
  }, [page, typeFilter, userFilter, startDate, endDate, notifyError]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  const handleResetFilters = () => {
    setTypeFilter('all');
    setUserFilter('all');
    setStartDate('');
    setEndDate('');
    setPage(1);
  };

  const handleKpiClick = (targetType) => {
    setTypeFilter((prev) => (targetType !== 'all' && prev === targetType ? 'all' : targetType));
    setPage(1);
  };

  const toggleGroupExpand = (groupKey) => {
    setExpandedGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };

  const toggleDetailsExpand = (rowKey) => {
    setExpandedDetails((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
  };

  const groupedEvents = useMemo(() => groupConsecutiveEvents(events), [events]);
  const periodLabel = useMemo(() => formatPeriodLabel(startDate, endDate), [startDate, endDate]);

  const kpiCards = [
    { key: 'all', label: 'Total Events', value: Number(stats.totalCount || 0), tone: 'neutral' },
    { key: 'login_failed', label: 'Failed Logins', value: Number(stats.loginFailedCount || 0), tone: 'warning' },
    { key: 'lockout', label: 'Lockouts', value: Number(stats.lockoutCount || 0), tone: 'danger' },
    { key: 'token_reuse', label: 'Token Reuse', value: Number(stats.tokenReuseCount || 0), tone: 'danger' },
    { key: 'new_device', label: 'New Devices', value: Number(stats.newDeviceCount || 0), tone: 'info' },
    { key: 'permission_denied', label: 'Permission Denied', value: Number(stats.permissionDeniedCount || 0), tone: 'warning' },
  ];

  return (
    <div className="app-container">
      <Sidebar />
      <main className="page-shell security-events-main">
        <div className="se-header">
          <div className="se-title-group">
            <div className="se-title-row">
              <h1 className="se-title">Security Events</h1>
              <span className="se-scope-pill neutral">
                <ShieldAlert size={13} />
                Admin Only
              </span>
            </div>
            <p className="se-subtitle">
              Monitor failed logins, lockouts, refresh token reuse, rate-limit violations, new device sign-ins, and access denials.
            </p>
          </div>
          <button type="button" className="se-refresh-btn" onClick={fetchEvents} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} />
            Refresh
          </button>
        </div>

        {/* Summary Stats Section */}
        <section className="se-stats-section" aria-label="Security event summary">
          <div className="se-stats-meta">
            <span className="se-period-label">
              <Calendar size={13} />
              Period: <strong>{periodLabel}</strong>
            </span>
          </div>
          <div className="se-stats-grid">
            {kpiCards.map((card) => {
              const isActive = typeFilter === card.key;
              return (
                <button
                  key={card.key}
                  type="button"
                  className={`se-stat-card ${isActive ? 'active' : ''} tone-${card.tone}`}
                  onClick={() => handleKpiClick(card.key)}
                  aria-pressed={isActive}
                >
                  <span className="se-stat-label">{card.label}</span>
                  <strong className={`se-stat-value ${card.tone}`}>{card.value}</strong>
                </button>
              );
            })}
          </div>
        </section>

        {/* Filter Bar */}
        <div className="se-filters-card">
          <div className="se-filter-item">
            <label htmlFor="se-type">Event Type</label>
            <select
              id="se-type"
              value={typeFilter}
              onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}
            >
              <option value="all">All Types</option>
              <option value="login_failed">Login Failed</option>
              <option value="lockout">Lockout</option>
              <option value="token_reuse">Token Reuse</option>
              <option value="rate_limit">Rate Limit</option>
              <option value="new_device">New Device</option>
              <option value="permission_denied">Permission Denied</option>
            </select>
          </div>

          <div className="se-filter-item">
            <label htmlFor="se-user">User</label>
            <select
              id="se-user"
              value={userFilter}
              onChange={(e) => { setUserFilter(e.target.value); setPage(1); }}
            >
              <option value="all">All Users</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.email})
                </option>
              ))}
            </select>
          </div>

          <div className="se-filter-item">
            <label htmlFor="se-start">Start Date</label>
            <input
              id="se-start"
              type="date"
              value={startDate}
              onChange={(e) => { setStartDate(e.target.value); setPage(1); }}
            />
          </div>

          <div className="se-filter-item">
            <label htmlFor="se-end">End Date</label>
            <input
              id="se-end"
              type="date"
              value={endDate}
              onChange={(e) => { setEndDate(e.target.value); setPage(1); }}
            />
          </div>

          <button className="se-reset-btn" onClick={handleResetFilters}>
            <Filter size={14} />
            Reset
          </button>
        </div>

        {/* Content Card */}
        <div className="se-table-card">
          {loading ? (
            <div className="se-state-box">
              <RefreshCw size={24} className="spin" />
              <p>Loading security events...</p>
            </div>
          ) : error ? (
            <div className="se-state-box error">
              <AlertCircle size={24} />
              <p>{error}</p>
              <button className="se-retry-btn" onClick={fetchEvents}>
                Try Again
              </button>
            </div>
          ) : events.length === 0 ? (
            <div className="se-state-box">
              <ShieldAlert size={28} />
              <p>No security events match the selected filters.</p>
            </div>
          ) : (
            <>
              <div className="se-table-wrap">
                <table className="se-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Type</th>
                      <th>User</th>
                      <th>IP Address</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groupedEvents.map((group) => {
                      const ev = group.primary;
                      const meta = EVENT_TYPE_LABELS[ev.type] || { label: ev.type, badge: 'info', icon: ShieldAlert };
                      const IconComp = meta.icon;
                      const isGroup = group.items.length > 1;
                      const isGroupExpanded = !!expandedGroups[group.groupKey];
                      const isDetailsExpanded = !!expandedDetails[group.groupKey];
                      const { summary, uuids, isTruncated } = summarizeDetails(ev.details);

                      return (
                        <Fragment key={group.groupKey}>
                          <tr className={isGroup ? 'se-group-row' : ''}>
                            <td className="se-time-cell">
                              <span
                                className="se-time-text"
                                title={formatFullTimestamp(ev.created_at)}
                              >
                                {formatShortTimestamp(ev.created_at)}
                              </span>
                            </td>
                            <td className="se-type-cell">
                              <div className="se-type-wrap">
                                <span className={`se-badge ${meta.badge}`}>
                                  <IconComp size={13} aria-hidden="true" />
                                  <span>{meta.label}</span>
                                </span>
                                {isGroup && (
                                  <button
                                    type="button"
                                    className="se-count-btn"
                                    onClick={() => toggleGroupExpand(group.groupKey)}
                                    aria-expanded={isGroupExpanded}
                                    title={`Expand ${group.items.length} identical consecutive events`}
                                  >
                                    <span>×{group.items.length}</span>
                                    {isGroupExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                  </button>
                                )}
                              </div>
                            </td>
                            <td>
                              {ev.user_email ? (
                                <div className="se-user-cell">
                                  <strong>{ev.user_name}</strong>
                                  <span>{ev.user_email}</span>
                                </div>
                              ) : (
                                <span className="se-muted">Anonymous / Unknown</span>
                              )}
                            </td>
                            <td className="se-ip-cell">{ev.ip || '—'}</td>
                            <td className="se-details-cell">
                              <div className="se-details-summary-row">
                                <span
                                  className="se-details-summary"
                                  title={ev.details || ''}
                                >
                                  {summary}
                                </span>
                                {isTruncated && (
                                  <button
                                    type="button"
                                    className="se-details-toggle"
                                    onClick={() => toggleDetailsExpand(group.groupKey)}
                                    aria-expanded={isDetailsExpanded}
                                  >
                                    {isDetailsExpanded ? 'Hide raw' : 'Raw'}
                                  </button>
                                )}
                              </div>
                              {uuids.length > 0 && (
                                <div className="se-uuid-list">
                                  {uuids.map((u) => (
                                    <CopyUuidButton key={u} uuid={u} />
                                  ))}
                                </div>
                              )}
                            </td>
                          </tr>

                          {isDetailsExpanded && ev.details && (
                            <tr className="se-raw-detail-row">
                              <td colSpan={5}>
                                <div className="se-raw-detail-box">
                                  <span className="se-raw-detail-label">Raw details:</span>
                                  <code className="se-raw-detail-code">{ev.details}</code>
                                </div>
                              </td>
                            </tr>
                          )}

                          {isGroup && isGroupExpanded && group.items.map((item) => {
                            const itemDetailsKey = `item-${item.id}`;
                            const itemDetails = summarizeDetails(item.details);
                            const isItemExpanded = !!expandedDetails[itemDetailsKey];
                            return (
                              <Fragment key={item.id}>
                                <tr className="se-sub-row">
                                  <td className="se-time-cell">
                                    <span
                                      className="se-time-text"
                                      title={formatFullTimestamp(item.created_at)}
                                    >
                                      {formatShortTimestamp(item.created_at)}
                                    </span>
                                  </td>
                                  <td className="se-type-cell">
                                    <span className="se-sub-marker">Occurrence #{item.id}</span>
                                  </td>
                                  <td>
                                    {item.user_email ? (
                                      <div className="se-user-cell">
                                        <strong>{item.user_name}</strong>
                                        <span>{item.user_email}</span>
                                      </div>
                                    ) : (
                                      <span className="se-muted">Anonymous / Unknown</span>
                                    )}
                                  </td>
                                  <td className="se-ip-cell">{item.ip || '—'}</td>
                                  <td className="se-details-cell">
                                    <div className="se-details-summary-row">
                                      <span className="se-details-summary" title={item.details || ''}>
                                        {itemDetails.summary}
                                      </span>
                                      {itemDetails.isTruncated && (
                                        <button
                                          type="button"
                                          className="se-details-toggle"
                                          onClick={() => toggleDetailsExpand(itemDetailsKey)}
                                          aria-expanded={isItemExpanded}
                                        >
                                          {isItemExpanded ? 'Hide raw' : 'Raw'}
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                                {isItemExpanded && item.details && (
                                  <tr className="se-raw-detail-row">
                                    <td colSpan={5}>
                                      <div className="se-raw-detail-box">
                                        <span className="se-raw-detail-label">Raw details:</span>
                                        <code className="se-raw-detail-code">{item.details}</code>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </Fragment>
                            );
                          })}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="se-pagination">
                <span className="se-page-info">
                  Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
                </span>
                <div className="se-page-btns">
                  <button
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft size={16} />
                    Prev
                  </button>
                  <button
                    disabled={page >= pagination.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
};

export default SecurityEvents;
