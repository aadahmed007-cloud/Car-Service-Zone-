import crypto from 'node:crypto';
import { Router } from 'express';
import { eq, isNotNull, sql } from 'drizzle-orm';
import { rateLimit } from 'express-rate-limit';
import { db } from '../db/index.ts';
import {
  cashBoxes,
  staffMembers,
  userSessions,
  users,
  workshopSettings,
  workspaces,
} from '../db/schema.ts';
import {
  clearFailedAuth,
  isAuthLocked,
  recordFailedAuth,
} from '../middleware/auth.ts';
import {
  clearSessionCookie,
  createUserSession,
  hashPassword,
  normalizeUsername,
  parseSessionCookieFromRequest,
  revokeUserSessionByToken,
  SESSION_TOKEN_PREFIX,
  setSessionCookie,
  verifyPassword,
} from './passwordAuth.ts';
import { PgRateLimitStore } from './pgRateLimitStore.ts';
import { getClientIp, logSecurityEvent, sanitizeHttpError } from './security.ts';
import { authLoginSchema, authOwnerResetSchema, authOwnerSetupSchema } from './validation.ts';

export const authRouter = Router();

const authAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new PgRateLimitStore('auth:'),
  handler: (req, res) => {
    void logSecurityEvent({
      userName: 'غير معروف',
      action: 'تجاوز حد محاولات الدخول (429)',
      details: `تم تجاوز حد محاولات الدخول على ${req.path}`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });
    res.status(429).json({ error: 'تم تجاوز عدد محاولات الدخول المسموح به. يرجى الانتظار 15 دقيقة.' });
  },
});

function verifySetupToken(provided: string | undefined): { ok: boolean; error?: string } {
  const configured = process.env['OWNER_SETUP_TOKEN']?.trim() || '';
  const isProd = process.env['NODE_ENV'] === 'production';

  if (!configured) {
    if (isProd) {
      return {
        ok: false,
        error: 'إعداد المالك الأولي معطّل في الإنتاج حتى يتم ضبط OWNER_SETUP_TOKEN على الخادم.',
      };
    }
    return { ok: true };
  }

  if (!provided) {
    return { ok: false, error: 'رمز الإعداد السري مطلوب لتفعيل حساب المالك.' };
  }

  const expectedBuf = Buffer.from(configured, 'utf8');
  const providedBuf = Buffer.from(provided.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return { ok: false, error: 'رمز الإعداد السري غير صحيح.' };
  }
  return { ok: true };
}

