import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from '../db/index.ts';
import { activityLogs } from '../db/schema.ts';
import { getCairoReadableTimestamp, getCairoTimestampString } from '../utils/dateTime.ts';

export type LogSeverity = 'info' | 'warning' | 'critical';

const suspiciousCounter = new Map<string, { count: number; firstSeen: number }>();
const SUSPICIOUS_WINDOW_MS = 10 * 60 * 1000;
const SUSPICIOUS_THRESHOLD = 5;

function redactSensitiveText(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\bcsz_[A-Za-z0-9_-]{16,}\b/g, 'csz_[REDACTED]')
    .replace(/(password|newPassword|passwordHash|token|secret|apiKey|authorization|cookie)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .slice(0, 500);
}

export function getClientIp(req: Request): string {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  return String(ip).slice(0, 64);
}

export async function sendSecurityAlert(params: {
  action: string;
  count: number;
  ipAddress: string;
  workspaceId?: number | null;
}): Promise<boolean> {
  const webhookUrl = process.env['SLACK_WEBHOOK_URL']?.trim();
  if (!webhookUrl) return false;

  let parsed: URL;
  try {
    parsed = new URL(webhookUrl);
  } catch {
    console.warn('[SECURITY ALERT] Invalid SLACK_WEBHOOK_URL format.');
    return false;
  }

  // Restrict strictly to official Slack HTTPS webhook endpoint to prevent SSRF
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'hooks.slack.com') {
    console.warn('[SECURITY ALERT] SLACK_WEBHOOK_URL must use https://hooks.slack.com/.');
    return false;
  }

  const safeAction = redactSensitiveText(params.action).slice(0, 120);
  const safeIp = redactSensitiveText(params.ipAddress).slice(0, 64);
  const safeWorkspace = params.workspaceId ? ` (ورشة #${params.workspaceId})` : '';
  const windowMinutes = Math.round(SUSPICIOUS_WINDOW_MS / 60000);
  const text = [
    `🚨 *تنبيه أمني — Car Service Zone*`,
    `• الحدث: ${safeAction}${safeWorkspace}`,
    `• التكرار: ${params.count} مرات خلال ${windowMinutes} دقائق`,
    `• عنوان IP: ${safeIp}`,
    `• الوقت: ${getCairoReadableTimestamp()}`,
  ].join('\n');

  try {
    const response = await fetch(parsed.href, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      console.warn(`[SECURITY ALERT] Webhook delivery failed with status ${response.status}.`);
      return false;
    }
    return true;
  } catch {
    console.warn('[SECURITY ALERT] Failed to deliver Slack security alert.');
    return false;
  }
}

export async function logSecurityEvent(params: {
  workspaceId?: number | null;
  userId?: number | null;
  userName: string;
  action: string;
  details: string;
  severity?: LogSeverity;
  ipAddress?: string;
}): Promise<void> {
  try {
    const severity = params.severity ?? 'info';
    const ip = params.ipAddress ?? 'unknown';

    if (severity === 'warning' || severity === 'critical') {
      const now = Date.now();
      const key = `${ip}:${params.action}`;
      const existing = suspiciousCounter.get(key);
      if (!existing || now - existing.firstSeen > SUSPICIOUS_WINDOW_MS) {
        suspiciousCounter.set(key, { count: 1, firstSeen: now });
      } else {
        existing.count += 1;
        if (existing.count === SUSPICIOUS_THRESHOLD) {
          console.warn(
            `[SECURITY ALERT] Repeated suspicious event (${existing.count}x): action=${params.action} ip=${ip}`,
          );
          void sendSecurityAlert({
            action: params.action,
            count: existing.count,
            ipAddress: ip,
            workspaceId: params.workspaceId ?? null,
          });
        }
      }
      // Prevent unbounded memory growth
      if (suspiciousCounter.size > 2000) {
        for (const [k, v] of suspiciousCounter.entries()) {
          if (now - v.firstSeen > SUSPICIOUS_WINDOW_MS) suspiciousCounter.delete(k);
        }
      }
    }

    await db.insert(activityLogs).values({
      id: `log-${crypto.randomUUID()}`,
      workspaceId: params.workspaceId ?? null,
      userId: params.userId ?? null,
      userName: redactSensitiveText(params.userName).slice(0, 120),
      action: redactSensitiveText(params.action).slice(0, 120),
      details: redactSensitiveText(params.details),
      severity,
      ipAddress: ip,
      timestamp: getCairoTimestampString(),
    });
  } catch (err) {
    console.error('Failed to persist security audit log:', err instanceof Error ? err.message : 'unknown error');
  }
}

