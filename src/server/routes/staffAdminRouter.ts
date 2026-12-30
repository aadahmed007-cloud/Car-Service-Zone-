import crypto from 'node:crypto';
import { Router } from 'express';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { staffMembers, users } from '../../db/schema.ts';
import { getPaginatedActivityLogs } from '../../db/queries.ts';
import { requireRole, type AuthRequest } from '../../middleware/auth.ts';
import {
  adminUserCreateSchema,
  adminUserUpdateSchema,
  appUserRoleUpdateSchema,
  staffCreateSchema,
  staffUpdateSchema,
} from '../validation.ts';
import { getClientIp, logSecurityEvent, sanitizeHttpError } from '../security.ts';
import {
  hashPassword,
  normalizeUsername,
  revokeAllUserSessions,
} from '../passwordAuth.ts';
import { parseBody, parseParamId } from './routeHelpers.ts';

export const staffAdminRouter = Router();

// ---- STAFF / TECHNICIANS (OWNER ONLY) ----
staffAdminRouter.post('/staff', requireRole('owner'), async (req: AuthRequest, res) => {
  const input = parseBody(staffCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const newStaff = {
      workspaceId: user.workspaceId,
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      name: input.name,
      username: input.username,
      role: input.role,
      phone: input.phone,
      avatar: null,
      isActive: input.isActive,
    };
    await db.insert(staffMembers).values(newStaff);
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'إضافة موظف',
      details: `إضافة الموظف ${newStaff.name} (${newStaff.id}) بدور ${newStaff.role}`,
      severity: 'info',
      ipAddress: getClientIp(req),
    });
    const { workspaceId: _w, ...out } = newStaff;
    res.status(201).json({ user: { ...out, avatar: undefined } });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

staffAdminRouter.put('/staff/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const input = parseBody(staffUpdateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const [existing] = await db
      .select()
      .from(staffMembers)
      .where(and(eq(staffMembers.workspaceId, user.workspaceId), eq(staffMembers.id, id)))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'الموظف غير موجود.' });
      return;
    }
    const [updated] = await db
      .update(staffMembers)
      .set({
        name: input.name ?? existing.name,
        username: input.username ?? existing.username,
        role: input.role ?? existing.role,
        phone: input.phone ?? existing.phone,
        isActive: input.isActive ?? existing.isActive,
      })
      .where(and(eq(staffMembers.workspaceId, user.workspaceId), eq(staffMembers.id, id)))
      .returning();
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تعديل بيانات موظف',
      details: `تعديل بيانات الموظف ${updated.name} (${updated.id}) - الدور: ${updated.role} - الحالة: ${updated.isActive ? 'نشط' : 'موقوف'}`,
      severity: 'info',
      ipAddress: getClientIp(req),
    });
    const { workspaceId: _w, createdAt: _c, ...out } = updated;
    res.json({ user: { ...out, avatar: out.avatar ?? undefined } });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

