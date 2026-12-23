import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { eq, inArray, sql } from 'drizzle-orm';
import { db, isPostgresActive } from '../src/db/index.ts';
import { appNotifications, mediaAssets, projects, templates, users } from '../src/db/schema.ts';
import { extractUploadFileNamesFromRefs } from '../src/utils/builder-logic.ts';
import type { IdeProjectMetadata, ProjectFile } from '../src/types/app-builder.ts';
import { UPLOADS_DIR } from './storage-paths.ts';

export type MediaAssetPurpose = 'icon' | 'icon_thumb' | 'splash' | 'asset' | 'notification' | 'other';

export const SAFE_MEDIA_FILENAME_RE =
  /^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|jfif|webp|gif|bmp|tiff|tif|avif|heic|heif|svg|ico|mp4|webm|mov|m4v)$/i;

const TEMP_FILE_RE = /\.tmp$/i;

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.tiff': 'image/tiff',
  '.tif': 'image/tiff',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
};

// Per-filename async mutex preventing concurrent write/hydrate/delete races on UPLOADS_DIR
const fileWriteLocks = new Map<string, Promise<unknown>>();

function withFileLock<T>(rawKey: string, task: () => Promise<T>): Promise<T> {
  const key = rawKey.trim().toLowerCase();
  const previous = fileWriteLocks.get(key) || Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  const tracked = next.finally(() => {
    if (fileWriteLocks.get(key) === tracked) {
      fileWriteLocks.delete(key);
    }
  });
  fileWriteLocks.set(key, tracked);
  return next;
}

export function inferMediaMimeType(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

export function normalizeSafeMediaFileName(rawName: string): string | null {
  if (!rawName || typeof rawName !== 'string') return null;
  let decoded = rawName.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw string
  }
  const withoutQuery = decoded.split('#')[0].split('?')[0].trim();
  const base = path.basename(withoutQuery);
  if (!base || base.includes('..') || base.includes('/') || base.includes('\\') || !SAFE_MEDIA_FILENAME_RE.test(base)) {
    return null;
  }
  return base;
}

/**
 * Extracts a safe upload filename from relative (/uploads/x.png, uploads/x.png, /api/uploads/x.png)
 * or full HTTP(S) URLs pointing to /uploads/ or /api/uploads/ (including cross-host URLs from prior deployments).
 */
export function extractSafeUploadNameFromAnyUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return null;

  let pathname = trimmed.split('#')[0].split('?')[0];
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      pathname = parsed.pathname;
    } catch {
      return null;
    }
  }
  const m = /^\/?(?:api\/)?uploads\/([^/?#]+)$/i.exec(pathname);
  if (!m) return null;
  return normalizeSafeMediaFileName(m[1]);
}

export function expandIconVariantFileNames(names: string[]): string[] {
  const expanded = new Set<string>();
  for (const name of names) {
    const safe = normalizeSafeMediaFileName(name);
    if (!safe) continue;
    expanded.add(safe);
    const stemMatch = /^(icon_[0-9]+_[a-zA-Z0-9]+)_(?:512\.png|256\.png|256\.webp)$/i.exec(safe);
    if (stemMatch) {
      expanded.add(`${stemMatch[1]}_512.png`);
      expanded.add(`${stemMatch[1]}_256.png`);
      expanded.add(`${stemMatch[1]}_256.webp`);
    }
  }
  return Array.from(expanded);
}

async function writeFileAtomic(targetPath: string, buffer: Buffer): Promise<void> {
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    const fh = await fs.open(tmpPath, 'w');
    try {
      await fh.writeFile(buffer);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fs.rename(tmpPath, targetPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

export async function cleanupStaleTempFiles(maxAgeMs = 0): Promise<number> {
  let removed = 0;
  try {
    if (!fsSync.existsSync(UPLOADS_DIR)) return 0;
    const now = Date.now();
    const entries = await fs.readdir(UPLOADS_DIR);
    for (const entry of entries) {
      if (!TEMP_FILE_RE.test(entry)) continue;
      const fullPath = path.resolve(UPLOADS_DIR, entry);
      if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) continue;
      try {
        if (maxAgeMs > 0) {
          const stat = await fs.stat(fullPath);
          if (now - stat.mtimeMs < maxAgeMs) continue;
        }
        await fs.unlink(fullPath);
        removed += 1;
      } catch {
        // ignore concurrent cleanup
      }
    }
  } catch {
    // ignore fs read errors
  }
  return removed;
}

export function findDiskFileCaseInsensitive(safeBase: string): { fileName: string; filePath: string } | null {
  const normalized = normalizeSafeMediaFileName(safeBase);
  if (!normalized) return null;

  const isUsableFile = (filePath: string): boolean => {
    try {
      const st = fsSync.statSync(filePath);
      return st.isFile() && st.size > 0;
    } catch {
      return false;
    }
  };

  const directPath = path.resolve(UPLOADS_DIR, normalized);
  if (directPath.startsWith(UPLOADS_DIR + path.sep) && isUsableFile(directPath)) {
    return { fileName: normalized, filePath: directPath };
  }

  try {
    if (!fsSync.existsSync(UPLOADS_DIR)) return null;
    const targetLower = normalized.toLowerCase();
    const match = fsSync
      .readdirSync(UPLOADS_DIR)
      .find((entry) => !TEMP_FILE_RE.test(entry) && entry.toLowerCase() === targetLower);
    if (match) {
      const matchedPath = path.resolve(UPLOADS_DIR, match);
      if (matchedPath.startsWith(UPLOADS_DIR + path.sep) && isUsableFile(matchedPath)) {
        return { fileName: match, filePath: matchedPath };
      }
    }
  } catch {
    // ignore fs read errors
  }
  return null;
}

async function findMediaAssetRowCaseInsensitive(safeBase: string) {
  let rows = await db
    .select()
    .from(mediaAssets)
    .where(eq(mediaAssets.fileName, safeBase))
    .limit(1);

  if (rows.length > 0) return rows[0];

  if (isPostgresActive) {
    rows = await db
      .select()
      .from(mediaAssets)
      .where(sql`lower(${mediaAssets.fileName}) = lower(${safeBase})`)
      .limit(1);
    return rows[0] || null;
  }

  // In-memory store fallback does not evaluate SQL lower(...) expressions
  const targetLower = safeBase.toLowerCase();
  const metaRows = await db
    .select({ fileName: mediaAssets.fileName })
    .from(mediaAssets);
  const match = metaRows.find((r) => String(r.fileName || '').toLowerCase() === targetLower);
  if (!match) return null;

  rows = await db
    .select()
    .from(mediaAssets)
    .where(eq(mediaAssets.fileName, match.fileName))
    .limit(1);
  return rows[0] || null;
}

export async function persistMediaFile(params: {
  fileName: string;
  buffer: Buffer;
  mimeType?: string;
  ownerUserId?: number | null;
  projectId?: number | null;
  purpose?: MediaAssetPurpose;
}): Promise<{ fileName: string; url: string; sizeBytes: number; sha256: string }> {
  const safeName = normalizeSafeMediaFileName(params.fileName);
  if (!safeName) {
    throw new Error('اسم ملف الوسائط غير صالح.');
  }
  if (!params.buffer || params.buffer.length === 0) {
    throw new Error('بيانات الملف المرفوع فارغة.');
  }

  return withFileLock(safeName, async () => {
    const targetPath = path.resolve(UPLOADS_DIR, safeName);
    if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
      throw new Error('مسار حفظ الوسائط غير آمن.');
    }

    const mimeType = params.mimeType || inferMediaMimeType(safeName);
    const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');
    const sizeBytes = params.buffer.length;
    const dataBase64 = params.buffer.toString('base64');

    // Remove any conflicting differently-cased sibling on case-sensitive filesystems
    try {
      if (fsSync.existsSync(UPLOADS_DIR)) {
        const lower = safeName.toLowerCase();
        for (const entry of await fs.readdir(UPLOADS_DIR)) {
          if (entry !== safeName && !TEMP_FILE_RE.test(entry) && entry.toLowerCase() === lower) {
            const altPath = path.resolve(UPLOADS_DIR, entry);
            if (altPath.startsWith(UPLOADS_DIR + path.sep)) {
              await fs.unlink(altPath).catch(() => {});
            }
          }
        }
      }
    } catch {
      // ignore sibling cleanup failure
    }

    // 1. Write atomically with fsync to local disk cache
    await writeFileAtomic(targetPath, params.buffer);

    // 2. Persist permanently in database (reuse canonical DB row if case differs)
    const now = new Date();
    const existingRow = await findMediaAssetRowCaseInsensitive(safeName);
    if (existingRow && existingRow.fileName !== safeName) {
      await db
        .update(mediaAssets)
        .set({
          fileName: safeName,
          mimeType,
          sizeBytes,
          sha256,
          dataBase64,
          purpose: params.purpose || 'asset',
          ...(params.ownerUserId != null ? { ownerUserId: params.ownerUserId } : {}),
          ...(params.projectId != null ? { projectId: params.projectId } : {}),
          updatedAt: now,
        })
        .where(eq(mediaAssets.id, existingRow.id));
    } else {
      await db
        .insert(mediaAssets)
        .values({
          fileName: safeName,
          ownerUserId: params.ownerUserId ?? null,
          projectId: params.projectId ?? null,
          purpose: params.purpose || 'asset',
          mimeType,
          sizeBytes,
          sha256,
          dataBase64,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: mediaAssets.fileName,
          set: {
            mimeType,
            sizeBytes,
            sha256,
            dataBase64,
            purpose: params.purpose || 'asset',
            ...(params.ownerUserId != null ? { ownerUserId: params.ownerUserId } : {}),
            ...(params.projectId != null ? { projectId: params.projectId } : {}),
            updatedAt: now,
          },
        });
    }

    return { fileName: safeName, url: `/uploads/${safeName}`, sizeBytes, sha256 };
  });
}

export interface ResolvedMediaFile {
  fileName: string;
  filePath: string;
  mimeType: string;
  sizeBytes: number;
  source: 'disk' | 'db_hydrated';
}

export async function ensureMediaFileOnDisk(rawFileName: string): Promise<ResolvedMediaFile | null> {
  const safeBase = normalizeSafeMediaFileName(rawFileName);
  if (!safeBase) return null;

  // Fast path: check disk cache (case-insensitive, non-empty, ignoring .tmp)
  const diskHit = findDiskFileCaseInsensitive(safeBase);
  if (diskHit) {
    try {
      const stat = await fs.stat(diskHit.filePath);
      if (stat.isFile() && stat.size > 0) {
        return {
          fileName: diskHit.fileName,
          filePath: diskHit.filePath,
          mimeType: inferMediaMimeType(diskHit.fileName),
          sizeBytes: stat.size,
          source: 'disk',
        };
      }
    } catch {
      // Fall through to locked DB recovery
    }
  }

  // Locked persistent recovery from database
  return withFileLock(safeBase, async () => {
    // Re-check disk inside the lock in case a concurrent caller just hydrated it
    const recheck = findDiskFileCaseInsensitive(safeBase);
    if (recheck) {
      try {
        const stat = await fs.stat(recheck.filePath);
        if (stat.isFile() && stat.size > 0) {
          return {
            fileName: recheck.fileName,
            filePath: recheck.filePath,
            mimeType: inferMediaMimeType(recheck.fileName),
            sizeBytes: stat.size,
            source: 'disk' as const,
          };
        }
      } catch {
        // Proceed to DB lookup
      }
    }

    try {
      const row = await findMediaAssetRowCaseInsensitive(safeBase);
      if (!row || !row.dataBase64) return null;

      const canonicalName = normalizeSafeMediaFileName(row.fileName) || safeBase;
      const buffer = Buffer.from(row.dataBase64, 'base64');
      if (buffer.length === 0) return null;

      const targetPath = path.resolve(UPLOADS_DIR, canonicalName);
      if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) return null;

      await writeFileAtomic(targetPath, buffer);
      return {
        fileName: canonicalName,
        filePath: targetPath,
        mimeType: row.mimeType || inferMediaMimeType(canonicalName),
        sizeBytes: buffer.length,
        source: 'db_hydrated' as const,
      };
    } catch (err) {
      console.warn('[MediaStore] DB lookup failed for', safeBase, err);
      return null;
    }
  });
}

export async function loadMediaBuffer(
  rawFileName: string,
): Promise<{ fileName: string; buffer: Buffer; mimeType: string } | null> {
  const resolved = await ensureMediaFileOnDisk(rawFileName);
  if (!resolved) return null;
  try {
    const buffer = await fs.readFile(resolved.filePath);
    if (buffer.length === 0) return null;
    return { fileName: resolved.fileName, buffer, mimeType: resolved.mimeType };
  } catch {
    return null;
  }
}

export async function bindMediaAssetsToProject(
  projectId: number | null,
  ownerUserId: number,
  rawRefs: Array<string | null | undefined>,
): Promise<number> {
  try {
    const fileNames = expandIconVariantFileNames(extractUploadFileNamesFromRefs(rawRefs));
    if (fileNames.length === 0) return 0;

    // Resolve canonical DB casing so differently-cased references still bind properly
    const existing = await db
      .select({ id: mediaAssets.id, fileName: mediaAssets.fileName })
      .from(mediaAssets);
    const wantedLower = new Set(fileNames.map((n) => n.toLowerCase()));
    const matchedIds = existing
      .filter((r) => wantedLower.has(String(r.fileName || '').toLowerCase()))
      .map((r) => r.id);

    if (matchedIds.length === 0) return 0;

    await db
      .update(mediaAssets)
      .set({
        projectId,
        ownerUserId,
        updatedAt: new Date(),
      })
      .where(inArray(mediaAssets.id, matchedIds));

    return matchedIds.length;
  } catch (err) {
    console.warn('[MediaStore] bindMediaAssetsToProject warning:', err);
    return 0;
  }
}

export async function deleteMediaAsset(rawFileName: string): Promise<boolean> {
  const safeBase = normalizeSafeMediaFileName(rawFileName);
  if (!safeBase) return false;

  return withFileLock(safeBase, async () => {
    let removed = false;
    const diskHit = findDiskFileCaseInsensitive(safeBase);
    const targets = new Set<string>([
      path.resolve(UPLOADS_DIR, safeBase),
      ...(diskHit ? [diskHit.filePath] : []),
    ]);

    for (const targetPath of targets) {
      if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) continue;
      try {
        await fs.unlink(targetPath);
        removed = true;
      } catch {
        // ignore missing file
      }
    }

    try {
      const existingRow = await findMediaAssetRowCaseInsensitive(safeBase);
      if (existingRow) {
        await db.delete(mediaAssets).where(eq(mediaAssets.id, existingRow.id));
        removed = true;
      }
    } catch (err) {
      console.warn('[MediaStore] deleteMediaAsset DB warning:', err);
    }
    return removed;
  });
}

