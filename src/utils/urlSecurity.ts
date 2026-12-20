const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_RELATIVE_LOGO_RE = /^\/(?:api\/uploads\/[A-Za-z0-9-]+|api\/public\/logo\/[A-Za-z0-9-]+|src\/assets\/images\/[A-Za-z0-9._-]+|assets\/images\/[A-Za-z0-9._-]+)$/;

/**
 * Allows only safe image URLs: http/https, explicit safe raster data URIs (no SVG),
 * or allowlisted app-relative upload/logo paths. Blocks javascript:, data:text/html,
 * data:image/svg+xml, and arbitrary relative paths.
 */
export function sanitizeLogoUrl(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2_800_000) return '';

  if (SAFE_DATA_IMAGE_RE.test(trimmed)) {
    return trimmed;
  }
  if (SAFE_RELATIVE_LOGO_RE.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

/**
 * Neutralizes spreadsheet formula injection (CSV/Excel cells starting with =, +, -, @, tab, or CR).
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const needsPrefix = /^[=+\-@\t\r]/.test(raw);
  const safe = needsPrefix ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Builds a UTF-8 BOM CSV string safe to open in Excel (Arabic compatible).
 */
export function buildSafeCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const headerLine = headers.map(sanitizeCsvCell).join(',');
  const dataLines = rows.map((row) => row.map(sanitizeCsvCell).join(','));
  return '\uFEFF' + [headerLine, ...dataLines].join('\r\n');
}
