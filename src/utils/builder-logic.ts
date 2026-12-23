import type {
  BuildDiagnostic,
  IdeProjectMetadata,
  ProjectFile,
  ProjectStack,
  RemoteIconHistoryEntry,
  SubscriptionPlan,
} from '../types/app-builder.ts';
import { normalizeSmartServicesConfig } from './smart-services.ts';
import { normalizeMonetizationConfig } from './monetization.ts';

export function validatePackageName(pkg: string): { valid: boolean; error?: string } {
  const trimmed = (pkg || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Package Name مطلوب (مثال: com.appbuilder.myapp).' };
  }
  const regex = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
  if (!regex.test(trimmed)) {
    return {
      valid: false,
      error: 'يجب أن يتكون Package Name من مقطعين أو أكثر بأحرف صغيرة (مثال: com.appbuilder.demo).',
    };
  }
  if (trimmed.length > 100) {
    return { valid: false, error: 'Package Name طويل جداً.' };
  }
  return { valid: true };
}

export function validateVersionName(version: string): boolean {
  return /^\d+\.\d+(\.\d+)?$/.test((version || '').trim());
}

export function sanitizeExternalUrl(url: string | undefined | null): string {
  if (!url) return '#';
  const trimmed = url.trim();
  if (!trimmed) return '#';
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '#';
  }
  return '#';
}

export function sanitizeProjectFilePath(rawPath: string): string | null {
  if (!rawPath || typeof rawPath !== 'string') return null;
  if (rawPath.includes('\0')) return null;
  const normalized = rawPath.replace(/\\/g, '/').trim().replace(/^\/+/, '');
  if (!normalized || normalized.endsWith('/')) return null;
  const segments = normalized.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..')) return null;
  return segments.join('/');
}

export function detectStackFromFiles(files: ProjectFile[]): ProjectStack {
  const paths = files.map((f) => f.path.toLowerCase());
  if (paths.some((p) => p === 'pubspec.yaml' || p.endsWith('.dart'))) return 'flutter';
  if (paths.some((p) => p.endsWith('.kt') || p.endsWith('.kts'))) return 'kotlin';
  if (paths.some((p) => p.startsWith('www/') || p === 'index.html')) return 'web';
  if (paths.some((p) => p.endsWith('.java'))) return 'java';
  return 'web';
}

export function searchProjectFiles(
  files: ProjectFile[],
  query: string,
): Array<{ path: string; line: number; snippet: string }> {
  const needle = (query || '').trim().toLowerCase();
  if (!needle) return [];
  const results: Array<{ path: string; line: number; snippet: string }> = [];
  for (const file of files) {
    const lines = file.content.split('\n');
    for (let idx = 0; idx < lines.length; idx++) {
      if (lines[idx].toLowerCase().includes(needle)) {
        results.push({
          path: file.path,
          line: idx + 1,
          snippet: lines[idx].trim().slice(0, 140),
        });
        if (results.length >= 120) return results;
      }
    }
  }
  return results;
}

export function lintProjectFileStatic(file: ProjectFile): BuildDiagnostic[] {
  const diagnostics: BuildDiagnostic[] = [];
  const p = file.path.toLowerCase();
  const content = file.content || '';

  if (p.endsWith('.json')) {
    try {
      JSON.parse(content);
    } catch (err) {
      diagnostics.push({
        file: file.path,
        line: 1,
        severity: 'error',
        message: err instanceof Error ? err.message : 'Invalid JSON syntax',
        messageAr: 'خطأ في بنية ملف JSON — تحقق من الفواصل والأقواس.',
      });
    }
    return diagnostics;
  }

  if (
    p.endsWith('.java') ||
    p.endsWith('.kt') ||
    p.endsWith('.dart') ||
    p.endsWith('.js') ||
    p.endsWith('.css') ||
    p.endsWith('.gradle')
  ) {
    let depth = 0;
    let firstUnclosedLine = 1;
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i].replace(/\/\/.*$/, '');
      let inStr: string | null = null;
      for (let c = 0; c < lineText.length; c++) {
        const ch = lineText[c];
        const prev = c > 0 ? lineText[c - 1] : '';
        if (inStr) {
          if (ch === inStr && prev !== '\\') inStr = null;
          continue;
        }
        if (ch === '"' || ch === "'") {
          inStr = ch;
          continue;
        }
        if (ch === '{') {
          if (depth === 0) firstUnclosedLine = i + 1;
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth < 0) {
            diagnostics.push({
              file: file.path,
              line: i + 1,
              column: c + 1,
              severity: 'error',
              message: 'Unexpected closing brace "}"',
              messageAr: 'قوس إغلاق "}" زائد في هذا السطر.',
            });
            return diagnostics;
          }
        }
      }
    }
    if (depth > 0) {
      diagnostics.push({
        file: file.path,
        line: firstUnclosedLine,
        severity: 'error',
        message: `Unclosed "{" brace (${depth} remaining)`,
        messageAr: `قوس فتح "{" غير مغلق (المتبقي ${depth}).`,
      });
    }
  }

  if (p.endsWith('.xml')) {
    const trimmed = content.trim();
    if (trimmed && !trimmed.startsWith('<')) {
      diagnostics.push({
        file: file.path,
        line: 1,
        severity: 'error',
        message: 'XML document must start with "<"',
        messageAr: 'ملف XML يجب أن يبدأ بوسم "<" صحيح.',
      });
    }
  }

  return diagnostics;
}