export function buildAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  const appUrl = process.env['APP_URL'];
  if (appUrl && appUrl !== 'MY_APP_URL') {
    try {
      origins.add(new URL(appUrl).origin);
    } catch {
      // ignore invalid placeholder
    }
  }
  const extra = process.env['ALLOWED_ORIGINS'];
  if (extra) {
    for (const part of extra.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      try {
        origins.add(new URL(trimmed).origin);
      } catch {
        // ignore invalid origin
      }
    }
  }
  // Always allow local dev origins outside production
  if (process.env['NODE_ENV'] !== 'production') {
    origins.add('http://localhost:3000');
    origins.add('http://127.0.0.1:3000');
    origins.add('http://localhost:5173');
    origins.add('http://127.0.0.1:5173');
  }
  return origins;
}

export function hasTrustedOrigin(req: Request, allowedOrigins: Set<string>): boolean {
  const rawOrigin = req.headers.origin;
  const rawReferer = req.headers.referer;
  let candidateOrigin = rawOrigin;
  if (!candidateOrigin && typeof rawReferer === 'string' && rawReferer.trim()) {
    try {
      candidateOrigin = new URL(rawReferer).origin;
    } catch {
      return false;
    }
  }
  if (!candidateOrigin) return false;

  const forwardedHost = req.headers['x-forwarded-host'];
  const rawHost =
    (typeof forwardedHost === 'string' ? forwardedHost.split(',')[0]?.trim() : undefined) ||
    req.get('host');

  let isSameHost = false;
  if (rawHost) {
    try {
      const parsedOrigin = new URL(candidateOrigin);
      if (process.env['NODE_ENV'] !== 'production' || parsedOrigin.protocol === 'https:') {
        isSameHost = parsedOrigin.host.toLowerCase() === rawHost.toLowerCase();
      }
    } catch {
      isSameHost = false;
    }
  }

  return isSameHost || allowedOrigins.has(candidateOrigin);
}

/**
 * Defense-in-depth Origin/CSRF guard on state-changing API requests.
 * Rejects cross-origin browser mutations from untrusted origins and requires
 * custom header verification on cookie-authenticated mutations.
 */
export function enforceSameOriginForMutations(allowedOrigins: Set<string>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }

    const origin = req.headers.origin;
    const hasBearerAuth = Boolean(req.headers.authorization?.startsWith('Bearer '));
    const hasSessionCookie = typeof req.headers.cookie === 'string' && req.headers.cookie.includes('csz_session=');
    const hasXRequestedWith = req.headers['x-requested-with'] === 'XMLHttpRequest';

    if (hasSessionCookie && !hasBearerAuth) {
      const originValid = hasTrustedOrigin(req, allowedOrigins);
      if (!originValid && !hasXRequestedWith) {
        void logSecurityEvent({
          userName: 'غير معروف',
          action: 'رفض طلب خارجي (CSRF)',
          details: `تم رفض طلب ${req.method} ${req.path} بالكوكي دون مصدر موثوق أو ترويسة التحقق`,
          severity: 'warning',
          ipAddress: getClientIp(req),
        });
        res.status(403).json({ error: 'تم رفض الطلب: فشل التحقق من مصدر الجلسة.' });
        return;
      }
      if (origin && !hasTrustedOrigin(req, allowedOrigins)) {
        void logSecurityEvent({
          userName: 'غير معروف',
          action: 'رفض طلب خارجي (CSRF)',
          details: `تم رفض طلب ${req.method} ${req.path} من مصدر غير مصرح به`,
          severity: 'warning',
          ipAddress: getClientIp(req),
        });
        res.status(403).json({ error: 'تم رفض الطلب: مصدر غير مصرح به.' });
        return;
      }
      next();
      return;
    }

    if (!origin) {
      // Non-browser API clients / same-origin fetch without Origin header still require Bearer JWT
      next();
      return;
    }

    if (hasTrustedOrigin(req, allowedOrigins)) {
      next();
      return;
    }

    void logSecurityEvent({
      userName: 'غير معروف',
      action: 'رفض طلب خارجي (CSRF)',
      details: `تم رفض طلب ${req.method} ${req.path} من مصدر غير مصرح به`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });
    res.status(403).json({ error: 'تم رفض الطلب: مصدر غير مصرح به.' });
  };
}

export function sanitizeHttpError(error: unknown, fallback = 'حدث خطأ غير متوقع في الخادم. يرجى المحاولة لاحقاً.'): string {
  if (error instanceof Error && error.message && /^[\u0600-\u06FF0-9\s.,:()/\-_]+$/.test(error.message)) {
    return error.message;
  }
  return fallback;
}
