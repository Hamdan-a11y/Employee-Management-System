const express = require('express');
const router = express.Router();
const pool = require('../db');
const { authenticateToken } = require('../middleware/auth');
const { logAudit } = require('../services/auditLogger');
const {
  JOBS_REGISTRY,
  getKarachiDate,
  hasTriggerColumns,
  isJobEnabled,
  setJobEnabled,
} = require('../jobs/runner');
const { JOBS_REGISTRY: REGISTRY } = require('../jobs');

// Per-admin rate limiter for manual job runs (max 5 per minute)
const manualRunTimestamps = new Map();
function manualRunRateLimiter(req, res, next) {
  const userId = req.user?.id || req.ip || 'admin';
  const now = Date.now();
  const windowMs = 60 * 1000;
  const recent = (manualRunTimestamps.get(userId) || []).filter((ts) => now - ts < windowMs);
  if (recent.length >= 5) {
    return res.status(429).json({
      message: 'Rate limit exceeded: maximum 5 manual job runs per minute. Please wait before retrying.',
    });
  }
  recent.push(now);
  manualRunTimestamps.set(userId, recent);
  next();
}

/**
 * Computes next scheduled run ISO timestamp in Asia/Karachi (UTC+05:00).
 */
function computeNextRunAt(jobName, now = new Date()) {
  // PKT is fixed UTC+05:00
  const pktOffsetMs = 5 * 60 * 60 * 1000;
  const pktNow = new Date(now.getTime() + pktOffsetMs);
  const y = pktNow.getUTCFullYear();
  const m = pktNow.getUTCMonth();
  const d = pktNow.getUTCDate();
  const hr = pktNow.getUTCHours();
  const min = pktNow.getUTCMinutes();

  let nextPktMs;
  switch (jobName) {
    case 'mark_absent': {
      const nextMin = min < 30 ? 30 : 60;
      nextPktMs = Date.UTC(y, m, d, hr, nextMin, 0, 0);
      break;
    }
    case 'missing_checkout': {
      const targetHr = min < 15 ? hr : hr + 1;
      nextPktMs = Date.UTC(y, m, d, targetHr, 15, 0, 0);
      break;
    }
    case 'checkin_reminder': {
      const nextQuarter = Math.floor(min / 15 + 1) * 15;
      nextPktMs = Date.UTC(y, m, d, hr, nextQuarter, 0, 0);
      break;
    }
    case 'daily_summary': {
      nextPktMs = Date.UTC(y, m, d, 23, 50, 0, 0);
      if (nextPktMs <= pktNow.getTime()) {
        nextPktMs = Date.UTC(y, m, d + 1, 23, 50, 0, 0);
      }
      break;
    }
    case 'monthly_report': {
      nextPktMs = Date.UTC(y, m, 1, 1, 0, 0, 0);
      if (nextPktMs <= pktNow.getTime()) {
        nextPktMs = Date.UTC(y, m + 1, 1, 1, 0, 0, 0);
      }
      break;
    }
    case 'cleanup': {
      nextPktMs = Date.UTC(y, m, d, 2, 0, 0, 0);
      if (nextPktMs <= pktNow.getTime()) {
        nextPktMs = Date.UTC(y, m, d + 1, 2, 0, 0, 0);
      }
      break;
    }
    default:
      return null;
  }

  return new Date(nextPktMs - pktOffsetMs).toISOString();
}

// Middleware: Authenticate and enforce Admin-only access
router.use(authenticateToken);

const requireAdmin = (req, res, next) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ message: 'Access denied: Admin privileges are required to manage background jobs.' });
  }
  next();
};

router.use(requireAdmin);

/**
 * GET /api/jobs/definitions
 * Returns registered jobs metadata with enabled state, next_run_at, and failedLast24h count
 */
router.get('/definitions', async (req, res) => {
  try {
    const baseDefs = [
      {
        name: 'mark_absent',
        label: 'Mark Absent',
        schedule: 'Every 30 minutes',
        description: 'Marks employees with no check-in as absent after shift ends (skips holidays, weekends, approved leaves).'
      },
      {
        name: 'missing_checkout',
        label: 'Missing Check-out Detection',
        schedule: 'Hourly at :15',
        description: 'Detects check-ins with no check-out past shift end + buffer, flags the record, and notifies employee & manager.'
      },
      {
        name: 'checkin_reminder',
        label: 'Check-in Reminder',
        schedule: 'Every 15 minutes',
        description: 'Notifies employees 30-45 minutes before scheduled shift start if not yet checked in.'
      },
      {
        name: 'daily_summary',
        label: 'Daily Department Summary',
        schedule: 'Nightly at 23:50',
        description: 'Aggregates present, absent, late, and on-leave counts per department and saves to daily_summaries.'
      },
      {
        name: 'monthly_report',
        label: 'Monthly Attendance Report',
        schedule: '1st of month at 01:00 AM',
        description: "Generates prior month's summary metrics per employee (never overwrites a closed month)."
      },
      {
        name: 'cleanup',
        label: 'Log Cleanup',
        schedule: 'Daily at 02:00 AM',
        description: 'Prunes job execution history older than 90 days from job_runs.'
      }
    ];

    const jobs = await Promise.all(
      baseDefs.map(async (def) => {
        const enabled = await isJobEnabled(def.name);
        return {
          ...def,
          enabled,
          next_run_at: enabled ? computeNextRunAt(def.name) : null,
        };
      })
    );

    const [failedRows] = await pool.query(
      "SELECT COUNT(*) AS cnt FROM job_runs WHERE status = 'failed' AND started_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)"
    );
    const failedLast24h = Number(failedRows[0]?.cnt || 0);

    res.json({ jobs, failedLast24h });
  } catch (err) {
    res.status(500).json({ message: 'Failed to load job definitions.', error: err.message });
  }
});

