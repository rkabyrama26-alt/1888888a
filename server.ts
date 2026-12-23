import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import express from 'express';
import dotenv from 'dotenv';
import JSZip from 'jszip';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, isPostgresActive } from './src/db/index.ts';
import {
  adminCredentials,
  ads,
  appAnalyticsEvents,
  appDevices,
  appNotifications,
  builds,
  dailyStats,
  deletionAuditLogs,
  passwordResets,
  plans,
  projects,
  storeActionTokens,
  storeApps,
  storeAppUpdates,
  storeEmailLogs,
  storeStagedApks,
  supportTickets,
  templates,
  users,
} from './src/db/schema.ts';
import {
  ADMIN_BOOTSTRAP_EMAIL,
  getDefaultFreePlanId,
  hashPassword,
  optionalAuth,
  requireAdmin,
  requireAuth,
  resolveOptionalAuthUser,
  sha256Hex,
  signDownloadTicket,
  signSessionToken,
  verifyDownloadTicket,
  verifyPassword,
  type AuthRequest,
} from './server/auth.ts';
import { registerStoreRoutes } from './server/store-routes.ts';
import { ensureDatabaseSeeded } from './server/seed.ts';
import { generateProjectCodeWithAI } from './server/gemini.ts';
import {
  BUILD_OUTPUT_DIR,
  detectToolchain,
  prewarmToolchainInBackground,
  runAndroidBuildWorker,
} from './server/build-engine.ts';
import { enqueueBuildJob } from './server/build-queue.ts';
import {
  encryptSecret,
  generateKeystoreFile,
  getProjectKeystorePath,
  readKeystoreFingerprint,
} from './server/keystore.ts';
import { KEYSTORES_DIR, UPLOADS_DIR, WORKSPACES_DIR } from './server/storage-paths.ts';
import {
  createBackupSnapshotAsync,
  listBackupSnapshots,
  scheduleAutoBackups,
  setDatabaseSnapshotProvider,
  triggerDebouncedBackup,
} from './server/backup.ts';
import { createStarterProjectFiles } from './src/data/project-starters.ts';
import {
  decodeAnyDataUrlPayload,
  decodeRawBinaryUpload,
  processAndSaveAppIcon,
  processAndSaveGeneralImage,
} from './server/image-processor.ts';
import {
  backfillAndHydrateAllMedia,
  bindMediaAssetsToProject,
  deleteMediaAsset,
  ensureMediaFileOnDisk,
  expandIconVariantFileNames,
  extractSafeUploadNameFromAnyUrl,
  persistMediaFile,
  SAFE_MEDIA_FILENAME_RE,
  verifyProjectMediaIntegrity,
} from './server/media-store.ts';
import {
  checkOtaRateLimit,
  checkPlanQuota,
  classifyUpdateTargetDevices,
  dedupeProjects,
  detectStackFromFiles,
  extractUploadFileNamesFromRefs,
  getStackBuildCapability,
  hasAppIdentityChanged,
  hasOtaPayloadChanged,
  isPreviewTelemetryEvent,
  normalizeIdeMetadata,
  sanitizeExternalUrl,
  sanitizeProjectFilePath,
  shouldSendAutoUpdateNotification,
  validatePackageName,
  validateVersionName,
} from './src/utils/builder-logic.ts';
import {
  assertApprovedScanForConversion,
  buildWebsiteWrapperFiles,
  getOrCreateOwnershipChallenge,
  getSavedScanReport,
  runWebsiteSecurityScan,
  updateScanOwnershipStatus,
  verifyDomainOwnership,
} from './server/url-security-scanner.ts';

const execFileAsync = promisify(execFile);
import type {
  AppAnalyticsEventType,
  AppAnalyticsSummary,
  IdeProjectMetadata,
  ProjectFile,
  ProjectSigningConfig,
  ProjectStack,
} from './src/types/app-builder.ts';

dotenv.config();

const PORT = 3000;

const ALLOWED_STACKS = new Set<ProjectStack>(['java', 'kotlin', 'flutter', 'web']);

function normalizeStack(raw: unknown): ProjectStack {
  if (typeof raw === 'string' && ALLOWED_STACKS.has(raw as ProjectStack)) {
    return raw as ProjectStack;
  }
  return 'kotlin';
}

function sanitizeProjectFiles(rawFiles: unknown): ProjectFile[] {
  if (!Array.isArray(rawFiles)) return [];
  const seen = new Set<string>();
  const clean: ProjectFile[] = [];
  for (const item of rawFiles) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { path?: unknown; content?: unknown };
    if (typeof rec.path !== 'string' || typeof rec.content !== 'string') continue;
    const safePath = sanitizeProjectFilePath(rec.path);
    if (!safePath || seen.has(safePath)) continue;
    seen.add(safePath);
    clean.push({
      path: safePath,
      content: rec.content.slice(0, 500_000),
    });
    if (clean.length >= 120) break;
  }
  return clean;
}

const runtimeSseClients = new Map<string, Set<express.Response>>();

function appendVersionParams(rawUrl: string | null | undefined, version: number, timestampMs: number): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed === '#' || /^data:|^blob:|^javascript:/i.test(trimmed)) return trimmed || null;
  try {
    const hashIdx = trimmed.indexOf('#');
    const hashPart = hashIdx >= 0 ? trimmed.slice(hashIdx) : '';
    const withoutHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
    const qIdx = withoutHash.indexOf('?');
    const basePart = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;
    const params = new URLSearchParams(qIdx >= 0 ? withoutHash.slice(qIdx + 1) : '');
    params.set('v', String(Math.max(1, Number(version) || 1)));
    params.set('t', String(Math.max(1, Number(timestampMs) || Date.now())));
    return `${basePart}?${params.toString()}${hashPart}`;
  } catch {
    const sep = trimmed.includes('?') ? '&' : '?';
    return `${trimmed}${sep}v=${Math.max(1, Number(version) || 1)}&t=${Math.max(1, Number(timestampMs) || Date.now())}`;
  }
}

function broadcastRuntimeEvent(packageName: string, event: string, payload: unknown): void {
  const clients = runtimeSseClients.get(packageName);
  if (!clients || clients.size === 0) return;
  const serialized = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    try {
      res.write(serialized);
    } catch {
      clients.delete(res);
    }
  }
}

const platformStatsSseClients = new Set<express.Response>();

async function ensureProjectsUniqueIndex(): Promise<void> {
  if (!isPostgresActive) return;
  try {
    // 1. If the unique index already exists (created by schema migration), nothing to do
    const idxCheck = await db.execute(sql`
      SELECT 1
      FROM pg_indexes
      WHERE schemaname = current_schema()
        AND tablename = 'projects'
        AND indexname = 'projects_user_package_unique'
      LIMIT 1
    `);
    const idxRows = (idxCheck as { rows?: unknown[] }).rows || [];
    if (idxRows.length > 0) return;

    // 2. Only run DDL when the current DB role owns the projects table (prevents 42501 aclcheck_error)
    const ownerCheck = await db.execute(sql`
      SELECT 1
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema()
        AND c.relname = 'projects'
        AND pg_catalog.pg_get_userbyid(c.relowner) = current_user
      LIMIT 1
    `);
    const ownerRows = (ownerCheck as { rows?: unknown[] }).rows || [];
    if (ownerRows.length === 0) return;

    await db.execute(sql`
      DELETE FROM projects p
      USING (
        SELECT id,
               ROW_NUMBER() OVER (
                 PARTITION BY user_id, LOWER(TRIM(package_name))
                 ORDER BY updated_at DESC, id DESC
               ) AS rn
        FROM projects
      ) ranked
      WHERE p.id = ranked.id AND ranked.rn > 1
    `);
    await db.execute(sql`
      UPDATE projects
      SET package_name = LOWER(TRIM(package_name))
      WHERE package_name <> LOWER(TRIM(package_name))
    `);
    await db.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS "projects_user_package_unique"
      ON "projects" USING btree ("user_id", "package_name")
    `);
  } catch (err: any) {
    const code = err?.code || err?.cause?.code;
    if (code === '42501') return;
    console.warn('ensureProjectsUniqueIndex warning:', err);
  }
}

async function ensureStoreTablesExist(): Promise<void> {
  if (!isPostgresActive) return;
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "store_apps" (
        "id" serial PRIMARY KEY NOT NULL,
        "slug" text NOT NULL UNIQUE,
        "owner_user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
        "developer_name" text NOT NULL,
        "developer_email" text NOT NULL,
        "app_name" text NOT NULL,
        "short_description" text NOT NULL,
        "full_description" text NOT NULL,
        "category" text DEFAULT 'tools' NOT NULL,
        "icon_url" text NOT NULL,
        "icon_thumb_url" text,
        "screenshots" jsonb DEFAULT '[]'::jsonb NOT NULL,
        "package_name" text NOT NULL,
        "version_name" text NOT NULL,
        "version_code" integer DEFAULT 1 NOT NULL,
        "apk_file_name" text NOT NULL,
        "apk_size_bytes" integer DEFAULT 0 NOT NULL,
        "apk_sha256" text NOT NULL,
        "signing_cert_sha256" text,
        "min_sdk" integer,
        "target_sdk" integer,
        "inspection_report" jsonb,
        "status" text DEFAULT 'pending_review' NOT NULL,
        "is_featured" boolean DEFAULT false NOT NULL,
        "rejection_reason" text,
        "review_note" text,
        "reviewed_by_user_id" integer REFERENCES "users"("id") ON DELETE set null,
        "reviewed_at" timestamp,
        "downloads_count" integer DEFAULT 0 NOT NULL,
        "latest_changelog" text,
        "published_at" timestamp,
        "last_updated_at" timestamp DEFAULT now() NOT NULL,
        "created_at" timestamp DEFAULT now() NOT NULL,
        "updated_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "store_app_updates" (
        "id" serial PRIMARY KEY NOT NULL,
        "store_app_id" integer NOT NULL REFERENCES "store_apps"("id") ON DELETE cascade,
        "owner_user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
        "package_name" text NOT NULL,
        "version_name" text NOT NULL,
        "version_code" integer NOT NULL,
        "changelog" text NOT NULL,
        "apk_file_name" text NOT NULL,
        "apk_size_bytes" integer DEFAULT 0 NOT NULL,
        "apk_sha256" text NOT NULL,
        "signing_cert_sha256" text,
        "min_sdk" integer,
        "target_sdk" integer,
        "inspection_report" jsonb,
        "package_matches" boolean DEFAULT false NOT NULL,
        "signature_matches" boolean DEFAULT false NOT NULL,
        "version_code_higher" boolean DEFAULT false NOT NULL,
        "status" text DEFAULT 'pending_review' NOT NULL,
        "rejection_reason" text,
        "reviewed_by_user_id" integer REFERENCES "users"("id") ON DELETE set null,
        "reviewed_at" timestamp,
        "created_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "store_email_logs" (
        "id" serial PRIMARY KEY NOT NULL,
        "recipient_email" text NOT NULL,
        "subject" text NOT NULL,
        "email_type" text NOT NULL,
        "store_app_id" integer REFERENCES "store_apps"("id") ON DELETE set null,
        "store_update_id" integer REFERENCES "store_app_updates"("id") ON DELETE set null,
        "status" text DEFAULT 'queued_no_smtp' NOT NULL,
        "error_message" text,
        "html_body" text NOT NULL,
        "created_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "store_action_tokens" (
        "id" serial PRIMARY KEY NOT NULL,
        "token_hash" text NOT NULL UNIQUE,
        "store_app_id" integer REFERENCES "store_apps"("id") ON DELETE cascade,
        "store_update_id" integer REFERENCES "store_app_updates"("id") ON DELETE cascade,
        "action" text NOT NULL,
        "expires_at" timestamp NOT NULL,
        "used_at" timestamp,
        "created_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "store_staged_apks" (
        "id" serial PRIMARY KEY NOT NULL,
        "upload_token" text NOT NULL UNIQUE,
        "owner_user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
        "apk_file_name" text NOT NULL,
        "original_file_name" text NOT NULL,
        "apk_size_bytes" integer NOT NULL,
        "apk_sha256" text NOT NULL,
        "package_name" text NOT NULL,
        "version_name" text NOT NULL,
        "version_code" integer NOT NULL,
        "signing_cert_sha256" text,
        "min_sdk" integer,
        "target_sdk" integer,
        "inspection_report" jsonb,
        "consumed" boolean DEFAULT false NOT NULL,
        "created_at" timestamp DEFAULT now() NOT NULL
      )
    `);
  } catch (err: any) {
    const code = err?.code || err?.cause?.code;
    if (code === '42501') return;
    console.warn('ensureStoreTablesExist warning:', err);
  }
}

async function materializeEmbeddedImages(
  userId: number,
  rawAppConfig: Partial<IdeProjectMetadata> | undefined,
): Promise<Partial<IdeProjectMetadata> | undefined> {
  if (!rawAppConfig || typeof rawAppConfig !== 'object') return rawAppConfig;
  const next: Partial<IdeProjectMetadata> = { ...rawAppConfig };

  // Convert any raw data: appIcon (any format/size) into Android-ready /uploads PNG + WebP
  if (typeof next.appIcon === 'string' && next.appIcon.trim().startsWith('data:')) {
    const decoded = decodeAnyDataUrlPayload({ dataUrl: next.appIcon.trim() });
    if (decoded) {
      try {
        const saved = await processAndSaveAppIcon(userId, decoded.buf, decoded.extHint);
        next.appIcon = saved.url;
        next.appIconThumb = saved.webpUrl || saved.thumbUrl;
      } catch (err) {
        console.warn('materializeEmbeddedImages icon warning:', err);
      }
    }
  }

  // Convert any raw data: image splashMediaUrl (any format/size) into Android-ready /uploads PNG
  if (
    typeof next.splashMediaUrl === 'string' &&
    next.splashMediaUrl.trim().startsWith('data:') &&
    !next.splashMediaUrl.trim().toLowerCase().startsWith('data:video/')
  ) {
    const decoded = decodeAnyDataUrlPayload({ dataUrl: next.splashMediaUrl.trim() });
    if (decoded) {
      try {
        const saved = await processAndSaveGeneralImage(`media_${userId}`, decoded.buf, decoded.extHint, 1600);
        next.splashMediaUrl = saved.url;
        next.splashMediaType = 'image';
      } catch (err) {
        console.warn('materializeEmbeddedImages splash warning:', err);
      }
    }
  }

  return next;
}

async function hydrateProjectMediaForBuild(
  proj: { userId: number; appConfig?: IdeProjectMetadata | null; files?: ProjectFile[] | null },
  serverBaseUrl?: string,
): Promise<void> {
  const cfg = proj.appConfig || ({} as IdeProjectMetadata);
  const fileContents = Array.isArray(proj.files)
    ? proj.files
        .filter((f) => typeof f?.content === 'string' && /uploads\//i.test(f.content))
        .map((f) => f.content)
    : [];
  const candidates = extractUploadFileNamesFromRefs([
    cfg.appIcon,
    cfg.appIconThumb,
    cfg.splashMediaUrl,
    ...fileContents,
  ]);
  for (const name of candidates) {
    await ensureMediaFileOnDisk(name);
  }
  const allRefs = [cfg.appIcon, cfg.appIconThumb, cfg.splashMediaUrl, ...fileContents];
  for (const ref of allRefs) {
    if (typeof ref !== 'string') continue;
    const directUpload = extractSafeUploadNameFromAnyUrl(ref);
    if (directUpload) {
      await ensureMediaFileOnDisk(directUpload);
    }
    const re = /\/?(?:api\/)?uploads\/([a-zA-Z0-9_-]+\.(?:png|jpg|jpeg|jfif|webp|gif|bmp|tiff|tif|avif|heic|heif|svg|ico|mp4|webm|mov|m4v))/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(ref)) !== null) {
      await ensureMediaFileOnDisk(m[1]);
    }
  }
  void serverBaseUrl;
}

async function queryTotalAppsCount(): Promise<number> {
  if (isPostgresActive) {
    const res = await db.execute(
      sql`SELECT COUNT(*)::int AS count FROM (SELECT DISTINCT user_id, LOWER(package_name) FROM projects) AS dedup_projects`,
    );
    const rows = (res as { rows?: Array<{ count?: number | string }> }).rows || [];
    return Math.max(0, Number(rows[0]?.count) || 0);
  }
  const rows = await db.select({ userId: projects.userId, packageName: projects.packageName }).from(projects);
  const uniq = new Set(rows.map((r) => `${r.userId}:${String(r.packageName || '').trim().toLowerCase()}`));
  return uniq.size;
}

async function broadcastPlatformAppsCount(): Promise<void> {
  if (platformStatsSseClients.size === 0) return;
  try {
    const totalApps = await queryTotalAppsCount();
    const serialized = `event: apps_count\ndata: ${JSON.stringify({ totalApps, updatedAtMs: Date.now() })}\n\n`;
    for (const client of platformStatsSseClients) {
      try {
        client.write(serialized);
      } catch {
        platformStatsSseClients.delete(client);
      }
    }
  } catch (err) {
    console.error('Broadcast platform apps count failed:', err);
  }
}

function resolveRequestOrigin(req: express.Request): string {
  const envUrl = (process.env['APP_URL'] || '').trim();
  if (/^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const host = (req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`).split(',')[0].trim();
  return `${proto}://${host}`.replace(/\/+$/, '');
}

function hasValidImageMagicBytes(buf: Buffer, ext: 'png' | 'jpg' | 'webp'): boolean {
  if (buf.length < 12) return false;
  if (ext === 'png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (ext === 'jpg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  return (
    buf.slice(0, 4).toString('ascii') === 'RIFF' &&
    buf.slice(8, 12).toString('ascii') === 'WEBP'
  );
}

function hasValidVideoMagicBytes(buf: Buffer, ext: 'mp4' | 'webm'): boolean {
  if (buf.length < 16) return false;
  if (ext === 'mp4') {
    return buf.slice(4, 8).toString('ascii') === 'ftyp';
  }
  return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
}

const UPLOAD_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.tiff': 'image/tiff',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.jfif': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
};

const ALLOWED_ANALYTICS_EVENTS = new Set<AppAnalyticsEventType>([
  'app_open',
  'interaction',
  'notification_permission_granted',
  'notification_permission_denied',
  'notification_received',
  'ota_applied',
  'video_landscape_enter',
  'version_update_prompted',
]);

const telemetryRateBuckets = new Map<string, { count: number; windowStartMs: number }>();

function checkTelemetryRateLimit(key: string, maxPerMin = 60): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  if (telemetryRateBuckets.size > 5000) {
    for (const [k, v] of telemetryRateBuckets.entries()) {
      if (now - v.windowStartMs > 120_000) telemetryRateBuckets.delete(k);
    }
  }
  const existing = telemetryRateBuckets.get(key);
  if (!existing || now - existing.windowStartMs >= 60_000) {
    telemetryRateBuckets.set(key, { count: 1, windowStartMs: now });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= maxPerMin) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((60_000 - (now - existing.windowStartMs)) / 1000)) };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function hashDeviceId(rawDeviceId: string): string {
  return crypto.createHash('sha256').update(`ab_dev:${rawDeviceId}`).digest('hex').slice(0, 32);
}

async function ensureProjectAnalyticsSecret(proj: typeof projects.$inferSelect): Promise<string> {
  if (proj.analyticsSecret && proj.analyticsSecret.length >= 32) {
    return proj.analyticsSecret;
  }
  const secret = crypto.randomBytes(32).toString('hex');
  await db
    .update(projects)
    .set({ analyticsSecret: secret })
    .where(eq(projects.id, proj.id));
  return secret;
}

function verifyRuntimeHmacIfPresent(params: {
  req: express.Request;
  proj: typeof projects.$inferSelect;
  deviceId: string;
  eventType: string;
  eventId?: string;
}): { ok: boolean; signed: boolean; reason?: string } {
  const sigHeader = String(params.req.get('x-appbuilder-signature') || '').trim().toLowerCase();
  if (!sigHeader) {
    return { ok: true, signed: false };
  }
  const secret = params.proj.analyticsSecret;
  if (!secret || secret.length < 16) {
    return { ok: false, signed: false, reason: 'المشروع لا يمتلك مفتاح توقيع صالح.' };
  }
  const tsHeader = String(params.req.get('x-appbuilder-timestamp') || '').trim();
  const appIdHeader = String(params.req.get('x-appbuilder-app-id') || '').trim();
  const expectedAppId = `ab_${params.proj.id}_${params.proj.packageName}`;
  if (appIdHeader && appIdHeader !== expectedAppId) {
    return { ok: false, signed: false, reason: 'معرّف التطبيق غير مطابق.' };
  }
  const tsNum = Number(tsHeader);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > 10 * 60_000) {
    return { ok: false, signed: false, reason: 'توقيت الطلب منتهي الصلاحية.' };
  }
  const canonical = `${tsHeader}.${params.proj.packageName}.${params.deviceId}.${params.eventType}.${params.eventId || ''}`;
  const expectedSig = crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
  if (sigHeader.length !== expectedSig.length || !/^[a-f0-9]+$/.test(sigHeader)) {
    return { ok: false, signed: false, reason: 'صيغة التوقيع غير صالحة.' };
  }
  const match = crypto.timingSafeEqual(Buffer.from(sigHeader, 'hex'), Buffer.from(expectedSig, 'hex'));
  if (!match) {
    return { ok: false, signed: false, reason: 'فشل التحقق من توقيع الطلب (HMAC).' };
  }
  return { ok: true, signed: true };
}

async function bumpDailyStats(
  projectId: number,
  eventType: AppAnalyticsEventType,
  isNewInstall = false,
): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  try {
    const existing = await db
      .select()
      .from(dailyStats)
      .where(and(eq(dailyStats.projectId, projectId), eq(dailyStats.day, day)))
      .limit(1);

    const delta = {
      opens: eventType === 'app_open' ? 1 : 0,
      interactions: eventType === 'interaction' ? 1 : 0,
      installs: isNewInstall ? 1 : 0,
      notifDelivered: eventType === 'notification_received' ? 1 : 0,
      otaApplied: eventType === 'ota_applied' ? 1 : 0,
      videoRotations: eventType === 'video_landscape_enter' ? 1 : 0,
      updatePrompts: eventType === 'version_update_prompted' ? 1 : 0,
    };

    if (existing.length > 0) {
      const row = existing[0];
      await db
        .update(dailyStats)
        .set({
          opens: row.opens + delta.opens,
          interactions: row.interactions + delta.interactions,
          installs: row.installs + delta.installs,
          notifDelivered: row.notifDelivered + delta.notifDelivered,
          otaApplied: row.otaApplied + delta.otaApplied,
          videoRotations: row.videoRotations + delta.videoRotations,
          updatePrompts: row.updatePrompts + delta.updatePrompts,
          updatedAt: new Date(),
        })
        .where(eq(dailyStats.id, row.id));
    } else {
      await db.insert(dailyStats).values({
        projectId,
        day,
        ...delta,
        updatedAt: new Date(),
      });
    }
  } catch (err) {
    console.warn('dailyStats update failed:', err);
  }
}

