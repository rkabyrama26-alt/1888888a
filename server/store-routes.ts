import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type Request } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  storeActionTokens,
  storeApps,
  storeAppUpdates,
  storeEmailLogs,
  storeStagedApks,
  users,
} from '../src/db/schema.ts';
import type {
  StoreApkInspection,
  StoreApp,
  StoreAppCategory,
  StoreAppUpdate,
} from '../src/types/app-builder.ts';
import { requireAdmin, requireAuth, type AuthRequest } from './auth.ts';
import {
  checkUpdateCompatibility,
  getMaxStoreApkBytes,
  verifyAndInspectApk,
} from './apk-verifier.ts';
import {
  getStoreAdminEmail,
  isSmtpConfigured,
  sendAdminNewAppEmail,
  sendAdminNewUpdateEmail,
  sendDeveloperReviewResultEmail,
} from './store-email.ts';
import { STORE_APKS_DIR, ensureStorageDirs } from './storage-paths.ts';
import { triggerDebouncedBackup } from './backup.ts';

const VALID_CATEGORIES = new Set<StoreAppCategory>([
  'tools',
  'productivity',
  'games',
  'education',
  'media',
  'social',
  'shopping',
  'religion',
  'health',
  'business',
  'other',
]);

const DOWNLOAD_TICKET_SECRET = (() => {
  const envSecret = process.env['AUTH_SESSION_SECRET']?.trim();
  if (envSecret && envSecret.length >= 16) return `store_dl_${envSecret}`;
  return `store_dl_${crypto.randomBytes(24).toString('hex')}`;
})();

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugifyAppName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const rand = crypto.randomBytes(3).toString('hex');
  return `${base || 'app'}-${rand}`;
}

function sanitizeImageRef(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  if (/^\/uploads\/[a-zA-Z0-9._-]+$/.test(trimmed) && !trimmed.includes('..')) return trimmed;
  if (/^https?:\/\/[a-zA-Z0-9.-]+/i.test(trimmed)) return trimmed;
  return null;
}

function resolveOrigin(req: Request): string {
  const configured = process.env['APP_URL']?.trim();
  if (configured && /^https?:\/\//i.test(configured)) return configured.replace(/\/+$/, '');
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0]!.trim();
  const host = (req.get('x-forwarded-host') || req.get('host') || '127.0.0.1:3000').split(',')[0]!.trim();
  return `${proto}://${host}`;
}

function signDownloadTicket(appId: number): string {
  const exp = Date.now() + 2 * 60 * 1000;
  const nonce = crypto.randomBytes(8).toString('hex');
  const payload = `${appId}.${exp}.${nonce}`;
  const sig = crypto
    .createHmac('sha256', DOWNLOAD_TICKET_SECRET)
    .update(payload)
    .digest('hex');
  return `${payload}.${sig}`;
}

