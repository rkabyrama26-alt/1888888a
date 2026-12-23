import crypto from 'crypto';
import { execFile, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import JSZip from 'jszip';
import { db } from '../src/db/index.ts';
import { builds, projects } from '../src/db/schema.ts';
import type {
  BuildDiagnostic,
  BuildFormat,
  BuildMode,
  IdeProjectMetadata,
  ProjectFile,
  ProjectSigningConfig,
  ProjectStack,
} from '../src/types/app-builder.ts';
import {
  lintProjectFileStatic,
  parseGradleDependencies,
  resolveUploadFileNameFromUrl,
  sanitizeProjectFilePath,
} from '../src/utils/builder-logic.ts';
import {
  applyAppIdentityAndRuntimeConfig,
  detectLauncherIconPresence,
  patchApplicationManifestIconAttrs,
} from './android-runtime.ts';
import {
  ensureGradleSettingsAndPropsForAds,
  hasActiveMonetization,
  patchGradleForMonetization,
} from './android-monetization.ts';
import { getEffectiveMonetizationConfig } from '../src/utils/monetization.ts';
import { syncMonetizationHelperFiles } from '../src/utils/monetization-codegen.ts';
import {
  decodeAnyDataUrlPayload,
  normalizeImageToPngBuffer,
} from './image-processor.ts';
import { decryptSecret, generateKeystoreFile, getProjectKeystorePath } from './keystore.ts';
import { eq } from 'drizzle-orm';
import { BUILDS_DIR, WORKSPACES_DIR } from './storage-paths.ts';
import {
  ensureMediaFileOnDisk,
  extractSafeUploadNameFromAnyUrl,
  loadMediaBuffer,
} from './media-store.ts';

const execFileAsync = promisify(execFile);

export const BUILD_OUTPUT_DIR = BUILDS_DIR;
export const WORKSPACE_ROOT = WORKSPACES_DIR;
fs.mkdirSync(BUILD_OUTPUT_DIR, { recursive: true });
fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });

function getUserToolchainRoot(): string {
  const defaultRoot = path.join(os.homedir(), '.android-toolchain');
  const raw = process.env['ANDROID_TOOLCHAIN_ROOT']?.trim();
  if (!raw) return defaultRoot;
  const resolved = path.resolve(raw);
  const cwd = path.resolve(process.cwd());
  if (resolved === cwd || resolved.startsWith(cwd + path.sep)) {
    return defaultRoot;
  }
  return resolved;
}

export interface ToolchainStatus {
  javaAvailable: boolean;
  javaHome: string | null;
  javaVersion: string | null;
  androidSdkPath: string | null;
  apksignerAvailable: boolean;
  gradleBinary: string | null;
  flutterBinary: string | null;
}

export function detectToolchain(): ToolchainStatus {
  const userRoot = getUserToolchainRoot();
  const toolchainRoots = Array.from(
    new Set([
      userRoot,
      '/home/appuser/.android-toolchain',
      '/www-data-home/.android-toolchain',
      path.join(process.cwd(), '.android-toolchain'),
    ]),
  );

  const javaHomeCandidates = [
    process.env['JAVA_HOME'] ? path.resolve(process.env['JAVA_HOME']) : '',
    ...toolchainRoots.map((root) => path.join(root, 'jdk-17')),
    '/usr/lib/jvm/java-17-openjdk-amd64',
    '/usr',
  ].filter(Boolean);

  const javaHome =
    javaHomeCandidates.find((dir) => fs.existsSync(path.join(dir, 'bin', 'javac'))) || null;
  const javaAvailable = Boolean(javaHome);

  const androidSdkCandidates = [
    process.env['ANDROID_HOME'] ? path.resolve(process.env['ANDROID_HOME']) : '',
    process.env['ANDROID_SDK_ROOT'] ? path.resolve(process.env['ANDROID_SDK_ROOT']) : '',
    ...toolchainRoots.map((root) => path.join(root, 'android-sdk')),
    '/opt/android-sdk',
  ].filter(Boolean);

  const androidSdkPath =
    androidSdkCandidates.find((dir) => fs.existsSync(path.join(dir, 'platforms', 'android-34', 'android.jar'))) ||
    null;

  const apksignerAvailable = Boolean(
    androidSdkPath && fs.existsSync(path.join(androidSdkPath, 'build-tools', '34.0.0', 'apksigner')),
  );

  const gradleCandidates = [
    process.env['GRADLE_HOME'] ? path.resolve(process.env['GRADLE_HOME'], 'bin', 'gradle') : '',
    ...toolchainRoots.map((root) => path.join(root, 'gradle', 'bin', 'gradle')),
    '/opt/gradle/bin/gradle',
    '/usr/bin/gradle',
  ].filter(Boolean);
  const gradleBinary = gradleCandidates.find((p) => fs.existsSync(p)) || null;

  const flutterCandidates = [
    process.env['FLUTTER_HOME'] ? path.resolve(process.env['FLUTTER_HOME'], 'bin', 'flutter') : '',
    ...toolchainRoots.map((root) => path.join(root, 'flutter', 'bin', 'flutter')),
    '/opt/flutter/bin/flutter',
  ].filter(Boolean);
  const flutterBinary = flutterCandidates.find((p) => fs.existsSync(p)) || null;

  return {
    javaAvailable,
    javaHome,
    javaVersion: javaAvailable ? 'OpenJDK 17' : null,
    androidSdkPath,
    apksignerAvailable,
    gradleBinary,
    flutterBinary,
  };
}

let coreSdkBootstrapPromise: Promise<void> | null = null;
let gradleBootstrapPromise: Promise<void> | null = null;
const coreSdkProgressListeners = new Set<(line: string) => void>();
const gradleProgressListeners = new Set<(line: string) => void>();

async function ensureCoreSdkInstalled(
  onLog: (chunk: string) => void,
  onFlush?: () => Promise<void>,
): Promise<ToolchainStatus> {
  let status = detectToolchain();
  if (status.javaAvailable && status.androidSdkPath) {
    return status;
  }

  const scriptPath = path.resolve(process.cwd(), 'scripts', 'setup-user-toolchain.sh');
  if (!fs.existsSync(scriptPath)) {
    return status;
  }

  coreSdkProgressListeners.add(onLog);
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  if (onFlush) {
    heartbeat = setInterval(() => {
      void onFlush().catch(() => {});
    }, 4000);
  }

  try {
    if (!coreSdkBootstrapPromise) {
      for (const listener of coreSdkProgressListeners) {
        listener('جاري تجهيز OpenJDK 17 و Android SDK 34 لتجميع APK...');
      }
      coreSdkBootstrapPromise = (async () => {
        const res = await runCommandStreaming(
          'bash',
          [scriptPath],
          process.cwd(),
          {
            ...process.env,
            ANDROID_TOOLCHAIN_ROOT: getUserToolchainRoot(),
            SKIP_GRADLE: '1',
          },
          (chunk) => {
            for (const listener of coreSdkProgressListeners) {
              listener(chunk);
            }
          },
          900_000,
        );
        if (res.code !== 0) {
          throw new Error('تعذر إكمال تثبيت OpenJDK 17 و Android SDK 34 تلقائياً.');
        }
      })().finally(() => {
        coreSdkBootstrapPromise = null;
      });
    } else {
      onLog('جاري استكمال تجهيز OpenJDK 17 و Android SDK 34...');
    }

    await coreSdkBootstrapPromise;
    return detectToolchain();
  } finally {
    coreSdkProgressListeners.delete(onLog);
    if (heartbeat) clearInterval(heartbeat);
  }
}

async function ensureGradleInstalled(
  onLog: (chunk: string) => void,
  onFlush?: () => Promise<void>,
): Promise<ToolchainStatus> {
  const status = detectToolchain();
  if (status.gradleBinary) {
    return status;
  }

  const scriptPath = path.resolve(process.cwd(), 'scripts', 'setup-user-toolchain.sh');
  if (!fs.existsSync(scriptPath)) {
    return status;
  }

  gradleProgressListeners.add(onLog);
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  if (onFlush) {
    heartbeat = setInterval(() => {
      void onFlush().catch(() => {});
    }, 4000);
  }

  try {
    if (!gradleBootstrapPromise) {
      for (const listener of gradleProgressListeners) {
        listener('جاري تجهيز Gradle 8.7 لمشروع Android...');
      }
      gradleBootstrapPromise = (async () => {
        const res = await runCommandStreaming(
          'bash',
          [scriptPath],
          process.cwd(),
          {
            ...process.env,
            ANDROID_TOOLCHAIN_ROOT: getUserToolchainRoot(),
            SKIP_JDK_SDK: '1',
          },
          (chunk) => {
            for (const listener of gradleProgressListeners) {
              listener(chunk);
            }
          },
          600_000,
        );
        if (res.code !== 0) {
          throw new Error('تعذر إكمال تثبيت Gradle 8.7 تلقائياً.');
        }
      })().finally(() => {
        gradleBootstrapPromise = null;
      });
    } else {
      onLog('جاري استكمال تجهيز Gradle 8.7 قيد التشغيل في الخلفية...');
    }

    await gradleBootstrapPromise;
    return detectToolchain();
  } finally {
    gradleProgressListeners.delete(onLog);
    if (heartbeat) clearInterval(heartbeat);
  }
}