function verifyOwnerRecoveryToken(providedToken: string): boolean {
  const configured = (process.env['OWNER_SETUP_TOKEN'] ?? '').trim();
  if (configured.length < 24) {
    return false;
  }
  const expectedBuf = Buffer.from(configured, 'utf8');
  const providedBuf = Buffer.from(providedToken.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    crypto.timingSafeEqual(expectedBuf, expectedBuf);
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

// Public check indicating only whether the one-time owner username setup is still unclaimed
authRouter.get('/setup-status', async (_req, res) => {
  try {
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(isNotNull(users.passwordHash))
      .limit(1);
    const setupProtected = Boolean(process.env['OWNER_SETUP_TOKEN']?.trim() || process.env['NODE_ENV'] === 'production');
    res.json({ needsSetup: existing.length === 0, setupProtected });
  } catch {
    res.status(500).json({ error: 'تعذّر التحقق من حالة الإعداد حالياً.' });
  }
});

// One-time atomic setup: lets the workshop owner claim the first username + password when none exist yet.
// Protected by OWNER_SETUP_TOKEN in production and permanently locks itself once any account has a password hash.
authRouter.post('/setup', authAttemptLimiter, async (req, res) => {
  const ip = getClientIp(req);
  if (await isAuthLocked(ip)) {
    res.status(429).json({ error: 'تم حظر المحاولات مؤقتاً. يرجى الانتظار 15 دقيقة.' });
    return;
  }

  const parsed = authOwnerSetupSchema.safeParse(req.body);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message || 'البيانات المدخلة غير صالحة.';
    res.status(400).json({ error: msg });
    return;
  }

  const tokenCheck = verifySetupToken(parsed.data.setupToken);
  if (!tokenCheck.ok) {
    await recordFailedAuth(ip);
    await logSecurityEvent({
      userName: 'غير معروف',
      action: 'رفض إعداد المالك الأول',
      details: 'محاولة تنفيذ /api/auth/setup بدون رمز إعداد سري صالح',
      severity: 'critical',
      ipAddress: ip,
    });
    res.status(403).json({ error: tokenCheck.error || 'غير مصرح بتنفيذ الإعداد الأولي.' });
    return;
  }

  const normalizedUsername = normalizeUsername(parsed.data.username);
  const passwordHash = await hashPassword(parsed.data.password);

  try {
    const ownerUser = await db.transaction(async (tx) => {
      // Serialize concurrent setup requests using PostgreSQL advisory lock
      await tx.execute(sql`SELECT pg_advisory_xact_lock(948271654)`);

      const claimed = await tx
        .select({ id: users.id })
        .from(users)
        .where(isNotNull(users.passwordHash))
        .limit(1);
      if (claimed.length > 0) {
        return null;
      }

      // Bind credentials to the existing owner account if present (preserves all existing workshop data)
      const existingOwners = await tx
        .select()
        .from(users)
        .where(eq(users.role, 'owner'))
        .orderBy(users.id)
        .limit(1);

      if (existingOwners.length > 0) {
        const owner = existingOwners[0];
        const [updated] = await tx
          .update(users)
          .set({
            username: normalizedUsername,
            passwordHash,
            displayName: parsed.data.displayName || owner.displayName,
            lastLoginAt: new Date(),
          })
          .where(eq(users.id, owner.id))
          .returning();
        return updated;
      }

      // Empty database fallback: create initial workspace and owner account
      const [ws] = await tx.insert(workspaces).values({ name: 'Car Service Zone' }).returning();
      const displayName = parsed.data.displayName || 'مالك الورشة';
      const [created] = await tx
        .insert(users)
        .values({
          uid: `local-${crypto.randomUUID()}`,
          workspaceId: ws.id,
          email: '',
          username: normalizedUsername,
          passwordHash,
          displayName,
          role: 'owner',
          isActive: true,
          lastLoginAt: new Date(),
        })
        .returning();

      await tx.insert(workshopSettings).values({
        workspaceId: ws.id,
        name: 'Car Service Zone',
        tagline: 'مركز صيانة سيارات معتمد',
        phone: '',
        email: '',
        address: '',
        vatNumber: '',
        vatPercentage: 14,
        currency: 'ج.م',
        invoicePrefix: 'INV-2026-',
        workOrderPrefix: 'JC-2026-',
        footerNote: 'شكراً لتعاملكم معنا',
        logoUrl: '/assets/images/car_service_zone_logo_1784844176778.jpg',
      });

      await tx.insert(cashBoxes).values([
        { workspaceId: ws.id, id: 'cb-1', name: 'الخزينة الرئيسية', balance: 0 },
        { workspaceId: ws.id, id: 'cb-2', name: 'الحساب البنكي / شبكة', balance: 0 },
      ]);

      await tx.insert(staffMembers).values({
        workspaceId: ws.id,
        id: 'usr-owner',
        name: displayName,
        username: normalizedUsername,
        role: 'owner',
        phone: '',
        isActive: true,
      });

      return created;
    });

    if (!ownerUser) {
      res.status(403).json({ error: 'تم إعداد حساب المالك مسبقاً. يرجى تسجيل الدخول باسم المستخدم.' });
      return;
    }

    const session = await createUserSession(ownerUser.id);
    await clearFailedAuth(ip);
    await logSecurityEvent({
      workspaceId: ownerUser.workspaceId,
      userId: ownerUser.id,
      userName: ownerUser.displayName,
      action: 'إعداد حساب المالك الأول',
      details: `تم تفعيل الدخول باسم المستخدم (${ownerUser.username}) لأول مرة`,
      severity: 'info',
      ipAddress: ip,
    });

    setSessionCookie(req, res, session.token);
    res.status(201).json({
      user: {
        id: ownerUser.id,
        uid: ownerUser.uid,
        workspaceId: ownerUser.workspaceId,
        email: ownerUser.email,
        username: ownerUser.username ?? undefined,
        displayName: ownerUser.displayName,
        role: ownerUser.role,
        isActive: ownerUser.isActive,
      },
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

// Secure owner credential recovery always requiring OWNER_SETUP_TOKEN (>= 24 chars, timing-safe),
// rate limiting, and IP lockouts. Revokes all prior owner sessions and never touches non-owner accounts.
authRouter.post('/reset-owner', authAttemptLimiter, async (req, res) => {
  const ip = getClientIp(req);
  if (await isAuthLocked(ip)) {
    res.status(429).json({ error: 'تم حظر المحاولات مؤقتاً. يرجى الانتظار 15 دقيقة.' });
    return;
  }

  const parsed = authOwnerResetSchema.safeParse(req.body);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message || 'البيانات المدخلة غير صالحة.';
    res.status(400).json({ error: msg });
    return;
  }

  if (!verifyOwnerRecoveryToken(parsed.data.setupToken)) {
    await recordFailedAuth(ip);
    await logSecurityEvent({
      userName: 'غير معروف',
      action: 'رفض استعادة حساب المالك',
      details: 'محاولة إعادة تعيين كلمة مرور المالك برمز إعداد غير صحيح أو غير مهيأ',
      severity: 'warning',
      ipAddress: ip,
    });
    res.status(403).json({ error: 'غير مصرح لك بتنفيذ هذه العملية.' });
    return;
  }

  const normalizedUsername = normalizeUsername(parsed.data.username);
  const passwordHash = await hashPassword(parsed.data.newPassword);

  try {
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(948271654)`);

      const [matchedByUsername] = await tx
        .select()
        .from(users)
        .where(eq(users.username, normalizedUsername))
        .limit(1);

      if (matchedByUsername && matchedByUsername.role !== 'owner') {
        return { kind: 'username_conflict' as const };
      }

      let targetOwner = matchedByUsername;
      if (!targetOwner) {
        const [primaryOwner] = await tx
          .select()
          .from(users)
          .where(eq(users.role, 'owner'))
          .orderBy(users.id)
          .limit(1);
        targetOwner = primaryOwner;
      }

      if (!targetOwner) {
        return { kind: 'no_owner' as const };
      }
      if (!targetOwner.isActive) {
        return { kind: 'inactive' as const };
      }

      await tx.delete(userSessions).where(eq(userSessions.userId, targetOwner.id));

      const [updated] = await tx
        .update(users)
        .set({
          username: normalizedUsername,
          passwordHash,
          lastLoginAt: new Date(),
        })
        .where(eq(users.id, targetOwner.id))
        .returning();

      return { kind: 'ok' as const, owner: updated };
    });

    if (result.kind === 'username_conflict') {
      res.status(409).json({ error: 'اسم المستخدم هذا مستخدم لحساب موظف آخر بالفعل.' });
      return;
    }
    if (result.kind === 'no_owner') {
      res.status(404).json({ error: 'لا يوجد حساب مالك مسجل حالياً. استخدم الإعداد الأولي.' });
      return;
    }
    if (result.kind === 'inactive') {
      res.status(403).json({ error: 'حساب المالك موقوف حالياً.' });
      return;
    }

    const ownerUser = result.owner;
    const session = await createUserSession(ownerUser.id);
    await clearFailedAuth(ip);
    await clearFailedAuth(`user:${normalizedUsername}`);
    await logSecurityEvent({
      workspaceId: ownerUser.workspaceId,
      userId: ownerUser.id,
      userName: ownerUser.displayName,
      action: 'إعادة تعيين كلمة مرور المالك',
      details: `تمت استعادة وتحديث بيانات دخول المالك (${ownerUser.username}) باستخدام رمز الإعداد`,
      severity: 'warning',
      ipAddress: ip,
    });

    setSessionCookie(req, res, session.token);
    res.json({
      user: {
        id: ownerUser.id,
        uid: ownerUser.uid,
        workspaceId: ownerUser.workspaceId,
        email: ownerUser.email,
        username: ownerUser.username ?? undefined,
        displayName: ownerUser.displayName,
        role: ownerUser.role,
        isActive: ownerUser.isActive,
      },
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

// Username + password sign-in backed by scrypt verification and PostgreSQL opaque sessions
authRouter.post('/login', authAttemptLimiter, async (req, res) => {
  const ip = getClientIp(req);
  if (await isAuthLocked(ip)) {
    res.status(429).json({ error: 'تم حظر المحاولات مؤقتاً بسبب تكرار المحاولات الخاطئة. يرجى الانتظار 15 دقيقة.' });
    return;
  }

  const parsed = authLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    await recordFailedAuth(ip);
    res.status(400).json({ error: 'اسم المستخدم أو كلمة المرور غير صالحة.' });
    return;
  }

  const normalizedUsername = normalizeUsername(parsed.data.username);
  const accountLockKey = `user:${normalizedUsername}`;
  if (await isAuthLocked(accountLockKey)) {
    res.status(429).json({ error: 'تم حظر المحاولات مؤقتاً بسبب تكرار المحاولات الخاطئة. يرجى الانتظار 15 دقيقة.' });
    return;
  }

  try {
    const [account] = await db
      .select()
      .from(users)
      .where(eq(users.username, normalizedUsername))
      .limit(1);

    const passwordValid = await verifyPassword(parsed.data.password, account?.passwordHash);
    if (!account || !passwordValid) {
      await recordFailedAuth(ip);
      await recordFailedAuth(accountLockKey, 10);
      await logSecurityEvent({
        workspaceId: account?.workspaceId ?? null,
        userName: normalizedUsername,
        action: 'فشل تسجيل الدخول',
        details: 'محاولة دخول باسم مستخدم أو كلمة مرور غير صحيحة',
        severity: 'warning',
        ipAddress: ip,
      });
      res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
      return;
    }

    if (!account.isActive) {
      await logSecurityEvent({
        workspaceId: account.workspaceId,
        userId: account.id,
        userName: account.displayName,
        action: 'رفض حساب موقوف',
        details: `محاولة دخول لحساب موقوف (${account.username})`,
        severity: 'warning',
        ipAddress: ip,
      });
      res.status(403).json({ error: 'هذا الحساب موقوف حالياً. تواصل مع مالك الورشة.' });
      return;
    }

    await clearFailedAuth(ip);
    await clearFailedAuth(accountLockKey);
    await db
      .update(users)
      .set({ lastLoginAt: new Date() })
      .where(eq(users.id, account.id));

    const session = await createUserSession(account.id);

    await logSecurityEvent({
      workspaceId: account.workspaceId,
      userId: account.id,
      userName: account.displayName,
      action: 'تسجيل دخول ناجح',
      details: `تسجيل دخول باستخدام اسم المستخدم (${account.username})`,
      severity: 'info',
      ipAddress: ip,
    });

    setSessionCookie(req, res, session.token);
    res.json({
      user: {
        id: account.id,
        uid: account.uid,
        workspaceId: account.workspaceId,
        email: account.email,
        username: account.username ?? undefined,
        displayName: account.displayName,
        role: account.role,
        isActive: account.isActive,
      },
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

authRouter.post('/logout', async (req, res) => {
  const ip = getClientIp(req);
  try {
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
    const token = bearerToken || parseSessionCookieFromRequest(req) || '';
    if (token.startsWith(SESSION_TOKEN_PREFIX)) {
      await revokeUserSessionByToken(token);
      void logSecurityEvent({
        userName: 'مستخدم مسجل',
        action: 'تسجيل خروج',
        details: 'تم إنهاء جلسة الدخول وإلغاء الجلسة من قاعدة البيانات',
        severity: 'info',
        ipAddress: ip,
      });
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  } catch {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  }
});
