/**
 * Date and time formatting utilities for security & session views.
 * - Relative dates ("2 hours ago")
 * - Unambiguous exact timestamps ("Dec 9, 2026, 2:30 PM" — no seconds, no numeric MM/DD/YYYY)
 * - Expiration countdown ("Expires in 6 days")
 */

export function formatExactTimestamp(dateInput) {
  if (!dateInput) return '—';
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '—';

  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function formatExactDate(dateInput) {
  if (!dateInput) return '—';
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '—';

  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

export function formatRelativeTime(dateInput) {
  if (!dateInput) return '—';
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '—';

  const diffMs = Date.now() - date.getTime();
  if (diffMs < 0) return 'Just now';

  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'Just now';
  if (diffMins === 1) return '1 minute ago';
  if (diffMins < 60) return `${diffMins} minutes ago`;

  const diffHours = Math.floor(diffMins / 60);
  if (diffHours === 1) return '1 hour ago';
  if (diffHours < 24) return `${diffHours} hours ago`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return '1 day ago';
  if (diffDays < 30) return `${diffDays} days ago`;

  return formatExactDate(date);
}

export function formatExpiresIn(expiresAt) {
  if (!expiresAt) return '—';
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return '—';

  const diffMs = date.getTime() - Date.now();
  if (diffMs <= 0) return 'Expired';

  const diffHours = Math.floor(diffMs / 3600000);
  if (diffHours < 1) return 'Expires in <1 hour';
  if (diffHours < 24) return `Expires in ${diffHours} ${diffHours === 1 ? 'hour' : 'hours'}`;

  const diffDays = Math.ceil(diffMs / 86400000);
  return `Expires in ${diffDays} ${diffDays === 1 ? 'day' : 'days'}`;
}