async function cleanupUnreferencedUploads(candidateNames: string[]): Promise<number> {
  const expandedCandidates = expandIconVariantFileNames(candidateNames);
  if (expandedCandidates.length === 0) return 0;

  const [remainingProjects, remainingTemplates, remainingNotifs] = await Promise.all([
    db.select({ appConfig: projects.appConfig, files: projects.files }).from(projects),
    db.select({ previewImage: templates.previewImage, appConfig: templates.appConfig }).from(templates),
    db.select({ imageUrl: appNotifications.imageUrl }).from(appNotifications),
  ]);
  const stillReferenced = new Set<string>(
    expandIconVariantFileNames(
      extractUploadFileNamesFromRefs([
        ...remainingProjects.flatMap((p) => {
          const cfg = p.appConfig as IdeProjectMetadata | null;
          const fileContents = Array.isArray(p.files)
            ? (p.files as ProjectFile[])
                .filter((f) => typeof f?.content === 'string' && f.content.includes('uploads/'))
                .map((f) => f.content)
            : [];
          return [cfg?.appIcon, cfg?.appIconThumb, cfg?.splashMediaUrl, ...fileContents];
        }),
        ...remainingTemplates.flatMap((t) => {
          const cfg = t.appConfig as IdeProjectMetadata | null;
          return [t.previewImage, cfg?.appIcon, cfg?.appIconThumb, cfg?.splashMediaUrl];
        }),
        ...remainingNotifs.map((n) => n.imageUrl),
      ]),
    ),
  );

  let removedUploads = 0;
  for (const fileName of expandedCandidates) {
    if (stillReferenced.has(fileName)) continue;
    const removed = await deleteMediaAsset(fileName);
    if (removed) removedUploads += 1;
  }
  return removedUploads;
}

async function purgeDeletedProjectMediaFromWorkspaces(
  projectId: number,
  opts: { clearIcon?: boolean; clearSplash?: boolean },
): Promise<void> {
  if (!opts.clearIcon && !opts.clearSplash) return;
  try {
    const projBuilds = await db
      .select({ id: builds.id })
      .from(builds)
      .where(eq(builds.projectId, projectId));
    for (const b of projBuilds) {
      const wsPath = path.resolve(WORKSPACES_DIR, `build_${b.id}`);
      if (!wsPath.startsWith(WORKSPACES_DIR + path.sep)) continue;
      if (opts.clearIcon) {
        const resDir = path.join(wsPath, 'app', 'src', 'main', 'res');
        for (const bucket of ['mipmap-mdpi', 'mipmap-hdpi', 'mipmap-xhdpi', 'mipmap-xxhdpi', 'mipmap-xxxhdpi']) {
          const dir = path.join(resDir, bucket);
          for (const f of ['ic_launcher.png', 'ic_launcher.webp', 'ic_launcher_round.png', 'ic_launcher_round.webp']) {
            await fs.unlink(path.join(dir, f)).catch(() => {});
          }
        }
        await Promise.all([
          fs.unlink(path.join(resDir, 'drawable-nodpi', 'ic_launcher_foreground.png')).catch(() => {}),
          fs.unlink(path.join(resDir, 'values', 'ic_launcher_background.xml')).catch(() => {}),
          fs.unlink(path.join(resDir, 'mipmap-anydpi-v26', 'ic_launcher.xml')).catch(() => {}),
          fs.unlink(path.join(resDir, 'mipmap-anydpi-v26', 'ic_launcher_round.xml')).catch(() => {}),
        ]);
      }
      if (opts.clearSplash) {
        const rawDir = path.join(wsPath, 'app', 'src', 'main', 'res', 'raw');
        const entries = await fs.readdir(rawDir).catch(() => [] as string[]);
        for (const entry of entries) {
          if (entry.startsWith('ab_splash.')) {
            await fs.unlink(path.join(rawDir, entry)).catch(() => {});
          }
        }
      }
    }
  } catch {
    // ignore workspace cleanup errors
  }
}

async function hardDeleteProjectResources(
  proj: typeof projects.$inferSelect,
  deletedByUserId: number,
): Promise<{ removedBuilds: number; removedUploads: number; removedKeystores: number }> {
  const projectId = proj.id;
  const packageName = proj.packageName;

  // 1. Gather all child file references BEFORE deleting DB records
  const [projBuilds, projNotifs] = await Promise.all([
    db.select().from(builds).where(eq(builds.projectId, projectId)),
    db.select().from(appNotifications).where(eq(appNotifications.projectId, projectId)),
  ]);

  const projConfig = proj.appConfig as IdeProjectMetadata | null;
  const candidateUploadNames = extractUploadFileNamesFromRefs([
    projConfig?.appIcon,
    projConfig?.appIconThumb,
    projConfig?.splashMediaUrl,
    ...projNotifs.map((n) => n.imageUrl),
  ]);

  // 2. Notify & disconnect live SSE clients for this package
  const liveClients = runtimeSseClients.get(packageName);
  if (liveClients && liveClients.size > 0) {
    const byePayload = `event: project_deleted\ndata: ${JSON.stringify({ projectId, packageName })}\n\n`;
    for (const client of liveClients) {
      try {
        client.write(byePayload);
        client.end();
      } catch {
        // ignore closed socket
      }
    }
    runtimeSseClients.delete(packageName);
  }

  // 3. Explicitly delete ALL child DB rows (guarantees full cleanup even in JSON store fallback)
  await Promise.all([
    db.delete(builds).where(eq(builds.projectId, projectId)),
    db.delete(appNotifications).where(eq(appNotifications.projectId, projectId)),
    db.delete(appDevices).where(eq(appDevices.projectId, projectId)),
    db.delete(appAnalyticsEvents).where(eq(appAnalyticsEvents.projectId, projectId)),
    db.delete(dailyStats).where(eq(dailyStats.projectId, projectId)),
  ]);

  // 4. Delete the project row itself
  await db.delete(projects).where(eq(projects.id, projectId));

  // 5. Record minimal compliance audit log (no app content/files stored — prevents resurrection on refresh)
  await db.insert(deletionAuditLogs).values({
    projectId,
    packageName: packageName.toLowerCase(),
    deletedByUserId,
    deletedAt: new Date(),
    summary: 'hard_delete',
  });

  // 6. Remove build artifacts (APK/AAB/ZIP) & temporary workspaces
  let removedBuilds = 0;
  for (const b of projBuilds) {
    if (b.fileName) {
      const safeBase = path.basename(b.fileName);
      const artifactPath = path.resolve(BUILD_OUTPUT_DIR, safeBase);
      if (artifactPath.startsWith(BUILD_OUTPUT_DIR + path.sep)) {
        try {
          await fs.unlink(artifactPath);
          removedBuilds += 1;
        } catch {
          // already missing
        }
      }
    }
    const wsPath = path.resolve(WORKSPACES_DIR, `build_${b.id}`);
    if (wsPath.startsWith(WORKSPACES_DIR + path.sep)) {
      await fs.rm(wsPath, { recursive: true, force: true }).catch(() => {});
    }
  }

  // 7. Remove all keystore files for this project (p_<projectId>_*)
  let removedKeystores = 0;
  const sc = proj.signingConfig as ProjectSigningConfig | null;
  if (sc?.keystoreFileName) {
    try {
      const ksPath = getProjectKeystorePath(projectId, sc.keystoreFileName);
      await fs.unlink(ksPath);
      removedKeystores += 1;
    } catch {
      // ignore
    }
  }
  try {
    const ksEntries = await fs.readdir(KEYSTORES_DIR);
    const prefix = `p_${projectId}_`;
    for (const entry of ksEntries) {
      if (!entry.startsWith(prefix)) continue;
      const ksPath = path.resolve(KEYSTORES_DIR, entry);
      if (ksPath.startsWith(KEYSTORES_DIR + path.sep)) {
        await fs.unlink(ksPath).catch(() => {});
        removedKeystores += 1;
      }
    }
  } catch {
    // ignore
  }

  // 8. Delete ONLY unreferenced uploaded files (never delete shared template/other-project media)
  const removedUploads = await cleanupUnreferencedUploads(candidateUploadNames);

  triggerDebouncedBackup('hard_delete_project');
  void broadcastPlatformAppsCount();
  return { removedBuilds, removedUploads, removedKeystores };
}

function serializeUser(u: NonNullable<AuthRequest['dbUser']>) {
  return {
    id: u.id,
    uid: u.uid,
    email: u.email,
    username: u.username,
    avatarUrl: u.avatarUrl,
    role: u.role,
    status: u.status,
    planId: u.planId,
    planSlug: u.planSlug,
    planNameAr: u.planNameAr,
    aiCreditsUsed: u.aiCreditsUsed,
    buildsThisMonth: u.buildsThisMonth,
    createdAt: u.createdAt,
  };
}

async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fsSync.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function verifyBuildArtifactIntegrity(
  b: typeof builds.$inferSelect,
): Promise<{ verified: boolean; reason?: string; targetPath?: string; safeBase?: string }> {
  if (b.status !== 'completed' || !b.fileName) {
    return { verified: false, reason: 'الحزمة غير مكتملة بعد.' };
  }
  const safeBase = path.basename(b.fileName);
  const targetPath = path.resolve(BUILD_OUTPUT_DIR, safeBase);
  if (!targetPath.startsWith(BUILD_OUTPUT_DIR + path.sep)) {
    return { verified: false, reason: 'مسار الحزمة غير آمن.' };
  }
  try {
    const stat = await fs.stat(targetPath);
    if (!stat.isFile() || stat.size === 0) {
      return { verified: false, reason: 'ملف الحزمة فارغ أو غير متوفر.' };
    }
    if (b.sha256 && /^[a-f0-9]{64}$/i.test(b.sha256.trim())) {
      const actualHash = await computeFileSha256(targetPath);
      if (actualHash.toLowerCase() !== b.sha256.trim().toLowerCase()) {
        return { verified: false, reason: 'فشل التحقق من سلامة الحزمة (SHA-256 غير مطابق).' };
      }
    }
    return { verified: true, targetPath, safeBase };
  } catch {
    return { verified: false, reason: 'ملف الحزمة غير متوفر على الخادم.' };
  }
}