/**
 * GET /api/jobs/runs
 * List paginated job execution logs with filters
 */
router.get('/runs', async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      job_name,
      status,
      date
    } = req.query;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 20));
    const offset = (pageNum - 1) * limitNum;

    const withTriggerCols = await hasTriggerColumns();

    let sql = `
      SELECT 
        jr.id, 
        jr.job_name, 
        jr.run_key, 
        jr.status, 
        ${withTriggerCols ? 'jr.trigger_type, jr.triggered_by, u.name AS triggered_by_name,' : ''}
        jr.attempts, 
        jr.error, 
        jr.started_at, 
        jr.finished_at, 
        jr.processed_count,
        TIMESTAMPDIFF(SECOND, jr.started_at, jr.finished_at) AS duration_seconds
      FROM job_runs jr
      ${withTriggerCols ? 'LEFT JOIN users u ON jr.triggered_by = u.id' : ''}
      WHERE 1=1
    `;
    const params = [];

    if (job_name && job_name !== 'all') {
      sql += ' AND jr.job_name = ?';
      params.push(job_name);
    }

    if (status && status !== 'all') {
      sql += ' AND jr.status = ?';
      params.push(status.toLowerCase());
    }

    if (date) {
      sql += ' AND (jr.run_key LIKE ? OR jr.started_at LIKE ?)';
      params.push(`%${date}%`, `${date}%`);
    }

    const countSql = `SELECT COUNT(*) AS total FROM (${sql}) AS counted`;
    const [countRows] = await pool.query(countSql, params);
    const total = countRows[0]?.total || 0;

    sql += ' ORDER BY jr.started_at DESC, jr.id DESC LIMIT ? OFFSET ?';
    params.push(limitNum, offset);

    const [rows] = await pool.query(sql, params);

    res.json({
      runs: rows,
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum) || 1
    });
  } catch (err) {
    res.status(500).json({ message: 'Failed to retrieve job runs.', error: err.message });
  }
});

/**
 * POST /api/jobs/run-now
 * Triggers a registered job immediately using the idempotent runner.
 * Rate-limited, prevents overlapping runs, and logs in audit log.
 */
router.post('/run-now', manualRunRateLimiter, async (req, res) => {
  try {
    const { job_name, date, force = false } = req.body;

    if (!job_name || !REGISTRY[job_name]) {
      return res.status(400).json({
        message: `Invalid job_name. Available jobs: ${Object.keys(REGISTRY).join(', ')}`
      });
    }

    if (!(await isJobEnabled(job_name))) {
      return res.status(409).json({
        message: `Job '${job_name}' is currently paused. Resume it before running manually.`,
      });
    }

    const targetDate = date || getKarachiDate();

    // Log action to audit log (using 'UPDATE' for ENUM compatibility)
    await logAudit({
      req,
      action: 'UPDATE',
      entityType: 'JOB_RUN',
      employeeName: job_name,
      details: `Admin manually triggered background job '${job_name}' for date '${targetDate}' (force: ${Boolean(force)})`
    }).catch(() => {});

    // Execute job through its runner
    const jobFunction = REGISTRY[job_name];
    const result = await jobFunction({
      date: targetDate,
      force: Boolean(force),
      ignoreWindow: true,
      triggerType: 'manual',
      triggeredBy: req.user?.id || null,
    });

    if (result?.conflict) {
      return res.status(409).json({
        message: result.reason || `Job '${job_name}' is already running.`,
        result,
      });
    }

    res.json({
      message: result.skipped
        ? `Job '${job_name}' skipped: ${result.reason}`
        : result.success
        ? `Job '${job_name}' executed successfully.`
        : `Job '${job_name}' execution completed with status: failed.`,
      result
    });
  } catch (err) {
    res.status(500).json({ message: 'Failed to execute job run.', error: err.message });
  }
});

/**
 * PATCH /api/jobs/:jobKey/toggle
 * Pause or resume a scheduled background job (Admin only)
 */
router.patch('/:jobKey/toggle', async (req, res) => {
  try {
    const { jobKey } = req.params;
    if (!REGISTRY[jobKey]) {
      return res.status(404).json({ message: `Unknown job key '${jobKey}'.` });
    }

    const current = await isJobEnabled(jobKey);
    const nextEnabled = !current;
    await setJobEnabled(jobKey, nextEnabled, req.user?.id || null);

    await logAudit({
      req,
      action: 'UPDATE',
      entityType: 'JOB_SETTING',
      employeeName: jobKey,
      details: nextEnabled ? `Resumed job ${jobKey}` : `Paused job ${jobKey}`,
    }).catch(() => {});

    res.json({
      jobKey,
      enabled: nextEnabled,
      next_run_at: nextEnabled ? computeNextRunAt(jobKey) : null,
      message: nextEnabled ? `Resumed job ${jobKey}.` : `Paused job ${jobKey}.`,
    });
  } catch (err) {
    res.status(500).json({ message: 'Failed to toggle job state.', error: err.message });
  }
});

module.exports = router;
