import { useState } from 'react';
import { Terminal, ChevronDown, ChevronRight, LogOut, AlertTriangle } from 'lucide-react';
import SessionRow from './SessionRow';
import { formatRelativeTime, formatExactTimestamp } from '../../utils/dateFormat';

/**
 * Collapsible group for identical non-browser / API / script clients (e.g. "API / Script clients (4)").
 */
const SessionGroup = ({
  sessions,
  currentLocationKey,
  revokingId,
  removingIds,
  isRevokingGroup,
  onRequestRevoke,
  onRequestRevokeGroup,
}) => {
  const [expanded, setExpanded] = useState(false);

  const count = sessions.length;
  const latestActivity = sessions[0]?.last_active || sessions[0]?.created_at;
  const hasNewLocation = sessions.some((s) => {
    if (typeof s.isNewLocation === 'boolean') return s.isNewLocation;
    const loc = s.location || s.ip || '';
    return currentLocationKey && loc && loc !== currentLocationKey;
  });

  const uniqueLocations = Array.from(
    new Set(sessions.map((s) => s.location || s.ip || 'Unknown IP'))
  );
  const locationSummary =
    uniqueLocations.length === 1
      ? uniqueLocations[0]
      : `${uniqueLocations[0]} (+${uniqueLocations.length - 1} more)`;

  const groupId = `session-group-${sessions.map((s) => s.id).join('-')}`;

  return (
    <div className="session-group">
      <div className="session-group-header">
        <div className="session-col-device">
          <div className="session-device-icon terminal" aria-hidden="true">
            <Terminal size={18} />
          </div>
          <div className="session-device-text">
            <div className="session-primary-line">
              <button
                type="button"
                className="session-group-toggle"
                aria-expanded={expanded}
                aria-controls={groupId}
                onClick={() => setExpanded((prev) => !prev)}
              >
                {expanded ? (
                  <ChevronDown size={16} aria-hidden="true" />
                ) : (
                  <ChevronRight size={16} aria-hidden="true" />
                )}
                <span className="session-device-name">
                  API / Script clients ({count})
                </span>
              </button>
              {hasNewLocation && (
                <span className="session-badge session-badge-warning">
                  <AlertTriangle size={13} aria-hidden="true" />
                  <span>New location</span>
                </span>
              )}
            </div>
            <div className="session-secondary-inline">
              <span className="session-meta-item">
                {expanded ? 'Hide individual clients' : 'Click to inspect individual clients'}
              </span>
            </div>
          </div>
        </div>

        <div className="session-col-location">
          <span className="session-mobile-label">Location / IP</span>
          <span className="session-col-value truncate" title={uniqueLocations.join(', ')}>
            {locationSummary}
          </span>
        </div>

        <div className="session-col-activity">
          <span className="session-mobile-label">Latest activity</span>
          <span className="session-col-value" title={formatExactTimestamp(latestActivity)}>
            {formatRelativeTime(latestActivity)}
          </span>
        </div>

        <div className="session-col-actions">
          <button
            type="button"
            className="session-revoke-btn"
            onClick={() => onRequestRevokeGroup(sessions)}
            disabled={isRevokingGroup}
            aria-label={`Revoke all ${count} API and script client sessions`}
          >
            <LogOut size={14} aria-hidden="true" />
            <span>{isRevokingGroup ? 'Revoking...' : 'Revoke all'}</span>
          </button>
        </div>
      </div>

      {expanded && (
        <div id={groupId} className="session-group-children">
          {sessions.map((s) => {
            const loc = s.location || s.ip || '';
            const isNewLoc = Boolean(currentLocationKey && loc && loc !== currentLocationKey);
            return (
              <SessionRow
                key={s.id}
                session={s}
                isNewLocation={isNewLoc}
                isRevoking={revokingId === s.id || isRevokingGroup}
                isRemoving={removingIds.has(s.id)}
                onRequestRevoke={onRequestRevoke}
              />
            );
          })}
        </div>
      )}
    </div>
  );
};

export default SessionGroup;
