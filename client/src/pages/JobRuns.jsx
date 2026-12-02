import { useState, useEffect, useCallback, useMemo, useRef, Fragment } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import api from '../services/api';
import Sidebar from '../components/Sidebar';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import {
  Play,
  Pause,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Clock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  Layers,
  X,
  AlertTriangle
} from 'lucide-react';
import './JobRuns.css';

const PKT_TIMEZONE = 'Asia/Karachi';

const JOB_EFFECT_DETAILS = {
  mark_absent: {
    plainEffect: 'Marks employees who have not checked in after their shift ended as Absent for the selected date (skipping holidays, weekends, and approved leaves).',
    isDestructive: true,
    warningText: 'This job modifies employee attendance records for the selected date.',
  },
  cleanup: {
    plainEffect: 'Permanently deletes job execution history records older than 90 days from the database.',
    isDestructive: true,
    warningText: 'This job permanently deletes historical job_runs rows older than 90 days.',
  },
  monthly_report: {
    plainEffect: 'Generates or recalculates prior-month attendance summary metrics for all employees (skips already-closed months).',
    isDestructive: true,
    warningText: 'This job writes or updates monthly summary reports for open periods.',
  },
  missing_checkout: {
    plainEffect: 'Flags check-ins missing a check-out past the shift end buffer and sends notifications to employees and managers.',
    isDestructive: false,
  },
  checkin_reminder: {
    plainEffect: 'Sends check-in reminder notifications to employees whose shift starts within 30–45 minutes.',
    isDestructive: false,
  },
  daily_summary: {
    plainEffect: 'Aggregates present, absent, late, and leave counts per department for the selected date.',
    isDestructive: false,
  },
};

function formatDateDDMMMYYYY(isoDate) {
  if (!isoDate) return '';
  const d = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function getPresetRange(preset, nowMs) {
  const fmt = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: PKT_TIMEZONE });
  const today = fmt(nowMs);
  if (preset === 'today') return { from: today, to: today };
  if (preset === '7d') return { from: fmt(nowMs - 6 * 86400000), to: today };
  if (preset === '30d') return { from: fmt(nowMs - 29 * 86400000), to: today };
  return { from: '', to: '' };
}