async function ensureToolchainInstalled(
  onLog: (chunk: string) => void,
  onFlush?: () => Promise<void>,
  options?: { skipGradleIfOptional?: boolean },
): Promise<ToolchainStatus> {
  let status = await ensureCoreSdkInstalled(onLog, onFlush);
  if (!options?.skipGradleIfOptional && !status.gradleBinary) {
    status = await ensureGradleInstalled(onLog, onFlush);
  }
  return status;
}

export function prewarmToolchainInBackground(): void {
  const status = detectToolchain();
  if (status.javaAvailable && status.androidSdkPath && status.gradleBinary) {
    return;
  }
  const scriptPath = path.resolve(process.cwd(), 'scripts', 'setup-user-toolchain.sh');
  if (!fs.existsSync(scriptPath)) return;

  console.log('[Toolchain] Pre-warming Android toolchain (Phase 1: JDK 17 + SDK 34, Phase 2: Gradle 8.7)...');
  const log = (msg: string) => {
    const clean = msg.trim();
    if (clean && clean.startsWith('==>')) {
      console.log(`[Toolchain] ${clean}`);
    }
  };

  void ensureCoreSdkInstalled(log)
    .then(() => ensureGradleInstalled(log))
    .then(() => {
      const res = detectToolchain();
      console.log(
        `[Toolchain] Ready: java=${res.javaAvailable}, sdk=${Boolean(res.androidSdkPath)}, gradle=${Boolean(res.gradleBinary)}`,
      );
    })
    .catch((err) => {
      console.warn('[Toolchain] Background pre-warm warning:', err instanceof Error ? err.message : String(err));
    });
}

function parseCompilerDiagnostics(output: string, workspaceDir: string): BuildDiagnostic[] {
  const diagnostics: BuildDiagnostic[] = [];
  const seen = new Set<string>();
  const lines = output.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const javaMatch = line.match(/^(?:e:\s*)?(?:file:\/\/)?([^\s:]+\.(?:java|kt|xml|gradle|dart)):(\d+)(?::(\d+))?:\s*(?:error|Error):\s*(.+)$/);
    if (javaMatch) {
      const rel = path.relative(workspaceDir, javaMatch[1]).replace(/\\/g, '/');
      const file = rel.startsWith('..') ? path.basename(javaMatch[1]) : rel;
      const lineNum = Number(javaMatch[2]) || 1;
      const col = javaMatch[3] ? Number(javaMatch[3]) : undefined;
      const msg = javaMatch[4].trim();
      const key = `${file}:${lineNum}:${msg}`;
      if (!seen.has(key)) {
        seen.add(key);
        diagnostics.push({
          file,
          line: lineNum,
          column: col,
          severity: 'error',
          message: msg,
          messageAr: `خطأ برمجي في ${file} بالسطر ${lineNum}: ${msg}`,
        });
      }
      continue;
    }

    const ktMatch = line.match(/^e:\s*(?:file:\/\/)?([^\s:]+\.kt):(\d+):(\d+)\s+(.+)$/);
    if (ktMatch) {
      const rel = path.relative(workspaceDir, ktMatch[1]).replace(/\\/g, '/');
      const file = rel.startsWith('..') ? path.basename(ktMatch[1]) : rel;
      const lineNum = Number(ktMatch[2]) || 1;
      const col = Number(ktMatch[3]) || 1;
      const msg = ktMatch[4].trim();
      const key = `${file}:${lineNum}:${msg}`;
      if (!seen.has(key)) {
        seen.add(key);
        diagnostics.push({
          file,
          line: lineNum,
          column: col,
          severity: 'error',
          message: msg,
          messageAr: `خطأ Kotlin في ${file} (السطر ${lineNum}): ${msg}`,
        });
      }
    }
  }

  return diagnostics.slice(0, 30);
}

function runCommandStreaming(
  cmd: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  onLog: (chunk: string) => void,
  timeoutMs = 240_000,
): Promise<{ code: number; fullOutput: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let fullOutput = '';
    const killGroup = () => {
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
      }
    };
    const timer = setTimeout(() => {
      killGroup();
      reject(new Error(`تجاوزت عملية البناء المهلة المحددة (${Math.round(timeoutMs / 1000)} ثانية).`));
    }, timeoutMs);

    child.stdout.on('data', (d: Buffer) => {
      const text = d.toString('utf8');
      fullOutput += text;
      onLog(text);
    });
    child.stderr.on('data', (d: Buffer) => {
      const text = d.toString('utf8');
      fullOutput += text;
      onLog(text);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      killGroup();
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      killGroup();
      resolve({ code: code ?? 1, fullOutput });
    });
  });
}

function findFileRecursive(dir: string, predicate: (filePath: string) => boolean): string | null {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFileRecursive(full, predicate);
      if (hit) return hit;
    } else if (predicate(full)) {
      return full;
    }
  }
  return null;
}

function collectFilesRecursive(dir: string, predicate: (filePath: string) => boolean): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFilesRecursive(full, predicate));
    } else if (predicate(full)) {
      out.push(full);
    }
  }
  return out;
}

