import type { Request, Response, NextFunction } from 'express';
import { eq, sql } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { authLockouts } from '../db/schema.ts';
import {
  findAuthenticatedUserByUid,
  getOrCreateAuthenticatedUser,
  type AuthenticatedUser,
} from '../db/queries.ts';
import type { AppUserRole } from '../server/validation.ts';
import { getClientIp, logSecurityEvent } from '../server/security.ts';
import {
  findAuthenticatedUserBySessionToken,
  parseSessionCookieFromRequest,
  SESSION_TOKEN_PREFIX,
} from '../server/passwordAuth.ts';

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
}

export function parseAllowedEmails(raw: string | undefined = process.env['ALLOWED_EMAILS']): Set<string> {
  const allowed = new Set<string>();
  if (!raw) return allowed;
  for (const part of raw.split(',')) {
    const normalized = part.trim().toLowerCase();
    if (normalized) {
      allowed.add(normalized);
    }
  }
  return allowed;
}

// Per-IP temporary lockout stored in PostgreSQL (shared across restarts & instances, returns HTTP 429)
const MAX_FAILED_AUTH = 20;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_LOCK_MS = 15 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

const lockoutCleanupTimer = setInterval(() => {
  void db
    .execute(sql`
      DELETE FROM auth_lockouts
      WHERE (locked_until IS NULL OR locked_until <= NOW())
        AND first_attempt_at <= NOW() - (${String(AUTH_WINDOW_MS)}::double precision * INTERVAL '1 millisecond')
    `)
    .catch((err) => {
      console.error('Failed to purge expired auth lockouts:', err instanceof Error ? err.message : 'unknown');
    });
}, CLEANUP_INTERVAL_MS);
if (typeof lockoutCleanupTimer.unref === 'function') {
  lockoutCleanupTimer.unref();
}

export async function isAuthLocked(ip: string): Promise<boolean> {
  try {
    const rows = await db
      .select({
        lockedUntil: authLockouts.lockedUntil,
        firstAttemptAt: authLockouts.firstAttemptAt,
      })
      .from(authLockouts)
      .where(eq(authLockouts.ip, ip))
      .limit(1);
    if (rows.length === 0) return false;
    const now = Date.now();
    const row = rows[0];
    if (row.lockedUntil && new Date(row.lockedUntil).getTime() > now) {
      return true;
    }
    if (now - new Date(row.firstAttemptAt).getTime() > AUTH_WINDOW_MS) {
      await db.delete(authLockouts).where(eq(authLockouts.ip, ip));
    }
    return false;
  } catch (err) {
    console.error('Auth lockout lookup failed:', err instanceof Error ? err.message : 'unknown');
    return false;
  }
}

export async function recordFailedAuth(ip: string, maxAttempts = MAX_FAILED_AUTH): Promise<void> {
  try {
    const windowMsText = String(AUTH_WINDOW_MS);
    const lockMsText = String(AUTH_LOCK_MS);
    await db.execute(sql`
      INSERT INTO auth_lockouts (ip, failed_count, first_attempt_at, locked_until)
      VALUES (${ip}, 1, NOW(), NULL)
      ON CONFLICT (ip) DO UPDATE SET
        failed_count = CASE
          WHEN auth_lockouts.first_attempt_at <= NOW() - (${windowMsText}::double precision * INTERVAL '1 millisecond') THEN 1
          ELSE auth_lockouts.failed_count + 1
        END,
        first_attempt_at = CASE
          WHEN auth_lockouts.first_attempt_at <= NOW() - (${windowMsText}::double precision * INTERVAL '1 millisecond') THEN NOW()
          ELSE auth_lockouts.first_attempt_at
        END,
        locked_until = CASE
          WHEN auth_lockouts.first_attempt_at <= NOW() - (${windowMsText}::double precision * INTERVAL '1 millisecond') THEN NULL
          WHEN auth_lockouts.failed_count + 1 >= ${maxAttempts} THEN NOW() + (${lockMsText}::double precision * INTERVAL '1 millisecond')
          ELSE auth_lockouts.locked_until
        END
    `);
  } catch (err) {
    console.error('Failed to record auth failure lockout:', err instanceof Error ? err.message : 'unknown');
  }
}