export function parseGradleDependencies(gradleText: string): string[] {
  const deps: string[] = [];
  const regex = /(?:implementation|api)\s*\(?\s*["']([^"']+)["']\s*\)?/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(gradleText)) !== null) {
    if (!deps.includes(match[1])) deps.push(match[1]);
  }
  return deps;
}

export function injectGradleDependency(gradleText: string, artifactSpec: string): string {
  const clean = artifactSpec.trim();
  if (!clean) return gradleText;
  const existing = parseGradleDependencies(gradleText);
  if (existing.includes(clean)) return gradleText;
  const line = `  implementation "${clean}"`;
  if (/dependencies\s*\{/.test(gradleText)) {
    return gradleText.replace(/dependencies\s*\{/, `dependencies {\n${line}`);
  }
  return `${gradleText.trimEnd()}\n\ndependencies {\n${line}\n}\n`;
}

export function removeGradleDependency(gradleText: string, artifactSpec: string): string {
  const escaped = artifactSpec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lineRegex = new RegExp(`^.*(?:implementation|api)\\s*\\(?\\s*["']${escaped}["']\\s*\\)?.*\\r?\\n?`, 'gm');
  return gradleText.replace(lineRegex, '');
}

export function parsePubspecDependencies(pubspecText: string): string[] {
  const deps: string[] = [];
  const lines = pubspecText.split('\n');
  let inDeps = false;
  for (const line of lines) {
    if (/^dependencies:\s*$/.test(line)) {
      inDeps = true;
      continue;
    }
    if (inDeps && /^\S/.test(line) && line.trim() !== '') inDeps = false;
    if (inDeps) {
      const m = line.match(/^\s{2}([a-zA-Z0-9_]+):\s*(\^?[0-9][^\s#]*)/);
      if (m && m[1] !== 'flutter') deps.push(`${m[1]}: ${m[2]}`);
    }
  }
  return deps;
}

export function injectPubspecDependency(pubspecText: string, depSpec: string): string {
  const parts = depSpec.split(':').map((s) => s.trim());
  if (parts.length < 2) return pubspecText;
  const [name, version] = parts;
  if (pubspecText.includes(`${name}:`)) return pubspecText;
  if (/dependencies:\s*\n\s+flutter:\s*\n\s+sdk:\s*flutter/.test(pubspecText)) {
    return pubspecText.replace(
      /(dependencies:\s*\n\s+flutter:\s*\n\s+sdk:\s*flutter)/,
      `$1\n  ${name}: ${version}`,
    );
  }
  return `${pubspecText.trimEnd()}\n  ${name}: ${version}\n`;
}

export function removePubspecDependency(pubspecText: string, depSpec: string): string {
  const name = depSpec.split(':')[0].trim();
  const lineRegex = new RegExp(`^\\s{2}${name}:.*\\r?\\n?`, 'gm');
  return pubspecText.replace(lineRegex, '');
}

export function normalizeIdeMetadata(
  raw: Partial<IdeProjectMetadata> | null | undefined,
  stack: ProjectStack,
): IdeProjectMetadata {
  const defaultEntry =
    stack === 'flutter'
      ? 'lib/main.dart'
      : stack === 'web'
        ? 'www/index.html'
        : stack === 'java'
          ? 'app/src/main/java/MainActivity.java'
          : 'app/src/main/java/MainActivity.kt';
  const rawIcon = typeof raw?.appIcon === 'string' ? raw.appIcon.trim() : '';
  const isUploadedIcon = /^\/?(?:api\/)?uploads\/[a-zA-Z0-9_-]+\.(png|jpg|jpeg|jfif|webp|gif|bmp|tiff|tif|avif|heic|heif|svg|ico)(\?.*|#.*)?$/i.test(rawIcon);
  const appIcon =
    isUploadedIcon
      ? rawIcon.startsWith('/') ? rawIcon : `/${rawIcon}`
      : /^https?:\/\//i.test(rawIcon) || rawIcon.startsWith('data:image/')
        ? rawIcon
        : undefined;
  const rawThumb = typeof raw?.appIconThumb === 'string' ? raw.appIconThumb.trim() : '';
  const isUploadedThumb = /^\/?(?:api\/)?uploads\/[a-zA-Z0-9_-]+\.(png|jpg|jpeg|jfif|webp|gif|bmp|tiff|tif|avif|heic|heif|svg|ico)(\?.*|#.*)?$/i.test(rawThumb);
  const appIconThumb = isUploadedThumb
    ? rawThumb.startsWith('/') ? rawThumb : `/${rawThumb}`
    : undefined;

  const statusBarMode =
    raw?.statusBarMode === 'transparent' || raw?.statusBarMode === 'hidden' || raw?.statusBarMode === 'default'
      ? raw.statusBarMode
      : raw?.fullscreen
        ? 'hidden'
        : 'default';

  const orientationMode =
    raw?.orientationMode === 'landscape' || raw?.orientationMode === 'auto' || raw?.orientationMode === 'portrait'
      ? raw.orientationMode
      : 'portrait';

  const permissions = Array.isArray(raw?.permissions)
    ? raw!.permissions.filter((p) => typeof p === 'string')
    : ['android.permission.INTERNET', 'android.permission.POST_NOTIFICATIONS'];

  if (!permissions.includes('android.permission.INTERNET')) {
    permissions.unshift('android.permission.INTERNET');
  }

  const notificationPromptEnabled = raw?.notificationPromptEnabled !== false;
  if (notificationPromptEnabled && !permissions.includes('android.permission.POST_NOTIFICATIONS')) {
    permissions.push('android.permission.POST_NOTIFICATIONS');
  }

  const serverBaseUrlRaw = typeof raw?.serverBaseUrl === 'string' ? raw.serverBaseUrl.trim() : '';
  const serverBaseUrl = /^https?:\/\//i.test(serverBaseUrlRaw) ? serverBaseUrlRaw.replace(/\/+$/, '') : undefined;

  const rawSplashUrl = typeof raw?.splashMediaUrl === 'string' ? raw.splashMediaUrl.trim() : '';
  const isValidSplashUrl =
    /^\/?(?:api\/)?uploads\/[a-zA-Z0-9_-]+\.(png|jpg|jpeg|jfif|webp|gif|bmp|tiff|tif|avif|heic|heif|svg|ico|mp4|webm|mov|m4v)(\?.*|#.*)?$/i.test(rawSplashUrl) ||
    /^https?:\/\//i.test(rawSplashUrl) ||
    (/^data:(?:image|video)\/[a-z0-9.+-]+;base64,/i.test(rawSplashUrl) && rawSplashUrl.length <= 12_000_000);
  const splashMediaUrl = isValidSplashUrl ? rawSplashUrl : undefined;
  const splashMediaType: 'image' | 'video' | undefined = splashMediaUrl
    ? raw?.splashMediaType === 'video' ||
      /\.(mp4|webm|mov|m4v)(?:\?|$)/i.test(splashMediaUrl) ||
      splashMediaUrl.startsWith('data:video/')
      ? 'video'
      : 'image'
    : undefined;
  const rawDur = Number(raw?.splashDurationSec);
  const splashDurationSec = Number.isFinite(rawDur) ? Math.min(30, Math.max(1, Math.round(rawDur))) : 3;
  const splashEnabled = Boolean(raw?.splashEnabled && splashMediaUrl);
  const splashFrequency: 'always' | 'once' = raw?.splashFrequency === 'once' ? 'once' : 'always';

  const otaChangelog =
    typeof raw?.otaChangelog === 'string' ? raw.otaChangelog.trim().slice(0, 400) : undefined;
  const otaForceUpdate = Boolean(raw?.otaForceUpdate);

  const sanitizeIconRef = (val: unknown): string | undefined => {
    if (typeof val !== 'string') return undefined;
    const trimmed = val.trim();
    if (!trimmed) return undefined;
    const isUp = /^\/?(?:api\/)?uploads\/[a-zA-Z0-9_-]+\.(png|jpg|jpeg|jfif|webp|gif|bmp|tiff|tif|avif|heic|heif|svg|ico)(\?.*|#.*)?$/i.test(trimmed);
    if (isUp) return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return undefined;
  };
  const originalAppIcon = sanitizeIconRef(raw?.originalAppIcon);
  const originalAppIconThumb = sanitizeIconRef(raw?.originalAppIconThumb);
  const remoteIconUrl = sanitizeIconRef(raw?.remoteIconUrl);
  const remoteIconThumbUrl = sanitizeIconRef(raw?.remoteIconThumbUrl);
  const rawRemoteVer = Number(raw?.remoteIconVersion);
  const remoteIconVersion = Number.isFinite(rawRemoteVer) && rawRemoteVer >= 1 ? Math.floor(rawRemoteVer) : 1;
  const remoteIconUpdatedAt =
    typeof raw?.remoteIconUpdatedAt === 'string' && raw.remoteIconUpdatedAt.trim()
      ? raw.remoteIconUpdatedAt.trim().slice(0, 40)
      : undefined;
  const remoteIconHistory: RemoteIconHistoryEntry[] | undefined = Array.isArray(raw?.remoteIconHistory)
    ? raw.remoteIconHistory
        .map((entry): RemoteIconHistoryEntry | null => {
          if (!entry || typeof entry !== 'object') return null;
          const url = sanitizeIconRef((entry as RemoteIconHistoryEntry).url);
          if (!url) return null;
          const thumbUrl = sanitizeIconRef((entry as RemoteIconHistoryEntry).thumbUrl);
          const v = Number((entry as RemoteIconHistoryEntry).version);
          const updatedAt =
            typeof (entry as RemoteIconHistoryEntry).updatedAt === 'string'
              ? (entry as RemoteIconHistoryEntry).updatedAt.slice(0, 40)
              : new Date(0).toISOString();
          const label =
            typeof (entry as RemoteIconHistoryEntry).label === 'string'
              ? (entry as RemoteIconHistoryEntry).label!.trim().slice(0, 80)
              : undefined;
          return {
            version: Number.isFinite(v) && v >= 1 ? Math.floor(v) : 1,
            url,
            ...(thumbUrl ? { thumbUrl } : {}),
            ...(label ? { label } : {}),
            updatedAt,
          };
        })
        .filter((e): e is RemoteIconHistoryEntry => Boolean(e))
        .slice(0, 10)
    : undefined;

  return {
    minSdk: Number(raw?.minSdk) || 24,
    targetSdk: Number(raw?.targetSdk) || 34,
    compileSdk: Number(raw?.compileSdk) || 34,
    permissions,
    dependencies: Array.isArray(raw?.dependencies)
      ? raw!.dependencies.filter((d) => typeof d === 'string')
      : [],
    entryFile: raw?.entryFile || defaultEntry,
    ...(appIcon ? { appIcon } : {}),
    ...(appIconThumb ? { appIconThumb } : {}),
    ...(originalAppIcon ? { originalAppIcon } : {}),
    ...(originalAppIconThumb ? { originalAppIconThumb } : {}),
    ...(remoteIconUrl ? { remoteIconUrl } : {}),
    ...(remoteIconThumbUrl ? { remoteIconThumbUrl } : {}),
    ...(remoteIconUrl || raw?.remoteIconVersion ? { remoteIconVersion } : {}),
    ...(remoteIconUpdatedAt ? { remoteIconUpdatedAt } : {}),
    ...(remoteIconHistory && remoteIconHistory.length > 0 ? { remoteIconHistory } : {}),
    fullscreen: statusBarMode === 'hidden',
    statusBarMode,
    orientationMode,
    autoRotateOnVideo: raw?.autoRotateOnVideo !== false,
    videoScaleMode: raw?.videoScaleMode === 'fill' ? 'fill' : 'fit',
    notificationPromptEnabled,
    autoNotificationsEnabled: Boolean(raw?.autoNotificationsEnabled),
    hideScrollbar: raw?.hideScrollbar !== false,
    splashEnabled,
    ...(splashMediaUrl ? { splashMediaUrl } : {}),
    ...(splashMediaType ? { splashMediaType } : {}),
    splashDurationSec,
    splashFrequency,
    mediaControlsEnabled: raw?.mediaControlsEnabled !== false,
    offlineModeEnabled: Boolean(raw?.offlineModeEnabled),
    screenshotProtectionEnabled: Boolean(raw?.screenshotProtectionEnabled),
    screenshotProtectedPages:
      typeof raw?.screenshotProtectedPages === 'string'
        ? raw.screenshotProtectedPages
            .split(/[\n,]+/)
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 30)
            .join(', ')
            .slice(0, 600)
        : '',
    fileSharingEnabled: Boolean(raw?.fileSharingEnabled),
    linkHandlingEnabled: Boolean(raw?.linkHandlingEnabled),
    linkOpenMode:
      raw?.linkOpenMode === 'external' || raw?.linkOpenMode === 'ask' || raw?.linkOpenMode === 'in_app'
        ? raw.linkOpenMode
        : 'in_app',
    downloadManagerEnabled: Boolean(raw?.downloadManagerEnabled),
    ...(raw?.smartServices && typeof raw.smartServices === 'object'
      ? { smartServices: normalizeSmartServicesConfig(raw.smartServices) }
      : {}),
    ...(raw?.monetization && typeof raw.monetization === 'object'
      ? { monetization: normalizeMonetizationConfig(raw.monetization) }
      : {}),
    ...(typeof raw?.sourceWebsiteUrl === 'string' && raw.sourceWebsiteUrl.trim()
      ? { sourceWebsiteUrl: raw.sourceWebsiteUrl.trim().slice(0, 1000) }
      : {}),
    ...(typeof raw?.websiteSecurityScanId === 'string' && raw.websiteSecurityScanId.trim()
      ? { websiteSecurityScanId: raw.websiteSecurityScanId.trim().slice(0, 80) }
      : {}),
    ...(raw?.websiteSecurityStatus === 'approved' ||
    raw?.websiteSecurityStatus === 'warning' ||
    raw?.websiteSecurityStatus === 'suspended'
      ? { websiteSecurityStatus: raw.websiteSecurityStatus }
      : {}),
    ...(typeof raw?.websiteSecurityBlockReason === 'string' && raw.websiteSecurityBlockReason.trim()
      ? { websiteSecurityBlockReason: raw.websiteSecurityBlockReason.trim().slice(0, 800) }
      : {}),
    ...(typeof raw?.websiteSecurityLastCheckedAt === 'string' && raw.websiteSecurityLastCheckedAt.trim()
      ? { websiteSecurityLastCheckedAt: raw.websiteSecurityLastCheckedAt.trim().slice(0, 64) }
      : {}),
    ...(typeof raw?.websiteOwnershipStatus === 'string' && raw.websiteOwnershipStatus.trim()
      ? { websiteOwnershipStatus: raw.websiteOwnershipStatus.trim().slice(0, 60) }
      : {}),
    otaVersion: Math.max(1, Number(raw?.otaVersion) || 1),
    ...(Number.isFinite(Number(raw?.otaTimestampMs)) && Number(raw?.otaTimestampMs) > 0
      ? { otaTimestampMs: Math.round(Number(raw?.otaTimestampMs)) }
      : {}),
    ...(otaChangelog ? { otaChangelog } : {}),
    ...(otaForceUpdate ? { otaForceUpdate: true } : {}),
    ...(raw?.otaLastDeliveryLog ? { otaLastDeliveryLog: raw.otaLastDeliveryLog } : {}),
    identityVersion: Math.max(1, Number(raw?.identityVersion) || 1),
    ...(Number.isFinite(Number(raw?.lastNotifiedVersionCode)) && Number(raw?.lastNotifiedVersionCode) > 0
      ? { lastNotifiedVersionCode: Math.floor(Number(raw?.lastNotifiedVersionCode)) }
      : {}),
    ...(typeof raw?.lastOtaPublishedAt === 'string' ? { lastOtaPublishedAt: raw.lastOtaPublishedAt } : {}),
    ...(serverBaseUrl ? { serverBaseUrl } : {}),
  };
}

export function hasAppIdentityChanged(params: {
  prevName: string;
  nextName: string;
  prevIcon?: string;
  nextIcon?: string;
}): boolean {
  const nameChanged = (params.prevName || '').trim() !== (params.nextName || '').trim();
  const iconChanged = (params.prevIcon || '').trim() !== (params.nextIcon || '').trim();
  return nameChanged || iconChanged;
}

export function hasOtaPayloadChanged(params: {
  prevFiles: ProjectFile[];
  nextFiles: ProjectFile[];
  prevMeta: IdeProjectMetadata;
  nextMeta: IdeProjectMetadata;
}): boolean {
  const toSignature = (files: ProjectFile[]) =>
    files
      .filter((f) => f.path.startsWith('www/') || f.path.endsWith('.html') || f.path.endsWith('.css') || f.path.endsWith('.js'))
      .map((f) => `${f.path}:${f.content.length}:${f.content}`)
      .sort()
      .join('\n---\n');

  if (toSignature(params.prevFiles) !== toSignature(params.nextFiles)) {
    return true;
  }

  const keys: Array<keyof IdeProjectMetadata> = [
    'statusBarMode',
    'fullscreen',
    'orientationMode',
    'autoRotateOnVideo',
    'videoScaleMode',
    'notificationPromptEnabled',
    'hideScrollbar',
    'mediaControlsEnabled',
    'offlineModeEnabled',
    'downloadManagerEnabled',
    'splashEnabled',
    'splashMediaUrl',
    'splashMediaType',
    'splashDurationSec',
    'splashFrequency',
  ];

  return keys.some((k) => params.prevMeta[k] !== params.nextMeta[k]);
}

export function getStackBuildCapability(
  stack: ProjectStack,
  toolchain?: { javaAvailable: boolean; androidSdkPath: string | null; gradleBinary: string | null; flutterBinary: string | null },
): {
  canBuildApk: boolean;
  canBuildAab: boolean;
  mode: 'direct-sdk' | 'gradle' | 'flutter' | 'source-only';
  labelAr: string;
  labelEn: string;
  descriptionAr: string;
  descriptionEn: string;
} {
  const checking = !toolchain;
  const javaOk = checking ? true : toolchain.javaAvailable;
  const sdkOk = checking ? true : Boolean(toolchain.androidSdkPath);
  const gradleOk = checking ? true : Boolean(toolchain.gradleBinary);
  const flutterOk = checking ? false : Boolean(toolchain.flutterBinary);

  if (stack === 'web') {
    const ready = javaOk && sdkOk;
    return {
      canBuildApk: true,
      canBuildAab: true,
      mode: 'direct-sdk',
      labelAr: ready ? 'APK جاهز' : 'APK (تجهيز تلقائي)',
      labelEn: ready ? 'APK Ready' : 'APK (Auto Setup)',
      descriptionAr: ready
        ? 'بناء APK مباشر وموقّع عبر OpenJDK 17 و Android SDK 34'
        : 'سيتم تجهيز OpenJDK 17 و Android SDK 34 تلقائياً عند بدء البناء.',
      descriptionEn: ready
        ? 'Direct signed APK build via OpenJDK 17 & Android SDK 34'
        : 'OpenJDK 17 & Android SDK 34 will be prepared automatically when you start the build.',
    };
  }
  if (stack === 'java') {
    const ready = javaOk && sdkOk;
    return {
      canBuildApk: true,
      canBuildAab: true,
      mode: 'direct-sdk',
      labelAr: ready ? 'APK جاهز' : 'APK (تجهيز تلقائي)',
      labelEn: ready ? 'APK Ready' : 'APK (Auto Setup)',
      descriptionAr: ready
        ? 'بناء APK مباشر عبر OpenJDK 17 و Android SDK 34'
        : 'سيتم تجهيز OpenJDK 17 و Android SDK 34 تلقائياً عند بدء البناء.',
      descriptionEn: ready
        ? 'Direct APK build via OpenJDK 17 & Android SDK 34'
        : 'OpenJDK 17 & Android SDK 34 will be prepared automatically when you start the build.',
    };
  }
  if (stack === 'kotlin') {
    const ready = javaOk && sdkOk && gradleOk;
    return {
      canBuildApk: true,
      canBuildAab: true,
      mode: 'gradle',
      labelAr: ready ? 'APK/AAB جاهز' : 'APK/AAB (تجهيز تلقائي)',
      labelEn: ready ? 'APK/AAB Ready' : 'APK/AAB (Auto Setup)',
      descriptionAr: ready
        ? 'تجميع APK/AAB عبر Gradle 8.7 و Kotlin'
        : 'سيتم تجهيز OpenJDK 17 و Android SDK 34 و Gradle 8.7 تلقائياً عند بدء البناء.',
      descriptionEn: ready
        ? 'Gradle 8.7 Kotlin APK/AAB build ready'
        : 'OpenJDK 17, Android SDK 34 & Gradle 8.7 will be prepared automatically when you start the build.',
    };
  }
  // flutter
  const flutterReady = flutterOk && javaOk && sdkOk;
  return {
    canBuildApk: flutterReady,
    canBuildAab: flutterReady,
    mode: flutterReady ? 'flutter' : 'source-only',
    labelAr: flutterReady ? 'Flutter APK جاهز' : 'Source ZIP فقط',
    labelEn: flutterReady ? 'Flutter APK Ready' : 'Source ZIP Only',
    descriptionAr: flutterReady
      ? 'بناء Flutter APK/AAB جاهز'
      : 'تصدير كود Flutter (ZIP) فقط — Flutter SDK غير مثبت على الخادم',
    descriptionEn: flutterReady
      ? 'Flutter APK/AAB build ready'
      : 'Flutter Source ZIP export only — Flutter SDK not installed on server',
  };
}

export function classifyUpdateTargetDevices(params: {
  devices: Array<{
    deviceId: string;
    notificationsEnabled: boolean;
    installedVersionCode: number;
    installedIdentityVersion: number;
    otaVersion: number;
  }>;
  targetVersionCode: number;
  targetIdentityVersion: number;
  targetOtaVersion: number;
  identityChanged: boolean;
  forceUpdate?: boolean;
}): { targetedIds: string[]; skippedUpToDate: number; skippedNotificationsDisabled: number } {
  const targetedIds: string[] = [];
  let skippedUpToDate = 0;
  let skippedNotificationsDisabled = 0;

  for (const d of params.devices) {
    if (!d.notificationsEnabled) {
      skippedNotificationsDisabled++;
      continue;
    }
    const olderVersion = d.installedVersionCode < params.targetVersionCode;
    const olderIdentity = params.identityChanged && d.installedIdentityVersion < params.targetIdentityVersion;
    const olderOta = d.otaVersion < params.targetOtaVersion;
    if (params.forceUpdate || olderVersion || olderIdentity || olderOta) {
      targetedIds.push(d.deviceId);
    } else {
      skippedUpToDate++;
    }
  }
  return { targetedIds, skippedUpToDate, skippedNotificationsDisabled };
}

export function checkOtaRateLimit(params: {
  lastOtaPublishedAt?: string;
  nowMs?: number;
  cooldownMs?: number;
  forceUpdate?: boolean;
}): { allowed: boolean; retryAfterSec: number } {
  if (params.forceUpdate) return { allowed: true, retryAfterSec: 0 };
  if (!params.lastOtaPublishedAt) return { allowed: true, retryAfterSec: 0 };
  const lastMs = Date.parse(params.lastOtaPublishedAt);
  if (!Number.isFinite(lastMs)) return { allowed: true, retryAfterSec: 0 };
  const now = params.nowMs ?? Date.now();
  const cooldown = params.cooldownMs ?? 30_000;
  const elapsed = now - lastMs;
  if (elapsed >= cooldown) return { allowed: true, retryAfterSec: 0 };
  return { allowed: false, retryAfterSec: Math.ceil((cooldown - elapsed) / 1000) };
}

export function checkPlanQuota(params: {
  plan: Pick<SubscriptionPlan, 'maxProjects' | 'maxAiGenerations' | 'maxBuildsPerMonth' | 'allowAabExport'>;
  currentProjectsCount: number;
  aiCreditsUsed: number;
  buildsThisMonth: number;
  action: 'create_project' | 'ai_generate' | 'build_apk' | 'build_aab';
}): { allowed: boolean; reason?: string } {
  const { plan, currentProjectsCount, aiCreditsUsed, buildsThisMonth, action } = params;
  if (action === 'create_project' && currentProjectsCount >= plan.maxProjects) {
    return { allowed: false, reason: `وصلت إلى الحد الأقصى للمشاريع (${plan.maxProjects}) في باقتك الحالية.` };
  }
  if (action === 'ai_generate' && aiCreditsUsed >= plan.maxAiGenerations) {
    return { allowed: false, reason: `استنفدت رصيد الذكاء الاصطناعي (${plan.maxAiGenerations}) في باقتك الحالية.` };
  }
  if ((action === 'build_apk' || action === 'build_aab') && buildsThisMonth >= plan.maxBuildsPerMonth) {
    return { allowed: false, reason: `وصلت إلى الحد الشهري لعمليات البناء (${plan.maxBuildsPerMonth}).` };
  }
  if (action === 'build_aab' && !plan.allowAabExport) {
    return { allowed: false, reason: 'تصدير حزم Google Play (AAB) غير متاح في باقتك الحالية.' };
  }
  return { allowed: true };
}

export function isPreviewTelemetryEvent(params: {
  isPreview?: boolean;
  platform?: string;
  deviceId?: string;
}): boolean {
  if (params.isPreview === true) return true;
  const platform = String(params.platform || '').trim().toLowerCase();
  if (platform === 'preview' || platform === 'web_preview' || platform === 'browser_preview') {
    return true;
  }
  const deviceId = String(params.deviceId || '').trim().toLowerCase();
  if (deviceId.startsWith('preview_') || deviceId.startsWith('prev_')) {
    return true;
  }
  return false;
}

export function shouldSendAutoUpdateNotification(params: {
  isOfficialUpdate?: boolean;
  sendUpdateNotification?: boolean;
  versionCode: number;
  lastNotifiedVersionCode?: number;
}): boolean {
  if (!params.isOfficialUpdate) return false;
  if (params.sendUpdateNotification === false) return false;
  const targetVer = Math.max(1, Math.floor(Number(params.versionCode) || 1));
  const lastVer = Math.max(0, Math.floor(Number(params.lastNotifiedVersionCode) || 0));
  return targetVer > lastVer;
}

export function resolveUploadFileNameFromUrl(
  rawUrl: string | null | undefined,
  serverBaseUrl?: string | null,
): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let pathname = trimmed.split('#')[0].split('?')[0];
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (serverBaseUrl && /^https?:\/\//i.test(serverBaseUrl.trim())) {
        const base = new URL(serverBaseUrl.trim());
        if (parsed.origin.toLowerCase() !== base.origin.toLowerCase()) {
          return null;
        }
      } else {
        // Without a known serverBaseUrl, only accept same-platform upload URLs ending in /uploads/<safeName>
        if (!/^\/(?:api\/)?uploads\//i.test(parsed.pathname)) {
          return null;
        }
      }
      pathname = parsed.pathname;
    } catch {
      return null;
    }
  }

  const m = /^\/?(?:api\/)?uploads\/([a-zA-Z0-9_-]+\.(?:png|jpg|jpeg|jfif|webp|gif|bmp|tiff|tif|avif|heic|heif|svg|ico|mp4|webm|mov|m4v))$/i.exec(pathname);
  return m ? m[1] : null;
}

export function extractUploadFileNamesFromRefs(urls: Array<string | null | undefined>): string[] {
  const names = new Set<string>();
  const pattern = /\/(?:api\/)?uploads\/([a-zA-Z0-9_-]+\.(?:png|jpg|jpeg|jfif|webp|gif|bmp|tiff|tif|avif|heic|heif|svg|ico|mp4|webm|mov|m4v))/gi;
  for (const raw of urls) {
    if (!raw || typeof raw !== 'string') continue;
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(raw)) !== null) {
      if (m[1]) names.add(m[1]);
    }
  }
  return Array.from(names);
}

export function dedupeProjects<T extends { id: number; userId: number; packageName: string; updatedAt?: string | Date }>(
  list: T[]
): T[] {
  const byKey = new Map<string, T>();
  for (const item of list) {
    const pkg = String(item.packageName || '').trim().toLowerCase();
    const key = pkg ? `${item.userId}:${pkg}` : `id:${item.id}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, item);
      continue;
    }
    const existingTs = existing.updatedAt ? new Date(existing.updatedAt).getTime() : 0;
    const itemTs = item.updatedAt ? new Date(item.updatedAt).getTime() : 0;
    if (itemTs > existingTs || (itemTs === existingTs && item.id > existing.id)) {
      byKey.set(key, item);
    }
  }
  return Array.from(byKey.values()).sort((a, b) => {
    const tsA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
    const tsB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
    return tsB - tsA || b.id - a.id;
  });
}