function verifyDownloadTicket(appId: number, ticket: string): boolean {
  const parts = String(ticket || '').split('.');
  if (parts.length !== 4) return false;
  const [idStr, expStr, nonce, sig] = parts;
  if (Number(idStr) !== appId) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const payload = `${idStr}.${expStr}.${nonce}`;
  const expected = crypto
    .createHmac('sha256', DOWNLOAD_TICKET_SECRET)
    .update(payload)
    .digest('hex');
  try {
    const a = Buffer.from(sig, 'hex');
    const b = Buffer.from(expected, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function safeApkPath(fileName: string): string | null {
  if (!fileName || !/^[a-zA-Z0-9._-]+\.apk$/i.test(fileName) || fileName.includes('..')) {
    return null;
  }
  const resolved = path.resolve(STORE_APKS_DIR, fileName);
  const rootResolved = path.resolve(STORE_APKS_DIR);
  if (!resolved.startsWith(rootResolved + path.sep)) return null;
  return resolved;
}

function serializeUpdate(row: any): StoreAppUpdate {
  return {
    id: row.id,
    storeAppId: row.storeAppId,
    ownerUserId: row.ownerUserId,
    packageName: row.packageName,
    versionName: row.versionName,
    versionCode: row.versionCode,
    changelog: row.changelog,
    apkSizeBytes: row.apkSizeBytes,
    apkSha256: row.apkSha256,
    signingCertSha256: row.signingCertSha256 ?? null,
    minSdk: row.minSdk ?? null,
    targetSdk: row.targetSdk ?? null,
    inspectionReport: (row.inspectionReport as StoreApkInspection | null) ?? null,
    packageMatches: Boolean(row.packageMatches),
    signatureMatches: Boolean(row.signatureMatches),
    versionCodeHigher: Boolean(row.versionCodeHigher),
    status: row.status,
    rejectionReason: row.rejectionReason ?? null,
    reviewedAt: row.reviewedAt ? new Date(row.reviewedAt).toISOString() : null,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

function serializeApp(row: any, opts?: { includePrivate?: boolean; updates?: any[] }): StoreApp {
  const updatesList = Array.isArray(opts?.updates) ? opts!.updates.map(serializeUpdate) : undefined;
  const pendingUpdateCount = Array.isArray(opts?.updates)
    ? opts!.updates.filter((u) => u.status === 'pending_review').length
    : undefined;
  return {
    id: row.id,
    slug: row.slug,
    ownerUserId: row.ownerUserId,
    developerName: row.developerName,
    ...(opts?.includePrivate ? { developerEmail: row.developerEmail } : {}),
    appName: row.appName,
    shortDescription: row.shortDescription,
    fullDescription: row.fullDescription,
    category: (VALID_CATEGORIES.has(row.category) ? row.category : 'other') as StoreAppCategory,
    iconUrl: row.iconUrl,
    iconThumbUrl: row.iconThumbUrl ?? null,
    screenshots: Array.isArray(row.screenshots) ? row.screenshots : [],
    packageName: row.packageName,
    versionName: row.versionName,
    versionCode: row.versionCode,
    apkSizeBytes: row.apkSizeBytes,
    apkSha256: row.apkSha256,
    signingCertSha256: row.signingCertSha256 ?? null,
    minSdk: row.minSdk ?? null,
    targetSdk: row.targetSdk ?? null,
    inspectionReport: (row.inspectionReport as StoreApkInspection | null) ?? null,
    status: row.status,
    isFeatured: Boolean(row.isFeatured),
    rejectionReason: opts?.includePrivate ? row.rejectionReason ?? null : null,
    reviewNote: opts?.includePrivate ? row.reviewNote ?? null : null,
    reviewedAt: row.reviewedAt ? new Date(row.reviewedAt).toISOString() : null,
    downloadsCount: Number(row.downloadsCount || 0),
    latestChangelog: row.latestChangelog ?? null,
    publishedAt: row.publishedAt ? new Date(row.publishedAt).toISOString() : null,
    lastUpdatedAt: new Date(row.lastUpdatedAt || row.updatedAt || row.createdAt).toISOString(),
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt || row.createdAt).toISOString(),
    ...(updatesList ? { updates: updatesList } : {}),
    ...(pendingUpdateCount !== undefined ? { pendingUpdateCount } : {}),
  };
}

async function createActionToken(params: {
  storeAppId?: number | null;
  storeUpdateId?: number | null;
  action: 'approve' | 'reject';
}): Promise<string> {
  const raw = crypto.randomBytes(24).toString('hex');
  const tokenHash = hashToken(raw);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await db.insert(storeActionTokens).values({
    tokenHash,
    storeAppId: params.storeAppId ?? null,
    storeUpdateId: params.storeUpdateId ?? null,
    action: params.action,
    expiresAt,
  });
  return raw;
}

async function resolveAdminNotificationEmail(): Promise<string> {
  try {
    const admins = await db.select().from(users).where(eq(users.role, 'admin')).limit(1);
    return getStoreAdminEmail(admins[0]?.email || null);
  } catch {
    return getStoreAdminEmail(null);
  }
}

function renderEmailActionPage(params: {
  title: string;
  message: string;
  isError?: boolean;
  formHtml?: string;
  appLink?: string;
}): string {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.title)} — App Builder Store</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#050b16;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Tahoma,Arial,sans-serif;direction:rtl;">
  <div style="width:100%;max-width:480px;background:#0d1627;border:1px solid ${params.isError ? '#7f1d1d' : '#1e2d45'};border-radius:18px;padding:28px;box-shadow:0 24px 60px rgba(0,0,0,0.45);">
    <div style="font-size:12px;font-weight:700;color:#22d3ee;margin-bottom:8px;">App Builder Store</div>
    <h1 style="margin:0 0 10px;font-size:21px;color:#ffffff;">${escapeHtml(params.title)}</h1>
    <p style="margin:0 0 18px;font-size:14px;line-height:1.7;color:${params.isError ? '#fca5a5' : '#cbd5e1'};">${escapeHtml(params.message)}</p>
    ${params.formHtml || ''}
    ${params.appLink ? `<a href="${escapeHtml(params.appLink)}" style="display:inline-block;margin-top:12px;padding:10px 18px;border-radius:10px;background:#1e293b;color:#e2e8f0;text-decoration:none;font-size:13px;font-weight:700;">العودة إلى منصة App Builder</a>` : ''}
  </div>
</body>
</html>`;
}

function streamApkDownload(res: express.Response, filePath: string, downloadName: string): void {
  const safeName = downloadName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'app.apk';
  const stat = fs.statSync(filePath);
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  const stream = fs.createReadStream(filePath);
  stream.pipe(res);
}

export function registerStoreRoutes(
  app: Express,
  opts?: {
    bindMediaAssets?: (ownerUserId: number, projectId: number | null, urls: Array<string | null | undefined>) => Promise<void>;
    getAuthenticatedUserOptional?: (req: Request) => Promise<{ id: number; role: string } | null>;
  },
): void {
  ensureStorageDirs();

  // ---------------------------------------------------------------------------
  // 1. Public Storefront (ONLY approved apps — never leaks pending/rejected)
  // ---------------------------------------------------------------------------
  app.get('/api/store/apps', async (req, res) => {
    try {
      const q = String(req.query.q || '').trim().toLowerCase();
      const category = String(req.query.category || '').trim().toLowerCase();
      const sort = String(req.query.sort || 'latest').trim().toLowerCase();

      const rows = await db
        .select()
        .from(storeApps)
        .where(eq(storeApps.status, 'approved'))
        .orderBy(desc(storeApps.lastUpdatedAt));

      const approved = rows.map((r) => serializeApp(r));

      const categoryCounts: Record<string, number> = {};
      for (const item of approved) {
        categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;
      }

      let filtered = approved;
      if (category && category !== 'all' && VALID_CATEGORIES.has(category as StoreAppCategory)) {
        filtered = filtered.filter((a) => a.category === category);
      }
      if (q) {
        filtered = filtered.filter(
          (a) =>
            a.appName.toLowerCase().includes(q) ||
            a.shortDescription.toLowerCase().includes(q) ||
            a.fullDescription.toLowerCase().includes(q) ||
            a.developerName.toLowerCase().includes(q) ||
            a.packageName.toLowerCase().includes(q),
        );
      }

      if (sort === 'downloads') {
        filtered = [...filtered].sort((a, b) => b.downloadsCount - a.downloadsCount);
      } else if (sort === 'featured') {
        filtered = [...filtered].sort(
          (a, b) => Number(b.isFeatured) - Number(a.isFeatured) || b.downloadsCount - a.downloadsCount,
        );
      } else {
        filtered = [...filtered].sort(
          (a, b) => new Date(b.lastUpdatedAt).getTime() - new Date(a.lastUpdatedAt).getTime(),
        );
      }

      const featured = approved
        .filter((a) => a.isFeatured)
        .sort((a, b) => b.downloadsCount - a.downloadsCount)
        .slice(0, 8);
      const latest = [...approved]
        .sort((a, b) => new Date(b.publishedAt || b.createdAt).getTime() - new Date(a.publishedAt || a.createdAt).getTime())
        .slice(0, 12);
      const mostDownloaded = [...approved]
        .sort((a, b) => b.downloadsCount - a.downloadsCount)
        .slice(0, 12);

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        apps: filtered,
        featured,
        latest,
        mostDownloaded,
        categoryCounts,
        total: approved.length,
      });
    } catch (error) {
      console.error('Store listing failed:', error);
      res.status(500).json({ error: 'تعذر تحميل تطبيقات المتجر.' });
    }
  });

  app.get('/api/store/apps/:slugOrId', async (req, res) => {
    try {
      const param = String(req.params.slugOrId || '').trim();
      const asId = /^\d+$/.test(param) ? Number(param) : null;
      const rows = asId
        ? await db.select().from(storeApps).where(eq(storeApps.id, asId)).limit(1)
        : await db.select().from(storeApps).where(eq(storeApps.slug, param)).limit(1);

      if (rows.length === 0) {
        res.status(404).json({ error: 'التطبيق غير موجود.' });
        return;
      }
      const appRow = rows[0];
      const optionalUser = opts?.getAuthenticatedUserOptional
        ? await opts.getAuthenticatedUserOptional(req).catch(() => null)
        : null;
      const isPrivileged =
        Boolean(optionalUser) &&
        (optionalUser!.role === 'admin' || optionalUser!.id === appRow.ownerUserId);

      if (appRow.status !== 'approved' && !isPrivileged) {
        res.status(404).json({ error: 'هذا التطبيق غير متاح للعامة حالياً.' });
        return;
      }

      const updateRows = await db
        .select()
        .from(storeAppUpdates)
        .where(eq(storeAppUpdates.storeAppId, appRow.id))
        .orderBy(desc(storeAppUpdates.createdAt));

      const visibleUpdates = isPrivileged
        ? updateRows
        : updateRows.filter((u) => u.status === 'approved');

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        app: serializeApp(appRow, {
          includePrivate: isPrivileged,
          updates: visibleUpdates,
        }),
      });
    } catch (error) {
      console.error('Store app detail failed:', error);
      res.status(500).json({ error: 'تعذر جلب تفاصيل التطبيق.' });
    }
  });

  app.post('/api/store/apps/:id/download-ticket', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف التطبيق غير صالح.' });
      return;
    }
    try {
      const rows = await db.select().from(storeApps).where(eq(storeApps.id, id)).limit(1);
      if (rows.length === 0 || rows[0].status !== 'approved') {
        res.status(404).json({ error: 'هذا التطبيق غير متاح للتحميل.' });
        return;
      }
      const filePath = safeApkPath(rows[0].apkFileName);
      if (!filePath || !fs.existsSync(filePath)) {
        res.status(404).json({ error: 'ملف APK غير متوفر حالياً على الخادم.' });
        return;
      }
      const ticket = signDownloadTicket(id);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        downloadUrl: `/api/store/apps/${id}/download?ticket=${encodeURIComponent(ticket)}`,
        fileName: `${rows[0].packageName}-v${rows[0].versionName}.apk`,
        sizeBytes: rows[0].apkSizeBytes,
        versionCode: rows[0].versionCode,
        versionName: rows[0].versionName,
      });
    } catch (error) {
      console.error('Download ticket failed:', error);
      res.status(500).json({ error: 'تعذر تجهيز رابط التحميل.' });
    }
  });

  app.get('/api/store/apps/:id/download', async (req, res) => {
    const id = Number(req.params.id);
    const ticket = String(req.query.ticket || '');
    if (!Number.isInteger(id) || id <= 0 || !verifyDownloadTicket(id, ticket)) {
      res.status(403).json({ error: 'رابط التحميل منتهي الصلاحية أو غير مصرح به. يرجى إعادة الضغط على زر التحميل.' });
      return;
    }
    try {
      const rows = await db.select().from(storeApps).where(eq(storeApps.id, id)).limit(1);
      if (rows.length === 0 || rows[0].status !== 'approved') {
        res.status(404).json({ error: 'هذا التطبيق غير متاح للتحميل.' });
        return;
      }
      const appRow = rows[0];
      const filePath = safeApkPath(appRow.apkFileName);
      if (!filePath || !fs.existsSync(filePath)) {
        res.status(404).json({ error: 'ملف APK غير موجود على الخادم.' });
        return;
      }

      const nextDownloads = Number(appRow.downloadsCount || 0) + 1;
      await db
        .update(storeApps)
        .set({ downloadsCount: nextDownloads, updatedAt: new Date() })
        .where(eq(storeApps.id, id));
      triggerDebouncedBackup('store_download');

      streamApkDownload(res, filePath, `${appRow.packageName}-v${appRow.versionName}.apk`);
    } catch (error) {
      console.error('Store download failed:', error);
      res.status(500).json({ error: 'تعذر تحميل ملف APK.' });
    }
  });

  // ---------------------------------------------------------------------------
  // 2. Authenticated Developer Endpoints (Upload APK, Submit App, My Apps, Updates)
  // ---------------------------------------------------------------------------
  app.post(
    '/api/store/upload-apk',
    requireAuth,
    express.raw({ type: ['application/octet-stream', 'application/vnd.android.package-archive'], limit: '130mb' }),
    async (req: AuthRequest, res) => {
      let tempPath: string | null = null;
      try {
        ensureStorageDirs();
        const maxBytes = getMaxStoreApkBytes();
        const rawBody = req.body;
        if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
          res.status(400).json({ error: 'يرجى إرسال ملف APK صالح.' });
          return;
        }
        if (rawBody.length > maxBytes) {
          res.status(413).json({
            error: `حجم ملف APK يتجاوز الحد المسموح (${Math.round(maxBytes / (1024 * 1024))} ميجابايت).`,
          });
          return;
        }

        const headerName = String(req.get('x-upload-filename') || 'app.apk');
        let decodedName = 'app.apk';
        try {
          decodedName = decodeURIComponent(headerName).slice(0, 120);
        } catch {
          decodedName = headerName.slice(0, 120);
        }

        const uploadToken = crypto.randomBytes(18).toString('hex');
        const safeFileName = `store_${req.dbUser!.id}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.apk`;
        const finalPath = path.join(STORE_APKS_DIR, safeFileName);
        tempPath = `${finalPath}.tmp`;

        fs.writeFileSync(tempPath, rawBody);
        const inspection = await verifyAndInspectApk(tempPath);

        if (!inspection.valid) {
          try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
          tempPath = null;
          res.status(400).json({
            error: inspection.errors[0] || 'فشل فحص ملف APK. يرجى التأكد من سلامة وتوقيع الملف.',
            inspection,
          });
          return;
        }

        fs.renameSync(tempPath, finalPath);
        tempPath = null;

        await db.insert(storeStagedApks).values({
          uploadToken,
          ownerUserId: req.dbUser!.id,
          apkFileName: safeFileName,
          originalFileName: decodedName,
          apkSizeBytes: inspection.fileSizeBytes,
          apkSha256: inspection.sha256,
          packageName: inspection.packageName,
          versionName: inspection.versionName,
          versionCode: inspection.versionCode,
          signingCertSha256: inspection.signingCertSha256 ?? null,
          minSdk: inspection.minSdk ?? null,
          targetSdk: inspection.targetSdk ?? null,
          inspectionReport: inspection as unknown as Record<string, unknown>,
          consumed: false,
        });

        res.status(201).json({
          uploadToken,
          inspection,
        });
      } catch (error) {
        if (tempPath && fs.existsSync(tempPath)) {
          try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
        }
        res.status(400).json({
          error: error instanceof Error ? error.message : 'تعذر فحص ملف APK المرفوع.',
        });
      }
    },
  );

  app.get('/api/store/my-apps', requireAuth, async (req: AuthRequest, res) => {
    try {
      const myRows = await db
        .select()
        .from(storeApps)
        .where(eq(storeApps.ownerUserId, req.dbUser!.id))
        .orderBy(desc(storeApps.createdAt));

      const allUpdates = await db
        .select()
        .from(storeAppUpdates)
        .where(eq(storeAppUpdates.ownerUserId, req.dbUser!.id))
        .orderBy(desc(storeAppUpdates.createdAt));

      const apps = myRows.map((r) =>
        serializeApp(r, {
          includePrivate: true,
          updates: allUpdates.filter((u) => u.storeAppId === r.id),
        }),
      );

      res.setHeader('Cache-Control', 'no-store');
      res.json({ apps });
    } catch (error) {
      console.error('My store apps fetch failed:', error);
      res.status(500).json({ error: 'تعذر جلب تطبيقاتك.' });
    }
  });

  app.post('/api/store/apps', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = (req.body || {}) as {
        appName?: string;
        shortDescription?: string;
        fullDescription?: string;
        category?: string;
        developerName?: string;
        versionName?: string;
        iconUrl?: string;
        iconThumbUrl?: string;
        screenshots?: string[];
        apkUploadToken?: string;
      };

      const appName = String(body.appName || '').trim().slice(0, 80);
      const shortDescription = String(body.shortDescription || '').trim().slice(0, 220);
      const fullDescription = String(body.fullDescription || '').trim().slice(0, 5000);
      const developerName = String(body.developerName || req.dbUser!.username || '').trim().slice(0, 80);
      const categoryRaw = String(body.category || 'tools').trim().toLowerCase() as StoreAppCategory;
      const category: StoreAppCategory = VALID_CATEGORIES.has(categoryRaw) ? categoryRaw : 'other';
      const iconUrl = sanitizeImageRef(body.iconUrl);
      const iconThumbUrl = sanitizeImageRef(body.iconThumbUrl) || iconUrl;
      const screenshots = Array.isArray(body.screenshots)
        ? body.screenshots.map(sanitizeImageRef).filter((x): x is string => Boolean(x)).slice(0, 8)
        : [];
      const apkUploadToken = String(body.apkUploadToken || '').trim();

      if (appName.length < 2) {
        res.status(400).json({ error: 'اسم التطبيق مطلوب (حرفان على الأقل).' });
        return;
      }
      if (developerName.length < 2) {
        res.status(400).json({ error: 'اسم المطور مطلوب.' });
        return;
      }
      if (fullDescription.length < 15) {
        res.status(400).json({ error: 'يرجى كتابة وصف كامل للتطبيق (15 حرفاً على الأقل).' });
        return;
      }
      if (!iconUrl) {
        res.status(400).json({ error: 'يرجى رفع أيقونة صالحة للتطبيق.' });
        return;
      }
      if (screenshots.length < 3) {
        res.status(400).json({ error: 'يجب رفع 3 صور على الأقل من داخل التطبيق قبل الإرسال.' });
        return;
      }
      if (!apkUploadToken) {
        res.status(400).json({ error: 'يرجى رفع ملف APK وفحصه أولاً.' });
        return;
      }

      const stagedRows = await db
        .select()
        .from(storeStagedApks)
        .where(
          and(
            eq(storeStagedApks.uploadToken, apkUploadToken),
            eq(storeStagedApks.ownerUserId, req.dbUser!.id),
          ),
        )
        .limit(1);

      if (stagedRows.length === 0 || stagedRows[0].consumed) {
        res.status(400).json({ error: 'ملف APK المرفوع غير صالح أو تم استخدامه مسبقاً.' });
        return;
      }
      const staged = stagedRows[0];
      const apkFullPath = safeApkPath(staged.apkFileName);
      if (!apkFullPath || !fs.existsSync(apkFullPath)) {
        res.status(400).json({ error: 'ملف APK غير موجود على الخادم. يرجى إعادة رفعه.' });
        return;
      }

      // Ensure unique slug and record strictly as pending_review (NEVER auto-published!)
      const slug = slugifyAppName(appName);
      const effectiveShort = shortDescription || fullDescription.slice(0, 140);
      const effectiveVersionName = String(body.versionName || staged.versionName || '1.0.0').trim().slice(0, 32);

      const inserted = await db
        .insert(storeApps)
        .values({
          slug,
          ownerUserId: req.dbUser!.id,
          developerName,
          developerEmail: req.dbUser!.email,
          appName,
          shortDescription: effectiveShort,
          fullDescription,
          category,
          iconUrl,
          iconThumbUrl,
          screenshots,
          packageName: staged.packageName,
          versionName: effectiveVersionName,
          versionCode: Math.max(1, staged.versionCode || 1),
          apkFileName: staged.apkFileName,
          apkSizeBytes: staged.apkSizeBytes,
          apkSha256: staged.apkSha256,
          signingCertSha256: staged.signingCertSha256 ?? null,
          minSdk: staged.minSdk ?? null,
          targetSdk: staged.targetSdk ?? null,
          inspectionReport: staged.inspectionReport ?? null,
          status: 'pending_review',
          isFeatured: false,
          downloadsCount: 0,
        })
        .returning();

      await db
        .update(storeStagedApks)
        .set({ consumed: true })
        .where(eq(storeStagedApks.id, staged.id));

      if (opts?.bindMediaAssets) {
        await opts.bindMediaAssets(req.dbUser!.id, null, [iconUrl, iconThumbUrl, ...screenshots]);
      }

      const created = inserted[0];
      const origin = resolveOrigin(req);
      const approveToken = await createActionToken({ storeAppId: created.id, action: 'approve' });
      const rejectToken = await createActionToken({ storeAppId: created.id, action: 'reject' });
      const adminEmail = await resolveAdminNotificationEmail();

      void sendAdminNewAppEmail({
        adminEmail,
        storeAppId: created.id,
        appName: created.appName,
        developerName: created.developerName,
        shortDescription: created.shortDescription,
        packageName: created.packageName,
        versionName: created.versionName,
        versionCode: created.versionCode,
        apkSizeBytes: created.apkSizeBytes,
        signatureVerified: Boolean((created.inspectionReport as StoreApkInspection | null)?.signatureVerified),
        iconUrl: created.iconUrl.startsWith('/') ? `${origin}${created.iconUrl}` : created.iconUrl,
        screenshots: (created.screenshots || []).map((u) => (u.startsWith('/') ? `${origin}${u}` : u)),
        reviewUrl: `${origin}/?view=admin&adminTab=store&reviewApp=${created.id}`,
        previewUrl: `${origin}/?view=store&app=${encodeURIComponent(created.slug)}`,
        approveUrl: `${origin}/api/store/email-action/${approveToken}`,
        rejectUrl: `${origin}/api/store/email-action/${rejectToken}`,
      });

      triggerDebouncedBackup('store_app_submit');
      res.status(201).json({
        app: serializeApp(created, { includePrivate: true, updates: [] }),
        smtpConfigured: isSmtpConfigured(),
      });
    } catch (error) {
      console.error('Store submission failed:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'تعذر إرسال التطبيق للمراجعة.' });
    }
  });

  app.post('/api/store/apps/:id/updates', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف التطبيق غير صالح.' });
      return;
    }
    try {
      const rows = await db.select().from(storeApps).where(eq(storeApps.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'التطبيق غير موجود.' });
        return;
      }
      const parentApp = rows[0];
      if (parentApp.ownerUserId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح برفع تحديث لهذا التطبيق.' });
        return;
      }

      const body = (req.body || {}) as {
        apkUploadToken?: string;
        versionName?: string;
        changelog?: string;
      };
      const apkUploadToken = String(body.apkUploadToken || '').trim();
      const changelog = String(body.changelog || '').trim().slice(0, 3000);
      if (!apkUploadToken) {
        res.status(400).json({ error: 'يرجى رفع ملف APK الجديد وفحصه أولاً.' });
        return;
      }
      if (changelog.length < 5) {
        res.status(400).json({ error: 'يرجى كتابة وصف التعديلات الجديدة في هذا الإصدار.' });
        return;
      }

      const stagedRows = await db
        .select()
        .from(storeStagedApks)
        .where(
          and(
            eq(storeStagedApks.uploadToken, apkUploadToken),
            eq(storeStagedApks.ownerUserId, req.dbUser!.id),
          ),
        )
        .limit(1);

      if (stagedRows.length === 0 || stagedRows[0].consumed) {
        res.status(400).json({ error: 'ملف APK المرفوع غير صالح أو تم استخدامه مسبقاً.' });
        return;
      }
      const staged = stagedRows[0];
      const inspection = (staged.inspectionReport as StoreApkInspection | null) ?? {
        valid: true,
        packageName: staged.packageName,
        versionName: staged.versionName,
        versionCode: staged.versionCode,
        fileSizeBytes: staged.apkSizeBytes,
        sha256: staged.apkSha256,
        signingCertSha256: staged.signingCertSha256,
        signatureVerified: Boolean(staged.signingCertSha256),
        permissions: [],
        entriesCount: 0,
        warnings: [],
        errors: [],
        inspectedWith: [],
      };

      const compat = checkUpdateCompatibility({
        originalPackageName: parentApp.packageName,
        originalVersionCode: parentApp.versionCode,
        originalSigningCertSha256: parentApp.signingCertSha256,
        candidate: inspection,
      });

      if (!compat.compatible) {
        res.status(400).json({
          error: compat.reasons[0] || 'التحديث غير متوافق مع التطبيق الأصلي.',
          compatibility: compat,
        });
        return;
      }

      const effectiveVersionName = String(body.versionName || staged.versionName || '').trim().slice(0, 32);
      const inserted = await db
        .insert(storeAppUpdates)
        .values({
          storeAppId: parentApp.id,
          ownerUserId: req.dbUser!.id,
          packageName: staged.packageName,
          versionName: effectiveVersionName || staged.versionName,
          versionCode: staged.versionCode,
          changelog,
          apkFileName: staged.apkFileName,
          apkSizeBytes: staged.apkSizeBytes,
          apkSha256: staged.apkSha256,
          signingCertSha256: staged.signingCertSha256 ?? null,
          minSdk: staged.minSdk ?? null,
          targetSdk: staged.targetSdk ?? null,
          inspectionReport: staged.inspectionReport ?? null,
          packageMatches: compat.packageMatches,
          signatureMatches: compat.signatureMatches,
          versionCodeHigher: compat.versionCodeHigher,
          status: 'pending_review',
        })
        .returning();

      await db
        .update(storeStagedApks)
        .set({ consumed: true })
        .where(eq(storeStagedApks.id, staged.id));

      const upd = inserted[0];
      const origin = resolveOrigin(req);
      const approveToken = await createActionToken({ storeAppId: parentApp.id, storeUpdateId: upd.id, action: 'approve' });
      const rejectToken = await createActionToken({ storeAppId: parentApp.id, storeUpdateId: upd.id, action: 'reject' });
      const adminEmail = await resolveAdminNotificationEmail();

      void sendAdminNewUpdateEmail({
        adminEmail,
        storeAppId: parentApp.id,
        storeUpdateId: upd.id,
        appName: parentApp.appName,
        developerName: parentApp.developerName,
        packageName: upd.packageName,
        versionName: upd.versionName,
        versionCode: upd.versionCode,
        changelog: upd.changelog,
        apkSizeBytes: upd.apkSizeBytes,
        signatureMatches: compat.signatureMatches,
        packageMatches: compat.packageMatches,
        reviewUrl: `${origin}/?view=admin&adminTab=store&reviewUpdate=${upd.id}`,
        approveUrl: `${origin}/api/store/email-action/${approveToken}`,
        rejectUrl: `${origin}/api/store/email-action/${rejectToken}`,
      });

      triggerDebouncedBackup('store_update_submit');
      res.status(201).json({
        update: serializeUpdate(upd),
        compatibility: compat,
        smtpConfigured: isSmtpConfigured(),
      });
    } catch (error) {
      console.error('Store update submit failed:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'تعذر إرسال التحديث للمراجعة.' });
    }
  });

  // ---------------------------------------------------------------------------
  // 3. Shared Review Execution (used by Admin Panel & Email Action POST)
  // ---------------------------------------------------------------------------
  async function executeAppReview(params: {
    appId: number;
    decision: 'approve' | 'reject';
    rejectionReason?: string;
    reviewNote?: string;
    isFeatured?: boolean;
    reviewedByUserId?: number | null;
    origin: string;
  }): Promise<StoreApp> {
    const rows = await db.select().from(storeApps).where(eq(storeApps.id, params.appId)).limit(1);
    if (rows.length === 0) throw new Error('التطبيق غير موجود.');
    const target = rows[0];
    const now = new Date();
    const isApprove = params.decision === 'approve';

    const updated = await db
      .update(storeApps)
      .set({
        status: isApprove ? 'approved' : 'rejected',
        rejectionReason: isApprove ? null : String(params.rejectionReason || 'لم يستوفِ التطبيق متطلبات النشر في المتجر.').trim().slice(0, 1000),
        reviewNote: params.reviewNote ? String(params.reviewNote).trim().slice(0, 1000) : target.reviewNote,
        isFeatured: typeof params.isFeatured === 'boolean' ? params.isFeatured : target.isFeatured,
        reviewedByUserId: params.reviewedByUserId ?? null,
        reviewedAt: now,
        publishedAt: isApprove ? target.publishedAt || now : target.publishedAt,
        lastUpdatedAt: isApprove ? now : target.lastUpdatedAt,
        updatedAt: now,
      })
      .where(eq(storeApps.id, params.appId))
      .returning();

    const row = updated[0];
    void sendDeveloperReviewResultEmail({
      developerEmail: row.developerEmail,
      developerName: row.developerName,
      storeAppId: row.id,
      appName: row.appName,
      versionName: row.versionName,
      decision: isApprove ? 'approved' : 'rejected',
      isUpdate: false,
      rejectionReason: row.rejectionReason,
      appUrl: isApprove
        ? `${params.origin}/?view=store&app=${encodeURIComponent(row.slug)}`
        : `${params.origin}/?view=store&storeTab=my-apps`,
    });

    triggerDebouncedBackup('store_app_review');
    return serializeApp(row, { includePrivate: true });
  }

  async function executeUpdateReview(params: {
    updateId: number;
    decision: 'approve' | 'reject';
    rejectionReason?: string;
    reviewedByUserId?: number | null;
    origin: string;
  }): Promise<{ update: StoreAppUpdate; app: StoreApp }> {
    const uRows = await db
      .select()
      .from(storeAppUpdates)
      .where(eq(storeAppUpdates.id, params.updateId))
      .limit(1);
    if (uRows.length === 0) throw new Error('طلب التحديث غير موجود.');
    const updRow = uRows[0];

    const aRows = await db
      .select()
      .from(storeApps)
      .where(eq(storeApps.id, updRow.storeAppId))
      .limit(1);
    if (aRows.length === 0) throw new Error('التطبيق الأصلي غير موجود.');
    const parentApp = aRows[0];

    const now = new Date();
    const isApprove = params.decision === 'approve';

    if (isApprove && (!updRow.packageMatches || !updRow.signatureMatches || !updRow.versionCodeHigher)) {
      throw new Error('لا يمكن قبول هذا التحديث لوجود عدم توافق في اسم الحزمة أو توقيع APK أو رقم الإصدار.');
    }

    const updatedUpd = await db
      .update(storeAppUpdates)
      .set({
        status: isApprove ? 'approved' : 'rejected',
        rejectionReason: isApprove
          ? null
          : String(params.rejectionReason || 'لم يستوفِ التحديث متطلبات المراجعة.').trim().slice(0, 1000),
        reviewedByUserId: params.reviewedByUserId ?? null,
        reviewedAt: now,
      })
      .where(eq(storeAppUpdates.id, updRow.id))
      .returning();

    let finalAppRow = parentApp;
    if (isApprove) {
      const updatedParent = await db
        .update(storeApps)
        .set({
          versionName: updRow.versionName,
          versionCode: updRow.versionCode,
          apkFileName: updRow.apkFileName,
          apkSizeBytes: updRow.apkSizeBytes,
          apkSha256: updRow.apkSha256,
          signingCertSha256: updRow.signingCertSha256 ?? parentApp.signingCertSha256,
          minSdk: updRow.minSdk ?? parentApp.minSdk,
          targetSdk: updRow.targetSdk ?? parentApp.targetSdk,
          inspectionReport: updRow.inspectionReport ?? parentApp.inspectionReport,
          latestChangelog: updRow.changelog,
          lastUpdatedAt: now,
          updatedAt: now,
        })
        .where(eq(storeApps.id, parentApp.id))
        .returning();
      finalAppRow = updatedParent[0];
    }

    void sendDeveloperReviewResultEmail({
      developerEmail: parentApp.developerEmail,
      developerName: parentApp.developerName,
      storeAppId: parentApp.id,
      storeUpdateId: updRow.id,
      appName: parentApp.appName,
      versionName: updRow.versionName,
      decision: isApprove ? 'approved' : 'rejected',
      isUpdate: true,
      rejectionReason: updatedUpd[0].rejectionReason,
      appUrl: isApprove
        ? `${params.origin}/?view=store&app=${encodeURIComponent(parentApp.slug)}`
        : `${params.origin}/?view=store&storeTab=my-apps`,
    });

    triggerDebouncedBackup('store_update_review');
    return {
      update: serializeUpdate(updatedUpd[0]),
      app: serializeApp(finalAppRow, { includePrivate: true }),
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Safe One-Time Email Action Links (GET confirms, POST mutates!)
  // ---------------------------------------------------------------------------
  app.get('/api/store/email-action/:token', async (req, res) => {
    const rawToken = String(req.params.token || '').trim();
    if (rawToken.length < 20) {
      res.status(400).send(renderEmailActionPage({ title: 'رابط غير صالح', message: 'رمز الإجراء غير صحيح.', isError: true }));
      return;
    }
    try {
      const tokenRows = await db
        .select()
        .from(storeActionTokens)
        .where(eq(storeActionTokens.tokenHash, hashToken(rawToken)))
        .limit(1);
      if (tokenRows.length === 0) {
        res.status(404).send(renderEmailActionPage({ title: 'رابط غير موجود', message: 'هذا الرابط غير صالح أو منتهي الصلاحية.', isError: true }));
        return;
      }
      const tok = tokenRows[0];
      if (tok.usedAt) {
        res.status(400).send(renderEmailActionPage({ title: 'تم تنفيذ الإجراء مسبقاً', message: 'لقد تم استخدام هذا الرابط مسبقاً.', isError: true }));
        return;
      }
      if (new Date(tok.expiresAt).getTime() < Date.now()) {
        res.status(400).send(renderEmailActionPage({ title: 'انتهت صلاحية الرابط', message: 'يرجى مراجعة الطلب من داخل لوحة الإدارة.', isError: true }));
        return;
      }

      const appRows = tok.storeAppId
        ? await db.select().from(storeApps).where(eq(storeApps.id, tok.storeAppId)).limit(1)
        : [];
      const appName = appRows[0]?.appName || 'التطبيق';
      const isApprove = tok.action === 'approve';
      const kind = tok.storeUpdateId ? 'التحديث' : 'التطبيق';

      const formHtml = `
        <form method="POST" action="/api/store/email-action/${encodeURIComponent(rawToken)}" style="display:flex;flex-direction:column;gap:12px;">
          ${
            isApprove
              ? ''
              : `<label style="font-size:13px;color:#cbd5e1;">سبب الرفض (يُرسل إلى صاحب التطبيق):</label>
                 <textarea name="rejectionReason" rows="3" required style="width:100%;box-sizing:border-box;padding:10px;border-radius:10px;border:1px solid #334155;background:#07101f;color:#fff;font-family:inherit;font-size:13px;" placeholder="اكتب سبب الرفض بوضوح..."></textarea>`
          }
          <button type="submit" style="padding:12px 18px;border:0;border-radius:10px;background:${isApprove ? '#059669' : '#dc2626'};color:#fff;font-weight:700;font-size:14px;cursor:pointer;">
            ${isApprove ? `تأكيد قبول ونشر ${kind}` : `تأكيد رفض ${kind}`}
          </button>
        </form>
      `;

      res.setHeader('Cache-Control', 'no-store');
      res.send(
        renderEmailActionPage({
          title: isApprove ? `تأكيد قبول ${kind}: ${appName}` : `تأكيد رفض ${kind}: ${appName}`,
          message: isApprove
            ? `عند التأكيد سيتم نشر ${kind} مباشرة داخل App Builder Store وإرسال إشعار للمطور.`
            : `عند التأكيد سيتم رفض ${kind} وإرسال سبب الرفض للمطور عبر البريد الإلكتروني.`,
          formHtml,
        }),
      );
    } catch (err) {
      console.error('Email action GET failed:', err);
      res.status(500).send(renderEmailActionPage({ title: 'خطأ في الخادم', message: 'تعذر معالجة الرابط حالياً.', isError: true }));
    }
  });

  app.post(
    '/api/store/email-action/:token',
    express.urlencoded({ extended: false }),
    async (req, res) => {
      const rawToken = String(req.params.token || '').trim();
      const origin = resolveOrigin(req);
      try {
        const tokenRows = await db
          .select()
          .from(storeActionTokens)
          .where(eq(storeActionTokens.tokenHash, hashToken(rawToken)))
          .limit(1);
        if (tokenRows.length === 0 || tokenRows[0].usedAt || new Date(tokenRows[0].expiresAt).getTime() < Date.now()) {
          res.status(400).send(renderEmailActionPage({ title: 'رابط غير صالح', message: 'انتهت صلاحية هذا الرابط أو تم استخدامه مسبقاً.', isError: true, appLink: origin }));
          return;
        }
        const tok = tokenRows[0];
        const decision = tok.action === 'approve' ? 'approve' : 'reject';
        const rejectionReason = String((req.body as { rejectionReason?: string })?.rejectionReason || '').trim();

        if (tok.storeUpdateId) {
          await executeUpdateReview({
            updateId: tok.storeUpdateId,
            decision,
            rejectionReason: rejectionReason || undefined,
            origin,
          });
        } else if (tok.storeAppId) {
          await executeAppReview({
            appId: tok.storeAppId,
            decision,
            rejectionReason: rejectionReason || undefined,
            origin,
          });
        }

        await db
          .update(storeActionTokens)
          .set({ usedAt: new Date() })
          .where(eq(storeActionTokens.id, tok.id));

        res.send(
          renderEmailActionPage({
            title: decision === 'approve' ? 'تم القبول والنشر بنجاح' : 'تم تسجيل الرفض بنجاح',
            message:
              decision === 'approve'
                ? 'تم نشر التطبيق/التحديث في المتجر وإشعار صاحبه بالبريد الإلكتروني.'
                : 'تم رفض الطلب وإرسال سبب الرفض لصاحب التطبيق.',
            appLink: `${origin}/?view=store`,
          }),
        );
      } catch (err) {
        res.status(400).send(
          renderEmailActionPage({
            title: 'تعذر إتمام الإجراء',
            message: err instanceof Error ? err.message : 'حدث خطأ غير متوقع.',
            isError: true,
            appLink: origin,
          }),
        );
      }
    },
  );

  // ---------------------------------------------------------------------------
  // 5. Admin Review Panel Routes (strict requireAdmin RBAC)
  // ---------------------------------------------------------------------------
  app.get('/api/admin/store/overview', requireAuth, requireAdmin, async (_req: AuthRequest, res) => {
    try {
      const [allApps, allUpdates, emailLogs] = await Promise.all([
        db.select().from(storeApps).orderBy(desc(storeApps.createdAt)),
        db.select().from(storeAppUpdates).orderBy(desc(storeAppUpdates.createdAt)),
        db.select().from(storeEmailLogs).orderBy(desc(storeEmailLogs.createdAt)).limit(50),
      ]);

      const apps = allApps.map((r) =>
        serializeApp(r, {
          includePrivate: true,
          updates: allUpdates.filter((u) => u.storeAppId === r.id),
        }),
      );

      const updates = allUpdates.map((u) => {
        const parent = allApps.find((a) => a.id === u.storeAppId);
        return {
          ...serializeUpdate(u),
          appName: parent?.appName || '',
          appIconUrl: parent?.iconUrl || '',
          developerName: parent?.developerName || '',
          currentVersionName: parent?.versionName || '',
          currentVersionCode: parent?.versionCode || 1,
        };
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        apps,
        updates,
        emailLogs: emailLogs.map((l) => ({
          id: l.id,
          recipientEmail: l.recipientEmail,
          subject: l.subject,
          emailType: l.emailType,
          storeAppId: l.storeAppId ?? null,
          storeUpdateId: l.storeUpdateId ?? null,
          status: l.status,
          errorMessage: l.errorMessage ?? null,
          htmlBody: l.htmlBody,
          createdAt: new Date(l.createdAt).toISOString(),
        })),
        smtpConfigured: isSmtpConfigured(),
        adminEmail: await resolveAdminNotificationEmail(),
      });
    } catch (error) {
      console.error('Admin store overview failed:', error);
      res.status(500).json({ error: 'تعذر تحميل لوحة مراجعة المتجر.' });
    }
  });

  app.get('/api/admin/store/apps/:id/download', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    const rows = await db.select().from(storeApps).where(eq(storeApps.id, id)).limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'التطبيق غير موجود.' });
      return;
    }
    const filePath = safeApkPath(rows[0].apkFileName);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'ملف APK غير موجود.' });
      return;
    }
    streamApkDownload(res, filePath, `REVIEW-${rows[0].packageName}-v${rows[0].versionName}.apk`);
  });

  app.get('/api/admin/store/updates/:updateId/download', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const updateId = Number(req.params.updateId);
    if (!Number.isInteger(updateId) || updateId <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    const rows = await db.select().from(storeAppUpdates).where(eq(storeAppUpdates.id, updateId)).limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'التحديث غير موجود.' });
      return;
    }
    const filePath = safeApkPath(rows[0].apkFileName);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'ملف APK للتحديث غير موجود.' });
      return;
    }
    streamApkDownload(res, filePath, `UPDATE-REVIEW-${rows[0].packageName}-v${rows[0].versionName}.apk`);
  });

  app.post('/api/admin/store/apps/:id/review', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    const body = (req.body || {}) as {
      decision?: 'approve' | 'reject';
      rejectionReason?: string;
      reviewNote?: string;
      isFeatured?: boolean;
    };
    if (body.decision !== 'approve' && body.decision !== 'reject') {
      res.status(400).json({ error: 'قرار المراجعة غير صالح.' });
      return;
    }
    if (body.decision === 'reject' && !String(body.rejectionReason || '').trim()) {
      res.status(400).json({ error: 'يرجى كتابة سبب الرفض ليصل لصاحب التطبيق.' });
      return;
    }
    try {
      const updated = await executeAppReview({
        appId: id,
        decision: body.decision,
        rejectionReason: body.rejectionReason,
        reviewNote: body.reviewNote,
        isFeatured: body.isFeatured,
        reviewedByUserId: req.dbUser!.id,
        origin: resolveOrigin(req),
      });
      res.json({ app: updated });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'تعذر تنفيذ المراجعة.' });
    }
  });

  app.patch('/api/admin/store/apps/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    const body = (req.body || {}) as { isFeatured?: boolean; status?: 'approved' | 'suspended' };
    try {
      const rows = await db.select().from(storeApps).where(eq(storeApps.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'التطبيق غير موجود.' });
        return;
      }
      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (typeof body.isFeatured === 'boolean') patch.isFeatured = body.isFeatured;
      if (body.status === 'approved' || body.status === 'suspended') patch.status = body.status;

      const updated = await db
        .update(storeApps)
        .set(patch)
        .where(eq(storeApps.id, id))
        .returning();
      triggerDebouncedBackup('store_app_patch');
      res.json({ app: serializeApp(updated[0], { includePrivate: true }) });
    } catch (error) {
      res.status(500).json({ error: 'تعذر تحديث حالة التطبيق.' });
    }
  });

  app.post('/api/admin/store/updates/:updateId/review', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const updateId = Number(req.params.updateId);
    if (!Number.isInteger(updateId) || updateId <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    const body = (req.body || {}) as { decision?: 'approve' | 'reject'; rejectionReason?: string };
    if (body.decision !== 'approve' && body.decision !== 'reject') {
      res.status(400).json({ error: 'قرار المراجعة غير صالح.' });
      return;
    }
    if (body.decision === 'reject' && !String(body.rejectionReason || '').trim()) {
      res.status(400).json({ error: 'يرجى كتابة سبب رفض التحديث.' });
      return;
    }
    try {
      const result = await executeUpdateReview({
        updateId,
        decision: body.decision,
        rejectionReason: body.rejectionReason,
        reviewedByUserId: req.dbUser!.id,
        origin: resolveOrigin(req),
      });
      res.json(result);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'تعذر مراجعة التحديث.' });
    }
  });

  app.delete('/api/admin/store/apps/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const rows = await db.select().from(storeApps).where(eq(storeApps.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'التطبيق غير موجود.' });
        return;
      }
      const updates = await db.select().from(storeAppUpdates).where(eq(storeAppUpdates.storeAppId, id));
      const filesToDelete = new Set<string>([rows[0].apkFileName, ...updates.map((u) => u.apkFileName)]);
      await db.delete(storeApps).where(eq(storeApps.id, id));
      for (const f of filesToDelete) {
        const p = safeApkPath(f);
        if (p && fs.existsSync(p)) {
          try { fs.unlinkSync(p); } catch { /* ignore */ }
        }
      }
      triggerDebouncedBackup('store_app_delete');
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'تعذر حذف التطبيق.' });
    }
  });
}
