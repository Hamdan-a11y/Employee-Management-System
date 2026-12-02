import { useState } from 'react';
import {
  Monitor,
  Smartphone,
  Terminal,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  LogOut,
} from 'lucide-react';
import { parseUserAgent } from '../../utils/userAgent';
import {
  formatRelativeTime,
  formatExactTimestamp,
  formatExactDate,
  formatExpiresIn,
} from '../../utils/dateFormat';

const DeviceIcon = ({ deviceType }) => {
  if (deviceType === 'mobile' || deviceType === 'tablet') {
    return <Smartphone size={18} aria-hidden="true" />;
  }
  if (deviceType === 'api' || deviceType === 'terminal') {
    return <Terminal size={18} aria-hidden="true" />;
  }
  return <Monitor size={18} aria-hidden="true" />;
};

const SessionRow = ({
  session,
  isNewLocation = false,
  isRevoking = false,
  isRemoving = false,
  onRequestRevoke,
}) => {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const parsed = parseUserAgent(session.user_agent);

  const effectiveType = session.deviceType || parsed.deviceType;
  const effectiveLabel = session.deviceLabel || parsed.label;
  const effectiveNewLocation =
    typeof session.isNewLocation === 'boolean' ? session.isNewLocation : isNewLocation;

  const locationDisplay = session.location || session.ip || 'Unknown IP';
  const lastActiveTs = session.last_active_at || session.last_active;
  const activityTimestamp = lastActiveTs || session.created_at;
  const relativeActivity = formatRelativeTime(activityTimestamp);
  const activityText = lastActiveTs
    ? `Active ${relativeActivity === 'Just now' ? 'just now' : relativeActivity}`
    : `Signed in ${relativeActivity === 'Just now' ? 'just now' : relativeActivity}`;
  const exactActivity = formatExactTimestamp(activityTimestamp);

  const expiresLabel = formatExpiresIn(session.expires_at);
  const exactExpires = formatExactDate(session.expires_at);
  const detailsId = `session-details-${session.id}`;

  // Small distinguishing detail so similar rows (e.g. two Chrome on Windows) can be told apart
  const shortDeviceId = session.device_id ? session.device_id.slice(-6) : null;
  const distinguishingTag = parsed.version
    ? `v${parsed.version}${shortDeviceId ? ` · #${shortDeviceId}` : ''}`
    : shortDeviceId
      ? `#${shortDeviceId}`
      : null;

  return (
    <div
      className={`session-row ${session.is_current ? 'is-current' : ''} ${
        isRemoving ? 'is-removing' : ''
      }`}
    >
      <div className="session-row-grid">
        {/* Column 1: Device */}
        <div className="session-col-device">
          <div className={`session-device-icon ${effectiveType}`} aria-hidden="true">
            <DeviceIcon deviceType={effectiveType} />
          </div>
          <div className="session-device-text">
            <div className="session-primary-line">
              <span className="session-device-name" title={effectiveLabel}>
                {effectiveLabel}
              </span>
              {session.is_current && (
                <span className="session-badge session-badge-current">
                  <CheckCircle2 size={13} aria-hidden="true" />
                  <span>Current session</span>
                </span>
              )}
              {!session.is_current && effectiveNewLocation && (
                <span className="session-badge session-badge-warning">
                  <AlertTriangle size={13} aria-hidden="true" />
                  <span>New location</span>
                </span>
              )}
            </div>
            <div className="session-secondary-inline">
              {distinguishingTag && (
                <>
                  <span className="session-meta-tag" title={session.device_id || undefined}>
                    {distinguishingTag}
                  </span>
                  <span className="session-meta-dot" aria-hidden="true">·</span>
                </>
              )}
              <span className="session-meta-item" title={exactExpires}>
                {expiresLabel}
              </span>
              {!session.is_current && (
                <>
                  <span className="session-meta-dot" aria-hidden="true">·</span>
                  <button
                    type="button"
                    className="session-details-toggle"
                    aria-expanded={detailsOpen}
                    aria-controls={detailsId}
                    aria-label={`${detailsOpen ? 'Hide' : 'Show'} details for ${effectiveLabel}`}
                    onClick={() => setDetailsOpen((prev) => !prev)}
                  >
                    <span>Details</span>
                    {detailsOpen ? (
                      <ChevronUp size={14} aria-hidden="true" />
                    ) : (
                      <ChevronDown size={14} aria-hidden="true" />
                    )}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Column 2: Location / IP */}
        <div className="session-col-location">
          <span className="session-mobile-label">Location</span>
          <span className="session-col-value truncate" title={locationDisplay}>
            {locationDisplay}
          </span>
        </div>

        {/* Column 3: Last active */}
        <div className="session-col-activity">
          <span className="session-mobile-label">Last active</span>
          <span className="session-col-value" title={exactActivity}>
            {activityText}
          </span>
        </div>

        {/* Column 4: Actions */}
        <div className="session-col-actions">
          {!session.is_current && (
            <button
              type="button"
              className="session-revoke-btn"
              onClick={() => onRequestRevoke(session, effectiveLabel)}
              disabled={isRevoking}
              aria-label={`Revoke ${effectiveLabel} session`}
            >
              <LogOut size={14} aria-hidden="true" />
              <span>{isRevoking ? 'Revoking...' : 'Revoke'}</span>
            </button>
          )}
        </div>
      </div>

      {!session.is_current && detailsOpen && (
        <div id={detailsId} className="session-details-panel">
          <div className="session-detail-row">
            <span className="session-detail-label">Device ID</span>
            <span className="session-detail-value font-mono">
              {session.device_id || '—'}
            </span>
          </div>
          <div className="session-detail-row">
            <span className="session-detail-label">Signed in</span>
            <span className="session-detail-value">
              {formatExactTimestamp(session.created_at)}
            </span>
          </div>
          <div className="session-detail-row">
            <span className="session-detail-label">Expires</span>
            <span className="session-detail-value">
              {exactExpires}
            </span>
          </div>
          <div className="session-detail-row session-detail-ua">
            <span className="session-detail-label">User agent</span>
            <span className="session-detail-value ua-raw">
              {session.user_agent || 'Unknown'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

export default SessionRow;