export async function backfillAndHydrateAllMedia(): Promise<{
  backfilledToDb: number;
  hydratedToDisk: number;
  cleanedTempFiles: number;
  totalDbAssets: number;
}> {
  let backfilledToDb = 0;
  let hydratedToDisk = 0;

  try {
    await fs.mkdir(UPLOADS_DIR, { recursive: true });
  } catch {
    return { backfilledToDb: 0, hydratedToDisk: 0, cleanedTempFiles: 0, totalDbAssets: 0 };
  }

  // 0. Sweep any orphaned .tmp files left by interrupted writes
  const cleanedTempFiles = await cleanupStaleTempFiles(0);

  // 1. Read lightweight metadata list of everything already in DB (keyed case-insensitively)
  const [existingRows, existingUsers] = await Promise.all([
    db
      .select({
        id: mediaAssets.id,
        fileName: mediaAssets.fileName,
        sizeBytes: mediaAssets.sizeBytes,
        sha256: mediaAssets.sha256,
      })
      .from(mediaAssets),
    db.select({ id: users.id }).from(users),
  ]);
  const dbMap = new Map<string, { fileName: string; sizeBytes: number; sha256: string }>(
    existingRows.map((r) => [
      String(r.fileName || '').toLowerCase(),
      { fileName: r.fileName, sizeBytes: r.sizeBytes, sha256: r.sha256 },
    ]),
  );
  const validUserIds = new Set<number>(existingUsers.map((u) => u.id));

  // 2. Backfill any valid files on disk that are missing from DB (zero data loss!)
  let diskEntries: string[] = [];
  try {
    diskEntries = await fs.readdir(UPLOADS_DIR);
  } catch {
    diskEntries = [];
  }

  for (const entry of diskEntries) {
    if (TEMP_FILE_RE.test(entry)) continue;
    const safeName = normalizeSafeMediaFileName(entry);
    if (!safeName) continue;
    const fullPath = path.resolve(UPLOADS_DIR, safeName);
    if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) continue;
    try {
      const stat = await fs.stat(fullPath);
      if (!stat.isFile() || stat.size === 0 || stat.size > 25 * 1024 * 1024) continue;
      const existingMeta = dbMap.get(safeName.toLowerCase());
      if (existingMeta && existingMeta.sizeBytes === stat.size) continue;
      // If DB already has a valid copy under the same name, prefer DB hydration below instead of overwriting DB with a truncated disk file
      if (existingMeta && existingMeta.sizeBytes > stat.size && stat.size < 256) continue;

      const buf = await fs.readFile(fullPath);
      const ownerMatch = /^(?:icon_|media_)?(\d+)_/.exec(safeName);
      const parsedOwner = ownerMatch ? Number(ownerMatch[1]) : null;
      const ownerUserId = parsedOwner && validUserIds.has(parsedOwner) ? parsedOwner : null;
      const purpose: MediaAssetPurpose = safeName.startsWith('icon_')
        ? safeName.includes('_256.')
          ? 'icon_thumb'
          : 'icon'
        : safeName.startsWith('media_')
          ? 'splash'
          : 'asset';

      const saved = await persistMediaFile({
        fileName: safeName,
        buffer: buf,
        mimeType: inferMediaMimeType(safeName),
        ownerUserId,
        purpose,
      });
      dbMap.set(safeName.toLowerCase(), {
        fileName: saved.fileName,
        sizeBytes: saved.sizeBytes,
        sha256: saved.sha256,
      });
      backfilledToDb += 1;
    } catch (err) {
      console.warn('[MediaStore] Backfill skip for', safeName, err);
    }
  }

  // 3. Hydrate any DB assets missing, wrong-size, or checksum-corrupted on local container disk
  for (const row of dbMap.values()) {
    const safeName = normalizeSafeMediaFileName(row.fileName);
    if (!safeName) continue;
    const diskHit = findDiskFileCaseInsensitive(safeName);
    let needsHydrate = !diskHit;
    if (diskHit) {
      try {
        const stat = await fs.stat(diskHit.filePath);
        if (!stat.isFile() || stat.size === 0 || stat.size !== row.sizeBytes) {
          needsHydrate = true;
        } else if (row.sha256 && row.sha256.length === 64) {
          const diskBuf = await fs.readFile(diskHit.filePath);
          const diskHash = crypto.createHash('sha256').update(diskBuf).digest('hex');
          if (diskHash !== row.sha256) {
            needsHydrate = true;
          }
        }
      } catch {
        needsHydrate = true;
      }
    }
    if (needsHydrate) {
      await withFileLock(safeName, async () => {
        const dbRow = await findMediaAssetRowCaseInsensitive(safeName);
        if (!dbRow || !dbRow.dataBase64) return;
        const buffer = Buffer.from(dbRow.dataBase64, 'base64');
        if (buffer.length === 0) return;
        const targetPath = path.resolve(UPLOADS_DIR, safeName);
        if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) return;
        await writeFileAtomic(targetPath, buffer);
        hydratedToDisk += 1;
      }).catch((err) => {
        console.warn('[MediaStore] Hydrate failed for', safeName, err);
      });
    }
  }

  // 4. Bind existing DB assets to their owning projects automatically
  try {
    const allProjects = await db
      .select({
        id: projects.id,
        userId: projects.userId,
        appConfig: projects.appConfig,
        files: projects.files,
      })
      .from(projects);
    for (const p of allProjects) {
      const cfg = p.appConfig as IdeProjectMetadata | null;
      const fileContents = Array.isArray(p.files)
        ? (p.files as ProjectFile[])
            .filter((f) => typeof f?.content === 'string' && f.content.includes('uploads/'))
            .map((f) => f.content)
        : [];
      const refs = [cfg?.appIcon, cfg?.appIconThumb, cfg?.splashMediaUrl, ...fileContents];
      if (refs.some(Boolean)) {
        await bindMediaAssetsToProject(p.id, p.userId, refs);
      }
    }
  } catch (err) {
    console.warn('[MediaStore] Startup project binding warning:', err);
  }

  return {
    backfilledToDb,
    hydratedToDisk,
    cleanedTempFiles,
    totalDbAssets: dbMap.size,
  };
}

