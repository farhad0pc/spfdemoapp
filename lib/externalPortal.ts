export interface ExternalPortalConfig {
  titleEn: string;
  titleTr: string;
  url: string;
  updatedAt?: string | null;
  isCustom?: boolean;
}

export const DEFAULT_EXTERNAL_PORTAL_CONFIG: ExternalPortalConfig = {
  titleEn: 'Executive Dossiers & Reports',
  titleTr: 'Yönetici Dosyaları ve Raporlar',
  url: 'https://caesar-web-app-script.vercel.app/',
  updatedAt: null,
  isCustom: false,
};

/**
 * Strictly validates that a destination URL parses cleanly and uses https:// ONLY,
 * neutralizing javascript:, data:, and insecure http: schemes.
 */
export function validateHttpsExternalUrl(
  rawUrl: string
): { valid: true; normalizedUrl: string } | { valid: false; reasonEn: string; reasonTr: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      reasonEn: 'Target URL is required.',
      reasonTr: 'Hedef URL alanı zorunludur.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      reasonEn: 'Invalid URL format. Please enter a valid https:// address.',
      reasonTr: 'Geçersiz URL formatı. Lütfen geçerli bir https:// adresi giriniz.',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      reasonEn: 'Only secure https:// URLs are permitted for external applications.',
      reasonTr: 'Harici uygulamalar için yalnızca güvenli https:// bağlantıları kabul edilir.',
    };
  }

  if (!parsed.hostname) {
    return {
      valid: false,
      reasonEn: 'Target URL must include a valid hostname.',
      reasonTr: 'Hedef URL geçerli bir alan adı içermelidir.',
    };
  }

  return { valid: true, normalizedUrl: parsed.toString() };
}

export function resolveExternalPortalTitle(
  config: ExternalPortalConfig | null | undefined,
  lang: 'tr' | 'en'
): string {
  const active = config || DEFAULT_EXTERNAL_PORTAL_CONFIG;
  if (lang === 'tr') {
    return (
      active.titleTr?.trim() || DEFAULT_EXTERNAL_PORTAL_CONFIG.titleTr
    );
  }
  return active.titleEn?.trim() || DEFAULT_EXTERNAL_PORTAL_CONFIG.titleEn;
}