function formatRelativeTime(isoString, nowMs) {
  if (!isoString) return 'No runs yet';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - d.getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function formatStartedAtPKT(isoString, nowMs) {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '—';

  const dayFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: PKT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const timeStr = d.toLocaleTimeString('en-US', {
    timeZone: PKT_TIMEZONE,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  const runDay = dayFmt.format(d);
  const todayDay = dayFmt.format(new Date(nowMs));
  const yesterdayDay = dayFmt.format(new Date(nowMs - 86400000));

  if (runDay === todayDay) return `Today, ${timeStr}`;
  if (runDay === yesterdayDay) return `Yesterday, ${timeStr}`;

  const datePart = d.toLocaleDateString('en-US', {
    timeZone: PKT_TIMEZONE,
    month: 'short',
    day: 'numeric',
  });
  return `${datePart}, ${timeStr}`;
}

function formatFullPKTTooltip(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const formatted = d.toLocaleString('en-US', {
    timeZone: PKT_TIMEZONE,
    dateStyle: 'full',
    timeStyle: 'medium',
  });
  return `${formatted} PKT`;
}

const CopyRunKeyButton = ({ runKey }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e) => {
    e.stopPropagation();
    if (!runKey) return;
    try {
      await navigator.clipboard.writeText(runKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <button
      type="button"
      className={`jobs-copy-btn ${copied ? 'copied' : ''}`}
      onClick={handleCopy}
      title={copied ? 'Copied!' : 'Copy run key'}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
      <span>{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
};

const JobRuns = () => {
  const { isAdmin } = useAuth();
  const { success, error: notifyError } = useNotification();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const toggleInFlightRef = useRef(false);

  // State: Job definitions & Run Logs
  const [definitions, setDefinitions] = useState([]);
  const [defsLoading, setDefsLoading] = useState(true);
  const [runs, setRuns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // URL-synced Filters & UI State
  const [statusFilter, setStatusFilter] = useState(() => searchParams.get('status') || 'all');
  const [jobFilter, setJobFilter] = useState(() => searchParams.get('job') || 'all');
  const [datePreset, setDatePreset] = useState(() => searchParams.get('range') || 'all');
  const [fromDate, setFromDate] = useState(() => searchParams.get('from') || '');
  const [toDate, setToDate] = useState(() => searchParams.get('to') || '');
  const [triggerFilter, setTriggerFilter] = useState(() => searchParams.get('trigger') || 'all');
  const [hideZeroProcessed, setHideZeroProcessed] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [expandedRunIds, setExpandedRunIds] = useState({});
  const [page, setPage] = useState(() => Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1));
  const [pageSize, setPageSize] = useState(() => {
    const lim = parseInt(searchParams.get('limit') || '20', 10);
    return [20, 50, 100].includes(lim) ? lim : 20;
  });
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1, limit: 20 });

  // Modal State for "Run Now"
  const [selectedJobToRun, setSelectedJobToRun] = useState(null);
  const [runDate, setRunDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [runForce, setRunForce] = useState(false);
  const [submittingRun, setSubmittingRun] = useState(false);
  const [runModalError, setRunModalError] = useState('');
  const [togglingJob, setTogglingJob] = useState('');

  // Sync filters to URL query string
  useEffect(() => {
    const next = new URLSearchParams();
    if (statusFilter !== 'all') next.set('status', statusFilter);
    if (jobFilter !== 'all') next.set('job', jobFilter);
    if (datePreset !== 'all') next.set('range', datePreset);
    if (fromDate) next.set('from', fromDate);
    if (toDate) next.set('to', toDate);
    if (triggerFilter !== 'all') next.set('trigger', triggerFilter);
    if (page > 1) next.set('page', String(page));
    if (pageSize !== 20) next.set('limit', String(pageSize));
    setSearchParams(next, { replace: true });
  }, [statusFilter, jobFilter, datePreset, fromDate, toDate, triggerFilter, page, pageSize, setSearchParams]);

  // Fetch Definitions
  const fetchDefinitions = useCallback(async () => {
    try {
      setDefsLoading(true);
      const res = await api.get('/jobs/definitions');
      setDefinitions(res.data.jobs || []);
    } catch (err) {
      console.error('Failed to load job definitions:', err);
    } finally {
      setDefsLoading(false);
    }
  }, []);

  // Fetch Job Runs
  const fetchRuns = useCallback(async () => {
    if (!isAdmin) return;
    try {
      setLoading(true);
      setError('');
      const params = {
        page,
        limit: pageSize,
        status: statusFilter === 'all' ? undefined : statusFilter,
        job_name: jobFilter === 'all' ? undefined : jobFilter,
        date: datePreset === 'today' && fromDate ? fromDate : undefined
      };
      const res = await api.get('/jobs/runs', { params });
      setRuns(res.data.runs || []);
      setPagination({
        total: res.data.total || 0,
        totalPages: res.data.totalPages || 1,
        limit: res.data.limit || pageSize
      });
      setNowMs(Date.now());
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to load background job runs.';
      setError(msg);
      notifyError(msg);
    } finally {
      setLoading(false);
    }
  }, [isAdmin, page, pageSize, statusFilter, jobFilter, datePreset, fromDate, notifyError]);

  useEffect(() => {
    if (isAdmin) {
      fetchDefinitions();
      fetchRuns();
    }
  }, [isAdmin, fetchDefinitions, fetchRuns]);

  // Handle Trigger Run Now
  const handleConfirmRunNow = async (e) => {
    e.preventDefault();
    if (!selectedJobToRun) return;

    const startMs = Date.now();
    try {
      setSubmittingRun(true);
      setRunModalError('');
      const res = await api.post('/jobs/run-now', {
        job_name: selectedJobToRun.name,
        date: runDate,
        force: runForce
      });

      const elapsedSec = Math.max(0, Math.round((Date.now() - startMs) / 1000));
      const result = res.data?.result || {};
      const processed = result.processedCount ?? result.processed_count ?? 0;
      const durationText = result.duration_seconds !== undefined
        ? formatDuration(result.duration_seconds)
        : formatDuration(elapsedSec);

      if (result.skipped) {
        success(`${selectedJobToRun.label} skipped: ${result.reason || 'already completed for this key.'}`);
      } else {
        success(`${selectedJobToRun.label} completed — processed ${processed} record${processed === 1 ? '' : 's'} in ${durationText}.`);
      }

      setSelectedJobToRun(null);
      setRunForce(false);
      fetchRuns();
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to trigger job run.';
      setRunModalError(msg);
      notifyError(msg);
    } finally {
      setSubmittingRun(false);
    }
  };

  const renderStatusBadge = (status) => {
    const s = (status || '').toLowerCase();
    switch (s) {
      case 'success':
        return (
          <span className="badge-job-status success">
            <CheckCircle2 size={12} /> Success
          </span>
        );
      case 'failed':
        return (
          <span className="badge-job-status failed">
            <XCircle size={12} /> Failed
          </span>
        );
      case 'running':
      default:
        return (
          <span className="badge-job-status running">
            <RefreshCw size={12} className="animate-spin" /> Running
          </span>
        );
    }
  };

  const formatDuration = (seconds) => {
    if (seconds === null || seconds === undefined) return '—';
    const s = Number(seconds);
    if (s < 1) return '< 1s';
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}m ${rem}s`;
  };

  const jobLabelMap = useMemo(() => {
    const map = {};
    for (const def of definitions) {
      map[def.name] = def.label;
    }
    return map;
  }, [definitions]);

  const latestRunByJob = useMemo(() => {
    const map = {};
    for (const run of runs) {
      if (!map[run.job_name]) {
        map[run.job_name] = run;
      }
    }
    return map;
  }, [runs]);

  const healthSummary = useMemo(() => {
    const last24hMs = nowMs - 24 * 60 * 60 * 1000;
    let healthy = 0;
    for (const def of definitions) {
      const latest = latestRunByJob[def.name];
      if (latest && (latest.status || '').toLowerCase() === 'success') {
        healthy += 1;
      }
    }
    let failed24h = 0;
    let runningNow = 0;
    for (const run of runs) {
      const st = (run.status || '').toLowerCase();
      if (st === 'running') runningNow += 1;
      if (st === 'failed' && run.started_at) {
        const t = new Date(run.started_at).getTime();
        if (!Number.isNaN(t) && t >= last24hMs) failed24h += 1;
      }
    }
    return {
      totalJobs: definitions.length,
      healthy,
      failed24h,
      runningNow,
    };
  }, [definitions, latestRunByJob, runs, nowMs]);

  // Auto-refresh every 30s while any job is running
  useEffect(() => {
    if (!isAdmin || !autoRefresh || healthSummary.runningNow === 0) return;
    const timer = setInterval(() => {
      fetchRuns();
    }, 30000);
    return () => clearInterval(timer);
  }, [isAdmin, autoRefresh, healthSummary.runningNow, fetchRuns]);

  const hasTriggerType = useMemo(
    () => runs.some((r) => Boolean(r.trigger_type)),
    [runs]
  );

  const rangeFilteredRuns = useMemo(() => {
    const startMs = fromDate ? new Date(`${fromDate}T00:00:00+05:00`).getTime() : null;
    const endMs = toDate ? new Date(`${toDate}T23:59:59.999+05:00`).getTime() : null;

    return runs.filter((r) => {
      if (hasTriggerType && triggerFilter !== 'all') {
        if ((r.trigger_type || '').toLowerCase() !== triggerFilter) return false;
      }
      if (startMs || endMs) {
        const t = r.started_at ? new Date(r.started_at).getTime() : NaN;
        if (Number.isNaN(t)) return false;
        if (startMs && t < startMs) return false;
        if (endMs && t > endMs) return false;
      }
      return true;
    });
  }, [runs, hasTriggerType, triggerFilter, fromDate, toDate]);

  const statusCounts = useMemo(() => {
    const counts = { all: rangeFilteredRuns.length, success: 0, failed: 0, running: 0 };
    for (const r of rangeFilteredRuns) {
      const st = (r.status || '').toLowerCase();
      if (st === 'success' || st === 'failed' || st === 'running') {
        counts[st] += 1;
      }
    }
    return counts;
  }, [rangeFilteredRuns]);

  const visibleRuns = useMemo(() => {
    if (!hideZeroProcessed) return rangeFilteredRuns;
    return rangeFilteredRuns.filter(
      (r) => !(Number(r.processed_count) === 0 && (r.status || '').toLowerCase() === 'success' && !r.error)
    );
  }, [rangeFilteredRuns, hideZeroProcessed]);

  const hiddenZeroCount = rangeFilteredRuns.length - visibleRuns.length;

  const hasActiveFilters = Boolean(
    jobFilter !== 'all' ||
    statusFilter !== 'all' ||
    datePreset !== 'all' ||
    fromDate ||
    toDate ||
    triggerFilter !== 'all'
  );

  const handleDatePresetChange = (preset) => {
    setDatePreset(preset);
    if (preset === 'custom') {
      // Keep existing or default to today
      if (!fromDate && !toDate) {
        const { from, to } = getPresetRange('today', nowMs);
        setFromDate(from);
        setToDate(to);
      }
    } else {
      const { from, to } = getPresetRange(preset, nowMs);
      setFromDate(from);
      setToDate(to);
    }
    setPage(1);
  };

  const handleResetFilters = () => {
    setJobFilter('all');
    setStatusFilter('all');
    setDatePreset('all');
    setFromDate('');
    setToDate('');
    setTriggerFilter('all');
    setPage(1);
  };

  const toggleExpandRun = (runId) => {
    setExpandedRunIds((prev) => ({ ...prev, [runId]: !prev[runId] }));
  };

  const handleToggleJob = async (def, e) => {
    if (e) e.stopPropagation();
    if (toggleInFlightRef.current) return;

    toggleInFlightRef.current = true;
    const prevDefs = definitions;
    const optimisticEnabled = def.enabled === false;

    setTogglingJob(def.name);
    setDefinitions((prev) =>
      prev.map((d) =>
        d.name === def.name ? { ...d, enabled: optimisticEnabled } : d
      )
    );

    try {
      const res = await api.patch(`/jobs/${def.name}/toggle`);
      const { enabled, next_run_at, message } = res.data || {};
      setDefinitions((prev) =>
        prev.map((d) =>
          d.name === def.name
            ? {
                ...d,
                enabled: typeof enabled === 'boolean' ? enabled : optimisticEnabled,
                next_run_at: next_run_at ?? d.next_run_at,
              }
            : d
        )
      );
      success(message || `${def.label} ${optimisticEnabled ? 'resumed' : 'paused'}.`);
    } catch (err) {
      setDefinitions(prevDefs);
      if (err.response?.status === 401) {
        navigate('/login', { replace: true });
        return;
      }
      notifyError(err.response?.data?.message || `Failed to toggle ${def.label}.`);
    } finally {
      toggleInFlightRef.current = false;
      setTogglingJob('');
    }
  };

  if (!isAdmin) {
    return (
      <div className="app-container">
        <Sidebar />
        <main className="main-content jobs-main">
          <div className="jobs-error-banner" style={{ marginTop: 40 }}>
            <ShieldAlert size={20} />
            <span>Access Denied: Only administrators can view and manage background jobs.</span>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="app-container">
      <Sidebar />
      <main className="main-content jobs-main">
        {/* Header */}
        <header className="jobs-header">
          <div className="jobs-title-group">
            <div className="jobs-title-row">
              <h1 className="jobs-title">Automated Background Jobs</h1>
              <span className="jobs-scope-pill">
                <ShieldCheck size={12} />
                <span>Admin Task Control</span>
              </span>
            </div>
            <p className="jobs-subtitle">
              Monitor automated cron schedules, catch-up tasks, and idempotent execution history. Timezone: Asia/Karachi.
            </p>
          </div>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => fetchRuns()}
            disabled={loading}
            title="Refresh execution logs"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
        </header>

        {/* Global Error Banner */}
        {error && (
          <div className="jobs-error-banner">
            <AlertCircle size={18} />
            <span>{error}</span>
          </div>
        )}

        {/* Health Summary Strip */}
        <section className="jobs-health-strip" aria-label="Background jobs health summary">
          <div className="jobs-health-item">
            <span className="jobs-health-label">Total Jobs</span>
            <strong className="jobs-health-val">{healthSummary.totalJobs}</strong>
          </div>
          <div className="jobs-health-item">
            <span className="jobs-health-label">Healthy</span>
            <strong className="jobs-health-val success">{healthSummary.healthy}</strong>
          </div>
          <div className="jobs-health-item">
            <span className="jobs-health-label">Failed (24h)</span>
            <strong className={`jobs-health-val ${healthSummary.failed24h > 0 ? 'danger' : ''}`}>
              {healthSummary.failed24h}
            </strong>
          </div>
          <div className="jobs-health-item">
            <span className="jobs-health-label">Running Now</span>
            <strong className={`jobs-health-val ${healthSummary.runningNow > 0 ? 'info' : ''}`}>
              {healthSummary.runningNow}
            </strong>
          </div>
        </section>

        {/* Registered Jobs Cards Grid */}
        <div className="jobs-cards-grid">
          {defsLoading ? (
            [0, 1, 2, 3, 4, 5].map((idx) => (
              <div key={idx} className="job-card job-card-skeleton" aria-hidden="true">
                <div className="jobs-skeleton-bar w-50" />
                <div className="jobs-skeleton-bar w-35" />
                <div className="jobs-skeleton-bar w-90" />
                <div className="jobs-skeleton-bar w-70" />
              </div>
            ))
          ) : (
            definitions.map((def) => {
              const latest = latestRunByJob[def.name];
              const latestStatus = (latest?.status || '').toLowerCase();
              const isPaused = def.enabled === false;
              const dotClass = isPaused
                ? 'dot-idle'
                : latestStatus === 'success'
                  ? 'dot-success'
                  : latestStatus === 'failed'
                    ? 'dot-failed'
                    : latestStatus === 'running'
                      ? 'dot-running'
                      : 'dot-idle';

              return (
                <div key={def.name} className={`job-card ${isPaused ? 'job-card-paused' : ''}`}>
                  <div className="job-card-body">
                    <div className="job-card-header-stack">
                      <div className="job-card-title-row">
                        <span className={`job-status-dot ${dotClass}`} aria-hidden="true" />
                        <h3 className="job-card-title">{def.label}</h3>
                        {isPaused && <span className="job-paused-pill">Paused</span>}
                      </div>
                      <div className="job-card-meta-row">
                        <span className="job-card-name">{def.name}</span>
                        <span className="job-card-schedule">
                          <Clock size={11} aria-hidden="true" /> {def.schedule}
                        </span>
                      </div>
                    </div>
                    <p className="job-card-desc">
                      {def.description}
                    </p>
                  </div>

                  <div className="job-card-bottom">
                    <div className="job-card-last-run">
                      {latest ? (
                        <>
                          <span className="job-last-time" title={formatFullPKTTooltip(latest.started_at)}>
                            Last run: {formatRelativeTime(latest.started_at, nowMs)}
                          </span>
                          <span className={`job-last-result ${latestStatus}`}>
                            {latestStatus === 'success' && <CheckCircle2 size={12} aria-hidden="true" />}
                            {latestStatus === 'failed' && <XCircle size={12} aria-hidden="true" />}
                            {latestStatus === 'running' && <RefreshCw size={12} className="animate-spin" aria-hidden="true" />}
                            <span>{latestStatus.charAt(0).toUpperCase() + latestStatus.slice(1)}</span>
                          </span>
                        </>
                      ) : (
                        <span className="job-last-time">No runs in current view</span>
                      )}
                      {def.next_run_at && !isPaused && (
                        <span className="job-next-run" title={formatFullPKTTooltip(def.next_run_at)}>
                          Next: {formatStartedAtPKT(def.next_run_at, nowMs)}
                        </span>
                      )}
                    </div>

                    <div className="job-card-actions">
                      <button
                        type="button"
                        className="btn-pause-job"
                        disabled={togglingJob === def.name}
                        aria-label={`${isPaused ? 'Resume' : 'Pause'} ${def.label}`}
                        onClick={(e) => handleToggleJob(def, e)}
                      >
                        {isPaused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
                        <span>{togglingJob === def.name ? 'Saving...' : isPaused ? 'Resume' : 'Pause'}</span>
                      </button>

                      <button
                        type="button"
                        className="btn-run-job-outline"
                        aria-label={`Run ${def.label} now`}
                        title={isPaused ? 'Resume this job before running it manually' : `Run ${def.label} now`}
                        disabled={isPaused || (submittingRun && selectedJobToRun?.name === def.name)}
                        onClick={() => {
                          setSelectedJobToRun(def);
                          setRunDate(new Date().toISOString().split('T')[0]);
                          setRunForce(false);
                          setRunModalError('');
                        }}
                      >
                        <Play size={12} aria-hidden="true" />
                        <span>Run Now</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Filters Card */}
        <div className="jobs-filter-card">
          <div className="jobs-filter-row">
            <div className="jobs-filter-group">
              <select
                className="jobs-select"
                value={jobFilter}
                onChange={(e) => {
                  setJobFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">All Jobs</option>
                {definitions.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.label} ({d.name})
                  </option>
                ))}
              </select>

              <div className="jobs-date-range-group">
                <select
                  className="jobs-select"
                  value={datePreset}
                  onChange={(e) => handleDatePresetChange(e.target.value)}
                  aria-label="Date range preset"
                >
                  <option value="all">All Dates</option>
                  <option value="today">Today</option>
                  <option value="7d">Last 7 Days</option>
                  <option value="30d">Last 30 Days</option>
                  <option value="custom">Custom Range</option>
                </select>

                {datePreset === 'custom' && (
                  <div className="jobs-custom-dates">
                    <input
                      type="date"
                      className="jobs-select"
                      value={fromDate}
                      onChange={(e) => { setFromDate(e.target.value); setPage(1); }}
                      aria-label="From date"
                    />
                    <span className="jobs-date-sep">to</span>
                    <input
                      type="date"
                      className="jobs-select"
                      value={toDate}
                      onChange={(e) => { setToDate(e.target.value); setPage(1); }}
                      aria-label="To date"
                    />
                  </div>
                )}

                {(fromDate || toDate) && (
                  <span className="jobs-date-badge">
                    {formatDateDDMMMYYYY(fromDate) || '…'} – {formatDateDDMMMYYYY(toDate) || '…'}
                  </span>
                )}
              </div>

              {hasTriggerType && (
                <select
                  className="jobs-select"
                  value={triggerFilter}
                  onChange={(e) => { setTriggerFilter(e.target.value); setPage(1); }}
                  aria-label="Filter by trigger type"
                >
                  <option value="all">All Triggers</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="manual">Manual</option>
                </select>
              )}

              <button
                type="button"
                className="btn btn-secondary btn-sm jobs-reset-btn"
                onClick={handleResetFilters}
                disabled={!hasActiveFilters}
              >
                Reset
              </button>
            </div>

            <div className="jobs-filter-right">
              <label className="jobs-toggle-label">
                <input
                  type="checkbox"
                  checked={autoRefresh}
                  onChange={(e) => setAutoRefresh(e.target.checked)}
                  className="jobs-toggle-checkbox"
                />
                <span>Auto-refresh (30s)</span>
              </label>

              <label className="jobs-toggle-label">
                <input
                  type="checkbox"
                  checked={hideZeroProcessed}
                  onChange={(e) => setHideZeroProcessed(e.target.checked)}
                  className="jobs-toggle-checkbox"
                />
                <span>
                  Hide runs that processed nothing
                  {hideZeroProcessed && hiddenZeroCount > 0 ? ` (${hiddenZeroCount} hidden)` : ''}
                </span>
              </label>

              <div className="jobs-status-pills">
                {['all', 'success', 'failed', 'running'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={`jobs-pill-btn ${statusFilter === st ? 'active' : ''}`}
                    onClick={() => {
                      setStatusFilter(st);
                      setPage(1);
                    }}
                  >
                    {st.charAt(0).toUpperCase() + st.slice(1)} ({statusCounts[st]})
                  </button>
                ))}
              </div>
            </div>
          </div>

          {hasActiveFilters && (
            <div className="jobs-active-chips" aria-label="Active filters">
              {jobFilter !== 'all' && (
                <button
                  type="button"
                  className="jobs-filter-chip"
                  onClick={() => { setJobFilter('all'); setPage(1); }}
                >
                  <span>Job: {jobLabelMap[jobFilter] || jobFilter}</span>
                  <X size={12} />
                </button>
              )}
              {statusFilter !== 'all' && (
                <button
                  type="button"
                  className="jobs-filter-chip"
                  onClick={() => { setStatusFilter('all'); setPage(1); }}
                >
                  <span>Status: {statusFilter}</span>
                  <X size={12} />
                </button>
              )}
              {(datePreset !== 'all' || fromDate || toDate) && (
                <button
                  type="button"
                  className="jobs-filter-chip"
                  onClick={() => handleDatePresetChange('all')}
                >
                  <span>
                    Range: {fromDate || toDate ? `${formatDateDDMMMYYYY(fromDate) || '…'} – ${formatDateDDMMMYYYY(toDate) || '…'}` : datePreset}
                  </span>
                  <X size={12} />
                </button>
              )}
              {triggerFilter !== 'all' && (
                <button
                  type="button"
                  className="jobs-filter-chip"
                  onClick={() => { setTriggerFilter('all'); setPage(1); }}
                >
                  <span>Trigger: {triggerFilter}</span>
                  <X size={12} />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Job Runs Table */}
        <div className="jobs-table-card">
          {loading ? (
            <div className="jobs-skeleton-table" aria-busy="true" aria-label="Loading job runs">
              {[0, 1, 2, 3, 4].map((idx) => (
                <div key={idx} className="jobs-skeleton-row">
                  <div className="jobs-skeleton-bar w-25" />
                  <div className="jobs-skeleton-bar w-15" />
                  <div className="jobs-skeleton-bar w-10" />
                  <div className="jobs-skeleton-bar w-15" />
                  <div className="jobs-skeleton-bar w-10" />
                  <div className="jobs-skeleton-bar w-20" />
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="jobs-error-state">
              <AlertCircle size={32} style={{ color: '#dc2626' }} />
              <h3 style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                Unable to load job runs
              </h3>
              <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>{error}</p>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => fetchRuns()}
                style={{ marginTop: 8 }}
              >
                <RefreshCw size={14} />
                <span>Retry</span>
              </button>
            </div>
          ) : visibleRuns.length === 0 ? (
            <div className="jobs-empty-state">
              <Layers size={28} style={{ color: 'var(--text-secondary)', marginBottom: 8 }} />
              <h3 style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                No execution logs found
              </h3>
              <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                {hiddenZeroCount > 0
                  ? `${hiddenZeroCount} run${hiddenZeroCount === 1 ? '' : 's'} that processed nothing ${hiddenZeroCount === 1 ? 'is' : 'are'} hidden on this page.`
                  : 'No background runs match the selected job or status filter.'}
              </p>
              {hiddenZeroCount > 0 && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setHideZeroProcessed(false)}
                  style={{ marginTop: 10 }}
                >
                  Show all runs on this page
                </button>
              )}
            </div>
          ) : (
            <div className="jobs-table-scroll">
              <table className="jobs-table">
                <thead>
                  <tr>
                    <th className="jobs-th">Job Name</th>
                    <th className="jobs-th">Status</th>
                    <th className="jobs-th numeric">Attempts</th>
                    <th className="jobs-th numeric">Processed</th>
                    <th className="jobs-th numeric">Duration</th>
                    <th className="jobs-th">Started At</th>
                    <th className="jobs-th">Details</th>
                    <th className="jobs-th jobs-th-expand" aria-label="Expand row"></th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRuns.map((run) => {
                    const friendlyName = jobLabelMap[run.job_name] || run.job_name;
                    const isFailed = (run.status || '').toLowerCase() === 'failed';
                    const isExpanded = !!expandedRunIds[run.id];
                    const retries = Math.max(0, Number(run.attempts || 1) - 1);
                    const processedCount = Number(run.processed_count || 0);

                    return (
                      <Fragment key={run.id}>
                        <tr
                          className={`jobs-tr ${isFailed ? 'jobs-tr-failed' : ''} ${isExpanded ? 'expanded' : ''}`}
                          onClick={() => toggleExpandRun(run.id)}
                        >
                          <td className="jobs-td" data-label="Job">
                            <span className="jobs-friendly-name">{friendlyName}</span>
                          </td>
                          <td className="jobs-td" data-label="Status">
                            {renderStatusBadge(run.status)}
                          </td>
                          <td className="jobs-td numeric" data-label="Attempts">
                            {retries > 0 ? (
                              <span className="jobs-retried-badge">
                                retried {retries} {retries === 1 ? 'time' : 'times'}
                              </span>
                            ) : (
                              <span className="font-numeric">{run.attempts ?? 1}</span>
                            )}
                          </td>
                          <td className="jobs-td numeric" data-label="Processed">
                            {processedCount === 0 ? (
                              <span className="jobs-nothing-processed">Nothing to process</span>
                            ) : (
                              <strong className="font-numeric">{processedCount}</strong>
                            )}
                          </td>
                          <td className="jobs-td numeric font-numeric" data-label="Duration">
                            {formatDuration(run.duration_seconds)}
                          </td>
                          <td className="jobs-td jobs-started-td" data-label="Started At">
                            <span
                              className="jobs-started-text"
                              title={formatFullPKTTooltip(run.started_at)}
                            >
                              {formatStartedAtPKT(run.started_at, nowMs)}
                            </span>
                          </td>
                          <td className="jobs-td" data-label="Details">
                            {isFailed && run.error ? (
                              <button
                                type="button"
                                className="jobs-error-expand-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleExpandRun(run.id);
                                }}
                              >
                                <AlertTriangle size={12} aria-hidden="true" />
                                <span>{isExpanded ? 'Hide error' : 'View error'}</span>
                              </button>
                            ) : (
                              <span className="jobs-details-empty" aria-hidden="true"></span>
                            )}
                          </td>
                          <td className="jobs-td jobs-expand-td" data-label="">
                            <button
                              type="button"
                              className="jobs-expand-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleExpandRun(run.id);
                              }}
                              aria-expanded={isExpanded}
                              aria-label={isExpanded ? 'Collapse run details' : 'Expand run details'}
                            >
                              {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                            </button>
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="jobs-expanded-row">
                            <td colSpan="8" className="jobs-expanded-cell">
                              <div className="jobs-expanded-panel">
                                <div className="jobs-expanded-meta">
                                  <span className="jobs-meta-label">Run Key</span>
                                  <code className="jobs-run-key-code">{run.run_key}</code>
                                  <CopyRunKeyButton runKey={run.run_key} />
                                  <span className="jobs-meta-label" style={{ marginLeft: 12 }}>Technical Key</span>
                                  <code className="jobs-run-key-code">{run.job_name}</code>
                                  {run.trigger_type && (
                                    <>
                                      <span className="jobs-meta-label" style={{ marginLeft: 12 }}>Trigger</span>
                                      <code className="jobs-run-key-code">
                                        {run.trigger_type}{run.triggered_by_name ? ` (${run.triggered_by_name})` : ''}
                                      </code>
                                    </>
                                  )}
                                </div>

                                {run.error && (
                                  <div className="jobs-expanded-error">
                                    <span className="jobs-meta-label" style={{ color: '#991b1b' }}>Error Output</span>
                                    <pre className="jobs-error-pre">{run.error}</pre>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          {!loading && !error && pagination.total > 0 && (
            <div className="jobs-pagination">
              <div className="jobs-pagination-left">
                <span>
                  Showing <strong>{(page - 1) * pageSize + 1}</strong> to{' '}
                  <strong>{Math.min(page * pageSize, pagination.total)}</strong> of{' '}
                  <strong>{pagination.total}</strong>
                </span>
                <label className="jobs-page-size-label">
                  <span>Per page</span>
                  <select
                    className="jobs-select jobs-page-size-select"
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setPage(1);
                    }}
                    aria-label="Rows per page"
                  >
                    <option value={20}>20</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </label>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  style={{ padding: '4px 8px' }}
                >
                  <ChevronLeft size={14} />
                </button>
                <span>
                  Page {page} of {pagination.totalPages}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  style={{ padding: '4px 8px' }}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* MODAL: RUN NOW CONFIRMATION */}
        {selectedJobToRun && (() => {
          const effectInfo = JOB_EFFECT_DETAILS[selectedJobToRun.name] || {
            plainEffect: selectedJobToRun.description,
            isDestructive: false,
          };
          return (
            <div className="jobs-modal-backdrop" onClick={() => !submittingRun && setSelectedJobToRun(null)}>
              <div className="jobs-modal-box" onClick={(e) => e.stopPropagation()}>
                <div className="jobs-modal-header">
                  <h3 className="jobs-modal-title">Run {selectedJobToRun.label}?</h3>
                  <button
                    type="button"
                    className="jobs-modal-close"
                    disabled={submittingRun}
                    onClick={() => setSelectedJobToRun(null)}
                    aria-label="Close dialog"
                  >
                    <X size={18} />
                  </button>
                </div>

                <form onSubmit={handleConfirmRunNow}>
                  <div className="jobs-modal-body">
                    <p style={{ fontSize: '0.875rem', color: 'var(--text-primary)', marginBottom: 'var(--space-3)', lineHeight: 1.5 }}>
                      {effectInfo.plainEffect}
                    </p>

                    {effectInfo.isDestructive && (
                      <div className="jobs-modal-warning" role="alert">
                        <AlertTriangle size={16} aria-hidden="true" />
                        <span>{effectInfo.warningText}</span>
                      </div>
                    )}

                    <div style={{ marginBottom: 'var(--space-4)' }}>
                      <label style={{ display: 'block', fontSize: '0.8125rem', fontWeight: 600, marginBottom: 4 }}>
                        Target Date (Asia/Karachi):
                      </label>
                      <input
                        type="date"
                        className="jobs-select"
                        style={{ width: '100%' }}
                        value={runDate}
                        disabled={submittingRun}
                        onChange={(e) => setRunDate(e.target.value)}
                        required
                      />
                    </div>

                    <div style={{ padding: '10px 12px', background: '#f8fafc', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-color)' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.8125rem' }}>
                        <input
                          type="checkbox"
                          checked={runForce}
                          disabled={submittingRun}
                          onChange={(e) => setRunForce(e.target.checked)}
                        />
                        <span><strong>Force Run</strong> (Bypass existing completed status; recorded in audit log)</span>
                      </label>
                    </div>

                    {runModalError && (
                      <div className="jobs-modal-error" role="alert">
                        <AlertCircle size={15} aria-hidden="true" />
                        <span>{runModalError}</span>
                      </div>
                    )}
                  </div>

                  <div className="jobs-modal-footer">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setSelectedJobToRun(null)}
                      disabled={submittingRun}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className={`btn ${effectInfo.isDestructive ? 'btn-danger' : 'btn-primary'}`}
                      disabled={submittingRun}
                    >
                      {submittingRun ? (
                        <>
                          <RefreshCw size={14} className="animate-spin" />
                          <span>Running...</span>
                        </>
                      ) : (
                        <>
                          <Play size={14} />
                          <span>Confirm & Run</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          );
        })()}
      </main>
    </div>
  );
};

export default JobRuns;
