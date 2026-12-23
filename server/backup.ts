import fs from 'node:fs';
import path from 'node:path';
import { BACKUPS_DIR, STORE_FILE_PATH, UPLOADS_DIR, ensureStorageDirs } from './storage-paths.ts';

export interface BackupSnapshotInfo {
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  reason?: string;
  projectsCount: number;
  usersCount: number;
  mediaFilesCount: number;
}

const MAX_BACKUPS_TO_KEEP = 15;
let debouncedTimer: ReturnType<typeof setTimeout> | null = null;
let periodicTimer: ReturnType<typeof setInterval> | null = null;

function listMediaInventory(): Array<{ fileName: string; sizeBytes: number; updatedAt: string }> {
  try {
    if (!fs.existsSync(UPLOADS_DIR)) return [];
    return fs
      .readdirSync(UPLOADS_DIR, { withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => {
        const full = path.join(UPLOADS_DIR, d.name);
        const st = fs.statSync(full);
        return {
          fileName: d.name,
          sizeBytes: st.size,
          updatedAt: st.mtime.toISOString(),
        };
      });
  } catch {
    return [];
  }
}

type StoreDumpPayload = {
  tables?: Record<string, unknown[]>;
  nextIds?: Record<string, number>;
};

let dbSnapshotProvider: (() => Promise<StoreDumpPayload>) | null = null;

export function setDatabaseSnapshotProvider(provider: () => Promise<StoreDumpPayload>): void {
  dbSnapshotProvider = provider;
}

function writeSnapshotPayload(parsed: StoreDumpPayload, reason: string): BackupSnapshotInfo | null {
  ensureStorageDirs();
  if (!parsed || typeof parsed !== 'object' || !parsed.tables) {
    return null;
  }

  try {
    const mediaInventory = listMediaInventory();
    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, '-');
    const fileName = `backup-${stamp}.json`;
    const targetPath = path.join(BACKUPS_DIR, fileName);

    const projectsCount = Array.isArray(parsed.tables.projects) ? parsed.tables.projects.length : 0;
    const usersCount = Array.isArray(parsed.tables.users) ? parsed.tables.users.length : 0;

    const snapshot = {
      version: 1,
      createdAt: now.toISOString(),
      reason,
      counts: {
        users: usersCount,
        projects: projectsCount,
        mediaFiles: mediaInventory.length,
      },
      mediaInventory,
      store: parsed,
    };

    const tmpPath = `${targetPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot), 'utf8');
    fs.renameSync(tmpPath, targetPath);

    rotateOldBackups();

    const stat = fs.statSync(targetPath);
    return {
      fileName,
      sizeBytes: stat.size,
      createdAt: now.toISOString(),
      reason,
      projectsCount,
      usersCount,
      mediaFilesCount: mediaInventory.length,
    };
  } catch (err) {
    console.warn('[Backup] Snapshot creation failed:', err);
    return null;
  }
}

export function createBackupSnapshot(reason = 'auto'): BackupSnapshotInfo | null {
  ensureStorageDirs();
  if (!fs.existsSync(STORE_FILE_PATH)) {
    return null;
  }

  try {
    const rawText = fs.readFileSync(STORE_FILE_PATH, 'utf8');
    const parsed = JSON.parse(rawText) as StoreDumpPayload;
    return writeSnapshotPayload(parsed, reason);
  } catch (err) {
    console.warn('[Backup] Snapshot creation failed:', err);
    return null;
  }
}

export async function createBackupSnapshotAsync(reason = 'auto'): Promise<BackupSnapshotInfo | null> {
  if (dbSnapshotProvider) {
    try {
      const liveStore = await dbSnapshotProvider();
      return writeSnapshotPayload(liveStore, reason);
    } catch (err) {
      console.warn('[Backup] Live database snapshot failed:', err);
      return null;
    }
  }
  return createBackupSnapshot(reason);
}

function rotateOldBackups(): void {
  try {
    const entries = fs
      .readdirSync(BACKUPS_DIR, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.startsWith('backup-') && d.name.endsWith('.json'))
      .map((d) => {
        const full = path.join(BACKUPS_DIR, d.name);
        return { name: d.name, full, mtimeMs: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const stale of entries.slice(MAX_BACKUPS_TO_KEEP)) {
      fs.unlinkSync(stale.full);
    }
  } catch {
    // ignore rotation warning
  }
}

export function listBackupSnapshots(): BackupSnapshotInfo[] {
  ensureStorageDirs();
  try {
    const entries = fs
      .readdirSync(BACKUPS_DIR, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.startsWith('backup-') && d.name.endsWith('.json'))
      .map((d) => path.join(BACKUPS_DIR, d.name));

    const results: BackupSnapshotInfo[] = [];
    for (const full of entries) {
      try {
        const st = fs.statSync(full);
        const parsed = JSON.parse(fs.readFileSync(full, 'utf8')) as {
          createdAt?: string;
          reason?: string;
          counts?: { users?: number; projects?: number; mediaFiles?: number };
        };
        results.push({
          fileName: path.basename(full),
          sizeBytes: st.size,
          createdAt: parsed.createdAt || st.mtime.toISOString(),
          reason: parsed.reason || 'auto',
          projectsCount: parsed.counts?.projects ?? 0,
          usersCount: parsed.counts?.users ?? 0,
          mediaFilesCount: parsed.counts?.mediaFiles ?? 0,
        });
      } catch {
        // skip corrupted backup entry
      }
    }
    return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

export function readLatestValidStoreFromBackups(): {
  tables?: Record<string, Record<string, unknown>[]>;
  nextIds?: Record<string, number>;
} | null {
  ensureStorageDirs();
  const list = listBackupSnapshots();
  for (const item of list) {
    const full = path.join(BACKUPS_DIR, item.fileName);
    try {
      const parsed = JSON.parse(fs.readFileSync(full, 'utf8')) as {
        store?: { tables?: Record<string, Record<string, unknown>[]>; nextIds?: Record<string, number> };
      };
      if (parsed.store?.tables) {
        return parsed.store;
      }
    } catch {
      // try next older backup
    }
  }
  return null;
}

export function triggerDebouncedBackup(reason = 'mutation'): void {
  if (debouncedTimer) clearTimeout(debouncedTimer);
  debouncedTimer = setTimeout(() => {
    debouncedTimer = null;
    void createBackupSnapshotAsync(reason);
  }, 4000);
}

export function scheduleAutoBackups(): void {
  // Initial snapshot shortly after boot once seeding settles
  setTimeout(() => {
    void createBackupSnapshotAsync('startup');
  }, 2500);

  if (!periodicTimer) {
    periodicTimer = setInterval(() => {
      void createBackupSnapshotAsync('periodic');
    }, 30 * 60 * 1000);
    periodicTimer.unref?.();
  }
}