export async function clearFailedAuth(ip: string): Promise<void> {
  try {
    await db.delete(authLockouts).where(eq(authLockouts.ip, ip));
  } catch (err) {
    console.error('Failed to clear auth failure lockout:', err instanceof Error ? err.message : 'unknown');
  }
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const ip = getClientIp(req);
  if (await isAuthLocked(ip)) {
    res.status(429).json({ error: 'تم حظر المحاولات مؤقتاً بسبب تكرار محاولات الدخول غير الصالحة. يرجى الانتظار 15 دقيقة.' });
    return;
  }

  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';
  const cookieToken = parseSessionCookieFromRequest(req) || '';
  const token = bearerToken || cookieToken;

  if (!token) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
    return;
  }

  if (token.length > 8192) {
    await recordFailedAuth(ip);
    res.status(401).json({ error: 'بيانات تسجيل الدخول غير صالحة أو منتهية الصلاحية.' });
    return;
  }

  if (token.startsWith(SESSION_TOKEN_PREFIX)) {
    try {
      const sessionUser = await findAuthenticatedUserBySessionToken(token);
      if (!sessionUser) {
        await recordFailedAuth(ip);
        await logSecurityEvent({
          userName: 'غير معروف',
          action: 'فشل التحقق من الجلسة',
          details: `جلسة غير صالحة أو منتهية على المسار ${req.method} ${req.path}`,
          severity: 'warning',
          ipAddress: ip,
        });
        res.status(401).json({ error: 'انتهت جلسة الدخول. يرجى تسجيل الدخول مجدداً.' });
        return;
      }
      if (!sessionUser.isActive) {
        await logSecurityEvent({
          workspaceId: sessionUser.workspaceId,
          userId: sessionUser.id,
          userName: sessionUser.displayName,
          action: 'رفض حساب موقوف',
          details: 'محاولة وصول من حساب غير نشط',
          severity: 'warning',
          ipAddress: ip,
        });
        res.status(403).json({ error: 'هذا الحساب موقوف حالياً. تواصل مع مالك الورشة.' });
        return;
      }
      req.authUser = sessionUser;
      next();
      return;
    } catch (err) {
      console.error('Session verification failed:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ error: 'تعذّر التحقق من الجلسة حالياً.' });
      return;
    }
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token, true);
    const email = (decoded.email ?? '').trim();
    const normalizedEmail = email.toLowerCase();
    const displayName = decoded.name || (email ? email.split('@')[0] : 'مستخدم');

    const existingUser = await findAuthenticatedUserByUid(decoded.uid);
    if (!existingUser) {
      const allowedEmails = parseAllowedEmails();
      const isAllowed =
        Boolean(normalizedEmail) &&
        decoded.email_verified === true &&
        allowedEmails.has(normalizedEmail);

      if (!isAllowed) {
        await logSecurityEvent({
          userName: 'غير معروف',
          action: 'رفض تسجيل دخول غير مصرح',
          details: `تم رفض إنشاء حساب جديد غير مصرح به على المسار ${req.method} ${req.path}`,
          severity: 'warning',
          ipAddress: ip,
        });
        res.status(403).json({ error: 'غير مصرح لك بالدخول' });
        return;
      }
    }

    await clearFailedAuth(ip);
    const dbUser = await getOrCreateAuthenticatedUser(decoded.uid, email, displayName);

    if (!dbUser.isActive) {
      await logSecurityEvent({
        workspaceId: dbUser.workspaceId,
        userId: dbUser.id,
        userName: dbUser.displayName,
        action: 'رفض حساب موقوف',
        details: 'محاولة وصول من حساب غير نشط',
        severity: 'warning',
        ipAddress: ip,
      });
      res.status(403).json({ error: 'هذا الحساب موقوف حالياً. تواصل مع مالك الورشة.' });
      return;
    }

    req.authUser = dbUser;
    next();
  } catch (error) {
    await recordFailedAuth(ip);
    console.error('Auth verification failed:', error instanceof Error ? error.message : 'invalid token');
    await logSecurityEvent({
      userName: 'غير معروف',
      action: 'فشل التحقق من الجلسة',
      details: `فشل التحقق من توكن الدخول على المسار ${req.method} ${req.path}`,
      severity: 'warning',
      ipAddress: ip,
    });
    res.status(401).json({ error: 'بيانات تسجيل الدخول غير صالحة أو منتهية الصلاحية.' });
  }
};

export function requireRole(...allowedRoles: AppUserRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
      return;
    }
    if (!allowedRoles.includes(user.role)) {
      void logSecurityEvent({
        workspaceId: user.workspaceId,
        userId: user.id,
        userName: user.displayName,
        action: 'رفض صلاحية',
        details: `محاولة وصول غير مصرح به (${user.role}) إلى ${req.method} ${req.path}`,
        severity: 'warning',
        ipAddress: getClientIp(req),
      });
      res.status(403).json({ error: 'ليس لديك صلاحية تنفيذ هذا الإجراء.' });
      return;
    }
    next();
  };
}
