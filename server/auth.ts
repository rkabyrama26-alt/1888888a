import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { plans, users } from '../src/db/schema.ts';
import { adminAuth } from '../src/lib/firebase-admin.ts';

const RUNTIME_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env['AUTH_SESSION_SECRET'] || RUNTIME_FALLBACK_SECRET;
}

export const ADMIN_BOOTSTRAP_EMAIL = 'qly128851@gmail.com';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const originalBuf = Buffer.from(originalHex, 'hex');
  if (derived.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(derived, originalBuf);
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function signSessionToken(userId: number, email: string): string {
  const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7; // 7 days
  const payload = Buffer.from(JSON.stringify({ sub: userId, email, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `najm.${payload}.${sig}`;
}

export function verifySessionToken(token: string): { sub: number; email: string } | null {
  if (!token.startsWith('najm.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payload, sig] = parts;
  if (!payload || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub: number;
      email: string;
      exp: number;
    };
    if (!decoded.sub || !decoded.email || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return { sub: decoded.sub, email: decoded.email };
  } catch {
    return null;
  }
}

export function signDownloadTicket(buildId: number, userId: number): string {
  const exp = Math.floor(Date.now() / 1000) + 300;
  const payload = Buffer.from(JSON.stringify({ buildId, userId, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(`dl:${payload}`).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyDownloadTicket(ticket: string, expectedBuildId: number): number | null {
  const parts = ticket.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(`dl:${payload}`).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      buildId: number;
      userId: number;
      exp: number;
    };
    if (
      decoded.buildId !== expectedBuildId ||
      !Number.isInteger(decoded.userId) ||
      decoded.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return decoded.userId;
  } catch {
    return null;
  }
}

export interface AuthenticatedDbUser {
  id: number;
  uid: string | null;
  email: string;
  username: string;
  avatarUrl: string | null;
  role: 'user' | 'admin';
  status: 'active' | 'suspended';
  planId: number;
  planSlug: string;
  planNameAr: string;
  maxProjects: number;
  maxAiGenerations: number;
  maxBuildsPerMonth: number;
  allowAabExport: boolean;
  allowCustomCode: boolean;
  aiCreditsUsed: number;
  buildsThisMonth: number;
  createdAt: Date;
}

export interface AuthRequest extends Request {
  dbUser?: AuthenticatedDbUser;
}

async function fetchUserWithPlanById(userId: number): Promise<AuthenticatedDbUser | null> {
  const rows = await db
    .select({
      id: users.id,
      uid: users.uid,
      email: users.email,
      username: users.username,
      avatarUrl: users.avatarUrl,
      role: users.role,
      status: users.status,
      planId: users.planId,
      planSlug: plans.slug,
      planNameAr: plans.nameAr,
      maxProjects: plans.maxProjects,
      maxAiGenerations: plans.maxAiGenerations,
      maxBuildsPerMonth: plans.maxBuildsPerMonth,
      allowAabExport: plans.allowAabExport,
      allowCustomCode: plans.allowCustomCode,
      aiCreditsUsed: users.aiCreditsUsed,
      buildsThisMonth: users.buildsThisMonth,
      createdAt: users.createdAt,
    })
    .from(users)
    .innerJoin(plans, eq(users.planId, plans.id))
    .where(eq(users.id, userId))
    .limit(1);

  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    ...r,
    role: r.role === 'admin' ? 'admin' : 'user',
    status: r.status === 'suspended' ? 'suspended' : 'active',
  };
}

export async function getDefaultFreePlanId(): Promise<number> {
  const rows = await db.select({ id: plans.id }).from(plans).where(eq(plans.slug, 'free')).limit(1);
  if (rows.length > 0) return rows[0].id;
  const anyPlan = await db.select({ id: plans.id }).from(plans).limit(1);
  if (anyPlan.length > 0) return anyPlan[0].id;
  throw new Error('No subscription plans found in database.');
}

async function resolveUserFromToken(token: string): Promise<AuthenticatedDbUser | null> {
  if (token.startsWith('najm.')) {
    const parsed = verifySessionToken(token);
    if (!parsed) return null;
    return await fetchUserWithPlanById(parsed.sub);
  }

  // Otherwise verify as Firebase ID token
  const decoded = await adminAuth.verifyIdToken(token);
  const email = (decoded.email || '').trim().toLowerCase();
  if (!email) return null;

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.uid, decoded.uid))
    .limit(1);

  if (existing.length > 0) {
    return await fetchUserWithPlanById(existing[0].id);
  }

  const byEmail = await db
    .select({ id: users.id, avatarUrl: users.avatarUrl })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (byEmail.length > 0) {
    if (!decoded.email_verified) {
      return null;
    }
    await db
      .update(users)
      .set({
        uid: decoded.uid,
        avatarUrl: decoded.picture || byEmail[0].avatarUrl,
        updatedAt: new Date(),
      })
      .where(eq(users.id, byEmail[0].id));
    return await fetchUserWithPlanById(byEmail[0].id);
  }

  const freePlanId = await getDefaultFreePlanId();
  const isInitialAdmin = email === ADMIN_BOOTSTRAP_EMAIL.toLowerCase();
  const inserted = await db
    .insert(users)
    .values({
      uid: decoded.uid,
      email,
      username: decoded.name || email.split('@')[0] || 'مطور نجم',
      avatarUrl: decoded.picture || '/src/assets/images/avatar_founder_default_1797503942861.jpg',
      role: isInitialAdmin ? 'admin' : 'user',
      status: 'active',
      planId: freePlanId,
    })
    .onConflictDoUpdate({
      target: users.email,
      set: { uid: decoded.uid, updatedAt: new Date() },
    })
    .returning({ id: users.id });

  return await fetchUserWithPlanById(inserted[0].id);
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'رمز الجلسة مفقود.' });
    return;
  }
  try {
    const dbUser = await resolveUserFromToken(token);
    if (!dbUser) {
      res.status(401).json({ error: 'جلسة الدخول غير صالحة أو منتهية.' });
      return;
    }
    if (dbUser.status === 'suspended') {
      res.status(403).json({ error: 'تم إيقاف هذا الحساب من قبل إدارة المنصة.' });
      return;
    }
    req.dbUser = dbUser;
    next();
  } catch (error) {
    console.error('Auth verification error:', error);
    res.status(401).json({ error: 'تعذر التحقق من الجلسة.' });
  }
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) {
      try {
        const dbUser = await resolveUserFromToken(token);
        if (dbUser && dbUser.status === 'active') {
          req.dbUser = dbUser;
        }
      } catch {
        // Ignore invalid optional auth
      }
    }
  }
  next();
};

export async function resolveOptionalAuthUser(
  req: { headers: { authorization?: string } },
): Promise<{ id: number; role: string } | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    const dbUser = await resolveUserFromToken(token);
    if (!dbUser || dbUser.status !== 'active') return null;
    return { id: dbUser.id, role: dbUser.role };
  } catch {
    return null;
  }
}

export const requireAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  if (!req.dbUser || req.dbUser.role !== 'admin') {
    res.status(403).json({ error: 'صلاحيات المدير مطلوبة للوصول إلى هذا القسم.' });
    return;
  }
  next();
};