staffAdminRouter.delete('/staff/:id', requireRole('owner'), async (req: AuthRequest, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  const user = req.authUser!;
  try {
    const deleted = await db
      .delete(staffMembers)
      .where(and(eq(staffMembers.workspaceId, user.workspaceId), eq(staffMembers.id, id)))
      .returning();
    if (deleted.length === 0) {
      res.status(404).json({ error: 'الموظف غير موجود.' });
      return;
    }
    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'حذف موظف',
      details: `حذف الموظف ${deleted[0].name} (${deleted[0].id}) بدور ${deleted[0].role}`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

// ---- ADMIN: APP ACCOUNTS, ROLES & SECURITY AUDIT LOGS (OWNER ONLY) ----
staffAdminRouter.get('/admin/users', requireRole('owner'), async (req: AuthRequest, res) => {
  const user = req.authUser!;
  try {
    const rows = await db
      .select({
        id: users.id,
        username: users.username,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        isActive: users.isActive,
        passwordHash: users.passwordHash,
        lastLoginAt: users.lastLoginAt,
      })
      .from(users)
      .where(eq(users.workspaceId, user.workspaceId));

    res.json({
      users: rows.map((row) => ({
        id: row.id,
        username: row.username,
        email: row.email,
        displayName: row.displayName,
        role: row.role,
        isActive: row.isActive,
        hasPassword: Boolean(row.passwordHash),
        lastLoginAt: row.lastLoginAt ? new Date(row.lastLoginAt).toISOString() : null,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

staffAdminRouter.post('/admin/users', requireRole('owner'), async (req: AuthRequest, res) => {
  const input = parseBody(adminUserCreateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  const normalizedUsername = normalizeUsername(input.username);

  try {
    const passwordHash = await hashPassword(input.password);
    const created = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(948271654)`);
      const [dup] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, normalizedUsername))
        .limit(1);
      if (dup) return null;

      const [inserted] = await tx
        .insert(users)
        .values({
          uid: `local-${crypto.randomUUID()}`,
          workspaceId: user.workspaceId,
          email: '',
          username: normalizedUsername,
          passwordHash,
          displayName: input.displayName,
          role: input.role,
          isActive: input.isActive,
          lastLoginAt: null,
        })
        .returning();
      return inserted;
    });

    if (!created) {
      res.status(409).json({ error: 'اسم المستخدم مستخدم بالفعل. اختر اسماً آخر.' });
      return;
    }

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'إنشاء حساب دخول جديد',
      details: `تم إنشاء حساب باسم المستخدم (${normalizedUsername}) بدور (${input.role})`,
      severity: 'info',
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      user: {
        id: created.id,
        username: created.username,
        email: created.email,
        displayName: created.displayName,
        role: created.role,
        isActive: created.isActive,
        hasPassword: true,
        lastLoginAt: null,
      },
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

staffAdminRouter.patch('/admin/users/:userId', requireRole('owner'), async (req: AuthRequest, res) => {
  const targetUserId = Number(req.params.userId);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    res.status(400).json({ error: 'معرّف المستخدم غير صالح.' });
    return;
  }
  const input = parseBody(adminUserUpdateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;

  try {
    const [target] = await db
      .select()
      .from(users)
      .where(and(eq(users.workspaceId, user.workspaceId), eq(users.id, targetUserId)))
      .limit(1);
    if (!target) {
      res.status(404).json({ error: 'الحساب غير موجود.' });
      return;
    }
    if (target.id === user.id) {
      if (input.role !== undefined && input.role !== 'owner') {
        res.status(400).json({ error: 'لا يمكنك تخفيض صلاحية حساب المالك الحالي لنفسك.' });
        return;
      }
      if (input.isActive === false) {
        res.status(400).json({ error: 'لا يمكنك إيقاف حساب المالك الحالي لنفسك.' });
        return;
      }
    }

    const nextUsername = input.username ? normalizeUsername(input.username) : target.username;
    const nextPasswordHash = input.newPassword
      ? await hashPassword(input.newPassword)
      : target.passwordHash;
    const nextRole = input.role ?? target.role;
    const nextIsActive = input.isActive ?? target.isActive;
    const nextDisplayName = input.displayName ?? target.displayName;

    const updated = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(948271654)`);
      if (nextUsername && nextUsername !== target.username) {
        const [dup] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.username, nextUsername))
          .limit(1);
        if (dup && dup.id !== target.id) {
          return 'DUPLICATE_USERNAME' as const;
        }
      }

      const [row] = await tx
        .update(users)
        .set({
          username: nextUsername,
          passwordHash: nextPasswordHash,
          role: nextRole,
          isActive: nextIsActive,
          displayName: nextDisplayName,
        })
        .where(and(eq(users.workspaceId, user.workspaceId), eq(users.id, targetUserId)))
        .returning();
      return row;
    });

    if (updated === 'DUPLICATE_USERNAME') {
      res.status(409).json({ error: 'اسم المستخدم مستخدم بالفعل. اختر اسماً آخر.' });
      return;
    }

    const securitySensitiveChange =
      Boolean(input.newPassword) ||
      nextIsActive !== target.isActive ||
      nextRole !== target.role;
    if (securitySensitiveChange) {
      await revokeAllUserSessions(target.id);
    }

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: input.newPassword ? 'تحديث حساب وإعادة تعيين كلمة المرور' : 'تحديث بيانات حساب دخول',
      details: `تم تعديل حساب (${updated.username || updated.displayName}) بالدور (${updated.role})`,
      severity: securitySensitiveChange ? 'warning' : 'info',
      ipAddress: getClientIp(req),
    });

    res.json({
      user: {
        id: updated.id,
        username: updated.username,
        email: updated.email,
        displayName: updated.displayName,
        role: updated.role,
        isActive: updated.isActive,
        hasPassword: Boolean(updated.passwordHash),
        lastLoginAt: updated.lastLoginAt ? new Date(updated.lastLoginAt).toISOString() : null,
      },
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

staffAdminRouter.delete('/admin/users/:userId', requireRole('owner'), async (req: AuthRequest, res) => {
  const targetUserId = Number(req.params.userId);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    res.status(400).json({ error: 'معرّف المستخدم غير صالح.' });
    return;
  }
  const user = req.authUser!;
  if (targetUserId === user.id) {
    res.status(400).json({ error: 'لا يمكنك حذف حسابك الحالي.' });
    return;
  }
  try {
    const [deleted] = await db
      .delete(users)
      .where(and(eq(users.workspaceId, user.workspaceId), eq(users.id, targetUserId)))
      .returning({ id: users.id, username: users.username, displayName: users.displayName });
    if (!deleted) {
      res.status(404).json({ error: 'الحساب غير موجود.' });
      return;
    }

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'حذف حساب دخول',
      details: `تم حذف حساب (${deleted.username || deleted.displayName})`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

staffAdminRouter.patch('/admin/users/:userId/role', requireRole('owner'), async (req: AuthRequest, res) => {
  const targetUserId = Number(req.params.userId);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    res.status(400).json({ error: 'معرّف المستخدم غير صالح.' });
    return;
  }
  const input = parseBody(appUserRoleUpdateSchema, req.body, res);
  if (!input) return;
  const user = req.authUser!;
  try {
    const [target] = await db
      .select()
      .from(users)
      .where(and(eq(users.workspaceId, user.workspaceId), eq(users.id, targetUserId)))
      .limit(1);
    if (!target) {
      res.status(404).json({ error: 'الحساب غير موجود.' });
      return;
    }
    if (target.id === user.id && input.role !== 'owner') {
      res.status(400).json({ error: 'لا يمكنك تخفيض صلاحية حساب المالك الحالي لنفسك.' });
      return;
    }
    const [updated] = await db
      .update(users)
      .set({ role: input.role, isActive: input.isActive ?? target.isActive })
      .where(and(eq(users.workspaceId, user.workspaceId), eq(users.id, targetUserId)))
      .returning();

    if (updated.role !== target.role || updated.isActive !== target.isActive) {
      await revokeAllUserSessions(target.id);
    }

    await logSecurityEvent({
      workspaceId: user.workspaceId,
      userId: user.id,
      userName: user.displayName,
      action: 'تغيير صلاحية حساب',
      details: `تم تغيير صلاحية ${target.username || target.email} من ${target.role} إلى ${input.role}`,
      severity: 'critical',
      ipAddress: getClientIp(req),
    });

    res.json({
      user: {
        id: updated.id,
        username: updated.username,
        email: updated.email,
        displayName: updated.displayName,
        role: updated.role,
        isActive: updated.isActive,
      },
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

staffAdminRouter.get('/admin/security-logs', requireRole('owner'), async (req: AuthRequest, res) => {
  const user = req.authUser!;
  try {
    const pageRaw = Number(req.query.page ?? 1);
    const limitRaw = Number(req.query.limit ?? 50);
    const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
    const limit = Number.isFinite(limitRaw) && limitRaw >= 1 ? Math.min(150, Math.floor(limitRaw)) : 50;
    const result = await getPaginatedActivityLogs(user.workspaceId, { page, limit });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});
