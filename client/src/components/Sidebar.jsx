import { useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import api from '../services/api';
import {
  LayoutDashboard,
  Users,
  Building2,
  LogOut,
  Menu,
  X,
  Briefcase,
  History,
  Archive,
  Clock,
  Calendar,
  TrendingUp,
  DollarSign,
  FileText,
  CalendarDays,
  MapPin,
  CalendarRange,
  Sliders,
  Sun,
  Timer,
  Cpu,
  BarChart3,
  Lock,
  ShieldAlert,
  Laptop,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import NotificationBell from './NotificationBell';
import './Sidebar.css';

// Preserve sidebar scroll position & desktop collapsed state across route transitions
let savedSidebarScrollTop = 0;
let savedDesktopCollapsed = false;

const Sidebar = () => {
  const { user, logout, can, isAdmin: authIsAdmin, isEmployee: authIsEmployee } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isDesktopCollapsed, setIsDesktopCollapsed] = useState(savedDesktopCollapsed);
  const [closedGroups, setClosedGroups] = useState({});
  const navContainerRef = useRef(null);

  const toggleDesktopSidebar = () => {
    setIsDesktopCollapsed((prev) => {
      const next = !prev;
      savedDesktopCollapsed = next;
      return next;
    });
  };

  useLayoutEffect(() => {
    if (navContainerRef.current) {
      navContainerRef.current.scrollTop = savedSidebarScrollTop;
    }
  }, [location.pathname]);

  const isAdmin = authIsAdmin !== undefined ? authIsAdmin : user?.role === 'admin';
  const [failedJobsCount, setFailedJobsCount] = useState(0);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    api.get('/jobs/definitions')
      .then((res) => {
        if (active) setFailedJobsCount(Number(res.data?.failedLast24h || 0));
      })
      .catch(() => {});
    return () => { active = false; };
  }, [isAdmin, location.pathname]);
  const isEmployee = authIsEmployee !== undefined ? authIsEmployee : user?.role === 'employee';
  const isHR = user?.role === 'hr_manager';
  const isDeptManager = user?.role === 'department_manager';

  const getRoleBadge = (role) => {
    switch (role) {
      case 'admin':
        return { label: 'Admin', className: 'role-admin' };
      case 'hr_manager':
        return { label: 'HR Manager', className: 'role-hr' };
      case 'department_manager':
        return { label: 'Dept Manager', className: 'role-manager' };
      default:
        return { label: 'Employee', className: 'role-employee' };
    }
  };
  const roleBadge = getRoleBadge(user?.role);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isMobileOpen) {
        setIsMobileOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMobileOpen]);

  useEffect(() => {
    if (isMobileOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobileOpen]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navGroups = useMemo(() => {
    const hasPerm = (perm) => {
      if (typeof can === 'function') return can(perm);
      if (user?.role === 'admin') return true;
      return Array.isArray(user?.permissions) && user.permissions.includes(perm);
    };
    const groups = [];

    // Overview
    groups.push({
      id: 'overview',
      label: 'Overview',
      items: [{ to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard }],
    });

    // People
    const peopleItems = [];
    if (!isEmployee && (isAdmin || hasPerm('department.view'))) {
      peopleItems.push({ to: '/departments', label: 'Departments', icon: Building2 });
    }
    if (!isEmployee && (isAdmin || isHR || isDeptManager)) {
      peopleItems.push({ to: '/workforce', label: 'Workforce Planning', icon: TrendingUp });
    }
    if (!isEmployee && (isAdmin || isHR || isDeptManager || hasPerm('employee.view'))) {
      peopleItems.push({ to: '/employees', label: 'Employees', icon: Users });
    }
    if (isEmployee) {
      peopleItems.push({
        to: user?.employee_id ? `/employees/${user.employee_id}` : '/employees/me',
        label: 'My Profile',
        icon: Briefcase,
      });
    }
    if (peopleItems.length > 0) {
      groups.push({ id: 'people', label: 'People', items: peopleItems });
    }

    // Time & Attendance
    const timeItems = [
      { to: '/attendance', label: 'Attendance', icon: Clock },
      { to: '/analytics', label: 'Attendance Analytics', icon: BarChart3 },
      { to: '/shifts', label: 'Shifts', icon: CalendarDays },
      { to: '/overtime', label: 'Overtime', icon: Timer },
      { to: '/offices', label: 'Offices & Map', icon: MapPin },
      { to: '/leaves', label: 'Leaves', icon: Calendar },
      { to: '/holidays', label: 'Holidays', icon: Sun },
    ];
    if (isAdmin || isHR || isDeptManager) {
      timeItems.push({ to: '/team-calendar', label: 'Team Calendar', icon: CalendarRange });
    }
    if (isAdmin || isHR) {
      timeItems.push({ to: '/working-week', label: 'Working Week', icon: Sliders });
    }
    groups.push({ id: 'time', label: 'Time', items: timeItems });

    // Money
    const moneyItems = [];
    if (isAdmin || isHR) {
      moneyItems.push({ to: '/payroll', label: 'Payroll', icon: DollarSign });
      moneyItems.push({ to: '/monthly-closing', label: 'Monthly Closing', icon: Lock });
    }
    moneyItems.push({ to: '/my-payslips', label: 'My Payslips', icon: FileText });
    groups.push({ id: 'money', label: 'Money', items: moneyItems });

    // System
    const systemItems = [];
    if (isAdmin) {
      systemItems.push({ to: '/admin/jobs', label: 'Background Jobs', icon: Cpu, badge: failedJobsCount });
      systemItems.push({ to: '/employees/deleted', label: 'Deleted Archive', icon: Archive });
    }
    if (isAdmin || (isHR && hasPerm('audit.view'))) {
      systemItems.push({ to: '/audit-logs', label: 'Audit Log', icon: History });
    }
    if (systemItems.length > 0) {
      groups.push({ id: 'system', label: 'System', items: systemItems });
    }

    // Security
    const securityItems = [{ to: '/sessions', label: 'Sessions', icon: Laptop }];
    if (isAdmin) {
      securityItems.push({ to: '/security-events', label: 'Events', icon: ShieldAlert });
    }
    groups.push({ id: 'security', label: 'Security', items: securityItems });

    return groups;
  }, [can, isEmployee, isAdmin, isHR, isDeptManager, user, failedJobsCount]);

  const activeGroupId = useMemo(() => {
    for (const group of navGroups) {
      if (group.items.some((item) => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`))) {
        return group.id;
      }
    }
    return null;
  }, [navGroups, location.pathname]);

  const toggleGroup = (groupId) => {
    if (groupId === activeGroupId) return; // Keep active group open
    setClosedGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  };

  return (
    <>
      {/* Mobile Top Header */}
      <header className="sidebar-mobile-header">
        <NavLink to="/dashboard" className="sidebar-mobile-brand" title="Employee Management System">
          <div className="sidebar-brand-mark" aria-hidden="true">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="2.5" y="6.5" width="19" height="14" rx="2.5" />
              <path d="M8 6.5V4C8 3.45 8.45 3 9 3H15C15.55 3 16 3.45 16 4V6.5" />
              <path d="M2.5 11.5C6.5 13.5 17.5 13.5 21.5 11.5" />
              <circle cx="12" cy="13.2" r="1" fill="currentColor" stroke="none" />
            </svg>
          </div>
          <span className="sidebar-mobile-brand-title">EMS Workspace</span>
        </NavLink>

        <div className="sidebar-mobile-right">
          <NotificationBell />
          <button
            type="button"
            onClick={() => setIsMobileOpen((prev) => !prev)}
            className="sidebar-mobile-toggle"
            aria-label={isMobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={isMobileOpen}
          >
            {isMobileOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </header>

      {/* Backdrop for Mobile Drawer */}
      {isMobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setIsMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Main Sidebar Navigation */}
      <aside
        className={`sidebar-aside ${isMobileOpen ? 'mobile-open' : ''} ${
          isDesktopCollapsed ? 'desktop-collapsed' : ''
        }`}
        aria-label="Sidebar navigation"
      >
        {/* Brand Header */}
        <div className="sidebar-brand-header">
          <NavLink to="/dashboard" className="sidebar-brand-link" title="Employee Management System">
            <div className="sidebar-brand-mark" aria-hidden="true">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="2.5" y="6.5" width="19" height="14" rx="2.5" />
                <path d="M8 6.5V4C8 3.45 8.45 3 9 3H15C15.55 3 16 3.45 16 4V6.5" />
                <path d="M2.5 11.5C6.5 13.5 17.5 13.5 21.5 11.5" />
                <circle cx="12" cy="13.2" r="1" fill="currentColor" stroke="none" />
              </svg>
            </div>
            <div className="sidebar-brand-copy">
              <span className="sidebar-brand-name">EMS</span>
              <span className="sidebar-brand-desc">Workspace</span>
            </div>
          </NavLink>

          <div className="sidebar-brand-actions">
            {!isDesktopCollapsed && <NotificationBell />}
            <button
              type="button"
              onClick={toggleDesktopSidebar}
              className="sidebar-desktop-close"
              aria-label={isDesktopCollapsed ? 'Open sidebar' : 'Close sidebar'}
              title={isDesktopCollapsed ? 'Open sidebar' : 'Close sidebar'}
            >
              {isDesktopCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={16} />}
            </button>
            <button
              type="button"
              onClick={() => setIsMobileOpen(false)}
              className="sidebar-drawer-close"
              aria-label="Close navigation"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Navigation Modules */}
        <div
          ref={navContainerRef}
          className="sidebar-nav-container"
          onScroll={(e) => {
            savedSidebarScrollTop = e.currentTarget.scrollTop;
          }}
        >
          <nav className="sidebar-nav" aria-label="Main navigation">
            {navGroups.map((group) => {
              const isActiveGroup = activeGroupId === group.id;
              const isGroupOpen = isDesktopCollapsed || isActiveGroup || !closedGroups[group.id];
              const groupListId = `sidebar-group-${group.id}`;

              return (
                <div key={group.id} className="sidebar-group">
                  <button
                    type="button"
                    className="sidebar-group-toggle"
                    aria-expanded={isGroupOpen}
                    aria-controls={groupListId}
                    onClick={() => toggleGroup(group.id)}
                    disabled={isActiveGroup}
                  >
                    <span className="sidebar-group-label">{group.label}</span>
                    {!isActiveGroup && (
                      <span className="sidebar-group-chevron" aria-hidden="true">
                        {isGroupOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </span>
                    )}
                  </button>

                  {isGroupOpen && (
                    <div id={groupListId} className="sidebar-group-items">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        return (
                          <NavLink
                            key={item.to}
                            to={item.to}
                            title={isDesktopCollapsed ? item.label : undefined}
                            className={({ isActive }) =>
                              isActive ? 'sidebar-nav-link active' : 'sidebar-nav-link'
                            }
                            onClick={() => setIsMobileOpen(false)}
                          >
                            <Icon size={18} className="sidebar-nav-icon" />
                            <span className="sidebar-nav-label">{item.label}</span>
                            {item.badge > 0 && (
                              <span className="sidebar-nav-badge" title={`${item.badge} failed job run(s) in last 24h`}>
                                {item.badge}
                              </span>
                            )}
                          </NavLink>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        {/* User Profile & Sign Out Footer */}
        <div className="sidebar-footer">
          <div className="sidebar-user-card">
            <div className="sidebar-avatar" aria-hidden="true">
              {user?.avatar_url ? (
                <img src={user.avatar_url} alt="" className="sidebar-avatar-img" />
              ) : (
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
                  <circle cx="12" cy="7" r="4" />
                </svg>
              )}
            </div>
            <div className="sidebar-user-details">
              <div className="sidebar-user-name" title={user?.name || 'User'}>
                {user?.name || 'User'}
              </div>
              <span className="sidebar-user-email" title={user?.email || ''}>
                {user?.email || ''}
              </span>
              <span className="sr-only">{roleBadge.label}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="sidebar-logout-btn"
            title="Sign out of your account"
          >
            <LogOut size={14} strokeWidth={2} />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>
    </>
  );
};

export default Sidebar;
