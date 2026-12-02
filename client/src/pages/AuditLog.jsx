import React, { useState, useEffect, useCallback, useMemo, Fragment } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';
import Sidebar from '../components/Sidebar';
import {
  History,
  Search,
  PlusCircle,
  Edit3,
  Trash2,
  User,
  AlertCircle,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Settings,
  Copy,
  Check,
  X,
  ArrowUpRight
} from 'lucide-react';
import './AuditLog.css';

const ACTION_META = {
  CREATE: { label: 'Created', className: 'audit-badge-create' },
  UPDATE: { label: 'Updated', className: 'audit-badge-update' },
  DELETE: { label: 'Deleted', className: 'audit-badge-delete' },
  RESTORE: { label: 'Restored', className: 'audit-badge-restore' },
};

const ENTITY_LABEL_MAP = {
  EMPLOYEE: 'Employee',
  OFFICE: 'Office',
  OFFICE_LOCATION: 'Office',
  SHIFT: 'Shift',
  SHIFT_ASSIGNMENT: 'Shift assignment',
  WORKING_WEEK: 'Working week',
  HOLIDAY: 'Holiday',
  DEPARTMENT: 'Department',
  LEAVE: 'Leave',
  OVERTIME: 'Overtime',
  PAYROLL: 'Payroll',
  PERIOD: 'Pay period',
  ATTENDANCE: 'Attendance',
  AUDIT_LOG: 'Audit log',
};

function isSystemActor(log) {
  if (!log) return false;
  const name = (log.user_name || '').trim().toLowerCase();
  const email = (log.user_email || '').trim().toLowerCase();
  return (!log.user_id && (name === 'system' || name === '')) || email === 'system@ems.internal';
}

function inferEntityLabel(log) {
  const rawType = (log?.entity_type || '').trim().toUpperCase();
  const text = `${log?.details || ''} ${log?.employee_name || ''}`.toLowerCase();

  if (rawType && rawType !== 'EMPLOYEE' && ENTITY_LABEL_MAP[rawType]) {
    return ENTITY_LABEL_MAP[rawType];
  }

  if (text.includes('shift assignment') || text.includes('assigned shift')) return 'Shift assignment';
  if (text.includes('working week')) return 'Working week';
  if (text.includes('office')) return 'Office';
  if (text.includes('holiday')) return 'Holiday';
  if (text.includes('department')) return 'Department';
  if (text.includes('payroll') || text.includes('payslip')) return 'Payroll';
  if (text.includes('monthly closing') || text.includes('period')) return 'Pay period';
  if (text.includes('overtime')) return 'Overtime';
  if (text.includes('leave')) return 'Leave';
  if (text.includes('attendance')) return 'Attendance';
  if (text.includes('shift')) return 'Shift';

  return ENTITY_LABEL_MAP[rawType] || 'Employee';
}

function formatAuditTimestamp(dateString) {
  if (!dateString) return '—';
  const d = new Date(dateString);
  if (Number.isNaN(d.getTime())) return dateString;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function formatRelativeTooltip(dateString) {
  if (!dateString) return '';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '';
  const diffSeconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSeconds < 60) return 'Just now';
  const mins = Math.floor(diffSeconds / 60);
  if (mins < 60) return `${mins} ${mins === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} ${months === 1 ? 'month' : 'months'} ago`;
  const years = Math.floor(days / 365);
  return `${years} ${years === 1 ? 'year' : 'years'} ago`;
}

