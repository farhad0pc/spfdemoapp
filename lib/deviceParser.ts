export type ParsedDeviceType = 'Desktop' | 'Mobile' | 'Tablet' | 'Unknown';

export interface ParsedDeviceInfo {
  device_type: ParsedDeviceType;
  os: string;
  browser: string;
  device_label: string;
}

/**
 * Zero-dependency User-Agent parser that extracts structured device_type, OS,
 * browser, and a concise device_label for database-only audit telemetry.
 */
export function parseUserAgent(userAgent?: string | null): ParsedDeviceInfo {
  const ua = (userAgent || '').trim();
  if (!ua || ua.toLowerCase() === 'unknown' || ua.toLowerCase() === 'server') {
    return {
      device_type: 'Unknown',
      os: 'Unknown',
      browser: 'Other',
      device_label: 'Unknown Device',
    };
  }

  // 1. OS Detection
  let os = 'Unknown';
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && /Mobile\//i.test(ua))) {
    os = 'iPadOS';
  } else if (/iPhone|iPod/i.test(ua)) {
    os = 'iOS';
  } else if (/Android/i.test(ua)) {
    os = 'Android';
  } else if (/Windows/i.test(ua)) {
    os = 'Windows';
  } else if (/CrOS/i.test(ua)) {
    os = 'ChromeOS';
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    os = 'macOS';
  } else if (/Linux|X11/i.test(ua)) {
    os = 'Linux';
  }

  // 2. Device Type Detection
  let device_type: ParsedDeviceType = 'Unknown';
  if (
    os === 'iPadOS' ||
    /Tablet|PlayBook|Kindle|Silk\//i.test(ua) ||
    (os === 'Android' && !/Mobile/i.test(ua))
  ) {
    device_type = 'Tablet';
  } else if (
    os === 'iOS' ||
    /Mobile|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) ||
    os === 'Android'
  ) {
    device_type = 'Mobile';
  } else if (
    os === 'macOS' ||
    os === 'Windows' ||
    os === 'Linux' ||
    os === 'ChromeOS'
  ) {
    device_type = 'Desktop';
  }

  // 3. Browser Detection
  let browser = 'Other';
  if (/Edg\/|EdgA\/|EdgiOS\//i.test(ua)) {
    browser = 'Edge';
  } else if (/Firefox\/|FxiOS\//i.test(ua)) {
    browser = 'Firefox';
  } else if (/OPR\/|Opera/i.test(ua)) {
    browser = 'Other';
  } else if (/Chrome\/|CriOS\//i.test(ua)) {
    browser = 'Chrome';
  } else if (/Safari\//i.test(ua)) {
    browser = 'Safari';
  }

  const device_label =
    os === 'Unknown' && browser === 'Other'
      ? 'Unknown Device'
      : `${os} • ${browser} (${device_type})`;

  return {
    device_type,
    os,
    browser,
    device_label,
  };
}
