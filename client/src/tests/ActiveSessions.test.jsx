import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ActiveSessions from '../pages/ActiveSessions';
import api from '../services/api';
import * as AuthContext from '../context/AuthContext';
import * as NotificationContext from '../context/NotificationContext';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../services/api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
  setAccessToken: vi.fn(),
}));

const sampleSessions = [
  {
    id: 1,
    device_id: 'dev-win-1',
    ip: '192.168.1.10',
    location: 'Islamabad, Pakistan',
    deviceLabel: 'Chrome on Windows',
    deviceType: 'browser',
    user_agent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    created_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
    last_active_at: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
    expires_at: new Date(Date.now() + 6 * 86400 * 1000).toISOString(),
    is_current: true,
    isNewLocation: false,
  },
  {
    id: 2,
    device_id: 'dev-ios-2',
    ip: '203.0.113.42',
    location: 'Lahore, Pakistan',
    deviceLabel: 'Safari on iPhone',
    deviceType: 'mobile',
    user_agent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    created_at: new Date(Date.now() - 5 * 3600 * 1000).toISOString(),
    last_active_at: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
    expires_at: new Date(Date.now() + 5 * 86400 * 1000).toISOString(),
    is_current: false,
    isNewLocation: true,
  },
  {
    id: 3,
    device_id: 'dev-node-1',
    ip: '192.168.1.10',
    location: null,
    deviceLabel: 'API / Script client',
    deviceType: 'api',
    user_agent: 'node',
    created_at: new Date(Date.now() - 3600 * 1000).toISOString(),
    last_active_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    expires_at: new Date(Date.now() + 7 * 86400 * 1000).toISOString(),
    is_current: false,
    isNewLocation: false,
  },
  {
    id: 4,
    device_id: 'dev-node-2',
    ip: '192.168.1.10',
    location: null,
    deviceLabel: 'API / Script client',
    deviceType: 'api',
    user_agent: 'node',
    created_at: new Date(Date.now() - 7200 * 1000).toISOString(),
    last_active_at: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
    expires_at: new Date(Date.now() + 7 * 86400 * 1000).toISOString(),
    is_current: false,
    isNewLocation: false,
  },
];

describe('ActiveSessions Page', () => {
  const mockSuccess = vi.fn();
  const mockError = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '#sessions');

    vi.spyOn(AuthContext, 'useAuth').mockReturnValue({
      user: { id: 1, name: 'Admin User', email: 'admin@ems.local', role: 'admin' },
      logout: vi.fn(),
    });

    vi.spyOn(NotificationContext, 'useNotification').mockReturnValue({
      success: mockSuccess,
      error: mockError,
      notifications: [],
      unreadCount: 0,
      loadingNotifications: false,
      fetchNotifications: vi.fn(),
      markAsRead: vi.fn(),
      markAllAsRead: vi.fn(),
      deleteNotification: vi.fn(),
      clearRead: vi.fn(),
    });
  });

  it('renders summary, current device without revoke, parsed UAs, new location badge, and grouped script clients', async () => {
    api.get.mockResolvedValueOnce({ data: { sessions: sampleSessions } });

    render(
      <MemoryRouter>
        <ActiveSessions />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('4 active sessions · 1 this device')).toBeInTheDocument();
    });

    expect(screen.getByText('Chrome on Windows')).toBeInTheDocument();
    expect(screen.getByText('Islamabad, Pakistan')).toBeInTheDocument();
    expect(screen.getByText('Active 2 minutes ago')).toBeInTheDocument();
    expect(screen.getByText('Current session')).toBeInTheDocument();
    expect(screen.getByText('Safari on iPhone')).toBeInTheDocument();
    expect(screen.getByText('Lahore, Pakistan')).toBeInTheDocument();
    expect(screen.getByText('New location')).toBeInTheDocument();
    expect(screen.getByText('API / Script clients (2)')).toBeInTheDocument();

    // Current session should NOT have a revoke button or Details expander
    expect(screen.queryByRole('button', { name: /revoke chrome on windows/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /show details for chrome on windows/i })).not.toBeInTheDocument();
    // Other session has a descriptive revoke button
    expect(screen.getByRole('button', { name: /revoke safari on iphone session/i })).toBeInTheDocument();
  });

  it('reveals Device ID and raw User-Agent when Details is clicked on an other session', async () => {
    api.get.mockResolvedValueOnce({ data: { sessions: [sampleSessions[0], sampleSessions[1]] } });

    render(
      <MemoryRouter>
        <ActiveSessions />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Safari on iPhone')).toBeInTheDocument();
    });

    expect(screen.queryByText('dev-ios-2')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /show details for safari on iphone/i }));
    expect(screen.getByText('dev-ios-2')).toBeInTheDocument();
  });

  it('opens confirm dialog and revokes a single session on confirm', async () => {
    api.get.mockResolvedValueOnce({ data: { sessions: [sampleSessions[0], sampleSessions[1]] } });
    api.delete.mockResolvedValueOnce({ data: { message: 'Session revoked successfully.' } });

    render(
      <MemoryRouter>
        <ActiveSessions />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Safari on iPhone')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /revoke safari on iphone session/i }));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText('Sign out Safari on iPhone?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => {
      expect(api.delete).toHaveBeenCalledWith('/auth/sessions/2');
      expect(mockSuccess).toHaveBeenCalledWith('Signed out Safari on iPhone.');
    });
  });

  it('shows empty state when only current session is active', async () => {
    api.get.mockResolvedValueOnce({ data: { sessions: [sampleSessions[0]] } });

    render(
      <MemoryRouter>
        <ActiveSessions />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(
        screen.getByText("No other active sessions. You're only signed in here.")
      ).toBeInTheDocument();
    });
  });

  it('validates password rules and submits change password on Password tab', async () => {
    api.get.mockResolvedValueOnce({ data: { sessions: [sampleSessions[0], sampleSessions[1]] } });
    api.post.mockResolvedValueOnce({ data: { message: 'Password updated' } });

    render(
      <MemoryRouter>
        <ActiveSessions />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /password/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /password/i }));

    const submitBtn = screen.getByRole('button', { name: /update password/i });
    expect(submitBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Current password'), {
      target: { value: 'OldPass1!' },
    });
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'StrongPass1!' },
    });
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'Mismatch1!' },
    });

    expect(screen.getByText('Passwords do not match.')).toBeInTheDocument();
    expect(submitBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'StrongPass1!' },
    });

    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/auth/change-password', {
        currentPassword: 'OldPass1!',
        newPassword: 'StrongPass1!',
      });
      expect(mockSuccess).toHaveBeenCalledWith(
        'Password updated. 1 other device was signed out.'
      );
    });
  });
});