function groupConsecutiveLogs(logs) {
  if (!Array.isArray(logs) || logs.length === 0) return [];
  const groups = [];

  for (const log of logs) {
    const logTime = new Date(log.created_at).getTime();
    const actorKey = isSystemActor(log)
      ? 'system'
      : `user:${log.user_id ?? log.user_email ?? log.user_name ?? 'unknown'}`;
    const prev = groups[groups.length - 1];

    if (prev) {
      const lastItem = prev.items[prev.items.length - 1];
      const lastTime = new Date(lastItem.created_at).getTime();
      const sameActor = actorKey === prev.actorKey;
      const sameAction = log.action === prev.action;
      const within5s = !Number.isNaN(logTime) && !Number.isNaN(lastTime) && Math.abs(lastTime - logTime) <= 5000;

      if (sameActor && sameAction && within5s) {
        prev.items.push(log);
        continue;
      }
    }

    groups.push({
      groupKey: `audit-grp-${log.id}`,
      actorKey,
      action: log.action,
      primary: log,
      items: [log],
    });
  }

  return groups;
}

const CopyTextButton = ({ text, label = 'Copy' }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e) => {
    e.stopPropagation();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <button
      type="button"
      className={`audit-copy-btn ${copied ? 'copied' : ''}`}
      onClick={handleCopy}
      title={copied ? 'Copied!' : 'Copy full details'}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
};

