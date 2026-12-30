import path from 'node:path';
import type { Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { AuthRequest } from '../../middleware/auth.ts';
import { PgRateLimitStore } from '../pgRateLimitStore.ts';
import { getClientIp, logSecurityEvent } from '../security.ts';
import { safeId } from '../validation.ts';

export const UPLOAD_ROOT = path.resolve(process.cwd(), 'storage', 'uploads');

export const sensitiveMutationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new PgRateLimitStore('sensitive:'),
  handler: (req, res) => {
    const authUser = (req as AuthRequest).authUser;
    void logSecurityEvent({
      workspaceId: authUser?.workspaceId ?? null,
      userId: authUser?.id ?? null,
      userName: authUser?.displayName || 'غير معروف',
      action: 'تجاوز حد الطلبات (429)',
      details: `تم حظر مؤقت لمسار حساس: ${req.method} ${req.path}`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });
    res.status(429).json({ error: 'تم تجاوز الحد المسموح به من الطلبات. يرجى الانتظار قليلاً.' });
  },
});

export function parseBody<T>(
  schema: { safeParse: (data: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ message: string }> } } },
  body: unknown,
  res: Response,
): T | null {
  const result = schema.safeParse(body);
  if (result.success) {
    return result.data;
  }
  const msg = ('error' in result && result.error.issues[0]?.message) || 'البيانات المدخلة غير صالحة.';
  res.status(400).json({ error: `بيانات غير صالحة: ${msg}` });
  return null;
}

export function parseParamId(raw: unknown, res: Response): string | null {
  const result = safeId.safeParse(raw);
  if (!result.success) {
    res.status(400).json({ error: 'معرّف غير صالح.' });
    return null;
  }
  return result.data;
}
