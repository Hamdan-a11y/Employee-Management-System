const pool = require('../db');

let schemaPromise = null;

async function getColumns(tableName) {
  const [rows] = await pool.query(`SHOW COLUMNS FROM \`${tableName}\``);
  return rows.map((r) => r.Field);
}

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
  // 1. Geolocation & office locations tables
  await pool.query(`
    CREATE TABLE IF NOT EXISTS office_locations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(150) NOT NULL,
      address VARCHAR(255) NOT NULL,
      latitude DECIMAL(10, 8) NOT NULL,
      longitude DECIMAL(11, 8) NOT NULL,
      allowed_radius INT NOT NULL DEFAULT 100,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_office_active (is_active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS location_exemptions (
      id INT AUTO_INCREMENT PRIMARY KEY,
      employee_id INT NULL,
      department_id INT NULL,
      reason VARCHAR(255) NOT NULL,
      start_date DATE NOT NULL,
      end_date DATE NULL,
      approved_by INT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_exemption_emp (employee_id),
      INDEX idx_exemption_dept (department_id),
      INDEX idx_exemption_dates (start_date, end_date),
      INDEX idx_exemption_active (is_active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const [officeCount] = await pool.query('SELECT COUNT(*) AS count FROM office_locations');
  if (officeCount[0].count === 0) {
    await pool.query(`
      INSERT INTO office_locations (name, address, latitude, longitude, allowed_radius, is_active)
      VALUES
        ('Global Headquarters (HQ)', '100 Enterprise Boulevard, Tech City', 37.77492900, -122.41941600, 150, TRUE),
        ('Downtown Innovation Hub', '45 Market Street, Suite 800', 37.78917200, -122.40144900, 100, TRUE),
        ('East Bay Operations Center', '1200 Industrial Parkway, Oakland', 37.80436400, -122.27111400, 200, TRUE)
    `);
  }

  // 2. Attendance geolocation & missing-checkout columns
  const attCols = await getColumns('attendance');
  const attColumnsToAdd = [
    { name: 'check_in_latitude', sql: 'ADD COLUMN check_in_latitude DECIMAL(10, 8) NULL' },
    { name: 'check_in_longitude', sql: 'ADD COLUMN check_in_longitude DECIMAL(11, 8) NULL' },
    { name: 'check_in_accuracy', sql: 'ADD COLUMN check_in_accuracy DECIMAL(8, 2) NULL' },
    { name: 'check_in_office_id', sql: 'ADD COLUMN check_in_office_id INT NULL' },
    { name: 'check_in_distance', sql: 'ADD COLUMN check_in_distance DECIMAL(10, 2) NULL' },
    { name: 'check_in_location_status', sql: "ADD COLUMN check_in_location_status ENUM('inside', 'outside', 'no_location', 'exempt') DEFAULT 'no_location'" },
    { name: 'check_in_ip_address', sql: 'ADD COLUMN check_in_ip_address VARCHAR(45) NULL' },
    { name: 'check_in_user_agent', sql: 'ADD COLUMN check_in_user_agent VARCHAR(255) NULL' },
    { name: 'check_out_latitude', sql: 'ADD COLUMN check_out_latitude DECIMAL(10, 8) NULL' },
    { name: 'check_out_longitude', sql: 'ADD COLUMN check_out_longitude DECIMAL(11, 8) NULL' },
    { name: 'check_out_accuracy', sql: 'ADD COLUMN check_out_accuracy DECIMAL(8, 2) NULL' },
    { name: 'check_out_office_id', sql: 'ADD COLUMN check_out_office_id INT NULL' },
    { name: 'check_out_distance', sql: 'ADD COLUMN check_out_distance DECIMAL(10, 2) NULL' },
    { name: 'check_out_location_status', sql: "ADD COLUMN check_out_location_status ENUM('inside', 'outside', 'no_location', 'exempt') DEFAULT 'no_location'" },
    { name: 'check_out_ip_address', sql: 'ADD COLUMN check_out_ip_address VARCHAR(45) NULL' },
    { name: 'check_out_user_agent', sql: 'ADD COLUMN check_out_user_agent VARCHAR(255) NULL' },
    { name: 'is_flagged_suspicious', sql: 'ADD COLUMN is_flagged_suspicious BOOLEAN NOT NULL DEFAULT FALSE' },
    { name: 'suspicious_reason', sql: 'ADD COLUMN suspicious_reason VARCHAR(255) NULL' },
    { name: 'is_missing_checkout', sql: 'ADD COLUMN is_missing_checkout TINYINT(1) NOT NULL DEFAULT 0' },
  ];
  for (const col of attColumnsToAdd) {
    if (!attCols.includes(col.name)) {
      await pool.query(`ALTER TABLE attendance ${col.sql}`);
    }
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

  // 6. Holidays & working week configs
  await pool.query(`
    CREATE TABLE IF NOT EXISTS holidays (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(150) NOT NULL,
      date DATE NOT NULL,
      end_date DATE NULL,
      scope ENUM('all', 'department') NOT NULL DEFAULT 'all',
      department_id INT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const hCols = await getColumns('holidays');
  if (!hCols.includes('end_date')) {
    await pool.query('ALTER TABLE holidays ADD COLUMN end_date DATE NULL');
  }
  if (!hCols.includes('scope')) {
    await pool.query("ALTER TABLE holidays ADD COLUMN scope ENUM('all', 'department') NOT NULL DEFAULT 'all'");
  }
  if (!hCols.includes('department_id')) {
    await pool.query('ALTER TABLE holidays ADD COLUMN department_id INT NULL');
  }

  const [holidayCount] = await pool.query('SELECT COUNT(*) AS count FROM holidays');
  if (holidayCount[0].count === 0) {
    await pool.query(`
      INSERT INTO holidays (name, date, end_date, scope) VALUES
        ("New Year's Day", '2026-01-01', NULL, 'all'),
        ('Kashmir Day', '2026-02-05', NULL, 'all'),
        ('Eid-ul-Fitr Holidays', '2026-03-20', '2026-03-23', 'all'),
        ('Pakistan Day', '2026-03-23', NULL, 'all'),
        ('Labor Day', '2026-05-01', NULL, 'all'),
        ('Eid-ul-Adha Holidays', '2026-05-27', '2026-05-29', 'all'),
        ('Ashura (Muharram)', '2026-07-25', '2026-07-26', 'all'),
        ('Independence Day', '2026-08-14', NULL, 'all'),
        ('Eid Milad-un-Nabi', '2026-09-04', NULL, 'all'),
        ('Iqbal Day', '2026-11-09', NULL, 'all'),
        ('Quaid-e-Azam Day / Christmas', '2026-12-25', NULL, 'all')
    `);
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS working_week_configs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      scope ENUM('company', 'department', 'shift') NOT NULL DEFAULT 'company',
      department_id INT NULL,
      shift_id INT NULL,
      monday BOOLEAN NOT NULL DEFAULT TRUE,
      tuesday BOOLEAN NOT NULL DEFAULT TRUE,
      wednesday BOOLEAN NOT NULL DEFAULT TRUE,
      thursday BOOLEAN NOT NULL DEFAULT TRUE,
      friday BOOLEAN NOT NULL DEFAULT TRUE,
      saturday BOOLEAN NOT NULL DEFAULT FALSE,
      sunday BOOLEAN NOT NULL DEFAULT FALSE,
      effective_from DATE NOT NULL,
      created_by INT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_ww_scope (scope, department_id, shift_id),
      INDEX idx_ww_effective (effective_from DESC)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const [wwCount] = await pool.query("SELECT COUNT(*) AS count FROM working_week_configs WHERE scope = 'company'");
  if (wwCount[0].count === 0) {
    await pool.query(`
      INSERT INTO working_week_configs (
        scope, department_id, shift_id,
        monday, tuesday, wednesday, thursday, friday, saturday, sunday,
        effective_from
      ) VALUES (
        'company', NULL, NULL,
        TRUE, TRUE, TRUE, TRUE, TRUE, FALSE, FALSE,
        '2020-01-01'
      )
    `);
  }

  // 7. Leave half-day columns
  const lrCols = await getColumns('leave_requests');
  if (!lrCols.includes('is_half_day')) {
    await pool.query('ALTER TABLE leave_requests ADD COLUMN is_half_day BOOLEAN NOT NULL DEFAULT FALSE');
  }
  if (!lrCols.includes('half_day_type')) {
    await pool.query("ALTER TABLE leave_requests ADD COLUMN half_day_type ENUM('first_half', 'second_half') NULL");
  }

  // 8. Seed default shifts if empty
  const [shiftCount] = await pool.query('SELECT COUNT(*) AS count FROM shifts');
  if (shiftCount[0].count === 0) {
    await pool.query(`
      INSERT INTO shifts (name, type, start_time, end_time, grace_minutes, break_minutes, min_working_minutes, is_active, is_default)
      VALUES
        ('General Morning Shift', 'morning', '09:00:00', '17:00:00', 15, 60, 480, TRUE, TRUE),
        ('Afternoon / Evening Shift', 'evening', '14:00:00', '22:00:00', 15, 45, 480, TRUE, FALSE),
        ('Overnight Night Shift', 'night', '22:00:00', '06:00:00', 15, 30, 480, TRUE, FALSE),
        ('Flexible Core Hours', 'flexible', NULL, NULL, 0, 60, 480, TRUE, FALSE)
    `);
  }

  // 9. Jobs & daily summaries tables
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
