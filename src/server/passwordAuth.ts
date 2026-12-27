import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { userSessions, users } from '../db/schema.ts';
import type { AuthenticatedUser } from '../db/queries.ts';
import type { AppUserRole } from './validation.ts';

export const SESSION_TOKEN_PREFIX = 'csz_';
export const SESSION_COOKIE_NAME = 'csz_session';
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const SCRYPT_KEYLEN = 64;
const CLEANUP_INTERVAL_MS = 30 * 60 * 1000;

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const protoStr = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
  return req.secure || protoStr === 'https';
}

export function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const encoded = encodeURIComponent(rawToken);
  if (isHttpsRequest(req)) {
    res.append(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encoded}; Path=/api; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`,
    );
  } else {
    res.append(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encoded}; Path=/api; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax`,
    );
  }
}

export function clearSessionCookie(req: Request, res: Response): void {
  if (isHttpsRequest(req)) {
    res.append(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/api; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`,
    );
  } else {
    res.append(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/api; Max-Age=0; HttpOnly; SameSite=Lax`,
    );
  }
}

export function parseSessionCookieFromRequest(req: Request): string | null {
  const rawCookie = req.headers.cookie;
  if (!rawCookie || typeof rawCookie !== 'string') return null;
  for (const part of rawCookie.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const name = part.slice(0, eqIndex).trim();
    if (name !== SESSION_COOKIE_NAME) continue;
    const rawVal = part.slice(eqIndex + 1).trim();
    if (!rawVal) return null;
    try {
      const decoded = decodeURIComponent(rawVal);
      return decoded.startsWith(SESSION_TOKEN_PREFIX) ? decoded : null;
    } catch {
      return null;
    }
  }
  return null;
}

const sessionCleanupTimer = setInterval(() => {
  void db
    .execute(sql`DELETE FROM user_sessions WHERE expires_at <= NOW()`)
    .catch((err) => {
      console.error('Failed to purge expired user sessions:', err instanceof Error ? err.message : 'unknown');
    });
}, CLEANUP_INTERVAL_MS);
if (typeof sessionCleanupTimer.unref === 'function') {
  sessionCleanupTimer.unref();
}

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(password, salt);
  return `scrypt:${salt.toString('hex')}:${derived.toString('hex')}`;
}

// Used to equalize timing when a username does not exist during login
const DUMMY_SALT = crypto.randomBytes(16);
const DUMMY_DERIVED = crypto.scryptSync('dummy-timing-guard-password', DUMMY_SALT, SCRYPT_KEYLEN);

export async function verifyPassword(password: string, storedHash: string | null | undefined): Promise<boolean> {
  if (!storedHash || !storedHash.startsWith('scrypt:')) {
    const candidate = await scryptAsync(password, DUMMY_SALT);
    crypto.timingSafeEqual(candidate, DUMMY_DERIVED);
    return false;
  }
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, saltHex, hashHex] = parts;
  if (!saltHex || !hashHex) return false;
  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    if (salt.length < 16 || expected.length !== SCRYPT_KEYLEN) return false;
    const derived = await scryptAsync(password, salt);
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export async function createUserSession(userId: number): Promise<{ token: string; expiresAt: Date }> {
  const rawToken = `${SESSION_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(userSessions).values({
    tokenHash,
    userId,
    expiresAt,
  });
  return { token: rawToken, expiresAt };
}

export async function revokeUserSessionByToken(rawToken: string): Promise<void> {
  if (!rawToken.startsWith(SESSION_TOKEN_PREFIX)) return;
  const tokenHash = hashSessionToken(rawToken);
  await db.delete(userSessions).where(eq(userSessions.tokenHash, tokenHash));
}

export async function revokeAllUserSessions(userId: number): Promise<void> {
  await db.delete(userSessions).where(eq(userSessions.userId, userId));
}

export async function findAuthenticatedUserBySessionToken(
  rawToken: string,
): Promise<AuthenticatedUser | null> {
  if (!rawToken.startsWith(SESSION_TOKEN_PREFIX) || rawToken.length < 32 || rawToken.length > 256) {
    return null;
  }
  const tokenHash = hashSessionToken(rawToken);
  const rows = await db
    .select({
      sessionId: userSessions.id,
      expiresAt: userSessions.expiresAt,
      id: users.id,
      uid: users.uid,
      workspaceId: users.workspaceId,
      email: users.email,
      username: users.username,
      displayName: users.displayName,
      role: users.role,
      isActive: users.isActive,
    })
    .from(userSessions)
    .innerJoin(users, eq(userSessions.userId, users.id))
    .where(eq(userSessions.tokenHash, tokenHash))
    .limit(1);

  if (rows.length === 0) return null;
  const row = rows[0];
  if (new Date(row.expiresAt).getTime() <= Date.now()) {
    await db.delete(userSessions).where(eq(userSessions.id, row.sessionId));
    return null;
  }
  return {
    id: row.id,
    uid: row.uid,
    workspaceId: row.workspaceId,
    email: row.email,
    username: row.username ?? undefined,
    displayName: row.displayName,
    role: row.role as AppUserRole,
    isActive: row.isActive,
  };
}
