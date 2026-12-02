const crypto = require('crypto');
const pool = require('../db');
const { notifyUser } = require('./notificationService');

const DEVICE_COOKIE_NAME = 'device_id';
const isProduction = process.env.NODE_ENV === 'production';

const ipLocationCache = new Map();

/**
 * Extracts normalized client IP from Express request.
 * Prefers x-forwarded-for (first entry), x-real-ip, x-vercel-forwarded-for, then req.ip.
 * Strips IPv6-mapped IPv4 prefix (::ffff:).
 */
function getClientIp(req) {
  if (!req) return null;
  const forwarded = req.headers?.['x-forwarded-for'] || req.headers?.['x-vercel-forwarded-for'];
  let ip = Array.isArray(forwarded)
    ? forwarded[0]
    : (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : null);

  if (!ip && typeof req.headers?.['x-real-ip'] === 'string') {
    ip = req.headers['x-real-ip'].trim();
  }

  ip = ip || req.ip || req.connection?.remoteAddress || req.socket?.remoteAddress || null;
  if (ip && ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  return ip ? String(ip).trim().slice(0, 45) : null;
}

function isPrivateIp(ip) {
  if (!ip) return true;
  const clean = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (clean === '::1' || clean === '127.0.0.1' || clean === 'localhost') return true;
  if (clean.startsWith('10.') || clean.startsWith('192.168.')) return true;
  if (clean.startsWith('172.')) {
    const second = parseInt(clean.split('.')[1], 10);
    if (second >= 16 && second <= 31) return true;
  }
  if (clean.toLowerCase().startsWith('fc') || clean.toLowerCase().startsWith('fd') || clean.toLowerCase().startsWith('fe80:')) {
    return true;
  }
  return false;
}

/**
 * Looks up City, Country from public IP using ipwho.is with a short timeout and in-memory cache.
 * Skips private/localhost IPs and returns null gracefully on failure.
 */
async function lookupIpLocation(ip) {
  if (!ip || isPrivateIp(ip)) return null;

  if (ipLocationCache.has(ip)) {
    return ipLocationCache.get(ip);
  }

  try {
    const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || data.success === false) return null;

    const parts = [data.city, data.country].filter(Boolean);
    const location = parts.length > 0 ? parts.join(', ').slice(0, 150) : null;

    if (ipLocationCache.size >= 500) {
      const firstKey = ipLocationCache.keys().next().value;
      ipLocationCache.delete(firstKey);
    }
    ipLocationCache.set(ip, location);
    return location;
  } catch {
    return null;
  }
}

/**
 * Classifies a User-Agent string into { deviceLabel, deviceType: 'browser' | 'mobile' | 'api' }.
 * Non-browser/script UAs are always labeled 'API / Script client' with deviceType 'api'.
 */
function classifyUserAgent(rawUa) {
  if (!rawUa || typeof rawUa !== 'string' || !rawUa.trim()) {
    return { deviceLabel: 'API / Script client', deviceType: 'api' };
  }

  const ua = rawUa.trim();
  const lower = ua.toLowerCase();

  const isScript =
    lower === 'node' ||
    lower.startsWith('node/') ||
    lower.includes('node.js') ||
    lower.includes('undici') ||
    lower.includes('axios') ||
    lower.includes('node-fetch') ||
    lower.includes('curl/') ||
    lower.includes('postmanruntime') ||
    lower.includes('insomnia') ||
    lower.includes('python-requests') ||
    lower.includes('httpx') ||
    lower.includes('go-http-client') ||
    lower.includes('wget') ||
    lower.includes('headlesschrome') ||
    lower.includes('playwright') ||
    lower.includes('puppeteer') ||
    (!lower.includes('mozilla/') && !lower.includes('opera/') && ua.length < 40);

  if (isScript) {
    return { deviceLabel: 'API / Script client', deviceType: 'api' };
  }

  let os = '';
  let deviceType = 'browser';

  if (/iphone/i.test(ua)) {
    os = 'iPhone';
    deviceType = 'mobile';
  } else if (/ipad/i.test(ua)) {
    os = 'iPad';
    deviceType = 'mobile';
  } else if (/android/i.test(ua)) {
    os = 'Android';
    deviceType = 'mobile';
  } else if (/windows/i.test(ua)) {
    os = 'Windows';
  } else if (/macintosh|mac os x/i.test(ua)) {
    os = 'macOS';
  } else if (/cros/i.test(ua)) {
    os = 'ChromeOS';
  } else if (/linux/i.test(ua)) {
    os = 'Linux';
  }

  let browser = 'Browser';
  if (/edg\//i.test(ua) || /edge\//i.test(ua)) browser = 'Edge';
  else if (/opr\//i.test(ua) || /opera/i.test(ua)) browser = 'Opera';
  else if (/brave/i.test(ua)) browser = 'Brave';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/safari/i.test(ua)) browser = 'Safari';

  const deviceLabel = os ? `${browser} on ${os}` : browser;
  return { deviceLabel, deviceType };
}

/**
 * Extracts IP range prefix (/24 for IPv4, /48 for IPv6) for new-location detection.
 */
function getIpRange(ip) {
  if (!ip) return 'unknown';
  let clean = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
    }
  }
  if (clean.includes(':')) {
    const parts = clean.split(':');
    return `${parts.slice(0, 3).join(':')}::/48`;
  }
  return clean;
}

