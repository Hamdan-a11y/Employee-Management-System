import { useState, useMemo } from 'react';
import { Eye, EyeOff, Check, Circle, Lock, AlertCircle } from 'lucide-react';

const PASSWORD_RULES = [
  { id: 'length', label: 'At least 8 characters', test: (pw) => pw.length >= 8 },
  { id: 'upper', label: 'One uppercase letter (A–Z)', test: (pw) => /[A-Z]/.test(pw) },
  { id: 'lower', label: 'One lowercase letter (a–z)', test: (pw) => /[a-z]/.test(pw) },
  { id: 'number', label: 'One number (0–9)', test: (pw) => /[0-9]/.test(pw) },
  {
    id: 'special',
    label: 'One special character (!@#$%...)',
    test: (pw) => /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(pw),
  },
];

function getPasswordStrength(passedCount, length) {
  if (length === 0) return { score: 0, label: '', tone: 'none' };
  if (passedCount <= 2) return { score: 1, label: 'Weak', tone: 'weak' };
  if (passedCount === 3) return { score: 2, label: 'Fair', tone: 'fair' };
  if (passedCount === 4) return { score: 3, label: 'Good', tone: 'good' };
  return { score: 4, label: 'Strong', tone: 'strong' };
}

const PasswordForm = ({ onSubmit, submitting = false, otherSessionsCount = 0 }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [signOutOthers, setSignOutOthers] = useState(true);

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [touchedConfirm, setTouchedConfirm] = useState(false);

  const ruleResults = useMemo(
    () => PASSWORD_RULES.map((rule) => ({ ...rule, passed: rule.test(newPassword) })),
    [newPassword]
  );

  const passedCount = ruleResults.filter((r) => r.passed).length;
  const allRulesPassed = passedCount === PASSWORD_RULES.length;
  const strength = getPasswordStrength(passedCount, newPassword.length);

  const sameAsCurrent =
    currentPassword.length > 0 && newPassword.length > 0 && currentPassword === newPassword;
  const passwordsMismatch =
    (touchedConfirm || confirmPassword.length > 0) &&
    confirmPassword.length > 0 &&
    newPassword !== confirmPassword;

  const isValid =
    currentPassword.length > 0 &&
    allRulesPassed &&
    !sameAsCurrent &&
    confirmPassword.length > 0 &&
    newPassword === confirmPassword;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!isValid || submitting) return;
    onSubmit({
      currentPassword,
      newPassword,
      signOutOthers,
    });
  };

  return (
    <form className="pw-form" onSubmit={handleSubmit} noValidate>
      <div className="pw-grid">
        <div className="pw-field pw-field-full">
          <label htmlFor="pw-current" className="pw-label">
            Current password
          </label>
          <div className="pw-input-wrap">
            <input
              id="pw-current"
              type={showCurrent ? 'text' : 'password'}
              className="pw-input"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              className="pw-eye-btn"
              onClick={() => setShowCurrent((prev) => !prev)}
              aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
              aria-pressed={showCurrent}
            >
              {showCurrent ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
            </button>
          </div>
        </div>

        <div className="pw-field">
          <label htmlFor="pw-new" className="pw-label">
            New password
          </label>
          <div className="pw-input-wrap">
            <input
              id="pw-new"
              type={showNew ? 'text' : 'password'}
              className={`pw-input ${sameAsCurrent ? 'is-error' : ''}`}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              aria-describedby="pw-rules-list pw-same-error"
              aria-invalid={sameAsCurrent}
              required
            />
            <button
              type="button"
              className="pw-eye-btn"
              onClick={() => setShowNew((prev) => !prev)}
              aria-label={showNew ? 'Hide new password' : 'Show new password'}
              aria-pressed={showNew}
            >
              {showNew ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
            </button>
          </div>
          {sameAsCurrent && (
            <p id="pw-same-error" className="pw-inline-error" role="alert">
              <AlertCircle size={14} aria-hidden="true" />
              <span>New password must be different from your current password.</span>
            </p>
          )}
        </div>

        <div className="pw-field">
          <label htmlFor="pw-confirm" className="pw-label">
            Confirm new password
          </label>
          <div className="pw-input-wrap">
            <input
              id="pw-confirm"
              type={showConfirm ? 'text' : 'password'}
              className={`pw-input ${passwordsMismatch ? 'is-error' : ''}`}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              onBlur={() => setTouchedConfirm(true)}
              autoComplete="new-password"
              aria-describedby={passwordsMismatch ? 'pw-confirm-error' : undefined}
              aria-invalid={passwordsMismatch}
              required
            />
            <button
              type="button"
              className="pw-eye-btn"
              onClick={() => setShowConfirm((prev) => !prev)}
              aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
              aria-pressed={showConfirm}
            >
              {showConfirm ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
            </button>
          </div>
          {passwordsMismatch && (
            <p id="pw-confirm-error" className="pw-inline-error" role="alert">
              <AlertCircle size={14} aria-hidden="true" />
              <span>Passwords do not match.</span>
            </p>
          )}
        </div>
      </div>

      {/* Strength meter & live rules */}
      <div className="pw-requirements">
        <div className="pw-strength-row">
          <span className="pw-strength-title">Password strength</span>
          {strength.label && (
            <span className={`pw-strength-label is-${strength.tone}`}>
              {strength.label}
            </span>
          )}
        </div>
        <div className="pw-strength-bars" aria-hidden="true">
          {[1, 2, 3, 4].map((level) => (
            <div
              key={level}
              className={`pw-strength-bar ${
                strength.score >= level ? `is-${strength.tone}` : ''
              }`}
            />
          ))}
        </div>

        <ul id="pw-rules-list" className="pw-rules-list" aria-label="Password requirements">
          {ruleResults.map((rule) => (
            <li key={rule.id} className={`pw-rule-item ${rule.passed ? 'is-passed' : ''}`}>
              {rule.passed ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <Circle size={12} aria-hidden="true" />
              )}
              <span>{rule.label}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Sign out other devices option */}
      <div className="pw-checkbox-wrap">
        <label htmlFor="pw-signout-others" className="pw-checkbox-label">
          <input
            id="pw-signout-others"
            type="checkbox"
            checked={signOutOthers}
            onChange={(e) => setSignOutOthers(e.target.checked)}
          />
          <span>Also sign out all other devices (recommended)</span>
        </label>
        {!signOutOthers && (
          <p className="pw-checkbox-note">
            Note: For security, the server currently signs out all active sessions{otherSessionsCount > 0 ? ` (${otherSessionsCount} other)` : ''} when your password is changed.
          </p>
        )}
      </div>

      <div className="pw-actions">
        <button
          type="submit"
          className="pw-submit-btn"
          disabled={!isValid || submitting}
        >
          <Lock size={15} aria-hidden="true" />
          <span>{submitting ? 'Updating password...' : 'Update password'}</span>
        </button>
      </div>
    </form>
  );
};

export default PasswordForm;
