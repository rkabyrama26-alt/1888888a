import fs from 'node:fs';
import path from 'node:path';

function resolveDirEnv(name: string, fallback: string): string {
  const raw = process.env[name]?.trim();
  if (!raw || /^\d+$/.test(raw)) return fallback;
  return path.resolve(raw);
}

export const STORAGE_ROOT = resolveDirEnv(
  'APPBUILDER_DATA_DIR',
  path.resolve(process.cwd(), 'storage'),
);

export const DATA_DIR = path.join(STORAGE_ROOT, 'data');
export const STORE_FILE_PATH = path.join(DATA_DIR, 'appbuilder-store.json');
export const UPLOADS_DIR = resolveDirEnv(
  'APPBUILDER_UPLOADS_DIR',
  path.join(STORAGE_ROOT, 'uploads'),
);
export const BUILDS_DIR = resolveDirEnv(
  'APPBUILDER_BUILDS_DIR',
  path.join(STORAGE_ROOT, 'builds'),
);
export const WORKSPACES_DIR = resolveDirEnv(
  'APPBUILDER_WORKSPACES_DIR',
  path.join(STORAGE_ROOT, 'workspaces'),
);
export const KEYSTORES_DIR = path.join(STORAGE_ROOT, 'keystores');
export const BACKUPS_DIR = path.join(STORAGE_ROOT, 'backups');
export const STORE_APKS_DIR = resolveDirEnv(
  'APPBUILDER_STORE_APKS_DIR',
  path.join(STORAGE_ROOT, 'store-apks'),
);

export function ensureStorageDirs(): void {
  for (const dir of [
    STORAGE_ROOT,
    DATA_DIR,
    UPLOADS_DIR,
    BUILDS_DIR,
    WORKSPACES_DIR,
    KEYSTORES_DIR,
    BACKUPS_DIR,
    STORE_APKS_DIR,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

ensureStorageDirs();