/**
 * Reads or issues a random device_id cookie and returns { ip, userAgent, deviceId }.
 */
function getRequestMeta(req, res = null) {
  const ip = getClientIp(req);
  const rawUa = req?.headers?.['user-agent'] || null;
  const userAgent = rawUa ? String(rawUa).slice(0, 512) : null;

  let deviceId = req?.cookies?.[DEVICE_COOKIE_NAME] || req?.headers?.['x-device-id'] || null;
  if (!deviceId || typeof deviceId !== 'string' || deviceId.length > 64) {
    deviceId = crypto.randomUUID();
    if (res && typeof res.cookie === 'function') {
      res.cookie(DEVICE_COOKIE_NAME, deviceId, {
        httpOnly: true,
        secure: isProduction,
        sameSite: 'lax',
        path: '/',
        maxAge: 365 * 24 * 60 * 60 * 1000,
      });
    }
  }

  return { ip, userAgent, deviceId };
}

/**
 * Records a security event in security_events. Non-blocking on failure.
 */
async function logSecurityEvent({ type, userId = null, ip = null, details = null, req = null }) {
  try {
    const effectiveIp = ip || getClientIp(req);
    const effectiveUserId = userId ?? req?.user?.id ?? null;
    await pool.query(
      'INSERT INTO security_events (type, user_id, ip, details) VALUES (?, ?, ?, ?)',
      [type, effectiveUserId, effectiveIp, details ? String(details).slice(0, 2000) : null]
    );
  } catch (err) {
    console.error('[SecurityService Warning] Failed to write security event:', err.message);
  }
}

/**
 * Checks if this login comes from an unseen device_id or IP range for the user.
 * If the user has prior sessions and neither device_id nor IP range matches,
 * logs a `new_device` security event and notifies the user.
 */
async function checkAndNotifyNewDevice({ userId, ip, userAgent, deviceId }) {
  try {
    const [prior] = await pool.query(
      'SELECT device_id, ip FROM refresh_tokens WHERE user_id = ? ORDER BY id DESC LIMIT 50',
      [userId]
    );

    if (prior.length === 0) {
      return false; // First-ever recorded session
    }

    const currentRange = getIpRange(ip);
    const knownDevice = deviceId && prior.some((r) => r.device_id && r.device_id === deviceId);
    const knownIpRange = ip && prior.some((r) => r.ip && getIpRange(r.ip) === currentRange);

    if (!knownDevice || !knownIpRange) {
      const reason = !knownDevice && !knownIpRange
        ? 'new device and IP range'
        : !knownDevice
          ? 'new device'
          : 'new IP range';

      await logSecurityEvent({
        type: 'new_device',
        userId,
        ip,
        details: `Sign-in from ${reason} (device: ${deviceId || 'unknown'}, ua: ${userAgent || 'unknown'})`,
      });

      await notifyUser({
        userId,
        type: 'security',
        title: 'New Sign-In Detected',
        message: `A new sign-in to your account was detected from a ${reason} (IP: ${ip || 'unknown'}). If this wasn't you, revoke the session and change your password immediately.`,
      });

      return true;
    }

    return false;
  } catch (err) {
    console.error('[SecurityService Warning] New device check failed:', err.message);
    return false;
  }
}

module.exports = {
  DEVICE_COOKIE_NAME,
  getClientIp,
  isPrivateIp,
  lookupIpLocation,
  classifyUserAgent,
  getIpRange,
  getRequestMeta,
  logSecurityEvent,
  checkAndNotifyNewDevice,
};
