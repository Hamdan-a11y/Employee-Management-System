/**
 * Parses a raw User-Agent string into a human-friendly device/client label and category.
 * Handles desktop browsers, mobile devices, and non-browser/API script clients (e.g. Node.js, curl, axios).
 */
export function parseUserAgent(rawUa) {
  if (!rawUa || typeof rawUa !== 'string' || !rawUa.trim()) {
    return {
      label: 'Unknown device',
      browser: 'Unknown',
      os: 'Unknown',
      deviceType: 'desktop',
      isScriptClient: false,
      groupKey: null,
    };
  }

  const ua = rawUa.trim();
  const lower = ua.toLowerCase();

  // 1. Detect non-browser / API / script clients first
  const scriptMatchers = [
    { test: (s) => s === 'node' || s.startsWith('node/') || s.includes('node.js') || s.includes('undici'), label: 'Node.js client', key: 'node' },
    { test: (s) => s.includes('axios'), label: 'Axios HTTP client', key: 'axios' },
    { test: (s) => s.includes('node-fetch') || s.includes('got/'), label: 'Node.js HTTP client', key: 'node-http' },
    { test: (s) => s.includes('curl/'), label: 'curl CLI client', key: 'curl' },
    { test: (s) => s.includes('postmanruntime'), label: 'Postman client', key: 'postman' },
    { test: (s) => s.includes('insomnia'), label: 'Insomnia client', key: 'insomnia' },
    { test: (s) => s.includes('python-requests') || s.includes('httpx') || s.includes('urllib'), label: 'Python HTTP client', key: 'python' },
    { test: (s) => s.includes('go-http-client'), label: 'Go HTTP client', key: 'go' },
    { test: (s) => s.includes('wget'), label: 'Wget CLI client', key: 'wget' },
    { test: (s) => s.includes('playwright') || s.includes('puppeteer') || s.includes('headlesschrome'), label: 'Automated browser', key: 'headless' },
  ];

  for (const matcher of scriptMatchers) {
    if (matcher.test(lower)) {
      return {
        label: matcher.label,
        browser: matcher.label,
        os: 'CLI / API',
        deviceType: 'terminal',
        isScriptClient: true,
        groupKey: matcher.key,
      };
    }
  }

  // Fallback for short non-Mozilla strings (e.g. custom SDKs)
  if (!lower.includes('mozilla/') && !lower.includes('opera/') && ua.length < 40) {
    return {
      label: `${ua} client`,
      browser: ua,
      os: 'API',
      deviceType: 'terminal',
      isScriptClient: true,
      groupKey: lower,
    };
  }

  // 2. Detect OS
  let os = 'Unknown OS';
  let deviceType = 'desktop';

  if (/iphone/i.test(ua)) {
    os = 'iPhone';
    deviceType = 'mobile';
  } else if (/ipad/i.test(ua)) {
    os = 'iPad';
    deviceType = 'tablet';
  } else if (/android/i.test(ua)) {
    os = 'Android';
    deviceType = /mobile/i.test(ua) ? 'mobile' : 'tablet';
  } else if (/windows nt 10\.0|windows nt 11\.0|win64|wow64|windows/i.test(ua)) {
    os = 'Windows';
  } else if (/macintosh|mac os x/i.test(ua)) {
    os = 'macOS';
  } else if (/cros/i.test(ua)) {
    os = 'ChromeOS';
  } else if (/linux/i.test(ua)) {
    os = 'Linux';
  }

  // 3. Detect Browser & version (order matters: Edge/Opera/Brave before Chrome before Safari)
  let browser = 'Browser';
  let version = '';
  const matchVer = (regex) => {
    const m = ua.match(regex);
    return m && m[1] ? m[1] : '';
  };

  if (/edg\//i.test(ua) || /edge\//i.test(ua) || /edga\//i.test(ua) || /edgios\//i.test(ua)) {
    browser = 'Edge';
    version = matchVer(/edg[a|ios]*\/(\d+)/i);
  } else if (/opr\//i.test(ua) || /opera/i.test(ua)) {
    browser = 'Opera';
    version = matchVer(/opr\/(\d+)/i);
  } else if (/brave/i.test(ua)) {
    browser = 'Brave';
  } else if (/firefox|fxios/i.test(ua)) {
    browser = 'Firefox';
    version = matchVer(/(?:firefox|fxios)\/(\d+)/i);
  } else if (/samsungbrowser/i.test(ua)) {
    browser = 'Samsung Internet';
    version = matchVer(/samsungbrowser\/(\d+)/i);
  } else if (/chrome|crios/i.test(ua)) {
    browser = 'Chrome';
    version = matchVer(/(?:chrome|crios)\/(\d+)/i);
  } else if (/safari/i.test(ua)) {
    browser = 'Safari';
    version = matchVer(/version\/(\d+)/i);
  }

  const label = os !== 'Unknown OS' ? `${browser} on ${os}` : browser;

  return {
    label,
    browser,
    version,
    os,
    deviceType,
    isScriptClient: false,
    groupKey: null,
  };
}
