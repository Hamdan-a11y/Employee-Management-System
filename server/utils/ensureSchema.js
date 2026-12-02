const pool = require('../db');

let schemaPromise = null;

async function columnExists(tableName, columnName) {
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS cnt
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [tableName, columnName]
  );
  return rows[0].cnt > 0;
}

async function runSchemaEnsure() {
  // 1. Attendance missing-checkout column (used by dashboard & jobs)
  if (!(await columnExists('attendance', 'is_missing_checkout'))) {
    await pool.query(
      'ALTER TABLE attendance ADD COLUMN is_missing_checkout TINYINT(1) NOT NULL DEFAULT 0'
    );
  }

  // 2. Monthly closing & payroll summary tables (used by analytics & periods)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS attendance_periods (
      id INT AUTO_INCREMENT PRIMARY KEY,
      month VARCHAR(7) NOT NULL UNIQUE,
      status ENUM('open', 'closed') NOT NULL DEFAULT 'open',
      closed_by INT NULL,
      closed_at DATETIME NULL,
      summary_generated_at DATETIME NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_att_periods_month (month),
      INDEX idx_att_periods_status (status)
    ) ENGINE=InnoDB
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS period_history (
      id INT AUTO_INCREMENT PRIMARY KEY,
      month VARCHAR(7) NOT NULL,
      action ENUM('closed', 'reopened', 'override_close') NOT NULL,
      user_id INT NOT NULL,
      reason TEXT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_period_history_month (month)
    ) ENGINE=InnoDB
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS payroll_attendance_summary (
      id INT AUTO_INCREMENT PRIMARY KEY,
      month VARCHAR(7) NOT NULL,
      employee_id INT NOT NULL,
      working_days DECIMAL(5,1) NOT NULL DEFAULT 0.0,
      present_days DECIMAL(5,1) NOT NULL DEFAULT 0.0,
      absent_days DECIMAL(5,1) NOT NULL DEFAULT 0.0,
      leave_days_paid DECIMAL(5,1) NOT NULL DEFAULT 0.0,
      leave_days_unpaid DECIMAL(5,1) NOT NULL DEFAULT 0.0,
      holiday_days DECIMAL(5,1) NOT NULL DEFAULT 0.0,
      late_count INT NOT NULL DEFAULT 0,
      late_minutes INT NOT NULL DEFAULT 0,
      approved_overtime_regular_minutes INT NOT NULL DEFAULT 0,
      approved_overtime_weekend_minutes INT NOT NULL DEFAULT 0,
      approved_overtime_holiday_minutes INT NOT NULL DEFAULT 0,
      approved_overtime_minutes INT NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY unique_period_emp (month, employee_id),
      INDEX idx_summary_month (month),
      INDEX idx_summary_emp (employee_id)
    ) ENGINE=InnoDB
  `);

  // 3. Overtime tables (used by analytics & overtime routes)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS overtime_policies (
      id INT AUTO_INCREMENT PRIMARY KEY,
      department_id INT NULL,
      threshold_minutes INT NOT NULL DEFAULT 15,
      rounding_minutes INT NOT NULL DEFAULT 15,
      regular_multiplier DECIMAL(4, 2) NOT NULL DEFAULT 1.50,
      weekend_multiplier DECIMAL(4, 2) NOT NULL DEFAULT 2.00,
      holiday_multiplier DECIMAL(4, 2) NOT NULL DEFAULT 2.50,
      daily_cap_hours DECIMAL(4, 2) NOT NULL DEFAULT 4.00,
      monthly_cap_hours DECIMAL(5, 2) NOT NULL DEFAULT 40.00,
      approval_required BOOLEAN NOT NULL DEFAULT TRUE,
      effective_date DATE NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_policy_dept_eff (department_id, effective_date),
      INDEX idx_policy_eff (effective_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS overtime_requests (
      id INT AUTO_INCREMENT PRIMARY KEY,
      employee_id INT NOT NULL,
      work_date DATE NOT NULL,
      minutes INT NOT NULL DEFAULT 0,
      day_type ENUM('regular', 'weekend', 'holiday') NOT NULL,
      multiplier DECIMAL(4, 2) NOT NULL DEFAULT 1.50,
      status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
      over_cap BOOLEAN NOT NULL DEFAULT FALSE,
      reviewer_id INT NULL,
      comment TEXT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_emp_work_date (employee_id, work_date),
      INDEX idx_ot_req_date (work_date),
      INDEX idx_ot_req_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 4. Shifts tables & attendance shift columns
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shifts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      type ENUM('morning', 'evening', 'night', 'flexible') NOT NULL,
      start_time TIME NULL,
      end_time TIME NULL,
      grace_minutes INT NOT NULL DEFAULT 0,
      break_minutes INT NOT NULL DEFAULT 0,
      min_working_minutes INT NOT NULL DEFAULT 480,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      is_default BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_shift_type (type),
      INDEX idx_shift_active (is_active),
      INDEX idx_shift_default (is_default)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shift_rotations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      description TEXT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shift_rotation_steps (
      id INT AUTO_INCREMENT PRIMARY KEY,
      rotation_id INT NOT NULL,
      week_number INT NOT NULL,
      shift_id INT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY unique_rot_week (rotation_id, week_number)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS employee_shift_assignments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      employee_id INT NOT NULL,
      shift_id INT NULL,
      rotation_id INT NULL,
      start_date DATE NOT NULL,
      end_date DATE NULL,
      assigned_by INT NULL,
      notes TEXT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_emp_assignment_dates (employee_id, start_date, end_date),
      INDEX idx_shift_assignment (shift_id),
      INDEX idx_rotation_assignment (rotation_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  if (!(await columnExists('attendance', 'shift_id'))) {
    await pool.query('ALTER TABLE attendance ADD COLUMN shift_id INT NULL');
  }
  if (!(await columnExists('attendance', 'is_short_day'))) {
    await pool.query('ALTER TABLE attendance ADD COLUMN is_short_day BOOLEAN NOT NULL DEFAULT FALSE');
  }

  // 5. Jobs & daily summaries tables
  await pool.query(`
    CREATE TABLE IF NOT EXISTS job_runs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      job_name VARCHAR(100) NOT NULL,
      run_key VARCHAR(255) NOT NULL,
      status ENUM('running', 'success', 'failed') NOT NULL DEFAULT 'running',
      attempts INT NOT NULL DEFAULT 1,
      error TEXT NULL,
      started_at DATETIME NOT NULL,
      finished_at DATETIME NULL,
      processed_count INT NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY unique_job_run_key (job_name, run_key),
      INDEX idx_job_runs_status (status),
      INDEX idx_job_runs_started (started_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS daily_summaries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      department_id INT NULL,
      date DATE NOT NULL,
      present_count INT NOT NULL DEFAULT 0,
      absent_count INT NOT NULL DEFAULT 0,
      late_count INT NOT NULL DEFAULT 0,
      on_leave_count INT NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY unique_dept_date (department_id, date),
      INDEX idx_daily_summaries_date (date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

function ensureAppSchema() {
  if (!schemaPromise) {
    schemaPromise = runSchemaEnsure().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

module.exports = { ensureAppSchema };
