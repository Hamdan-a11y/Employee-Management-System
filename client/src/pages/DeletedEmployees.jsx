import { useEffect, useState, useMemo, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api, { SERVER_BASE_URL } from '../services/api';
import Sidebar from '../components/Sidebar';
import { useNotification } from '../context/NotificationContext';
import { useAuth } from '../context/AuthContext';
import {
  RotateCcw,
  Search,
  Building2,
  Calendar,
  AlertCircle,
  Archive,
  RefreshCw,
  Clock,
  ChevronRight,
  ChevronLeft,
  ArrowUpDown,
  MoreVertical,
  Trash2,
  Eye,
  EyeOff,
  X,
} from 'lucide-react';
import './DeletedEmployees.css';

const PAGE_SIZE = 20;

function maskEmail(email) {
  if (!email) return '—';
  const [local, domain] = String(email).split('@');
  if (!domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(3, local.length - visible.length))}@${domain}`;
}

function maskPhone(phone) {
  if (!phone) return '';
  const str = String(phone).trim();
  if (str.length <= 4) return '••••';
  return `${'•'.repeat(Math.max(4, str.length - 4))}${str.slice(-4)}`;
}

function formatShortDate(isoString) {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatFullTimestamp(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', {
    dateStyle: 'full',
    timeStyle: 'medium',
  });
}

function formatRelativeTime(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} ${mins === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

const DeletedEmployees = () => {
  const { success, error: notifyError } = useNotification();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [searchParams, setSearchParams] = useSearchParams();

  const [deletedEmployees, setDeletedEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  // URL-synced Filters & Sorting
  const [search, setSearch] = useState(() => searchParams.get('search') || '');
  const [departmentId, setDepartmentId] = useState(() => searchParams.get('dept') || 'all');
  const [fromDate, setFromDate] = useState(() => searchParams.get('from') || '');
  const [toDate, setToDate] = useState(() => searchParams.get('to') || '');
  const [sortBy, setSortBy] = useState(() => searchParams.get('sort') || 'deleted_desc');
  const [page, setPage] = useState(1);

  // Selection, Reveal, Overflow Menu, Row Transition
  const [selectedIds, setSelectedIds] = useState([]);
  const [revealedIds, setRevealedIds] = useState({});
  const [openMenuId, setOpenMenuId] = useState(null);
  const [removingIds, setRemovingIds] = useState({});

  // Restore Modal State (single & bulk)
  const [restoreTarget, setRestoreTarget] = useState(null);
  const [restoreError, setRestoreError] = useState('');
  const [restoring, setRestoring] = useState(false);

  const [bulkRestoreOpen, setBulkRestoreOpen] = useState(false);
  const [bulkRestoring, setBulkRestoring] = useState(false);

  // Permanent Delete Modal State (Admin only)
  const [permDeleteTarget, setPermDeleteTarget] = useState(null);
  const [permDeleteInput, setPermDeleteInput] = useState('');
  const [permDeleting, setPermDeleting] = useState(false);

  const [nowMs, setNowMs] = useState(() => Date.now());

  // Sync filters to URL query string
  useEffect(() => {
    const next = new URLSearchParams();
    if (search.trim()) next.set('search', search.trim());
    if (departmentId !== 'all') next.set('dept', departmentId);
    if (fromDate) next.set('from', fromDate);
    if (toDate) next.set('to', toDate);
    if (sortBy !== 'deleted_desc') next.set('sort', sortBy);
    setSearchParams(next, { replace: true });
  }, [search, departmentId, fromDate, toDate, sortBy, setSearchParams]);

  // Close row overflow menu on outside click
  useEffect(() => {
    if (!openMenuId) return;
    const handleOutside = () => setOpenMenuId(null);
    document.addEventListener('click', handleOutside);
    return () => document.removeEventListener('click', handleOutside);
  }, [openMenuId]);

  // Fetch departments for filter
  useEffect(() => {
    const fetchDepartments = async () => {
      try {
        const res = await api.get('/departments');
        setDepartments(res.data);
      } catch (err) {
        console.error('Error fetching departments:', err);
      }
    };
    fetchDepartments();
  }, []);

  // Fetch deleted employees list
  const fetchDeleted = useCallback(async (isRefresh = false) => {
    try {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError('');

      const params = {};
      if (search.trim()) params.search = search.trim();
      if (departmentId !== 'all') params.department_id = departmentId;

      const res = await api.get('/employees/deleted', { params });
      setDeletedEmployees(res.data);
      setNowMs(Date.now());
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to load deleted employees archive.';
      setError(msg);
      notifyError(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [search, departmentId, notifyError]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchDeleted();
    }, 250);
    return () => clearTimeout(timer);
  }, [fetchDeleted]);

  // Real KPI metrics computed from existing data
  const kpiMetrics = useMemo(() => {
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    let deletedLast30Days = 0;
    let oldestDays = null;

    for (const emp of deletedEmployees) {
      if (!emp.deleted_at) continue;
      const t = new Date(emp.deleted_at).getTime();
      if (Number.isNaN(t)) continue;
      const ageMs = Math.max(0, nowMs - t);
      if (ageMs <= thirtyDaysMs) deletedLast30Days += 1;
      const ageDays = Math.floor(ageMs / (24 * 60 * 60 * 1000));
      if (oldestDays === null || ageDays > oldestDays) {
        oldestDays = ageDays;
      }
    }

    return {
      total: deletedEmployees.length,
      deletedLast30Days,
      oldestDays,
    };
  }, [deletedEmployees, nowMs]);

  // Client-side date-range filter & sorting
  const filteredEmployees = useMemo(() => {
    const startMs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : null;
    const endMs = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : null;

    const filtered = deletedEmployees.filter((emp) => {
      if (startMs || endMs) {
        const t = emp.deleted_at ? new Date(emp.deleted_at).getTime() : NaN;
        if (Number.isNaN(t)) return false;
        if (startMs && t < startMs) return false;
        if (endMs && t > endMs) return false;
      }
      return true;
    });

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sortBy === 'deleted_asc') {
        return new Date(a.deleted_at || 0) - new Date(b.deleted_at || 0);
      }
      if (sortBy === 'name_asc') {
        return (a.name || '').localeCompare(b.name || '');
      }
      if (sortBy === 'name_desc') {
        return (b.name || '').localeCompare(a.name || '');
      }
      return new Date(b.deleted_at || 0) - new Date(a.deleted_at || 0);
    });
    return sorted;
  }, [deletedEmployees, fromDate, toDate, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredEmployees.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedEmployees = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredEmployees.slice(start, start + PAGE_SIZE);
  }, [filteredEmployees, safePage]);

  const hasActiveFilters = Boolean(
    search.trim() ||
    departmentId !== 'all' ||
    fromDate ||
    toDate ||
    sortBy !== 'deleted_desc'
  );

  const handleResetFilters = () => {
    setSearch('');
    setDepartmentId('all');
    setFromDate('');
    setToDate('');
    setSortBy('deleted_desc');
    setPage(1);
  };

  const toggleReveal = (id) => {
    const nextRevealed = !revealedIds[id];
    setRevealedIds((prev) => ({ ...prev, [id]: nextRevealed }));
    if (nextRevealed) {
      api.post(`/employees/${id}/reveal-contact`).catch(() => {});
    }
  };

  const pageIds = paginatedEmployees.map((e) => e.id);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));

  const toggleSelectAllPage = () => {
    if (allPageSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const toggleSelectRow = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const removeRowsWithTransition = (ids) => {
    const map = {};
    ids.forEach((id) => { map[id] = true; });
    setRemovingIds((prev) => ({ ...prev, ...map }));
    setTimeout(() => {
      setDeletedEmployees((prev) => prev.filter((e) => !ids.includes(e.id)));
      setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
      setRemovingIds((prev) => {
        const next = { ...prev };
        ids.forEach((id) => { delete next[id]; });
        return next;
      });
    }, 220);
  };

  // Handle Single Restore
  const handleConfirmRestore = async () => {
    if (!restoreTarget) return;

    try {
      setRestoring(true);
      setRestoreError('');
      const res = await api.patch(`/employees/${restoreTarget.id}/restore`);
      const targetId = restoreTarget.id;
      const targetName = restoreTarget.name;
      setRestoreTarget(null);
      removeRowsWithTransition([targetId]);
      success(res.data.message || `Employee "${targetName}" restored successfully!`);
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to restore employee.';
      setRestoreError(msg);
      notifyError(msg);
    } finally {
      setRestoring(false);
    }
  };

  // Handle Bulk Restore
  const selectedEmployees = useMemo(
    () => deletedEmployees.filter((e) => selectedIds.includes(e.id)),
    [deletedEmployees, selectedIds]
  );

  const handleConfirmBulkRestore = async () => {
    if (selectedEmployees.length === 0) return;
    setBulkRestoring(true);

    const succeededIds = [];
    const failures = [];

    for (const emp of selectedEmployees) {
      try {
        await api.patch(`/employees/${emp.id}/restore`);
        succeededIds.push(emp.id);
      } catch (err) {
        const msg = err.response?.data?.message || 'Restore failed';
        failures.push(`${emp.name}: ${msg}`);
      }
    }

    if (succeededIds.length > 0) {
      removeRowsWithTransition(succeededIds);
      success(`Restored ${succeededIds.length} employee${succeededIds.length === 1 ? '' : 's'} to the active directory.`);
    }
    if (failures.length > 0) {
      notifyError(`Failed to restore ${failures.length}: ${failures[0]}`);
    }

    setBulkRestoring(false);
    setBulkRestoreOpen(false);
  };

  const handleConfirmPermDelete = async () => {
    if (!permDeleteTarget || permDeleteInput.trim() !== permDeleteTarget.name) return;
    try {
      setPermDeleting(true);
      const targetId = permDeleteTarget.id;
      const targetName = permDeleteTarget.name;
      const res = await api.delete(`/employees/${targetId}/permanent`);
      setPermDeleteTarget(null);
      setPermDeleteInput('');
      removeRowsWithTransition([targetId]);
      success(res.data.message || `Employee "${targetName}" permanently deleted.`);
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to permanently delete employee.';
      notifyError(msg);
    } finally {
      setPermDeleting(false);
    }
  };

  return (
    <div className="app-container">
      <Sidebar />

      <main className="deleted-main">
        {/* Header */}
        <div className="deleted-header">
          <div>
            <nav aria-label="Breadcrumb" className="deleted-breadcrumb">
              <Link to="/employees" className="deleted-breadcrumb-link">Employees</Link>
              <ChevronRight size={14} aria-hidden="true" />
              <span className="deleted-breadcrumb-current">Deleted archive</span>
            </nav>
            <h1 className="deleted-title">Deleted Employees Archive</h1>
            <p className="deleted-subtitle">
              Review soft-deleted personnel records and restore team members back to the active directory.
            </p>
          </div>

          <div className="deleted-header-actions">
            <button
              type="button"
              onClick={() => fetchDeleted(true)}
              className="btn btn-secondary"
              disabled={refreshing || loading}
              title="Refresh deleted list"
            >
              <RefreshCw size={15} className={refreshing ? 'spin-icon' : ''} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Stat Cards */}
        <div className="deleted-stats-grid">
          <div className="deleted-stat-card">
            <div className="deleted-stat-header">
              <span className="deleted-stat-label">Archived Personnel</span>
              <Archive size={16} className="deleted-stat-icon" aria-hidden="true" />
            </div>
            <div className="deleted-stat-value">{kpiMetrics.total}</div>
          </div>

          <div className="deleted-stat-card">
            <div className="deleted-stat-header">
              <span className="deleted-stat-label">Deleted in Last 30 Days</span>
              <Calendar size={16} className="deleted-stat-icon" aria-hidden="true" />
            </div>
            <div className="deleted-stat-value">{kpiMetrics.deletedLast30Days}</div>
          </div>

          <div className="deleted-stat-card">
            <div className="deleted-stat-header">
              <span className="deleted-stat-label">Oldest Record</span>
              <Clock size={16} className="deleted-stat-icon" aria-hidden="true" />
            </div>
            <div className="deleted-stat-value">
              {kpiMetrics.oldestDays === null
                ? '—'
                : `${kpiMetrics.oldestDays} ${kpiMetrics.oldestDays === 1 ? 'day' : 'days'}`}
            </div>
          </div>
        </div>

        {/* Filters Card */}
        <div className="deleted-filter-card">
          <div className="deleted-filters-wrapper">
            <div className="deleted-search-box">
              <Search size={15} className="deleted-search-icon" />
              <input
                type="text"
                placeholder="Search archived employee by name or email..."
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                className="deleted-search-input"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => { setSearch(''); setPage(1); }}
                  className="deleted-search-clear"
                  title="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="deleted-dept-filter">
              <Building2 size={15} className="deleted-filter-icon" />
              <select
                value={departmentId}
                onChange={(e) => { setDepartmentId(e.target.value); setPage(1); }}
                className="deleted-dept-select"
                aria-label="Filter by department"
              >
                <option value="all">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="deleted-date-range">
              <label className="deleted-date-field">
                <span>From</span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => { setFromDate(e.target.value); setPage(1); }}
                  aria-label="Deleted from date"
                />
              </label>
              <label className="deleted-date-field">
                <span>To</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => { setToDate(e.target.value); setPage(1); }}
                  aria-label="Deleted to date"
                />
              </label>
            </div>

            <div className="deleted-sort-filter">
              <ArrowUpDown size={14} className="deleted-filter-icon" />
              <select
                value={sortBy}
                onChange={(e) => { setSortBy(e.target.value); setPage(1); }}
                className="deleted-dept-select"
                aria-label="Sort archived employees"
              >
                <option value="deleted_desc">Deleted: Newest first</option>
                <option value="deleted_asc">Deleted: Oldest first</option>
                <option value="name_asc">Name: A to Z</option>
                <option value="name_desc">Name: Z to A</option>
              </select>
            </div>

            <button
              type="button"
              onClick={handleResetFilters}
              disabled={!hasActiveFilters}
              className="btn btn-secondary btn-sm deleted-reset-btn"
            >
              Reset
            </button>
          </div>

          {hasActiveFilters && (
            <div className="deleted-active-chips" aria-label="Active filters">
              {search.trim() && (
                <button
                  type="button"
                  className="deleted-filter-chip"
                  onClick={() => { setSearch(''); setPage(1); }}
                >
                  <span>Search: &ldquo;{search.trim()}&rdquo;</span>
                  <X size={12} />
                </button>
              )}
              {departmentId !== 'all' && (
                <button
                  type="button"
                  className="deleted-filter-chip"
                  onClick={() => { setDepartmentId('all'); setPage(1); }}
                >
                  <span>
                    Dept: {departments.find((d) => String(d.id) === String(departmentId))?.name || `#${departmentId}`}
                  </span>
                  <X size={12} />
                </button>
              )}
              {(fromDate || toDate) && (
                <button
                  type="button"
                  className="deleted-filter-chip"
                  onClick={() => { setFromDate(''); setToDate(''); setPage(1); }}
                >
                  <span>
                    Deleted: {fromDate || '…'} to {toDate || '…'}
                  </span>
                  <X size={12} />
                </button>
              )}
              {sortBy !== 'deleted_desc' && (
                <button
                  type="button"
                  className="deleted-filter-chip"
                  onClick={() => { setSortBy('deleted_desc'); setPage(1); }}
                >
                  <span>Sort: {sortBy.replace('_', ' ')}</span>
                  <X size={12} />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Bulk Selection Bar */}
        {selectedIds.length > 0 && (
          <div className="deleted-bulk-bar">
            <span className="deleted-bulk-count">
              <strong>{selectedIds.length}</strong> selected
            </span>
            <div className="deleted-bulk-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSelectedIds([])}
              >
                Clear selection
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setBulkRestoreOpen(true)}
              >
                <RotateCcw size={14} />
                <span>Restore selected ({selectedIds.length})</span>
              </button>
            </div>
          </div>
        )}

        {/* Table View */}
        <div className="deleted-table-card">
          {loading ? (
            <div className="deleted-skeleton-list" aria-busy="true" aria-label="Loading archived employees">
              {[0, 1, 2, 3, 4].map((idx) => (
                <div key={idx} className="deleted-skeleton-row">
                  <div className="deleted-skeleton-avatar" />
                  <div className="deleted-skeleton-lines">
                    <div className="deleted-skeleton-bar w-40" />
                    <div className="deleted-skeleton-bar w-20" />
                  </div>
                  <div className="deleted-skeleton-bar w-24" />
                  <div className="deleted-skeleton-bar w-24" />
                  <div className="deleted-skeleton-bar w-32" />
                  <div className="deleted-skeleton-bar w-20" />
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="deleted-error-state">
              <AlertCircle size={32} className="deleted-error-icon" />
              <h3 className="deleted-empty-title">Unable to load archive</h3>
              <p className="deleted-empty-desc">{error}</p>
              <button
                type="button"
                onClick={() => fetchDeleted()}
                className="btn btn-secondary btn-sm"
                style={{ marginTop: '0.5rem' }}
              >
                <RefreshCw size={14} />
                <span>Retry</span>
              </button>
            </div>
          ) : filteredEmployees.length === 0 ? (
            <div className="deleted-empty-state">
              <Archive size={36} className="deleted-empty-icon" />
              <h3 className="deleted-empty-title">
                {hasActiveFilters
                  ? 'No matching archived records'
                  : 'No archived personnel records'}
              </h3>
              <p className="deleted-empty-desc">
                {hasActiveFilters
                  ? 'No archived personnel matched your active search or filter criteria.'
                  : 'All employee records are active in the directory. Soft-deleted staff will appear here for safe recovery.'}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="btn btn-secondary btn-sm"
                  style={{ marginTop: '0.75rem' }}
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="deleted-table-wrap">
                <table className="deleted-table">
                  <thead>
                    <tr>
                      <th className="deleted-th-check">
                        <input
                          type="checkbox"
                          checked={allPageSelected}
                          onChange={toggleSelectAllPage}
                          aria-label="Select all archived employees on this page"
                        />
                      </th>
                      <th className="deleted-th-emp">Employee</th>
                      <th>Department</th>
                      <th>Designation</th>
                      <th>Contact</th>
                      <th>Deleted At</th>
                      <th style={{ textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedEmployees.map((emp) => {
                      const avatarSrc = emp.avatar_url
                        ? `${SERVER_BASE_URL}${emp.avatar_url}`
                        : null;
                      const deptRemoved = Boolean(emp.department_id && !emp.department_name);
                      const dateTooltip = `${formatRelativeTime(emp.deleted_at)} — ${formatFullTimestamp(emp.deleted_at)}`;
                      const isRevealed = !!revealedIds[emp.id];
                      const isSelected = selectedIds.includes(emp.id);
                      const isRemoving = !!removingIds[emp.id];

                      return (
                        <tr
                          key={emp.id}
                          className={`deleted-row ${isSelected ? 'selected' : ''} ${isRemoving ? 'removing' : ''}`}
                        >
                          <td className="deleted-cell-check" data-label="Select">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectRow(emp.id)}
                              aria-label={`Select ${emp.name}`}
                            />
                          </td>

                          <td className="deleted-cell-emp" data-label="Employee">
                            <div className="deleted-user-cell">
                              {avatarSrc ? (
                                <img
                                  src={avatarSrc}
                                  alt={emp.name}
                                  className="deleted-user-avatar"
                                  onError={(e) => {
                                    e.target.style.display = 'none';
                                  }}
                                />
                              ) : (
                                <div className="deleted-avatar-initials">
                                  {emp.name?.charAt(0)?.toUpperCase() || 'U'}
                                </div>
                              )}
                              <div className="deleted-user-meta">
                                <span className="deleted-user-name" title={emp.name}>
                                  {emp.name}
                                </span>
                                <span className="deleted-user-id">ID #{emp.id}</span>
                              </div>
                            </div>
                          </td>

                          <td data-label="Department">
                            {deptRemoved ? (
                              <span className="deleted-dept-removed" title={`Department #${emp.department_id} no longer exists`}>
                                Dept removed
                              </span>
                            ) : (
                              <span className="deleted-dept-text">
                                {emp.department_name || 'Unassigned'}
                              </span>
                            )}
                          </td>

                          <td data-label="Designation">
                            <span className="deleted-desig">{emp.designation || 'Staff'}</span>
                          </td>

                          <td data-label="Contact">
                            <div className="deleted-contact-wrap">
                              <div className="deleted-contact-cell">
                                <span className="deleted-email">
                                  {isRevealed ? emp.email : maskEmail(emp.email)}
                                </span>
                                {emp.phone && (
                                  <span className="deleted-phone">
                                    {isRevealed ? emp.phone : maskPhone(emp.phone)}
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                className="deleted-reveal-btn"
                                onClick={() => toggleReveal(emp.id)}
                                title={isRevealed ? 'Hide contact details' : 'Reveal email and phone'}
                              >
                                {isRevealed ? <EyeOff size={12} /> : <Eye size={12} />}
                                <span>{isRevealed ? 'Hide' : 'Reveal'}</span>
                              </button>
                            </div>
                          </td>

                          <td data-label="Deleted At">
                            <span className="deleted-time-primary" title={dateTooltip}>
                              {formatShortDate(emp.deleted_at)}
                            </span>
                          </td>

                          <td className="deleted-cell-action" data-label="">
                            <div className="deleted-row-actions">
                              <button
                                type="button"
                                onClick={() => {
                                  setRestoreError('');
                                  setRestoreTarget(emp);
                                }}
                                className="deleted-restore-btn"
                                title={`Restore ${emp.name} to active directory`}
                              >
                                <RotateCcw size={13} strokeWidth={2} />
                                <span>Restore</span>
                              </button>

                              {isAdmin && (
                                <div className="deleted-overflow-wrap" onClick={(e) => e.stopPropagation()}>
                                  <button
                                    type="button"
                                    className="deleted-overflow-btn"
                                    onClick={() => setOpenMenuId((prev) => (prev === emp.id ? null : emp.id))}
                                    aria-haspopup="menu"
                                    aria-expanded={openMenuId === emp.id}
                                    aria-label={`More actions for ${emp.name}`}
                                  >
                                    <MoreVertical size={15} />
                                  </button>

                                  {openMenuId === emp.id && (
                                    <div className="deleted-overflow-menu" role="menu">
                                      <button
                                        type="button"
                                        role="menuitem"
                                        className="deleted-overflow-item danger"
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          setPermDeleteInput('');
                                          setPermDeleteTarget(emp);
                                        }}
                                      >
                                        <Trash2 size={14} />
                                        <span>Delete permanently</span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {filteredEmployees.length > PAGE_SIZE && (
                <div className="deleted-pagination-bar">
                  <span className="deleted-pagination-info">
                    Showing <strong>{(safePage - 1) * PAGE_SIZE + 1}</strong> to{' '}
                    <strong>{Math.min(safePage * PAGE_SIZE, filteredEmployees.length)}</strong> of{' '}
                    <strong>{filteredEmployees.length}</strong> records
                  </span>
                  <div className="deleted-pagination-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft size={14} />
                      <span>Prev</span>
                    </button>
                    <span className="deleted-page-indicator">
                      Page {safePage} of {totalPages}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      <span>Next</span>
                      <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Single Restore Confirmation Modal */}
        {restoreTarget && (
          <div className="modal-backdrop" onClick={() => !restoring && setRestoreTarget(null)}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <div className="deleted-restore-modal-header">
                  <RotateCcw size={20} className="deleted-modal-icon" />
                  <div>
                    <h3 className="modal-title">Restore {restoreTarget.name}?</h3>
                    <p className="modal-subtitle">Reactivate personnel in the active directory</p>
                  </div>
                </div>
              </div>

              <div className="modal-body-text">
                <p>
                  <strong>{restoreTarget.name}</strong> ({restoreTarget.email}) will reappear in the active employee directory with:
                </p>
                <ul className="deleted-restore-summary-list">
                  <li>
                    Department: <strong>{restoreTarget.department_name || (restoreTarget.department_id ? 'Dept removed' : 'Unassigned')}</strong>
                  </li>
                  <li>
                    Designation: <strong>{restoreTarget.designation || 'Staff'}</strong>
                  </li>
                  <li>
                    Login access: <strong>Remains disabled / unchanged</strong> (must be managed separately in user accounts).
                  </li>
                </ul>

                {restoreError && (
                  <div className="deleted-modal-error" role="alert">
                    <AlertCircle size={15} />
                    <span>{restoreError}</span>
                  </div>
                )}
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => setRestoreTarget(null)}
                  className="btn btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={restoring}
                  onClick={handleConfirmRestore}
                  className="btn btn-primary"
                >
                  {restoring ? 'Restoring...' : 'Confirm Restore'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Bulk Restore Confirmation Modal */}
        {bulkRestoreOpen && (
          <div className="modal-backdrop" onClick={() => !bulkRestoring && setBulkRestoreOpen(false)}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <div className="deleted-restore-modal-header">
                  <RotateCcw size={20} className="deleted-modal-icon" />
                  <div>
                    <h3 className="modal-title">Restore {selectedEmployees.length} Selected Employees?</h3>
                    <p className="modal-subtitle">Records will return to the active directory</p>
                  </div>
                </div>
              </div>

              <div className="modal-body-text">
                <p>The following employees will be restored with their saved department and designation (login access stays unchanged):</p>
                <ul className="deleted-bulk-modal-list">
                  {selectedEmployees.map((emp) => (
                    <li key={emp.id}>
                      <strong>{emp.name}</strong> — {emp.department_name || 'Unassigned'} ({emp.designation || 'Staff'})
                    </li>
                  ))}
                </ul>
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  disabled={bulkRestoring}
                  onClick={() => setBulkRestoreOpen(false)}
                  className="btn btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={bulkRestoring}
                  onClick={handleConfirmBulkRestore}
                  className="btn btn-primary"
                >
                  {bulkRestoring ? 'Restoring...' : `Restore ${selectedEmployees.length} Employees`}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Permanent Delete Confirmation Modal (Admin only, typed-name guard) */}
        {permDeleteTarget && (
          <div className="modal-backdrop" onClick={() => !permDeleting && setPermDeleteTarget(null)}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <div className="deleted-restore-modal-header">
                  <Trash2 size={20} className="deleted-modal-icon-danger" />
                  <div>
                    <h3 className="modal-title">Delete Permanently</h3>
                    <p className="modal-subtitle">Irreversible action (Admin only)</p>
                  </div>
                </div>
              </div>

              <div className="modal-body-text">
                <p>
                  This will permanently remove <strong>{permDeleteTarget.name}</strong> from the database and cannot be undone. Type <strong>{permDeleteTarget.name}</strong> to confirm:
                </p>
                <input
                  type="text"
                  value={permDeleteInput}
                  onChange={(e) => setPermDeleteInput(e.target.value)}
                  disabled={permDeleting}
                  placeholder={`Type "${permDeleteTarget.name}"`}
                  className="deleted-confirm-input"
                  autoFocus
                />
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  disabled={permDeleting}
                  onClick={() => setPermDeleteTarget(null)}
                  className="btn btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={permDeleting || permDeleteInput.trim() !== permDeleteTarget.name}
                  onClick={handleConfirmPermDelete}
                  className="btn btn-danger"
                >
                  {permDeleting ? 'Deleting...' : 'Delete Permanently'}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

export default DeletedEmployees;