export interface MediaIntegrityReport {
  checkedAt: string;
  totalProjects: number;
  totalTemplates: number;
  totalDbAssets: number;
  totalReferencedFiles: number;
  healthyCount: number;
  onlyOnDiskCount: number;
  onlyInDbCount: number;
  missing: Array<{
    scope: 'project' | 'template' | 'notification';
    ownerId: number;
    ownerName: string;
    fileName: string;
  }>;
}

export async function verifyProjectMediaIntegrity(): Promise<MediaIntegrityReport> {
  const [allProjects, allTemplates, allNotifs, dbMeta] = await Promise.all([
    db
      .select({
        id: projects.id,
        name: projects.name,
        appConfig: projects.appConfig,
        files: projects.files,
      })
      .from(projects),
    db
      .select({
        id: templates.id,
        slug: templates.slug,
        previewImage: templates.previewImage,
        appConfig: templates.appConfig,
      })
      .from(templates),
    db
      .select({
        id: appNotifications.id,
        title: appNotifications.title,
        imageUrl: appNotifications.imageUrl,
      })
      .from(appNotifications),
    db.select({ fileName: mediaAssets.fileName, sizeBytes: mediaAssets.sizeBytes }).from(mediaAssets),
  ]);

  const dbSet = new Set<string>(dbMeta.filter((r) => r.sizeBytes > 0).map((r) => r.fileName.toLowerCase()));
  const missing: MediaIntegrityReport['missing'] = [];
  const seenRefs = new Set<string>();
  let healthyCount = 0;
  let onlyOnDiskCount = 0;
  let onlyInDbCount = 0;

  const checkRef = (
    scope: 'project' | 'template' | 'notification',
    ownerId: number,
    ownerName: string,
    fileName: string,
  ) => {
    const key = `${scope}:${ownerId}:${fileName.toLowerCase()}`;
    if (seenRefs.has(key)) return;
    seenRefs.add(key);
    const inDb = dbSet.has(fileName.toLowerCase());
    const onDisk = Boolean(findDiskFileCaseInsensitive(fileName));
    if (inDb && onDisk) {
      healthyCount += 1;
    } else if (onDisk) {
      healthyCount += 1;
      onlyOnDiskCount += 1;
    } else if (inDb) {
      healthyCount += 1;
      onlyInDbCount += 1;
    } else {
      missing.push({ scope, ownerId, ownerName, fileName });
    }
  };

  for (const p of allProjects) {
    const cfg = p.appConfig as IdeProjectMetadata | null;
    const fileContents = Array.isArray(p.files)
      ? (p.files as ProjectFile[])
          .filter((f) => typeof f?.content === 'string' && f.content.includes('uploads/'))
          .map((f) => f.content)
      : [];
    const names = extractUploadFileNamesFromRefs([
      cfg?.appIcon,
      cfg?.appIconThumb,
      cfg?.splashMediaUrl,
      ...fileContents,
    ]);
    for (const n of names) checkRef('project', p.id, p.name, n);
  }

  for (const t of allTemplates) {
    const cfg = t.appConfig as IdeProjectMetadata | null;
    const names = extractUploadFileNamesFromRefs([
      t.previewImage,
      cfg?.appIcon,
      cfg?.appIconThumb,
      cfg?.splashMediaUrl,
    ]);
    for (const n of names) checkRef('template', t.id, t.slug, n);
  }

  for (const n of allNotifs) {
    const names = extractUploadFileNamesFromRefs([n.imageUrl]);
    for (const fn of names) checkRef('notification', n.id, n.title, fn);
  }

  return {
    checkedAt: new Date().toISOString(),
    totalProjects: allProjects.length,
    totalTemplates: allTemplates.length,
    totalDbAssets: dbMeta.length,
    totalReferencedFiles: seenRefs.size,
    healthyCount,
    onlyOnDiskCount,
    onlyInDbCount,
    missing,
  };
}