function serializeProject(p: typeof projects.$inferSelect) {
  const sc = p.signingConfig as ProjectSigningConfig | null;
  const stack = normalizeStack(p.stack);
  return {
    id: p.id,
    appId: `ab_${p.id}_${p.packageName}`,
    userId: p.userId,
    ownerId: String(p.userId),
    templateId: p.templateId,
    name: p.name,
    stack,
    packageName: p.packageName,
    versionName: p.versionName,
    versionCode: p.versionCode,
    status: p.status,
    files: Array.isArray(p.files) ? p.files : [],
    signingSummary: sc?.hasCustomKeystore
      ? {
          hasCustomKeystore: true,
          keystoreFileName: sc.keystoreFileName,
          keystoreAlias: sc.keystoreAlias,
          dnCommonName: sc.dnCommonName,
          sha256Fingerprint: sc.sha256Fingerprint,
        }
      : { hasCustomKeystore: false },
    appConfig: normalizeIdeMetadata(p.appConfig, stack),
    lastSavedAt: p.lastSavedAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'app-builder' });
  });

  app.get('/api/system/toolchain', (_req, res) => {
    res.json({ toolchain: detectToolchain() });
  });

  app.get('/api/public/bootstrap', async (_req, res) => {
    try {
      await ensureDatabaseSeeded();
      const [activePlans, activeTemplates, activeAds, totalApps] = await Promise.all([
        db.select().from(plans).where(eq(plans.isActive, true)).orderBy(plans.sortOrder),
        db
          .select()
          .from(templates)
          .where(eq(templates.isActive, true))
          .orderBy(desc(templates.usageCount), templates.id),
        db.select().from(ads).where(eq(ads.isActive, true)).orderBy(desc(ads.id)),
        queryTotalAppsCount(),
      ]);
      res.json({
        plans: activePlans,
        templates: activeTemplates,
        ads: activeAds,
        totalApps,
      });
    } catch (error) {
      console.error('Bootstrap fetch failed:', error);
      res.status(500).json({ error: 'تعذر تحميل بيانات المنصة.' });
    }
  });

  app.get('/api/public/stats', async (_req, res) => {
    try {
      await ensureDatabaseSeeded();
      const totalApps = await queryTotalAppsCount();
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('Surrogate-Control', 'no-store');
      res.json({ totalApps, updatedAtMs: Date.now() });
    } catch (error) {
      console.error('Public stats fetch failed:', error);
      res.status(500).json({ error: 'تعذر جلب إحصائيات المنصة.' });
    }
  });

  app.get('/api/public/stats/stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, no-transform');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    platformStatsSseClients.add(res);

    try {
      await ensureDatabaseSeeded();
      const totalApps = await queryTotalAppsCount();
      res.write(`event: apps_count\ndata: ${JSON.stringify({ totalApps, updatedAtMs: Date.now() })}\n\n`);
    } catch {
      // keep connection open so next broadcast delivers count
    }

    const pingTimer = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(pingTimer);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(pingTimer);
      platformStatsSseClients.delete(res);
    });
  });

  app.post('/api/ads/:id/click', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      await db
        .update(ads)
        .set({ clicks: sql`${ads.clicks} + 1` })
        .where(eq(ads.id, id));
      res.json({ ok: true });
    } catch (error) {
      console.error('Ad click error:', error);
      res.status(500).json({ error: 'تعذر تحديث الإحصائية.' });
    }
  });

  app.post('/api/support', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as {
      name?: string;
      email?: string;
      subject?: string;
      message?: string;
      category?: string;
    };
    const name = (body.name || req.dbUser?.username || '').trim();
    const email = (body.email || req.dbUser?.email || '').trim().toLowerCase();
    const subject = (body.subject || '').trim();
    const message = (body.message || '').trim();
    const category = (body.category || 'general').trim();

    if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !subject || message.length < 6) {
      res.status(400).json({ error: 'يرجى تعبئة الاسم والبريد الإلكتروني الصحيح وموضوع ورسالة الدعم.' });
      return;
    }

    try {
      const created = await db
        .insert(supportTickets)
        .values({
          userId: req.dbUser?.id ?? null,
          name: name.slice(0, 120),
          email: email.slice(0, 180),
          subject: subject.slice(0, 200),
          message: message.slice(0, 4000),
          category: category.slice(0, 60),
          status: 'open',
        })
        .returning();
      res.status(201).json({ ticket: created[0] });
    } catch (error) {
      console.error('Support ticket create failed:', error);
      res.status(500).json({ error: 'تعذر إرسال تذكرة الدعم.' });
    }
  });

  // Auth: Register
  app.post('/api/auth/register', async (req, res) => {
    const body = req.body as { email?: string; username?: string; password?: string };
    const email = (body.email || '').trim().toLowerCase();
    const username = (body.username || '').trim();
    const password = body.password || '';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'صيغة البريد الإلكتروني غير صحيحة.' });
      return;
    }
    if (username.length < 2) {
      res.status(400).json({ error: 'اسم المستخدم يجب أن لا يقل عن حرفين.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.' });
      return;
    }

    try {
      await ensureDatabaseSeeded();
      const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (existing.length > 0) {
        res.status(409).json({ error: 'هذا البريد الإلكتروني مسجل مسبقاً.' });
        return;
      }

      const freePlanId = await getDefaultFreePlanId();
      const inserted = await db
        .insert(users)
        .values({
          email,
          username: username.slice(0, 80),
          passwordHash: hashPassword(password),
          avatarUrl: '/src/assets/images/avatar_founder_default_1797503942861.jpg',
          role: 'user',
          status: 'active',
          planId: freePlanId,
        })
        .returning();

      const planRows = await db.select().from(plans).where(eq(plans.id, freePlanId)).limit(1);
      const user = inserted[0];
      const token = signSessionToken(user.id, user.email);
      res.status(201).json({
        token,
        user: {
          id: user.id,
          uid: user.uid,
          email: user.email,
          username: user.username,
          avatarUrl: user.avatarUrl,
          role: user.role,
          status: user.status,
          planId: user.planId,
          planSlug: planRows[0]?.slug || 'free',
          planNameAr: planRows[0]?.nameAr || 'باقة المطورين المجانية',
          aiCreditsUsed: user.aiCreditsUsed,
          buildsThisMonth: user.buildsThisMonth,
          createdAt: user.createdAt,
        },
      });
    } catch (error) {
      console.error('Register failed:', error);
      res.status(500).json({ error: 'تعذر إنشاء الحساب.' });
    }
  });

  // Auth: Login
  app.post('/api/auth/login', async (req, res) => {
    const body = req.body as { email?: string; password?: string };
    const email = (body.email || '').trim().toLowerCase();
    const password = body.password || '';

    if (!email || !password) {
      res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني وكلمة المرور.' });
      return;
    }

    try {
      await ensureDatabaseSeeded();
      const rows = await db
        .select({ user: users, plan: plans })
        .from(users)
        .innerJoin(plans, eq(users.planId, plans.id))
        .where(eq(users.email, email))
        .limit(1);

      if (rows.length === 0 || !rows[0].user.passwordHash) {
        res.status(401).json({ error: 'بيانات الدخول غير صحيحة.' });
        return;
      }

      const { user, plan } = rows[0];
      if (!user.passwordHash || !verifyPassword(password, user.passwordHash)) {
        res.status(401).json({ error: 'بيانات الدخول غير صحيحة.' });
        return;
      }
      if (user.status === 'suspended') {
        res.status(403).json({ error: 'تم إيقاف هذا الحساب. تواصل مع الدعم الفني.' });
        return;
      }

      const token = signSessionToken(user.id, user.email);
      res.json({
        token,
        user: {
          id: user.id,
          uid: user.uid,
          email: user.email,
          username: user.username,
          avatarUrl: user.avatarUrl,
          role: user.role,
          status: user.status,
          planId: user.planId,
          planSlug: plan.slug,
          planNameAr: plan.nameAr,
          aiCreditsUsed: user.aiCreditsUsed,
          buildsThisMonth: user.buildsThisMonth,
          createdAt: user.createdAt,
        },
      });
    } catch (error) {
      console.error('Login failed:', error);
      res.status(500).json({ error: 'حدث خطأ أثناء تسجيل الدخول.' });
    }
  });

  app.post('/api/auth/google', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const token = signSessionToken(u.id, u.email);
    res.json({ token, user: serializeUser(u) });
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    res.json({
      user: serializeUser(u),
      planLimits: {
        maxProjects: u.maxProjects,
        maxAiGenerations: u.maxAiGenerations,
        maxBuildsPerMonth: u.maxBuildsPerMonth,
        allowAabExport: u.allowAabExport,
        allowCustomCode: u.allowCustomCode,
      },
    });
  });

  app.patch('/api/auth/profile', requireAuth, async (req: AuthRequest, res) => {
    const body = req.body as { username?: string; avatarUrl?: string };
    const username = (body.username || '').trim();
    if (username && username.length < 2) {
      res.status(400).json({ error: 'اسم المستخدم قصير جداً.' });
      return;
    }
    const safeAvatar = body.avatarUrl ? sanitizeExternalUrl(body.avatarUrl) : undefined;
    try {
      const updated = await db
        .update(users)
        .set({
          ...(username ? { username: username.slice(0, 80) } : {}),
          ...(safeAvatar && safeAvatar !== '#' ? { avatarUrl: safeAvatar } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, req.dbUser!.id))
        .returning();

      res.json({
        user: {
          ...serializeUser(req.dbUser!),
          username: updated[0].username,
          avatarUrl: updated[0].avatarUrl,
        },
      });
    } catch (error) {
      console.error('Profile update failed:', error);
      res.status(500).json({ error: 'تعذر تحديث الملف الشخصي.' });
    }
  });

  app.post('/api/auth/change-password', requireAuth, async (req: AuthRequest, res) => {
    const body = req.body as { currentPassword?: string; newPassword?: string };
    const newPassword = body.newPassword || '';
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل.' });
      return;
    }
    try {
      const rows = await db.select().from(users).where(eq(users.id, req.dbUser!.id)).limit(1);
      if (rows[0]?.passwordHash) {
        if (!body.currentPassword || !verifyPassword(body.currentPassword, rows[0].passwordHash)) {
          res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
          return;
        }
      }
      await db
        .update(users)
        .set({ passwordHash: hashPassword(newPassword), updatedAt: new Date() })
        .where(eq(users.id, req.dbUser!.id));
      res.json({ ok: true });
    } catch (error) {
      console.error('Change password failed:', error);
      res.status(500).json({ error: 'تعذر تحديث كلمة المرور.' });
    }
  });

  app.post('/api/auth/forgot-password', async (req, res) => {
    const body = req.body as { email?: string };
    const email = (body.email || '').trim().toLowerCase();
    if (!email) {
      res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني.' });
      return;
    }
    try {
      const rows = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (rows.length > 0) {
        const rawCode = crypto.randomBytes(6).toString('hex').toUpperCase();
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
        await db.insert(passwordResets).values({
          userId: rows[0].id,
          tokenHash: sha256Hex(rawCode),
          expiresAt,
        });
      }
      res.json({
        ok: true,
        message: 'إذا كان البريد الإلكتروني مسجلاً لدينا، تم إنشاء طلب استعادة كلمة المرور بنجاح.',
      });
    } catch (error) {
      console.error('Forgot password error:', error);
      res.status(500).json({ error: 'تعذر معالجة طلب الاستعادة.' });
    }
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    const body = req.body as { email?: string; code?: string; newPassword?: string };
    const email = (body.email || '').trim().toLowerCase();
    const code = (body.code || '').trim().toUpperCase();
    const newPassword = body.newPassword || '';

    if (!email || !code || newPassword.length < 8) {
      res.status(400).json({ error: 'يرجى إدخال البريد ورمز التحقق وكلمة المرور الجديدة (8 أحرف على الأقل).' });
      return;
    }
    try {
      const userRows = await db.select().from(users).where(eq(users.email, email)).limit(1);
      if (userRows.length === 0) {
        res.status(400).json({ error: 'رمز الاستعادة غير صالح أو منتهي.' });
        return;
      }
      const tokenHash = sha256Hex(code);
      const resetRows = await db
        .select()
        .from(passwordResets)
        .where(and(eq(passwordResets.userId, userRows[0].id), eq(passwordResets.tokenHash, tokenHash)))
        .orderBy(desc(passwordResets.id))
        .limit(1);

      const rec = resetRows[0];
      if (!rec || rec.usedAt || rec.expiresAt.getTime() < Date.now()) {
        res.status(400).json({ error: 'رمز الاستعادة غير صالح أو منتهي الصلاحية.' });
        return;
      }

      await db
        .update(users)
        .set({ passwordHash: hashPassword(newPassword), updatedAt: new Date() })
        .where(eq(users.id, userRows[0].id));
      await db
        .update(passwordResets)
        .set({ usedAt: new Date() })
        .where(eq(passwordResets.id, rec.id));

      res.json({ ok: true });
    } catch (error) {
      console.error('Reset password failed:', error);
      res.status(500).json({ error: 'تعذر إعادة تعيين كلمة المرور.' });
    }
  });

  app.get('/api/auth/admin/status', async (_req, res) => {
    try {
      const existing = await db.select({ id: adminCredentials.id }).from(adminCredentials).limit(1);
      res.json({
        claimed: existing.length > 0,
        hasEnvPasscode: Boolean(process.env['ADMIN_PASSCODE']),
        bootstrapEmail: ADMIN_BOOTSTRAP_EMAIL,
      });
    } catch (error) {
      console.error('Admin status error:', error);
      res.status(500).json({ error: 'تعذر التحقق من حالة المدير.' });
    }
  });

  app.post('/api/auth/admin/claim', async (req, res) => {
    const body = req.body as { email?: string; password?: string; passcode?: string };
    const email = (body.email || ADMIN_BOOTSTRAP_EMAIL).trim().toLowerCase();
    const password = body.password || '';
    const envPasscode = process.env['ADMIN_PASSCODE'];

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'صيغة البريد الإلكتروني غير صحيحة.' });
      return;
    }

    try {
      await ensureDatabaseSeeded();
      const freePlanId = await getDefaultFreePlanId();

      if (envPasscode) {
        if (!body.passcode || body.passcode !== envPasscode) {
          res.status(401).json({ error: 'رمز المدير السري غير صحيح.' });
          return;
        }
        const existingUser = await db.select().from(users).where(eq(users.email, email)).limit(1);
        let adminUserId: number;
        if (existingUser.length > 0) {
          await db
            .update(users)
            .set({ role: 'admin', status: 'active', updatedAt: new Date() })
            .where(eq(users.id, existingUser[0].id));
          adminUserId = existingUser[0].id;
        } else {
          const inserted = await db
            .insert(users)
            .values({
              email,
              username: 'مدير المنصة',
              passwordHash: password.length >= 8 ? hashPassword(password) : null,
              avatarUrl: '/src/assets/images/avatar_founder_default_1797503942861.jpg',
              role: 'admin',
              status: 'active',
              planId: freePlanId,
            })
            .returning({ id: users.id });
          adminUserId = inserted[0].id;
        }
        const token = signSessionToken(adminUserId, email);
        res.json({ token, ok: true });
        return;
      }

      if (password.length < 8) {
        res.status(400).json({ error: 'يرجى اختيار كلمة مرور للمدير لا تقل عن 8 أحرف.' });
        return;
      }

      const claimed = await db.select().from(adminCredentials).limit(1);
      if (claimed.length > 0) {
        res.status(403).json({ error: 'تم إعداد حساب المدير مسبقاً. يرجى تسجيل الدخول بالبريد وكلمة المرور.' });
        return;
      }

      const pwdHash = hashPassword(password);
      await db.insert(adminCredentials).values({
        adminEmail: email,
        passwordHash: pwdHash,
      });

      const existingUser = await db.select().from(users).where(eq(users.email, email)).limit(1);
      let adminUserId: number;
      if (existingUser.length > 0) {
        await db
          .update(users)
          .set({ role: 'admin', passwordHash: pwdHash, status: 'active', updatedAt: new Date() })
          .where(eq(users.id, existingUser[0].id));
        adminUserId = existingUser[0].id;
      } else {
        const inserted = await db
          .insert(users)
          .values({
            email,
            username: 'مدير المنصة',
            passwordHash: pwdHash,
            avatarUrl: '/src/assets/images/avatar_founder_default_1797503942861.jpg',
            role: 'admin',
            status: 'active',
            planId: freePlanId,
          })
          .returning({ id: users.id });
        adminUserId = inserted[0].id;
      }

      const token = signSessionToken(adminUserId, email);
      res.status(201).json({ token, ok: true });
    } catch (error) {
      console.error('Admin claim failed:', error);
      res.status(500).json({ error: 'تعذر إعداد حساب المدير.' });
    }
  });

  const rawBinaryUploadParser = express.raw({
    type: (req) => {
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      return !ct.includes('application/json') && !ct.includes('multipart/form-data');
    },
    limit: '25mb',
  });

  const parseUploadPayload = (req: AuthRequest) => {
    const rawHeaderName = req.header('x-upload-filename') || undefined;
    const rawHeaderMime = req.header('x-upload-mime') || req.header('content-type') || undefined;
    const rawHeaderProjectId = req.header('x-project-id');
    const bodyProjectId =
      req.body && !Buffer.isBuffer(req.body) && typeof (req.body as { projectId?: unknown }).projectId === 'number'
        ? (req.body as { projectId: number }).projectId
        : undefined;
    const parsedProjectId = rawHeaderProjectId ? Number(rawHeaderProjectId) : bodyProjectId;
    const projectId = parsedProjectId && Number.isFinite(parsedProjectId) && parsedProjectId > 0 ? Math.floor(parsedProjectId) : null;

    if (Buffer.isBuffer(req.body)) {
      return {
        decoded: decodeRawBinaryUpload(req.body, rawHeaderName, rawHeaderMime),
        projectId,
      };
    }
    const body = req.body as { filename?: string; dataUrl?: string; base64Data?: string; mimeType?: string };
    return {
      decoded: decodeAnyDataUrlPayload(body || {}),
      projectId,
    };
  };

  // Image Uploads (accepts ANY image format via binary or dataUrl, auto-converts to Android-ready PNG and persists in PostgreSQL)
  app.post('/api/uploads', requireAuth, rawBinaryUploadParser, async (req: AuthRequest, res) => {
    const { decoded, projectId } = parseUploadPayload(req);
    if (!decoded) {
      res.status(400).json({ error: 'يرجى إرفاق ملف صورة صالح.' });
      return;
    }

    try {
      const saved = await processAndSaveGeneralImage(
        String(req.dbUser!.id),
        decoded.buf,
        decoded.extHint,
        1600,
        { ownerUserId: req.dbUser!.id, projectId, purpose: 'asset' },
      );
      triggerDebouncedBackup('upload_image');
      res.status(201).json({ url: saved.url });
    } catch (error) {
      console.error('Upload error:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'تعذر حفظ الملف المرفوع.',
      });
    }
  });

  // Fast App Icon Upload (accepts ANY image format via binary or dataUrl, auto-converts & resizes to 512px PNG + 256px PNG/WebP persisted in PostgreSQL)
  app.post('/api/uploads/icon', requireAuth, rawBinaryUploadParser, async (req: AuthRequest, res) => {
    const { decoded, projectId } = parseUploadPayload(req);
    if (!decoded) {
      res.status(400).json({ error: 'يرجى إرفاق صورة أيقونة صالحة.' });
      return;
    }

    try {
      const saved = await processAndSaveAppIcon(req.dbUser!.id, decoded.buf, decoded.extHint, projectId);
      triggerDebouncedBackup('upload_icon');
      res.status(201).json(saved);
    } catch (error) {
      console.error('Fast icon upload failed:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'تعذر حفظ أيقونة التطبيق.',
      });
    }
  });

  // Media Uploads (ANY image format auto-converted to Android PNG, or short video MP4/WebM/MOV/M4V persisted in PostgreSQL)
  app.post('/api/uploads/media', requireAuth, rawBinaryUploadParser, async (req: AuthRequest, res) => {
    const { decoded, projectId } = parseUploadPayload(req);
    if (!decoded) {
      res.status(400).json({ error: 'يرجى إرفاق ملف صورة أو فيديو قصير صالح.' });
      return;
    }

    const isVideo =
      decoded.mimeType.startsWith('video/') ||
      ['mp4', 'webm', 'mov', 'm4v'].includes(decoded.extHint.toLowerCase());

    if (!isVideo) {
      try {
        const saved = await processAndSaveGeneralImage(
          `media_${req.dbUser!.id}`,
          decoded.buf,
          decoded.extHint,
          1600,
          { ownerUserId: req.dbUser!.id, projectId, purpose: 'splash' },
        );
        triggerDebouncedBackup('upload_media');
        res.status(201).json({ url: saved.url, mediaType: 'image' });
      } catch (error) {
        console.error('Splash image upload failed:', error);
        res.status(500).json({
          error: error instanceof Error ? error.message : 'تعذر معالجة وحفظ الصورة.',
        });
      }
      return;
    }

    const videoExt = decoded.mimeType === 'video/webm' || decoded.extHint === 'webm' ? 'webm' : 'mp4';
    const maxVideoBytes = 20 * 1024 * 1024;
    if (decoded.buf.length === 0 || decoded.buf.length > maxVideoBytes || !hasValidVideoMagicBytes(decoded.buf, videoExt)) {
      res.status(400).json({ error: 'ملف الفيديو غير صالح أو يتجاوز الحد المسموح (20 ميجابايت).' });
      return;
    }

    try {
      const safeName = `media_${req.dbUser!.id}_${crypto.randomUUID()}.${videoExt}`;
      const mimeType = UPLOAD_MIME_BY_EXT[`.${videoExt}`] || decoded.mimeType;
      await persistMediaFile({
        fileName: safeName,
        buffer: decoded.buf,
        mimeType,
        ownerUserId: req.dbUser!.id,
        projectId,
        purpose: 'splash',
      });
      triggerDebouncedBackup('upload_media');
      res.status(201).json({
        url: `/uploads/${safeName}`,
        mediaType: 'video',
        mimeType,
        sizeBytes: decoded.buf.length,
      });
    } catch (error) {
      console.error('Media upload error:', error);
      res.status(500).json({ error: 'تعذر حفظ ملف الوسائط المرفوع.' });
    }
  });

  const serveUploadedMedia: express.RequestHandler = async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    const filename = path.basename(req.params.filename || '');
    if (!SAFE_MEDIA_FILENAME_RE.test(filename)) {
      res.status(400).json({ error: 'اسم ملف غير صالح.' });
      return;
    }

    try {
      const resolved = await ensureMediaFileOnDisk(filename);
      if (!resolved) {
        res.status(404).json({ error: 'الملف غير موجود.' });
        return;
      }
      const { filePath: targetPath, sizeBytes } = resolved;
      const ext = path.extname(resolved.fileName).toLowerCase();
      const contentType = UPLOAD_MIME_BY_EXT[ext] || resolved.mimeType || 'application/octet-stream';
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          res.status(416).setHeader('Content-Range', `bytes */${sizeBytes}`).end();
          return;
        }
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(Number(match[2]), sizeBytes - 1) : sizeBytes - 1;
        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= sizeBytes) {
          res.status(416).setHeader('Content-Range', `bytes */${sizeBytes}`).end();
          return;
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${sizeBytes}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fsSync.createReadStream(targetPath, { start, end }).pipe(res);
        return;
      }

      res.setHeader('Content-Length', String(sizeBytes));
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fsSync.createReadStream(targetPath).pipe(res);
    } catch {
      res.status(404).json({ error: 'الملف غير موجود.' });
    }
  };

  app.get('/uploads/:filename', serveUploadedMedia);
  app.head('/uploads/:filename', serveUploadedMedia);
  app.options('/uploads/:filename', serveUploadedMedia);
  app.get('/api/uploads/:filename', serveUploadedMedia);
  app.head('/api/uploads/:filename', serveUploadedMedia);
  app.options('/api/uploads/:filename', serveUploadedMedia);

  // Projects CRUD
  app.get('/api/projects', requireAuth, async (req: AuthRequest, res) => {
    try {
      const list = await db
        .select()
        .from(projects)
        .where(eq(projects.userId, req.dbUser!.id))
        .orderBy(desc(projects.updatedAt));
      const deduped = dedupeProjects(list).sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      );
      res.json({ projects: deduped.map(serializeProject) });
    } catch (error) {
      console.error('List projects failed:', error);
      res.status(500).json({ error: 'تعذر جلب المشاريع.' });
    }
  });

  app.post('/api/projects/restore-from-cloud', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const body = req.body as {
      projects?: Array<{
        serverProjectId?: number;
        name?: string;
        stack?: ProjectStack;
        packageName?: string;
        versionName?: string;
        versionCode?: number;
        files?: ProjectFile[];
        appConfig?: Partial<IdeProjectMetadata>;
      }>;
    };
    const incoming = Array.isArray(body.projects) ? body.projects.slice(0, 50) : [];
    if (incoming.length === 0) {
      res.json({ restoredCount: 0, projects: [] });
      return;
    }

    try {
      const [existingRows, deletedLogs] = await Promise.all([
        db.select().from(projects).where(eq(projects.userId, u.id)),
        db.select().from(deletionAuditLogs).where(eq(deletionAuditLogs.deletedByUserId, u.id)),
      ]);
      const existingIds = new Set(existingRows.map((r) => r.id));
      const existingPkgs = new Set(existingRows.map((r) => r.packageName.toLowerCase()));
      const deletedIds = new Set(deletedLogs.map((l) => l.projectId));
      const deletedPkgs = new Set(deletedLogs.map((l) => l.packageName.toLowerCase()));
      const restored: ReturnType<typeof serializeProject>[] = [];

      for (const snap of incoming) {
        const pkg = (snap.packageName || '').trim().toLowerCase();
        if (!validatePackageName(pkg).valid) continue;
        if (existingPkgs.has(pkg) || deletedPkgs.has(pkg)) continue;
        if (snap.serverProjectId && (existingIds.has(Number(snap.serverProjectId)) || deletedIds.has(Number(snap.serverProjectId)))) {
          continue;
        }

        const stack = normalizeStack(snap.stack);
        const appName = (snap.name || '').trim().slice(0, 100) || `تطبيق ${stack.toUpperCase()}`;
        const versionName = validateVersionName(snap.versionName || '') ? String(snap.versionName).trim() : '1.0.0';
        const versionCode = Math.max(1, Number(snap.versionCode) || 1);
        const bodyFiles = sanitizeProjectFiles(snap.files);
        const starter = createStarterProjectFiles({
          stack,
          appName,
          packageName: pkg,
          versionName,
          versionCode,
        });
        const files = bodyFiles.length > 0 ? bodyFiles : starter.files;
        const appConfig = normalizeIdeMetadata(
          {
            ...starter.metadata,
            ...(snap.appConfig || {}),
            serverBaseUrl: snap.appConfig?.serverBaseUrl || resolveRequestOrigin(req),
          },
          stack,
        );

        const inserted = await db
          .insert(projects)
          .values({
            userId: u.id,
            name: appName,
            stack,
            packageName: pkg,
            versionName,
            versionCode,
            status: 'draft',
            files,
            signingConfig: { hasCustomKeystore: false },
            appConfig,
          })
          .onConflictDoNothing({
            target: [projects.userId, projects.packageName],
          })
          .returning();

        existingPkgs.add(pkg);
        if (inserted.length > 0) {
          const fileContents = Array.isArray(files)
            ? files.filter((f) => typeof f?.content === 'string' && /uploads\//i.test(f.content)).map((f) => f.content)
            : [];
          await bindMediaAssetsToProject(inserted[0].id, u.id, [
            appConfig.appIcon,
            appConfig.appIconThumb,
            appConfig.splashMediaUrl,
            ...fileContents,
          ]);
          restored.push(serializeProject(inserted[0]));
        }
      }

      if (restored.length > 0) {
        triggerDebouncedBackup('restore_from_cloud');
        void broadcastPlatformAppsCount();
      }
      res.json({ restoredCount: restored.length, projects: restored });
    } catch (error) {
      console.error('Restore from cloud failed:', error);
      res.status(500).json({ error: 'تعذر استعادة المشاريع من النسخة السحابية.' });
    }
  });

  app.post('/api/projects', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const body = req.body as {
      name?: string;
      stack?: ProjectStack;
      packageName?: string;
      templateId?: number;
      files?: ProjectFile[];
      appConfig?: Partial<IdeProjectMetadata>;
    };

    try {

      let stack = normalizeStack(body.stack);
      let templateId: number | null = null;
      let templateFiles: ProjectFile[] = [];
      let templateMeta: Partial<IdeProjectMetadata> | undefined;
      let defaultName = (body.name || '').trim();

      if (body.templateId) {
        const tplRows = await db.select().from(templates).where(eq(templates.id, body.templateId)).limit(1);
        if (tplRows.length > 0) {
          templateId = tplRows[0].id;
          stack = normalizeStack(tplRows[0].stack);
          templateFiles = sanitizeProjectFiles(tplRows[0].files);
          templateMeta = tplRows[0].appConfig;
          if (!defaultName) defaultName = tplRows[0].titleAr;
          await db
            .update(templates)
            .set({ usageCount: sql`${templates.usageCount} + 1` })
            .where(eq(templates.id, tplRows[0].id));
        }
      }

      const appName = defaultName || `تطبيق ${stack.toUpperCase()}`;
      const rawPkg = (body.packageName || `com.appbuilder.app${Date.now().toString().slice(-4)}`)
        .trim()
        .toLowerCase();
      const pkgCheck = validatePackageName(rawPkg);
      if (!pkgCheck.valid) {
        res.status(400).json({ error: pkgCheck.error });
        return;
      }

      const starter = createStarterProjectFiles({
        stack,
        appName,
        packageName: rawPkg,
        versionName: '1.0.0',
        versionCode: 1,
      });

      const bodyFiles = sanitizeProjectFiles(body.files);
      const files = bodyFiles.length > 0 ? bodyFiles : templateFiles.length > 0 ? templateFiles : starter.files;
      const materializedConfig = await materializeEmbeddedImages(u.id, body.appConfig);
      const appConfig = normalizeIdeMetadata(
        {
          ...(templateMeta || starter.metadata),
          ...(materializedConfig || {}),
          serverBaseUrl: materializedConfig?.serverBaseUrl || resolveRequestOrigin(req),
          otaVersion: 1,
          otaTimestampMs: Date.now(),
          identityVersion: 1,
        },
        stack,
      );

      const now = new Date();
      const hasExplicitConfig = Boolean(materializedConfig && Object.keys(materializedConfig).length > 0);
      const upsertSet: Record<string, unknown> = {
        name: appName.slice(0, 100),
        stack,
        updatedAt: now,
        lastSavedAt: now,
      };
      if (hasExplicitConfig) {
        upsertSet.appConfig = appConfig;
      }
      if (bodyFiles.length > 0) {
        upsertSet.files = files;
      }

      const existingSamePkg = await db
        .select({ id: projects.id, appConfig: projects.appConfig })
        .from(projects)
        .where(and(eq(projects.userId, u.id), eq(projects.packageName, rawPkg)))
        .limit(1);
      const prevExistingMeta = existingSamePkg[0]?.appConfig as IdeProjectMetadata | undefined;

      const runUpsert = () =>
        db
          .insert(projects)
          .values({
            userId: u.id,
            templateId,
            name: appName.slice(0, 100),
            stack,
            packageName: rawPkg,
            versionName: '1.0.0',
            versionCode: 1,
            status: 'draft',
            files,
            signingConfig: { hasCustomKeystore: false },
            appConfig,
          })
          .onConflictDoUpdate({
            target: [projects.userId, projects.packageName],
            set: upsertSet,
          })
          .returning();

      let inserted: Awaited<ReturnType<typeof runUpsert>>;
      try {
        inserted = await runUpsert();
      } catch (upsertErr: any) {
        const errCode = upsertErr?.code || upsertErr?.cause?.code;
        if (errCode === '42P10') {
          if (existingSamePkg.length > 0) {
            inserted = await db
              .update(projects)
              .set(upsertSet)
              .where(eq(projects.id, existingSamePkg[0].id))
              .returning();
          } else {
            inserted = await db
              .insert(projects)
              .values({
                userId: u.id,
                templateId,
                name: appName.slice(0, 100),
                stack,
                packageName: rawPkg,
                versionName: '1.0.0',
                versionCode: 1,
                status: 'draft',
                files,
                signingConfig: { hasCustomKeystore: false },
                appConfig,
              })
              .returning();
          }
        } else {
          throw upsertErr;
        }
      }

      // Permanently bind all referenced media assets to this project ID (never purge on create/update)
      const createdFileContents = Array.isArray(inserted[0].files)
        ? (inserted[0].files as ProjectFile[])
            .filter((f) => typeof f?.content === 'string' && /uploads\//i.test(f.content))
            .map((f) => f.content)
        : [];
      await bindMediaAssetsToProject(inserted[0].id, u.id, [
        appConfig.appIcon,
        appConfig.appIconThumb,
        appConfig.splashMediaUrl,
        ...createdFileContents,
      ]);

      triggerDebouncedBackup('create_project');
      void broadcastPlatformAppsCount();
      res.status(201).json({ project: serializeProject(inserted[0]) });
    } catch (error: any) {
      console.error('Create project failed:', {
        code: error?.code,
        message: error?.message || String(error),
      });
      res.status(500).json({ error: 'تعذر إنشاء المشروع.' });
    }
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // URL-to-Android-App with Mandatory 7-Stage Security & Legal Inspection
  // ═══════════════════════════════════════════════════════════════════════════

  app.post('/api/url-to-app/challenge', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const body = req.body as { url?: string };
    const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'يرجى إدخال رابط الموقع أولاً.' });
      return;
    }
    try {
      const challenge = getOrCreateOwnershipChallenge(u.id, rawUrl);
      res.json({ challenge });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'رابط الموقع غير صالح.' });
    }
  });

  app.post('/api/url-to-app/verify-ownership', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const body = req.body as { url?: string; method?: string; scanId?: string };
    const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
    const method = body?.method === 'file' || body?.method === 'dns' ? body.method : 'meta';
    if (!rawUrl) {
      res.status(400).json({ error: 'يرجى إدخال رابط الموقع أولاً.' });
      return;
    }
    try {
      const result = await verifyDomainOwnership({ userId: u.id, rawUrl, method });
      let updatedReport = null;
      if (result.verified && typeof body?.scanId === 'string' && body.scanId.trim()) {
        updatedReport = updateScanOwnershipStatus(body.scanId.trim(), u.id, result.method);
      }
      res.json({
        verified: result.verified,
        method: result.method,
        messageAr: result.messageAr,
        report: updatedReport,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر التحقق من ملكية الموقع.' });
    }
  });

  app.post('/api/url-to-app/scan', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const body = req.body as {
      url?: string;
      declaredAuthorization?: boolean;
      declaredRole?: string;
      ownershipMethodToCheck?: 'meta' | 'file' | 'dns';
    };
    const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'يرجى إدخال رابط الموقع المراد فحصه.' });
      return;
    }
    try {
      const report = await runWebsiteSecurityScan({
        userId: u.id,
        rawUrl,
        declaredAuthorization: Boolean(body?.declaredAuthorization),
        declaredRole: typeof body?.declaredRole === 'string' ? body.declaredRole.slice(0, 60) : undefined,
        ownershipMethodToCheck:
          body?.ownershipMethodToCheck === 'meta' ||
          body?.ownershipMethodToCheck === 'file' ||
          body?.ownershipMethodToCheck === 'dns'
            ? body.ownershipMethodToCheck
            : undefined,
      });
      res.json({ report });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'تم رفض الرابط أو تعذر فحصه أمنياً.',
      });
    }
  });

  app.post('/api/url-to-app/create', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const body = req.body as {
      scanId?: string;
      name?: string;
      packageName?: string;
      declaredAuthorization?: boolean;
      declaredRole?: string;
      fileSharingEnabled?: boolean;
      downloadManagerEnabled?: boolean;
      linkHandlingEnabled?: boolean;
      linkOpenMode?: 'in_app' | 'external' | 'ask';
      screenshotProtectionEnabled?: boolean;
    };

    const scanId = typeof body?.scanId === 'string' ? body.scanId.trim() : '';
    if (!scanId) {
      res.status(403).json({
        error: 'لا يمكن تحويل أي رابط بدون اجتياز الفحص الأمني والقانوني المسبق أولاً.',
      });
      return;
    }

    let approvedReport;
    try {
      approvedReport = assertApprovedScanForConversion({
        scanId,
        userId: u.id,
        declaredAuthorization: Boolean(body?.declaredAuthorization),
        declaredRole: typeof body?.declaredRole === 'string' ? body.declaredRole.slice(0, 60) : undefined,
      });
    } catch (err) {
      res.status(403).json({
        error: err instanceof Error ? err.message : 'تم رفض تحويل الرابط لأسباب أمنية أو قانونية.',
      });
      return;
    }

    try {
      const appName = (typeof body?.name === 'string' && body.name.trim()
        ? body.name.trim()
        : approvedReport.siteName || approvedReport.hostname
      ).slice(0, 100);

      const safeHostSlug = approvedReport.hostname
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 18) || 'site';
      const rawPkg = (
        typeof body?.packageName === 'string' && body.packageName.trim()
          ? body.packageName.trim()
          : `com.appbuilder.${safeHostSlug}${Date.now().toString().slice(-3)}`
      )
        .trim()
        .toLowerCase();

      const pkgCheck = validatePackageName(rawPkg);
      if (!pkgCheck.valid) {
        res.status(400).json({ error: pkgCheck.error });
        return;
      }

      const wrapperFiles = buildWebsiteWrapperFiles({
        appName,
        packageName: rawPkg,
        websiteUrl: approvedReport.finalUrl,
        description: approvedReport.description,
      });
      const starter = createStarterProjectFiles({
        stack: 'web',
        appName,
        packageName: rawPkg,
        versionName: '1.0.0',
        versionCode: 1,
      });
      const nowMs = Date.now();
      const securityStatus: 'approved' | 'warning' =
        approvedReport.securityResult === 'warning' ? 'warning' : 'approved';

      const appConfig = normalizeIdeMetadata(
        {
          ...starter.metadata,
          serverBaseUrl: resolveRequestOrigin(req),
          otaVersion: 1,
          otaTimestampMs: nowMs,
          identityVersion: 1,
          fileSharingEnabled: body?.fileSharingEnabled !== false,
          downloadManagerEnabled: Boolean(body?.downloadManagerEnabled),
          linkHandlingEnabled: Boolean(body?.linkHandlingEnabled),
          linkOpenMode:
            body?.linkOpenMode === 'external' || body?.linkOpenMode === 'ask'
              ? body.linkOpenMode
              : 'in_app',
          screenshotProtectionEnabled: Boolean(body?.screenshotProtectionEnabled),
          sourceWebsiteUrl: approvedReport.finalUrl,
          websiteSecurityScanId: approvedReport.scanId,
          websiteSecurityStatus: securityStatus,
          websiteSecurityBlockReason: undefined,
          websiteSecurityLastCheckedAt: approvedReport.checkedAt,
          websiteOwnershipStatus: approvedReport.ownershipVerification.status,
        },
        'web',
      );

      const now = new Date();
      const existingSamePkg = await db
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.userId, u.id), eq(projects.packageName, rawPkg)))
        .limit(1);

      let savedRows;
      if (existingSamePkg.length > 0) {
        savedRows = await db
          .update(projects)
          .set({
            name: appName,
            stack: 'web',
            files: wrapperFiles,
            appConfig,
            updatedAt: now,
            lastSavedAt: now,
          })
          .where(eq(projects.id, existingSamePkg[0].id))
          .returning();
      } else {
        savedRows = await db
          .insert(projects)
          .values({
            userId: u.id,
            templateId: null,
            name: appName,
            stack: 'web',
            packageName: rawPkg,
            versionName: '1.0.0',
            versionCode: 1,
            status: 'draft',
            files: wrapperFiles,
            signingConfig: { hasCustomKeystore: false },
            appConfig,
          })
          .returning();
      }

      triggerDebouncedBackup('create_url_project');
      void broadcastPlatformAppsCount();
      res.status(201).json({ project: serializeProject(savedRows[0]), report: approvedReport });
    } catch (error) {
      console.error('URL-to-App creation failed:', error);
      res.status(500).json({ error: 'تعذر إنشاء تطبيق الموقع.' });
    }
  });

  app.post('/api/projects/:id/website-security/recheck', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const projId = Number(req.params.id);
    if (!Number.isFinite(projId) || projId <= 0) {
      res.status(400).json({ error: 'معرّف المشروع غير صالح.' });
      return;
    }
    try {
      const rows = await db.select().from(projects).where(eq(projects.id, projId)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      const proj = rows[0];
      if (proj.userId !== u.id && u.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح لك بفحص هذا المشروع.' });
        return;
      }
      const prevMeta = normalizeIdeMetadata(proj.appConfig, normalizeStack(proj.stack));
      if (!prevMeta.sourceWebsiteUrl) {
        res.status(400).json({ error: 'هذا المشروع ليس مرتبطاً برابط موقع خارجي.' });
        return;
      }

      const report = await runWebsiteSecurityScan({
        userId: proj.userId,
        rawUrl: prevMeta.sourceWebsiteUrl,
        declaredAuthorization: prevMeta.websiteOwnershipStatus === 'authorized_declaration',
      });

      const isRejected = report.finalDecision === 'rejected';
      const nextStatus: 'approved' | 'warning' | 'suspended' = isRejected
        ? 'suspended'
        : report.securityResult === 'warning'
          ? 'warning'
          : 'approved';
      const nextBlockReason = isRejected
        ? report.rejectionReasonsAr[0] || 'تم اكتشاف مؤشرات مخاطر أمنية أو قانونية في الموقع.'
        : undefined;

      const updatedMeta = normalizeIdeMetadata(
        {
          ...prevMeta,
          websiteSecurityScanId: report.scanId,
          websiteSecurityStatus: nextStatus,
          websiteSecurityBlockReason: nextBlockReason,
          websiteSecurityLastCheckedAt: report.checkedAt,
          identityVersion: (prevMeta.identityVersion || 1) + 1,
        },
        normalizeStack(proj.stack),
      );

      const updatedRows = await db
        .update(projects)
        .set({ appConfig: updatedMeta, updatedAt: new Date() })
        .where(eq(projects.id, proj.id))
        .returning();

      broadcastRuntimeEvent(proj.packageName, 'identity_update', {
        websiteSecurityStatus: nextStatus,
        websiteSecurityBlocked: nextStatus === 'suspended',
        websiteSecurityBlockReason: nextBlockReason || '',
        websiteSecurityLastCheckedAt: report.checkedAt,
      });

      res.json({ project: serializeProject(updatedRows[0]), report });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إعادة فحص الموقع.' });
    }
  });

  app.post('/api/projects/:id/website-security/status', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const projId = Number(req.params.id);
    const body = req.body as { action?: 'suspend' | 'restore'; reason?: string };
    if (!Number.isFinite(projId) || projId <= 0) {
      res.status(400).json({ error: 'معرّف المشروع غير صالح.' });
      return;
    }
    const action = body?.action === 'restore' ? 'restore' : body?.action === 'suspend' ? 'suspend' : null;
    if (!action) {
      res.status(400).json({ error: 'الإجراء المطلوب غير صالح.' });
      return;
    }
    try {
      const rows = await db.select().from(projects).where(eq(projects.id, projId)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      const proj = rows[0];
      if (proj.userId !== u.id && u.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح لك بتعديل حالة هذا المشروع.' });
        return;
      }
      const prevMeta = normalizeIdeMetadata(proj.appConfig, normalizeStack(proj.stack));
      if (!prevMeta.sourceWebsiteUrl) {
        res.status(400).json({ error: 'هذا المشروع ليس مرتبطاً برابط موقع خارجي.' });
        return;
      }

      let nextStatus: 'approved' | 'warning' | 'suspended' = 'suspended';
      let nextBlockReason: string | undefined;
      let nextScanId = prevMeta.websiteSecurityScanId;
      let nextCheckedAt = prevMeta.websiteSecurityLastCheckedAt;

      if (action === 'suspend') {
        nextStatus = 'suspended';
        nextBlockReason =
          (typeof body?.reason === 'string' && body.reason.trim()
            ? body.reason.trim().slice(0, 240)
            : 'تم إيقاف تحميل محتوى الموقع مؤقتاً من قِبل المالك لحماية المستخدمين.');
      } else {
        // Never allow restoring if the latest scan shows high/critical risk or is missing/expired
        let lastReport = prevMeta.websiteSecurityScanId
          ? getSavedScanReport(prevMeta.websiteSecurityScanId)
          : null;
        if (!lastReport || new Date(lastReport.expiresAt).getTime() < Date.now()) {
          lastReport = await runWebsiteSecurityScan({
            userId: proj.userId,
            rawUrl: prevMeta.sourceWebsiteUrl,
            declaredAuthorization: prevMeta.websiteOwnershipStatus === 'authorized_declaration',
          });
          nextScanId = lastReport.scanId;
          nextCheckedAt = lastReport.checkedAt;
        }
        if (lastReport.finalDecision === 'rejected' || lastReport.riskLevel === 'high' || lastReport.riskLevel === 'critical') {
          res.status(403).json({
            error: `لا يمكن استئناف تحميل الموقع قبل معالجة المخاطر المكتشفة: ${lastReport.rejectionReasonsAr[0] || 'مخاطر أمنية مرتفعة'}`,
            report: lastReport,
          });
          return;
        }
        nextStatus = lastReport.securityResult === 'warning' ? 'warning' : 'approved';
        nextBlockReason = undefined;
      }

      const updatedMeta = normalizeIdeMetadata(
        {
          ...prevMeta,
          websiteSecurityScanId: nextScanId,
          websiteSecurityStatus: nextStatus,
          websiteSecurityBlockReason: nextBlockReason,
          websiteSecurityLastCheckedAt: nextCheckedAt,
          identityVersion: (prevMeta.identityVersion || 1) + 1,
        },
        normalizeStack(proj.stack),
      );

      const updatedRows = await db
        .update(projects)
        .set({ appConfig: updatedMeta, updatedAt: new Date() })
        .where(eq(projects.id, proj.id))
        .returning();

      broadcastRuntimeEvent(proj.packageName, 'identity_update', {
        websiteSecurityStatus: nextStatus,
        websiteSecurityBlocked: nextStatus === 'suspended',
        websiteSecurityBlockReason: nextBlockReason || '',
        websiteSecurityLastCheckedAt: nextCheckedAt || null,
      });

      res.json({ project: serializeProject(updatedRows[0]) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحديث حالة الموقع.' });
    }
  });

  app.post('/api/projects/import-zip', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const body = req.body as {
      name?: string;
      packageName?: string;
      stack?: ProjectStack;
      zipBase64?: string;
    };

    if (!body.zipBase64 || typeof body.zipBase64 !== 'string') {
      res.status(400).json({ error: 'يرجى رفع ملف ZIP صالح للمشروع.' });
      return;
    }

    try {

      const rawBase64 = body.zipBase64.includes(',') ? body.zipBase64.split(',')[1] : body.zipBase64;
      const buf = Buffer.from(rawBase64, 'base64');
      if (buf.length > 8 * 1024 * 1024) {
        res.status(400).json({ error: 'حجم ملف ZIP يتجاوز الحد المسموح (8 ميجابايت).' });
        return;
      }

      const zip = await JSZip.loadAsync(buf);
      const extractedFiles: ProjectFile[] = [];
      const textExtensions = new Set([
        '.java',
        '.kt',
        '.kts',
        '.dart',
        '.html',
        '.htm',
        '.css',
        '.js',
        '.mjs',
        '.ts',
        '.xml',
        '.json',
        '.yaml',
        '.yml',
        '.gradle',
        '.properties',
        '.pro',
        '.md',
        '.txt',
      ]);

      const entries = Object.values(zip.files);
      for (const entry of entries) {
        if (entry.dir) continue;
        const safePath = sanitizeProjectFilePath(entry.name);
        if (!safePath) continue;
        const ext = path.extname(safePath).toLowerCase();
        if (!textExtensions.has(ext)) continue;
        const content = await entry.async('string');
        if (content.length > 500_000) continue;
        extractedFiles.push({ path: safePath, content });
        if (extractedFiles.length >= 120) break;
      }

      if (extractedFiles.length === 0) {
        res.status(400).json({ error: 'لم يتم العثور على ملفات برمجية نصية صالحة داخل ملف ZIP.' });
        return;
      }

      const detectedStack = body.stack ? normalizeStack(body.stack) : detectStackFromFiles(extractedFiles);
      const appName = (body.name || 'مشروع مستورد').trim().slice(0, 100);
      const pkg = (body.packageName || `com.appbuilder.imp${Date.now().toString().slice(-4)}`).trim().toLowerCase();
      const pkgCheck = validatePackageName(pkg);
      if (!pkgCheck.valid) {
        res.status(400).json({ error: pkgCheck.error });
        return;
      }

      const meta = normalizeIdeMetadata({ entryFile: extractedFiles[0].path }, detectedStack);
      const inserted = await db
        .insert(projects)
        .values({
          userId: u.id,
          name: appName,
          stack: detectedStack,
          packageName: pkg,
          versionName: '1.0.0',
          versionCode: 1,
          status: 'draft',
          files: extractedFiles,
          signingConfig: { hasCustomKeystore: false },
          appConfig: meta,
        })
        .onConflictDoUpdate({
          target: [projects.userId, projects.packageName],
          set: {
            name: appName,
            stack: detectedStack,
            files: extractedFiles,
            appConfig: meta,
            updatedAt: new Date(),
            lastSavedAt: new Date(),
          },
        })
        .returning();

      void broadcastPlatformAppsCount();
      res.status(201).json({ project: serializeProject(inserted[0]) });
    } catch (error) {
      console.error('Import ZIP failed:', error);
      res.status(500).json({ error: 'تعذر استيراد ملف ZIP. تأكد من سلامة الأرشيف.' });
    }
  });

  app.get('/api/projects/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح لك بالوصول إلى هذا المشروع.' });
        return;
      }
      res.json({ project: serializeProject(rows[0]) });
    } catch (error) {
      console.error('Get project failed:', error);
      res.status(500).json({ error: 'تعذر جلب المشروع.' });
    }
  });

  app.get('/api/projects/:id/export-zip', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بتصدير هذا المشروع.' });
        return;
      }
      const proj = rows[0];
      const zip = new JSZip();
      for (const f of Array.isArray(proj.files) ? proj.files : []) {
        const safe = sanitizeProjectFilePath(f.path);
        if (safe) zip.file(safe, f.content);
      }
      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const fileName = `${proj.packageName}-v${proj.versionName}-source.zip`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(buffer);
    } catch (error) {
      console.error('Export zip failed:', error);
      res.status(500).json({ error: 'تعذر تصدير المشروع.' });
    }
  });

  app.patch('/api/projects/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const existing = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (existing.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (existing[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بتعديل هذا المشروع.' });
        return;
      }

      const body = req.body as {
        name?: string;
        stack?: ProjectStack;
        packageName?: string;
        versionName?: string;
        versionCode?: number;
        status?: 'draft' | 'ready' | 'building' | 'published';
        files?: ProjectFile[];
        appConfig?: Partial<IdeProjectMetadata>;
      };

      const nextStack = body.stack ? normalizeStack(body.stack) : normalizeStack(existing[0].stack);
      const nextName = (body.name ?? existing[0].name).trim().slice(0, 100);
      const nextPkg = (body.packageName ?? existing[0].packageName).trim().toLowerCase();
      const nextVerName = (body.versionName ?? existing[0].versionName).trim();
      const rawVerCode = Number(body.versionCode ?? existing[0].versionCode);
      const nextVerCode = Number.isInteger(rawVerCode) && rawVerCode >= 1 ? rawVerCode : 1;

      const pkgCheck = validatePackageName(nextPkg);
      if (!pkgCheck.valid) {
        res.status(400).json({ error: pkgCheck.error });
        return;
      }
      if (nextPkg !== existing[0].packageName.toLowerCase()) {
        const collision = await db
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.userId, existing[0].userId), eq(projects.packageName, nextPkg)))
          .limit(1);
        if (collision.length > 0 && collision[0].id !== id) {
          res.status(409).json({ error: 'يوجد مشروع آخر بنفس معرّف الحزمة داخل حسابك.' });
          return;
        }
      }
      if (!validateVersionName(nextVerName)) {
        res.status(400).json({ error: 'صيغة رقم الإصدار يجب أن تكون مثل 1.0.0' });
        return;
      }

      const prevStack = normalizeStack(existing[0].stack);
      const prevMeta = normalizeIdeMetadata(existing[0].appConfig, prevStack);
      const prevName = existing[0].name;

      const nextFiles =
        body.files !== undefined ? sanitizeProjectFiles(body.files) : (existing[0].files as ProjectFile[]);
      const rawPatch = (body.appConfig || {}) as Record<string, unknown>;
      const iconExplicitlyCleared =
        ('appIcon' in rawPatch && (rawPatch.appIcon === null || rawPatch.appIcon === '')) ||
        ('appIcon' in rawPatch && typeof rawPatch.appIcon === 'string' && rawPatch.appIcon.trim() === '');
      const splashExplicitlyCleared =
        ('splashMediaUrl' in rawPatch && (rawPatch.splashMediaUrl === null || rawPatch.splashMediaUrl === '')) ||
        ('splashMediaUrl' in rawPatch && typeof rawPatch.splashMediaUrl === 'string' && rawPatch.splashMediaUrl.trim() === '');

      const sanitizedPatchInput: Record<string, unknown> = { ...rawPatch };
      if (iconExplicitlyCleared) {
        delete sanitizedPatchInput.appIcon;
        delete sanitizedPatchInput.appIconThumb;
      } else if ('appIconThumb' in rawPatch && (rawPatch.appIconThumb === null || rawPatch.appIconThumb === '')) {
        delete sanitizedPatchInput.appIconThumb;
      }
      if (splashExplicitlyCleared) {
        delete sanitizedPatchInput.splashMediaUrl;
        delete sanitizedPatchInput.splashMediaType;
        sanitizedPatchInput.splashEnabled = false;
      } else if ('splashMediaType' in rawPatch && (rawPatch.splashMediaType === null || rawPatch.splashMediaType === '')) {
        delete sanitizedPatchInput.splashMediaType;
      }

      const materializedPatchConfig = await materializeEmbeddedImages(
        existing[0].userId,
        sanitizedPatchInput as Partial<IdeProjectMetadata>,
      );
      const mergedRawMeta: Record<string, unknown> = {
        ...prevMeta,
        ...(materializedPatchConfig || {}),
        serverBaseUrl: materializedPatchConfig?.serverBaseUrl || prevMeta.serverBaseUrl || resolveRequestOrigin(req),
      };
      if (iconExplicitlyCleared) {
        delete mergedRawMeta.appIcon;
        delete mergedRawMeta.appIconThumb;
      }
      if ('appIconThumb' in rawPatch && (rawPatch.appIconThumb === null || rawPatch.appIconThumb === '')) {
        delete mergedRawMeta.appIconThumb;
      }
      if (splashExplicitlyCleared) {
        delete mergedRawMeta.splashMediaUrl;
        delete mergedRawMeta.splashMediaType;
        mergedRawMeta.splashEnabled = false;
      }
      const nextMeta = normalizeIdeMetadata(mergedRawMeta as Partial<IdeProjectMetadata>, nextStack);

      const effectiveName = nextName || prevName;
      const identityChanged = hasAppIdentityChanged({
        prevName,
        nextName: effectiveName,
        prevIcon: prevMeta.appIcon,
        nextIcon: nextMeta.appIcon,
      });
      const otaPayloadChanged = hasOtaPayloadChanged({
        prevFiles: existing[0].files as ProjectFile[],
        nextFiles,
        prevMeta,
        nextMeta,
      });

      const nowDate = new Date();
      const nowMs = nowDate.getTime();
      // Auto-saves persist silently to the database and do NOT spam user devices with update notifications.
      // Only explicit POST /api/projects/:id/publish-ota broadcasts verified OTA/identity updates.
      nextMeta.identityVersion = Math.max(prevMeta.identityVersion || 1, nextMeta.identityVersion || 1);
      nextMeta.otaVersion = Math.max(prevMeta.otaVersion || 1, nextMeta.otaVersion || 1);
      nextMeta.otaTimestampMs = prevMeta.otaTimestampMs || nowMs;

      const updated = await db
        .update(projects)
        .set({
          name: effectiveName,
          stack: nextStack,
          packageName: nextPkg,
          versionName: nextVerName,
          versionCode: nextVerCode,
          status: body.status || existing[0].status,
          files: nextFiles,
          appConfig: nextMeta,
          lastSavedAt: nowDate,
          updatedAt: nowDate,
        })
        .where(eq(projects.id, id))
        .returning();

      // Permanently bind all referenced media assets to this project ID.
      // Old media assets are preserved in DB and storage across edits/updates and only cleaned up on explicit hard delete.
      const updatedFileContents = Array.isArray(updated[0].files)
        ? (updated[0].files as ProjectFile[])
            .filter((f) => typeof f?.content === 'string' && /uploads\//i.test(f.content))
            .map((f) => f.content)
        : [];
      const historyRefs = Array.isArray(nextMeta.remoteIconHistory)
        ? nextMeta.remoteIconHistory.flatMap((h) => [h.url, h.thumbUrl])
        : [];
      await bindMediaAssetsToProject(id, updated[0].userId, [
        nextMeta.appIcon,
        nextMeta.appIconThumb,
        nextMeta.originalAppIcon,
        nextMeta.originalAppIconThumb,
        nextMeta.remoteIconUrl,
        nextMeta.remoteIconThumbUrl,
        ...historyRefs,
        nextMeta.splashMediaUrl,
        ...updatedFileContents,
      ]);

      const iconRemovedOrChanged = iconExplicitlyCleared || prevMeta.appIcon !== nextMeta.appIcon;
      const splashRemovedOrChanged = splashExplicitlyCleared || prevMeta.splashMediaUrl !== nextMeta.splashMediaUrl;
      if (iconRemovedOrChanged || splashRemovedOrChanged) {
        await purgeDeletedProjectMediaFromWorkspaces(id, {
          clearIcon: iconRemovedOrChanged,
          clearSplash: splashRemovedOrChanged,
        });
      }

      const serialized = serializeProject(updated[0]);
      triggerDebouncedBackup('update_project');
      res.json({
        project: serialized,
        identityChanged,
        otaPending: otaPayloadChanged || identityChanged,
        otaChanged: otaPayloadChanged || identityChanged,
        serverSavedAt: nowDate.toISOString(),
      });
    } catch (error) {
      console.error('Update project failed:', error);
      res.status(500).json({ error: 'تعذر حفظ التعديلات.' });
    }
  });

  app.post('/api/projects/:id/remote-icon', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const existing = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (existing.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      const proj = existing[0];
      if (proj.userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بتغيير أيقونة هذا المشروع.' });
        return;
      }

      const body = (req.body || {}) as {
        iconUrl?: string;
        iconThumbUrl?: string;
        dataUrl?: string;
        filename?: string;
        mimeType?: string;
        label?: string;
      };

      const stack = normalizeStack(proj.stack);
      const prevMeta = normalizeIdeMetadata(proj.appConfig, stack);
      const origin = resolveRequestOrigin(req);

      let nextIconUrl: string | null = null;
      let nextThumbUrl: string | undefined;

      if (typeof body.dataUrl === 'string' && body.dataUrl.trim().startsWith('data:')) {
        const decoded = decodeAnyDataUrlPayload({
          dataUrl: body.dataUrl.trim(),
          mimeType: body.mimeType,
          filename: body.filename,
        });
        if (!decoded) {
          res.status(400).json({ error: 'تعذر قراءة بيانات الصورة المرسلة.' });
          return;
        }
        const saved = await processAndSaveAppIcon(proj.userId, decoded.buf, decoded.extHint, proj.id);
        nextIconUrl = saved.url;
        nextThumbUrl = saved.webpUrl || saved.thumbUrl;
      } else if (typeof body.iconUrl === 'string' && body.iconUrl.trim()) {
        const candidate = body.iconUrl.trim();
        const uploadName = extractSafeUploadNameFromAnyUrl(candidate);
        if (uploadName) {
          const hydrated = await ensureMediaFileOnDisk(uploadName);
          if (!hydrated) {
            res.status(400).json({ error: 'ملف الأيقونة غير موجود على الخادم. يرجى إعادة رفع الصورة.' });
            return;
          }
          nextIconUrl = `/uploads/${hydrated.fileName}`;
          if (typeof body.iconThumbUrl === 'string' && body.iconThumbUrl.trim()) {
            const thumbName = extractSafeUploadNameFromAnyUrl(body.iconThumbUrl.trim());
            if (thumbName) {
              const hydratedThumb = await ensureMediaFileOnDisk(thumbName);
              if (hydratedThumb) nextThumbUrl = `/uploads/${hydratedThumb.fileName}`;
            }
          }
        } else if (/^https?:\/\//i.test(candidate)) {
          const safe = sanitizeExternalUrl(candidate);
          if (!safe || safe === '#') {
            res.status(400).json({ error: 'رابط الأيقونة غير صالح.' });
            return;
          }
          nextIconUrl = safe;
        } else {
          res.status(400).json({ error: 'صيغة رابط الأيقونة غير صالحة.' });
          return;
        }
      } else {
        res.status(400).json({ error: 'يرجى اختيار صورة أيقونة جديدة أولاً.' });
        return;
      }

      const nowDate = new Date();
      const nowIso = nowDate.toISOString();
      const prevActiveUrl = prevMeta.remoteIconUrl || prevMeta.appIcon;
      const prevActiveThumb = prevMeta.remoteIconThumbUrl || prevMeta.appIconThumb;
      const prevVer = Math.max(1, prevMeta.remoteIconVersion || 1);
      const nextVer = prevMeta.remoteIconUrl || prevMeta.remoteIconVersion ? prevVer + 1 : 2;
      const cleanLabel =
        typeof body.label === 'string' && body.label.trim()
          ? body.label.trim().slice(0, 80)
          : undefined;

      // Preserve the very first icon as originalAppIcon so the owner can always restore it
      const originalAppIcon = prevMeta.originalAppIcon || prevActiveUrl || nextIconUrl;
      const originalAppIconThumb = prevMeta.originalAppIcon
        ? prevMeta.originalAppIconThumb
        : prevActiveThumb;

      const prevHistory = Array.isArray(prevMeta.remoteIconHistory) ? [...prevMeta.remoteIconHistory] : [];
      if (prevActiveUrl && prevActiveUrl !== nextIconUrl && !prevActiveUrl.startsWith('data:')) {
        const alreadyTop = prevHistory.find((h) => h.url === prevActiveUrl);
        if (!alreadyTop) {
          prevHistory.unshift({
            version: prevVer,
            url: prevActiveUrl,
            ...(prevActiveThumb ? { thumbUrl: prevActiveThumb } : {}),
            ...(prevMeta.remoteIconUpdatedAt ? { updatedAt: prevMeta.remoteIconUpdatedAt } : { updatedAt: new Date(proj.updatedAt).toISOString() }),
          });
        }
      }
      const nextHistory = prevHistory.filter((h) => h.url !== nextIconUrl).slice(0, 10);

      const nextMeta = normalizeIdeMetadata(
        {
          ...prevMeta,
          appIcon: nextIconUrl,
          appIconThumb: nextThumbUrl || nextIconUrl,
          originalAppIcon,
          ...(originalAppIconThumb ? { originalAppIconThumb } : {}),
          remoteIconUrl: nextIconUrl,
          remoteIconThumbUrl: nextThumbUrl || nextIconUrl,
          remoteIconVersion: nextVer,
          remoteIconUpdatedAt: nowIso,
          remoteIconHistory: nextHistory,
          serverBaseUrl: prevMeta.serverBaseUrl || origin,
        },
        stack,
      );

      const updated = await db
        .update(projects)
        .set({
          appConfig: nextMeta,
          lastSavedAt: nowDate,
          updatedAt: nowDate,
        })
        .where(eq(projects.id, id))
        .returning();

      await bindMediaAssetsToProject(id, proj.userId, [
        nextMeta.appIcon,
        nextMeta.appIconThumb,
        nextMeta.originalAppIcon,
        nextMeta.originalAppIconThumb,
        nextMeta.remoteIconUrl,
        nextMeta.remoteIconThumbUrl,
        ...nextHistory.flatMap((h) => [h.url, h.thumbUrl]),
      ]);

      const serialized = serializeProject(updated[0]);
      const absoluteIconUrl = appendVersionParams(
        nextIconUrl.startsWith('/') ? `${origin}${nextIconUrl}` : nextIconUrl,
        nextVer,
        nowDate.getTime(),
      );

      const connectedCount = runtimeSseClients.get(serialized.packageName)?.size ?? 0;
      broadcastRuntimeEvent(serialized.packageName, 'remote_icon_update', {
        projectId: serialized.id,
        appName: serialized.name,
        remoteIconUrl: absoluteIconUrl,
        remoteIconVersion: nextVer,
        remoteIconUpdatedAt: nowIso,
        label: cleanLabel || null,
        servedAtMs: nowDate.getTime(),
      });

      triggerDebouncedBackup('remote_icon_update');
      res.json({
        project: serialized,
        remoteIconVersion: nextVer,
        remoteIconUrl: absoluteIconUrl,
        targetedDevices: connectedCount,
      });
    } catch (error) {
      console.error('Remote icon update failed:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'تعذر تحديث أيقونة التطبيق عن بُعد.' });
    }
  });

  app.post('/api/projects/:id/remote-icon/restore', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const existing = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (existing.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      const proj = existing[0];
      if (proj.userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح باستعادة أيقونة هذا المشروع.' });
        return;
      }

      const body = (req.body || {}) as { target?: 'original' | 'previous'; version?: number };
      const stack = normalizeStack(proj.stack);
      const prevMeta = normalizeIdeMetadata(proj.appConfig, stack);
      const origin = resolveRequestOrigin(req);
      const history = Array.isArray(prevMeta.remoteIconHistory) ? [...prevMeta.remoteIconHistory] : [];

      let restoreUrl: string | undefined;
      let restoreThumb: string | undefined;
      if (body.target === 'original' && prevMeta.originalAppIcon) {
        restoreUrl = prevMeta.originalAppIcon;
        restoreThumb = prevMeta.originalAppIconThumb;
      } else if (typeof body.version === 'number' && Number.isFinite(body.version)) {
        const hit = history.find((h) => h.version === Math.floor(body.version!));
        if (hit) {
          restoreUrl = hit.url;
          restoreThumb = hit.thumbUrl;
        }
      } else if (history.length > 0) {
        restoreUrl = history[0].url;
        restoreThumb = history[0].thumbUrl;
      } else if (prevMeta.originalAppIcon) {
        restoreUrl = prevMeta.originalAppIcon;
        restoreThumb = prevMeta.originalAppIconThumb;
      }

      if (!restoreUrl) {
        res.status(400).json({ error: 'لا توجد أيقونة سابقة محفوظة للاستعادة.' });
        return;
      }

      // If stored in /uploads, make sure it still exists on disk/DB
      const uploadName = extractSafeUploadNameFromAnyUrl(restoreUrl);
      if (uploadName) {
        const hydrated = await ensureMediaFileOnDisk(uploadName);
        if (!hydrated) {
          res.status(404).json({ error: 'تعذر العثور على ملف الأيقونة السابقة على الخادم.' });
          return;
        }
        restoreUrl = `/uploads/${hydrated.fileName}`;
      }

      const nowDate = new Date();
      const nowIso = nowDate.toISOString();
      const prevActiveUrl = prevMeta.remoteIconUrl || prevMeta.appIcon;
      const prevActiveThumb = prevMeta.remoteIconThumbUrl || prevMeta.appIconThumb;
      const prevVer = Math.max(1, prevMeta.remoteIconVersion || 1);
      const nextVer = prevVer + 1;

      const nextHistory = history.filter((h) => h.url !== restoreUrl);
      if (prevActiveUrl && prevActiveUrl !== restoreUrl && !prevActiveUrl.startsWith('data:')) {
        nextHistory.unshift({
          version: prevVer,
          url: prevActiveUrl,
          ...(prevActiveThumb ? { thumbUrl: prevActiveThumb } : {}),
          updatedAt: prevMeta.remoteIconUpdatedAt || new Date(proj.updatedAt).toISOString(),
        });
      }

      const nextMeta = normalizeIdeMetadata(
        {
          ...prevMeta,
          appIcon: restoreUrl,
          appIconThumb: restoreThumb || restoreUrl,
          remoteIconUrl: restoreUrl,
          remoteIconThumbUrl: restoreThumb || restoreUrl,
          remoteIconVersion: nextVer,
          remoteIconUpdatedAt: nowIso,
          remoteIconHistory: nextHistory.slice(0, 10),
          serverBaseUrl: prevMeta.serverBaseUrl || origin,
        },
        stack,
      );

      const updated = await db
        .update(projects)
        .set({
          appConfig: nextMeta,
          lastSavedAt: nowDate,
          updatedAt: nowDate,
        })
        .where(eq(projects.id, id))
        .returning();

      const serialized = serializeProject(updated[0]);
      const absoluteIconUrl = appendVersionParams(
        restoreUrl.startsWith('/') ? `${origin}${restoreUrl}` : restoreUrl,
        nextVer,
        nowDate.getTime(),
      );

      const connectedCount = runtimeSseClients.get(serialized.packageName)?.size ?? 0;
      broadcastRuntimeEvent(serialized.packageName, 'remote_icon_update', {
        projectId: serialized.id,
        appName: serialized.name,
        remoteIconUrl: absoluteIconUrl,
        remoteIconVersion: nextVer,
        remoteIconUpdatedAt: nowIso,
        restored: true,
        servedAtMs: nowDate.getTime(),
      });

      triggerDebouncedBackup('remote_icon_restore');
      res.json({
        project: serialized,
        remoteIconVersion: nextVer,
        remoteIconUrl: absoluteIconUrl,
        targetedDevices: connectedCount,
      });
    } catch (error) {
      console.error('Remote icon restore failed:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'تعذر استعادة الأيقونة السابقة.' });
    }
  });

  app.post('/api/projects/:id/publish-ota', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const existing = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (existing.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (existing[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بنشر تحديثات هذا المشروع.' });
        return;
      }

      const body = req.body as {
        name?: string;
        files?: ProjectFile[];
        appConfig?: Partial<IdeProjectMetadata>;
        changelog?: string;
        forceUpdate?: boolean;
        isOfficialUpdate?: boolean;
        sendUpdateNotification?: boolean;
        nextVersionCode?: number;
        nextVersionName?: string;
      };

      const stack = normalizeStack(existing[0].stack);
      const prevMeta = normalizeIdeMetadata(existing[0].appConfig, stack);
      const forceUpdate = Boolean(body.forceUpdate);
      const isOfficialUpdate = Boolean(body.isOfficialUpdate) || forceUpdate;
      const changelog = typeof body.changelog === 'string' ? body.changelog.trim().slice(0, 300) : '';
      const nowMs = Date.now();

      const rateCheck = checkOtaRateLimit({
        lastOtaPublishedAt: prevMeta.lastOtaPublishedAt,
        nowMs,
        cooldownMs: 30_000,
        forceUpdate,
      });
      if (!rateCheck.allowed) {
        res.status(429).json({
          error: `يرجى الانتظار ${rateCheck.retryAfterSec} ثانية قبل إرسال تحديث جديد لتجنب إزعاج المستخدمين.`,
          retryAfterSec: rateCheck.retryAfterSec,
        });
        return;
      }

      // Take a live backup snapshot immediately before publishing an OTA update
      try {
        await createBackupSnapshotAsync('pre_publish_ota');
      } catch {
        // Non-fatal backup error should not block publishing
      }

      const nextName = (body.name ?? existing[0].name).trim().slice(0, 100) || existing[0].name;
      const nextFiles =
        body.files !== undefined ? sanitizeProjectFiles(body.files) : (existing[0].files as ProjectFile[]);
      const origin = resolveRequestOrigin(req);

      const requestedVerCode = Number(body.nextVersionCode);
      const effectiveVersionCode =
        isOfficialUpdate
          ? Number.isFinite(requestedVerCode) && requestedVerCode > existing[0].versionCode
            ? Math.floor(requestedVerCode)
            : existing[0].versionCode + 1
          : existing[0].versionCode;
      const effectiveVersionName =
        isOfficialUpdate && body.nextVersionName && validateVersionName(body.nextVersionName)
          ? body.nextVersionName.trim()
          : existing[0].versionName;

      const mergedMeta = normalizeIdeMetadata(
        {
          ...prevMeta,
          ...(body.appConfig || {}),
          serverBaseUrl: body.appConfig?.serverBaseUrl || prevMeta.serverBaseUrl || origin,
        },
        stack,
      );

      const identityChanged = hasAppIdentityChanged({
        prevName: existing[0].name,
        nextName,
        prevIcon: prevMeta.appIcon,
        nextIcon: mergedMeta.appIcon,
      });

      mergedMeta.otaVersion = Math.max(prevMeta.otaVersion || 1, 1) + 1;
      mergedMeta.otaTimestampMs = nowMs;
      mergedMeta.identityVersion = identityChanged
        ? Math.max(prevMeta.identityVersion || 1, 1) + 1
        : Math.max(prevMeta.identityVersion || 1, 1);
      mergedMeta.lastOtaPublishedAt = new Date(nowMs).toISOString();
      mergedMeta.otaChangelog = changelog || undefined;
      mergedMeta.otaForceUpdate = forceUpdate;

      // Classify which registered REAL devices should receive the update notification
      const registeredDevices = await db
        .select()
        .from(appDevices)
        .where(eq(appDevices.projectId, id));
      const realDevices = registeredDevices.filter((d) => !d.isPreview);
      const targeting = classifyUpdateTargetDevices({
        devices: realDevices.map((d) => ({
          deviceId: d.deviceId,
          installedVersionCode: d.installedVersionCode,
          installedIdentityVersion: d.installedIdentityVersion,
          otaVersion: d.lastOtaVersion,
          notificationsEnabled: d.notificationsEnabled,
        })),
        targetOtaVersion: mergedMeta.otaVersion,
        targetVersionCode: effectiveVersionCode,
        targetIdentityVersion: mergedMeta.identityVersion,
        identityChanged,
        forceUpdate,
      });

      const willAutoNotify = shouldSendAutoUpdateNotification({
        isOfficialUpdate,
        sendUpdateNotification: body.sendUpdateNotification,
        versionCode: effectiveVersionCode,
        lastNotifiedVersionCode: prevMeta.lastNotifiedVersionCode,
      });
      if (willAutoNotify) {
        mergedMeta.lastNotifiedVersionCode = effectiveVersionCode;
      }

      const deliveryLog = {
        otaVersion: mergedMeta.otaVersion,
        targetedDevices: targeting.targetedIds.length,
        skippedUpToDate: targeting.skippedUpToDate,
        forceUpdate,
        changelog,
        identityChanged,
        sentAt: mergedMeta.lastOtaPublishedAt,
      };
      mergedMeta.otaLastDeliveryLog = deliveryLog;

      const updated = await db
        .update(projects)
        .set({
          name: nextName,
          files: nextFiles,
          appConfig: mergedMeta,
          versionCode: effectiveVersionCode,
          versionName: effectiveVersionName,
          status: 'published',
          lastSavedAt: new Date(nowMs),
          updatedAt: new Date(nowMs),
        })
        .where(eq(projects.id, id))
        .returning();

      const serialized = serializeProject(updated[0]);
      const wwwFiles = serialized.files.filter((f) => f.path.startsWith('www/'));
      const downloadUrl = appendVersionParams(
        `${origin}/api/app-runtime/${encodeURIComponent(serialized.packageName)}/apk`,
        effectiveVersionCode,
        mergedMeta.otaTimestampMs,
      );

      broadcastRuntimeEvent(serialized.packageName, 'ota_update', {
        projectId: serialized.id,
        appName: serialized.name,
        versionCode: serialized.versionCode,
        versionName: serialized.versionName,
        otaVersion: mergedMeta.otaVersion,
        otaTimestampMs: mergedMeta.otaTimestampMs,
        identityVersion: mergedMeta.identityVersion,
        statusBarMode: mergedMeta.statusBarMode,
        fullscreen: mergedMeta.fullscreen,
        orientationMode: mergedMeta.orientationMode,
        autoRotateOnVideo: mergedMeta.autoRotateOnVideo,
        videoScaleMode: mergedMeta.videoScaleMode === 'fill' ? 'fill' : 'fit',
        notificationPromptEnabled: mergedMeta.notificationPromptEnabled,
        hideScrollbar: mergedMeta.hideScrollbar !== false,
        offlineModeEnabled: Boolean(mergedMeta.offlineModeEnabled),
        screenshotProtectionEnabled: Boolean(mergedMeta.screenshotProtectionEnabled),
        screenshotProtectedPages: mergedMeta.screenshotProtectedPages || '',
        fileSharingEnabled: Boolean(mergedMeta.fileSharingEnabled),
        linkHandlingEnabled: Boolean(mergedMeta.linkHandlingEnabled),
        linkOpenMode: mergedMeta.linkOpenMode || 'in_app',
        downloadManagerEnabled: Boolean(mergedMeta.downloadManagerEnabled),
        splashEnabled: Boolean(mergedMeta.splashEnabled),
        splashFrequency: mergedMeta.splashFrequency || 'always',
        splashMediaUrl: mergedMeta.splashMediaUrl
          ? appendVersionParams(
              mergedMeta.splashMediaUrl.startsWith('/')
                ? `${origin}${mergedMeta.splashMediaUrl}`
                : mergedMeta.splashMediaUrl,
              mergedMeta.otaVersion,
              mergedMeta.otaTimestampMs,
            )
          : null,
        splashMediaType: mergedMeta.splashMediaType || null,
        splashDurationSec: mergedMeta.splashDurationSec || 3,
        mediaControlsEnabled: mergedMeta.mediaControlsEnabled !== false,
        permissions: mergedMeta.permissions || [],
        changelog: changelog || null,
        forceUpdate,
        targetedDevices: targeting.targetedIds.length,
        skippedUpToDate: targeting.skippedUpToDate,
        wwwFiles,
        publishedAt: mergedMeta.lastOtaPublishedAt,
        servedAtMs: nowMs,
      });

      let autoNotificationId: number | null = null;
      if (willAutoNotify) {
        const notifTitle = forceUpdate
          ? `تحديث مهم لـ ${serialized.name} (v${serialized.versionName})`
          : `تحديث جديد لـ ${serialized.name} (v${serialized.versionName})`;
        const notifBody =
          changelog || 'تتوفّر نسخة جديدة محسّنة مع حفظ كامل بياناتك. اضغط للتحديث الآن.';
        const connectedCount = runtimeSseClients.get(serialized.packageName)?.size ?? 0;
        const sentCount = Math.max(targeting.targetedIds.length, connectedCount);
        const insertedNotif = await db
          .insert(appNotifications)
          .values({
            projectId: serialized.id,
            userId: req.dbUser!.id,
            title: notifTitle.slice(0, 120),
            body: notifBody.slice(0, 1000),
            notificationType: 'app_update',
            updateVersionCode: effectiveVersionCode,
            isMandatory: forceUpdate,
            downloadUrl,
            sentCount,
          })
          .returning();
        const n = insertedNotif[0];
        autoNotificationId = n.id;
        broadcastRuntimeEvent(serialized.packageName, 'push_notification', {
          id: n.id,
          projectId: n.projectId,
          title: n.title,
          body: n.body,
          imageUrl: null,
          absoluteImageUrl: null,
          notificationType: 'app_update',
          updateVersionCode: effectiveVersionCode,
          isMandatory: forceUpdate,
          downloadUrl,
          changelog: changelog || null,
          versionName: serialized.versionName,
          sentAtMs: nowMs,
          createdAt: n.createdAt,
        });
      }

      if (identityChanged || isOfficialUpdate) {
        broadcastRuntimeEvent(serialized.packageName, 'identity_update', {
          projectId: serialized.id,
          appName: serialized.name,
          identityVersion: mergedMeta.identityVersion,
          otaVersion: mergedMeta.otaVersion,
          otaTimestampMs: mergedMeta.otaTimestampMs,
          versionCode: serialized.versionCode,
          versionName: serialized.versionName,
          changelog: changelog || null,
          forceUpdate,
          downloadUrl,
          updatedAt: mergedMeta.lastOtaPublishedAt,
        });
      }

      triggerDebouncedBackup('publish_ota');
      res.json({
        project: serialized,
        otaVersion: mergedMeta.otaVersion,
        otaTimestampMs: mergedMeta.otaTimestampMs,
        versionCode: serialized.versionCode,
        versionName: serialized.versionName,
        identityChanged,
        autoNotificationSent: Boolean(autoNotificationId),
        autoNotificationId,
        deliveryLog,
      });
    } catch (error) {
      console.error('Publish OTA failed:', error);
      res.status(500).json({ error: 'تعذر نشر التحديث المباشر.' });
    }
  });

  app.get('/api/projects/:id/notifications', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح.' });
        return;
      }
      const list = await db
        .select()
        .from(appNotifications)
        .where(eq(appNotifications.projectId, id))
        .orderBy(desc(appNotifications.createdAt))
        .limit(50);
      res.json({ notifications: list });
    } catch (error) {
      console.error('List project notifications failed:', error);
      res.status(500).json({ error: 'تعذر جلب الإشعارات.' });
    }
  });

  app.post('/api/projects/:id/notifications', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    const body = req.body as {
      title?: string;
      body?: string;
      imageDataUrl?: string;
      imageUrl?: string;
    };
    const title = (body.title || '').trim();
    const messageBody = (body.body || '').trim();
    if (!title || title.length > 120 || !messageBody || messageBody.length > 1000) {
      res.status(400).json({ error: 'يرجى إدخال عنوان الإشعار (حتى 120 حرف) ونص الإشعار.' });
      return;
    }

    try {
      const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      const proj = rows[0];
      if (proj.userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بإرسال إشعارات لهذا التطبيق.' });
        return;
      }

      let resolvedImageUrl: string | null = null;
      if (body.imageDataUrl) {
        const decoded = decodeAnyDataUrlPayload({ dataUrl: body.imageDataUrl });
        if (!decoded) {
          res.status(400).json({ error: 'يرجى إرفاق صورة إشعار صالحة.' });
          return;
        }
        const saved = await processAndSaveGeneralImage(`notif_${proj.id}`, decoded.buf, decoded.extHint, 1200);
        resolvedImageUrl = saved.url;
      } else if (body.imageUrl) {
        const cleanUrl = sanitizeExternalUrl(body.imageUrl);
        if (cleanUrl === '#') {
          res.status(400).json({ error: 'رابط صورة الإشعار غير صالح.' });
          return;
        }
        resolvedImageUrl = cleanUrl;
      }

      const devices = await db
        .select()
        .from(appDevices)
        .where(and(eq(appDevices.projectId, id), eq(appDevices.notificationsEnabled, true)));
      const connectedCount = runtimeSseClients.get(proj.packageName)?.size ?? 0;
      const sentCount = Math.max(devices.length, connectedCount);

      const inserted = await db
        .insert(appNotifications)
        .values({
          projectId: id,
          userId: req.dbUser!.id,
          title,
          body: messageBody,
          imageUrl: resolvedImageUrl,
          sentCount,
        })
        .returning();

      const origin = resolveRequestOrigin(req);
      const notif = inserted[0];
      const sentAtMs = Date.now();
      const absoluteImageUrl = notif.imageUrl
        ? appendVersionParams(
            notif.imageUrl.startsWith('/') ? `${origin}${notif.imageUrl}` : notif.imageUrl,
            notif.id,
            sentAtMs,
          )
        : null;

      broadcastRuntimeEvent(proj.packageName, 'push_notification', {
        id: notif.id,
        projectId: notif.projectId,
        title: notif.title,
        body: notif.body,
        imageUrl: notif.imageUrl ? appendVersionParams(notif.imageUrl, notif.id, sentAtMs) : null,
        absoluteImageUrl,
        sentAtMs,
        createdAt: notif.createdAt,
      });

      res.status(201).json({ notification: notif });
    } catch (error) {
      console.error('Send push notification failed:', error);
      res.status(500).json({ error: 'تعذر إرسال الإشعار الفوري.' });
    }
  });

  app.get('/api/projects/:id/analytics', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بعرض تحليلات هذا التطبيق.' });
        return;
      }

      const [devices, events, notifs, projBuilds, statsRows] = await Promise.all([
        db.select().from(appDevices).where(eq(appDevices.projectId, id)),
        db
          .select()
          .from(appAnalyticsEvents)
          .where(eq(appAnalyticsEvents.projectId, id))
          .orderBy(desc(appAnalyticsEvents.createdAt)),
        db
          .select()
          .from(appNotifications)
          .where(eq(appNotifications.projectId, id))
          .orderBy(desc(appNotifications.createdAt)),
        db.select({ id: builds.id }).from(builds).where(eq(builds.projectId, id)),
        db.select().from(dailyStats).where(eq(dailyStats.projectId, id)),
      ]);

      const now = Date.now();
      const realDevices = devices.filter(
        (d) =>
          !isPreviewTelemetryEvent({
            isPreview: d.isPreview,
            platform: d.platform,
            deviceId: d.deviceId,
          }),
      );
      const previewDevicesCount = devices.length - realDevices.length;

      const realEvents = events.filter(
        (e) =>
          !isPreviewTelemetryEvent({
            isPreview: e.isPreview,
            platform: typeof e.meta?.['platform'] === 'string' ? e.meta['platform'] : undefined,
            deviceId: e.deviceId,
          }),
      );
      const previewEventsCount = events.length - realEvents.length;

      const totalInstalls = realDevices.length;
      const activeDevices24h = realDevices.filter((d) => {
        const ts = new Date(d.lastSeenAt).getTime();
        return !Number.isNaN(ts) && now - ts <= 86_400_000;
      }).length;
      const notificationsEnabledDevices = realDevices.filter((d) => Boolean(d.notificationsEnabled)).length;
      const notificationOptInRate =
        totalInstalls > 0 ? Math.round((notificationsEnabledDevices / totalInstalls) * 100) : 0;

      const totalOpens = realEvents.filter((e) => e.eventType === 'app_open').length;
      const totalInteractions = realEvents.filter((e) => e.eventType === 'interaction').length;
      const totalNotificationsDelivered = realEvents.filter((e) => e.eventType === 'notification_received').length;
      const totalOtaUpdatesApplied = realEvents.filter((e) => e.eventType === 'ota_applied').length;
      const totalVideoRotations = realEvents.filter((e) => e.eventType === 'video_landscape_enter').length;
      const totalUpdatePrompts = realEvents.filter((e) => e.eventType === 'version_update_prompted').length;

      const dailyMap = new Map<string, { opens: number; interactions: number }>();
      for (let i = 6; i >= 0; i--) {
        const d = new Date(now - i * 86_400_000);
        const key = d.toISOString().slice(0, 10);
        dailyMap.set(key, { opens: 0, interactions: 0 });
      }
      if (statsRows.length > 0) {
        for (const row of statsRows) {
          const bucket = dailyMap.get(row.day);
          if (!bucket) continue;
          bucket.opens += row.opens;
          bucket.interactions += row.interactions;
        }
      } else {
        for (const ev of realEvents) {
          const key = new Date(ev.createdAt).toISOString().slice(0, 10);
          const bucket = dailyMap.get(key);
          if (!bucket) continue;
          if (ev.eventType === 'app_open') bucket.opens += 1;
          if (ev.eventType === 'interaction') bucket.interactions += 1;
        }
      }

      const summary: AppAnalyticsSummary = {
        projectId: id,
        totalInstalls,
        activeDevices24h,
        notificationsEnabledDevices,
        notificationOptInRate,
        totalOpens,
        totalInteractions,
        totalNotificationsSent: notifs.length,
        totalNotificationsDelivered,
        totalOtaUpdatesApplied,
        totalVideoRotations,
        totalUpdatePrompts,
        previewEventsCount,
        previewDevicesCount,
        totalBuilds: projBuilds.length,
        recentNotifications: notifs.slice(0, 15).map((n) => ({
          id: n.id,
          projectId: n.projectId,
          userId: n.userId,
          title: n.title,
          body: n.body,
          imageUrl: n.imageUrl,
          notificationType: (n.notificationType === 'app_update' ? 'app_update' : 'general'),
          updateVersionCode: n.updateVersionCode ?? null,
          isMandatory: Boolean(n.isMandatory),
          downloadUrl: n.downloadUrl ?? null,
          sentCount: n.sentCount,
          createdAt: new Date(n.createdAt).toISOString(),
        })),
        recentEvents: realEvents.slice(0, 25).map((e) => ({
          id: e.id,
          deviceId: e.deviceHash ? e.deviceHash.slice(0, 12) : e.deviceId,
          eventType: e.eventType as AppAnalyticsEventType,
          isPreview: false,
          meta: e.meta ?? null,
          createdAt: new Date(e.createdAt).toISOString(),
        })),
        dailySeries: Array.from(dailyMap.entries()).map(([date, counts]) => ({
          date,
          opens: counts.opens,
          interactions: counts.interactions,
        })),
      };

      res.json({ analytics: summary });
    } catch (error) {
      console.error('Analytics fetch failed:', error);
      res.status(500).json({ error: 'تعذر جلب تحليلات التطبيق.' });
    }
  });

  // Public Android & Live Preview Runtime Endpoints (OTA, Push, Identity Update, Telemetry)
  app.get('/api/app-runtime/:packageName', async (req, res) => {
    const pkg = (req.params.packageName || '').trim().toLowerCase();
    const pkgCheck = validatePackageName(pkg);
    if (!pkgCheck.valid) {
      res.status(400).json({ error: pkgCheck.error });
      return;
    }
    try {
      const projRows = await db
        .select()
        .from(projects)
        .where(eq(projects.packageName, pkg))
        .orderBy(desc(projects.updatedAt))
        .limit(1);
      if (projRows.length === 0) {
        res.status(404).json({ error: 'التطبيق غير موجود.' });
        return;
      }
      const proj = projRows[0];
      const stack = normalizeStack(proj.stack);
      const meta = normalizeIdeMetadata(proj.appConfig, stack);
      const origin = resolveRequestOrigin(req);

      const completedBuilds = await db
        .select()
        .from(builds)
        .where(and(eq(builds.projectId, proj.id), eq(builds.format, 'apk'), eq(builds.status, 'completed')))
        .orderBy(desc(builds.id))
        .limit(1);

      const notifs = await db
        .select()
        .from(appNotifications)
        .where(eq(appNotifications.projectId, proj.id))
        .orderBy(desc(appNotifications.createdAt))
        .limit(15);

      const latestApk = completedBuilds[0] ?? null;
      const latestApkCheck = latestApk ? await verifyBuildArtifactIntegrity(latestApk) : { verified: false };
      const files = Array.isArray(proj.files) ? (proj.files as ProjectFile[]) : [];
      const wwwFiles = stack === 'web' ? files.filter((f) => f.path.startsWith('www/')) : [];

      const servedAtMs = Date.now();
      const effectiveOtaVersion = meta.otaVersion || 1;
      const effectiveOtaTimestampMs = meta.otaTimestampMs || new Date(proj.updatedAt).getTime();

      const payload = {
        projectId: proj.id,
        appId: `ab_${proj.id}_${proj.packageName}`,
        appName: proj.name,
        packageName: proj.packageName,
        stack,
        versionName: proj.versionName,
        versionCode: proj.versionCode,
        otaVersion: effectiveOtaVersion,
        otaTimestampMs: effectiveOtaTimestampMs,
        servedAtMs,
        otaChangelog: meta.otaChangelog || null,
        otaForceUpdate: Boolean(meta.otaForceUpdate),
        identityVersion: meta.identityVersion || 1,
        lastOtaPublishedAt: meta.lastOtaPublishedAt || new Date(proj.updatedAt).toISOString(),
        latestApkVersionCode: latestApk?.versionCode ?? proj.versionCode,
        latestApkVersionName: latestApk?.versionName ?? proj.versionName,
        latestApkAvailable: latestApkCheck.verified,
        latestApkSha256: latestApkCheck.verified ? latestApk?.sha256 ?? null : null,
        latestApkDownloadUrl: appendVersionParams(
          `${origin}/api/app-runtime/${encodeURIComponent(proj.packageName)}/apk`,
          effectiveOtaVersion,
          effectiveOtaTimestampMs,
        ),
        statusBarMode: meta.statusBarMode || 'default',
        fullscreen: Boolean(meta.fullscreen),
        orientationMode: meta.orientationMode || 'portrait',
        autoRotateOnVideo: meta.autoRotateOnVideo !== false,
        videoScaleMode: meta.videoScaleMode === 'fill' ? 'fill' : 'fit',
        notificationPromptEnabled: meta.notificationPromptEnabled !== false,
        hideScrollbar: meta.hideScrollbar !== false,
        offlineModeEnabled: Boolean(meta.offlineModeEnabled),
        screenshotProtectionEnabled: Boolean(meta.screenshotProtectionEnabled),
        screenshotProtectedPages: meta.screenshotProtectedPages || '',
        fileSharingEnabled: Boolean(meta.fileSharingEnabled),
        linkHandlingEnabled: Boolean(meta.linkHandlingEnabled),
        linkOpenMode: meta.linkOpenMode || 'in_app',
        downloadManagerEnabled: Boolean(meta.downloadManagerEnabled),
        sourceWebsiteUrl: meta.sourceWebsiteUrl || null,
        websiteSecurityStatus: meta.websiteSecurityStatus || null,
        websiteSecurityBlocked: meta.websiteSecurityStatus === 'suspended',
        websiteSecurityBlockReason: meta.websiteSecurityBlockReason || '',
        websiteSecurityLastCheckedAt: meta.websiteSecurityLastCheckedAt || null,
        websiteOwnershipStatus: meta.websiteOwnershipStatus || null,
        splashEnabled: Boolean(meta.splashEnabled),
        splashFrequency: meta.splashFrequency || 'always',
        splashMediaUrl: meta.splashMediaUrl
          ? appendVersionParams(
              meta.splashMediaUrl.startsWith('/')
                ? `${origin}${meta.splashMediaUrl}`
                : meta.splashMediaUrl,
              effectiveOtaVersion,
              effectiveOtaTimestampMs,
            )
          : null,
        splashMediaType: meta.splashMediaType || null,
        splashDurationSec: meta.splashDurationSec || 3,
        mediaControlsEnabled: meta.mediaControlsEnabled !== false,
        permissions: meta.permissions || [],
        hasCustomIcon: Boolean(meta.appIcon),
        remoteIconUrl:
          (meta.remoteIconUrl || (meta.appIcon && !meta.appIcon.startsWith('data:') ? meta.appIcon : null))
            ? appendVersionParams(
                (meta.remoteIconUrl || meta.appIcon)!.startsWith('/')
                  ? `${origin}${meta.remoteIconUrl || meta.appIcon}`
                  : (meta.remoteIconUrl || meta.appIcon)!,
                meta.remoteIconVersion || 1,
                meta.remoteIconUpdatedAt ? new Date(meta.remoteIconUpdatedAt).getTime() : effectiveOtaTimestampMs,
              )
            : null,
        remoteIconVersion: meta.remoteIconVersion || 1,
        remoteIconUpdatedAt: meta.remoteIconUpdatedAt || null,
        wwwFiles,
        notifications: notifs.map((n) => ({
          id: n.id,
          title: n.title,
          body: n.body,
          imageUrl: n.imageUrl
            ? appendVersionParams(
                n.imageUrl.startsWith('/') ? `${origin}${n.imageUrl}` : n.imageUrl,
                n.id,
                servedAtMs,
              )
            : null,
          notificationType: n.notificationType === 'app_update' ? 'app_update' : 'general',
          updateVersionCode: n.updateVersionCode ?? null,
          isMandatory: Boolean(n.isMandatory),
          downloadUrl: n.downloadUrl ?? null,
          createdAt: new Date(n.createdAt).toISOString(),
        })),
      };

      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('Surrogate-Control', 'no-store');
      res.setHeader('X-AppBuilder-Ota-Version', String(payload.otaVersion));
      res.setHeader('X-AppBuilder-Ota-Timestamp', String(payload.otaTimestampMs));
      res.setHeader('X-AppBuilder-Served-At', String(servedAtMs));
      const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
      res.removeHeader('ETag');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Length', String(rawBody.length));
      res.end(rawBody);
    } catch (error) {
      console.error('Runtime config fetch failed:', error);
      res.status(500).json({ error: 'تعذر جلب إعدادات التشغيل.' });
    }
  });

  app.get('/api/app-runtime/:packageName/stream', async (req, res) => {
    const pkg = (req.params.packageName || '').trim().toLowerCase();
    const pkgCheck = validatePackageName(pkg);
    if (!pkgCheck.valid) {
      res.status(400).json({ error: pkgCheck.error });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, no-transform');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let set = runtimeSseClients.get(pkg);
    if (!set) {
      set = new Set<express.Response>();
      runtimeSseClients.set(pkg, set);
    }
    set.add(res);

    try {
      const projRows = await db
        .select()
        .from(projects)
        .where(eq(projects.packageName, pkg))
        .orderBy(desc(projects.updatedAt))
        .limit(1);
      if (projRows.length > 0) {
        const p = projRows[0];
        const meta = normalizeIdeMetadata(p.appConfig, normalizeStack(p.stack));
        const origin = resolveRequestOrigin(req);
        const otaVer = meta.otaVersion || 1;
        const otaTs = meta.otaTimestampMs || new Date(p.updatedAt).getTime();
        res.write(
          `event: hello\ndata: ${JSON.stringify({
            projectId: p.id,
            appName: p.name,
            otaVersion: otaVer,
            otaTimestampMs: otaTs,
            servedAtMs: Date.now(),
            identityVersion: meta.identityVersion || 1,
            statusBarMode: meta.statusBarMode || 'default',
            orientationMode: meta.orientationMode || 'portrait',
            autoRotateOnVideo: meta.autoRotateOnVideo !== false,
            videoScaleMode: meta.videoScaleMode === 'fill' ? 'fill' : 'fit',
            notificationPromptEnabled: meta.notificationPromptEnabled !== false,
            hideScrollbar: meta.hideScrollbar !== false,
            offlineModeEnabled: Boolean(meta.offlineModeEnabled),
            screenshotProtectionEnabled: Boolean(meta.screenshotProtectionEnabled),
            screenshotProtectedPages: meta.screenshotProtectedPages || '',
            fileSharingEnabled: Boolean(meta.fileSharingEnabled),
            linkHandlingEnabled: Boolean(meta.linkHandlingEnabled),
            linkOpenMode: meta.linkOpenMode || 'in_app',
            downloadManagerEnabled: Boolean(meta.downloadManagerEnabled),
            sourceWebsiteUrl: meta.sourceWebsiteUrl || null,
            websiteSecurityStatus: meta.websiteSecurityStatus || null,
            websiteSecurityBlocked: meta.websiteSecurityStatus === 'suspended',
            websiteSecurityBlockReason: meta.websiteSecurityBlockReason || '',
            websiteSecurityLastCheckedAt: meta.websiteSecurityLastCheckedAt || null,
            splashEnabled: Boolean(meta.splashEnabled),
            splashMediaUrl: meta.splashMediaUrl
              ? appendVersionParams(
                  meta.splashMediaUrl.startsWith('/') ? `${origin}${meta.splashMediaUrl}` : meta.splashMediaUrl,
                  otaVer,
                  otaTs,
                )
              : null,
            splashDurationSec: meta.splashDurationSec || 3,
            mediaControlsEnabled: meta.mediaControlsEnabled !== false,
            remoteIconVersion: meta.remoteIconVersion || 1,
            remoteIconUrl:
              (meta.remoteIconUrl || (meta.appIcon && !meta.appIcon.startsWith('data:') ? meta.appIcon : null))
                ? appendVersionParams(
                    (meta.remoteIconUrl || meta.appIcon)!.startsWith('/')
                      ? `${origin}${meta.remoteIconUrl || meta.appIcon}`
                      : (meta.remoteIconUrl || meta.appIcon)!,
                    meta.remoteIconVersion || 1,
                    meta.remoteIconUpdatedAt ? new Date(meta.remoteIconUpdatedAt).getTime() : otaTs,
                  )
                : null,
            remoteIconUpdatedAt: meta.remoteIconUpdatedAt || null,
          })}\n\n`,
        );
      } else {
        res.write(`event: hello\ndata: ${JSON.stringify({ packageName: pkg })}\n\n`);
      }
    } catch {
      res.write(`event: hello\ndata: ${JSON.stringify({ packageName: pkg })}\n\n`);
    }

    const pingTimer = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(pingTimer);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(pingTimer);
      const clients = runtimeSseClients.get(pkg);
      if (clients) {
        clients.delete(res);
        if (clients.size === 0) runtimeSseClients.delete(pkg);
      }
    });
  });

  app.post('/api/app-runtime/:packageName/register', async (req, res) => {
    const pkg = (req.params.packageName || '').trim().toLowerCase();
    const pkgCheck = validatePackageName(pkg);
    if (!pkgCheck.valid) {
      res.status(400).json({ error: pkgCheck.error });
      return;
    }

    const body = req.body as {
      deviceId?: string;
      platform?: string;
      isPreview?: boolean;
      eventId?: string;
      notificationsEnabled?: boolean;
      installedVersionCode?: number;
      installedIdentityVersion?: number;
      otaVersion?: number;
      recordOpen?: boolean;
    };

    const deviceId = (body.deviceId || '').trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 120);
    if (!deviceId) {
      res.status(400).json({ error: 'deviceId مطلوب.' });
      return;
    }

    const rateKey = `reg:${pkg}:${req.ip || 'ip'}:${deviceId.slice(0, 32)}`;
    const rate = checkTelemetryRateLimit(rateKey, 45);
    if (!rate.allowed) {
      res.status(429).json({ error: 'تم تجاوز معدل الطلبات المؤقت.', retryAfterSec: rate.retryAfterSec });
      return;
    }

    try {
      const projRows = await db
        .select()
        .from(projects)
        .where(eq(projects.packageName, pkg))
        .orderBy(desc(projects.updatedAt))
        .limit(1);
      if (projRows.length === 0) {
        res.status(404).json({ error: 'التطبيق غير موجود.' });
        return;
      }
      const proj = projRows[0];
      const sigCheck = verifyRuntimeHmacIfPresent({
        req,
        proj,
        deviceId,
        eventType: 'register',
        eventId: body.eventId,
      });
      if (!sigCheck.ok) {
        res.status(401).json({ error: sigCheck.reason || 'توقيع الطلب غير صالح.' });
        return;
      }

      const meta = normalizeIdeMetadata(proj.appConfig, normalizeStack(proj.stack));
      const isPreview = isPreviewTelemetryEvent({
        isPreview: body.isPreview,
        platform: body.platform,
        deviceId,
      });
      const deviceHash = hashDeviceId(deviceId);
      const platform = isPreview ? 'web_preview' : 'android';

      const existingDevices = await db
        .select()
        .from(appDevices)
        .where(and(eq(appDevices.projectId, proj.id), eq(appDevices.deviceId, deviceId)))
        .limit(1);

      const notifEnabled = Boolean(body.notificationsEnabled);
      const prevNotifEnabled = existingDevices[0]?.notificationsEnabled;
      const now = new Date();
      let isNewInstall = false;

      if (existingDevices.length > 0) {
        await db
          .update(appDevices)
          .set({
            deviceHash,
            platform,
            isPreview,
            notificationsEnabled: notifEnabled,
            installedVersionCode: Math.max(1, Number(body.installedVersionCode) || existingDevices[0].installedVersionCode),
            installedIdentityVersion: Math.max(
              1,
              Number(body.installedIdentityVersion) || existingDevices[0].installedIdentityVersion,
            ),
            lastOtaVersion: Math.max(1, Number(body.otaVersion) || existingDevices[0].lastOtaVersion),
            lastSeenAt: now,
          })
          .where(eq(appDevices.id, existingDevices[0].id));
      } else {
        isNewInstall = true;
        await db.insert(appDevices).values({
          projectId: proj.id,
          packageName: proj.packageName,
          deviceId,
          deviceHash,
          platform,
          isPreview,
          notificationsEnabled: notifEnabled,
          installedVersionCode: Math.max(1, Number(body.installedVersionCode) || 1),
          installedIdentityVersion: Math.max(1, Number(body.installedIdentityVersion) || 1),
          lastOtaVersion: Math.max(1, Number(body.otaVersion) || 1),
          lastSeenAt: now,
        });
      }

      if (body.recordOpen !== false) {
        const openEventId =
          typeof body.eventId === 'string' && body.eventId.trim()
            ? body.eventId.trim().slice(0, 100)
            : null;
        let duplicate = false;
        if (openEventId) {
          const dupRows = await db
            .select({ id: appAnalyticsEvents.id })
            .from(appAnalyticsEvents)
            .where(and(eq(appAnalyticsEvents.projectId, proj.id), eq(appAnalyticsEvents.eventId, openEventId)))
            .limit(1);
          duplicate = dupRows.length > 0;
        }
        if (!duplicate) {
          await db.insert(appAnalyticsEvents).values({
            projectId: proj.id,
            deviceId,
            deviceHash,
            eventId: openEventId,
            isPreview,
            eventType: 'app_open',
            meta: { platform, signed: sigCheck.signed },
          });
          if (!isPreview) {
            await bumpDailyStats(proj.id, 'app_open', isNewInstall);
          }
        }
      } else if (isNewInstall && !isPreview) {
        await bumpDailyStats(proj.id, 'notification_permission_granted', true);
      }

      if (prevNotifEnabled !== notifEnabled && typeof body.notificationsEnabled === 'boolean') {
        await db.insert(appAnalyticsEvents).values({
          projectId: proj.id,
          deviceId,
          deviceHash,
          isPreview,
          eventType: notifEnabled ? 'notification_permission_granted' : 'notification_permission_denied',
          meta: { platform, signed: sigCheck.signed },
        });
      }

      res.json({
        ok: true,
        otaVersion: meta.otaVersion || 1,
        identityVersion: meta.identityVersion || 1,
      });
    } catch (error) {
      console.error('Device register failed:', error);
      res.status(500).json({ error: 'تعذر تسجيل الجهاز.' });
    }
  });

  app.post('/api/app-runtime/:packageName/event', async (req, res) => {
    const pkg = (req.params.packageName || '').trim().toLowerCase();
    const pkgCheck = validatePackageName(pkg);
    if (!pkgCheck.valid) {
      res.status(400).json({ error: pkgCheck.error });
      return;
    }

    const body = req.body as {
      deviceId?: string;
      platform?: string;
      isPreview?: boolean;
      eventId?: string;
      eventType?: AppAnalyticsEventType;
      meta?: Record<string, unknown>;
    };
    const deviceId = (body.deviceId || 'anonymous').trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 120) || 'anonymous';
    if (!body.eventType || !ALLOWED_ANALYTICS_EVENTS.has(body.eventType)) {
      res.status(400).json({ error: 'نوع الحدث غير مدعوم.' });
      return;
    }

    const rateKey = `ev:${pkg}:${req.ip || 'ip'}:${deviceId.slice(0, 32)}`;
    const rate = checkTelemetryRateLimit(rateKey, 90);
    if (!rate.allowed) {
      res.status(429).json({ error: 'تم تجاوز معدل الأحداث المؤقت.', retryAfterSec: rate.retryAfterSec });
      return;
    }

    try {
      const projRows = await db
        .select()
        .from(projects)
        .where(eq(projects.packageName, pkg))
        .orderBy(desc(projects.updatedAt))
        .limit(1);
      if (projRows.length === 0) {
        res.status(404).json({ error: 'التطبيق غير موجود.' });
        return;
      }
      const proj = projRows[0];
      const eventId =
        typeof body.eventId === 'string' && body.eventId.trim()
          ? body.eventId.trim().slice(0, 100)
          : null;

      const sigCheck = verifyRuntimeHmacIfPresent({
        req,
        proj,
        deviceId,
        eventType: body.eventType,
        eventId: eventId || undefined,
      });
      if (!sigCheck.ok) {
        res.status(401).json({ error: sigCheck.reason || 'توقيع الحدث غير صالح.' });
        return;
      }

      // Idempotency check so retried offline events are NEVER double-counted
      if (eventId) {
        const dup = await db
          .select({ id: appAnalyticsEvents.id })
          .from(appAnalyticsEvents)
          .where(and(eq(appAnalyticsEvents.projectId, proj.id), eq(appAnalyticsEvents.eventId, eventId)))
          .limit(1);
        if (dup.length > 0) {
          res.status(200).json({ ok: true, deduplicated: true });
          return;
        }
      }

      const isPreview = isPreviewTelemetryEvent({
        isPreview: body.isPreview,
        platform: body.platform || (typeof body.meta?.['platform'] === 'string' ? body.meta['platform'] : undefined),
        deviceId,
      });
      const deviceHash = hashDeviceId(deviceId);
      const platform = isPreview ? 'web_preview' : 'android';

      const existingDevices = await db
        .select()
        .from(appDevices)
        .where(and(eq(appDevices.projectId, proj.id), eq(appDevices.deviceId, deviceId)))
        .limit(1);

      let isNewInstall = false;
      if (existingDevices.length === 0) {
        isNewInstall = true;
        await db.insert(appDevices).values({
          projectId: proj.id,
          packageName: proj.packageName,
          deviceId,
          deviceHash,
          platform,
          isPreview,
          notificationsEnabled: body.eventType === 'notification_permission_granted',
          lastSeenAt: new Date(),
        });
      } else {
        await db
          .update(appDevices)
          .set({
            deviceHash,
            platform,
            isPreview,
            lastSeenAt: new Date(),
            ...(body.eventType === 'notification_permission_granted'
              ? { notificationsEnabled: true }
              : body.eventType === 'notification_permission_denied'
                ? { notificationsEnabled: false }
                : {}),
          })
          .where(eq(appDevices.id, existingDevices[0].id));
      }

      await db.insert(appAnalyticsEvents).values({
        projectId: proj.id,
        deviceId,
        deviceHash,
        eventId,
        isPreview,
        eventType: body.eventType,
        meta: {
          ...(body.meta && typeof body.meta === 'object' ? body.meta : {}),
          platform,
          signed: sigCheck.signed,
        },
      });

      if (!isPreview) {
        await bumpDailyStats(proj.id, body.eventType, isNewInstall);
      }

      res.status(201).json({ ok: true });
    } catch (error) {
      console.error('Analytics event record failed:', error);
      res.status(500).json({ error: 'تعذر تسجيل الحدث.' });
    }
  });

  app.get('/api/app-runtime/:packageName/apk', async (req, res) => {
    const pkg = (req.params.packageName || '').trim().toLowerCase();
    const pkgCheck = validatePackageName(pkg);
    if (!pkgCheck.valid) {
      res.status(400).json({ error: pkgCheck.error });
      return;
    }
    try {
      const completed = await db
        .select()
        .from(builds)
        .where(and(eq(builds.packageName, pkg), eq(builds.format, 'apk'), eq(builds.status, 'completed')))
        .orderBy(desc(builds.id))
        .limit(1);
      const b = completed[0];
      if (!b || !b.fileName) {
        res.status(404).json({ error: 'لا توجد نسخة APK مبنية لهذا التطبيق بعد. قم ببناء APK من الاستوديو أولاً.' });
        return;
      }
      const integrity = await verifyBuildArtifactIntegrity(b);
      if (!integrity.verified || !integrity.targetPath || !integrity.safeBase) {
        res.status(409).json({ error: integrity.reason || 'ملف الحزمة غير متوفر أو تالف.' });
        return;
      }
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('Surrogate-Control', 'no-store');
      if (b.sha256) res.setHeader('X-Artifact-SHA256', b.sha256);
      res.download(integrity.targetPath, integrity.safeBase);
    } catch {
      res.status(404).json({ error: 'ملف الحزمة غير متوفر حالياً.' });
    }
  });

  app.post('/api/projects/:id/duplicate', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const u = req.dbUser!;
    try {
      const existing = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (existing.length === 0 || existing[0].userId !== u.id) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }

      const src = existing[0];
      const copyPkg = `${src.packageName.toLowerCase()}copy${crypto.randomBytes(2).toString('hex')}`;
      const copyName = `${src.name} (نسخة)`;
      const stack = normalizeStack(src.stack);

      const inserted = await db
        .insert(projects)
        .values({
          userId: u.id,
          templateId: src.templateId,
          name: copyName,
          stack,
          packageName: copyPkg,
          versionName: '1.0.0',
          versionCode: 1,
          status: 'draft',
          files: src.files,
          signingConfig: { hasCustomKeystore: false },
          appConfig: normalizeIdeMetadata(src.appConfig, stack),
        })
        .onConflictDoNothing({
          target: [projects.userId, projects.packageName],
        })
        .returning();

      if (inserted.length === 0) {
        res.status(409).json({ error: 'توجد نسخة بنفس الحزمة بالفعل. حاول مجدداً.' });
        return;
      }

      void broadcastPlatformAppsCount();
      res.status(201).json({ project: serializeProject(inserted[0]) });
    } catch (error) {
      console.error('Duplicate failed:', error);
      res.status(500).json({ error: 'تعذر نسخ المشروع.' });
    }
  });

  app.delete('/api/projects/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف المشروع غير صالح.' });
      return;
    }
    try {
      const existing = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (existing.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (existing[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بحذف هذا المشروع.' });
        return;
      }
      const cleanup = await hardDeleteProjectResources(existing[0], req.dbUser!.id);
      res.json({ ok: true, deletedProjectId: id, packageName: existing[0].packageName, cleanup });
    } catch (error) {
      console.error('Delete project failed:', error);
      res.status(500).json({ error: 'تعذر حذف المشروع.' });
    }
  });

  // Project Keystore Signing Endpoints
  app.post('/api/projects/:id/keystore/generate', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const body = req.body as {
      alias?: string;
      storePassword?: string;
      keyPassword?: string;
      commonName?: string;
      organization?: string;
      country?: string;
    };

    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف المشروع غير صالح.' });
      return;
    }
    const alias = (body.alias || 'releasekey').trim();
    const storePassword = body.storePassword || '';
    const keyPassword = body.keyPassword || storePassword;
    const commonName = (body.commonName || 'App Builder Developer').trim();

    if (alias.length < 2 || storePassword.length < 6 || keyPassword.length < 6) {
      res.status(400).json({ error: 'يجب أن يكون اسم المفتاح (Alias) حرفين على الأقل وكلمة المرور 6 أحرف على الأقل.' });
      return;
    }

    try {
      const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بتعديل مفاتيح التوقيع لهذا المشروع.' });
        return;
      }

      const generated = await generateKeystoreFile({
        projectId: id,
        alias,
        storePassword,
        keyPassword,
        commonName,
        organization: body.organization,
        country: body.country,
      });

      const signingConfig: ProjectSigningConfig = {
        hasCustomKeystore: true,
        keystoreFileName: generated.fileName,
        keystoreAlias: alias.replace(/[^a-zA-Z0-9_-]/g, '') || 'releasekey',
        storePasswordEnc: encryptSecret(storePassword),
        keyPasswordEnc: encryptSecret(keyPassword),
        dnCommonName: commonName,
        sha256Fingerprint: generated.sha256Fingerprint,
        updatedAt: new Date().toISOString(),
      };

      const updated = await db
        .update(projects)
        .set({ signingConfig, updatedAt: new Date() })
        .where(eq(projects.id, id))
        .returning();

      res.status(201).json({ project: serializeProject(updated[0]) });
    } catch (error) {
      console.error('Generate keystore failed:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? `تعذر إنشاء Keystore عبر keytool: ${error.message}`
            : 'تعذر إنشاء مفتاح التوقيع.',
      });
    }
  });

  app.post('/api/projects/:id/keystore/upload', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const body = req.body as {
      fileName?: string;
      base64Data?: string;
      alias?: string;
      storePassword?: string;
      keyPassword?: string;
    };

    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف المشروع غير صالح.' });
      return;
    }
    const rawFile = (body.fileName || 'custom.keystore').trim();
    const ext = path.extname(rawFile).toLowerCase();
    if (!['.jks', '.keystore', '.p12', '.pfx'].includes(ext)) {
      res.status(400).json({ error: 'صيغة المفتاح المدعومة هي .jks أو .keystore أو .p12 أو .pfx فقط.' });
      return;
    }
    const alias = (body.alias || '').trim();
    const storePassword = body.storePassword || '';
    const keyPassword = body.keyPassword || storePassword;
    if (!alias || !storePassword || !body.base64Data) {
      res.status(400).json({ error: 'يرجى إرفاق ملف المفتاح مع Alias وكلمة المرور.' });
      return;
    }

    try {
      const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بتعديل مفاتيح التوقيع لهذا المشروع.' });
        return;
      }

      const rawBase64 = body.base64Data.includes(',') ? body.base64Data.split(',')[1] : body.base64Data;
      const buf = Buffer.from(rawBase64, 'base64');
      if (buf.length === 0 || buf.length > 512 * 1024) {
        res.status(400).json({ error: 'حجم ملف Keystore غير صالح (الحد الأقصى 512 KB).' });
        return;
      }

      const targetPath = getProjectKeystorePath(id, rawFile);
      await fs.writeFile(targetPath, buf);

      let fingerprint: string;
      try {
        fingerprint = await readKeystoreFingerprint(targetPath, alias, storePassword);
      } catch {
        await fs.unlink(targetPath).catch(() => {});
        res.status(400).json({ error: 'تعذر قراءة المفتاح المرفوع — تحقق من Alias وكلمة المرور.' });
        return;
      }

      const signingConfig: ProjectSigningConfig = {
        hasCustomKeystore: true,
        keystoreFileName: path.basename(rawFile).replace(/[^a-zA-Z0-9._-]/g, '_'),
        keystoreAlias: alias,
        storePasswordEnc: encryptSecret(storePassword),
        keyPasswordEnc: encryptSecret(keyPassword),
        dnCommonName: alias,
        sha256Fingerprint: fingerprint,
        updatedAt: new Date().toISOString(),
      };

      const updated = await db
        .update(projects)
        .set({ signingConfig, updatedAt: new Date() })
        .where(eq(projects.id, id))
        .returning();

      res.json({ project: serializeProject(updated[0]) });
    } catch (error) {
      console.error('Upload keystore failed:', error);
      res.status(500).json({ error: 'تعذر حفظ ملف Keystore.' });
    }
  });

  app.delete('/api/projects/:id/keystore', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    try {
      const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح.' });
        return;
      }
      const sc = rows[0].signingConfig as ProjectSigningConfig | null;
      if (sc?.keystoreFileName) {
        const ksPath = getProjectKeystorePath(id, sc.keystoreFileName);
        await fs.unlink(ksPath).catch(() => {});
      }
      const updated = await db
        .update(projects)
        .set({ signingConfig: { hasCustomKeystore: false }, updatedAt: new Date() })
        .where(eq(projects.id, id))
        .returning();
      res.json({ project: serializeProject(updated[0]) });
    } catch (error) {
      console.error('Delete keystore failed:', error);
      res.status(500).json({ error: 'تعذر إزالة المفتاح.' });
    }
  });

  // AI Code Assistant
  app.post('/api/ai/generate-code', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const body = req.body as {
      prompt?: string;
      stack?: ProjectStack;
      packageName?: string;
      appName?: string;
      files?: ProjectFile[];
      language?: 'ar' | 'en';
    };

    const prompt = (body.prompt || '').trim();
    if (prompt.length < 6) {
      res.status(400).json({ error: 'يرجى كتابة وصف واضح للتعديل أو الميزة البرمجية المطلوبة.' });
      return;
    }

    try {
      const result = await generateProjectCodeWithAI({
        prompt,
        stack: normalizeStack(body.stack),
        packageName: (body.packageName || 'com.appbuilder.app').trim(),
        appName: (body.appName || 'App Builder').trim(),
        existingFiles: sanitizeProjectFiles(body.files),
        language: body.language,
      });

      await db
        .update(users)
        .set({ aiCreditsUsed: sql`${users.aiCreditsUsed} + 1` })
        .where(eq(users.id, u.id));

      res.json(result);
    } catch (error) {
      console.error('AI code assistant failed:', error);
      res.status(502).json({
        error:
          error instanceof Error
            ? `تعذر توليد الكود: ${error.message}`
            : 'تعذر الاتصال بمساعد البرمجة الذكي.',
      });
    }
  });

  // Build Queue & Artifact Downloads
  app.get('/api/builds', requireAuth, async (req: AuthRequest, res) => {
    try {
      const list = await db
        .select()
        .from(builds)
        .where(eq(builds.userId, req.dbUser!.id))
        .orderBy(desc(builds.createdAt))
        .limit(50);
      const verifiedList = await Promise.all(
        list.map(async (b) => {
          if (b.status !== 'completed') return { ...b, artifactVerified: false };
          const check = await verifyBuildArtifactIntegrity(b);
          return { ...b, artifactVerified: check.verified };
        }),
      );
      res.json({ builds: verifiedList });
    } catch (error) {
      console.error('List builds failed:', error);
      res.status(500).json({ error: 'تعذر جلب سجل عمليات البناء.' });
    }
  });

  app.post('/api/builds', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const body = req.body as {
      projectId?: number;
      format?: 'apk' | 'aab' | 'source';
      buildMode?: 'debug' | 'release';
    };
    const projectId = Number(body.projectId);
    const format = body.format === 'aab' || body.format === 'source' ? body.format : 'apk';
    const buildMode = body.buildMode === 'debug' ? 'debug' : 'release';

    if (!Number.isInteger(projectId) || projectId <= 0) {
      res.status(400).json({ error: 'معرّف المشروع غير صالح.' });
      return;
    }

    try {
      const projRows = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
      if (projRows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      const proj = projRows[0];
      if (proj.userId !== u.id && u.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح ببناء هذا المشروع.' });
        return;
      }

      const pkgCheck = validatePackageName(proj.packageName);
      if (!pkgCheck.valid) {
        res.status(400).json({ error: pkgCheck.error });
        return;
      }

      const trimmedAppName = String(proj.name || '').trim();
      if (!trimmedAppName) {
        res.status(400).json({ error: 'يرجى تحديد اسم التطبيق قبل بدء البناء.' });
        return;
      }

      const stack = normalizeStack(proj.stack);
      const toolchain = detectToolchain();
      const capability = getStackBuildCapability(stack, toolchain);
      if (stack === 'flutter' && format !== 'source' && !capability.canBuildApk) {
        res.status(400).json({
          error:
            'بيئة Flutter SDK غير مثبتة على الخادم حالياً. يمكنك تصدير كود المصدر ZIP فوراً وبناؤه محلياً بأمر flutter build apk.',
        });
        return;
      }

      const files = Array.isArray(proj.files) ? (proj.files as ProjectFile[]) : [];
      const materializedBuildCfg = await materializeEmbeddedImages(proj.userId, proj.appConfig || undefined);
      const metadata = normalizeIdeMetadata(
        {
          ...(proj.appConfig || {}),
          ...(materializedBuildCfg || {}),
          serverBaseUrl: proj.appConfig?.serverBaseUrl || resolveRequestOrigin(req),
        },
        stack,
      );
      await hydrateProjectMediaForBuild({ userId: proj.userId, appConfig: metadata, files }, metadata.serverBaseUrl);
      if (metadata.appIcon && metadata.appIcon.trim().length > 0) {
        const iconVal = metadata.appIcon.trim();
        const isSafeIcon =
          iconVal.startsWith('data:image/') ||
          iconVal.startsWith('/uploads/') ||
          iconVal.startsWith('/api/uploads/') ||
          /^https?:\/\//i.test(iconVal);
        if (!isSafeIcon) {
          res.status(400).json({ error: 'رابط أو ملف أيقونة التطبيق غير صالح. يرجى إعادة رفع الأيقونة قبل البناء.' });
          return;
        }
      }
      if (metadata.serverBaseUrl && metadata.serverBaseUrl.trim().length > 0) {
        const baseCheck = sanitizeExternalUrl(metadata.serverBaseUrl.trim());
        if (!baseCheck) {
          res.status(400).json({ error: 'رابط خادم التطبيق غير صالح. يجب أن يبدأ بـ http:// أو https://.' });
          return;
        }
      }
      const signingConfig = proj.signingConfig as ProjectSigningConfig | null;

      const inserted = await db
        .insert(builds)
        .values({
          projectId: proj.id,
          userId: u.id,
          stack,
          format,
          buildMode,
          signedWithCustomKey: Boolean(signingConfig?.hasCustomKeystore),
          appName: proj.name,
          packageName: proj.packageName,
          versionName: proj.versionName,
          versionCode: proj.versionCode,
          status: 'queued',
          progress: 5,
          buildLogs: `[${new Date().toISOString()}] تم إرسال المشروع إلى طابور التجميع...`,
          diagnostics: [],
        })
        .returning();

      await db
        .update(users)
        .set({ buildsThisMonth: sql`${users.buildsThisMonth} + 1` })
        .where(eq(users.id, u.id));
      await db
        .update(projects)
        .set({ status: 'building', updatedAt: new Date() })
        .where(eq(projects.id, proj.id));

      const analyticsSecret = await ensureProjectAnalyticsSecret(proj);

      const queueInfo = enqueueBuildJob({
        buildId: inserted[0].id,
        projectId: proj.id,
        run: () =>
          runAndroidBuildWorker({
            buildId: inserted[0].id,
            projectId: proj.id,
            stack,
            format,
            buildMode,
            appName: proj.name,
            packageName: proj.packageName,
            versionName: proj.versionName,
            versionCode: proj.versionCode,
            files,
            metadata,
            signingConfig,
            analyticsSecret,
          }),
      });

      res.status(202).json({ build: inserted[0], queue: queueInfo });
    } catch (error) {
      console.error('Enqueue build failed:', error);
      res.status(500).json({ error: 'تعذر بدء عملية البناء.' });
    }
  });

  app.get('/api/builds/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const rows = await db.select().from(builds).where(eq(builds.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'عملية البناء غير موجودة.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بالوصول.' });
        return;
      }
      const integrity =
        rows[0].status === 'completed'
          ? await verifyBuildArtifactIntegrity(rows[0])
          : { verified: false };
      res.json({ build: { ...rows[0], artifactVerified: integrity.verified } });
    } catch (error) {
      console.error('Fetch build failed:', error);
      res.status(500).json({ error: 'تعذر جلب حالة البناء.' });
    }
  });

  app.post('/api/builds/:id/download-ticket', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    try {
      const rows = await db.select().from(builds).where(eq(builds.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'الملف غير موجود.' });
        return;
      }
      const b = rows[0];
      if (b.userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بتحميل هذا الملف.' });
        return;
      }
      const integrity = await verifyBuildArtifactIntegrity(b);
      if (!integrity.verified || !integrity.safeBase) {
        res.status(409).json({ error: integrity.reason || 'الملف ليس جاهزاً للتحميل بعد.' });
        return;
      }
      const ticket = signDownloadTicket(b.id, req.dbUser!.id);
      res.json({
        downloadUrl: `/api/builds/${b.id}/download?dl=${encodeURIComponent(ticket)}`,
        fileName: integrity.safeBase,
        sha256: b.sha256 || null,
        artifactVerified: true,
      });
    } catch (error) {
      console.error('Create download ticket failed:', error);
      res.status(500).json({ error: 'تعذر تجهيز رابط التحميل.' });
    }
  });

  app.get('/api/builds/:id/download', optionalAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    try {
      const dlTicket = typeof req.query['dl'] === 'string' ? req.query['dl'] : '';
      const ticketUserId = dlTicket ? verifyDownloadTicket(dlTicket, id) : null;
      const effectiveUserId = req.dbUser?.id ?? ticketUserId;
      if (!effectiveUserId) {
        res.status(401).json({ error: 'يرجى تسجيل الدخول لتحميل الحزمة.' });
        return;
      }

      const rows = await db.select().from(builds).where(eq(builds.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'الملف غير موجود.' });
        return;
      }
      const b = rows[0];
      if (b.userId !== effectiveUserId && req.dbUser?.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بتحميل هذا الملف.' });
        return;
      }
      const integrity = await verifyBuildArtifactIntegrity(b);
      if (!integrity.verified || !integrity.targetPath || !integrity.safeBase) {
        res.status(409).json({ error: integrity.reason || 'الملف ليس جاهزاً أو فشل التحقق من سلامته.' });
        return;
      }
      if (integrity.safeBase.endsWith('.apk')) {
        res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      } else if (integrity.safeBase.endsWith('.zip')) {
        res.setHeader('Content-Type', 'application/zip');
      } else {
        res.setHeader('Content-Type', 'application/octet-stream');
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (b.sha256) res.setHeader('X-Artifact-SHA256', b.sha256);
      res.download(integrity.targetPath, integrity.safeBase);
    } catch (error) {
      console.error('Download build error:', error);
      res.status(404).json({ error: 'ملف الحزمة غير متوفر على الخادم.' });
    }
  });

  app.post('/api/subscriptions/upgrade', requireAuth, async (req: AuthRequest, res) => {
    const body = req.body as { planId?: number };
    const planId = Number(body.planId);
    if (!Number.isInteger(planId) || planId <= 0) {
      res.status(400).json({ error: 'باقة غير صالحة.' });
      return;
    }
    try {
      const pRows = await db
        .select()
        .from(plans)
        .where(and(eq(plans.id, planId), eq(plans.isActive, true)))
        .limit(1);
      if (pRows.length === 0) {
        res.status(404).json({ error: 'الباقة غير موجودة.' });
        return;
      }
      await db
        .update(users)
        .set({ planId: pRows[0].id, updatedAt: new Date() })
        .where(eq(users.id, req.dbUser!.id));
      res.json({ ok: true, plan: pRows[0] });
    } catch (error) {
      console.error('Upgrade plan failed:', error);
      res.status(500).json({ error: 'تعذر تحديث الباقة.' });
    }
  });

  app.get('/api/support/my', requireAuth, async (req: AuthRequest, res) => {
    try {
      const list = await db
        .select()
        .from(supportTickets)
        .where(eq(supportTickets.userId, req.dbUser!.id))
        .orderBy(desc(supportTickets.createdAt));
      res.json({ tickets: list });
    } catch (error) {
      console.error('Fetch my tickets failed:', error);
      res.status(500).json({ error: 'تعذر جلب التذاكر.' });
    }
  });

  // Admin Dashboard Routes
  app.get('/api/admin/overview', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const [uCount, pCount, bCount, tCount, openTickets] = await Promise.all([
        db.select({ c: sql<number>`count(*)::int` }).from(users),
        db.select({ c: sql<number>`count(*)::int` }).from(projects),
        db.select({ c: sql<number>`count(*)::int` }).from(builds),
        db.select({ c: sql<number>`count(*)::int` }).from(templates),
        db.select({ c: sql<number>`count(*)::int` }).from(supportTickets).where(eq(supportTickets.status, 'open')),
      ]);

      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const usedMem = totalMem - freeMem;
      const cpus = os.cpus();

      res.json({
        stats: {
          usersCount: uCount[0]?.c ?? 0,
          projectsCount: pCount[0]?.c ?? 0,
          buildsCount: bCount[0]?.c ?? 0,
          templatesCount: tCount[0]?.c ?? 0,
          openTicketsCount: openTickets[0]?.c ?? 0,
        },
        serverTelemetry: {
          platform: os.platform(),
          arch: os.arch(),
          nodeVersion: process.version,
          cpuCount: cpus.length,
          cpuModel: cpus[0]?.model || 'Server CPU',
          loadAvg1m: Number(os.loadavg()[0].toFixed(2)),
          memoryTotalMb: Math.round(totalMem / 1024 / 1024),
          memoryUsedMb: Math.round(usedMem / 1024 / 1024),
          memoryUsagePct: Math.round((usedMem / totalMem) * 100),
          processRssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
          uptimeSeconds: Math.round(process.uptime()),
        },
      });
    } catch (error) {
      console.error('Admin overview failed:', error);
      res.status(500).json({ error: 'تعذر جلب إحصائيات الإدارة.' });
    }
  });

  app.get('/api/admin/users', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const list = await db
        .select({
          id: users.id,
          email: users.email,
          username: users.username,
          avatarUrl: users.avatarUrl,
          role: users.role,
          status: users.status,
          planId: users.planId,
          planNameAr: plans.nameAr,
          aiCreditsUsed: users.aiCreditsUsed,
          buildsThisMonth: users.buildsThisMonth,
          createdAt: users.createdAt,
        })
        .from(users)
        .innerJoin(plans, eq(users.planId, plans.id))
        .orderBy(desc(users.createdAt));
      res.json({ users: list });
    } catch (error) {
      console.error('Admin users failed:', error);
      res.status(500).json({ error: 'تعذر جلب المستخدمين.' });
    }
  });

  app.patch('/api/admin/users/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const body = req.body as { status?: 'active' | 'suspended'; role?: 'user' | 'admin'; planId?: number };
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    if (id === req.dbUser!.id && body.status === 'suspended') {
      res.status(400).json({ error: 'لا يمكنك إيقاف حسابك الشخصي أثناء الجلسة.' });
      return;
    }
    try {
      const updated = await db
        .update(users)
        .set({
          ...(body.status === 'active' || body.status === 'suspended' ? { status: body.status } : {}),
          ...(body.role === 'user' || body.role === 'admin' ? { role: body.role } : {}),
          ...(body.planId && Number.isInteger(body.planId) ? { planId: body.planId } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, id))
        .returning({
          id: users.id,
          email: users.email,
          username: users.username,
          role: users.role,
          status: users.status,
          planId: users.planId,
        });
      res.json({ user: updated[0] });
    } catch (error) {
      console.error('Admin user update failed:', error);
      res.status(500).json({ error: 'تعذر تحديث المستخدم.' });
    }
  });

  app.get('/api/admin/projects', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const list = await db
        .select({
          id: projects.id,
          name: projects.name,
          stack: projects.stack,
          packageName: projects.packageName,
          versionName: projects.versionName,
          status: projects.status,
          updatedAt: projects.updatedAt,
          ownerEmail: users.email,
          ownerName: users.username,
        })
        .from(projects)
        .innerJoin(users, eq(projects.userId, users.id))
        .orderBy(desc(projects.updatedAt))
        .limit(100);
      res.json({ projects: list });
    } catch (error) {
      console.error('Admin projects failed:', error);
      res.status(500).json({ error: 'تعذر جلب المشاريع.' });
    }
  });

  app.get('/api/admin/builds', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const list = await db
        .select({
          id: builds.id,
          appName: builds.appName,
          stack: builds.stack,
          packageName: builds.packageName,
          format: builds.format,
          buildMode: builds.buildMode,
          signedWithCustomKey: builds.signedWithCustomKey,
          versionName: builds.versionName,
          status: builds.status,
          progress: builds.progress,
          fileSizeBytes: builds.fileSizeBytes,
          createdAt: builds.createdAt,
          ownerEmail: users.email,
        })
        .from(builds)
        .innerJoin(users, eq(builds.userId, users.id))
        .orderBy(desc(builds.createdAt))
        .limit(100);
      res.json({ builds: list });
    } catch (error) {
      console.error('Admin builds failed:', error);
      res.status(500).json({ error: 'تعذر جلب سجل البناء.' });
    }
  });

  app.get('/api/admin/templates', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const list = await db.select().from(templates).orderBy(desc(templates.id));
      res.json({ templates: list });
    } catch {
      res.status(500).json({ error: 'تعذر جلب القوالب.' });
    }
  });

  app.post('/api/admin/templates', requireAuth, requireAdmin, async (req, res) => {
    const body = req.body as {
      stack?: ProjectStack;
      titleAr?: string;
      titleEn?: string;
      category?: string;
      descriptionAr?: string;
      accentColor?: string;
      previewImage?: string;
    };
    const titleAr = (body.titleAr || '').trim();
    const stack = normalizeStack(body.stack);
    const category = (body.category || stack).trim();
    if (!titleAr || !body.descriptionAr) {
      res.status(400).json({ error: 'يرجى إدخال اسم القالب والوصف.' });
      return;
    }
    try {
      const slug = `tpl-${Date.now()}`;
      const starter = createStarterProjectFiles({
        stack,
        appName: titleAr,
        packageName: `com.appbuilder.tpl${Date.now().toString().slice(-4)}`,
      });
      const inserted = await db
        .insert(templates)
        .values({
          slug,
          stack,
          titleAr,
          titleEn: (body.titleEn || titleAr).trim(),
          category,
          descriptionAr: body.descriptionAr.trim(),
          previewImage:
            sanitizeExternalUrl(body.previewImage) !== '#'
              ? sanitizeExternalUrl(body.previewImage)
              : '/src/assets/images/hero_najm_studio_1797503944430.jpg',
          accentColor: body.accentColor || '#10B981',
          files: starter.files,
          appConfig: starter.metadata,
          isActive: true,
        })
        .returning();
      res.status(201).json({ template: inserted[0] });
    } catch (error) {
      console.error('Admin create template failed:', error);
      res.status(500).json({ error: 'تعذر إضافة القالب.' });
    }
  });

  app.delete('/api/admin/templates/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    try {
      await db.delete(templates).where(eq(templates.id, id));
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'تعذر حذف القالب.' });
    }
  });

  app.get('/api/admin/plans', requireAuth, requireAdmin, async (_req, res) => {
    const list = await db.select().from(plans).orderBy(plans.sortOrder);
    res.json({ plans: list });
  });

  app.patch('/api/admin/plans/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const body = req.body as Partial<{
      nameAr: string;
      priceMonthly: number;
      maxProjects: number;
      maxAiGenerations: number;
      maxBuildsPerMonth: number;
      allowAabExport: boolean;
      isActive: boolean;
    }>;
    try {
      const updated = await db
        .update(plans)
        .set({
          ...(body.nameAr ? { nameAr: body.nameAr.trim() } : {}),
          ...(typeof body.priceMonthly === 'number' ? { priceMonthly: body.priceMonthly } : {}),
          ...(typeof body.maxProjects === 'number' ? { maxProjects: body.maxProjects } : {}),
          ...(typeof body.maxAiGenerations === 'number' ? { maxAiGenerations: body.maxAiGenerations } : {}),
          ...(typeof body.maxBuildsPerMonth === 'number' ? { maxBuildsPerMonth: body.maxBuildsPerMonth } : {}),
          ...(typeof body.allowAabExport === 'boolean' ? { allowAabExport: body.allowAabExport } : {}),
          ...(typeof body.isActive === 'boolean' ? { isActive: body.isActive } : {}),
        })
        .where(eq(plans.id, id))
        .returning();
      res.json({ plan: updated[0] });
    } catch {
      res.status(500).json({ error: 'تعذر تحديث الباقة.' });
    }
  });

  app.get('/api/admin/ads', requireAuth, requireAdmin, async (_req, res) => {
    const list = await db.select().from(ads).orderBy(desc(ads.id));
    res.json({ ads: list });
  });

  app.post('/api/admin/ads', requireAuth, requireAdmin, async (req, res) => {
    const body = req.body as { title?: string; placement?: string; targetUrl?: string; badgeText?: string };
    if (!body.title) {
      res.status(400).json({ error: 'عنوان الإعلان مطلوب.' });
      return;
    }
    try {
      const inserted = await db
        .insert(ads)
        .values({
          title: body.title.trim(),
          placement: body.placement || 'landing_banner',
          targetUrl: body.targetUrl?.trim() || '#templates',
          badgeText: body.badgeText?.trim() || 'App Builder',
          isActive: true,
        })
        .returning();
      res.status(201).json({ ad: inserted[0] });
    } catch {
      res.status(500).json({ error: 'تعذر إضافة الإعلان.' });
    }
  });

  app.patch('/api/admin/ads/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const body = req.body as { isActive?: boolean; title?: string };
    try {
      const updated = await db
        .update(ads)
        .set({
          ...(typeof body.isActive === 'boolean' ? { isActive: body.isActive } : {}),
          ...(body.title ? { title: body.title.trim() } : {}),
        })
        .where(eq(ads.id, id))
        .returning();
      res.json({ ad: updated[0] });
    } catch {
      res.status(500).json({ error: 'تعذر تحديث الإعلان.' });
    }
  });

  app.delete('/api/admin/ads/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    try {
      await db.delete(ads).where(eq(ads.id, id));
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'تعذر حذف الإعلان.' });
    }
  });

  app.get('/api/admin/tickets', requireAuth, requireAdmin, async (_req, res) => {
    const list = await db.select().from(supportTickets).orderBy(desc(supportTickets.createdAt));
    res.json({ tickets: list });
  });

  app.patch('/api/admin/tickets/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const body = req.body as { status?: string; adminReply?: string };
    try {
      const updated = await db
        .update(supportTickets)
        .set({
          ...(body.status ? { status: body.status } : {}),
          ...(typeof body.adminReply === 'string' ? { adminReply: body.adminReply.trim() } : {}),
          updatedAt: new Date(),
        })
        .where(eq(supportTickets.id, id))
        .returning();
      res.json({ ticket: updated[0] });
    } catch {
      res.status(500).json({ error: 'تعذر تحديث التذكرة.' });
    }
  });

  app.get('/api/admin/backups', requireAuth, requireAdmin, async (_req, res) => {
    res.json({ backups: listBackupSnapshots() });
  });

  app.post('/api/admin/backups', requireAuth, requireAdmin, async (_req, res) => {
    const snap = await createBackupSnapshotAsync('manual_admin');
    if (!snap) {
      res.status(500).json({ error: 'تعذر إنشاء نسخة احتياطية.' });
      return;
    }
    res.status(201).json({ backup: snap });
  });

  app.get('/api/admin/media-health', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const report = await verifyProjectMediaIntegrity();
      res.json({ report });
    } catch (error) {
      console.error('Media health check failed:', error);
      res.status(500).json({ error: 'تعذر فحص سلامة الصور والوسائط.' });
    }
  });

  registerStoreRoutes(app, {
    bindMediaAssets: async (ownerUserId, projectId, urls) => {
      await bindMediaAssetsToProject(projectId, ownerUserId, urls);
    },
    getAuthenticatedUserOptional: async (req) => resolveOptionalAuthUser(req),
  });

  const isProd = process.env['NODE_ENV'] === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  await ensureDatabaseSeeded().catch((err) => {
    console.error('Initial seed warning:', err);
  });
  await ensureProjectsUniqueIndex();
  await ensureStoreTablesExist();

  await backfillAndHydrateAllMedia()
    .then(async (syncRes) => {
      console.log(
        `[MediaStore] Persistent sync ready: dbAssets=${syncRes.totalDbAssets}, backfilled=${syncRes.backfilledToDb}, hydrated=${syncRes.hydratedToDisk}, cleanedTemp=${syncRes.cleanedTempFiles}`,
      );
      const report = await verifyProjectMediaIntegrity();
      if (report.missing.length > 0) {
        console.warn(
          `[MediaStore] Integrity check found ${report.missing.length} missing reference(s) out of ${report.totalReferencedFiles} (onlyOnDisk=${report.onlyOnDiskCount}, onlyInDb=${report.onlyInDbCount}).`,
          report.missing.slice(0, 10),
        );
      } else {
        console.log(
          `[MediaStore] Integrity check OK: ${report.healthyCount}/${report.totalReferencedFiles} referenced media files verified (onlyOnDisk=${report.onlyOnDiskCount}, onlyInDb=${report.onlyInDbCount}).`,
        );
      }
    })
    .catch((err) => {
      console.warn('[MediaStore] Startup sync warning:', err);
    });

  setDatabaseSnapshotProvider(async () => {
    const [
      plansRows,
      templatesRows,
      adsRows,
      usersRows,
      projectsRows,
      buildsRows,
      ticketsRows,
      resetsRows,
      adminsRows,
      notifsRows,
      devicesRows,
      eventsRows,
      dailyRows,
      delLogsRows,
      storeAppsRows,
      storeUpdatesRows,
      storeEmailLogsRows,
      storeActionTokensRows,
      storeStagedApksRows,
    ] = await Promise.all([
      db.select().from(plans),
      db.select().from(templates),
      db.select().from(ads),
      db.select().from(users),
      db.select().from(projects),
      db.select().from(builds),
      db.select().from(supportTickets),
      db.select().from(passwordResets),
      db.select().from(adminCredentials),
      db.select().from(appNotifications),
      db.select().from(appDevices),
      db.select().from(appAnalyticsEvents),
      db.select().from(dailyStats),
      db.select().from(deletionAuditLogs),
      db.select().from(storeApps),
      db.select().from(storeAppUpdates),
      db.select().from(storeEmailLogs),
      db.select().from(storeActionTokens),
      db.select().from(storeStagedApks),
    ]);
    return {
      tables: {
        plans: plansRows,
        templates: templatesRows,
        ads: adsRows,
        users: usersRows,
        projects: projectsRows,
        builds: buildsRows,
        support_tickets: ticketsRows,
        password_resets: resetsRows,
        admin_credentials: adminsRows,
        app_notifications: notifsRows,
        app_devices: devicesRows,
        app_analytics_events: eventsRows,
        daily_stats: dailyRows,
        deletion_audit_logs: delLogsRows,
        store_apps: storeAppsRows,
        store_app_updates: storeUpdatesRows,
        store_email_logs: storeEmailLogsRows,
        store_action_tokens: storeActionTokensRows,
        store_staged_apks: storeStagedApksRows,
      },
    };
  });

  scheduleAutoBackups();

  try {
    await db
      .update(builds)
      .set({
        status: 'failed',
        errorMessage: 'توقفت عملية البناء السابقة بسبب إعادة تشغيل الخادم. اضغط بدء البناء للمحاولة من جديد.',
      })
      .where(inArray(builds.status, ['queued', 'compiling', 'packaging']));
  } catch {
    // ignore
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`App Builder server listening on http://0.0.0.0:${PORT}`);
    prewarmToolchainInBackground();
  });

  // Periodic continuous security monitor for converted website apps (every 30 minutes)
  let websiteMonitorRunning = false;
  const monitorTimer = setInterval(() => {
    if (websiteMonitorRunning) return;
    websiteMonitorRunning = true;
    void (async () => {
      try {
        const allProjects = await db.select().from(projects);
        for (const proj of allProjects) {
          const meta = normalizeIdeMetadata(proj.appConfig, normalizeStack(proj.stack));
          if (!meta.sourceWebsiteUrl) continue;
          try {
            const report = await runWebsiteSecurityScan({
              userId: proj.userId,
              rawUrl: meta.sourceWebsiteUrl,
              declaredAuthorization: meta.websiteOwnershipStatus === 'authorized_declaration',
            });
            const isRejected = report.finalDecision === 'rejected';
            const nextStatus: 'approved' | 'warning' | 'suspended' = isRejected
              ? 'suspended'
              : report.securityResult === 'warning'
                ? 'warning'
                : 'approved';
            const nextReason = isRejected
              ? report.rejectionReasonsAr[0] || 'تم اكتشاف مؤشرات مخاطر جديدة أثناء المراقبة الدورية.'
              : undefined;
            if (
              meta.websiteSecurityStatus !== nextStatus ||
              meta.websiteSecurityBlockReason !== nextReason
            ) {
              const updatedMeta = normalizeIdeMetadata(
                {
                  ...meta,
                  websiteSecurityScanId: report.scanId,
                  websiteSecurityStatus: nextStatus,
                  websiteSecurityBlockReason: nextReason,
                  websiteSecurityLastCheckedAt: report.checkedAt,
                  identityVersion: (meta.identityVersion || 1) + 1,
                },
                normalizeStack(proj.stack),
              );
              await db
                .update(projects)
                .set({ appConfig: updatedMeta, updatedAt: new Date() })
                .where(eq(projects.id, proj.id));
              broadcastRuntimeEvent(proj.packageName, 'identity_update', {
                websiteSecurityStatus: nextStatus,
                websiteSecurityBlocked: nextStatus === 'suspended',
                websiteSecurityBlockReason: nextReason || '',
                websiteSecurityLastCheckedAt: report.checkedAt,
              });
            }
          } catch {
            // Keep prior status on transient monitor errors
          }
        }
      } catch {
        // ignore monitor sweep failures
      } finally {
        websiteMonitorRunning = false;
      }
    })();
  }, 30 * 60 * 1000);
  monitorTimer.unref();
}

void startServer();