export default function AuditLog() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  // Filters & Pagination State
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('all');
  const [hideSystemEvents, setHideSystemEvents] = useState(true);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [stats, setStats] = useState({ total: 0, creates: 0, updates: 0, deletes: 0 });
  const [expandedRows, setExpandedRows] = useState({});

  // Debounce search input by 300ms
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1); // Reset to page 1 on new search
    }, 300);
    return () => clearTimeout(handler);
  }, [search]);

  // Fetch audit logs from backend
  const fetchAuditLogs = useCallback(async (isRefresh = false) => {
    try {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError('');

      const params = {
        page,
        limit: 20,
        action: actionFilter !== 'all' ? actionFilter : undefined,
        search: debouncedSearch.trim() || undefined
      };

      const res = await api.get('/audit-logs', { params });
      setLogs(res.data.logs || []);
      setPagination(res.data.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 });
      if (res.data.stats) {
        setStats(res.data.stats);
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load audit logs.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [page, actionFilter, debouncedSearch]);

  useEffect(() => {
    fetchAuditLogs();
  }, [fetchAuditLogs]);

  // Handle action tab filter click
  const handleActionChange = (action) => {
    setActionFilter(action);
    setPage(1);
  };

  const toggleRowExpand = (rowKey) => {
    setExpandedRows((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
  };

  const visibleLogs = useMemo(() => {
    if (!hideSystemEvents) return logs;
    return logs.filter((log) => !isSystemActor(log));
  }, [logs, hideSystemEvents]);

  const hiddenSystemCount = logs.length - visibleLogs.length;

  const groupedLogs = useMemo(() => groupConsecutiveLogs(visibleLogs), [visibleLogs]);

  // Render Action Badge (sentence case chip with dot)
  const renderActionBadge = (action) => {
    const meta = ACTION_META[action] || { label: action, className: '' };
    return (
      <span className={`audit-badge ${meta.className}`}>
        <span className="audit-badge-dot" aria-hidden="true"></span>
        <span>{meta.label}</span>
      </span>
    );
  };

  const renderTargetCell = (log) => {
    const entityLabel = inferEntityLabel(log);
    const isDeleted = log.action === 'DELETE';
    const isEmployee = entityLabel === 'Employee';

    return (
      <div className="audit-emp-col">
        <span className="audit-entity-type-label">{entityLabel}</span>
        {isDeleted ? (
          <span className="audit-deleted-target">Deleted record</span>
        ) : isEmployee && log.entity_id ? (
          <Link
            to={`/employees/${log.entity_id}`}
            className="audit-emp-name-link"
            title="View Employee Profile"
          >
            <span>{log.employee_name}</span>
            <ArrowUpRight size={13} className="audit-link-icon" />
          </Link>
        ) : (
          <span className="audit-emp-name">
            {log.employee_name || '—'}
          </span>
        )}
      </div>
    );
  };

  const renderActorCell = (log) => {
    if (isSystemActor(log)) {
      return (
        <span
          className="audit-system-badge"
          title={log.user_email || 'system@ems.internal'}
        >
          <Settings size={13} aria-hidden="true" />
          <span>System</span>
        </span>
      );
    }

    return (
      <span
        className="audit-user-name"
        title={log.user_email || ''}
      >
        <User size={13} className="audit-user-icon" aria-hidden="true" />
        <span>{log.user_name || 'Unknown'}</span>
      </span>
    );
  };

  return (
    <div className="app-container">
      <Sidebar />

      <main className="audit-main">
        <div className="audit-container">
          {/* Header */}
          <div className="audit-header">
            <div>
              <h1 className="audit-title">System Audit Log</h1>
              <p className="audit-subtitle">
                Immutable, chronological activity trail tracking all employee creations, modifications, and deletions.
              </p>
            </div>

            <button
              onClick={() => fetchAuditLogs(true)}
              className="btn btn-secondary audit-refresh-btn"
              disabled={refreshing || loading}
              title="Refresh logs"
            >
              <RefreshCw size={15} className={refreshing ? 'audit-spin' : ''} />
              <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          </div>

          {/* Metric Summary Cards */}
          <div className="audit-stats-grid">
            <div className="audit-stat-card">
              <div className="audit-stat-header">
                <span className="audit-stat-label">Total Events</span>
                <History size={16} className="audit-stat-icon icon-total" />
              </div>
              <div className="audit-stat-value">{stats.total.toLocaleString()}</div>
            </div>

            <div className="audit-stat-card">
              <div className="audit-stat-header">
                <span className="audit-stat-label">Created</span>
                <PlusCircle size={16} className="audit-stat-icon icon-create" />
              </div>
              <div className="audit-stat-value text-success">{stats.creates.toLocaleString()}</div>
            </div>

            <div className="audit-stat-card">
              <div className="audit-stat-header">
                <span className="audit-stat-label">Updated</span>
                <Edit3 size={16} className="audit-stat-icon icon-update" />
              </div>
              <div className="audit-stat-value text-primary">{stats.updates.toLocaleString()}</div>
            </div>

            <div className="audit-stat-card">
              <div className="audit-stat-header">
                <span className="audit-stat-label">Deleted</span>
                <Trash2 size={16} className="audit-stat-icon icon-delete" />
              </div>
              <div className="audit-stat-value text-danger">{stats.deletes.toLocaleString()}</div>
            </div>
          </div>

          {/* Filters & Search Card */}
          <div className="audit-filter-card">
            <div className="audit-search-wrapper">
              <Search size={15} className="audit-search-icon" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by employee, user name, email, or details..."
                className="audit-search-input"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="audit-search-clear"
                  title="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="audit-filter-controls">
              <label className="audit-toggle-label">
                <input
                  type="checkbox"
                  checked={hideSystemEvents}
                  onChange={(e) => setHideSystemEvents(e.target.checked)}
                  className="audit-toggle-checkbox"
                />
                <span>Hide system events</span>
              </label>

              <div className="audit-segmented-control" role="tablist" aria-label="Filter audit action">
                <button
                  type="button"
                  role="tab"
                  aria-selected={actionFilter === 'all'}
                  onClick={() => handleActionChange('all')}
                  className={`audit-segment-btn ${actionFilter === 'all' ? 'active' : ''}`}
                >
                  All
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={actionFilter === 'CREATE'}
                  onClick={() => handleActionChange('CREATE')}
                  className={`audit-segment-btn ${actionFilter === 'CREATE' ? 'active' : ''}`}
                >
                  Created
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={actionFilter === 'UPDATE'}
                  onClick={() => handleActionChange('UPDATE')}
                  className={`audit-segment-btn ${actionFilter === 'UPDATE' ? 'active' : ''}`}
                >
                  Updated
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={actionFilter === 'DELETE'}
                  onClick={() => handleActionChange('DELETE')}
                  className={`audit-segment-btn ${actionFilter === 'DELETE' ? 'active' : ''}`}
                >
                  Deleted
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={actionFilter === 'RESTORE'}
                  onClick={() => handleActionChange('RESTORE')}
                  className={`audit-segment-btn ${actionFilter === 'RESTORE' ? 'active' : ''}`}
                >
                  Restored
                </button>
              </div>
            </div>
          </div>

          {/* Error Banner */}
          {error && (
            <div className="audit-error-banner">
              <AlertCircle size={18} />
              <span>{error}</span>
            </div>
          )}

          {/* Audit Logs Table */}
          <div className="audit-table-card">
            <div className="audit-table-responsive">
              <table className="audit-table">
                <thead>
                  <tr className="audit-table-head">
                    <th className="audit-th">Timestamp</th>
                    <th className="audit-th">Action</th>
                    <th className="audit-th">Target</th>
                    <th className="audit-th">Performed By</th>
                    <th className="audit-th">Details</th>
                    <th className="audit-th audit-th-expand" aria-label="Expand row"></th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan="6" className="audit-table-loading">
                        <div className="audit-loading-wrapper">
                          <div className="audit-spinner"></div>
                          <span>Retrieving audit trail records...</span>
                        </div>
                      </td>
                    </tr>
                  ) : groupedLogs.length === 0 ? (
                    <tr>
                      <td colSpan="6" className="audit-table-empty">
                        <div className="audit-empty-wrapper">
                          <History size={36} className="audit-empty-icon" />
                          <span className="audit-empty-title">No audit records found</span>
                          <span className="audit-empty-desc">
                            {hiddenSystemCount > 0
                              ? `${hiddenSystemCount} system event${hiddenSystemCount === 1 ? '' : 's'} hidden on this page.`
                              : search || actionFilter !== 'all'
                                ? 'No logs matched your active filter criteria. Try clearing search or filters.'
                                : 'System activity will appear here as team members create, update, or remove personnel.'}
                          </span>
                          {(search || actionFilter !== 'all' || hiddenSystemCount > 0) && (
                            <div className="audit-empty-actions">
                              {hiddenSystemCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setHideSystemEvents(false)}
                                  className="btn btn-secondary btn-sm"
                                >
                                  Show system events
                                </button>
                              )}
                              {(search || actionFilter !== 'all') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSearch('');
                                    setActionFilter('all');
                                  }}
                                  className="btn btn-secondary btn-sm"
                                >
                                  Reset Filters
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    groupedLogs.map((group) => {
                      const log = group.primary;
                      const isBatch = group.items.length > 1;
                      const isExpanded = !!expandedRows[group.groupKey];
                      const primaryEntity = inferEntityLabel(log);

                      return (
                        <Fragment key={group.groupKey}>
                          <tr
                            className={`audit-tr ${isExpanded ? 'expanded' : ''} ${isBatch ? 'audit-batch-row' : ''}`}
                            onClick={() => toggleRowExpand(group.groupKey)}
                          >
                            {/* Timestamp */}
                            <td className="audit-td audit-time-td">
                              <span
                                className="audit-time-primary"
                                title={formatRelativeTooltip(log.created_at)}
                              >
                                {formatAuditTimestamp(log.created_at)}
                              </span>
                            </td>

                            {/* Action Badge */}
                            <td className="audit-td">
                              {renderActionBadge(log.action)}
                            </td>

                            {/* Target */}
                            <td className="audit-td">
                              {isBatch ? (
                                <div className="audit-emp-col">
                                  <span className="audit-entity-type-label">{primaryEntity}</span>
                                  <span className="audit-batch-title">
                                    {primaryEntity} batch ({group.items.length} changes)
                                  </span>
                                </div>
                              ) : (
                                renderTargetCell(log)
                              )}
                            </td>

                            {/* Performed By */}
                            <td className="audit-td">
                              {renderActorCell(log)}
                            </td>

                            {/* Details */}
                            <td className="audit-td audit-details-td">
                              {isBatch ? (
                                <div className="audit-details-text">
                                  {group.items.length} consecutive {ACTION_META[log.action]?.label.toLowerCase() || log.action.toLowerCase()} events within 5 seconds. Expand to inspect each change.
                                </div>
                              ) : (
                                <div className="audit-details-text">
                                  {log.details || '—'}
                                </div>
                              )}
                            </td>

                            {/* Expand Toggle */}
                            <td className="audit-td audit-expand-td">
                              <button
                                type="button"
                                className="audit-expand-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleRowExpand(group.groupKey);
                                }}
                                aria-expanded={isExpanded}
                                aria-label={isExpanded ? 'Collapse row details' : 'Expand row details'}
                              >
                                {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                              </button>
                            </td>
                          </tr>

                          {isExpanded && !isBatch && (
                            <tr className="audit-expanded-row">
                              <td colSpan="6" className="audit-expanded-cell">
                                <div className="audit-expanded-panel">
                                  <div className="audit-expanded-meta">
                                    <div className="audit-meta-item">
                                      <span className="audit-meta-label">IP Address</span>
                                      <span className="audit-ip-chip">{log.ip_address || 'Internal'}</span>
                                    </div>
                                    {log.entity_id && (
                                      <div className="audit-meta-item">
                                        <span className="audit-meta-label">Target ID</span>
                                        <span className="audit-emp-id">#{log.entity_id}</span>
                                      </div>
                                    )}
                                    <div className="audit-meta-item">
                                      <span className="audit-meta-label">Relative Time</span>
                                      <span className="audit-meta-val">{formatRelativeTooltip(log.created_at)}</span>
                                    </div>
                                  </div>
                                  <div className="audit-expanded-details">
                                    <div className="audit-expanded-details-header">
                                      <span className="audit-meta-label">Full Details</span>
                                      {log.details && <CopyTextButton text={log.details} />}
                                    </div>
                                    <p className="audit-full-details-text">{log.details || '—'}</p>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}

                          {isExpanded && isBatch && (
                            <tr className="audit-expanded-row">
                              <td colSpan="6" className="audit-expanded-cell">
                                <div className="audit-batch-list">
                                  {group.items.map((item) => (
                                    <div key={item.id} className="audit-batch-item">
                                      <div className="audit-batch-item-top">
                                        <div className="audit-batch-item-target">
                                          {renderTargetCell(item)}
                                        </div>
                                        <div className="audit-batch-item-meta">
                                          <span className="audit-time-primary" title={formatRelativeTooltip(item.created_at)}>
                                            {formatAuditTimestamp(item.created_at)}
                                          </span>
                                          <span className="audit-ip-chip">{item.ip_address || 'Internal'}</span>
                                          {item.entity_id && <span className="audit-emp-id">#{item.entity_id}</span>}
                                          {item.details && <CopyTextButton text={item.details} />}
                                        </div>
                                      </div>
                                      <p className="audit-full-details-text">{item.details || '—'}</p>
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            {!loading && logs.length > 0 && (
              <div className="audit-pagination-bar">
                <span className="audit-pagination-info">
                  Showing <strong>{(page - 1) * pagination.limit + 1}</strong> to{' '}
                  <strong>{Math.min(page * pagination.limit, pagination.total)}</strong> of{' '}
                  <strong>{pagination.total}</strong> records
                </span>

                <div className="audit-pagination-actions">
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page <= 1}
                    className="btn btn-secondary btn-sm audit-page-btn"
                  >
                    <ChevronLeft size={15} />
                    <span>Previous</span>
                  </button>

                  <span className="audit-page-indicator">
                    Page {page} of {pagination.totalPages}
                  </span>

                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                    disabled={page >= pagination.totalPages}
                    className="btn btn-secondary btn-sm audit-page-btn"
                  >
                    <span>Next</span>
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
