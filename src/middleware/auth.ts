import type { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { getOrCreateAuthenticatedUser, type AuthenticatedUser } from '../db/queries.ts';
import type { AppUserRole } from '../server/validation.ts';
import { getClientIp, logSecurityEvent } from '../server/security.ts';

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
}

// Per-IP temporary lockout after repeated failed auth attempts (returns HTTP 429)
const failedAuthTracker = new Map<string, { count: number; firstAttempt: number; lockedUntil: number }>();
const MAX_FAILED_AUTH = 20;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_LOCK_MS = 15 * 60 * 1000;

function isAuthLocked(ip: string): boolean {
  const entry = failedAuthTracker.get(ip);
  if (!entry) return false;
  const now = Date.now();
  if (entry.lockedUntil > now) return true;
  if (now - entry.firstAttempt > AUTH_WINDOW_MS) {
    failedAuthTracker.delete(ip);
    return false;
  }
  return false;
}

function recordFailedAuth(ip: string): void {
  const now = Date.now();
  const entry = failedAuthTracker.get(ip);
  if (!entry || now - entry.firstAttempt > AUTH_WINDOW_MS) {
    failedAuthTracker.set(ip, { count: 1, firstAttempt: now, lockedUntil: 0 });
  } else {
    entry.count += 1;
    if (entry.count >= MAX_FAILED_AUTH) {
      entry.lockedUntil = now + AUTH_LOCK_MS;
    }
  }
  if (failedAuthTracker.size > 5000) {
    for (const [k, v] of failedAuthTracker.entries()) {
      if (now - v.firstAttempt > AUTH_WINDOW_MS && v.lockedUntil < now) {
        failedAuthTracker.delete(k);
      }
    }
  }
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const ip = getClientIp(req);
  if (isAuthLocked(ip)) {
    res.status(429).json({ error: 'تم حظر المحاولات مؤقتاً بسبب تكرار محاولات الدخول غير الصالحة. يرجى الانتظار 15 دقيقة.' });
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length > 8192) {
    recordFailedAuth(ip);
    res.status(401).json({ error: 'بيانات تسجيل الدخول غير صالحة أو منتهية الصلاحية.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    failedAuthTracker.delete(ip);
    const email = decoded.email ?? '';
    const displayName = decoded.name || (email ? email.split('@')[0] : 'مستخدم');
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
    recordFailedAuth(ip);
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