function ensureSigningBlockInGradle(
  gradleContent: string,
  opts: {
    packageName: string;
    versionCode: number;
    versionName: string;
    keystorePath?: string;
    keystorePassword?: string;
    keyAlias?: string;
    keyPassword?: string;
  },
): string {
  let out = gradleContent;
  if (/applicationId\s+["'][^"']*["']/.test(out)) {
    out = out.replace(/applicationId\s+["'][^"']*["']/, `applicationId "${opts.packageName}"`);
  }
  if (/versionCode\s+\d+/.test(out)) {
    out = out.replace(/versionCode\s+\d+/, `versionCode ${opts.versionCode}`);
  }
  if (/versionName\s+["'][^"']*["']/.test(out)) {
    out = out.replace(/versionName\s+["'][^"']*["']/, `versionName "${opts.versionName}"`);
  }

  if (opts.keystorePath && opts.keystorePassword && opts.keyAlias && opts.keyPassword) {
    const escapedPath = opts.keystorePath.replace(/\\/g, '/').replace(/"/g, '\\"');
    const escapedStorePwd = opts.keystorePassword.replace(/"/g, '\\"');
    const escapedKeyPwd = opts.keyPassword.replace(/"/g, '\\"');
    const escapedAlias = opts.keyAlias.replace(/"/g, '\\"');
    const signingBlock = `  signingConfigs {
    appBuilderRelease {
      storeFile file("${escapedPath}")
      storePassword "${escapedStorePwd}"
      keyAlias "${escapedAlias}"
      keyPassword "${escapedKeyPwd}"
    }
  }`;
    if (!out.includes('signingConfigs')) {
      out = out.replace(/android\s*\{/, `android {\n${signingBlock}`);
    }
    if (/buildTypes\s*\{/.test(out)) {
      if (/release\s*\{/.test(out)) {
        out = out.replace(/release\s*\{/, `release {\n      signingConfig signingConfigs.appBuilderRelease`);
      } else {
        out = out.replace(/buildTypes\s*\{/, `buildTypes {\n    release {\n      signingConfig signingConfigs.appBuilderRelease\n    }`);
      }
    } else {
      out = out.replace(
        signingBlock,
        `${signingBlock}\n  buildTypes {\n    release {\n      signingConfig signingConfigs.appBuilderRelease\n    }\n  }`,
      );
    }
  }
  return out;
}

function isBlockedRemoteHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.local') || host === 'metadata.google.internal') {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^0\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  if (/^192\.168\./.test(host)) return true;
  const m172 = /^172\.(\d{1,3})\./.exec(host);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return true;
  }
  return false;
}

async function fetchRemoteMediaBuffer(
  rawUrl: string,
  maxBytes = 15 * 1024 * 1024,
): Promise<{ buffer: Buffer; extHint: string } | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (isBlockedRemoteHost(parsed.hostname)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(parsed.toString(), { signal: controller.signal, redirect: 'follow' });
    if (!res.ok) return null;
    const contentLength = Number(res.headers.get('content-length') || '0');
    if (contentLength > maxBytes) return null;
    const arr = await res.arrayBuffer();
    if (arr.byteLength === 0 || arr.byteLength > maxBytes) return null;
    const contentType = (res.headers.get('content-type') || '').split(';')[0]?.trim().toLowerCase() || '';
    const subMime = contentType.startsWith('image/') || contentType.startsWith('video/')
      ? contentType.split('/')[1]?.replace(/[^a-z0-9]/g, '') || ''
      : '';
    const pathExt = path.extname(parsed.pathname).slice(1).toLowerCase();
    const rawExt = subMime || pathExt || 'img';
    const extHint = rawExt === 'jpeg' ? 'jpg' : rawExt === 'svgxml' ? 'svg' : rawExt === 'tif' ? 'tiff' : rawExt;
    return { buffer: Buffer.from(arr), extHint };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveSingleMediaRefForBuild(
  rawRef: string | null | undefined,
  serverBaseUrl?: string,
): Promise<{ buffer: Buffer; extHint: string; source: string } | null> {
  if (!rawRef || typeof rawRef !== 'string') return null;
  const trimmed = rawRef.trim();
  if (!trimmed) return null;

  const uploadName =
    resolveUploadFileNameFromUrl(trimmed, serverBaseUrl) ||
    extractSafeUploadNameFromAnyUrl(trimmed);
  if (uploadName) {
    const loaded = await loadMediaBuffer(uploadName);
    if (loaded && loaded.buffer.length > 0) {
      const extHint = path.extname(loaded.fileName).slice(1).toLowerCase() || 'img';
      return { buffer: loaded.buffer, extHint, source: `upload:${loaded.fileName}` };
    }
  }

  if (trimmed.startsWith('data:')) {
    const decoded = decodeAnyDataUrlPayload({ dataUrl: trimmed });
    if (decoded && decoded.buf.length > 0) {
      return { buffer: decoded.buf, extHint: decoded.extHint, source: 'data-url' };
    }
    return null;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    const remote = await fetchRemoteMediaBuffer(trimmed);
    if (remote && remote.buffer.length > 0) {
      return { buffer: remote.buffer, extHint: remote.extHint, source: 'remote-url' };
    }
  }

  return null;
}

async function resolveIconBufferForBuild(
  metadata: IdeProjectMetadata,
): Promise<{ buffer: Buffer | null; extHint?: string; source?: string; reason?: string }> {
  const hasPrimary = Boolean(metadata.appIcon && metadata.appIcon.trim());
  const hasThumb = Boolean(metadata.appIconThumb && metadata.appIconThumb.trim());
  if (!hasPrimary && !hasThumb) return { buffer: null };

  const primary = await resolveSingleMediaRefForBuild(metadata.appIcon, metadata.serverBaseUrl);
  if (primary) {
    return { buffer: primary.buffer, extHint: primary.extHint, source: primary.source };
  }
  const thumb = await resolveSingleMediaRefForBuild(metadata.appIconThumb, metadata.serverBaseUrl);
  if (thumb) {
    return { buffer: thumb.buffer, extHint: thumb.extHint, source: `${thumb.source} (thumb)` };
  }
  return {
    buffer: null,
    reason: `تعذر العثور على صورة الأيقونة (${metadata.appIcon || metadata.appIconThumb}) في التخزين أو قاعدة البيانات أو الرابط الخارجي.`,
  };
}

function applyFullscreenToAndroidProject(androidRoot: string, fullscreen?: boolean): boolean {
  if (!fullscreen) return false;

  const manifestPath = path.join(androidRoot, 'app', 'src', 'main', 'AndroidManifest.xml');
  if (fs.existsSync(manifestPath)) {
    let manifest = fs.readFileSync(manifestPath, 'utf8');
    if (manifest.includes('Theme.Material.NoActionBar') && !manifest.includes('NoActionBar.Fullscreen')) {
      manifest = manifest.replace(
        /@android:style\/Theme\.Material\.NoActionBar/g,
        '@android:style/Theme.Material.NoActionBar.Fullscreen',
      );
      fs.writeFileSync(manifestPath, manifest, 'utf8');
    }
  }

  const javaMain = findFileRecursive(
    path.join(androidRoot, 'app', 'src', 'main', 'java'),
    (p) => p.endsWith('MainActivity.java') || p.endsWith('MainActivity.kt'),
  );
  if (!javaMain || !fs.existsSync(javaMain)) return true;

  let code = fs.readFileSync(javaMain, 'utf8');
  if (code.includes('appBuilderApplyFullscreen')) return true;

  if (javaMain.endsWith('.java')) {
    const imports = [
      'import android.os.Build;',
      'import android.view.View;',
      'import android.view.WindowInsets;',
      'import android.view.WindowInsetsController;',
      'import android.view.WindowManager;',
    ].join('\n');

    code = code.replace(/^(package\s+[^;]+;)/m, `$1\n${imports}`);
    const methodJava = `
  private void appBuilderApplyFullscreen() {
    try {
      getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
      if (Build.VERSION.SDK_INT >= 30) {
        WindowInsetsController ctrl = getWindow().getInsetsController();
        if (ctrl != null) {
          ctrl.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
          ctrl.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        }
      } else {
        getWindow().getDecorView().setSystemUiVisibility(
          View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        );
      }
    } catch (Throwable ignored) {}
  }
`;
    if (/setContentView\([^)]+\);/.test(code)) {
      code = code.replace(/(setContentView\([^)]+\);)/, `$1\n    appBuilderApplyFullscreen();`);
      code = code.replace(/\}\s*$/, `${methodJava}\n}\n`);
      fs.writeFileSync(javaMain, code, 'utf8');
    }
  } else if (javaMain.endsWith('.kt')) {
    const imports = [
      'import android.os.Build',
      'import android.view.View',
      'import android.view.WindowInsets',
      'import android.view.WindowInsetsController',
      'import android.view.WindowManager',
    ].join('\n');
    code = code.replace(/^(package\s+[^\n]+)/m, `$1\n${imports}`);
    const methodKt = `
  private fun appBuilderApplyFullscreen() {
    try {
      window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
      if (Build.VERSION.SDK_INT >= 30) {
        window.insetsController?.let { ctrl ->
          ctrl.hide(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
          ctrl.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
      } else {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (
          View.SYSTEM_UI_FLAG_FULLSCREEN
            or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
          )
      }
    } catch (_: Throwable) {}
  }
`;
    if (/setContentView\([^)]+\)/.test(code)) {
      code = code.replace(/(setContentView\([^)]+\))/, `$1\n    appBuilderApplyFullscreen()`);
      code = code.replace(/\}\s*$/, `${methodKt}\n}\n`);
      fs.writeFileSync(javaMain, code, 'utf8');
    }
  }

  return true;
}

function syncPermissionsToAndroidManifest(androidRoot: string, permissions?: string[]): void {
  if (!permissions || permissions.length === 0) return;
  const manifestPath = path.join(androidRoot, 'app', 'src', 'main', 'AndroidManifest.xml');
  if (!fs.existsSync(manifestPath)) return;

  let manifest = fs.readFileSync(manifestPath, 'utf8');
  const toAdd: string[] = [];
  for (const perm of permissions) {
    if (typeof perm !== 'string' || !/^android\.permission\.[A-Z0-9_]+$/.test(perm)) continue;
    if (!manifest.includes(perm)) {
      toAdd.push(`  <uses-permission android:name="${perm}" />`);
    }
  }
  if (toAdd.length > 0) {
    manifest = manifest.replace(/(<manifest[^>]*>)/, `$1\n${toAdd.join('\n')}`);
    fs.writeFileSync(manifestPath, manifest, 'utf8');
  }
}

async function packageReferencedUploadsIntoWebAssets(
  androidRoot: string,
  metadata: IdeProjectMetadata,
): Promise<{ bundledCount: number; missingRefs: string[] }> {
  const assetsWwwDir = path.join(androidRoot, 'app', 'src', 'main', 'assets', 'www');
  if (!fs.existsSync(assetsWwwDir)) {
    return { bundledCount: 0, missingRefs: [] };
  }

  const textExts = new Set(['.html', '.htm', '.css', '.js', '.mjs', '.json']);
  const textFiles = collectFilesRecursive(assetsWwwDir, (p) =>
    textExts.has(path.extname(p).toLowerCase()),
  );
  if (textFiles.length === 0) {
    return { bundledCount: 0, missingRefs: [] };
  }

  const bundledDir = path.join(assetsWwwDir, 'ab_uploads');
  const bundledFileMap = new Map<string, string>(); // source filename -> bundled filename in ab_uploads
  const missingSet = new Set<string>();
  const uploadRefPattern =
    /(?:https?:\/\/[^"'()\s<>]+)?\/?(?:api\/)?uploads\/([a-zA-Z0-9_-]+\.(?:png|jpg|jpeg|jfif|webp|gif|bmp|tiff|tif|avif|heic|heif|svg|ico|mp4|webm|mov|m4v))(?:\?[^"'()\s<>#]*)?/gi;
  const androidNativeExts = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.webm', '.mov', '.m4v']);

  const ensureBundledAsset = async (srcFileName: string): Promise<string | null> => {
    const cached = bundledFileMap.get(srcFileName);
    if (cached) return cached;

    const safeBase = path.basename(srcFileName);
    const hydrated = await ensureMediaFileOnDisk(safeBase);
    if (!hydrated || !fs.existsSync(hydrated.filePath)) {
      missingSet.add(safeBase);
      return null;
    }
    const srcPath = hydrated.filePath;

    fs.mkdirSync(bundledDir, { recursive: true });
    const ext = path.extname(safeBase).toLowerCase();
    if (androidNativeExts.has(ext)) {
      const destPath = path.join(bundledDir, safeBase);
      fs.copyFileSync(srcPath, destPath);
      bundledFileMap.set(srcFileName, safeBase);
      return safeBase;
    }

    // Convert uncommon image formats (BMP/TIFF/HEIC/HEIF/AVIF/SVG/ICO/JFIF) into PNG via sharp+jimp for guaranteed WebView rendering
    const stem = safeBase.slice(0, safeBase.length - ext.length);
    const pngName = `${stem}.png`;
    const destPng = path.join(bundledDir, pngName);
    try {
      const rawBuf = fs.readFileSync(srcPath);
      const normalized = await normalizeImageToPngBuffer(rawBuf, ext.slice(1) || 'img', { maxDim: 1600 });
      if (normalized && normalized.buffer.length > 0) {
        fs.writeFileSync(destPng, normalized.buffer);
        bundledFileMap.set(srcFileName, pngName);
        return pngName;
      }
    } catch {
      // Fallback: copy raw file untouched if conversion failed
    }

    const fallbackDest = path.join(bundledDir, safeBase);
    fs.copyFileSync(srcPath, fallbackDest);
    bundledFileMap.set(srcFileName, safeBase);
    return safeBase;
  };

  for (const filePath of textFiles) {
    const content = fs.readFileSync(filePath, 'utf8');
    if (!/uploads\//i.test(content)) continue;

    uploadRefPattern.lastIndex = 0;
    const matches: Array<{ full: string; fileName: string }> = [];
    let m: RegExpExecArray | null;
    while ((m = uploadRefPattern.exec(content)) !== null) {
      const fullMatch = m[0];
      const validFile = resolveUploadFileNameFromUrl(fullMatch, metadata.serverBaseUrl);
      if (validFile) {
        matches.push({ full: fullMatch, fileName: validFile });
      }
    }
    if (matches.length === 0) continue;

    const uniqueMatchesMap = new Map<string, { full: string; fileName: string }>();
    for (const item of matches) {
      if (!uniqueMatchesMap.has(item.full)) {
        uniqueMatchesMap.set(item.full, item);
      }
    }
    const orderedMatches = Array.from(uniqueMatchesMap.values()).sort(
      (a, b) => b.full.length - a.full.length,
    );

    const relDir = path.relative(path.dirname(filePath), bundledDir).replace(/\\/g, '/');
    const relPrefix = relDir && relDir !== '.' ? `${relDir}/` : 'ab_uploads/';

    let nextContent = content;
    for (const item of orderedMatches) {
      const bundledName = await ensureBundledAsset(item.fileName);
      if (!bundledName) continue;
      nextContent = nextContent.split(item.full).join(`${relPrefix}${bundledName}`);
    }
    if (nextContent !== content) {
      fs.writeFileSync(filePath, nextContent, 'utf8');
    }
  }

  return { bundledCount: bundledFileMap.size, missingRefs: Array.from(missingSet) };
}

async function buildApkDirectWithAndroidSdk(params: {
  workspaceDir: string;
  toolchain: ToolchainStatus;
  packageName: string;
  versionName: string;
  versionCode: number;
  appName: string;
  buildMode: BuildMode;
  minSdk: number;
  targetSdk: number;
  keystorePath?: string;
  keystorePassword?: string;
  keyAlias?: string;
  keyPassword?: string;
  childEnv: NodeJS.ProcessEnv;
  pushLog: (msg: string) => void;
}): Promise<{ ok: boolean; artifactPath?: string; diagnostics?: BuildDiagnostic[]; errorMessage?: string }> {
  const { workspaceDir, toolchain, childEnv, pushLog } = params;
  const sdkDir = toolchain.androidSdkPath!;
  const javaHome = toolchain.javaHome!;
  const buildToolsDir = path.join(sdkDir, 'build-tools', '34.0.0');
  const aapt2 = path.join(buildToolsDir, 'aapt2');
  const d8 = path.join(buildToolsDir, 'd8');
  const zipalign = path.join(buildToolsDir, 'zipalign');
  const apksigner = path.join(buildToolsDir, 'apksigner');
  const javac = path.join(javaHome, 'bin', 'javac');
  const jar = path.join(javaHome, 'bin', 'jar');
  const androidJar = path.join(sdkDir, 'platforms', 'android-34', 'android.jar');

  const directDir = path.join(workspaceDir, '.direct-sdk-build');
  const genSrcDir = path.join(directDir, 'gen');
  const classesDir = path.join(directDir, 'classes');
  const dexDir = path.join(directDir, 'dex');
  fs.mkdirSync(genSrcDir, { recursive: true });
  fs.mkdirSync(classesDir, { recursive: true });
  fs.mkdirSync(dexDir, { recursive: true });

  const escapeXml = (val: string) =>
    val
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');

  const mainDir = path.join(workspaceDir, 'app', 'src', 'main');
  const resDir = path.join(mainDir, 'res');
  const { hasLauncherIcon, hasRoundLauncherIcon } = detectLauncherIconPresence(resDir);

  const manifestPath = path.join(mainDir, 'AndroidManifest.xml');
  if (!fs.existsSync(manifestPath)) {
    const iconAttrs =
      (hasLauncherIcon ? ' android:icon="@mipmap/ic_launcher"' : '') +
      (hasRoundLauncherIcon ? ' android:roundIcon="@mipmap/ic_launcher_round"' : '');
    fs.writeFileSync(
      manifestPath,
      `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${params.packageName}">\n  <uses-permission android:name="android.permission.INTERNET" />\n  <application android:label="${escapeXml(params.appName)}"${iconAttrs} android:theme="@android:style/Theme.Material.NoActionBar">\n    <activity android:name=".MainActivity" android:exported="true">\n      <intent-filter>\n        <action android:name="android.intent.action.MAIN" />\n        <category android:name="android.intent.category.LAUNCHER" />\n      </intent-filter>\n    </activity>\n  </application>\n</manifest>\n`,
      'utf8',
    );
  }

  let manifestXml = fs.readFileSync(manifestPath, 'utf8');
  manifestXml = manifestXml.replace(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g, '&amp;');
  if (!/\bpackage\s*=/.test(manifestXml)) {
    manifestXml = manifestXml.replace(/<manifest\b/, `<manifest package="${params.packageName}"`);
  } else {
    manifestXml = manifestXml.replace(/\bpackage\s*=\s*["'][^"']*["']/, `package="${params.packageName}"`);
  }
  manifestXml = patchApplicationManifestIconAttrs(manifestXml, {
    hasLauncherIcon,
    hasRoundLauncherIcon,
  });
  const directManifestPath = path.join(directDir, 'AndroidManifest.xml');
  fs.writeFileSync(directManifestPath, manifestXml, 'utf8');

  const resZip = path.join(directDir, 'res.zip');
  let hasCompiledRes = false;
  if (fs.existsSync(resDir) && fs.readdirSync(resDir).length > 0) {
    pushLog('تجميع الموارد والصور عبر AAPT2...');
    const compileRes = await runCommandStreaming(
      aapt2,
      ['compile', '--dir', resDir, '-o', resZip],
      workspaceDir,
      childEnv,
      pushLog,
      60_000,
    );
    if (compileRes.code !== 0) {
      const diags = parseCompilerDiagnostics(compileRes.fullOutput, workspaceDir);
      return {
        ok: false,
        diagnostics: diags,
        errorMessage: diags[0]?.messageAr || 'فشل تجميع موارد Android (XML/Images) عبر AAPT2.',
      };
    }
    hasCompiledRes = fs.existsSync(resZip);
  }

  const unalignedApk = path.join(directDir, 'app-unaligned.apk');
  const linkArgs = [
    'link',
    '-I',
    androidJar,
    '--manifest',
    directManifestPath,
    '--java',
    genSrcDir,
    '--min-sdk-version',
    String(params.minSdk || 24),
    '--target-sdk-version',
    String(params.targetSdk || 34),
    '--version-code',
    String(params.versionCode),
    '--version-name',
    params.versionName,
    '--auto-add-overlay',
    '-o',
    unalignedApk,
  ];
  const assetsDir = path.join(mainDir, 'assets');
  if (fs.existsSync(assetsDir)) {
    linkArgs.push('-A', assetsDir);
  }
  if (hasCompiledRes) {
    linkArgs.push(resZip);
  }

  pushLog('ربط حزمة التطبيق وإنشاء AndroidManifest الثنائي...');
  const linkRes = await runCommandStreaming(aapt2, linkArgs, workspaceDir, childEnv, pushLog, 60_000);
  if (linkRes.code !== 0) {
    const diags = parseCompilerDiagnostics(linkRes.fullOutput, workspaceDir);
    return {
      ok: false,
      diagnostics: diags,
      errorMessage: diags[0]?.messageAr || 'فشل ربط الموارد عبر AAPT2 Link.',
    };
  }

  const javaFiles = [
    ...collectFilesRecursive(path.join(mainDir, 'java'), (p) => p.endsWith('.java')),
    ...collectFilesRecursive(genSrcDir, (p) => p.endsWith('.java')),
  ];
  if (javaFiles.length === 0) {
    return { ok: false, errorMessage: 'لم يتم العثور على ملفات Java لتجميع التطبيق.' };
  }

  pushLog(`تجميع ${javaFiles.length} ملف Java عبر OpenJDK 17...`);
  const javacRes = await runCommandStreaming(
    javac,
    ['-source', '17', '-target', '17', '-encoding', 'UTF-8', '-cp', androidJar, '-d', classesDir, ...javaFiles],
    workspaceDir,
    childEnv,
    pushLog,
    90_000,
  );
  if (javacRes.code !== 0) {
    const diags = parseCompilerDiagnostics(javacRes.fullOutput, workspaceDir);
    return {
      ok: false,
      diagnostics: diags,
      errorMessage: diags[0]?.messageAr || 'تم اكتشاف خطأ في كود Java أثناء التجميع.',
    };
  }

  const classFiles = collectFilesRecursive(classesDir, (p) => p.endsWith('.class'));
  pushLog('تحويل البايت كود إلى Android DEX عبر D8...');
  const d8Res = await runCommandStreaming(
    d8,
    ['--min-api', String(params.minSdk || 24), '--lib', androidJar, '--output', dexDir, ...classFiles],
    workspaceDir,
    childEnv,
    pushLog,
    90_000,
  );
  if (d8Res.code !== 0) {
    return { ok: false, errorMessage: 'فشل تحويل ملفات الكود إلى DEX عبر D8.' };
  }

  const dexFiles = fs.readdirSync(dexDir).filter((f) => f.endsWith('.dex'));
  if (dexFiles.length === 0) {
    return { ok: false, errorMessage: 'لم يتم إنتاج classes.dex أثناء التجميع.' };
  }

  for (const dexName of dexFiles) {
    const jarRes = await runCommandStreaming(
      jar,
      ['uf', unalignedApk, '-C', dexDir, dexName],
      workspaceDir,
      childEnv,
      pushLog,
      30_000,
    );
    if (jarRes.code !== 0) {
      return { ok: false, errorMessage: `تعذر إضافة ${dexName} إلى حزمة APK.` };
    }
  }

  const alignedApk = path.join(directDir, 'app-aligned.apk');
  const alignRes = await runCommandStreaming(
    zipalign,
    ['-f', '-p', '4', unalignedApk, alignedApk],
    workspaceDir,
    childEnv,
    pushLog,
    30_000,
  );
  if (alignRes.code !== 0) {
    return { ok: false, errorMessage: 'فشل محاذاة ملف APK عبر zipalign.' };
  }

  let signKsPath = params.keystorePath;
  let signStorePass = params.keystorePassword;
  let signAlias = params.keyAlias;
  let signKeyPass = params.keyPassword;

  if (!signKsPath || !signStorePass || !signAlias || !signKeyPass) {
    const debugPass = 'androiddebug123';
    const debugPath = getProjectKeystorePath(0, 'shared_debug.p12');
    if (!fs.existsSync(debugPath)) {
      const gen = await generateKeystoreFile({
        projectId: 0,
        alias: 'androiddebugkey',
        storePassword: debugPass,
        keyPassword: debugPass,
        commonName: 'App Builder Debug',
      });
      if (gen.filePath !== debugPath && fs.existsSync(gen.filePath)) {
        fs.renameSync(gen.filePath, debugPath);
      }
    }
    signKsPath = debugPath;
    signStorePass = debugPass;
    signAlias = 'androiddebugkey';
    signKeyPass = debugPass;
  }

  const signedApk = path.join(directDir, `app-${params.buildMode}.apk`);
  pushLog('توقيع حزمة APK رقمياً عبر apksigner (v1 + v2 + v3)...');
  const signRes = await runCommandStreaming(
    apksigner,
    [
      'sign',
      '--v1-signing-enabled',
      'true',
      '--v2-signing-enabled',
      'true',
      '--v3-signing-enabled',
      'true',
      '--ks',
      signKsPath,
      '--ks-pass',
      `pass:${signStorePass}`,
      '--ks-key-alias',
      signAlias,
      '--key-pass',
      `pass:${signKeyPass}`,
      '--out',
      signedApk,
      alignedApk,
    ],
    workspaceDir,
    childEnv,
    pushLog,
    30_000,
  );
  if (signRes.code !== 0 || !fs.existsSync(signedApk)) {
    return { ok: false, errorMessage: 'فشل التوقيع الرقمي لحزمة APK عبر apksigner.' };
  }

  return { ok: true, artifactPath: signedApk };
}

export async function runAndroidBuildWorker(params: {
  buildId: number;
  projectId: number;
  stack: ProjectStack;
  format: BuildFormat;
  buildMode: BuildMode;
  appName: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  files: ProjectFile[];
  metadata: IdeProjectMetadata;
  signingConfig?: ProjectSigningConfig | null;
  analyticsSecret?: string;
}): Promise<void> {
  const logLines: string[] = [];
  const pushLog = (msg: string) => {
    const clean = msg.trimEnd();
    if (!clean) return;
    const ts = new Date().toISOString().split('T')[1].replace('Z', '');
    for (const ln of clean.split(/\r?\n/)) {
      logLines.push(`[${ts}] ${ln}`);
    }
  };

  const updateBuildRow = async (patch: Record<string, unknown>) => {
    await db.update(builds).set(patch).where(eq(builds.id, params.buildId));
  };

  const workspaceDir = path.resolve(WORKSPACE_ROOT, `build_${params.buildId}`);
  if (!workspaceDir.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error('Invalid workspace directory');
  }

  try {
    pushLog(`بدء بناء مشروع "${params.appName}" (${params.stack.toUpperCase()} / ${params.format.toUpperCase()})`);
    pushLog(`الحزمة: ${params.packageName} | الإصدار: ${params.versionName} (Code ${params.versionCode})`);

    await updateBuildRow({
      status: 'compiling',
      progress: 12,
      buildLogs: logLines.join('\n'),
    });

    if (params.format === 'source') {
      const zip = new JSZip();
      for (const f of params.files) {
        const safeRel = sanitizeProjectFilePath(f.path);
        if (safeRel) zip.file(safeRel, f.content);
      }
      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const fileName = `${params.packageName}-src-v${params.versionName}.zip`;
      const outPath = path.resolve(BUILD_OUTPUT_DIR, fileName);
      fs.writeFileSync(outPath, buffer);
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      pushLog(`تم تصدير كود المشروع الكامل (${fileName}, ${(buffer.length / 1024).toFixed(1)} KB).`);
      await updateBuildRow({
        status: 'completed',
        progress: 100,
        fileName,
        fileSizeBytes: buffer.length,
        sha256,
        buildLogs: logLines.join('\n'),
        completedAt: new Date(),
      });
      return;
    }

    const staticDiagnostics: BuildDiagnostic[] = [];
    for (const file of params.files) {
      staticDiagnostics.push(...lintProjectFileStatic(file));
    }
    if (staticDiagnostics.length > 0) {
      pushLog(`تم اكتشاف ${staticDiagnostics.length} خطأ برمجي قبل بدء التجميع:`);
      for (const d of staticDiagnostics) {
        pushLog(`ERROR ${d.file}:${d.line} -> ${d.message}`);
      }
      await updateBuildRow({
        status: 'failed',
        progress: 15,
        diagnostics: staticDiagnostics,
        errorMessage: staticDiagnostics[0].messageAr,
        buildLogs: logLines.join('\n'),
      });
      return;
    }

    const monetizationActive = hasActiveMonetization(params.metadata.monetization);
    const effectiveMonetization = getEffectiveMonetizationConfig(params.metadata.monetization);
    const hasKotlinOrDartFile = params.files.some((f) => f.path.endsWith('.kt') || f.path.endsWith('.dart'));
    const buildGradleFile = params.files.find((f) => f.path === 'app/build.gradle' || f.path.endsWith('/build.gradle'));
    const gradleDeps = buildGradleFile ? parseGradleDependencies(buildGradleFile.content) : [];
    const canUseFastDirectSdkBuild =
      params.format === 'apk' &&
      (params.stack === 'web' || params.stack === 'java') &&
      !hasKotlinOrDartFile &&
      !monetizationActive &&
      gradleDeps.length === 0 &&
      (!params.metadata.dependencies || params.metadata.dependencies.length === 0);

    if (params.metadata.monetization?.enabled && !monetizationActive) {
      pushLog('تنبيه الإعلانات: لم يتم حقن أي شبكة إعلانية لأن المعرفات غير صالحة أو فارغة والوضع التجريبي معطل.');
    }

    let toolchain = detectToolchain();
    const needsGradleNow = !canUseFastDirectSdkBuild;
    if (
      !toolchain.androidSdkPath ||
      !toolchain.javaAvailable ||
      (needsGradleNow && !toolchain.gradleBinary)
    ) {
      let stepTick = 14;
      toolchain = await ensureToolchainInstalled(
        pushLog,
        async () => {
          stepTick = Math.min(33, stepTick + 1);
          await updateBuildRow({
            status: 'compiling',
            progress: stepTick,
            buildLogs: logLines.join('\n'),
          });
        },
        { skipGradleIfOptional: !needsGradleNow },
      );
    }
    if (
      !toolchain.androidSdkPath ||
      !toolchain.javaAvailable ||
      (needsGradleNow && !toolchain.gradleBinary)
    ) {
      const missing: string[] = [];
      if (!toolchain.javaAvailable) missing.push('OpenJDK 17');
      if (!toolchain.androidSdkPath) missing.push('Android SDK 34');
      if (needsGradleNow && !toolchain.gradleBinary) missing.push('Gradle 8.7');
      const errMsg = `بيئة تجميع Android غير مكتملة على الخادم (${missing.join('، ')}). يرجى تشغيل scripts/setup-user-toolchain.sh.`;
      pushLog(errMsg);
      await updateBuildRow({
        status: 'failed',
        progress: 20,
        errorMessage: errMsg,
        buildLogs: logLines.join('\n'),
      });
      return;
    }

    if (params.stack === 'flutter' && !toolchain.flutterBinary) {
      const errMsg =
        'Flutter SDK غير مثبت حالياً على خادم البناء لتجميع مشاريع Dart/Flutter. شغّل INSTALL_FLUTTER=1 bash scripts/setup-toolchain.sh على خادم البناء.';
      pushLog(errMsg);
      await updateBuildRow({
        status: 'failed',
        progress: 20,
        errorMessage: errMsg,
        buildLogs: logLines.join('\n'),
      });
      return;
    }

    fs.rmSync(workspaceDir, { recursive: true, force: true });
    fs.mkdirSync(workspaceDir, { recursive: true });

    const syncedFiles = syncMonetizationHelperFiles({
      files: params.files,
      stack: params.stack,
      packageName: params.packageName,
      config: params.metadata.monetization,
    });
    for (const f of syncedFiles) {
      const safeRel = sanitizeProjectFilePath(f.path);
      if (!safeRel) continue;
      const dest = path.resolve(workspaceDir, safeRel);
      if (!dest.startsWith(workspaceDir + path.sep)) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, f.content, 'utf8');
    }

    let keystorePath: string | undefined;
    let keystorePassword: string | undefined;
    let keyAlias: string | undefined;
    let keyPassword: string | undefined;
    let usedCustomKey = false;

    if (
      params.signingConfig?.hasCustomKeystore &&
      params.signingConfig.keystoreFileName &&
      params.signingConfig.keystoreAlias &&
      params.signingConfig.storePasswordEnc &&
      params.signingConfig.keyPasswordEnc
    ) {
      const candidate = getProjectKeystorePath(params.projectId, params.signingConfig.keystoreFileName);
      if (fs.existsSync(candidate)) {
        keystorePath = candidate;
        keystorePassword = decryptSecret(params.signingConfig.storePasswordEnc);
        keyAlias = params.signingConfig.keystoreAlias;
        keyPassword = decryptSecret(params.signingConfig.keyPasswordEnc);
        usedCustomKey = true;
        pushLog(`استخدام مفتاح التوقيع الخاص للمشروع (Alias: ${keyAlias}).`);
      }
    }

    if (!keystorePath && params.buildMode === 'release') {
      const autoPath = getProjectKeystorePath(params.projectId, 'auto_release.p12');
      const autoPass = crypto
        .createHash('sha256')
        .update(`appbuilder-auto-key-${params.projectId}`)
        .digest('hex')
        .slice(0, 20);
      if (!fs.existsSync(autoPath)) {
        pushLog('إنشاء مفتاح توقيع دائم للمشروع لضمان قبول التحديثات على Android...');
        const gen = await generateKeystoreFile({
          projectId: params.projectId,
          alias: 'appbuilder',
          storePassword: autoPass,
          keyPassword: autoPass,
          commonName: params.appName,
        });
        if (gen.filePath !== autoPath && fs.existsSync(gen.filePath)) {
          fs.renameSync(gen.filePath, autoPath);
        }
      }
      keystorePath = autoPath;
      keystorePassword = autoPass;
      keyAlias = 'appbuilder';
      keyPassword = autoPass;
    }

    const pkgPath = params.packageName.replace(/\./g, '/');

    if (params.stack === 'web') {
      const assetsWwwDir = path.join(workspaceDir, 'app', 'src', 'main', 'assets', 'www');
      fs.mkdirSync(assetsWwwDir, { recursive: true });
      const wwwDir = path.join(workspaceDir, 'www');
      if (fs.existsSync(wwwDir)) {
        fs.cpSync(wwwDir, assetsWwwDir, { recursive: true, force: true });
      }
      if (!fs.existsSync(path.join(workspaceDir, 'settings.gradle'))) {
        fs.writeFileSync(
          path.join(workspaceDir, 'settings.gradle'),
          `pluginManagement {\n  repositories { google(); mavenCentral(); gradlePluginPortal() }\n}\ndependencyResolutionManagement {\n  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)\n  repositories { google(); mavenCentral() }\n}\nrootProject.name = "${params.appName.replace(/"/g, '')}"\ninclude(":app")\n`,
        );
      }
      if (!fs.existsSync(path.join(workspaceDir, 'build.gradle'))) {
        fs.writeFileSync(
          path.join(workspaceDir, 'build.gradle'),
          `plugins {\n  id "com.android.application" version "8.2.2" apply false\n}\n`,
        );
      }
      if (!fs.existsSync(path.join(workspaceDir, 'gradle.properties'))) {
        fs.writeFileSync(
          path.join(workspaceDir, 'gradle.properties'),
          `org.gradle.jvmargs=-Xmx1024m -XX:MaxMetaspaceSize=384m\norg.gradle.daemon=false\norg.gradle.workers.max=2\nandroid.useAndroidX=true\n`,
        );
      }
      const javaMainPath = path.join(workspaceDir, 'app', 'src', 'main', 'java', pkgPath, 'MainActivity.java');
      if (!fs.existsSync(javaMainPath)) {
        fs.mkdirSync(path.dirname(javaMainPath), { recursive: true });
        fs.writeFileSync(
          javaMainPath,
          `package ${params.packageName};\nimport android.app.Activity;\nimport android.os.Bundle;\nimport android.webkit.WebView;\nimport android.webkit.WebViewClient;\npublic class MainActivity extends Activity {\n  @Override protected void onCreate(Bundle s) {\n    super.onCreate(s);\n    WebView w = new WebView(this);\n    w.getSettings().setJavaScriptEnabled(true);\n    w.getSettings().setDomStorageEnabled(true);\n    w.setWebViewClient(new WebViewClient());\n    w.loadUrl("file:///android_asset/www/index.html");\n    setContentView(w);\n  }\n}\n`,
        );
      }
    }

    const androidRoot = params.stack === 'flutter' ? path.join(workspaceDir, 'android') : workspaceDir;
    fs.mkdirSync(androidRoot, { recursive: true });
    fs.writeFileSync(path.join(androidRoot, 'local.properties'), `sdk.dir=${toolchain.androidSdkPath}\n`, 'utf8');

    const appGradlePath = path.join(androidRoot, 'app', 'build.gradle');
    if (fs.existsSync(appGradlePath)) {
      const originalGradle = fs.readFileSync(appGradlePath, 'utf8');
      let patchedGradle = ensureSigningBlockInGradle(originalGradle, {
        packageName: params.packageName,
        versionCode: params.versionCode,
        versionName: params.versionName,
        keystorePath,
        keystorePassword,
        keyAlias,
        keyPassword,
      });
      patchedGradle = patchGradleForMonetization(patchedGradle, params.metadata.monetization);
      fs.writeFileSync(appGradlePath, patchedGradle, 'utf8');
    }
    ensureGradleSettingsAndPropsForAds(androidRoot, params.metadata.monetization);

    // Hydrate and load icon/splash directly from persistent DB, case-insensitive disk, data URL, or remote URL
    const [resolvedIcon, resolvedSplash] = await Promise.all([
      resolveIconBufferForBuild(params.metadata),
      params.metadata.splashEnabled && params.metadata.splashMediaUrl
        ? resolveSingleMediaRefForBuild(params.metadata.splashMediaUrl, params.metadata.serverBaseUrl)
        : Promise.resolve(null),
    ]);

    const webAssetsRes = await packageReferencedUploadsIntoWebAssets(androidRoot, params.metadata);
    if (webAssetsRes.bundledCount > 0) {
      pushLog(`تم تضمين ${webAssetsRes.bundledCount} صورة/ملف وسائط داخل أصول التطبيق (assets/www/ab_uploads) لتعمل دون إنترنت.`);
    }
    if (webAssetsRes.missingRefs.length > 0) {
      pushLog(`تحذير: تعذر العثور على ${webAssetsRes.missingRefs.length} صورة مشار إليها داخل المشروع (${webAssetsRes.missingRefs.slice(0, 3).join(', ')}).`);
    }

    const runtimeApply = await applyAppIdentityAndRuntimeConfig({
      androidRoot,
      stack: params.stack,
      appName: params.appName,
      packageName: params.packageName,
      versionCode: params.versionCode,
      versionName: params.versionName,
      metadata: params.metadata,
      appId: `ab_${params.projectId}_${params.packageName}`,
      analyticsSecret: params.analyticsSecret || '',
      resolvedIconBuffer: resolvedIcon.buffer,
      resolvedIconExtHint: resolvedIcon.extHint,
      resolvedSplashBuffer: resolvedSplash?.buffer || null,
      resolvedSplashExtHint: resolvedSplash?.extHint,
    });

    const hasConfiguredIcon = Boolean(
      (params.metadata.appIcon && params.metadata.appIcon.trim()) ||
      (params.metadata.appIconThumb && params.metadata.appIconThumb.trim()),
    );
    if (runtimeApply.iconApplied) {
      pushLog(`تم دمج أيقونة/صورة التطبيق المخصصة (ic_launcher + Adaptive Icon) داخل موارد Android (${resolvedIcon.source || 'local'} · ${runtimeApply.iconEngine || 'sharp'}).`);
    } else if (hasConfiguredIcon) {
      const reason = runtimeApply.iconFailureReason || resolvedIcon.reason || 'سبب غير معروف.';
      const errMsg = `فشل دمج أيقونة التطبيق المخصصة داخل APK: ${reason}`;
      pushLog(errMsg);
      await updateBuildRow({
        status: 'failed',
        progress: 32,
        errorMessage: errMsg,
        buildLogs: logLines.join('\n'),
      });
      return;
    }
    if (runtimeApply.splashApplied) {
      pushLog(`تم تضمين شاشة الدخولية المخصصة (${params.metadata.splashMediaType === 'video' ? 'فيديو' : 'صورة'} · ${params.metadata.splashDurationSec || 3} ثوانٍ).`);
    }
    if (params.metadata.hideScrollbar !== false) {
      pushLog('تم تفعيل إخفاء شريط التمرير الجانبي مع الحفاظ على التمرير السلس.');
    }
    if (params.metadata.mediaControlsEnabled !== false) {
      pushLog('تم تفعيل خدمة مشغل الوسائط بالخلفية (MediaSession) لشريط الإشعارات.');
    }
    if (params.metadata.autoNotificationsEnabled) {
      pushLog('تم حقن نظام الإشعارات التلقائية والمجدولة (Notification Channel + AlarmManager) داخل APK.');
    }
    if (params.metadata.statusBarMode === 'transparent') {
      pushLog('تم تفعيل شريط الإشعارات الشفاف (Edge-to-Edge Transparent Status Bar).');
    } else if (params.metadata.statusBarMode === 'hidden' || params.metadata.fullscreen) {
      pushLog('تم تفعيل وضع ملء الشاشة وإخفاء شريط الإشعارات داخل تطبيق Android.');
    }
    if (runtimeApply.runtimeInjected) {
      pushLog('تم حقن نواة AppBuilderRuntime (التحديثات المباشرة OTA، الصلاحيات، وتدوير الفيديو التلقائي).');
    }
    if (effectiveMonetization) {
      const enabledFormats = Object.entries(effectiveMonetization.formats)
        .filter(([, v]) => v)
        .map(([k]) => k)
        .join(', ');
      pushLog(
        `تم تفعيل نظام الإعلانات الرسمي (${effectiveMonetization.activeNetworks.join(' + ')} | ${effectiveMonetization.testMode ? 'وضع Test Ads' : 'معرفات حقيقية'} | الأنواع: ${enabledFormats}).`,
      );
    }

    await updateBuildRow({
      status: 'compiling',
      progress: 35,
      signedWithCustomKey: usedCustomKey,
      buildLogs: logLines.join('\n'),
    });

    const userRoot = getUserToolchainRoot();
    const gradleCacheDir = process.env['GRADLE_USER_HOME'] || path.join(userRoot, 'gradle-cache');
    const androidHomeDir = process.env['ANDROID_USER_HOME'] || path.join(userRoot, 'android-home');
    fs.mkdirSync(gradleCacheDir, { recursive: true });
    fs.mkdirSync(androidHomeDir, { recursive: true });

    const pathSegments = [
      toolchain.javaHome ? path.join(toolchain.javaHome, 'bin') : '',
      toolchain.gradleBinary ? path.dirname(toolchain.gradleBinary) : '',
      path.join(toolchain.androidSdkPath, 'platform-tools'),
      path.join(toolchain.androidSdkPath, 'build-tools', '34.0.0'),
      process.env['PATH'] || '',
    ].filter(Boolean);

    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...(toolchain.javaHome ? { JAVA_HOME: toolchain.javaHome } : {}),
      ANDROID_HOME: toolchain.androidSdkPath,
      ANDROID_SDK_ROOT: toolchain.androidSdkPath,
      ANDROID_USER_HOME: androidHomeDir,
      GRADLE_USER_HOME: gradleCacheDir,
      GRADLE_OPTS: '-Xmx768m -XX:MaxMetaspaceSize=384m',
      PUB_CACHE: process.env['PUB_CACHE'] || path.join(userRoot, 'pub-cache'),
      PATH: pathSegments.join(':'),
    };

    let artifactSourcePath: string | null = null;

    if (params.stack === 'flutter' && toolchain.flutterBinary) {
      pushLog('تشغيل flutter pub get ثم flutter build...');
      const pubRes = await runCommandStreaming(
        toolchain.flutterBinary,
        ['--suppress-analytics', 'pub', 'get'],
        workspaceDir,
        childEnv,
        pushLog,
        180_000,
      );
      if (pubRes.code !== 0) {
        const diags = parseCompilerDiagnostics(pubRes.fullOutput, workspaceDir);
        await updateBuildRow({
          status: 'failed',
          progress: 45,
          diagnostics: diags,
          errorMessage: diags[0]?.messageAr || 'فشل تحميل حزم pubspec.yaml عبر Flutter.',
          buildLogs: logLines.join('\n'),
        });
        return;
      }

      const flArgs = [
        '--suppress-analytics',
        'build',
        params.format === 'aab' ? 'appbundle' : 'apk',
        params.buildMode === 'debug' ? '--debug' : '--release',
      ];
      const buildRes = await runCommandStreaming(
        toolchain.flutterBinary,
        flArgs,
        workspaceDir,
        childEnv,
        pushLog,
        300_000,
      );
      if (buildRes.code !== 0) {
        const diags = parseCompilerDiagnostics(buildRes.fullOutput, workspaceDir);
        await updateBuildRow({
          status: 'failed',
          progress: 65,
          diagnostics: diags,
          errorMessage: diags[0]?.messageAr || 'فشل تجميع مشروع Flutter. راجع سجل الأخطاء.',
          buildLogs: logLines.join('\n'),
        });
        return;
      }

      const ext = params.format === 'aab' ? '.aab' : '.apk';
      artifactSourcePath = findFileRecursive(path.join(workspaceDir, 'build', 'app', 'outputs'), (p) =>
        p.endsWith(ext),
      );
    } else if (canUseFastDirectSdkBuild) {
      pushLog('تفعيل مسار التجميع السريع المباشر عبر Android SDK (AAPT2 + OpenJDK 17 + D8 + apksigner)...');
      const directRes = await buildApkDirectWithAndroidSdk({
        workspaceDir,
        toolchain,
        packageName: params.packageName,
        versionName: params.versionName,
        versionCode: params.versionCode,
        appName: params.appName,
        buildMode: params.buildMode,
        minSdk: params.metadata.minSdk || 24,
        targetSdk: params.metadata.targetSdk || 34,
        keystorePath,
        keystorePassword,
        keyAlias,
        keyPassword,
        childEnv,
        pushLog,
      });
      if (!directRes.ok || !directRes.artifactPath) {
        await updateBuildRow({
          status: 'failed',
          progress: 70,
          diagnostics: directRes.diagnostics || [],
          errorMessage: directRes.errorMessage || 'فشل تجميع APK عبر Android SDK.',
          buildLogs: logLines.join('\n'),
        });
        return;
      }
      artifactSourcePath = directRes.artifactPath;
    } else {
      const gradleTask =
        params.format === 'aab'
          ? params.buildMode === 'debug'
            ? 'bundleDebug'
            : 'bundleRelease'
          : params.buildMode === 'debug'
            ? 'assembleDebug'
            : 'assembleRelease';

      pushLog(`تشغيل مهمة Gradle: ${gradleTask} --no-daemon`);
      let lastDbFlush = 0;
      const gradleHeartbeat = setInterval(() => {
        void updateBuildRow({
          progress: Math.min(82, 40 + Math.floor(logLines.length / 3)),
          buildLogs: logLines.join('\n'),
        }).catch(() => {});
      }, 4000);
      let gradleRes: { code: number; fullOutput: string };
      try {
        gradleRes = await runCommandStreaming(
          toolchain.gradleBinary!,
          [
            gradleTask,
            '--no-daemon',
            '--max-workers=2',
            '--console=plain',
            '-Dkotlin.compiler.execution.strategy=in-process',
            '-Dorg.gradle.daemon=false',
          ],
          workspaceDir,
          childEnv,
          (chunk) => {
            pushLog(chunk);
            const now = Date.now();
            if (now - lastDbFlush > 2500) {
              lastDbFlush = now;
              void updateBuildRow({
                progress: Math.min(82, 40 + Math.floor(logLines.length / 3)),
                buildLogs: logLines.join('\n'),
              }).catch(() => {});
            }
          },
          600_000,
        );
      } finally {
        clearInterval(gradleHeartbeat);
      }

      if (gradleRes.code !== 0) {
        const diags = parseCompilerDiagnostics(gradleRes.fullOutput, workspaceDir);
        const firstErr =
          diags[0]?.messageAr ||
          'فشل تجميع مشروع Android عبر Gradle. راجع تفاصيل الخطأ في Console.';
        await updateBuildRow({
          status: 'failed',
          progress: 70,
          diagnostics: diags,
          errorMessage: firstErr,
          buildLogs: logLines.join('\n'),
        });
        return;
      }

      const ext = params.format === 'aab' ? '.aab' : '.apk';
      const searchRoot = path.join(workspaceDir, 'app', 'build', 'outputs');
      artifactSourcePath = findFileRecursive(searchRoot, (p) => p.endsWith(ext));
    }

    if (!artifactSourcePath || !fs.existsSync(artifactSourcePath)) {
      const errMsg = 'اكتمل Gradle دون العثور على ملف الحزمة الناتج (.apk / .aab).';
      pushLog(errMsg);
      await updateBuildRow({
        status: 'failed',
        progress: 85,
        errorMessage: errMsg,
        buildLogs: logLines.join('\n'),
      });
      return;
    }

    await updateBuildRow({
      status: 'packaging',
      progress: 90,
      buildLogs: logLines.join('\n'),
    });

    if (params.format === 'apk' && toolchain.apksignerAvailable) {
      const apksigner = path.join(toolchain.androidSdkPath, 'build-tools', '34.0.0', 'apksigner');
      try {
        const { stdout: verifyOut } = await execFileAsync(
          apksigner,
          ['verify', '--verbose', artifactSourcePath],
          { env: childEnv },
        );
        pushLog(`تم التحقق من صلاحية التوقيع الرقمي عبر apksigner: ${verifyOut.split('\n')[0] || 'Verifies OK'}`);
      } catch (err) {
        pushLog(`تحذير apksigner: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (params.format === 'apk' && toolchain.androidSdkPath) {
      const aapt2Bin = path.join(toolchain.androidSdkPath, 'build-tools', '34.0.0', 'aapt2');
      if (fs.existsSync(aapt2Bin)) {
        try {
          const { stdout: badgingOut } = await execFileAsync(
            aapt2Bin,
            ['dump', 'badging', artifactSourcePath],
            { env: childEnv, timeout: 15_000 },
          );
          const appLine = badgingOut.split(/\r?\n/).find((l) => l.startsWith('application:')) || '';
          const iconMatch = /icon='([^']*)'/.exec(appLine);
          const embeddedIcon = iconMatch?.[1] || '';

          let hasMipmapResource = false;
          if (embeddedIcon) {
            try {
              const { stdout: resOut } = await execFileAsync(
                aapt2Bin,
                ['dump', 'resources', artifactSourcePath],
                { env: childEnv, timeout: 15_000, maxBuffer: 10 * 1024 * 1024 },
              );
              hasMipmapResource = /resource\s+0x[0-9a-f]+\s+mipmap\/ic_launcher\b/i.test(resOut);
            } catch {
              hasMipmapResource = Boolean(embeddedIcon);
            }
          }

          if (embeddedIcon && hasMipmapResource) {
            pushLog(`تم التحقق عبر aapt2: أيقونة التطبيق ومواردها مدمجة داخل APK (${embeddedIcon}).`);
          } else if (hasConfiguredIcon) {
            const errMsg = !embeddedIcon
              ? 'فشل التحقق عبر aapt2: لم يتم تضمين android:icon داخل ملف APK الناتج. يرجى إعادة رفع الأيقونة والمحاولة مجدداً.'
              : 'فشل التحقق عبر aapt2: مورد mipmap/ic_launcher غير موجود فعلياً داخل حزمة APK.';
            pushLog(errMsg);
            await updateBuildRow({
              status: 'failed',
              progress: 92,
              errorMessage: errMsg,
              buildLogs: logLines.join('\n'),
            });
            return;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          pushLog(`ملاحظة: تعذر تشغيل فحص aapt2 بعد البناء: ${msg}`);
          if (hasConfiguredIcon) {
            const errMsg = 'تعذر التحقق من سلامة أيقونة التطبيق داخل حزمة APK عبر aapt2.';
            await updateBuildRow({
              status: 'failed',
              progress: 92,
              errorMessage: errMsg,
              buildLogs: logLines.join('\n'),
            });
            return;
          }
        }
      }
    }

    const ext = params.format === 'aab' ? 'aab' : 'apk';
    const outFileName = `${params.packageName}-v${params.versionName}-b${params.versionCode}-${params.buildMode}.${ext}`;
    const outPath = path.resolve(BUILD_OUTPUT_DIR, outFileName);
    if (!outPath.startsWith(BUILD_OUTPUT_DIR + path.sep)) {
      throw new Error('Invalid output path');
    }
    fs.copyFileSync(artifactSourcePath, outPath);

    const fileBuffer = fs.readFileSync(outPath);
    const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    pushLog(`اكتمل البناء بنجاح! الملف جاهز للتثبيت: ${outFileName} (${(fileBuffer.length / 1024).toFixed(1)} KB)`);
    pushLog(`SHA-256: ${sha256}`);

    await updateBuildRow({
      status: 'completed',
      progress: 100,
      fileName: outFileName,
      fileSizeBytes: fileBuffer.length,
      sha256,
      buildLogs: logLines.join('\n'),
      diagnostics: [],
      completedAt: new Date(),
    });
    await db
      .update(projects)
      .set({ status: 'ready', updatedAt: new Date() })
      .where(eq(projects.id, params.projectId));
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ غير متوقع أثناء عملية البناء.';
    pushLog(`خطأ حرج: ${msg}`);
    await updateBuildRow({
      status: 'failed',
      errorMessage: msg,
      buildLogs: logLines.join('\n'),
    });
  } finally {
    fs.rmSync(workspaceDir, { recursive: true, force: true });
  }
}
