import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useNotification } from '../context/NotificationContext';
import {
  Bell,
  RotateCw,
  Check,
  X,
  ExternalLink,
  ShieldAlert,
  User,
  UserCheck,
} from 'lucide-react';
import './NotificationBell.css';

const formatTimestamp = (dateStr) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  const YYYY = d.getFullYear();
  const MM = String(d.getMonth() + 1).padStart(2, '0');
  const DD = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${YYYY}-${MM}-${DD} ${hh}:${mm}:${ss}`;
};

const NotificationBell = () => {
  const {
    notifications,
    unreadCount,
    loadingNotifications,
    markAsRead,
    markAllAsRead,
    deleteNotification,
    fetchNotifications
  } = useNotification();

  const [isOpen, setIsOpen] = useState(false);
  const [filter, setFilter] = useState('all'); // 'all' | 'unread'
  const [panelPos, setPanelPos] = useState({ top: 12, left: 268 });
  const bellRef = useRef(null);
  const panelRef = useRef(null);
  const closeBtnRef = useRef(null);
  const wasOpenRef = useRef(false);
  const navigate = useNavigate();

  const updatePanelPosition = useCallback(() => {
    if (typeof window === 'undefined' || !bellRef.current) return;
    if (window.innerWidth < 640) return;

    const sidebarAside = bellRef.current.closest('.sidebar-aside');
    if (sidebarAside) {
      const rect = sidebarAside.getBoundingClientRect();
      const left = Math.min(Math.max(8, rect.right + 8), Math.max(8, window.innerWidth - 388));
      setPanelPos({ top: 12, left });
      return;
    }

    const bellRect = bellRef.current.getBoundingClientRect();
    const left = Math.min(Math.max(12, bellRect.right - 380), Math.max(12, window.innerWidth - 392));
    const top = Math.min(bellRect.bottom + 8, Math.max(12, window.innerHeight - 24));
    setPanelPos({ top, left });
  }, []);

  // Keep panel anchored to sidebar edge on resize / sidebar collapse transition
  useEffect(() => {
    if (!isOpen) return;
    updatePanelPosition();

    const sidebarAside = bellRef.current?.closest('.sidebar-aside');
    const handleReposition = () => updatePanelPosition();

    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    sidebarAside?.addEventListener('transitionend', handleReposition);

    let resizeObserver = null;
    if (sidebarAside && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(handleReposition);
      resizeObserver.observe(sidebarAside);
    }

    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
      sidebarAside?.removeEventListener('transitionend', handleReposition);
      resizeObserver?.disconnect();
    };
  }, [isOpen, updatePanelPosition]);

  // Move focus into panel on open, return focus to bell on close
  useEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true;
      requestAnimationFrame(() => {
        closeBtnRef.current?.focus();
      });
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      bellRef.current?.focus();
    }
  }, [isOpen]);

  // Escape to close + Tab focus trap inside the panel
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsOpen(false);
        return;
      }

      if (e.key === 'Tab' && panelRef.current) {
        const focusables = panelRef.current.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;

        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first || !panelRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !panelRef.current.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const handleToggle = () => {
    const nextState = !isOpen;
    setIsOpen(nextState);
    if (nextState) {
      fetchNotifications();
    }
  };

  const handleNotificationClick = async (notif) => {
    if (!notif.is_read) {
      await markAsRead(notif.id);
    }
    if (notif.link) {
      setIsOpen(false);
      navigate(notif.link);
    }
  };

  const filteredNotifications = notifications.filter((notif) => {
    if (filter === 'unread') return !notif.is_read;
    return true;
  });

  const getTypeIcon = (type) => {
    switch (type) {
      case 'security':
        return <ShieldAlert size={18} strokeWidth={2} />;
      case 'account':
        return <User size={18} strokeWidth={2} />;
      case 'profile':
        return <UserCheck size={18} strokeWidth={2} />;
      case 'system':
      default:
        return <Bell size={18} strokeWidth={2} />;
    }
  };

  const panelPortal = isOpen && typeof document !== 'undefined'
    ? createPortal(
        <>
          <div
            className="notif-backdrop"
            onClick={() => setIsOpen(false)}
            aria-hidden="true"
          />
          <div
            ref={panelRef}
            className="notif-popover"
            style={{ top: `${panelPos.top}px`, left: `${panelPos.left}px` }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="notif-panel-title"
          >
            {/* Header Row */}
            <div className="notif-header">
              <span id="notif-panel-title" className="notif-header-title">Notifications</span>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={() => setIsOpen(false)}
                className="notif-minimize-btn"
                title="Close notifications"
                aria-label="Close notifications"
              >
                <X size={16} />
              </button>
            </div>

            {/* Subheader Toolbar */}
            <div className="notif-toolbar">
              <div className="notif-segmented-pill" role="tablist" aria-label="Filter notifications">
                <button
                  type="button"
                  role="tab"
                  aria-selected={filter === 'unread'}
                  className={`notif-pill-btn ${filter === 'unread' ? 'active' : ''}`}
                  onClick={() => setFilter('unread')}
                >
                  Unread
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filter === 'all'}
                  className={`notif-pill-btn ${filter === 'all' ? 'active' : ''}`}
                  onClick={() => setFilter('all')}
                >
                  All
                </button>
              </div>

              <button
                type="button"
                onClick={markAllAsRead}
                className="notif-mark-all-btn"
                disabled={unreadCount === 0}
                aria-label="Mark all notifications as read"
                title="Mark all notifications as read"
              >
                Mark all as read
              </button>

              <button
                type="button"
                onClick={() => fetchNotifications()}
                className="notif-refresh-icon-btn"
                title="Refresh notifications"
                aria-label="Refresh notifications"
              >
                <RotateCw size={14} className={loadingNotifications ? 'spin-icon' : ''} />
              </button>
            </div>

            {/* Notification List */}
            <div className="notif-list">
              {loadingNotifications && notifications.length === 0 ? (
                <div className="notif-empty-state">
                  <div className="notif-spinner" />
                  <p>Loading notifications...</p>
                </div>
              ) : filteredNotifications.length === 0 ? (
                <div className="notif-empty-state">
                  <div className="notif-empty-icon-wrapper">
                    <Bell size={22} strokeWidth={2} />
                  </div>
                  <p className="notif-empty-title">You&apos;re all caught up</p>
                  <p className="notif-empty-desc">
                    {filter === 'unread'
                      ? 'No unread notifications right now.'
                      : 'You have no notifications yet.'}
                  </p>
                </div>
              ) : (
                filteredNotifications.map((notif) => (
                  <div
                    key={notif.id}
                    className={`notif-item ${notif.is_read ? 'read' : 'unread'} ${notif.link ? 'clickable' : ''}`}
                    onClick={() => handleNotificationClick(notif)}
                  >
                    <div className="notif-item-icon-box">
                      {getTypeIcon(notif.type)}
                    </div>

                    <div className="notif-item-body">
                      <div className="notif-item-title">{notif.title}</div>
                      <div className="notif-item-msg" title={notif.message}>
                        {notif.message}
                      </div>
                      <div className="notif-item-time">{formatTimestamp(notif.created_at)}</div>

                      {notif.link && (
                        <span className="notif-item-link-hint">
                          <span>View details</span>
                          <ExternalLink size={11} />
                        </span>
                      )}
                    </div>

                    <div className="notif-item-actions" onClick={(e) => e.stopPropagation()}>
                      {!notif.is_read && (
                        <button
                          type="button"
                          onClick={() => markAsRead(notif.id)}
                          className="notif-action-btn read-btn"
                          title="Mark as read"
                          aria-label="Mark as read"
                        >
                          <Check size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => deleteNotification(notif.id)}
                        className="notif-action-btn delete-btn"
                        title="Remove notification"
                        aria-label="Remove notification"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Footer with View All Link */}
            <div className="notif-dropdown-footer">
              <button
                type="button"
                className="notif-view-all-link"
                onClick={() => {
                  setIsOpen(false);
                  navigate('/notifications');
                }}
              >
                View all notifications ({notifications.length})
              </button>
            </div>
          </div>
        </>,
        document.body
      )
    : null;

  return (
    <div className="notif-bell-container">
      <button
        ref={bellRef}
        type="button"
        onClick={handleToggle}
        className={`notif-bell-btn ${isOpen ? 'active' : ''}`}
        aria-label={`Notifications, ${unreadCount} unread`}
        aria-expanded={isOpen}
      >
        <span className="notif-icon-wrap">
          <Bell size={16} strokeWidth={2} />
          {unreadCount > 0 && (
            <span className="notif-badge" title={`${unreadCount} unread notifications`}>
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </span>
      </button>

      {panelPortal}
    </div>
  );
};

export default NotificationBell;
