import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IdeProjectMetadata, ProjectStack } from '../src/types/app-builder.ts';
import { resolveUploadFileNameFromUrl } from '../src/utils/builder-logic.ts';
import {
  isValidImageFileSync,
  normalizeImageToPngBuffer,
  writeAndroidLauncherIcons,
} from './image-processor.ts';
import { extractSafeUploadNameFromAnyUrl, findDiskFileCaseInsensitive } from './media-store.ts';
import { buildDownloadServiceJavaSource } from './android-download-manager.ts';
import { buildMediaServiceJavaSource, writeMediaControlResources } from './android-media-controls.ts';
import {
  injectFlutterSmartServicesChannel,
  patchManifestForSmartServices,
  writeSmartServicesAndroidFiles,
} from './android-smart-services.ts';
import { hasAnySmartServiceEnabled } from '../src/utils/smart-services.ts';
import {
  hasActiveMonetization,
  injectFlutterAdsChannel,
  patchManifestForMonetization,
  writeMonetizationAndroidFiles,
} from './android-monetization.ts';

function escapeXml(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeJavaString(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '')
    .replace(/\n/g, '\\n');
}

export function isValidIconBuffer(buf: Buffer, ext: 'png' | 'webp'): boolean {
  if (buf.length < 24 || buf.length > 2_000_000) return false;
  if (ext === 'png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  return buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
}

export function patchApplicationManifestIconAttrs(
  manifestXml: string,
  opts: { hasLauncherIcon: boolean; hasRoundLauncherIcon: boolean },
): string {
  if (!opts.hasLauncherIcon && !opts.hasRoundLauncherIcon) return manifestXml;
  const appOpenMatch = /<application\b[^>]*>/i.exec(manifestXml);
  if (!appOpenMatch || appOpenMatch.index === undefined) return manifestXml;

  let appTag = appOpenMatch[0];
  const isSelfClosing = /\/>\s*$/.test(appTag);

  const upsertAttr = (tag: string, attrName: string, attrValue: string): string => {
    const attrRe = new RegExp(`\\b${attrName}\\s*=\\s*(?:"[^"]*"|'[^']*')`, 'i');
    if (attrRe.test(tag)) {
      return tag.replace(attrRe, `${attrName}="${attrValue}"`);
    }
    if (isSelfClosing) {
      return tag.replace(/\s*\/>$/, `\n      ${attrName}="${attrValue}" />`);
    }
    return tag.replace(/>$/, `\n      ${attrName}="${attrValue}">`);
  };

  if (opts.hasLauncherIcon) {
    appTag = upsertAttr(appTag, 'android:icon', '@mipmap/ic_launcher');
  }
  if (opts.hasRoundLauncherIcon) {
    appTag = upsertAttr(appTag, 'android:roundIcon', '@mipmap/ic_launcher_round');
  }

  return (
    manifestXml.slice(0, appOpenMatch.index) +
    appTag +
    manifestXml.slice(appOpenMatch.index + appOpenMatch[0].length)
  );
}

export function detectLauncherIconPresence(resDir: string): {
  hasLauncherIcon: boolean;
  hasRoundLauncherIcon: boolean;
} {
  const buckets = ['mipmap-mdpi', 'mipmap-hdpi', 'mipmap-xhdpi', 'mipmap-xxhdpi', 'mipmap-xxxhdpi'];
  const hasValidLegacy = (baseName: string): boolean =>
    buckets.some(
      (b) =>
        isValidImageFileSync(path.join(resDir, b, `${baseName}.png`), 'png') ||
        isValidImageFileSync(path.join(resDir, b, `${baseName}.webp`), 'webp'),
    );
  const hasAdaptive = (baseName: string): boolean => {
    const xmlPath = path.join(resDir, 'mipmap-anydpi-v26', `${baseName}.xml`);
    if (!fs.existsSync(xmlPath)) return false;
    try {
      return fs.statSync(xmlPath).size > 20;
    } catch {
      return false;
    }
  };
  return {
    hasLauncherIcon: hasAdaptive('ic_launcher') || hasValidLegacy('ic_launcher'),
    hasRoundLauncherIcon: hasAdaptive('ic_launcher_round') || hasValidLegacy('ic_launcher_round'),
  };
}

export function findFileRecursive(dir: string, predicate: (filePath: string) => boolean): string | null {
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

function collectXmlLayouts(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectXmlLayouts(full));
    } else if (entry.name.endsWith('.xml')) {
      out.push(full);
    }
  }
  return out;
}

function applyHiddenScrollbarsToLayouts(androidRoot: string): void {
  const resDir = path.join(androidRoot, 'app', 'src', 'main', 'res');
  if (!fs.existsSync(resDir)) return;
  const layoutDirs = fs
    .readdirSync(resDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith('layout'))
    .map((d) => path.join(resDir, d.name));

  for (const lDir of layoutDirs) {
    for (const xmlPath of collectXmlLayouts(lDir)) {
      let xml = fs.readFileSync(xmlPath, 'utf8');
      const updated = xml.replace(
        /<(ScrollView|HorizontalScrollView|ListView|WebView)\b([^>]*?)(\/?)>/g,
        (full, tag, attrs, selfClose) => {
          if (/android:scrollbars\s*=/.test(attrs)) {
            return full.replace(/android:scrollbars\s*=\s*"[^"]*"/, 'android:scrollbars="none"');
          }
          return `<${tag}${attrs} android:scrollbars="none"${selfClose}>`;
        },
      );
      if (updated !== xml) {
        fs.writeFileSync(xmlPath, updated, 'utf8');
      }
    }
  }
}

function resolveIconSourceSync(
  rawUrl: string | undefined | null,
  serverBaseUrl: string,
): { buffer: Buffer; extHint: string } | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const localCandidate =
    resolveUploadFileNameFromUrl(trimmed, serverBaseUrl) ||
    extractSafeUploadNameFromAnyUrl(trimmed);
  if (localCandidate) {
    const diskHit = findDiskFileCaseInsensitive(localCandidate);
    if (diskHit) {
      try {
        const buffer = fs.readFileSync(diskHit.filePath);
        if (buffer.length > 0) {
          const extHint = path.extname(diskHit.fileName).slice(1).toLowerCase() || 'img';
          return { buffer, extHint };
        }
      } catch {
        // fall through
      }
    }
  } else if (trimmed.startsWith('data:')) {
    const commaIdx = trimmed.indexOf(',');
    if (commaIdx > 5) {
      const header = trimmed.slice(5, commaIdx);
      const rawData = trimmed.slice(commaIdx + 1);
      const mimePart = header.split(';')[0]?.trim().toLowerCase() || '';
      const rawSub = mimePart.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'img';
      const extHint = rawSub === 'jpeg' ? 'jpg' : rawSub === 'svgxml' ? 'svg' : rawSub === 'tif' ? 'tiff' : rawSub;
      const buffer = /;base64/i.test(header)
        ? Buffer.from(rawData, 'base64')
        : Buffer.from(decodeURIComponent(rawData), 'utf8');
      if (buffer.length > 0) {
        return { buffer, extHint };
      }
    }
  }

  return null;
}

async function packageSplashMediaIntoResRaw(
  androidRoot: string,
  metadata: IdeProjectMetadata,
  resolvedSplashBuffer?: Buffer | null,
  resolvedSplashExtHint?: string,
): Promise<{ splashApplied: boolean; splashMediaType: 'image' | 'video' | null }> {
  if (!metadata.splashEnabled || !metadata.splashMediaUrl) {
    return { splashApplied: false, splashMediaType: null };
  }

  const rawUrl = metadata.splashMediaUrl.trim();
  let mediaBuffer: Buffer | null = null;
  let ext: 'png' | 'jpg' | 'webp' | 'mp4' | 'webm' | null = null;
  let inputExt = 'img';
  let mediaType: 'image' | 'video' = metadata.splashMediaType === 'video' ? 'video' : 'image';

  if (resolvedSplashBuffer && resolvedSplashBuffer.length > 0) {
    mediaBuffer = resolvedSplashBuffer;
    inputExt = (resolvedSplashExtHint || 'img').toLowerCase();
    if (inputExt === 'mp4' || inputExt === 'webm' || inputExt === 'mov' || inputExt === 'm4v') {
      ext = inputExt === 'webm' ? 'webm' : 'mp4';
      mediaType = 'video';
    } else {
      mediaType = 'image';
      ext = inputExt === 'jpg' || inputExt === 'jpeg' ? 'jpg' : inputExt === 'webp' ? 'webp' : 'png';
    }
  } else {
    const localFileName =
      resolveUploadFileNameFromUrl(rawUrl, metadata.serverBaseUrl) ||
      extractSafeUploadNameFromAnyUrl(rawUrl);
    if (localFileName) {
      const diskHit = findDiskFileCaseInsensitive(localFileName);
      if (diskHit) {
        mediaBuffer = fs.readFileSync(diskHit.filePath);
        inputExt = path.extname(diskHit.fileName).slice(1).toLowerCase() || 'img';
        if (inputExt === 'mp4' || inputExt === 'webm' || inputExt === 'mov' || inputExt === 'm4v') {
          ext = inputExt === 'webm' ? 'webm' : 'mp4';
          mediaType = 'video';
        } else {
          mediaType = 'image';
          ext = inputExt === 'jpg' || inputExt === 'jpeg' ? 'jpg' : inputExt === 'webp' ? 'webp' : 'png';
        }
      }
    } else if (rawUrl.startsWith('data:')) {
      const commaIdx = rawUrl.indexOf(',');
      if (commaIdx > 5) {
        const header = rawUrl.slice(5, commaIdx);
        const rawData = rawUrl.slice(commaIdx + 1);
        const mimePart = header.split(';')[0]?.trim().toLowerCase() || '';
        const isVid = mimePart.startsWith('video/');
        const sub = mimePart.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'img';
        inputExt = sub === 'jpeg' ? 'jpg' : sub === 'svgxml' ? 'svg' : sub === 'tif' ? 'tiff' : sub;
        mediaBuffer = /;base64/i.test(header)
          ? Buffer.from(rawData, 'base64')
          : Buffer.from(decodeURIComponent(rawData), 'utf8');
        if (isVid) {
          mediaType = 'video';
          ext = inputExt === 'webm' ? 'webm' : 'mp4';
        } else {
          mediaType = 'image';
          ext = inputExt === 'jpg' ? 'jpg' : inputExt === 'webp' ? 'webp' : 'png';
        }
      }
    }
  }

  if (!mediaBuffer || !ext || mediaBuffer.length === 0) {
    return { splashApplied: false, splashMediaType: null };
  }

  // Convert non-Android-native image formats (GIF/BMP/TIFF/AVIF/HEIC/SVG/ICO) into PNG via sharp+jimp so aapt2 always compiles res/raw cleanly even without CLI tools
  if (mediaType === 'image' && !['png', 'jpg', 'jpeg', 'webp'].includes(inputExt)) {
    try {
      const normalized = await normalizeImageToPngBuffer(mediaBuffer, inputExt, { maxDim: 1600 });
      if (normalized && normalized.buffer.length > 0) {
        mediaBuffer = normalized.buffer;
        ext = 'png';
      }
    } catch {
      // keep buffer as fallback
    }
  }

  const rawDir = path.join(androidRoot, 'app', 'src', 'main', 'res', 'raw');
  fs.mkdirSync(rawDir, { recursive: true });
  for (const existing of fs.readdirSync(rawDir)) {
    if (existing.startsWith('ab_splash.')) {
      fs.unlinkSync(path.join(rawDir, existing));
    }
  }
  fs.writeFileSync(path.join(rawDir, `ab_splash.${ext}`), mediaBuffer);
  return { splashApplied: true, splashMediaType: mediaType };
}

export async function applyAppIdentityAndRuntimeConfig(params: {
  androidRoot: string;
  stack: ProjectStack;
  appName: string;
  packageName: string;
  versionCode: number;
  versionName: string;
  metadata: IdeProjectMetadata;
  appId?: string;
  analyticsSecret?: string;
  resolvedIconBuffer?: Buffer | null;
  resolvedIconExtHint?: string;
  resolvedSplashBuffer?: Buffer | null;
  resolvedSplashExtHint?: string;
}): Promise<{
  iconApplied: boolean;
  iconFailureReason?: string;
  iconEngine?: string;
  runtimeInjected: boolean;
  splashApplied: boolean;
}> {
  const { androidRoot, stack, appName, packageName, versionCode, versionName, metadata } = params;
  const statusBarMode = metadata.statusBarMode || (metadata.fullscreen ? 'hidden' : 'default');
  const orientationMode = metadata.orientationMode || 'portrait';
  const autoRotateOnVideo = metadata.autoRotateOnVideo !== false;
  const videoScaleMode: 'fit' | 'fill' = metadata.videoScaleMode === 'fill' ? 'fill' : 'fit';
  const notificationPromptEnabled = metadata.notificationPromptEnabled !== false;
  const autoNotificationsEnabled = Boolean(metadata.autoNotificationsEnabled);
  const hideScrollbar = metadata.hideScrollbar !== false;
  const mediaControlsEnabled = metadata.mediaControlsEnabled !== false;
  const offlineModeEnabled = Boolean(metadata.offlineModeEnabled);
  const screenshotProtectionEnabled = Boolean(metadata.screenshotProtectionEnabled);
  const screenshotProtectedPages =
    typeof metadata.screenshotProtectedPages === 'string'
      ? metadata.screenshotProtectedPages.trim()
      : '';
  const fileSharingEnabled = Boolean(metadata.fileSharingEnabled);
  const linkHandlingEnabled = Boolean(metadata.linkHandlingEnabled);
  const linkOpenMode: 'in_app' | 'external' | 'ask' =
    metadata.linkOpenMode === 'external' || metadata.linkOpenMode === 'ask'
      ? metadata.linkOpenMode
      : 'in_app';
  const downloadManagerEnabled = Boolean(metadata.downloadManagerEnabled);
  const splashEnabled = Boolean(metadata.splashEnabled && metadata.splashMediaUrl);
  const splashFrequency: 'always' | 'once' = metadata.splashFrequency === 'once' ? 'once' : 'always';
  const splashDurationSec = Math.min(30, Math.max(1, Number(metadata.splashDurationSec) || 3));
  const serverBaseUrl = (metadata.serverBaseUrl || '').trim();
  const identityVersion = Math.max(1, Number(metadata.identityVersion) || 1);
  const otaVersion = Math.max(1, Number(metadata.otaVersion) || 1);
  const otaTimestampMs = Math.max(1, Number(metadata.otaTimestampMs) || Date.now());

  // 1. Update strings.xml app_name so launcher label always reflects latest name
  const stringsPath = path.join(androidRoot, 'app', 'src', 'main', 'res', 'values', 'strings.xml');
  if (fs.existsSync(stringsPath)) {
    let stringsXml = fs.readFileSync(stringsPath, 'utf8');
    if (/<string\s+name="app_name">[^<]*<\/string>/.test(stringsXml)) {
      stringsXml = stringsXml.replace(
        /<string\s+name="app_name">[^<]*<\/string>/,
        `<string name="app_name">${escapeXml(appName)}</string>`,
      );
      fs.writeFileSync(stringsPath, stringsXml, 'utf8');
    }
  }

  // 2. Apply app icon (pre-resolved buffer, /uploads/... case-insensitive, appIconThumb fallback, or data URL)
  let iconApplied = false;
  let iconFailureReason: string | undefined;
  let iconEngine: string | undefined;
  const hasAnyIconRef = Boolean(
    (params.resolvedIconBuffer && params.resolvedIconBuffer.length > 0) ||
    (metadata.appIcon && typeof metadata.appIcon === 'string' && metadata.appIcon.trim()) ||
    (metadata.appIconThumb && typeof metadata.appIconThumb === 'string' && metadata.appIconThumb.trim()),
  );

  if (hasAnyIconRef) {
    let iconBuf: Buffer | null = null;
    let iconExtHint = 'img';

    if (params.resolvedIconBuffer && params.resolvedIconBuffer.length > 0) {
      iconBuf = params.resolvedIconBuffer;
      iconExtHint = (params.resolvedIconExtHint || 'img').toLowerCase();
    } else {
      const fromPrimary = resolveIconSourceSync(metadata.appIcon, serverBaseUrl);
      const fromThumb = fromPrimary ? null : resolveIconSourceSync(metadata.appIconThumb, serverBaseUrl);
      const picked = fromPrimary || fromThumb;
      if (picked) {
        iconBuf = picked.buffer;
        iconExtHint = picked.extHint;
      }
    }

    if (iconBuf && iconBuf.length > 0) {
      const writeRes = await writeAndroidLauncherIcons(androidRoot, iconBuf, iconExtHint);
      iconEngine = writeRes.engine;
      if (writeRes.ok) {
        const resDir = path.join(androidRoot, 'app', 'src', 'main', 'res');
        const presence = detectLauncherIconPresence(resDir);
        iconApplied = presence.hasLauncherIcon;
        if (!iconApplied) {
          iconFailureReason = 'تم تحويل الأيقونة ولكن تعذر التحقق من ملفات mipmap-* الناتجة.';
        }
      } else {
        iconFailureReason =
          writeRes.reason || 'تعذر تحويل صورة الأيقونة إلى موارد Android mipmap-*.';
      }
    } else {
      iconFailureReason = 'تعذر قراءة ملف الأيقونة المرفوعة أو الصورة المصغرة من التخزين أو قاعدة البيانات.';
    }
  }

  // 3. Bundle custom splash image/video into res/raw/ab_splash.<ext> if present
  const splashRes = await packageSplashMediaIntoResRaw(
    androidRoot,
    metadata,
    params.resolvedSplashBuffer,
    params.resolvedSplashExtHint,
  );
  const effectiveSplashType = splashRes.splashMediaType || metadata.splashMediaType || 'image';

  // 4. Hide XML layout scrollbars when hideScrollbar is enabled
  if (hideScrollbar) {
    applyHiddenScrollbarsToLayouts(androidRoot);
  }

  // 5. Ensure AndroidManifest.xml exists and patch strictly inside <application>
  const effectivePermissions = new Set<string>(metadata.permissions || []);
  effectivePermissions.add('android.permission.INTERNET');
  effectivePermissions.add('android.permission.ACCESS_NETWORK_STATE');
  if (notificationPromptEnabled) {
    effectivePermissions.add('android.permission.POST_NOTIFICATIONS');
  }
  if (mediaControlsEnabled) {
    effectivePermissions.add('android.permission.FOREGROUND_SERVICE');
    effectivePermissions.add('android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK');
    effectivePermissions.add('android.permission.WAKE_LOCK');
  }
  if (downloadManagerEnabled) {
    effectivePermissions.add('android.permission.POST_NOTIFICATIONS');
    effectivePermissions.add('android.permission.FOREGROUND_SERVICE');
    effectivePermissions.add('android.permission.FOREGROUND_SERVICE_DATA_SYNC');
    effectivePermissions.add('android.permission.WAKE_LOCK');
  }

  const resDir = path.join(androidRoot, 'app', 'src', 'main', 'res');
  const manifestPath = path.join(androidRoot, 'app', 'src', 'main', 'AndroidManifest.xml');
  if (!fs.existsSync(manifestPath) && stack !== 'flutter') {
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(
      manifestPath,
      `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${packageName}">\n  <uses-permission android:name="android.permission.INTERNET" />\n  <application android:label="${escapeXml(appName)}" android:theme="@android:style/Theme.Material.NoActionBar">\n    <activity android:name=".MainActivity" android:exported="true">\n      <intent-filter>\n        <action android:name="android.intent.action.MAIN" />\n        <category android:name="android.intent.category.LAUNCHER" />\n      </intent-filter>\n    </activity>\n  </application>\n</manifest>\n`,
      'utf8',
    );
  }

  if (fs.existsSync(manifestPath)) {
    let manifest = fs.readFileSync(manifestPath, 'utf8');

    const permsToAdd: string[] = [];
    for (const perm of effectivePermissions) {
      if (/^android\.permission\.[A-Z0-9_]+$/.test(perm) && !manifest.includes(perm)) {
        permsToAdd.push(`  <uses-permission android:name="${perm}" />`);
      }
    }
    if (permsToAdd.length > 0) {
      manifest = manifest.replace(/(<manifest[^>]*>)/, `$1\n${permsToAdd.join('\n')}`);
    }

    const iconPresence = detectLauncherIconPresence(resDir);
    if (iconApplied || iconPresence.hasLauncherIcon || iconPresence.hasRoundLauncherIcon) {
      manifest = patchApplicationManifestIconAttrs(manifest, {
        hasLauncherIcon: iconPresence.hasLauncherIcon,
        hasRoundLauncherIcon: iconPresence.hasRoundLauncherIcon,
      });
    }

    if (!/android:usesCleartextTraffic\s*=/.test(manifest)) {
      manifest = manifest.replace(/<application\b/, `<application\n      android:usesCleartextTraffic="true"`);
    }

    if (manifest.includes('android:label="') && !manifest.includes('android:label="@string/app_name"')) {
      manifest = manifest.replace(/android:label="[^"]*"/, `android:label="${escapeXml(appName)}"`);
    }

    if (statusBarMode === 'hidden') {
      manifest = manifest.replace(
        /@android:style\/Theme\.Material\.NoActionBar(?!\.Fullscreen)/g,
        '@android:style/Theme.Material.NoActionBar.Fullscreen',
      );
    }

    const manifestOrientation =
      orientationMode === 'landscape'
        ? 'landscape'
        : orientationMode === 'auto'
          ? 'unspecified'
          : 'portrait';

    if (!/android:screenOrientation\s*=/.test(manifest)) {
      manifest = manifest.replace(
        /<activity\b/,
        `<activity\n        android:screenOrientation="${manifestOrientation}"`,
      );
    } else {
      manifest = manifest.replace(
        /android:screenOrientation\s*=\s*"[^"]*"/,
        `android:screenOrientation="${manifestOrientation}"`,
      );
    }

    if (!/android:configChanges\s*=/.test(manifest)) {
      manifest = manifest.replace(
        /<activity\b/,
        `<activity\n        android:configChanges="orientation|screenSize|screenLayout|keyboardHidden|smallestScreenSize"`,
      );
    }

    if (mediaControlsEnabled && stack !== 'flutter' && !manifest.includes('AppBuilderMediaService')) {
      manifest = manifest.replace(
        /<\/application>/,
        `    <service\n        android:name=".AppBuilderMediaService"\n        android:exported="false"\n        android:foregroundServiceType="mediaPlayback" />\n  </application>`,
      );
    }

    if (autoNotificationsEnabled && stack !== 'flutter' && !manifest.includes('AppBuilderScheduledAlertReceiver')) {
      manifest = manifest.replace(
        /<\/application>/,
        `    <receiver\n        android:name=".AppBuilderScheduledAlertReceiver"\n        android:exported="false" />\n  </application>`,
      );
    }

    if ((fileSharingEnabled || downloadManagerEnabled) && stack !== 'flutter' && !manifest.includes('AppBuilderShareProvider')) {
      manifest = manifest.replace(
        /<\/application>/,
        `    <provider\n        android:name=".AppBuilderShareProvider"\n        android:authorities="${escapeXml(packageName)}.abshareprovider"\n        android:exported="false"\n        android:grantUriPermissions="true" />\n  </application>`,
      );
    }

    if (downloadManagerEnabled && stack !== 'flutter' && !manifest.includes('WRITE_EXTERNAL_STORAGE')) {
      manifest = manifest.replace(
        /(<manifest[^>]*>)/,
        `$1\n  <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />`,
      );
    }

    if (downloadManagerEnabled && stack !== 'flutter' && !manifest.includes('AppBuilderDownloadService')) {
      manifest = manifest.replace(
        /<\/application>/,
        `    <service\n        android:name=".AppBuilderDownloadService"\n        android:exported="false"\n        android:foregroundServiceType="dataSync" />\n  </application>`,
      );
    }

    if (linkHandlingEnabled && stack !== 'flutter' && !manifest.includes('<queries>')) {
      const queriesBlock = `  <queries>\n    <intent>\n      <action android:name="android.intent.action.VIEW" />\n      <data android:scheme="https" />\n    </intent>\n    <intent>\n      <action android:name="android.intent.action.VIEW" />\n      <data android:scheme="http" />\n    </intent>\n    <intent>\n      <action android:name="android.intent.action.VIEW" />\n      <data android:scheme="tg" />\n    </intent>\n    <intent>\n      <action android:name="android.intent.action.VIEW" />\n      <data android:scheme="fb" />\n    </intent>\n    <intent>\n      <action android:name="android.intent.action.VIEW" />\n      <data android:scheme="instagram" />\n    </intent>\n    <intent>\n      <action android:name="android.intent.action.VIEW" />\n      <data android:scheme="vnd.youtube" />\n    </intent>\n    <intent>\n      <action android:name="android.intent.action.VIEW" />\n      <data android:scheme="whatsapp" />\n    </intent>\n    <package android:name="com.facebook.katana" />\n    <package android:name="com.instagram.android" />\n    <package android:name="org.telegram.messenger" />\n    <package android:name="com.google.android.youtube" />\n    <package android:name="com.whatsapp" />\n  </queries>\n`;
      manifest = manifest.replace(/(<manifest[^>]*>)/, `$1\n${queriesBlock}`);
    }

    manifest = patchManifestForSmartServices(manifest, packageName, metadata.smartServices);
    manifest = patchManifestForMonetization(manifest, metadata.monetization);

    fs.writeFileSync(manifestPath, manifest, 'utf8');
  }

  // Inject Smart Services native Android files into Flutter's android/ module ONLY when enabled
  if (stack === 'flutter') {
    if (hasAnySmartServiceEnabled(metadata.smartServices)) {
      writeSmartServicesAndroidFiles({
        androidRoot,
        packageName,
        appName,
        config: metadata.smartServices,
      });
      injectFlutterSmartServicesChannel(androidRoot, packageName);
    }
    if (hasActiveMonetization(metadata.monetization)) {
      writeMonetizationAndroidFiles({
        androidRoot,
        packageName,
        config: metadata.monetization,
      });
      injectFlutterAdsChannel(androidRoot, packageName, metadata.monetization);
    }
    return {
      iconApplied,
      iconFailureReason,
      runtimeInjected: false,
      splashApplied: splashRes.splashApplied,
    };
  }

  // 6. Write AppBuilderMediaService.java & AppBuilderRuntime.java alongside MainActivity
  const pkgDir = path.join(androidRoot, 'app', 'src', 'main', 'java', ...packageName.split('.'));
  fs.mkdirSync(pkgDir, { recursive: true });

  if (mediaControlsEnabled) {
    writeMediaControlResources(path.join(androidRoot, 'app', 'src', 'main', 'res'));
    const mediaServiceJavaPath = path.join(pkgDir, 'AppBuilderMediaService.java');
    fs.writeFileSync(mediaServiceJavaPath, buildMediaServiceJavaSource({ packageName, appName }), 'utf8');
  }

  if (autoNotificationsEnabled) {
    fs.writeFileSync(
      path.join(pkgDir, 'AppBuilderScheduledAlertReceiver.java'),
      buildScheduledAlertReceiverJavaSource({ packageName, appName }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(pkgDir, 'AppBuilderScheduledAlerts.java'),
      buildScheduledAlertsJavaSource({ packageName, appName }),
      'utf8',
    );
  }

  if (fileSharingEnabled || downloadManagerEnabled) {
    fs.writeFileSync(
      path.join(pkgDir, 'AppBuilderShareProvider.java'),
      buildShareProviderJavaSource({ packageName }),
      'utf8',
    );
  }

  if (downloadManagerEnabled) {
    fs.writeFileSync(
      path.join(pkgDir, 'AppBuilderDownloadService.java'),
      buildDownloadServiceJavaSource({ packageName, appName }),
      'utf8',
    );
  }

  const smartRes = writeSmartServicesAndroidFiles({
    androidRoot,
    packageName,
    appName,
    config: metadata.smartServices,
  });

  const adsRes = writeMonetizationAndroidFiles({
    androidRoot,
    packageName,
    config: metadata.monetization,
  });

  const runtimeJavaPath = path.join(pkgDir, 'AppBuilderRuntime.java');
  const runtimeSource = buildRuntimeJavaSource({
    packageName,
    appName,
    serverBaseUrl,
    versionName,
    versionCode,
    identityVersion,
    otaVersion,
    otaTimestampMs,
    statusBarMode,
    orientationMode,
    autoRotateOnVideo,
    videoScaleMode,
    notificationPromptEnabled,
    autoNotificationsEnabled,
    hideScrollbar,
    mediaControlsEnabled,
    offlineModeEnabled,
    screenshotProtectionEnabled,
    screenshotProtectedPages,
    fileSharingEnabled,
    linkHandlingEnabled,
    linkOpenMode,
    downloadManagerEnabled,
    splashEnabled: splashEnabled && splashRes.splashApplied,
    splashFrequency,
    splashMediaType: effectiveSplashType,
    splashDurationMs: splashDurationSec * 1000,
    declaredPermissions: Array.from(effectivePermissions),
    appId: params.appId || `ab_${packageName}`,
    analyticsSecret: params.analyticsSecret || '',
    remoteIconVersion:
      typeof metadata.remoteIconVersion === 'number' && Number.isFinite(metadata.remoteIconVersion)
        ? Math.max(1, Math.round(metadata.remoteIconVersion))
        : 1,
    remoteIconUrl: typeof metadata.remoteIconUrl === 'string' ? metadata.remoteIconUrl.trim() : '',
    websiteSecurityBlocked: metadata.websiteSecurityStatus === 'suspended',
    websiteSecurityBlockReason:
      typeof metadata.websiteSecurityBlockReason === 'string'
        ? metadata.websiteSecurityBlockReason.trim()
        : '',
    smartServicesEnabled: smartRes.injected,
    smartPrayerShowButton: Boolean(
      metadata.smartServices?.prayerTimes?.enabled &&
        metadata.smartServices?.prayerTimes?.showInAppScheduleButton,
    ),
    monetizationEnabled: adsRes.injected,
  });
  fs.writeFileSync(runtimeJavaPath, runtimeSource, 'utf8');

  // 7. Wire MainActivity.java or MainActivity.kt cleanly
  const mainActivity = findFileRecursive(
    path.join(androidRoot, 'app', 'src', 'main', 'java'),
    (p) => p.endsWith('MainActivity.java') || p.endsWith('MainActivity.kt'),
  );
  let runtimeInjected = false;
  if (mainActivity && fs.existsSync(mainActivity)) {
    let code = fs.readFileSync(mainActivity, 'utf8');
    let modified = false;
    if (!code.includes('AppBuilderRuntime.attach')) {
      if (mainActivity.endsWith('.java')) {
        const hasWebViewField = /\bWebView\s+([a-zA-Z0-9_]+)\s*;/.exec(code);
        const hasWebViewLocal = /\bWebView\s+([a-zA-Z0-9_]+)\s*=/.exec(code);
        const webVar = hasWebViewField?.[1] || hasWebViewLocal?.[1];

        if (webVar && /setContentView\(\s*[a-zA-Z0-9_]+\s*\);/.test(code)) {
          code = code.replace(
            /(setContentView\(\s*[a-zA-Z0-9_]+\s*\);)/,
            `$1\n    AppBuilderRuntime.attachWebView(this, ${webVar});`,
          );
          runtimeInjected = true;
          modified = true;
        } else if (/setContentView\([^)]+\);/.test(code)) {
          code = code.replace(
            /(setContentView\([^)]+\);)/,
            `$1\n    AppBuilderRuntime.attach(this);`,
          );
          runtimeInjected = true;
          modified = true;
        }
      } else if (mainActivity.endsWith('.kt')) {
        if (/setContentView\([^)]+\)/.test(code)) {
          code = code.replace(
            /(setContentView\([^)]+\))/,
            `$1\n    AppBuilderRuntime.attach(this)`,
          );
          runtimeInjected = true;
          modified = true;
        }
      }
    } else {
      runtimeInjected = true;
    }

    // Wire onActivityResult forwarding for Android Photo Picker / file chooser
    if (!code.includes('AppBuilderRuntime.handleActivityResult')) {
      if (mainActivity.endsWith('.java')) {
        const existingResultRe = /(protected\s+void\s+onActivityResult\s*\([^)]*\)\s*\{)/;
        if (existingResultRe.test(code)) {
          code = code.replace(
            existingResultRe,
            `$1\n    if (AppBuilderRuntime.handleActivityResult(this, requestCode, resultCode, data)) return;`,
          );
          modified = true;
        } else {
          const lastBrace = code.lastIndexOf('}');
          if (lastBrace !== -1) {
            const methodBlock = `\n  @Override\n  protected void onActivityResult(int requestCode, int resultCode, android.content.Intent data) {\n    if (AppBuilderRuntime.handleActivityResult(this, requestCode, resultCode, data)) return;\n    super.onActivityResult(requestCode, resultCode, data);\n  }\n`;
            code = code.slice(0, lastBrace) + methodBlock + code.slice(lastBrace);
            modified = true;
          }
        }
      } else if (mainActivity.endsWith('.kt')) {
        const existingKtRe = /(override\s+fun\s+onActivityResult\s*\([^)]*\)\s*\{)/;
        if (existingKtRe.test(code)) {
          code = code.replace(
            existingKtRe,
            `$1\n    if (AppBuilderRuntime.handleActivityResult(this, requestCode, resultCode, data)) return`,
          );
          modified = true;
        } else {
          const lastBrace = code.lastIndexOf('}');
          if (lastBrace !== -1) {
            const methodBlock = `\n  override fun onActivityResult(requestCode: Int, resultCode: Int, data: android.content.Intent?) {\n    if (AppBuilderRuntime.handleActivityResult(this, requestCode, resultCode, data)) return\n    super.onActivityResult(requestCode, resultCode, data)\n  }\n`;
            code = code.slice(0, lastBrace) + methodBlock + code.slice(lastBrace);
            modified = true;
          }
        }
      }
    }

    // Wire onWindowFocusChanged so bottom navigation bar re-hides automatically whenever app regains focus
    if (!code.includes('AppBuilderRuntime.onWindowFocusChanged')) {
      if (mainActivity.endsWith('.java')) {
        const existingFocusRe = /(public\s+void\s+onWindowFocusChanged\s*\(\s*boolean\s+([a-zA-Z0-9_]+)\s*\)\s*\{)/;
        if (existingFocusRe.test(code)) {
          code = code.replace(
            existingFocusRe,
            `$1\n    AppBuilderRuntime.onWindowFocusChanged(this, $2);`,
          );
          modified = true;
        } else {
          const lastBrace = code.lastIndexOf('}');
          if (lastBrace !== -1) {
            const methodBlock = `\n  @Override\n  public void onWindowFocusChanged(boolean hasFocus) {\n    super.onWindowFocusChanged(hasFocus);\n    AppBuilderRuntime.onWindowFocusChanged(this, hasFocus);\n  }\n`;
            code = code.slice(0, lastBrace) + methodBlock + code.slice(lastBrace);
            modified = true;
          }
        }
      } else if (mainActivity.endsWith('.kt')) {
        const existingFocusKtRe = /(override\s+fun\s+onWindowFocusChanged\s*\(\s*([a-zA-Z0-9_]+)\s*:\s*Boolean\s*\)\s*\{)/;
        if (existingFocusKtRe.test(code)) {
          code = code.replace(
            existingFocusKtRe,
            `$1\n    AppBuilderRuntime.onWindowFocusChanged(this, $2)`,
          );
          modified = true;
        } else {
          const lastBrace = code.lastIndexOf('}');
          if (lastBrace !== -1) {
            const methodBlock = `\n  override fun onWindowFocusChanged(hasFocus: Boolean) {\n    super.onWindowFocusChanged(hasFocus)\n    AppBuilderRuntime.onWindowFocusChanged(this, hasFocus)\n  }\n`;
            code = code.slice(0, lastBrace) + methodBlock + code.slice(lastBrace);
            modified = true;
          }
        }
      }
    }

    if (modified) {
      fs.writeFileSync(mainActivity, code, 'utf8');
    }
  }

  return {
    iconApplied,
    iconFailureReason,
    iconEngine,
    runtimeInjected,
    splashApplied: splashRes.splashApplied,
  };
}


function buildScheduledAlertReceiverJavaSource(opts: { packageName: string; appName: string }): string {
  const pkg = opts.packageName;
  const appName = escapeJavaString(opts.appName);
  return `package ${pkg};

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

public final class AppBuilderScheduledAlertReceiver extends BroadcastReceiver {
  public static final String CHANNEL_ID = "appbuilder_scheduled_alerts";
  public static final String EXTRA_ID = "ab_alert_id";
  public static final String EXTRA_TITLE = "ab_alert_title";
  public static final String EXTRA_BODY = "ab_alert_body";
  public static final String EXTRA_SOURCE = "ab_alert_source";
  public static final String EXTRA_REPEAT_MS = "ab_alert_repeat_ms";

  public static void ensureChannel(Context ctx) {
    if (ctx == null || Build.VERSION.SDK_INT < 26) return;
    try {
      NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) {
        NotificationChannel ch = new NotificationChannel(
          CHANNEL_ID,
          "إشعارات تلقائية ومجدولة",
          NotificationManager.IMPORTANCE_HIGH
        );
        ch.setDescription("تنبيهات تلقائية ومجدولة داخل التطبيق");
        ch.enableVibration(true);
        nm.createNotificationChannel(ch);
      }
    } catch (Throwable ignored) {}
  }

  @Override
  public void onReceive(Context context, Intent intent) {
    if (context == null || intent == null) return;
    try {
      ensureChannel(context);

      int alertId = intent.getIntExtra(EXTRA_ID, 2001);
      String title = intent.getStringExtra(EXTRA_TITLE);
      String body = intent.getStringExtra(EXTRA_BODY);
      String source = intent.getStringExtra(EXTRA_SOURCE);
      long repeatMs = intent.getLongExtra(EXTRA_REPEAT_MS, 0L);

      if (title == null || title.trim().isEmpty()) title = "${appName}";
      if (body == null) body = "";

      boolean canNotify = true;
      if (Build.VERSION.SDK_INT >= 33) {
        canNotify = context.checkSelfPermission("android.permission.POST_NOTIFICATIONS")
          == PackageManager.PERMISSION_GRANTED;
      }

      if (canNotify) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
          Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
          PendingIntent pi = null;
          if (launch != null) {
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            if (source != null) launch.putExtra(EXTRA_SOURCE, source);
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) piFlags |= PendingIntent.FLAG_IMMUTABLE;
            pi = PendingIntent.getActivity(context, alertId, launch, piFlags);
          }

          int smallIcon = context.getApplicationInfo().icon;
          if (smallIcon == 0) smallIcon = android.R.drawable.ic_popup_reminder;

          Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(context, CHANNEL_ID)
            : new Notification.Builder(context);

          builder
            .setSmallIcon(smallIcon)
            .setContentTitle(title)
            .setContentText(body)
            .setAutoCancel(true);

          if (body.length() > 40) {
            builder.setStyle(new Notification.BigTextStyle().bigText(body));
          }
          if (pi != null) {
            builder.setContentIntent(pi);
          }
          if (Build.VERSION.SDK_INT < 26) {
            builder.setPriority(Notification.PRIORITY_HIGH);
          }

          nm.notify(alertId, builder.build());
        }
      }

      if (repeatMs >= 60_000L) {
        long nextTrigger = System.currentTimeMillis() + repeatMs;
        AppBuilderScheduledAlerts.scheduleAlert(context, alertId, nextTrigger, title, body, source, repeatMs);
      }
    } catch (SecurityException ignored) {
    } catch (Throwable ignored) {}
  }
}
`;
}

function buildScheduledAlertsJavaSource(opts: { packageName: string; appName: string }): string {
  const pkg = opts.packageName;
  const appName = escapeJavaString(opts.appName);
  return `package ${pkg};

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;

public final class AppBuilderScheduledAlerts {
  private static final String PREFS = "appbuilder_scheduled_alerts_prefs";
  private static final String KEY_IDS = "scheduled_alert_ids";

  private AppBuilderScheduledAlerts() {}

  public static void ensureChannel(Context ctx) {
    AppBuilderScheduledAlertReceiver.ensureChannel(ctx);
  }

  public static boolean scheduleAlert(
    Context ctx,
    int alertId,
    long triggerAtMs,
    String title,
    String body,
    String source,
    long repeatIntervalMs
  ) {
    if (ctx == null || triggerAtMs <= System.currentTimeMillis() - 1000L) return false;
    try {
      ensureChannel(ctx);
      AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
      if (am == null) return false;

      Intent intent = new Intent(ctx, AppBuilderScheduledAlertReceiver.class);
      intent.putExtra(AppBuilderScheduledAlertReceiver.EXTRA_ID, alertId);
      intent.putExtra(AppBuilderScheduledAlertReceiver.EXTRA_TITLE, title == null || title.trim().isEmpty() ? "${appName}" : title.trim());
      intent.putExtra(AppBuilderScheduledAlertReceiver.EXTRA_BODY, body == null ? "" : body.trim());
      intent.putExtra(AppBuilderScheduledAlertReceiver.EXTRA_SOURCE, source == null ? "generic" : source.trim());
      intent.putExtra(AppBuilderScheduledAlertReceiver.EXTRA_REPEAT_MS, Math.max(0L, repeatIntervalMs));

      int flags = PendingIntent.FLAG_UPDATE_CURRENT;
      if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
      PendingIntent pi = PendingIntent.getBroadcast(ctx, alertId, intent, flags);

      // Safe scheduling without requiring SCHEDULE_EXACT_ALARM special permission
      if (Build.VERSION.SDK_INT >= 23) {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
      } else {
        am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
      }
      trackId(ctx, alertId, true);
      return true;
    } catch (SecurityException ignored) {
      return false;
    } catch (Throwable ignored) {
      return false;
    }
  }

  public static boolean cancelAlert(Context ctx, int alertId) {
    if (ctx == null) return false;
    try {
      AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
      Intent intent = new Intent(ctx, AppBuilderScheduledAlertReceiver.class);
      int flags = PendingIntent.FLAG_NO_CREATE;
      if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
      PendingIntent pi = PendingIntent.getBroadcast(ctx, alertId, intent, flags);
      if (pi != null) {
        if (am != null) am.cancel(pi);
        pi.cancel();
      }
      trackId(ctx, alertId, false);
      return true;
    } catch (Throwable ignored) {
      return false;
    }
  }

  public static void cancelAllAlerts(Context ctx) {
    if (ctx == null) return;
    try {
      SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      String raw = sp.getString(KEY_IDS, "[]");
      JSONArray arr = new JSONArray(raw);
      for (int i = 0; i < arr.length(); i++) {
        cancelAlert(ctx, arr.optInt(i, -1));
      }
      sp.edit().putString(KEY_IDS, "[]").apply();
    } catch (Throwable ignored) {}
  }

  public static int scheduleBatchFromJson(Context ctx, String jsonArrayStr) {
    if (ctx == null || jsonArrayStr == null || jsonArrayStr.trim().isEmpty()) return 0;
    int scheduled = 0;
    try {
      JSONArray arr = new JSONArray(jsonArrayStr);
      for (int i = 0; i < arr.length(); i++) {
        JSONObject item = arr.optJSONObject(i);
        if (item == null) continue;
        int id = item.optInt("id", 3000 + i);
        long triggerAtMs = item.optLong("triggerAtMs", 0L);
        String title = item.optString("title", "${appName}");
        String body = item.optString("body", "");
        String source = item.optString("source", "generic");
        long repeatMs = item.optLong("repeatIntervalMs", 0L);
        if (scheduleAlert(ctx, id, triggerAtMs, title, body, source, repeatMs)) {
          scheduled++;
        }
      }
    } catch (Throwable ignored) {}
    return scheduled;
  }

  private static void trackId(Context ctx, int alertId, boolean add) {
    try {
      SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      JSONArray oldArr = new JSONArray(sp.getString(KEY_IDS, "[]"));
      JSONArray next = new JSONArray();
      boolean exists = false;
      for (int i = 0; i < oldArr.length(); i++) {
        int val = oldArr.optInt(i, -1);
        if (val == alertId) {
          exists = true;
          if (add) next.put(val);
        } else if (val >= 0) {
          next.put(val);
        }
      }
      if (add && !exists) next.put(alertId);
      sp.edit().putString(KEY_IDS, next.toString()).apply();
    } catch (Throwable ignored) {}
  }
}
`;
}

function buildShareProviderJavaSource(opts: { packageName: string }): string {
  const pkg = opts.packageName;
  return `package ${pkg};

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import java.io.File;
import java.io.FileNotFoundException;
import java.util.List;
import java.util.Locale;

public class AppBuilderShareProvider extends ContentProvider {
  public static final String AUTHORITY = "${escapeJavaString(pkg)}.abshareprovider";
  public static final String SHARE_DIR_NAME = "ab_share";
  public static final String DOWNLOADS_DIR_NAME = "ab_downloads";

  @Override
  public boolean onCreate() {
    return true;
  }

  private File resolveSafeFile(Uri uri) throws FileNotFoundException {
    Context ctx = getContext();
    if (ctx == null || uri == null) throw new FileNotFoundException("Invalid context");
    List<String> segments = uri.getPathSegments();
    File root;
    String name;
    if (segments != null && segments.size() == 2 && "d".equals(segments.get(0))) {
      root = new File(ctx.getFilesDir(), DOWNLOADS_DIR_NAME);
      name = segments.get(1);
    } else {
      root = new File(ctx.getCacheDir(), SHARE_DIR_NAME);
      name = uri.getLastPathSegment();
    }
    if (name == null || name.isEmpty() || name.contains("..") || name.contains("/") || name.contains("\\\\")) {
      throw new FileNotFoundException("Invalid file name");
    }
    try {
      if (!root.exists()) root.mkdirs();
      String rootCanonical = root.getCanonicalPath();
      File target = new File(root, name);
      String targetCanonical = target.getCanonicalPath();
      if (!targetCanonical.startsWith(rootCanonical + File.separator)) {
        throw new FileNotFoundException("Path traversal blocked");
      }
      if (!target.exists() || !target.isFile()) {
        throw new FileNotFoundException("Shared file missing");
      }
      return target;
    } catch (FileNotFoundException fnf) {
      throw fnf;
    } catch (Throwable t) {
      throw new FileNotFoundException("Share resolve error");
    }
  }

  @Override
  public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
    try {
      File f = resolveSafeFile(uri);
      String[] cols = projection != null && projection.length > 0
        ? projection
        : new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
      MatrixCursor cursor = new MatrixCursor(cols, 1);
      Object[] row = new Object[cols.length];
      for (int i = 0; i < cols.length; i++) {
        if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = f.getName();
        else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = f.length();
        else row[i] = null;
      }
      cursor.addRow(row);
      return cursor;
    } catch (Throwable ignored) {
      return null;
    }
  }

  @Override
  public String getType(Uri uri) {
    try {
      File f = resolveSafeFile(uri);
      String name = f.getName().toLowerCase(Locale.US);
      int dot = name.lastIndexOf('.');
      if (dot > 0 && dot < name.length() - 1) {
        String ext = name.substring(dot + 1);
        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        if (mime != null && !mime.isEmpty()) return mime;
        if ("webp".equals(ext)) return "image/webp";
        if ("svg".equals(ext)) return "image/svg+xml";
        if ("mp4".equals(ext) || "m4v".equals(ext)) return "video/mp4";
        if ("webm".equals(ext)) return "video/webm";
        if ("mov".equals(ext)) return "video/quicktime";
        if ("pdf".equals(ext)) return "application/pdf";
      }
    } catch (Throwable ignored) {}
    return "application/octet-stream";
  }

  @Override
  public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
    File f = resolveSafeFile(uri);
    return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
  }

  @Override
  public Uri insert(Uri uri, ContentValues values) { return null; }

  @Override
  public int delete(Uri uri, String selection, String[] selectionArgs) { return 0; }

  @Override
  public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) { return 0; }
}
`;
}

function buildRuntimeJavaSource(opts: {
  packageName: string;
  appName: string;
  serverBaseUrl: string;
  versionName: string;
  versionCode: number;
  identityVersion: number;
  otaVersion: number;
  otaTimestampMs: number;
  statusBarMode: string;
  orientationMode: string;
  autoRotateOnVideo: boolean;
  videoScaleMode: 'fit' | 'fill';
  notificationPromptEnabled: boolean;
  autoNotificationsEnabled: boolean;
  hideScrollbar: boolean;
  mediaControlsEnabled: boolean;
  offlineModeEnabled: boolean;
  screenshotProtectionEnabled: boolean;
  screenshotProtectedPages: string;
  fileSharingEnabled: boolean;
  linkHandlingEnabled: boolean;
  linkOpenMode: 'in_app' | 'external' | 'ask';
  downloadManagerEnabled: boolean;
  splashEnabled: boolean;
  splashFrequency: 'always' | 'once';
  splashMediaType: string;
  splashDurationMs: number;
  declaredPermissions: string[];
  appId: string;
  analyticsSecret: string;
  remoteIconVersion: number;
  remoteIconUrl: string;
  websiteSecurityBlocked: boolean;
  websiteSecurityBlockReason: string;
  smartServicesEnabled?: boolean;
  smartPrayerShowButton?: boolean;
  monetizationEnabled?: boolean;
}): string {
  const pkg = opts.packageName;
  const serverUrl = escapeJavaString(opts.serverBaseUrl);
  const appName = escapeJavaString(opts.appName);
  const versionName = escapeJavaString(opts.versionName || '1.0.0');
  const statusBar = escapeJavaString(opts.statusBarMode);
  const orientation = escapeJavaString(opts.orientationMode);
  const protectedPagesCsv = escapeJavaString(opts.screenshotProtectedPages || '');
  const initialLinkOpenMode = escapeJavaString(opts.linkOpenMode || 'in_app');
  const initialVideoScaleMode = escapeJavaString(opts.videoScaleMode === 'fill' ? 'fill' : 'fit');
  const splashType = escapeJavaString(opts.splashMediaType || 'image');
  const splashFreq = escapeJavaString(opts.splashFrequency === 'once' ? 'once' : 'always');
  const permsCsv = escapeJavaString(opts.declaredPermissions.join(','));
  const appIdStr = escapeJavaString(opts.appId || `ab_${pkg}`);
  const analyticsSecretStr = escapeJavaString(opts.analyticsSecret || '');
  const initialRemoteIconUrl = escapeJavaString(opts.remoteIconUrl || '');
  const initialRemoteIconVer = Math.max(1, Math.round(opts.remoteIconVersion || 1));

  return `package ${pkg};

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.app.Application;
import android.app.Dialog;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.Icon;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.VideoView;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;

public final class AppBuilderRuntime {
  private static final String BASE_URL = "${serverUrl}";
  private static final String APP_ID = "${appIdStr}";
  private static final String ANALYTICS_SECRET = "${analyticsSecretStr}";
  private static final String APP_NAME = "${appName}";
  private static final String VERSION_NAME = "${versionName}";
  private static final String PACKAGE_NAME = "${escapeJavaString(pkg)}";
  private static final int BUILD_VERSION_CODE = ${opts.versionCode};
  private static final int BUILD_IDENTITY_VERSION = ${opts.identityVersion};
  private static final int BUILD_REMOTE_ICON_VERSION = ${initialRemoteIconVer};
  private static final String BUILD_REMOTE_ICON_URL = "${initialRemoteIconUrl}";
  private static final int BUILD_OTA_VERSION = ${opts.otaVersion};
  private static final long BUILD_OTA_TIMESTAMP = ${opts.otaTimestampMs}L;
  private static final String INITIAL_STATUS_BAR = "${statusBar}";
  private static final String INITIAL_ORIENTATION = "${orientation}";
  private static final boolean INITIAL_AUTO_ROTATE_VIDEO = ${opts.autoRotateOnVideo ? 'true' : 'false'};
  private static final String INITIAL_VIDEO_SCALE_MODE = "${initialVideoScaleMode}";
  private static final boolean INITIAL_NOTIF_PROMPT = ${opts.notificationPromptEnabled ? 'true' : 'false'};
  private static final boolean INITIAL_HIDE_SCROLLBAR = ${opts.hideScrollbar ? 'true' : 'false'};
  private static final boolean INITIAL_MEDIA_CONTROLS = ${opts.mediaControlsEnabled ? 'true' : 'false'};
  private static final boolean INITIAL_OFFLINE_MODE = ${opts.offlineModeEnabled ? 'true' : 'false'};
  private static final boolean INITIAL_SCREENSHOT_PROTECT = ${opts.screenshotProtectionEnabled ? 'true' : 'false'};
  private static final String INITIAL_PROTECTED_PAGES = "${protectedPagesCsv}";
  private static final boolean INITIAL_FILE_SHARING = ${opts.fileSharingEnabled ? 'true' : 'false'};
  private static final boolean INITIAL_LINK_HANDLING = ${opts.linkHandlingEnabled ? 'true' : 'false'};
  private static final String INITIAL_LINK_OPEN_MODE = "${initialLinkOpenMode}";
  private static final boolean INITIAL_DOWNLOAD_MANAGER = ${opts.downloadManagerEnabled ? 'true' : 'false'};
  private static final boolean SPLASH_ENABLED = ${opts.splashEnabled ? 'true' : 'false'};
  private static final String SPLASH_FREQUENCY = "${splashFreq}";
  private static final String SPLASH_MEDIA_TYPE = "${splashType}";
  private static final int SPLASH_DURATION_MS = ${Math.max(1000, Math.min(30000, opts.splashDurationMs))};
  private static final String DECLARED_PERMISSIONS_CSV = "${permsCsv}";

  private static final String PREFS = "appbuilder_runtime_prefs";
  private static final String PREF_PENDING_EVENTS = "pending_analytics_events_json";
  private static final String PREF_REMOTE_ICON_VER = "applied_remote_icon_version";
  private static final String PREF_REMOTE_ICON_URL = "applied_remote_icon_url";
  private static final String PREF_PROMPTED_SHORTCUT_VER = "prompted_shortcut_icon_version";
  private static final String PREF_VIDEO_SCALE_MODE = "preferred_video_scale_mode";
  private static final String REMOTE_ICON_FILE = "ab_remote_icon.png";
  private static final String SHORTCUT_ID = "ab_dynamic_launcher";
  private static final int MAX_REMOTE_ICON_BYTES = 5 * 1024 * 1024;
  private static final String CHANNEL_ID = "appbuilder_push_channel";
  private static final String EXTRA_OPEN_UPDATE = "ab_open_update";
  private static final String EXTRA_UPDATE_VERSION = "ab_update_version";
  private static final String EXTRA_UPDATE_URL = "ab_update_url";
  private static final String EXTRA_UPDATE_CHANGELOG = "ab_update_changelog";
  private static final String EXTRA_UPDATE_MANDATORY = "ab_update_mandatory";
  private static final int REQ_NOTIF_PERM = 9001;
  private static final int REQ_SERVICES_PERM = 9002;
  private static final int REQ_FILE_CHOOSER = 7704;
  private static final int REQ_PICK_DOWNLOAD_FOLDER = 7709;
  private static final Object QUEUE_LOCK = new Object();
  private static final AtomicBoolean flushInFlight = new AtomicBoolean(false);

  private static final Handler MAIN = new Handler(Looper.getMainLooper());
  private static volatile String currentStatusBar = INITIAL_STATUS_BAR;
  private static volatile String currentOrientation = INITIAL_ORIENTATION;
  private static volatile boolean currentAutoRotateVideo = INITIAL_AUTO_ROTATE_VIDEO;
  private static volatile String currentVideoScaleMode = INITIAL_VIDEO_SCALE_MODE;
  private static volatile boolean currentHideScrollbar = INITIAL_HIDE_SCROLLBAR;
  private static volatile boolean currentMediaControls = INITIAL_MEDIA_CONTROLS;
  private static volatile boolean currentOfflineMode = INITIAL_OFFLINE_MODE;
  private static volatile boolean currentScreenshotProtect = INITIAL_SCREENSHOT_PROTECT;
  private static volatile String currentProtectedPages = INITIAL_PROTECTED_PAGES;
  private static volatile boolean currentFileSharing = INITIAL_FILE_SHARING;
  private static volatile boolean currentLinkHandling = INITIAL_LINK_HANDLING;
  private static volatile String currentLinkOpenMode = INITIAL_LINK_OPEN_MODE;
  private static volatile boolean currentDownloadManager = INITIAL_DOWNLOAD_MANAGER;
  private static volatile boolean currentWebsiteBlocked = ${opts.websiteSecurityBlocked ? 'true' : 'false'};
  private static volatile String currentWebsiteBlockReason = "${escapeJavaString(opts.websiteSecurityBlockReason || '')}";
  private static View websiteBlockOverlay = null;
  private static volatile String lastVisitedUrl = "";
  private static volatile String currentSplashFrequency = SPLASH_FREQUENCY;
  private static volatile boolean videoPlaying = false;
  private static volatile boolean videoImmersiveActive = false;
  private static volatile int savedCutoutMode = -1;
  private static volatile boolean attached = false;
  private static volatile boolean splashShown = false;
  private static volatile boolean lifecycleRegistered = false;
  private static volatile long lastResumeCheckMs = 0L;
  private static final AtomicBoolean syncInFlight = new AtomicBoolean(false);
  private static volatile boolean syncPending = false;
  private static volatile boolean updateDialogShownForVersion = false;
  private static volatile int lastPromptedIdentity = BUILD_IDENTITY_VERSION;
  private static volatile int appliedRemoteIconVersion = BUILD_REMOTE_ICON_VERSION;
  private static volatile String appliedRemoteIconUrl = BUILD_REMOTE_ICON_URL;
  private static final Object REMOTE_ICON_LOCK = new Object();
  private static WebView attachedWebView = null;
  private static TextView permBannerView = null;
  private static Activity currentActivity = null;
  private static ValueCallback<Uri[]> pendingFileCallback = null;
  private static TextView videoScaleToggleBtn = null;
  private static Runnable hideScaleToggleRunnable = null;
  private static final java.util.WeakHashMap<Activity, Boolean> navListenerInstalled = new java.util.WeakHashMap<>();
  private static final java.util.WeakHashMap<Activity, Boolean> lastImeVisibleMap = new java.util.WeakHashMap<>();
  private static Runnable pendingNavRehide = null;

  private AppBuilderRuntime() {}

  public static void attach(final Activity activity) {
    attachWebView(activity, null);
  }

  public static boolean handleActivityResult(final Activity activity, final int requestCode, final int resultCode, final Intent data) {${opts.downloadManagerEnabled ? `
    if (requestCode == REQ_PICK_DOWNLOAD_FOLDER) {
      if (resultCode == Activity.RESULT_OK && data != null && data.getData() != null) {
        Uri treeUri = data.getData();
        try {
          int takeFlags = data.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
          if (takeFlags == 0) takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
          activity.getContentResolver().takePersistableUriPermission(treeUri, takeFlags);
        } catch (Throwable ignored) {}
        AppBuilderDownloadService.savePickedFolder(activity, treeUri);
        AppBuilderDownloadService.showDownloadsDialog(activity);
      }
      return true;
    }` : ''}
    if (requestCode != REQ_FILE_CHOOSER) return false;
    final ValueCallback<Uri[]> callback = pendingFileCallback;
    pendingFileCallback = null;
    if (callback == null) return true;

    Uri[] results = null;
    try {
      if (resultCode == Activity.RESULT_OK && data != null) {
        ClipData clipData = data.getClipData();
        if (clipData != null && clipData.getItemCount() > 0) {
          List<Uri> uris = new ArrayList<>();
          for (int i = 0; i < clipData.getItemCount(); i++) {
            Uri u = clipData.getItemAt(i).getUri();
            if (u != null) {
              grantUriReadSafely(activity, u, data);
              uris.add(u);
            }
          }
          if (!uris.isEmpty()) {
            results = uris.toArray(new Uri[0]);
          }
        } else if (data.getData() != null) {
          Uri single = data.getData();
          grantUriReadSafely(activity, single, data);
          results = new Uri[]{single};
        } else if (data.getDataString() != null && !data.getDataString().isEmpty()) {
          Uri parsed = Uri.parse(data.getDataString());
          grantUriReadSafely(activity, parsed, data);
          results = new Uri[]{parsed};
        } else {
          results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
        }
      }
    } catch (Throwable ignored) {
      results = null;
    }

    try {
      callback.onReceiveValue(results);
    } catch (Throwable ignored) {}
    return true;
  }

  private static void grantUriReadSafely(Activity activity, Uri uri, Intent data) {
    if (activity == null || uri == null) return;
    try {
      int flags = data != null ? (data.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION) : 0;
      if (flags != 0 && "content".equalsIgnoreCase(uri.getScheme())) {
        activity.grantUriPermission(activity.getPackageName(), uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
      }
    } catch (Throwable ignored) {}
  }

  private static List<String> normalizeAcceptTypes(String[] rawTypes) {
    List<String> out = new ArrayList<>();
    if (rawTypes == null) return out;
    boolean hasImage = false;
    boolean hasVideo = false;
    for (String entry : rawTypes) {
      if (entry == null) continue;
      String[] parts = entry.split(",");
      for (String p : parts) {
        String t = p.trim().toLowerCase(Locale.US);
        if (t.isEmpty() || "*/*".equals(t)) continue;
        String mapped = t;
        if (t.startsWith(".")) {
          if (".jpg".equals(t) || ".jpeg".equals(t) || ".jfif".equals(t)) mapped = "image/jpeg";
          else if (".png".equals(t)) mapped = "image/png";
          else if (".webp".equals(t)) mapped = "image/webp";
          else if (".gif".equals(t)) mapped = "image/gif";
          else if (".bmp".equals(t)) mapped = "image/bmp";
          else if (".heic".equals(t) || ".heif".equals(t)) mapped = "image/heic";
          else if (".tif".equals(t) || ".tiff".equals(t)) mapped = "image/tiff";
          else if (".svg".equals(t)) mapped = "image/svg+xml";
          else if (".ico".equals(t)) mapped = "image/x-icon";
          else if (".avif".equals(t)) mapped = "image/avif";
          else if (".mp4".equals(t) || ".m4v".equals(t)) mapped = "video/mp4";
          else if (".webm".equals(t)) mapped = "video/webm";
          else if (".mov".equals(t)) mapped = "video/quicktime";
          else continue;
        }
        if (mapped.startsWith("image/")) hasImage = true;
        if (mapped.startsWith("video/")) hasVideo = true;
        if (!out.contains(mapped)) out.add(mapped);
      }
    }
    if (hasImage && !out.contains("image/*")) {
      out.add(0, "image/*");
    }
    if (hasVideo && !out.contains("video/*")) {
      out.add("video/*");
    }
    return out;
  }

  public static void launchDownloadFolderPicker(final Activity activity) {
    if (activity == null || !currentDownloadManager) return;
    try {
      Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
      intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
      activity.startActivityForResult(intent, REQ_PICK_DOWNLOAD_FOLDER);
    } catch (Throwable ignored) {}
  }

  public static void dispatchDownloadUpdateEvent(final String jsonPayload) {
    if (attachedWebView == null || jsonPayload == null || jsonPayload.isEmpty()) return;
    MAIN.post(() -> {
      try {
        attachedWebView.evaluateJavascript(
          "try{window.dispatchEvent(new CustomEvent('appbuilder:download-update',{detail:" + jsonPayload + "}));}catch(e){}",
          null
        );
      } catch (Throwable ignored) {}
    });
  }

  public static void onAppResumed(final Activity activity) {
    if (activity == null) return;
    currentActivity = activity;${opts.downloadManagerEnabled ? `
    try {
      Intent li = activity.getIntent();
      if (li != null && li.getBooleanExtra(AppBuilderDownloadService.EXTRA_OPEN_DOWNLOADS_UI, false)) {
        li.removeExtra(AppBuilderDownloadService.EXTRA_OPEN_DOWNLOADS_UI);
        AppBuilderDownloadService.showDownloadsDialog(activity);
      }
    } catch (Throwable ignored) {}` : ''}
    installImmersiveNavBarListener(activity);
    if (!videoImmersiveActive) {
      applyStatusBarMode(activity, currentStatusBar);
    } else {
      hideNavigationBarImmersive(activity);
    }
    applyScreenshotProtection(activity, lastVisitedUrl);
    applyCachedRemoteIconToActivity(activity);
    long now = System.currentTimeMillis();
    if (now - lastResumeCheckMs < 300L) return;
    lastResumeCheckMs = now;
    triggerImmediateSyncCheck(activity);
  }

  public static void onWindowFocusChanged(final Activity activity, final boolean hasFocus) {
    if (activity == null || !hasFocus) return;
    currentActivity = activity;
    installImmersiveNavBarListener(activity);
    MAIN.post(() -> {
      try {
        if (activity.isFinishing()) return;
        if (videoImmersiveActive) {
          hideNavigationBarImmersive(activity);
        } else {
          applyStatusBarMode(activity, currentStatusBar);
        }
      } catch (Throwable ignored) {}
    });
  }

  private static void triggerImmediateSyncCheck(final Activity activity) {
    if (activity == null || BASE_URL.isEmpty()) return;
    Thread t = new Thread(() -> {
      try {
        flushPendingEventsAsync(activity);
        syncFromServer(activity);
      } catch (Throwable ignored) {}
    }, "appbuilder-ota-resume-check");
    t.setDaemon(true);
    t.start();
  }

  private static void registerLifecycleCallbacks(final Activity activity) {
    if (lifecycleRegistered || activity == null) return;
    try {
      Application app = activity.getApplication();
      if (app == null) return;
      lifecycleRegistered = true;
      app.registerActivityLifecycleCallbacks(new Application.ActivityLifecycleCallbacks() {
        @Override
        public void onActivityCreated(Activity a, Bundle savedInstanceState) {
          if (a != null) {
            installImmersiveNavBarListener(a);
            applyStatusBarMode(a, currentStatusBar);
          }
        }

        @Override
        public void onActivityStarted(Activity a) {
          if (a != null && (currentActivity == null || currentActivity == a)) {
            installImmersiveNavBarListener(a);
            hideNavigationBarImmersive(a);
          }
        }

        @Override
        public void onActivityResumed(Activity a) {
          if (currentActivity == null || currentActivity == a) {
            onAppResumed(a);
          }
        }

        @Override
        public void onActivityPaused(Activity a) {}

        @Override
        public void onActivityStopped(Activity a) {}

        @Override
        public void onActivitySaveInstanceState(Activity a, Bundle outState) {}

        @Override
        public void onActivityDestroyed(Activity a) {
          if (currentActivity == a) {
            ${opts.monetizationEnabled ? 'try { AppBuilderAdsManager.onDestroy(a); } catch (Throwable ignored) {}' : ''}
            currentActivity = null;
            if (pendingFileCallback != null) {
              try { pendingFileCallback.onReceiveValue(null); } catch (Throwable ignored) {}
              pendingFileCallback = null;
            }
          }
        }
      });
    } catch (Throwable ignored) {}
  }

  public static void attachWebView(final Activity activity, final WebView webView) {
    if (activity == null) return;
    currentActivity = activity;
    attachedWebView = webView;
    registerLifecycleCallbacks(activity);
    MAIN.post(() -> {
      installImmersiveNavBarListener(activity);
      applyStatusBarMode(activity, currentStatusBar);
      applyOrientation(activity, currentOrientation, videoPlaying && currentAutoRotateVideo);
      applyScreenshotProtection(activity, webView != null ? webView.getUrl() : lastVisitedUrl);
      applyCachedRemoteIconToActivity(activity);
      if (SPLASH_ENABLED) {
        SharedPreferences sp = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        boolean onceAlreadyShown = "once".equals(currentSplashFrequency) && sp.getBoolean("splash_shown_once", false);
        boolean shouldDisplay = "always".equals(currentSplashFrequency) ? !splashShown : !onceAlreadyShown && !splashShown;
        if (shouldDisplay) {
          splashShown = true;
          if ("once".equals(currentSplashFrequency)) {
            sp.edit().putBoolean("splash_shown_once", true).apply();
          }
          showSplashOverlay(activity);
        }
      }
    });

    if (webView != null) {
      configureWebView(activity, webView);
    }

    ${opts.smartServicesEnabled ? 'try { AppBuilderSmartServices.init(activity); } catch (Throwable ignored) {}' : ''}
    ${opts.monetizationEnabled ? 'try { if (webView != null) AppBuilderAdsManager.attachWebView(webView); AppBuilderAdsManager.init(activity); } catch (Throwable ignored) {}' : ''}

    // Immediately check server for newer OTA updates and flush queued offline events
    lastResumeCheckMs = System.currentTimeMillis();
    triggerImmediateSyncCheck(activity);
    flushPendingEventsAsync(activity);
    checkLaunchIntentForUpdate(activity);

    if (attached) return;
    attached = true;

    ensureNotificationChannel(activity);${opts.autoNotificationsEnabled ? '\n    AppBuilderScheduledAlerts.ensureChannel(activity);' : ''}

    final int delayMs = SPLASH_ENABLED ? Math.min(SPLASH_DURATION_MS + 350, 8000) : 650;
    MAIN.postDelayed(() -> {
      if (INITIAL_NOTIF_PROMPT) {
        checkAndPromptNotificationPermission(activity, false);
      }
      requestEnabledServicePermissions(activity, false);
      startSyncLoops(activity);
    }, delayMs);
  }

  private static void checkLaunchIntentForUpdate(final Activity activity) {
    try {
      Intent intent = activity.getIntent();
      if (intent == null || !intent.getBooleanExtra(EXTRA_OPEN_UPDATE, false)) return;
      final String targetUrl = intent.getStringExtra(EXTRA_UPDATE_URL);
      if (targetUrl == null || targetUrl.trim().isEmpty()) return;
      final String targetVer = intent.getStringExtra(EXTRA_UPDATE_VERSION);
      final String targetLog = intent.getStringExtra(EXTRA_UPDATE_CHANGELOG);
      final boolean mandatory = intent.getBooleanExtra(EXTRA_UPDATE_MANDATORY, false);
      intent.removeExtra(EXTRA_OPEN_UPDATE);
      MAIN.postDelayed(() -> showModernUpdateDialog(
        activity,
        APP_NAME,
        targetVer == null ? VERSION_NAME : targetVer,
        targetUrl,
        targetLog == null ? "" : targetLog,
        mandatory
      ), 350);
    } catch (Throwable ignored) {}
  }

  private static int dp(Context ctx, float dpVal) {
    return Math.round(TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP, dpVal, ctx.getResources().getDisplayMetrics()
    ));
  }

  private static void showSplashOverlay(final Activity activity) {
    try {
      final int resId = activity.getResources().getIdentifier("ab_splash", "raw", activity.getPackageName());
      if (resId == 0) return;

      final ViewGroup decor = (ViewGroup) activity.getWindow().getDecorView();
      final FrameLayout overlay = new FrameLayout(activity);
      overlay.setBackgroundColor(Color.parseColor("#070B0E"));
      overlay.setClickable(true);
      overlay.setFocusable(true);
      overlay.setElevation(48f);

      if ("video".equals(SPLASH_MEDIA_TYPE)) {
        final VideoView vv = new VideoView(activity);
        FrameLayout.LayoutParams vlp = new FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT,
          ViewGroup.LayoutParams.MATCH_PARENT
        );
        vlp.gravity = Gravity.CENTER;
        vv.setLayoutParams(vlp);
        Uri resUri = Uri.parse("android.resource://" + activity.getPackageName() + "/" + resId);
        vv.setVideoURI(resUri);
        vv.setOnPreparedListener(mp -> {
          try { mp.setLooping(true); } catch (Throwable ignored) {}
          vv.start();
        });
        vv.setOnErrorListener((mp, what, extra) -> true);
        overlay.addView(vv);
      } else {
        final ImageView iv = new ImageView(activity);
        iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
        try (InputStream is = activity.getResources().openRawResource(resId)) {
          Bitmap bm = BitmapFactory.decodeStream(is);
          if (bm != null) iv.setImageBitmap(bm);
        } catch (Throwable ignored) {}
        overlay.addView(iv, new FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT,
          ViewGroup.LayoutParams.MATCH_PARENT
        ));
      }

      decor.addView(overlay, new FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      ));

      MAIN.postDelayed(() -> {
        try {
          overlay.animate()
            .alpha(0f)
            .setDuration(320)
            .withEndAction(() -> {
              try {
                decor.removeView(overlay);
              } catch (Throwable ignored) {}
            })
            .start();
        } catch (Throwable t) {
          try { decor.removeView(overlay); } catch (Throwable ignored) {}
        }
      }, SPLASH_DURATION_MS);
    } catch (Throwable ignored) {}
  }

  public static void dispatchMediaCommand(final String command) {
    if (attachedWebView == null || command == null) return;
    final String safeCmd = command.replace("'", "");
    MAIN.post(() -> {
      try {
        if (attachedWebView != null) {
          attachedWebView.evaluateJavascript(
            "if(window.__abDispatchMediaCommand){window.__abDispatchMediaCommand('" + safeCmd + "');}",
            null
          );
        }
      } catch (Throwable ignored) {}
    });
  }

  private static void notifyMediaService(
      Activity activity,
      boolean playing,
      String title,
      String artist,
      String artworkUrl,
      long positionMs,
      long durationMs
  ) {${opts.mediaControlsEnabled ? `
    if (!currentMediaControls || activity == null) return;
    try {
      Intent intent = new Intent(activity, AppBuilderMediaService.class);
      intent.setAction(AppBuilderMediaService.ACTION_UPDATE);
      intent.putExtra(AppBuilderMediaService.EXTRA_PLAYING, playing);
      intent.putExtra(AppBuilderMediaService.EXTRA_TITLE, title == null || title.trim().isEmpty() ? APP_NAME : title);
      intent.putExtra(AppBuilderMediaService.EXTRA_ARTIST, artist == null || artist.trim().isEmpty() ? APP_NAME : artist);
      intent.putExtra(AppBuilderMediaService.EXTRA_ARTWORK_URL, artworkUrl == null ? "" : artworkUrl.trim());
      if (positionMs >= 0L) intent.putExtra(AppBuilderMediaService.EXTRA_POSITION_MS, positionMs);
      if (durationMs >= 0L) intent.putExtra(AppBuilderMediaService.EXTRA_DURATION_MS, durationMs);
      if (Build.VERSION.SDK_INT >= 26 && playing) {
        activity.startForegroundService(intent);
      } else {
        activity.startService(intent);
      }
    } catch (Throwable ignored) {}` : ''}
  }

  private static void closeMediaService(Activity activity) {${opts.mediaControlsEnabled ? `
    if (activity == null) return;
    try {
      Intent intent = new Intent(activity, AppBuilderMediaService.class);
      intent.setAction(AppBuilderMediaService.ACTION_CLOSE);
      activity.startService(intent);
    } catch (Throwable ignored) {}` : ''}
  }

  private static boolean isNetworkAvailable(Context ctx) {
    try {
      ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
      if (cm == null) return true;
      NetworkInfo ni = cm.getActiveNetworkInfo();
      return ni != null && ni.isConnected();
    } catch (Throwable t) {
      return true;
    }
  }

  private static void deleteRecursive(File target) {
    if (target == null || !target.exists()) return;
    if (target.isDirectory()) {
      File[] children = target.listFiles();
      if (children != null) {
        for (File child : children) {
          deleteRecursive(child);
        }
      }
    }
    target.delete();
  }

  @SuppressLint("SetJavaScriptEnabled")
  private static void configureWebView(final Activity activity, final WebView webView) {
    WebSettings s = webView.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setDatabaseEnabled(true);
    s.setAllowFileAccess(true);
    s.setLoadsImagesAutomatically(true);
    s.setBlockNetworkImage(false);
    if (Build.VERSION.SDK_INT >= 21) {
      s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
    }
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setCacheMode(
      currentOfflineMode && !isNetworkAvailable(activity)
        ? WebSettings.LOAD_CACHE_ELSE_NETWORK
        : WebSettings.LOAD_NO_CACHE
    );

    if (currentHideScrollbar) {
      webView.setVerticalScrollBarEnabled(false);
      webView.setHorizontalScrollBarEnabled(false);
      webView.setScrollBarStyle(View.SCROLLBARS_INSIDE_OVERLAY);
      webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
    }

    ${opts.smartServicesEnabled ? 'try { webView.addJavascriptInterface(new SmartServicesBridge(activity), "AppBuilderSmartServicesBridge"); } catch (Throwable ignored) {}' : ''}
    ${opts.monetizationEnabled ? 'try { webView.addJavascriptInterface(new AppBuilderAdsManager.AdsJsBridge(activity), "AppBuilderAdsBridge"); } catch (Throwable ignored) {}' : ''}

    webView.addJavascriptInterface(new Object() {
      @JavascriptInterface
      public void onVideoStateChanged(final boolean playing) {
        videoPlaying = playing;
        MAIN.post(() -> {
          if (playing) {
            enterVideoImmersiveFullscreen(activity);
            applyOrientation(activity, currentOrientation, currentAutoRotateVideo);
            applyVideoScaleCssToWebView();
            if (currentAutoRotateVideo) {
              postAnalyticsEvent(activity, "video_landscape_enter", null);
            }
            MAIN.postDelayed(() -> {
              if (videoPlaying) enterVideoImmersiveFullscreen(activity);
            }, 180);
          } else {
            exitVideoImmersiveFullscreen(activity);
            applyOrientation(activity, currentOrientation, false);
          }
        });
      }

      @JavascriptInterface
      public String getVideoScaleMode() {
        return getEffectiveVideoScaleMode(activity);
      }

      @JavascriptInterface
      public void setVideoScaleMode(final String mode) {
        MAIN.post(() -> applyVideoScaleMode(activity, mode, true));
      }

      @JavascriptInterface
      public void onMediaStateChanged(final boolean playing, final String title, final String artist) {
        MAIN.post(() -> notifyMediaService(activity, playing, title, artist, "", -1L, -1L));
      }

      @JavascriptInterface
      public void onMediaStateChangedRich(final boolean playing, final String title, final String artist, final String artworkUrl, final long positionMs, final long durationMs) {
        MAIN.post(() -> notifyMediaService(activity, playing, title, artist, artworkUrl, positionMs, durationMs));
      }

      @JavascriptInterface
      public void closeMediaSession() {
        MAIN.post(() -> closeMediaService(activity));
      }

      @JavascriptInterface
      public void requestServicePermission(final String permission) {
        MAIN.post(() -> triggerSingleServicePermission(activity, permission, true));
      }

      @JavascriptInterface
      public void trackInteraction(final String label) {
        try {
          JSONObject meta = new JSONObject();
          meta.put("label", label == null ? "" : label);
          postAnalyticsEvent(activity, "interaction", meta);
        } catch (Throwable ignored) {}
      }

      @JavascriptInterface
      public void onForegroundResume() {
        onAppResumed(activity);
      }

      @JavascriptInterface
      public String getRemoteIconUrl() {
        SharedPreferences sp = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String url = sp.getString(PREF_REMOTE_ICON_URL, appliedRemoteIconUrl);
        return url == null ? "" : url;
      }

      @JavascriptInterface
      public int getRemoteIconVersion() {
        SharedPreferences sp = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return sp.getInt(PREF_REMOTE_ICON_VER, appliedRemoteIconVersion);
      }

      @JavascriptInterface
      public void onRouteChanged(final String url) {
        if (url != null) {
          lastVisitedUrl = url;
        }
        MAIN.post(() -> applyScreenshotProtection(activity, url));
      }

      @JavascriptInterface
      public boolean isScreenshotProtected() {
        return isUrlScreenshotProtected(lastVisitedUrl);
      }

      @JavascriptInterface
      public boolean isFileSharingEnabled() {
        return currentFileSharing;
      }

      @JavascriptInterface
      public boolean shareText(final String title, final String text, final String url) {
        if (!currentFileSharing) return false;
        MAIN.post(() -> launchNativeTextShare(activity, title, text, url));
        return true;
      }

      @JavascriptInterface
      public boolean shareFile(final String fileUrl, final String fileName, final String mimeType, final String caption) {
        if (!currentFileSharing) return false;
        launchNativeUrlFileShareAsync(activity, fileUrl, fileName, mimeType, caption);
        return true;
      }

      @JavascriptInterface
      public boolean shareLink(final String title, final String url, final String text) {
        if (!currentFileSharing) return false;
        MAIN.post(() -> launchNativeTextShare(activity, title, text, url));
        return true;
      }

      @JavascriptInterface
      public boolean shareFiles(final String urlsJson, final String namesJson, final String mimesJson, final String caption) {
        if (!currentFileSharing) return false;
        launchNativeMultipleUrlShareAsync(activity, urlsJson, namesJson, mimesJson, caption);
        return true;
      }

      @JavascriptInterface
      public boolean shareBase64Files(final String itemsJson, final String caption) {
        if (!currentFileSharing) return false;
        launchNativeMultipleBase64ShareAsync(activity, itemsJson, caption);
        return true;
      }

      @JavascriptInterface
      public boolean shareBase64File(final String base64Data, final String fileName, final String mimeType, final String caption) {
        if (!currentFileSharing) return false;
        launchNativeBase64FileShareAsync(activity, base64Data, fileName, mimeType, caption);
        return true;
      }

      @JavascriptInterface
      public boolean isWebsiteBlocked() {
        return currentWebsiteBlocked;
      }

      @JavascriptInterface
      public void recheckWebsiteSecurity() {
        MAIN.post(() -> triggerImmediateSyncCheck(activity));
      }

      @JavascriptInterface
      public boolean openLink(final String url, final String modeOverride) {
        if (url == null || url.trim().isEmpty()) return false;
        MAIN.post(() -> {
          String effectiveMode = (modeOverride != null && !modeOverride.trim().isEmpty())
            ? modeOverride.trim()
            : currentLinkOpenMode;
          if ("external".equals(effectiveMode)) {
            openExternalUrl(activity, url);
          } else if ("ask".equals(effectiveMode)) {
            showLinkOpenChoiceDialog(activity, url);
          } else {
            openInAppBrowserDialog(activity, url);
          }
        });
        return true;
      }${opts.downloadManagerEnabled ? `

      @JavascriptInterface
      public boolean isDownloadManagerEnabled() {
        return currentDownloadManager;
      }

      @JavascriptInterface
      public String startDownload(final String url, final String fileName, final String mimeType, final boolean force) {
        if (!currentDownloadManager) return "{\\"ok\\":false,\\"error\\":\\"مدير التحميل غير مفعّل لهذا التطبيق.\\"}";
        if (Build.VERSION.SDK_INT >= 33) {
          MAIN.post(() -> requestDownloadNotificationPermissionIfNeeded(activity));
        }
        String ua = "";
        try {
          if (attachedWebView != null) ua = attachedWebView.getSettings().getUserAgentString();
        } catch (Throwable ignored) {}
        return AppBuilderDownloadService.enqueueDownload(activity, url, fileName, mimeType, ua, force);
      }

      @JavascriptInterface
      public void pauseDownload(final String id) {
        AppBuilderDownloadService.sendAction(activity, AppBuilderDownloadService.ACTION_PAUSE, id);
      }

      @JavascriptInterface
      public void resumeDownload(final String id) {
        AppBuilderDownloadService.sendAction(activity, AppBuilderDownloadService.ACTION_RESUME, id);
      }

      @JavascriptInterface
      public void cancelDownload(final String id) {
        AppBuilderDownloadService.sendAction(activity, AppBuilderDownloadService.ACTION_CANCEL, id);
      }

      @JavascriptInterface
      public void retryDownload(final String id) {
        AppBuilderDownloadService.sendAction(activity, AppBuilderDownloadService.ACTION_RETRY, id);
      }

      @JavascriptInterface
      public boolean openDownload(final String id) {
        return AppBuilderDownloadService.openDownload(activity, id);
      }

      @JavascriptInterface
      public boolean shareDownload(final String id) {
        return AppBuilderDownloadService.shareDownload(activity, id);
      }

      @JavascriptInterface
      public boolean removeDownload(final String id) {
        return AppBuilderDownloadService.removeDownload(activity, id);
      }

      @JavascriptInterface
      public int clearCompletedDownloads() {
        return AppBuilderDownloadService.clearCompleted(activity);
      }

      @JavascriptInterface
      public String listDownloads() {
        return AppBuilderDownloadService.listDownloadsJson(activity);
      }

      @JavascriptInterface
      public void pickDownloadFolder() {
        MAIN.post(() -> launchDownloadFolderPicker(activity));
      }

      @JavascriptInterface
      public String getDownloadFolder() {
        return AppBuilderDownloadService.getFolderInfoJson(activity);
      }

      @JavascriptInterface
      public void resetDownloadFolder() {
        AppBuilderDownloadService.resetFolder(activity);
      }

      @JavascriptInterface
      public void openDownloadsUI() {
        AppBuilderDownloadService.showDownloadsDialog(activity);
      }` : ''}${opts.autoNotificationsEnabled ? `

      @JavascriptInterface
      public boolean scheduleAutoAlert(final int alertId, final long triggerAtMs, final String title, final String body, final String source, final long repeatIntervalMs) {
        return AppBuilderScheduledAlerts.scheduleAlert(activity, alertId, triggerAtMs, title, body, source, repeatIntervalMs);
      }

      @JavascriptInterface
      public boolean cancelAutoAlert(final int alertId) {
        return AppBuilderScheduledAlerts.cancelAlert(activity, alertId);
      }

      @JavascriptInterface
      public int scheduleAutoAlertsBatch(final String jsonArrayStr) {
        return AppBuilderScheduledAlerts.scheduleBatchFromJson(activity, jsonArrayStr);
      }` : ''}
    }, "__AppBuilderRuntimeBridge");

    final WebViewClient existingClient = Build.VERSION.SDK_INT >= 26 ? webView.getWebViewClient() : null;
    webView.setWebViewClient(new WebViewClient() {
      @Override
      public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        if (currentWebsiteBlocked) {
          MAIN.post(() -> showOrUpdateWebsiteBlockOverlay(activity, currentWebsiteBlockReason));
          return true;
        }
        try {
          Uri uri = request != null ? request.getUrl() : null;
          if (uri != null && handleWebViewLinkNavigation(activity, view, uri.toString())) {
            return true;
          }
        } catch (Throwable ignored) {}
        return existingClient != null
          ? existingClient.shouldOverrideUrlLoading(view, request)
          : super.shouldOverrideUrlLoading(view, request);
      }

      @SuppressWarnings("deprecation")
      @Override
      public boolean shouldOverrideUrlLoading(WebView view, String url) {
        if (currentWebsiteBlocked) {
          MAIN.post(() -> showOrUpdateWebsiteBlockOverlay(activity, currentWebsiteBlockReason));
          return true;
        }
        try {
          if (url != null && handleWebViewLinkNavigation(activity, view, url)) {
            return true;
          }
        } catch (Throwable ignored) {}
        return existingClient != null
          ? existingClient.shouldOverrideUrlLoading(view, url)
          : super.shouldOverrideUrlLoading(view, url);
      }

      @Override
      public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
        if (existingClient != null) {
          existingClient.doUpdateVisitedHistory(view, url, isReload);
        }
        if (url != null) {
          lastVisitedUrl = url;
          applyScreenshotProtection(activity, url);
        }
      }

      @Override
      public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        try {
          Uri reqUri = request != null ? request.getUrl() : null;
          String pathStr = reqUri != null ? reqUri.getPath() : null;
          if (pathStr != null) {
            Matcher um = Pattern.compile(
              "^/(?:api/)?uploads/([a-zA-Z0-9_-]+\\\\.(?:png|jpg|jpeg|jfif|webp|gif|bmp|tiff|avif|heic|heif|svg|ico|mp4|webm|mov|m4v))$",
              Pattern.CASE_INSENSITIVE
            ).matcher(pathStr);
            if (um.find()) {
              String fname = um.group(1);
              String mime = guessMediaMime(fname);
              try {
                InputStream assetStream = activity.getAssets().open("www/ab_uploads/" + fname);
                Map<String, String> headers = new HashMap<>();
                headers.put("Access-Control-Allow-Origin", "*");
                headers.put("Cache-Control", "public, max-age=86400");
                return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, assetStream);
              } catch (Throwable ignored) {}
            }
          }
        } catch (Throwable ignored) {}
        return existingClient != null ? existingClient.shouldInterceptRequest(view, request) : super.shouldInterceptRequest(view, request);
      }

      @Override
      public void onPageFinished(WebView view, String url) {
        if (existingClient != null) {
          existingClient.onPageFinished(view, url);
        }
        if (url != null) {
          lastVisitedUrl = url;
          applyScreenshotProtection(activity, url);
        }
        view.getSettings().setCacheMode(
          currentOfflineMode && !isNetworkAvailable(activity)
            ? WebSettings.LOAD_CACHE_ELSE_NETWORK
            : WebSettings.LOAD_NO_CACHE
        );
        injectRuntimeWebJs(activity, view);
        ${opts.monetizationEnabled ? 'try { AppBuilderAdsManager.onPageNavigated(activity); } catch (Throwable ignored) {}' : ''}
      }
    });

    webView.setWebChromeClient(new WebChromeClient() {
      private View customView;
      private CustomViewCallback customCallback;

      @Override
      public void onPermissionRequest(final PermissionRequest request) {
        MAIN.post(() -> {
          try {
            String[] resources = request.getResources();
            List<String> needed = new ArrayList<>();
            for (String r : resources) {
              if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) {
                needed.add("android.permission.CAMERA");
              } else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) {
                needed.add("android.permission.RECORD_AUDIO");
              }
            }
            if (!needed.isEmpty() && Build.VERSION.SDK_INT >= 23) {
              List<String> ungranted = new ArrayList<>();
              for (String p : needed) {
                if (activity.checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) {
                  ungranted.add(p);
                }
              }
              if (!ungranted.isEmpty()) {
                activity.requestPermissions(ungranted.toArray(new String[0]), REQ_SERVICES_PERM);
              }
            }
            request.grant(resources);
          } catch (Throwable t) {
            try { request.deny(); } catch (Throwable ignored) {}
          }
        });
      }

      @Override
      public void onShowCustomView(View view, CustomViewCallback callback) {
        if (customView != null) {
          callback.onCustomViewHidden();
          return;
        }
        final FrameLayout container = new FrameLayout(activity);
        container.setBackgroundColor(Color.BLACK);
        container.setFitsSystemWindows(false);
        container.setPadding(0, 0, 0, 0);
        container.addView(view, new FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT,
          ViewGroup.LayoutParams.MATCH_PARENT,
          Gravity.CENTER
        ));

        // Floating one-tap toggle pill (Fit <-> Fill) that auto-fades out during playback
        final String mode = getEffectiveVideoScaleMode(activity);
        final TextView toggleBtn = new TextView(activity);
        toggleBtn.setText("fill".equals(mode) ? "ملء كامل (قص)" : "حفظ الأبعاد");
        toggleBtn.setTextColor(Color.WHITE);
        toggleBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        toggleBtn.setGravity(Gravity.CENTER);
        int padH = dpToPx(activity, 12);
        int padV = dpToPx(activity, 7);
        toggleBtn.setPadding(padH, padV, padH, padV);
        android.graphics.drawable.GradientDrawable bg = new android.graphics.drawable.GradientDrawable();
        bg.setColor(0x990F172A);
        bg.setCornerRadius(dpToPx(activity, 18));
        bg.setStroke(Math.max(1, dpToPx(activity, 1)), 0x55FFFFFF);
        toggleBtn.setBackground(bg);
        toggleBtn.setOnClickListener(v -> {
          String cur = getEffectiveVideoScaleMode(activity);
          String next = "fill".equals(cur) ? "fit" : "fill";
          applyVideoScaleMode(activity, next, true);
          scheduleScaleToggleFade(toggleBtn);
        });
        FrameLayout.LayoutParams btnLp = new FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.WRAP_CONTENT,
          ViewGroup.LayoutParams.WRAP_CONTENT,
          Gravity.TOP | Gravity.END
        );
        int margin = dpToPx(activity, 16);
        btnLp.setMargins(margin, margin, margin, margin);
        container.addView(toggleBtn, btnLp);
        videoScaleToggleBtn = toggleBtn;

        // Reveal toggle briefly when user taps fullscreen container (non-blocking)
        container.setOnClickListener(v -> {
          if (videoScaleToggleBtn != null) {
            videoScaleToggleBtn.animate().cancel();
            videoScaleToggleBtn.setVisibility(View.VISIBLE);
            videoScaleToggleBtn.setAlpha(1f);
            scheduleScaleToggleFade(videoScaleToggleBtn);
          }
        });

        customView = container;
        customCallback = callback;
        ViewGroup decor = (ViewGroup) activity.getWindow().getDecorView();
        decor.addView(customView, new FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        videoPlaying = true;
        enterVideoImmersiveFullscreen(activity);
        applyVideoScaleCssToWebView();
        applyOrientation(activity, currentOrientation, currentAutoRotateVideo);
        scheduleScaleToggleFade(toggleBtn);
        MAIN.postDelayed(() -> {
          if (customView != null) {
            enterVideoImmersiveFullscreen(activity);
            applyVideoScaleCssToWebView();
          }
        }, 180);
        if (currentAutoRotateVideo) {
          postAnalyticsEvent(activity, "video_landscape_enter", null);
        }
      }

      @Override
      public void onHideCustomView() {
        if (hideScaleToggleRunnable != null) {
          MAIN.removeCallbacks(hideScaleToggleRunnable);
          hideScaleToggleRunnable = null;
        }
        videoScaleToggleBtn = null;
        if (customView == null) return;
        ViewGroup decor = (ViewGroup) activity.getWindow().getDecorView();
        decor.removeView(customView);
        customView = null;
        if (customCallback != null) {
          customCallback.onCustomViewHidden();
          customCallback = null;
        }
        videoPlaying = false;
        exitVideoImmersiveFullscreen(activity);
        applyOrientation(activity, currentOrientation, false);
      }

      @Override
      public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
        if (pendingFileCallback != null) {
          try { pendingFileCallback.onReceiveValue(null); } catch (Throwable ignored) {}
          pendingFileCallback = null;
        }
        pendingFileCallback = filePathCallback;

        try {
          String[] rawTypes = fileChooserParams != null ? fileChooserParams.getAcceptTypes() : null;
          List<String> mimeTypes = normalizeAcceptTypes(rawTypes);
          boolean allowMultiple = fileChooserParams != null && fileChooserParams.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;

          boolean wantsImages = false;
          boolean wantsVideos = false;
          boolean wantsOther = false;
          if (mimeTypes.isEmpty()) {
            wantsOther = true;
          } else {
            for (String mt : mimeTypes) {
              if (mt.startsWith("image/")) wantsImages = true;
              else if (mt.startsWith("video/")) wantsVideos = true;
              else wantsOther = true;
            }
          }

          // Prefer Android 13+ Photo Picker for gallery image/video selection (no broad storage permission needed)
          if (Build.VERSION.SDK_INT >= 33 && !wantsOther && (wantsImages || wantsVideos)) {
            try {
              Intent photoPicker = new Intent("android.provider.action.PICK_IMAGES");
              if (wantsImages && !wantsVideos) {
                photoPicker.setType("image/*");
              } else if (wantsVideos && !wantsImages) {
                photoPicker.setType("video/*");
              } else {
                photoPicker.setType("*/*");
              }
              if (allowMultiple) {
                photoPicker.putExtra("android.provider.extra.PICK_IMAGES_MAX", 20);
              }
              photoPicker.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
              activity.startActivityForResult(photoPicker, REQ_FILE_CHOOSER);
              return true;
            } catch (Throwable ignored) {
              // Fall back cleanly to ACTION_GET_CONTENT below if Photo Picker is unavailable on this device
            }
          }

          Intent contentIntent = new Intent(Intent.ACTION_GET_CONTENT);
          contentIntent.addCategory(Intent.CATEGORY_OPENABLE);
          if (mimeTypes.isEmpty()) {
            contentIntent.setType("*/*");
          } else if (mimeTypes.size() == 1) {
            contentIntent.setType(mimeTypes.get(0));
          } else if (wantsImages && !wantsVideos && !wantsOther) {
            contentIntent.setType("image/*");
          } else if (wantsVideos && !wantsImages && !wantsOther) {
            contentIntent.setType("video/*");
          } else {
            contentIntent.setType("*/*");
            contentIntent.putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toArray(new String[0]));
          }
          if (allowMultiple) {
            contentIntent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
          }
          contentIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
          Intent chooser = Intent.createChooser(contentIntent, "اختيار ملف");
          chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
          activity.startActivityForResult(chooser, REQ_FILE_CHOOSER);
          return true;
        } catch (Throwable t) {
          if (pendingFileCallback != null) {
            try { pendingFileCallback.onReceiveValue(null); } catch (Throwable ignored) {}
            pendingFileCallback = null;
          }
          return false;
        }
      }
    });${opts.downloadManagerEnabled ? `

    webView.setDownloadListener((dlUrl, userAgent, contentDisposition, mimeType, contentLength) -> {
      if (!currentDownloadManager || dlUrl == null || dlUrl.trim().isEmpty()) return;
      if (Build.VERSION.SDK_INT >= 33) {
        MAIN.post(() -> requestDownloadNotificationPermissionIfNeeded(activity));
      }
      String resolvedName = AppBuilderDownloadService.extractFileName(dlUrl, contentDisposition, mimeType);
      String resultJson = AppBuilderDownloadService.enqueueDownload(activity, dlUrl, resolvedName, mimeType, userAgent, false);
      try {
        JSONObject r = new JSONObject(resultJson);
        boolean ok = r.optBoolean("ok", false);
        boolean dup = r.optBoolean("duplicate", false);
        final String msg = !ok
          ? r.optString("error", "تعذر بدء التحميل")
          : (dup ? r.optString("message", "هذا الملف قيد التحميل أو تم تحميله مسبقاً.") : ("بدأ تحميل: " + resolvedName));
        MAIN.post(() -> android.widget.Toast.makeText(activity, msg, android.widget.Toast.LENGTH_SHORT).show());
      } catch (Throwable ignored) {}
    });` : ''}

    // Load cached versioned OTA www/index.html if newer than built-in bundle (NO cache wipe, preserves user/offline data)
    SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    int savedOta = prefs.getInt("installed_ota_version", BUILD_OTA_VERSION);
    long savedOtaTs = prefs.getLong("installed_ota_timestamp", BUILD_OTA_TIMESTAMP);
    String savedOtaDir = prefs.getString("installed_ota_dir", "");
    File otaRoot = new File(activity.getFilesDir(), "ota_www");
    File otaIndex = null;
    if (savedOtaDir != null && !savedOtaDir.isEmpty() && !savedOtaDir.contains("..") && !savedOtaDir.contains("/")) {
      File candidate = new File(new File(otaRoot, savedOtaDir), "index.html");
      if (candidate.exists()) {
        otaIndex = candidate;
      }
    }
    if (otaIndex == null) {
      File fallback = new File(otaRoot, "index.html");
      if (fallback.exists()) {
        otaIndex = fallback;
      }
    }
    if ((savedOta > BUILD_OTA_VERSION || savedOtaTs > BUILD_OTA_TIMESTAMP) && otaIndex != null && otaIndex.exists()) {
      if (isNetworkAvailable(activity)) {
        try { webView.clearCache(true); } catch (Throwable ignored) {}
      }
      webView.loadUrl("file://" + otaIndex.getAbsolutePath() + "?v=" + savedOta + "&t=" + savedOtaTs);
    }
  }

  private static void injectRuntimeWebJs(Activity activity, WebView view) {
    String scrollCssJs = currentHideScrollbar
      ? "(function(){if(!document.getElementById('__ab_hide_scroll')){var st=document.createElement('style');st.id='__ab_hide_scroll';st.textContent='html,body,*{scrollbar-width:none!important;-ms-overflow-style:none!important;} ::-webkit-scrollbar{display:none!important;width:0!important;height:0!important;}';(document.head||document.documentElement).appendChild(st);}})();"
      : "";

    boolean netOnline = isNetworkAvailable(activity);
    String offlineJs = currentOfflineMode
      ? "(function(){"
        + "window.__abOfflineMode=true;window.__abNetOnline=" + (netOnline ? "true" : "false") + ";"
        + "function showOfflineBanner(msg){"
        + "var id='__ab_offline_notice';var el=document.getElementById(id);"
        + "if(!el){el=document.createElement('div');el.id=id;el.setAttribute('dir','rtl');"
        + "el.style.cssText='position:fixed;bottom:14px;left:12px;right:12px;z-index:2147483647;background:rgba(13,21,24,0.94);color:#e2e8f0;border:1px solid rgba(16,185,129,0.55);border-radius:14px;padding:10px 14px;font-size:12px;line-height:1.5;font-family:sans-serif;box-shadow:0 12px 32px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:space-between;gap:10px;';"
        + "(document.body||document.documentElement).appendChild(el);}"
        + "el.innerHTML='<span>'+msg+'</span><button type=\\\"button\\\" style=\\\"background:rgba(255,255,255,0.1);border:0;color:#94a3b8;border-radius:8px;padding:4px 8px;font-size:11px;cursor:pointer\\\" onclick=\\\"this.parentNode.remove()\\\">إغلاق</button>';"
        + "}"
        + "if(!window.__abFetchCached){window.__abFetchCached=true;var origFetch=window.fetch;"
        + "if(origFetch){window.fetch=function(input,init){"
        + "var method=(init&&init.method?String(init.method):'GET').toUpperCase();"
        + "var url=typeof input==='string'?input:(input&&input.url?input.url:'');"
        + "var key='__ab_off_req_'+url;"
        + "if(method!=='GET'||!url){return origFetch.apply(this,arguments);}"
        + "return origFetch.apply(this,arguments).then(function(res){"
        + "try{if(res&&res.ok){res.clone().text().then(function(txt){if(txt.length<300000){localStorage.setItem(key,JSON.stringify({body:txt,ct:res.headers.get('content-type')||'application/json',ts:Date.now()}));}});}}catch(e){}"
        + "return res;"
        + "}).catch(function(err){"
        + "try{var raw=localStorage.getItem(key);if(raw){var p=JSON.parse(raw);return new Response(p.body,{status:200,headers:{'Content-Type':p.ct,'X-AppBuilder-Offline':'1'}});}}catch(e){}"
        + "if(/\\\\.m3u8|\\\\.mpd|rtmp|stream|radio|live/i.test(url)){showOfflineBanner('⚠ البث المباشر يحتاج اتصالاً بالإنترنت — الواجهة والبيانات المحفوظة تعمل محلياً.');}"
        + "throw err;"
        + "});};}}"
        + "function checkNet(){if(!navigator.onLine||!window.__abNetOnline){showOfflineBanner('وضع العمل بدون نت مفعّل: الواجهة والبيانات متاحة محلياً • تنبيه: البث المباشر يحتاج إنترنت.');}}"
        + "window.addEventListener('offline',function(){window.__abNetOnline=false;checkNet();});"
        + "window.addEventListener('online',function(){window.__abNetOnline=true;var el=document.getElementById('__ab_offline_notice');if(el)el.remove();});"
        + "document.addEventListener('error',function(ev){var t=ev.target;if(t&&(t.tagName==='VIDEO'||t.tagName==='AUDIO')&&!navigator.onLine){showOfflineBanner('⚠ البث المباشر أو الصوت عبر الإنترنت يحتاج اتصالاً بالشبكة.');}},true);"
        + "checkNet();"
        + "})();"
      : "";

    String noCacheFetchJs = "(function(){"
      + "if(window.__abNoCacheFetchInstalled||window.__abOfflineMode)return;window.__abNoCacheFetchInstalled=true;"
      + "var origFetch=window.fetch;if(!origFetch)return;"
      + "window.fetch=function(input,init){"
      + "try{"
      + "var method=(init&&init.method?String(init.method):'GET').toUpperCase();"
      + "var url=typeof input==='string'?input:(input&&input.url?input.url:'');"
      + "if(method==='GET'&&url&&!/^(data:|blob:|file:|javascript:)/i.test(url)&&!/\\\\.(m3u8|mpd|mp3|wav|aac|m4a|ogg|mp4|webm)(\\\\?|$)/i.test(url)){"
      + "var sep=url.indexOf('?')>=0?'&':'?';"
      + "var busted=/[?&]_t=/.test(url)?url.replace(/([?&])_t=[^&]*/,'$1_t='+Date.now()):url+sep+'_t='+Date.now();"
      + "var nextInit=Object.assign({},init||{},{cache:'no-store'});"
      + "return origFetch.call(this,typeof input==='string'?busted:input,nextInit);"
      + "}"
      + "}catch(e){}"
      + "return origFetch.apply(this,arguments);"
      + "};"
      + "})();";

    String js = "(function(){"
      + scrollCssJs
      + offlineJs
      + noCacheFetchJs
      + "if(window.__abVideoWatchInstalled)return;window.__abVideoWatchInstalled=true;"
      + "function syncVideo(){var vids=document.querySelectorAll('video');"
      + "var anyPlaying=false;for(var i=0;i<vids.length;i++){if(!vids[i].paused&&!vids[i].ended&&vids[i].readyState>=2){anyPlaying=true;break;}}"
      + "if(document.fullscreenElement){anyPlaying=true;}"
      + "if(window.__AppBuilderRuntimeBridge){window.__AppBuilderRuntimeBridge.onVideoStateChanged(anyPlaying);}}"
      + "function pickText(selList){for(var i=0;i<selList.length;i++){var el=document.querySelector(selList[i]);if(el&&el.textContent&&el.textContent.trim()){return el.textContent.trim().slice(0,90);}}return '';}"
      + "function resolveArtwork(ref){try{var raw='';"
      + "if(ref&&ref.getAttribute){raw=ref.getAttribute('data-artwork')||ref.getAttribute('poster')||'';}"
      + "if(!raw&&navigator.mediaSession&&navigator.mediaSession.metadata&&navigator.mediaSession.metadata.artwork&&navigator.mediaSession.metadata.artwork.length){var list=navigator.mediaSession.metadata.artwork;raw=list[list.length-1].src||'';}"
      + "if(!raw){var im=document.querySelector('[data-media-artwork],.now-playing-cover img,.player-cover img');if(im&&im.src)raw=im.src;}"
      + "if(!raw){var og=document.querySelector('meta[property=\\\"og:image\\\"]');if(og&&og.content)raw=og.content;}"
      + "if(!raw)return '';"
      + "return new URL(raw,location.href).href;}catch(e){return '';}}"
      + "var __abLastMediaPush=0;"
      + "function syncAudio(target,evType){"
      + "var els=document.querySelectorAll('audio,video');"
      + "var active=null;for(var i=0;i<els.length;i++){if(!els[i].paused&&!els[i].ended){active=els[i];break;}}"
      + "var playing=!!active;"
      + "if(playing){window.__abMediaClosedByUser=false;}"
      + "if(!playing&&window.__abMediaClosedByUser){return;}"
      + "if(!playing&&!window.__abLastActiveAudio&&evType!=='play'&&evType!=='playing'){return;}"
      + "if(!playing&&target&&target.tagName!=='AUDIO'&&target.tagName!=='VIDEO')return;"
      + "var now=Date.now();"
      + "if(evType==='timeupdate'&&playing&&(now-__abLastMediaPush<2000))return;"
      + "__abLastMediaPush=now;"
      + "var ref=active||target||window.__abLastActiveAudio;"
      + "var title=(ref&&ref.getAttribute&&ref.getAttribute('data-title'))||(navigator.mediaSession&&navigator.mediaSession.metadata&&navigator.mediaSession.metadata.title)||pickText(['[data-media-title]','.now-playing-title','.track-title','.surah-name','.player-title','.audio-title'])||document.title||'" + APP_NAME + "';"
      + "var artist=(ref&&ref.getAttribute&&ref.getAttribute('data-artist'))||(navigator.mediaSession&&navigator.mediaSession.metadata&&navigator.mediaSession.metadata.artist)||pickText(['[data-media-artist]','.now-playing-artist','.reciter-name','.artist-name','.player-subtitle'])||'" + APP_NAME + "';"
      + "var artwork=resolveArtwork(ref);"
      + "var posMs=(ref&&isFinite(ref.currentTime))?Math.max(0,Math.round(ref.currentTime*1000)):0;"
      + "var durMs=(ref&&isFinite(ref.duration)&&ref.duration>0)?Math.round(ref.duration*1000):0;"
      + "if(active)window.__abLastActiveAudio=active;else if(target)window.__abLastActiveAudio=target;"
      + "if(window.__AppBuilderRuntimeBridge){if(window.__AppBuilderRuntimeBridge.onMediaStateChangedRich){window.__AppBuilderRuntimeBridge.onMediaStateChangedRich(playing,String(title),String(artist),String(artwork),posMs,durMs);}else{window.__AppBuilderRuntimeBridge.onMediaStateChanged(playing,title,artist);}}}"
      + "window.__abDispatchMediaCommand=function(cmd){"
      + "var ev=new CustomEvent('appbuilder:media-command',{detail:{command:cmd},cancelable:true});"
      + "document.dispatchEvent(ev);"
      + "var el=window.__abLastActiveAudio||document.querySelector('audio,video');"
      + "if(cmd==='play'&&el){window.__abMediaClosedByUser=false;el.play().catch(function(){});}"
      + "else if(cmd==='pause'&&el){el.pause();}"
      + "else if(cmd==='rewind'&&el){el.currentTime=Math.max(0,(el.currentTime||0)-10);syncAudio(el,'seeked');}"
      + "else if(cmd==='forward'&&el){var d=(isFinite(el.duration)&&el.duration>0)?el.duration:Infinity;el.currentTime=Math.min(d,(el.currentTime||0)+10);syncAudio(el,'seeked');}"
      + "else if(cmd&&cmd.indexOf('seek:')===0&&el){var ms=Number(cmd.slice(5));if(isFinite(ms)&&ms>=0){el.currentTime=ms/1000;syncAudio(el,'seeked');}}"
      + "else if(cmd==='close'||cmd==='stop'){window.__abMediaClosedByUser=true;document.querySelectorAll('audio,video').forEach(function(m){try{m.pause();m.currentTime=0;}catch(e){}});window.__abLastActiveAudio=null;}"
      + "else if(cmd==='next'){var nb=document.querySelector('[data-media-next],.next-btn,#nextBtn,.btn-next');if(nb)nb.click();}"
      + "else if(cmd==='prev'){var pb=document.querySelector('[data-media-prev],.prev-btn,#prevBtn,.btn-prev');if(pb)pb.click();}"
      + "};"
      + "window.__abVideoScaleMode=" + ("fill".equals(currentVideoScaleMode) ? "'fill'" : "'fit'") + ";"
      + "window.__abApplyVideoScale=function(m){var mode=(m==='fill')?'fill':'fit';window.__abVideoScaleMode=mode;var objFit=(mode==='fill')?'cover':'contain';var st=document.getElementById('__ab_video_edge_css');if(!st){st=document.createElement('style');st.id='__ab_video_edge_css';(document.head||document.documentElement).appendChild(st);}st.textContent='video:fullscreen,video:-webkit-full-screen,:-webkit-full-screen video,:fullscreen video{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;object-fit:'+objFit+'!important;background:#000!important;} html:has(:fullscreen),body:has(:fullscreen){margin:0!important;padding:0!important;overflow:hidden!important;background:#000!important;}';};"
      + "try{var _sm=(window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.getVideoScaleMode)?window.__AppBuilderRuntimeBridge.getVideoScaleMode():window.__abVideoScaleMode;window.__abApplyVideoScale(_sm);}catch(e){window.__abApplyVideoScale(window.__abVideoScaleMode);}"
      + "window.AppBuilderNative={requestServicePermission:function(p){if(window.__AppBuilderRuntimeBridge)window.__AppBuilderRuntimeBridge.requestServicePermission(p);},media:{update:function(o){o=o||{};if(window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.onMediaStateChangedRich){window.__AppBuilderRuntimeBridge.onMediaStateChangedRich(!!o.playing,String(o.title||''),String(o.artist||''),String(o.artworkUrl||''),Math.max(0,Number(o.positionMs)||0),Math.max(0,Number(o.durationMs)||0));}},close:function(){window.__abMediaClosedByUser=true;document.querySelectorAll('audio,video').forEach(function(m){try{m.pause();m.currentTime=0;}catch(e){}});window.__abLastActiveAudio=null;if(window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.closeMediaSession){window.__AppBuilderRuntimeBridge.closeMediaSession();}}},getRemoteIconUrl:function(){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.getRemoteIconUrl?window.__AppBuilderRuntimeBridge.getRemoteIconUrl():'';},getRemoteIconVersion:function(){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.getRemoteIconVersion?window.__AppBuilderRuntimeBridge.getRemoteIconVersion():1;},getVideoScaleMode:function(){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.getVideoScaleMode?window.__AppBuilderRuntimeBridge.getVideoScaleMode():(window.__abVideoScaleMode||'fit');},setVideoScaleMode:function(m){var next=(m==='fill')?'fill':'fit';if(window.__abApplyVideoScale)window.__abApplyVideoScale(next);if(window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.setVideoScaleMode)window.__AppBuilderRuntimeBridge.setVideoScaleMode(next);},isScreenshotProtected:function(){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.isScreenshotProtected?window.__AppBuilderRuntimeBridge.isScreenshotProtected():false;},isFileSharingEnabled:function(){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.isFileSharingEnabled?window.__AppBuilderRuntimeBridge.isFileSharingEnabled():false;},shareText:function(title,text,url){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.shareText?window.__AppBuilderRuntimeBridge.shareText(String(title||''),String(text||''),String(url||'')):false;},shareLink:function(title,url,text){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.shareLink?window.__AppBuilderRuntimeBridge.shareLink(String(title||''),String(url||''),String(text||'')):false;},shareFile:function(url,name,mime,caption){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.shareFile?window.__AppBuilderRuntimeBridge.shareFile(String(url||''),String(name||''),String(mime||''),String(caption||'')):false;},shareFiles:function(urls,names,mimes,caption){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.shareFiles?window.__AppBuilderRuntimeBridge.shareFiles(JSON.stringify(urls||[]),JSON.stringify(names||[]),JSON.stringify(mimes||[]),String(caption||'')):false;},shareBase64File:function(b64,name,mime,caption){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.shareBase64File?window.__AppBuilderRuntimeBridge.shareBase64File(String(b64||''),String(name||''),String(mime||''),String(caption||'')):false;},shareBase64Files:function(items,caption){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.shareBase64Files?window.__AppBuilderRuntimeBridge.shareBase64Files(JSON.stringify(items||[]),String(caption||'')):false;},openLink:function(url,mode){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.openLink?window.__AppBuilderRuntimeBridge.openLink(String(url||''),String(mode||'')):false;}${opts.downloadManagerEnabled ? ",downloadFile:function(url,fileName,mime,force){try{return JSON.parse(window.__AppBuilderRuntimeBridge.startDownload(String(url||''),String(fileName||''),String(mime||''),!!force));}catch(e){return {ok:false,error:'Bridge error'};}},downloads:{isEnabled:function(){return !!(window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.isDownloadManagerEnabled&&window.__AppBuilderRuntimeBridge.isDownloadManagerEnabled());},start:function(url,opts){opts=opts||{};try{return JSON.parse(window.__AppBuilderRuntimeBridge.startDownload(String(url||''),String(opts.fileName||''),String(opts.mimeType||''),!!opts.force));}catch(e){return {ok:false,error:'Bridge error'};}},pause:function(id){if(window.__AppBuilderRuntimeBridge)window.__AppBuilderRuntimeBridge.pauseDownload(String(id||''));},resume:function(id){if(window.__AppBuilderRuntimeBridge)window.__AppBuilderRuntimeBridge.resumeDownload(String(id||''));},cancel:function(id){if(window.__AppBuilderRuntimeBridge)window.__AppBuilderRuntimeBridge.cancelDownload(String(id||''));},retry:function(id){if(window.__AppBuilderRuntimeBridge)window.__AppBuilderRuntimeBridge.retryDownload(String(id||''));},open:function(id){return !!(window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.openDownload(String(id||'')));},share:function(id){return !!(window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.shareDownload(String(id||'')));},remove:function(id){return !!(window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.removeDownload(String(id||'')));},clearCompleted:function(){return window.__AppBuilderRuntimeBridge?window.__AppBuilderRuntimeBridge.clearCompletedDownloads():0;},list:function(){try{return JSON.parse(window.__AppBuilderRuntimeBridge.listDownloads()||'[]');}catch(e){return [];}},pickFolder:function(){if(window.__AppBuilderRuntimeBridge)window.__AppBuilderRuntimeBridge.pickDownloadFolder();},getFolder:function(){try{return JSON.parse(window.__AppBuilderRuntimeBridge.getDownloadFolder()||'{}');}catch(e){return {custom:false,name:''};}},resetFolder:function(){if(window.__AppBuilderRuntimeBridge)window.__AppBuilderRuntimeBridge.resetDownloadFolder();},openUI:function(){if(window.__AppBuilderRuntimeBridge)window.__AppBuilderRuntimeBridge.openDownloadsUI();}}" : ''}${opts.autoNotificationsEnabled ? ",scheduleAlert:function(id,ms,t,b,s,r){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.scheduleAutoAlert?window.__AppBuilderRuntimeBridge.scheduleAutoAlert(id|0,Number(ms)||0,String(t||''),String(b||''),String(s||'generic'),Number(r)||0):false;},cancelAlert:function(id){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.cancelAutoAlert?window.__AppBuilderRuntimeBridge.cancelAutoAlert(id|0):false;},scheduleAlertsBatch:function(list){return window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.scheduleAutoAlertsBatch?window.__AppBuilderRuntimeBridge.scheduleAutoAlertsBatch(typeof list==='string'?list:JSON.stringify(list||[])):0;}" : ''}};"
      + "function __abNotifyRoute(){try{if(window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.onRouteChanged){window.__AppBuilderRuntimeBridge.onRouteChanged(window.location.href||'');}}catch(e){}}"
      + "__abNotifyRoute();window.addEventListener('hashchange',__abNotifyRoute);window.addEventListener('popstate',__abNotifyRoute);"
      + "if(!window.__abHistWrapped){window.__abHistWrapped=true;try{var _ps=history.pushState;if(_ps){history.pushState=function(){var r=_ps.apply(this,arguments);__abNotifyRoute();return r;};}var _rs=history.replaceState;if(_rs){history.replaceState=function(){var r=_rs.apply(this,arguments);__abNotifyRoute();return r;};}}catch(e){}}"
      + (currentFileSharing ? "if(!window.__abShareWrapped){window.__abShareWrapped=true;try{navigator.canShare=function(){return true;};navigator.share=function(data){return new Promise(function(resolve,reject){try{data=data||{};if(data.files&&data.files.length>1){Promise.all(Array.from(data.files).slice(0,10).map(function(f){return new Promise(function(res,rej){var rd=new FileReader();rd.onload=function(){res({data:String(rd.result||''),name:f.name||'shared_file',mime:f.type||''});};rd.onerror=function(){rej(new Error('Read failed'));};rd.readAsDataURL(f);});})).then(function(items){var ok=window.AppBuilderNative.shareBase64Files(items,data.text||data.title||'');ok?resolve():reject(new Error('Share disabled'));}).catch(reject);return;}if(data.files&&data.files.length===1){var f=data.files[0];var rd=new FileReader();rd.onload=function(){var ok=window.AppBuilderNative.shareBase64File(String(rd.result||''),f.name||'shared_file',f.type||'',data.text||data.title||'');ok?resolve():reject(new Error('Share disabled'));};rd.onerror=function(){reject(new Error('Read failed'));};rd.readAsDataURL(f);return;}if(window.AppBuilderNative.shareText(data.title||'',data.text||'',data.url||'')){resolve();}else{reject(new Error('Share disabled'));}}catch(err){reject(err);}});};}catch(e){}}" : "")
      + (currentLinkHandling ? "if(!window.__abLinkClickWrapped){window.__abLinkClickWrapped=true;document.addEventListener('click',function(ev){try{var a=ev.target&&ev.target.closest?ev.target.closest('a[href]'):null;if(!a)return;var href=a.getAttribute('href')||'';if(!href||href.charAt(0)==='#'||/^javascript:/i.test(href))return;var isBlank=a.getAttribute('target')==='_blank';var isSocial=/^(fb|instagram|tg|vnd\\\\.youtube|whatsapp|tel|mailto|sms):/i.test(href)||/(facebook\\\\.com|fb\\\\.com|instagram\\\\.com|t\\\\.me|telegram\\\\.me|youtube\\\\.com|youtu\\\\.be|wa\\\\.me|whatsapp\\\\.com)/i.test(href);if(isBlank||isSocial){ev.preventDefault();window.AppBuilderNative.openLink(a.href||href,'');}}catch(e){}},true);}" : "")
      ${opts.smartServicesEnabled ? `+ "if(window.AppBuilderSmartServicesBridge&&!window.AppBuilderSmartServices){window.AppBuilderSmartServices={isNative:function(){return true;},openPrayerTimes:function(){window.AppBuilderSmartServicesBridge.openPrayerTimes();},openSettings:function(){window.AppBuilderSmartServicesBridge.openSettings();},getPrayerTimes:function(){try{return JSON.parse(window.AppBuilderSmartServicesBridge.getPrayerTimesJson()||'{}');}catch(e){return {};}},stopAdhan:function(){window.AppBuilderSmartServicesBridge.stopAdhan();},setCity:function(n,lat,lng,tz){window.AppBuilderSmartServicesBridge.setCity(String(n||''),Number(lat)||0,Number(lng)||0,Number(tz)||0);},requestDeviceLocation:function(){window.AppBuilderSmartServicesBridge.requestDeviceLocation();},setPrayerAdhanEnabled:function(k,e){window.AppBuilderSmartServicesBridge.setPrayerAdhanEnabled(String(k||''),!!e);},setPrayerNotifEnabled:function(k,e){window.AppBuilderSmartServicesBridge.setPrayerNotifEnabled(String(k||''),!!e);},setSoundSettings:function(m,id){window.AppBuilderSmartServicesBridge.setSoundSettings(String(m||''),String(id||''));},setUserConsent:function(g){window.AppBuilderSmartServicesBridge.setUserConsent(!!g);},scheduleAlert:function(id,t,b,ms,ex){window.AppBuilderSmartServicesBridge.scheduleAlert(id|0,String(t||''),String(b||''),Number(ms)||0,!!ex);},cancelAlert:function(id){window.AppBuilderSmartServicesBridge.cancelAlert(id|0);}};}"` : ''}
      ${opts.monetizationEnabled ? `+ "if(window.AppBuilderAdsBridge&&!window.AppBuilderAds){window.AppBuilderAds={enabled:true,isEnabled:function(){return !!window.AppBuilderAdsBridge.isEnabled();},isTestMode:function(){return !!window.AppBuilderAdsBridge.isTestMode();},showBanner:function(){window.AppBuilderAdsBridge.showBanner();},hideBanner:function(){window.AppBuilderAdsBridge.hideBanner();},showInterstitial:function(){window.AppBuilderAdsBridge.showInterstitial();},showRewarded:function(cb){window.__abOnAdReward=typeof cb==='function'?cb:null;window.AppBuilderAdsBridge.showRewarded();},showNative:function(){window.AppBuilderAdsBridge.showNative();},hideNative:function(){window.AppBuilderAdsBridge.hideNative();},showAppOpen:function(){window.AppBuilderAdsBridge.showAppOpen();}};}"` : ''}
      + "function bind(v){if(v.__abBound)return;v.__abBound=true;"
      + "if(v.tagName==='VIDEO'){['play','playing','pause','ended','webkitbeginfullscreen','webkitendfullscreen'].forEach(function(e){v.addEventListener(e,syncVideo,true);});}"
      + "['play','playing','pause','ended','loadedmetadata','durationchange','seeked','timeupdate'].forEach(function(e){v.addEventListener(e,function(){syncAudio(v,e);},true);});}"
      + "document.querySelectorAll('video,audio').forEach(bind);"
      + "document.addEventListener('fullscreenchange',syncVideo,true);"
      + "document.addEventListener('visibilitychange',function(){if(!document.hidden&&window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.onForegroundResume){window.__AppBuilderRuntimeBridge.onForegroundResume();}});"
      + "window.addEventListener('focus',function(){if(window.__AppBuilderRuntimeBridge&&window.__AppBuilderRuntimeBridge.onForegroundResume){window.__AppBuilderRuntimeBridge.onForegroundResume();}});"
      + "var obs=new MutationObserver(function(){document.querySelectorAll('video,audio').forEach(bind);});"
      + "obs.observe(document.documentElement||document.body,{childList:true,subtree:true});"
      + "})();";
    view.evaluateJavascript(js, null);
  }

  private static boolean isUrlScreenshotProtected(String rawUrl) {
    if (!currentScreenshotProtect) return false;
    String rules = currentProtectedPages == null ? "" : currentProtectedPages.trim();
    if (rules.isEmpty() || "*".equals(rules)) return true;
    String candidate = (rawUrl == null ? "" : rawUrl).trim().toLowerCase(Locale.US);
    if (candidate.isEmpty()) return false;
    String[] tokens = rules.split("[,\\\\n]+");
    for (String tok : tokens) {
      String rule = tok.trim().toLowerCase(Locale.US);
      if (rule.isEmpty()) continue;
      if ("*".equals(rule)) return true;
      if (candidate.contains(rule)) return true;
    }
    return false;
  }

  private static void applyScreenshotProtection(final Activity activity, final String rawUrl) {
    if (activity == null) return;
    final boolean shouldProtect = isUrlScreenshotProtected(rawUrl);
    MAIN.post(() -> {
      try {
        Window w = activity.getWindow();
        if (w == null) return;
        if (shouldProtect) {
          w.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        } else {
          w.clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
      } catch (Throwable ignored) {}
    });
  }

  private static String sanitizeShareFileName(String rawName, String mimeType) {
    String clean = (rawName == null ? "" : rawName).replaceAll("[^a-zA-Z0-9._-]", "_");
    while (clean.contains("..")) clean = clean.replace("..", "_");
    if (clean.isEmpty() || clean.startsWith(".")) {
      clean = "shared_" + System.currentTimeMillis();
    }
    if (!clean.contains(".") && mimeType != null && !mimeType.isEmpty()) {
      String ext = android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType.toLowerCase(Locale.US));
      if (ext != null && !ext.isEmpty()) clean = clean + "." + ext;
      else if (mimeType.startsWith("image/")) clean = clean + ".png";
      else if (mimeType.startsWith("video/")) clean = clean + ".mp4";
    }
    if (clean.length() > 96) {
      int dot = clean.lastIndexOf('.');
      String ext = dot > 0 ? clean.substring(dot) : "";
      clean = clean.substring(0, Math.max(10, 96 - ext.length())) + ext;
    }
    return clean;
  }

  private static void cleanupOldShareFiles(File dir) {
    try {
      File[] files = dir.listFiles();
      if (files == null) return;
      long cutoff = System.currentTimeMillis() - 24L * 60L * 60L * 1000L;
      for (File f : files) {
        if (f.isFile() && f.lastModified() < cutoff) f.delete();
      }
    } catch (Throwable ignored) {}
  }

  private static void launchNativeTextShare(Activity activity, String title, String text, String url) {
    if (activity == null) return;
    try {
      StringBuilder body = new StringBuilder();
      if (text != null && !text.trim().isEmpty()) body.append(text.trim());
      if (url != null && !url.trim().isEmpty()) {
        if (body.length() > 0) body.append("\\n");
        body.append(url.trim());
      }
      if (body.length() == 0 && title != null && !title.trim().isEmpty()) {
        body.append(title.trim());
      }
      if (body.length() == 0) return;
      Intent share = new Intent(Intent.ACTION_SEND);
      share.setType("text/plain");
      if (title != null && !title.trim().isEmpty()) {
        share.putExtra(Intent.EXTRA_SUBJECT, title.trim());
      }
      share.putExtra(Intent.EXTRA_TEXT, body.toString());
      Intent chooser = Intent.createChooser(share, "مشاركة عبر");
      chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      activity.startActivity(chooser);
    } catch (Throwable ignored) {}
  }

  private static void launchFileIntentWithProvider(Activity activity, File sharedFile, String mimeType, String caption) {
    MAIN.post(() -> {
      try {
        String authority = activity.getPackageName() + ".abshareprovider";
        Uri contentUri = Uri.parse("content://" + authority + "/" + Uri.encode(sharedFile.getName()));
        String resolvedMime = (mimeType != null && !mimeType.trim().isEmpty()) ? mimeType.trim() : guessMediaMime(sharedFile.getName());
        if (resolvedMime == null || resolvedMime.trim().isEmpty()) resolvedMime = "*/*";
        Intent share = new Intent(Intent.ACTION_SEND);
        share.setType(resolvedMime);
        share.putExtra(Intent.EXTRA_STREAM, contentUri);
        if (caption != null && !caption.trim().isEmpty()) {
          share.putExtra(Intent.EXTRA_TEXT, caption.trim());
        }
        share.setClipData(ClipData.newRawUri(sharedFile.getName(), contentUri));
        share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        Intent chooser = Intent.createChooser(share, "مشاركة الملف عبر");
        chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        activity.startActivity(chooser);
      } catch (Throwable ignored) {}
    });
  }

  private static void launchNativeBase64FileShareAsync(final Activity activity, final String base64Data, final String fileName, final String mimeType, final String caption) {
    if (activity == null || base64Data == null || base64Data.trim().isEmpty()) return;
    Thread t = new Thread(() -> {
      try {
        String payload = base64Data.trim();
        String detectedMime = mimeType == null ? "" : mimeType.trim();
        if (payload.startsWith("data:") && payload.contains(",")) {
          int comma = payload.indexOf(',');
          String header = payload.substring(5, comma);
          int semi = header.indexOf(';');
          if (detectedMime.isEmpty()) {
            detectedMime = semi > 0 ? header.substring(0, semi) : header;
          }
          payload = payload.substring(comma + 1);
        }
        byte[] bytes = android.util.Base64.decode(payload, android.util.Base64.DEFAULT);
        if (bytes == null || bytes.length == 0 || bytes.length > 40 * 1024 * 1024) return;
        File dir = new File(activity.getCacheDir(), "ab_share");
        if (!dir.exists()) dir.mkdirs();
        cleanupOldShareFiles(dir);
        String safeName = sanitizeShareFileName(fileName, detectedMime);
        File out = new File(dir, safeName);
        try (FileOutputStream fos = new FileOutputStream(out)) {
          fos.write(bytes);
        }
        launchFileIntentWithProvider(activity, out, detectedMime, caption);
      } catch (Throwable ignored) {}
    }, "appbuilder-share-b64");
    t.setDaemon(true);
    t.start();
  }

  private static void launchNativeUrlFileShareAsync(final Activity activity, final String fileUrl, final String fileName, final String mimeType, final String caption) {
    if (activity == null || fileUrl == null || fileUrl.trim().isEmpty()) return;
    final String target = fileUrl.trim();
    if (target.startsWith("data:")) {
      launchNativeBase64FileShareAsync(activity, target, fileName, mimeType, caption);
      return;
    }
    Thread t = new Thread(() -> {
      HttpURLConnection conn = null;
      try {
        String lower = target.toLowerCase(Locale.US);
        String detectedMime = mimeType == null ? "" : mimeType.trim();
        File dir = new File(activity.getCacheDir(), "ab_share");
        if (!dir.exists()) dir.mkdirs();
        cleanupOldShareFiles(dir);
        String fallbackName = fileName;
        if (fallbackName == null || fallbackName.trim().isEmpty()) {
          String p = Uri.parse(target).getLastPathSegment();
          fallbackName = (p != null && !p.isEmpty()) ? p : ("shared_" + System.currentTimeMillis());
        }
        String safeName = sanitizeShareFileName(fallbackName, detectedMime);
        File out = new File(dir, safeName);

        if (lower.startsWith("file:///android_asset/")) {
          String assetPath = target.substring("file:///android_asset/".length());
          int q = assetPath.indexOf('?');
          if (q >= 0) assetPath = assetPath.substring(0, q);
          try (InputStream is = activity.getAssets().open(assetPath);
               FileOutputStream fos = new FileOutputStream(out)) {
            byte[] buf = new byte[16384];
            int n;
            int total = 0;
            while ((n = is.read(buf)) > 0) {
              total += n;
              if (total > 40 * 1024 * 1024) return;
              fos.write(buf, 0, n);
            }
          }
        } else if (lower.startsWith("http://") || lower.startsWith("https://")) {
          URL u = new URL(target);
          conn = (HttpURLConnection) u.openConnection();
          conn.setConnectTimeout(10000);
          conn.setReadTimeout(25000);
          conn.setInstanceFollowRedirects(true);
          int code = conn.getResponseCode();
          if (code < 200 || code >= 300) return;
          if (detectedMime.isEmpty()) {
            String ct = conn.getContentType();
            if (ct != null && !ct.isEmpty()) {
              int semi = ct.indexOf(';');
              detectedMime = (semi > 0 ? ct.substring(0, semi) : ct).trim();
            }
          }
          try (InputStream is = conn.getInputStream();
               FileOutputStream fos = new FileOutputStream(out)) {
            byte[] buf = new byte[16384];
            int n;
            int total = 0;
            while ((n = is.read(buf)) > 0) {
              total += n;
              if (total > 40 * 1024 * 1024) return;
              fos.write(buf, 0, n);
            }
          }
        } else {
          return;
        }
        launchFileIntentWithProvider(activity, out, detectedMime, caption);
      } catch (Throwable ignored) {
      } finally {
        if (conn != null) conn.disconnect();
      }
    }, "appbuilder-share-url");
    t.setDaemon(true);
    t.start();
  }

  private static String resolveCommonMime(List<String> mimes) {
    if (mimes == null || mimes.isEmpty()) return "*/*";
    String first = mimes.get(0);
    if (first == null || first.isEmpty()) return "*/*";
    String prefix = first.contains("/") ? first.substring(0, first.indexOf('/') + 1) : "";
    boolean allExact = true;
    boolean allSamePrefix = !prefix.isEmpty();
    for (String m : mimes) {
      if (!first.equalsIgnoreCase(m)) allExact = false;
      if (m == null || !m.toLowerCase(Locale.US).startsWith(prefix)) allSamePrefix = false;
    }
    if (allExact) return first;
    if (allSamePrefix) return prefix + "*";
    return "*/*";
  }

  private static void launchMultipleFileIntentWithProvider(final Activity activity, final List<File> files, final List<String> mimes, final String caption) {
    if (activity == null || files == null || files.isEmpty()) return;
    MAIN.post(() -> {
      try {
        if (files.size() == 1) {
          launchFileIntentWithProvider(activity, files.get(0), mimes.isEmpty() ? "*/*" : mimes.get(0), caption);
          return;
        }
        String authority = activity.getPackageName() + ".abshareprovider";
        ArrayList<Uri> uris = new ArrayList<>();
        ClipData clip = null;
        for (File f : files) {
          Uri uri = Uri.parse("content://" + authority + "/" + Uri.encode(f.getName()));
          uris.add(uri);
          if (clip == null) {
            clip = ClipData.newRawUri(f.getName(), uri);
          } else {
            clip.addItem(new ClipData.Item(uri));
          }
        }
        Intent share = new Intent(Intent.ACTION_SEND_MULTIPLE);
        share.setType(resolveCommonMime(mimes));
        share.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
        if (caption != null && !caption.trim().isEmpty()) {
          share.putExtra(Intent.EXTRA_TEXT, caption.trim());
        }
        if (clip != null) share.setClipData(clip);
        share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        Intent chooser = Intent.createChooser(share, "مشاركة الملفات عبر");
        chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        activity.startActivity(chooser);
      } catch (Throwable ignored) {}
    });
  }

  private static void launchNativeMultipleBase64ShareAsync(final Activity activity, final String itemsJson, final String caption) {
    if (activity == null || itemsJson == null || itemsJson.trim().isEmpty()) return;
    Thread t = new Thread(() -> {
      try {
        JSONArray arr = new JSONArray(itemsJson);
        int limit = Math.min(arr.length(), 10);
        if (limit <= 0) return;
        File dir = new File(activity.getCacheDir(), "ab_share");
        if (!dir.exists()) dir.mkdirs();
        cleanupOldShareFiles(dir);
        List<File> saved = new ArrayList<>();
        List<String> mimes = new ArrayList<>();
        long totalBytes = 0L;
        for (int i = 0; i < limit; i++) {
          JSONObject obj = arr.optJSONObject(i);
          if (obj == null) continue;
          String payload = obj.optString("data", "").trim();
          if (payload.isEmpty()) continue;
          String detectedMime = obj.optString("mime", "").trim();
          String fileName = obj.optString("name", "shared_" + (i + 1));
          if (payload.startsWith("data:") && payload.contains(",")) {
            int comma = payload.indexOf(',');
            String header = payload.substring(5, comma);
            int semi = header.indexOf(';');
            if (detectedMime.isEmpty()) {
              detectedMime = semi > 0 ? header.substring(0, semi) : header;
            }
            payload = payload.substring(comma + 1);
          }
          byte[] bytes = android.util.Base64.decode(payload, android.util.Base64.DEFAULT);
          if (bytes == null || bytes.length == 0) continue;
          totalBytes += bytes.length;
          if (totalBytes > 50L * 1024L * 1024L) break;
          String safeName = sanitizeShareFileName(i + "_" + fileName, detectedMime);
          File out = new File(dir, safeName);
          try (FileOutputStream fos = new FileOutputStream(out)) {
            fos.write(bytes);
          }
          saved.add(out);
          mimes.add(detectedMime.isEmpty() ? guessMediaMime(safeName) : detectedMime);
        }
        launchMultipleFileIntentWithProvider(activity, saved, mimes, caption);
      } catch (Throwable ignored) {}
    }, "appbuilder-share-multi-b64");
    t.setDaemon(true);
    t.start();
  }

  private static void launchNativeMultipleUrlShareAsync(final Activity activity, final String urlsJson, final String namesJson, final String mimesJson, final String caption) {
    if (activity == null || urlsJson == null || urlsJson.trim().isEmpty()) return;
    Thread t = new Thread(() -> {
      try {
        JSONArray urls = new JSONArray(urlsJson);
        JSONArray names = (namesJson != null && !namesJson.isEmpty()) ? new JSONArray(namesJson) : new JSONArray();
        JSONArray mimesIn = (mimesJson != null && !mimesJson.isEmpty()) ? new JSONArray(mimesJson) : new JSONArray();
        int limit = Math.min(urls.length(), 10);
        if (limit <= 0) return;
        File dir = new File(activity.getCacheDir(), "ab_share");
        if (!dir.exists()) dir.mkdirs();
        cleanupOldShareFiles(dir);
        List<File> saved = new ArrayList<>();
        List<String> mimes = new ArrayList<>();
        long totalBytes = 0L;
        for (int i = 0; i < limit; i++) {
          String target = urls.optString(i, "").trim();
          String lower = target.toLowerCase(Locale.US);
          if (!lower.startsWith("http://") && !lower.startsWith("https://")) continue;
          String detectedMime = mimesIn.optString(i, "").trim();
          String fallbackName = names.optString(i, "").trim();
          if (fallbackName.isEmpty()) {
            String seg = Uri.parse(target).getLastPathSegment();
            fallbackName = (seg != null && !seg.isEmpty()) ? seg : ("shared_" + i);
          }
          HttpURLConnection conn = null;
          try {
            conn = (HttpURLConnection) new URL(target).openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(20000);
            conn.setInstanceFollowRedirects(true);
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) continue;
            if (detectedMime.isEmpty()) {
              String ct = conn.getContentType();
              if (ct != null && !ct.isEmpty()) {
                int semi = ct.indexOf(';');
                detectedMime = (semi > 0 ? ct.substring(0, semi) : ct).trim();
              }
            }
            String safeName = sanitizeShareFileName(i + "_" + fallbackName, detectedMime);
            File out = new File(dir, safeName);
            try (InputStream is = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(out)) {
              byte[] buf = new byte[16384];
              int n;
              while ((n = is.read(buf)) > 0) {
                totalBytes += n;
                if (totalBytes > 50L * 1024L * 1024L) break;
                fos.write(buf, 0, n);
              }
            }
            if (out.exists() && out.length() > 0L) {
              saved.add(out);
              mimes.add(detectedMime.isEmpty() ? guessMediaMime(safeName) : detectedMime);
            }
          } catch (Throwable ignored) {
          } finally {
            if (conn != null) conn.disconnect();
          }
        }
        launchMultipleFileIntentWithProvider(activity, saved, mimes, caption);
      } catch (Throwable ignored) {}
    }, "appbuilder-share-multi-url");
    t.setDaemon(true);
    t.start();
  }

  private static void showOrUpdateWebsiteBlockOverlay(final Activity activity, final String reason) {
    if (activity == null || activity.isFinishing()) return;
    MAIN.post(() -> {
      try {
        if (attachedWebView != null) {
          try { attachedWebView.stopLoading(); } catch (Throwable ignored) {}
          try { attachedWebView.loadUrl("about:blank"); } catch (Throwable ignored) {}
        }
        ViewGroup decor = (ViewGroup) activity.getWindow().getDecorView();
        if (websiteBlockOverlay != null && websiteBlockOverlay.getParent() != null) {
          decor.removeView(websiteBlockOverlay);
        }
        LinearLayout overlay = new LinearLayout(activity);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setGravity(Gravity.CENTER);
        overlay.setBackgroundColor(0xFF0B0F17);
        int pad = dpToPx(activity, 28);
        overlay.setPadding(pad, pad, pad, pad);
        overlay.setClickable(true);
        overlay.setFocusable(true);

        TextView badge = new TextView(activity);
        badge.setText("حماية أمنية نشطة");
        badge.setTextColor(0xFFFCA5A5);
        badge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        badge.setPadding(dpToPx(activity, 14), dpToPx(activity, 6), dpToPx(activity, 14), dpToPx(activity, 6));
        android.graphics.drawable.GradientDrawable badgeBg = new android.graphics.drawable.GradientDrawable();
        badgeBg.setColor(0x33DC2626);
        badgeBg.setCornerRadius(dpToPx(activity, 20));
        badge.setBackground(badgeBg);
        overlay.addView(badge);

        TextView title = new TextView(activity);
        title.setText("تم إيقاف تحميل محتوى الموقع");
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        title.setGravity(Gravity.CENTER);
        title.setPadding(0, dpToPx(activity, 16), 0, dpToPx(activity, 8));
        overlay.addView(title);

        TextView msg = new TextView(activity);
        String body = (reason != null && !reason.trim().isEmpty())
          ? reason.trim()
          : "تم تعليق هذا الموقع مؤقتاً بعد اكتشاف مخاطر أمنية أو سياسات استخدام جديدة أثناء المراقبة المستمرة.";
        msg.setText(body);
        msg.setTextColor(0xFFCBD5E1);
        msg.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        msg.setGravity(Gravity.CENTER);
        msg.setPadding(0, 0, 0, dpToPx(activity, 20));
        overlay.addView(msg);

        TextView retry = new TextView(activity);
        retry.setText("إعادة التحقق");
        retry.setTextColor(Color.WHITE);
        retry.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        retry.setPadding(dpToPx(activity, 22), dpToPx(activity, 10), dpToPx(activity, 22), dpToPx(activity, 10));
        android.graphics.drawable.GradientDrawable btnBg = new android.graphics.drawable.GradientDrawable();
        btnBg.setColor(0xFF059669);
        btnBg.setCornerRadius(dpToPx(activity, 10));
        retry.setBackground(btnBg);
        retry.setOnClickListener(v -> triggerImmediateSyncCheck(activity));
        overlay.addView(retry);

        websiteBlockOverlay = overlay;
        decor.addView(overlay, new FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT,
          ViewGroup.LayoutParams.MATCH_PARENT
        ));
      } catch (Throwable ignored) {}
    });
  }

  private static void hideWebsiteBlockOverlay(final Activity activity) {
    MAIN.post(() -> {
      try {
        if (websiteBlockOverlay != null && websiteBlockOverlay.getParent() instanceof ViewGroup) {
          ((ViewGroup) websiteBlockOverlay.getParent()).removeView(websiteBlockOverlay);
        }
        websiteBlockOverlay = null;
      } catch (Throwable ignored) {}
    });
  }

  private static boolean isExternalOrSocialScheme(String lowerUrl) {
    return lowerUrl.startsWith("fb:")
      || lowerUrl.startsWith("instagram:")
      || lowerUrl.startsWith("tg:")
      || lowerUrl.startsWith("vnd.youtube:")
      || lowerUrl.startsWith("whatsapp:")
      || lowerUrl.startsWith("tel:")
      || lowerUrl.startsWith("mailto:")
      || lowerUrl.startsWith("sms:");
  }

  private static boolean isSocialWebUrl(String hostLower) {
    if (hostLower == null || hostLower.isEmpty()) return false;
    return hostLower.endsWith("facebook.com") || hostLower.equals("fb.com") || hostLower.endsWith(".fb.com")
      || hostLower.endsWith("instagram.com") || hostLower.equals("instagr.am")
      || hostLower.equals("t.me") || hostLower.endsWith(".t.me") || hostLower.endsWith("telegram.me") || hostLower.endsWith("telegram.org")
      || hostLower.endsWith("youtube.com") || hostLower.equals("youtu.be")
      || hostLower.equals("wa.me") || hostLower.endsWith("whatsapp.com")
      || hostLower.endsWith("twitter.com") || hostLower.equals("x.com") || hostLower.endsWith("tiktok.com");
  }

  private static boolean isSameAppHost(String rawUrl) {
    try {
      if (rawUrl == null) return true;
      String lower = rawUrl.toLowerCase(Locale.US);
      if (lower.startsWith("file:///android_asset/") || lower.startsWith("about:") || lower.startsWith("data:") || lower.startsWith("blob:")) {
        return true;
      }
      if (BASE_URL != null && !BASE_URL.isEmpty()) {
        String baseHost = Uri.parse(BASE_URL).getHost();
        String targetHost = Uri.parse(rawUrl).getHost();
        if (baseHost != null && targetHost != null && baseHost.equalsIgnoreCase(targetHost)) {
          return true;
        }
      }
    } catch (Throwable ignored) {}
    return false;
  }

  private static boolean handleWebViewLinkNavigation(final Activity activity, final WebView view, final String rawUrl) {
    if (!currentLinkHandling || activity == null || rawUrl == null || rawUrl.trim().isEmpty()) {
      return false;
    }
    final String url = rawUrl.trim();
    final String lower = url.toLowerCase(Locale.US);
    if (lower.startsWith("javascript:")) return true;
    if (isExternalOrSocialScheme(lower)) {
      MAIN.post(() -> openExternalUrl(activity, url));
      return true;
    }
    if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
      return false;
    }
    if (isSameAppHost(url)) {
      return false;
    }
    if ("external".equals(currentLinkOpenMode)) {
      MAIN.post(() -> openExternalUrl(activity, url));
      return true;
    }
    if ("ask".equals(currentLinkOpenMode)) {
      MAIN.post(() -> showLinkOpenChoiceDialog(activity, url));
      return true;
    }
    // in_app mode: open external and social web links inside the built-in viewer dialog (with an external button)
    MAIN.post(() -> openInAppBrowserDialog(activity, url));
    return true;
  }

  private static void openExternalUrl(Activity activity, String rawUrl) {
    if (activity == null || rawUrl == null || rawUrl.trim().isEmpty()) return;
    try {
      String lower = rawUrl.trim().toLowerCase(Locale.US);
      if (!lower.startsWith("http://") && !lower.startsWith("https://") && !isExternalOrSocialScheme(lower)) {
        return;
      }
      Uri uri = Uri.parse(rawUrl.trim());
      Intent intent = new Intent(Intent.ACTION_VIEW, uri);
      intent.addCategory(Intent.CATEGORY_BROWSABLE);
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      activity.startActivity(intent);
    } catch (Throwable ignored) {}
  }

  private static void showLinkOpenChoiceDialog(final Activity activity, final String url) {
    if (activity == null || activity.isFinishing()) return;
    try {
      String host = Uri.parse(url).getHost();
      AlertDialog.Builder b = new AlertDialog.Builder(activity);
      b.setTitle("كيف تريد فتح الرابط؟");
      b.setMessage(host != null && !host.isEmpty() ? host : url);
      b.setPositiveButton("داخل التطبيق", (d, w) -> openInAppBrowserDialog(activity, url));
      b.setNegativeButton("خارج التطبيق", (d, w) -> openExternalUrl(activity, url));
      b.setNeutralButton("إلغاء", null);
      b.show();
    } catch (Throwable ignored) {}
  }

  @SuppressLint("SetJavaScriptEnabled")
  private static void openInAppBrowserDialog(final Activity activity, final String url) {
    if (activity == null || activity.isFinishing()) return;
    try {
      final Dialog dlg = new Dialog(activity, android.R.style.Theme_Material_NoActionBar);
      if (isUrlScreenshotProtected(url) && dlg.getWindow() != null) {
        dlg.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
      }

      LinearLayout root = new LinearLayout(activity);
      root.setOrientation(LinearLayout.VERTICAL);
      root.setBackgroundColor(Color.parseColor("#0B0F17"));

      LinearLayout bar = new LinearLayout(activity);
      bar.setOrientation(LinearLayout.HORIZONTAL);
      bar.setGravity(Gravity.CENTER_VERTICAL);
      bar.setBackgroundColor(Color.parseColor("#111723"));
      bar.setPadding(dp(activity, 12), dp(activity, 10), dp(activity, 12), dp(activity, 10));

      TextView titleView = new TextView(activity);
      String host = Uri.parse(url).getHost();
      titleView.setText(host != null && !host.isEmpty() ? host : url);
      titleView.setTextColor(Color.WHITE);
      titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
      titleView.setTypeface(null, Typeface.BOLD);
      titleView.setSingleLine(true);
      LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
      bar.addView(titleView, tlp);

      TextView extBtn = new TextView(activity);
      extBtn.setText("خارجي");
      extBtn.setTextColor(Color.parseColor("#38BDF8"));
      extBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
      extBtn.setTypeface(null, Typeface.BOLD);
      extBtn.setPadding(dp(activity, 10), dp(activity, 6), dp(activity, 10), dp(activity, 6));
      extBtn.setOnClickListener(v -> {
        openExternalUrl(activity, url);
        try { dlg.dismiss(); } catch (Throwable ignored) {}
      });
      bar.addView(extBtn);

      TextView closeBtn = new TextView(activity);
      closeBtn.setText("إغلاق");
      closeBtn.setTextColor(Color.parseColor("#E2E8F0"));
      closeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
      closeBtn.setTypeface(null, Typeface.BOLD);
      closeBtn.setPadding(dp(activity, 10), dp(activity, 6), dp(activity, 6), dp(activity, 6));
      closeBtn.setOnClickListener(v -> {
        try { dlg.dismiss(); } catch (Throwable ignored) {}
      });
      bar.addView(closeBtn);

      ProgressBar prog = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
      prog.setMax(100);
      prog.setProgress(10);
      LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(activity, 3));

      final WebView inAppWeb = new WebView(activity);
      WebSettings ws = inAppWeb.getSettings();
      ws.setJavaScriptEnabled(true);
      ws.setDomStorageEnabled(true);
      ws.setLoadsImagesAutomatically(true);
      ws.setAllowFileAccess(false);
      inAppWeb.setWebChromeClient(new WebChromeClient() {
        @Override
        public void onProgressChanged(WebView view, int newProgress) {
          prog.setProgress(newProgress);
          prog.setVisibility(newProgress >= 100 ? View.GONE : View.VISIBLE);
        }
        @Override
        public void onReceivedTitle(WebView view, String t) {
          if (t != null && !t.trim().isEmpty()) titleView.setText(t.trim());
        }
      });
      inAppWeb.setWebViewClient(new WebViewClient() {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
          String u = req != null && req.getUrl() != null ? req.getUrl().toString() : "";
          String l = u.toLowerCase(Locale.US);
          if (isExternalOrSocialScheme(l)) {
            openExternalUrl(activity, u);
            return true;
          }
          if (l.startsWith("javascript:")) return true;
          return false;
        }
      });

      root.addView(bar);
      root.addView(prog, plp);
      root.addView(inAppWeb, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
      dlg.setContentView(root);
      dlg.setOnDismissListener(d -> {
        try {
          inAppWeb.stopLoading();
          inAppWeb.destroy();
        } catch (Throwable ignored) {}
      });
      dlg.show();
      inAppWeb.loadUrl(url);
    } catch (Throwable ignored) {
      openExternalUrl(activity, url);
    }
  }

  private static int dpToPx(Activity activity, int dp) {
    return Math.round(TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP, dp, activity.getResources().getDisplayMetrics()
    ));
  }

  private static String getEffectiveVideoScaleMode(Activity activity) {
    try {
      if (activity != null) {
        SharedPreferences sp = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String saved = sp.getString(PREF_VIDEO_SCALE_MODE, currentVideoScaleMode);
        if ("fill".equals(saved) || "fit".equals(saved)) return saved;
      }
    } catch (Throwable ignored) {}
    return "fill".equals(currentVideoScaleMode) ? "fill" : "fit";
  }

  private static void applyVideoScaleCssToWebView() {
    if (attachedWebView == null) return;
    final String mode = "fill".equals(currentVideoScaleMode) ? "fill" : "fit";
    try {
      attachedWebView.evaluateJavascript(
        "if(window.__abApplyVideoScale){window.__abApplyVideoScale('" + mode + "');}",
        null
      );
    } catch (Throwable ignored) {}
  }

  private static void applyVideoScaleMode(Activity activity, String mode, boolean persistUserPref) {
    final String next = "fill".equals(mode) ? "fill" : "fit";
    currentVideoScaleMode = next;
    if (persistUserPref && activity != null) {
      try {
        activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
          .edit()
          .putString(PREF_VIDEO_SCALE_MODE, next)
          .apply();
      } catch (Throwable ignored) {}
    }
    if (videoScaleToggleBtn != null) {
      videoScaleToggleBtn.setText("fill".equals(next) ? "ملء كامل (قص)" : "حفظ الأبعاد");
    }
    applyVideoScaleCssToWebView();
  }

  private static void scheduleScaleToggleFade(final TextView btn) {
    if (btn == null) return;
    if (hideScaleToggleRunnable != null) {
      MAIN.removeCallbacks(hideScaleToggleRunnable);
    }
    hideScaleToggleRunnable = () -> {
      try {
        if (videoScaleToggleBtn == btn) {
          btn.animate().alpha(0f).setDuration(300).withEndAction(() -> {
            if (videoScaleToggleBtn == btn) btn.setVisibility(View.GONE);
          }).start();
        }
      } catch (Throwable ignored) {}
    };
    MAIN.postDelayed(hideScaleToggleRunnable, 3500L);
  }

  @SuppressWarnings("deprecation")
  public static void enterVideoImmersiveFullscreen(Activity activity) {
    if (activity == null) return;
    Window window = activity.getWindow();
    if (window == null) return;
    try {
      window.addFlags(
        WindowManager.LayoutParams.FLAG_FULLSCREEN
          | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
          | WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS
      );
      window.setStatusBarColor(Color.TRANSPARENT);
      window.setNavigationBarColor(Color.TRANSPARENT);
      if (Build.VERSION.SDK_INT >= 29) {
        window.setNavigationBarContrastEnforced(false);
      }
      if (Build.VERSION.SDK_INT >= 28) {
        WindowManager.LayoutParams lp = window.getAttributes();
        if (!videoImmersiveActive) {
          savedCutoutMode = lp.layoutInDisplayCutoutMode;
        }
        lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        window.setAttributes(lp);
      }
      if (Build.VERSION.SDK_INT >= 30) {
        window.setDecorFitsSystemWindows(false);
        WindowInsetsController ctrl = window.getInsetsController();
        if (ctrl != null) {
          ctrl.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
          ctrl.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        }
      } else {
        window.getDecorView().setSystemUiVisibility(
          View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_FULLSCREEN
        );
      }
      videoImmersiveActive = true;
    } catch (Throwable ignored) {}
  }

  public static void exitVideoImmersiveFullscreen(Activity activity) {
    if (activity == null || !videoImmersiveActive) return;
    videoImmersiveActive = false;
    Window window = activity.getWindow();
    if (window == null) return;
    try {
      window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      if (Build.VERSION.SDK_INT >= 28 && savedCutoutMode >= 0) {
        WindowManager.LayoutParams lp = window.getAttributes();
        lp.layoutInDisplayCutoutMode = savedCutoutMode;
        window.setAttributes(lp);
        savedCutoutMode = -1;
      }
      applyStatusBarMode(activity, currentStatusBar);
    } catch (Throwable ignored) {}
  }

  private static void scheduleNavBarRehide(final Activity activity, final long delayMs) {
    if (activity == null) return;
    if (pendingNavRehide != null) {
      MAIN.removeCallbacks(pendingNavRehide);
    }
    final java.lang.ref.WeakReference<Activity> ref = new java.lang.ref.WeakReference<>(activity);
    pendingNavRehide = () -> {
      Activity a = ref.get();
      if (a == null || a.isFinishing()) return;
      if (Build.VERSION.SDK_INT >= 24 && a.isInMultiWindowMode()) return;
      try {
        if (videoImmersiveActive) {
          hideNavigationBarImmersive(a);
        } else {
          applyStatusBarMode(a, currentStatusBar);
        }
      } catch (Throwable ignored) {}
    };
    MAIN.postDelayed(pendingNavRehide, delayMs);
  }

  private static void installImmersiveNavBarListener(final Activity activity) {
    if (activity == null) return;
    synchronized (navListenerInstalled) {
      if (Boolean.TRUE.equals(navListenerInstalled.get(activity))) return;
      navListenerInstalled.put(activity, Boolean.TRUE);
    }
    try {
      Window window = activity.getWindow();
      if (window == null) return;
      final View decor = window.getDecorView();
      if (decor == null) return;

      if (Build.VERSION.SDK_INT >= 30) {
        decor.setOnApplyWindowInsetsListener((v, insets) -> {
          try {
            boolean imeVisible = insets.isVisible(WindowInsets.Type.ime());
            Boolean prevObj;
            synchronized (lastImeVisibleMap) {
              prevObj = lastImeVisibleMap.put(activity, Boolean.valueOf(imeVisible));
            }
            boolean wasImeVisible = Boolean.TRUE.equals(prevObj);
            if (wasImeVisible && !imeVisible) {
              scheduleNavBarRehide(activity, 180L);
            } else if (!imeVisible && insets.isVisible(WindowInsets.Type.navigationBars())) {
              scheduleNavBarRehide(activity, 2400L);
            }
          } catch (Throwable ignored) {}
          return v.onApplyWindowInsets(insets);
        });
      } else {
        decor.setOnSystemUiVisibilityChangeListener(visibility -> {
          try {
            if ((visibility & View.SYSTEM_UI_FLAG_HIDE_NAVIGATION) == 0) {
              scheduleNavBarRehide(activity, 2200L);
            }
          } catch (Throwable ignored) {}
        });
      }
    } catch (Throwable ignored) {}
  }

  @SuppressWarnings("deprecation")
  public static void hideNavigationBarImmersive(final Activity activity) {
    if (activity == null) return;
    Window window = activity.getWindow();
    if (window == null) return;
    try {
      window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
      window.setNavigationBarColor(Color.TRANSPARENT);
      if (Build.VERSION.SDK_INT >= 29) {
        window.setNavigationBarContrastEnforced(false);
      }
      if (Build.VERSION.SDK_INT >= 30) {
        WindowInsetsController ctrl = window.getInsetsController();
        if (ctrl != null) {
          ctrl.hide(WindowInsets.Type.navigationBars());
          ctrl.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        }
      } else {
        View decor = window.getDecorView();
        int flags = decor.getSystemUiVisibility();
        flags |= View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
          | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
          | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
          | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
        decor.setSystemUiVisibility(flags);
      }
    } catch (Throwable ignored) {}
  }

  @SuppressWarnings("deprecation")
  public static void applyStatusBarMode(Activity activity, String mode) {
    if (activity == null) return;
    currentStatusBar = mode == null ? "default" : mode;
    Window window = activity.getWindow();
    if (window == null) return;

    try {
      installImmersiveNavBarListener(activity);
      window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
      window.setNavigationBarColor(Color.TRANSPARENT);
      if (Build.VERSION.SDK_INT >= 29) {
        window.setNavigationBarContrastEnforced(false);
      }

      View decor = window.getDecorView();
      int keepLightStatusFlag = 0;
      if (Build.VERSION.SDK_INT >= 23 && decor != null) {
        keepLightStatusFlag = decor.getSystemUiVisibility() & View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
      }

      if ("hidden".equals(currentStatusBar)) {
        window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        if (Build.VERSION.SDK_INT >= 30) {
          WindowInsetsController ctrl = window.getInsetsController();
          if (ctrl != null) {
            ctrl.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
            ctrl.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
          }
        } else {
          decor.setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_FULLSCREEN
              | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
              | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
              | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
              | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
              | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
              | keepLightStatusFlag
          );
        }
      } else if ("transparent".equals(currentStatusBar)) {
        window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
        window.setStatusBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 30) {
          window.setDecorFitsSystemWindows(false);
          WindowInsetsController ctrl = window.getInsetsController();
          if (ctrl != null) {
            ctrl.show(WindowInsets.Type.statusBars());
            ctrl.hide(WindowInsets.Type.navigationBars());
            ctrl.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
          }
        } else {
          decor.setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
              | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
              | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
              | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
              | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
              | keepLightStatusFlag
          );
        }
      } else {
        // Always auto-hide the bottom navigation bar in sticky immersive mode, while keeping the status bar visible
        window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        if (Build.VERSION.SDK_INT >= 30) {
          window.setDecorFitsSystemWindows(true);
          WindowInsetsController ctrl = window.getInsetsController();
          if (ctrl != null) {
            ctrl.show(WindowInsets.Type.statusBars());
            ctrl.hide(WindowInsets.Type.navigationBars());
            ctrl.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
          }
        } else {
          decor.setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
              | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
              | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
              | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
              | keepLightStatusFlag
          );
        }
      }
    } catch (Throwable ignored) {}
  }

  public static void applyOrientation(Activity activity, String mode, boolean forceVideoLandscape) {
    if (activity == null) return;
    currentOrientation = mode == null ? "portrait" : mode;
    try {
      if (forceVideoLandscape) {
        activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        return;
      }
      if ("landscape".equals(currentOrientation)) {
        activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
      } else if ("auto".equals(currentOrientation)) {
        activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
      } else {
        activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
      }
    } catch (Throwable ignored) {}
  }

  private static boolean isDangerousRuntimePermission(String perm) {
    if ("android.permission.POST_NOTIFICATIONS".equals(perm)) {
      return Build.VERSION.SDK_INT >= 33;
    }
    return "android.permission.CAMERA".equals(perm)
      || "android.permission.RECORD_AUDIO".equals(perm)
      || "android.permission.ACCESS_FINE_LOCATION".equals(perm)
      || "android.permission.ACCESS_COARSE_LOCATION".equals(perm)
      || "android.permission.READ_EXTERNAL_STORAGE".equals(perm)
      || "android.permission.WRITE_EXTERNAL_STORAGE".equals(perm)
      || "android.permission.READ_MEDIA_IMAGES".equals(perm);
  }

  private static String getPermissionArabicLabel(String perm) {
    if ("android.permission.CAMERA".equals(perm)) return "الكاميرا";
    if ("android.permission.RECORD_AUDIO".equals(perm)) return "الميكروفون والتسجيل الصوتي";
    if ("android.permission.ACCESS_FINE_LOCATION".equals(perm) || "android.permission.ACCESS_COARSE_LOCATION".equals(perm)) return "الموقع الجغرافي";
    if ("android.permission.READ_MEDIA_IMAGES".equals(perm) || "android.permission.READ_EXTERNAL_STORAGE".equals(perm) || "android.permission.WRITE_EXTERNAL_STORAGE".equals(perm)) return "الملفات والصور";
    if ("android.permission.POST_NOTIFICATIONS".equals(perm)) return "الإشعارات";
    return "صلاحية الخدمة";
  }

  private static void requestEnabledServicePermissions(final Activity activity, boolean force) {
    if (Build.VERSION.SDK_INT < 23 || DECLARED_PERMISSIONS_CSV.isEmpty()) return;
    SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    if (!force && prefs.getBoolean("services_perm_asked", false)) return;

    String[] declared = DECLARED_PERMISSIONS_CSV.split(",");
    List<String> toAsk = new ArrayList<>();
    for (String raw : declared) {
      String perm = raw.trim();
      if (perm.isEmpty() || "android.permission.POST_NOTIFICATIONS".equals(perm)) continue;
      if (isDangerousRuntimePermission(perm) && activity.checkSelfPermission(perm) != PackageManager.PERMISSION_GRANTED) {
        toAsk.add(perm);
      }
    }
    if (!toAsk.isEmpty()) {
      prefs.edit().putBoolean("services_perm_asked", true).apply();
      activity.requestPermissions(toAsk.toArray(new String[0]), REQ_SERVICES_PERM);
    }
  }

  public static void triggerSingleServicePermission(final Activity activity, final String perm, boolean promptSettingsIfDenied) {
    if (activity == null || perm == null || perm.isEmpty()) return;
    if ("android.permission.POST_NOTIFICATIONS".equals(perm)) {
      triggerNotificationPermissionFlow(activity);
      return;
    }
    if (Build.VERSION.SDK_INT < 23 || !isDangerousRuntimePermission(perm)) return;
    if (activity.checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED) return;

    SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    String key = "perm_asked_" + perm;
    boolean askedBefore = prefs.getBoolean(key, false);

    if (!askedBefore || activity.shouldShowRequestPermissionRationale(perm)) {
      prefs.edit().putBoolean(key, true).apply();
      activity.requestPermissions(new String[]{perm}, REQ_SERVICES_PERM);
      return;
    }

    if (promptSettingsIfDenied) {
      new AlertDialog.Builder(activity)
        .setTitle("صلاحية " + getPermissionArabicLabel(perm) + " مطلوبة")
        .setMessage("تم رفض صلاحية " + getPermissionArabicLabel(perm) + " مسبقاً. يرجى تفعيلها من إعدادات التطبيق لتعمل هذه الخدمة بشكل سليم.")
        .setPositiveButton("فتح الإعدادات", (d, w) -> openAppDetailsSettings(activity))
        .setNegativeButton("إلغاء", null)
        .show();
    }
  }

  private static void openAppDetailsSettings(Activity activity) {
    try {
      Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
      intent.setData(Uri.fromParts("package", activity.getPackageName(), null));
      activity.startActivity(intent);
    } catch (Throwable ignored) {}
  }

  private static boolean areNotificationsGranted(Context ctx) {
    NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
    boolean systemEnabled = nm == null || nm.areNotificationsEnabled();
    if (Build.VERSION.SDK_INT >= 33) {
      return systemEnabled && ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED;
    }
    return systemEnabled;
  }

  private static void checkAndPromptNotificationPermission(final Activity activity, boolean forceOpen) {
    if (areNotificationsGranted(activity)) {
      hidePermissionBanner();
      registerDeviceAsync(activity, true, false);
      return;
    }

    SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    boolean promptedOnce = prefs.getBoolean("notif_prompted_once", false);

    if (!forceOpen && promptedOnce) {
      showPermissionBanner(activity);
      registerDeviceAsync(activity, false, false);
      return;
    }

    prefs.edit().putBoolean("notif_prompted_once", true).apply();

    new AlertDialog.Builder(activity)
      .setTitle("تفعيل الإشعارات الفورية")
      .setMessage("اسمح للتطبيق بإرسال التنبيهات والتحديثات الفورية المهمة إليك فور صدورها.")
      .setCancelable(true)
      .setPositiveButton("تفعيل الآن", (d, w) -> triggerNotificationPermissionFlow(activity))
      .setNegativeButton("لاحقاً", (d, w) -> {
        showPermissionBanner(activity);
        postAnalyticsEvent(activity, "notification_permission_denied", null);
        registerDeviceAsync(activity, false, false);
      })
      .show();
  }

  private static void triggerNotificationPermissionFlow(final Activity activity) {
    if (areNotificationsGranted(activity)) {
      hidePermissionBanner();
      postAnalyticsEvent(activity, "notification_permission_granted", null);
      registerDeviceAsync(activity, true, false);
      return;
    }

    if (Build.VERSION.SDK_INT >= 33) {
      SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      boolean askedBefore = prefs.getBoolean("notif_system_asked", false);
      if (!askedBefore || activity.shouldShowRequestPermissionRationale("android.permission.POST_NOTIFICATIONS")) {
        prefs.edit().putBoolean("notif_system_asked", true).apply();
        activity.requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIF_PERM);
        MAIN.postDelayed(() -> refreshNotificationPermissionState(activity), 2500);
        MAIN.postDelayed(() -> refreshNotificationPermissionState(activity), 5000);
        return;
      }
    }

    openAppNotificationSettings(activity);
  }${opts.downloadManagerEnabled ? `

  private static void requestDownloadNotificationPermissionIfNeeded(final Activity activity) {
    if (activity == null || Build.VERSION.SDK_INT < 33) return;
    try {
      if (activity.checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED) {
        return;
      }
      SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      boolean askedOnce = prefs.getBoolean("dl_notif_asked_once", false);
      if (!askedOnce || activity.shouldShowRequestPermissionRationale("android.permission.POST_NOTIFICATIONS")) {
        prefs.edit().putBoolean("dl_notif_asked_once", true).apply();
        activity.requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIF_PERM);
      }
    } catch (Throwable ignored) {}
  }` : ''}

  private static void refreshNotificationPermissionState(Activity activity) {
    boolean granted = areNotificationsGranted(activity);
    if (granted) {
      hidePermissionBanner();
      postAnalyticsEvent(activity, "notification_permission_granted", null);
      registerDeviceAsync(activity, true, false);
    } else {
      showPermissionBanner(activity);
      registerDeviceAsync(activity, false, false);
    }
  }

  private static void openAppNotificationSettings(Activity activity) {
    try {
      Intent intent = new Intent();
      if (Build.VERSION.SDK_INT >= 26) {
        intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
        intent.putExtra(Settings.EXTRA_APP_PACKAGE, activity.getPackageName());
      } else {
        intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        intent.setData(Uri.fromParts("package", activity.getPackageName(), null));
      }
      activity.startActivity(intent);
    } catch (Throwable ignored) {}
  }

  private static void showPermissionBanner(final Activity activity) {
    MAIN.post(() -> {
      try {
        if (permBannerView != null) {
          permBannerView.setVisibility(View.VISIBLE);
          return;
        }
        ViewGroup decor = (ViewGroup) activity.getWindow().getDecorView();
        TextView chip = new TextView(activity);
        chip.setText("🔔 الإشعارات معطّلة — اضغط للتفعيل");
        chip.setTextColor(Color.WHITE);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#E60D1518"));
        bg.setCornerRadius(dp(activity, 18));
        bg.setStroke(dp(activity, 1), Color.parseColor("#6610B981"));
        chip.setBackground(bg);
        chip.setPadding(dp(activity, 16), dp(activity, 10), dp(activity, 16), dp(activity, 10));
        chip.setTextSize(13f);
        chip.setElevation(14f);
        chip.setOnClickListener(v -> triggerNotificationPermissionFlow(activity));

        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.WRAP_CONTENT,
          ViewGroup.LayoutParams.WRAP_CONTENT
        );
        lp.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        lp.bottomMargin = dp(activity, 24);
        permBannerView = chip;
        decor.addView(chip, lp);
      } catch (Throwable ignored) {}
    });
  }

  private static void hidePermissionBanner() {
    MAIN.post(() -> {
      if (permBannerView != null) {
        permBannerView.setVisibility(View.GONE);
      }
    });
  }

  private static void ensureNotificationChannel(Context ctx) {
    if (Build.VERSION.SDK_INT >= 26) {
      NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) {
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "التنبيهات المباشرة", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("إشعارات مباشرة وتحديثات فورية من لوحة التطبيق");
        nm.createNotificationChannel(ch);
      }
    }
  }

  private static String getDeviceId(Context ctx) {
    SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    String id = prefs.getString("device_id", null);
    if (id == null || id.isEmpty()) {
      id = "and_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
      prefs.edit().putString("device_id", id).apply();
    }
    return id;
  }

  private static void startSyncLoops(final Activity activity) {
    if (BASE_URL.isEmpty()) return;

    registerDeviceAsync(activity, areNotificationsGranted(activity), true);

    // Background polling every 4 seconds for rock-solid live OTA, identity updates & push delivery
    Thread poller = new Thread(() -> {
      while (!activity.isFinishing()) {
        try {
          syncFromServer(activity);
        } catch (Throwable ignored) {}
        try {
          Thread.sleep(4000);
        } catch (InterruptedException e) {
          break;
        }
      }
    }, "appbuilder-ota-poller");
    poller.setDaemon(true);
    poller.start();

    // Real-time SSE listener for sub-second push notifications and instant OTA updates
    Thread sse = new Thread(() -> {
      while (!activity.isFinishing()) {
        HttpURLConnection conn = null;
        try {
          String pkgEnc = URLEncoder.encode(PACKAGE_NAME, "UTF-8");
          URL url = new URL(BASE_URL + "/api/app-runtime/" + pkgEnc + "/stream?t=" + System.currentTimeMillis());
          conn = (HttpURLConnection) url.openConnection();
          conn.setUseCaches(false);
          conn.setConnectTimeout(10000);
          conn.setReadTimeout(35000);
          conn.setRequestProperty("Accept", "text/event-stream");
          conn.setRequestProperty("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
          conn.setRequestProperty("Pragma", "no-cache");
          BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8));
          String line;
          String currentEvent = "message";
          while (!activity.isFinishing() && (line = reader.readLine()) != null) {
            if (line.startsWith("event:")) {
              currentEvent = line.substring(6).trim();
            } else if (line.startsWith("data:")) {
              String data = line.substring(5).trim();
              handleSseMessage(activity, currentEvent, data);
            }
          }
        } catch (Throwable ignored) {
        } finally {
          if (conn != null) conn.disconnect();
        }
        try {
          Thread.sleep(3000);
        } catch (InterruptedException e) {
          break;
        }
      }
    }, "appbuilder-sse-client");
    sse.setDaemon(true);
    sse.start();
  }

  private static void handleSseMessage(final Activity activity, String event, String data) {
    try {
      JSONObject json = new JSONObject(data);
      if ("push_notification".equals(event)) {
        int id = json.optInt("id", 0);
        String title = json.optString("title", APP_NAME);
        String body = json.optString("body", "");
        String imageUrl = json.optString("absoluteImageUrl", json.optString("imageUrl", ""));
        String nType = json.optString("notificationType", "general");
        String downloadUrl = json.optString("downloadUrl", "");
        String changelog = json.optString("changelog", body);
        String versionName = json.optString("versionName", VERSION_NAME);
        boolean isMandatory = json.optBoolean("isMandatory", false);
        deliverNotificationIfNew(activity, id, title, body, imageUrl, nType, versionName, downloadUrl, changelog, isMandatory);
      } else if ("ota_update".equals(event)) {
        JSONArray inlineFiles = json.optJSONArray("wwwFiles");
        if (inlineFiles != null && inlineFiles.length() > 0) {
          applyRuntimePayload(activity, json, data, true);
        } else {
          syncFromServer(activity);
        }
      } else if ("identity_update".equals(event)) {
        syncFromServer(activity);
      } else if ("remote_icon_update".equals(event)) {
        final int nextVer = json.optInt("remoteIconVersion", appliedRemoteIconVersion + 1);
        final String nextUrl = json.optString("remoteIconUrl", "");
        if (!nextUrl.isEmpty()) {
          new Thread(() -> applyRemoteIconIfNeeded(activity, nextVer, nextUrl, true), "appbuilder-remote-icon-sse").start();
        } else {
          syncFromServer(activity);
        }
      }
    } catch (Throwable ignored) {}
  }

  private static String resolveRemoteIconFullUrl(String rawUrl) {
    if (rawUrl == null) return "";
    String trimmed = rawUrl.trim();
    if (trimmed.isEmpty() || "null".equalsIgnoreCase(trimmed)) return "";
    if (trimmed.startsWith("/")) {
      if (BASE_URL.isEmpty()) return "";
      String base = BASE_URL.endsWith("/") ? BASE_URL.substring(0, BASE_URL.length() - 1) : BASE_URL;
      trimmed = base + trimmed;
    }
    String lower = trimmed.toLowerCase(Locale.US);
    if (!lower.startsWith("http://") && !lower.startsWith("https://")) return "";
    return trimmed;
  }

  private static Bitmap loadCachedRemoteIconBitmap(Context ctx) {
    if (ctx == null) return null;
    try {
      File iconFile = new File(ctx.getFilesDir(), REMOTE_ICON_FILE);
      if (!iconFile.exists() || iconFile.length() <= 0L) return null;
      return BitmapFactory.decodeFile(iconFile.getAbsolutePath());
    } catch (Throwable ignored) {
      return null;
    }
  }

  private static void applyCachedRemoteIconToActivity(final Activity activity) {
    if (activity == null) return;
    try {
      SharedPreferences sp = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      appliedRemoteIconVersion = sp.getInt(PREF_REMOTE_ICON_VER, appliedRemoteIconVersion);
      String savedUrl = sp.getString(PREF_REMOTE_ICON_URL, appliedRemoteIconUrl);
      if (savedUrl != null && !savedUrl.isEmpty()) appliedRemoteIconUrl = savedUrl;
      Bitmap bm = loadCachedRemoteIconBitmap(activity);
      if (bm != null) {
        activity.setTaskDescription(new ActivityManager.TaskDescription(APP_NAME, bm));
      }
    } catch (Throwable ignored) {}
  }

  private static void notifyWebViewRemoteIcon(final String iconUrl, final int version) {
    if (attachedWebView == null) return;
    try {
      String js = "(function(){try{window.dispatchEvent(new CustomEvent('appbuilder:remote-icon-updated',{detail:{url:"
        + JSONObject.quote(iconUrl == null ? "" : iconUrl)
        + ",version:" + version + "}}));}catch(e){}})();";
      attachedWebView.evaluateJavascript(js, null);
    } catch (Throwable ignored) {}
  }

  private static void applyShortcutIconUpdate(final Activity activity, final Bitmap bitmap, final int serverRemoteVer, final boolean fromSsePush) {
    if (activity == null || bitmap == null || Build.VERSION.SDK_INT < 26) return;
    try {
      final ShortcutManager sm = activity.getSystemService(ShortcutManager.class);
      if (sm == null) return;
      Intent launchIntent = activity.getPackageManager().getLaunchIntentForPackage(activity.getPackageName());
      if (launchIntent == null) {
        launchIntent = new Intent(activity, activity.getClass());
      }
      launchIntent.setAction(Intent.ACTION_MAIN);
      launchIntent.addCategory(Intent.CATEGORY_LAUNCHER);
      launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);

      final ShortcutInfo shortcut = new ShortcutInfo.Builder(activity, SHORTCUT_ID)
        .setShortLabel(APP_NAME.isEmpty() ? "App" : APP_NAME)
        .setLongLabel(APP_NAME.isEmpty() ? "App" : APP_NAME)
        .setIcon(Icon.createWithBitmap(bitmap))
        .setIntent(launchIntent)
        .build();

      boolean alreadyPinned = false;
      List<ShortcutInfo> pinned = sm.getPinnedShortcuts();
      if (pinned != null) {
        for (ShortcutInfo s : pinned) {
          if (s != null && SHORTCUT_ID.equals(s.getId())) {
            alreadyPinned = true;
            break;
          }
        }
      }

      if (alreadyPinned) {
        sm.updateShortcuts(java.util.Collections.singletonList(shortcut));
        return;
      }

      if (!sm.isRequestPinShortcutSupported()) return;
      if (!fromSsePush && serverRemoteVer <= BUILD_REMOTE_ICON_VERSION) return;
      SharedPreferences sp = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      int promptedVer = sp.getInt(PREF_PROMPTED_SHORTCUT_VER, BUILD_REMOTE_ICON_VERSION);
      if (serverRemoteVer <= promptedVer) return;
      if (activity.isFinishing() || activity.isDestroyed()) return;

      sp.edit().putInt(PREF_PROMPTED_SHORTCUT_VER, serverRemoteVer).apply();
      showRemoteIconShortcutDialog(activity, sm, shortcut, bitmap);
    } catch (Throwable ignored) {}
  }

  private static void showRemoteIconShortcutDialog(
      final Activity activity,
      final ShortcutManager sm,
      final ShortcutInfo shortcut,
      final Bitmap iconBitmap) {
    try {
      if (activity.isFinishing() || activity.isDestroyed()) return;
      final Dialog dialog = new Dialog(activity);
      dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
      if (dialog.getWindow() != null) {
        dialog.getWindow().setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
      }

      LinearLayout card = new LinearLayout(activity);
      card.setOrientation(LinearLayout.VERTICAL);
      card.setGravity(Gravity.CENTER_HORIZONTAL);
      card.setPadding(dp(activity, 22), dp(activity, 22), dp(activity, 22), dp(activity, 18));
      GradientDrawable cardBg = new GradientDrawable();
      cardBg.setColor(Color.parseColor("#F50D1518"));
      cardBg.setCornerRadius(dp(activity, 24));
      cardBg.setStroke(dp(activity, 1), Color.parseColor("#6610B981"));
      card.setBackground(cardBg);

      ImageView preview = new ImageView(activity);
      preview.setImageBitmap(iconBitmap);
      preview.setScaleType(ImageView.ScaleType.CENTER_CROP);
      LinearLayout.LayoutParams imgLp = new LinearLayout.LayoutParams(dp(activity, 72), dp(activity, 72));
      imgLp.bottomMargin = dp(activity, 12);
      card.addView(preview, imgLp);

      TextView title = new TextView(activity);
      title.setText("تحديث أيقونة التطبيق");
      title.setTextColor(Color.WHITE);
      title.setTextSize(17.5f);
      title.setTypeface(null, Typeface.BOLD);
      title.setGravity(Gravity.CENTER);
      LinearLayout.LayoutParams tLp = new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
      );
      tLp.bottomMargin = dp(activity, 6);
      card.addView(title, tLp);

      TextView desc = new TextView(activity);
      desc.setText("تم تحديث أيقونة " + APP_NAME + " عن بُعد. أضف الأيقونة المحدّثة على الشاشة الرئيسية لتتغير تلقائياً لاحقاً دون أي إعادة تثبيت.");
      desc.setTextColor(Color.parseColor("#CBD5E1"));
      desc.setTextSize(12.5f);
      desc.setGravity(Gravity.CENTER);
      desc.setLineSpacing(dp(activity, 2), 1.15f);
      LinearLayout.LayoutParams dLp = new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
      );
      dLp.bottomMargin = dp(activity, 14);
      card.addView(desc, dLp);

      TextView btnApply = new TextView(activity);
      btnApply.setText("تحديث الأيقونة على الشاشة الرئيسية");
      btnApply.setTextColor(Color.WHITE);
      btnApply.setTextSize(13f);
      btnApply.setTypeface(null, Typeface.BOLD);
      btnApply.setGravity(Gravity.CENTER);
      btnApply.setPadding(dp(activity, 14), dp(activity, 11), dp(activity, 14), dp(activity, 11));
      GradientDrawable applyBg = new GradientDrawable();
      applyBg.setColor(Color.parseColor("#059669"));
      applyBg.setCornerRadius(dp(activity, 14));
      btnApply.setBackground(applyBg);
      btnApply.setOnClickListener(v -> {
        try {
          if (Build.VERSION.SDK_INT >= 26) {
            sm.requestPinShortcut(shortcut, null);
          }
        } catch (Throwable ignored) {}
        dialog.dismiss();
      });
      LinearLayout.LayoutParams applyLp = new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
      );
      applyLp.bottomMargin = dp(activity, 8);
      card.addView(btnApply, applyLp);

      TextView btnLater = new TextView(activity);
      btnLater.setText("لاحقاً");
      btnLater.setTextColor(Color.parseColor("#94A3B8"));
      btnLater.setTextSize(13f);
      btnLater.setTypeface(null, Typeface.BOLD);
      btnLater.setGravity(Gravity.CENTER);
      btnLater.setPadding(dp(activity, 14), dp(activity, 9), dp(activity, 14), dp(activity, 9));
      GradientDrawable laterBg = new GradientDrawable();
      laterBg.setColor(Color.parseColor("#10FFFFFF"));
      laterBg.setCornerRadius(dp(activity, 14));
      btnLater.setBackground(laterBg);
      btnLater.setOnClickListener(v -> dialog.dismiss());
      card.addView(btnLater, new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
      ));

      FrameLayout wrapper = new FrameLayout(activity);
      int pad = dp(activity, 20);
      wrapper.setPadding(pad, pad, pad, pad);
      wrapper.addView(card, new FrameLayout.LayoutParams(
        dp(activity, 310), ViewGroup.LayoutParams.WRAP_CONTENT
      ));
      dialog.setContentView(wrapper);
      dialog.setCancelable(true);
      dialog.show();
    } catch (Throwable ignored) {}
  }

  private static void applyRemoteIconIfNeeded(
      final Activity activity,
      final int serverRemoteVer,
      final String rawRemoteIconUrl,
      final boolean fromSsePush) {
    if (activity == null) return;
    final String fullUrl = resolveRemoteIconFullUrl(rawRemoteIconUrl);
    if (fullUrl.isEmpty()) return;

    synchronized (REMOTE_ICON_LOCK) {
      SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      int localVer = prefs.getInt(PREF_REMOTE_ICON_VER, BUILD_REMOTE_ICON_VERSION);
      String localUrl = prefs.getString(PREF_REMOTE_ICON_URL, BUILD_REMOTE_ICON_URL);
      File iconFile = new File(activity.getFilesDir(), REMOTE_ICON_FILE);

      if (!fromSsePush && serverRemoteVer <= localVer && fullUrl.equals(localUrl) && iconFile.exists() && iconFile.length() > 0L) {
        return;
      }

      HttpURLConnection conn = null;
      File tmpFile = new File(activity.getFilesDir(), REMOTE_ICON_FILE + ".tmp");
      try {
        String freshUrl = addVersionQuery(fullUrl, Math.max(1, serverRemoteVer), System.currentTimeMillis());
        URL u = new URL(freshUrl);
        String proto = u.getProtocol() == null ? "" : u.getProtocol().toLowerCase(Locale.US);
        if (!"http".equals(proto) && !"https".equals(proto)) return;

        conn = (HttpURLConnection) u.openConnection();
        conn.setUseCaches(false);
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(8000);
        conn.setRequestProperty("Cache-Control", "no-store, no-cache, max-age=0");
        conn.setRequestProperty("Pragma", "no-cache");

        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) return;

        java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int total = 0;
        try (InputStream is = conn.getInputStream()) {
          int n;
          while ((n = is.read(buf)) != -1) {
            total += n;
            if (total > MAX_REMOTE_ICON_BYTES) return;
            baos.write(buf, 0, n);
          }
        }
        byte[] rawBytes = baos.toByteArray();
        if (rawBytes.length == 0) return;

        Bitmap decoded = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length);
        if (decoded == null) return;

        int maxDim = 512;
        Bitmap finalBmp = decoded;
        if (decoded.getWidth() > maxDim || decoded.getHeight() > maxDim) {
          float scale = Math.min((float) maxDim / decoded.getWidth(), (float) maxDim / decoded.getHeight());
          int nw = Math.max(1, Math.round(decoded.getWidth() * scale));
          int nh = Math.max(1, Math.round(decoded.getHeight() * scale));
          finalBmp = Bitmap.createScaledBitmap(decoded, nw, nh, true);
        }

        try (FileOutputStream fos = new FileOutputStream(tmpFile)) {
          if (!finalBmp.compress(Bitmap.CompressFormat.PNG, 100, fos)) {
            return;
          }
          fos.flush();
        }
        if (iconFile.exists()) {
          iconFile.delete();
        }
        if (!tmpFile.renameTo(iconFile)) {
          try (FileOutputStream fos = new FileOutputStream(iconFile)) {
            finalBmp.compress(Bitmap.CompressFormat.PNG, 100, fos);
          }
        }

        appliedRemoteIconVersion = serverRemoteVer;
        appliedRemoteIconUrl = fullUrl;
        prefs.edit()
          .putInt(PREF_REMOTE_ICON_VER, serverRemoteVer)
          .putString(PREF_REMOTE_ICON_URL, fullUrl)
          .apply();

        final Bitmap uiBmp = finalBmp;
        MAIN.post(() -> {
          try {
            activity.setTaskDescription(new ActivityManager.TaskDescription(APP_NAME, uiBmp));
          } catch (Throwable ignored) {}
          notifyWebViewRemoteIcon(fullUrl, serverRemoteVer);
          applyShortcutIconUpdate(activity, uiBmp, serverRemoteVer, fromSsePush);
        });
      } catch (Throwable ignored) {
      } finally {
        if (conn != null) conn.disconnect();
        if (tmpFile.exists()) {
          try { tmpFile.delete(); } catch (Throwable ignored) {}
        }
      }
    }
  }

  private static void showModernUpdateDialog(
      final Activity activity,
      final String serverAppName,
      final String serverVersionName,
      final String latestApkUrl,
      final String changelog,
      final boolean forceUpdate) {
    try {
      final Dialog dialog = new Dialog(activity);
      dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
      if (dialog.getWindow() != null) {
        dialog.getWindow().setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
      }

      LinearLayout card = new LinearLayout(activity);
      card.setOrientation(LinearLayout.VERTICAL);
      card.setGravity(Gravity.CENTER_HORIZONTAL);
      card.setPadding(dp(activity, 22), dp(activity, 24), dp(activity, 22), dp(activity, 20));
      GradientDrawable cardBg = new GradientDrawable();
      cardBg.setColor(Color.parseColor("#F20D1518"));
      cardBg.setCornerRadius(dp(activity, 24));
      cardBg.setStroke(dp(activity, 1), Color.parseColor(forceUpdate ? "#66F59E0B" : "#6610B981"));
      card.setBackground(cardBg);

      // Circular update icon badge
      TextView iconCircle = new TextView(activity);
      iconCircle.setText("↻");
      iconCircle.setTextColor(Color.parseColor(forceUpdate ? "#FBBF24" : "#34D399"));
      iconCircle.setTextSize(26f);
      iconCircle.setTypeface(null, Typeface.BOLD);
      iconCircle.setGravity(Gravity.CENTER);
      GradientDrawable circleBg = new GradientDrawable();
      circleBg.setShape(GradientDrawable.OVAL);
      circleBg.setColor(Color.parseColor(forceUpdate ? "#24F59E0B" : "#2410B981"));
      circleBg.setStroke(dp(activity, 1), Color.parseColor(forceUpdate ? "#66F59E0B" : "#6610B981"));
      iconCircle.setBackground(circleBg);
      LinearLayout.LayoutParams iconLp = new LinearLayout.LayoutParams(dp(activity, 56), dp(activity, 56));
      iconLp.bottomMargin = dp(activity, 12);
      card.addView(iconCircle, iconLp);

      // Version pill badge
      TextView badge = new TextView(activity);
      badge.setText("v" + (serverVersionName.isEmpty() ? VERSION_NAME : serverVersionName) + (forceUpdate ? "  •  تحديث أمني مهم" : "  •  تحديث جديد"));
      badge.setTextColor(Color.parseColor(forceUpdate ? "#FDE68A" : "#6EE7B7"));
      badge.setTextSize(11.5f);
      badge.setTypeface(null, Typeface.BOLD);
      badge.setPadding(dp(activity, 12), dp(activity, 4), dp(activity, 12), dp(activity, 4));
      GradientDrawable badgeBg = new GradientDrawable();
      badgeBg.setColor(Color.parseColor(forceUpdate ? "#22F59E0B" : "#2210B981"));
      badgeBg.setCornerRadius(dp(activity, 999));
      badgeBg.setStroke(dp(activity, 1), Color.parseColor(forceUpdate ? "#44F59E0B" : "#4410B981"));
      badge.setBackground(badgeBg);
      LinearLayout.LayoutParams badgeLp = new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
      );
      badgeLp.bottomMargin = dp(activity, 10);
      card.addView(badge, badgeLp);

      // Title
      TextView title = new TextView(activity);
      title.setText(forceUpdate ? "تحديث أمني مطلوب" : "تتوفّر نسخة جديدة");
      title.setTextColor(Color.WHITE);
      title.setTextSize(19f);
      title.setTypeface(null, Typeface.BOLD);
      title.setGravity(Gravity.CENTER);
      LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
      );
      titleLp.bottomMargin = dp(activity, 8);
      card.addView(title, titleLp);

      // Description
      TextView desc = new TextView(activity);
      desc.setText("تم إصدار تحديث جديد لتطبيق " + serverAppName + " مع حفظ كامل لبياناتك وإعداداتك داخل التطبيق.");
      desc.setTextColor(Color.parseColor("#CBD5E1"));
      desc.setTextSize(13f);
      desc.setGravity(Gravity.CENTER);
      desc.setLineSpacing(dp(activity, 2), 1.15f);
      LinearLayout.LayoutParams descLp = new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
      );
      descLp.bottomMargin = dp(activity, 14);
      card.addView(desc, descLp);

      // Highlights box
      LinearLayout highlights = new LinearLayout(activity);
      highlights.setOrientation(LinearLayout.VERTICAL);
      highlights.setPadding(dp(activity, 14), dp(activity, 10), dp(activity, 14), dp(activity, 10));
      GradientDrawable hlBg = new GradientDrawable();
      hlBg.setColor(Color.parseColor("#14FFFFFF"));
      hlBg.setCornerRadius(dp(activity, 14));
      highlights.setBackground(hlBg);

      String cleanLog = changelog == null ? "" : changelog.trim();
      String[] bullets = !cleanLog.isEmpty()
        ? new String[]{
            "• " + cleanLog,
            "• الحفاظ على الجلسة والبيانات المحفوظة",
            "• تحسين الاستقرار والسرعة العامة"
          }
        : new String[]{
            "• تحسينات في الأيقونة والواجهة",
            "• الحفاظ على الجلسة والبيانات المحفوظة",
            "• إصلاحات عامة وسرعة أعلى"
          };
      for (int i = 0; i < bullets.length; i++) {
        TextView item = new TextView(activity);
        item.setText(bullets[i]);
        item.setTextColor(Color.parseColor("#E2E8F0"));
        item.setTextSize(12.5f);
        item.setGravity(Gravity.RIGHT);
        item.setPadding(0, dp(activity, 3), 0, dp(activity, 3));
        highlights.addView(item);
      }
      LinearLayout.LayoutParams hlLp = new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
      );
      hlLp.bottomMargin = dp(activity, 16);
      card.addView(highlights, hlLp);

      // Download progress bar (hidden until user taps "تحديث الآن")
      final LinearLayout progressBox = new LinearLayout(activity);
      progressBox.setOrientation(LinearLayout.VERTICAL);
      progressBox.setVisibility(View.GONE);
      final ProgressBar progressBar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
      progressBar.setMax(100);
      progressBar.setProgress(0);
      final TextView progressLabel = new TextView(activity);
      progressLabel.setText("جاري تجهيز التحميل...");
      progressLabel.setTextColor(Color.parseColor("#94A3B8"));
      progressLabel.setTextSize(11.5f);
      progressLabel.setGravity(Gravity.CENTER);
      progressLabel.setPadding(0, dp(activity, 6), 0, dp(activity, 8));
      progressBox.addView(progressBar, new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, dp(activity, 10)
      ));
      progressBox.addView(progressLabel, new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
      ));
      card.addView(progressBox, new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
      ));

      // Primary "تحديث الآن" button with real in-app APK download progress
      final TextView btnUpdate = new TextView(activity);
      btnUpdate.setText("⬇  تحديث الآن");
      btnUpdate.setTextColor(Color.parseColor("#042F2E"));
      btnUpdate.setTextSize(14.5f);
      btnUpdate.setTypeface(null, Typeface.BOLD);
      btnUpdate.setGravity(Gravity.CENTER);
      btnUpdate.setPadding(dp(activity, 16), dp(activity, 12), dp(activity, 16), dp(activity, 12));
      GradientDrawable btnBg = new GradientDrawable();
      btnBg.setColor(Color.parseColor(forceUpdate ? "#F59E0B" : "#10B981"));
      btnBg.setCornerRadius(dp(activity, 14));
      btnUpdate.setBackground(btnBg);
      final AtomicBoolean downloading = new AtomicBoolean(false);
      btnUpdate.setOnClickListener(v -> {
        if (!downloading.compareAndSet(false, true)) return;
        btnUpdate.setEnabled(false);
        btnUpdate.setText("جاري التحميل...");
        progressBox.setVisibility(View.VISIBLE);
        progressBar.setIndeterminate(true);
        new Thread(() -> {
          HttpURLConnection conn = null;
          File outFile = null;
          try {
            URL url = new URL(latestApkUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setUseCaches(false);
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(20000);
            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
              throw new Exception("HTTP " + code);
            }
            int totalBytes = conn.getContentLength();
            File baseDir = activity.getExternalCacheDir();
            if (baseDir == null) baseDir = activity.getCacheDir();
            outFile = new File(baseDir, "update_" + System.currentTimeMillis() + ".apk");
            long downloaded = 0L;
            int lastPct = -1;
            try (InputStream is = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(outFile)) {
              byte[] buf = new byte[16384];
              int read;
              while ((read = is.read(buf)) != -1) {
                fos.write(buf, 0, read);
                downloaded += read;
                if (totalBytes > 0) {
                  final int pct = (int) Math.min(100, (downloaded * 100L) / totalBytes);
                  if (pct != lastPct) {
                    lastPct = pct;
                    final String mbText = String.format(Locale.US, "%.1f / %.1f MB (%d%%)", downloaded / 1048576.0, totalBytes / 1048576.0, pct);
                    MAIN.post(() -> {
                      progressBar.setIndeterminate(false);
                      progressBar.setProgress(pct);
                      progressLabel.setText(mbText);
                    });
                  }
                } else {
                  final String mbOnly = String.format(Locale.US, "%.1f MB", downloaded / 1048576.0);
                  MAIN.post(() -> progressLabel.setText(mbOnly));
                }
              }
            }
            final String doneMb = String.format(Locale.US, "اكتمل التحميل (%.1f MB) — جاري فتح المثبّت...", downloaded / 1048576.0);
            MAIN.post(() -> {
              progressBar.setIndeterminate(false);
              progressBar.setProgress(100);
              progressLabel.setText(doneMb);
              btnUpdate.setText("✓  افتح التحديث");
              btnUpdate.setEnabled(true);
              downloading.set(false);
              try {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(latestApkUrl));
                activity.startActivity(viewIntent);
              } catch (Throwable ignored) {}
            });
          } catch (Throwable err) {
            MAIN.post(() -> {
              progressLabel.setText("تعذر التحميل المباشر، سيتم الفتح في المتصفح...");
              btnUpdate.setText("⬇  إعادة المحاولة");
              btnUpdate.setEnabled(true);
              downloading.set(false);
              try {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(latestApkUrl));
                activity.startActivity(viewIntent);
              } catch (Throwable ignored) {}
            });
          } finally {
            if (conn != null) conn.disconnect();
          }
        }, "appbuilder-apk-updater").start();
      });
      LinearLayout.LayoutParams updateLp = new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
      );
      updateLp.bottomMargin = forceUpdate ? 0 : dp(activity, 8);
      card.addView(btnUpdate, updateLp);

      // Secondary "لاحقاً" button (hidden only when forceUpdate is strictly required)
      if (!forceUpdate) {
        TextView btnLater = new TextView(activity);
        btnLater.setText("لاحقاً");
        btnLater.setTextColor(Color.parseColor("#94A3B8"));
        btnLater.setTextSize(13.5f);
        btnLater.setTypeface(null, Typeface.BOLD);
        btnLater.setGravity(Gravity.CENTER);
        btnLater.setPadding(dp(activity, 16), dp(activity, 10), dp(activity, 16), dp(activity, 10));
        GradientDrawable laterBg = new GradientDrawable();
        laterBg.setColor(Color.parseColor("#10FFFFFF"));
        laterBg.setCornerRadius(dp(activity, 14));
        btnLater.setBackground(laterBg);
        btnLater.setOnClickListener(v -> dialog.dismiss());
        card.addView(btnLater, new LinearLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ));
      }

      FrameLayout wrapper = new FrameLayout(activity);
      int pad = dp(activity, 20);
      wrapper.setPadding(pad, pad, pad, pad);
      wrapper.addView(card, new FrameLayout.LayoutParams(
        dp(activity, 310), ViewGroup.LayoutParams.WRAP_CONTENT
      ));

      dialog.setContentView(wrapper);
      dialog.setCancelable(!forceUpdate);
      dialog.show();
    } catch (Throwable ignored) {}
  }

  private static String addVersionQuery(String target, int ver, long ts) {
    if (target == null || target.isEmpty()) return target;
    String lower = target.toLowerCase();
    if (lower.startsWith("data:")
        || lower.startsWith("blob:")
        || lower.startsWith("file:")
        || lower.startsWith("javascript:")
        || lower.startsWith("android_asset")
        || lower.startsWith("#")
        || lower.startsWith("mailto:")
        || lower.startsWith("tel:")) {
      return target;
    }
    String hash = "";
    int hashIdx = target.indexOf('#');
    String base = target;
    if (hashIdx >= 0) {
      hash = target.substring(hashIdx);
      base = target.substring(0, hashIdx);
    }
    String query = "";
    int qIdx = base.indexOf('?');
    if (qIdx >= 0) {
      query = base.substring(qIdx + 1);
      base = base.substring(0, qIdx);
    }
    StringBuilder cleanQ = new StringBuilder();
    if (!query.isEmpty()) {
      String[] parts = query.split("&");
      for (String part : parts) {
        if (part.isEmpty() || part.startsWith("v=") || part.startsWith("t=")) continue;
        if (cleanQ.length() > 0) cleanQ.append('&');
        cleanQ.append(part);
      }
    }
    if (cleanQ.length() > 0) cleanQ.append('&');
    cleanQ.append("v=").append(ver).append("&t=").append(ts);
    return base + "?" + cleanQ.toString() + hash;
  }

  private static String guessMediaMime(String name) {
    String lower = name == null ? "" : name.toLowerCase(Locale.US);
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".jfif")) return "image/jpeg";
    if (lower.endsWith(".webp")) return "image/webp";
    if (lower.endsWith(".gif")) return "image/gif";
    if (lower.endsWith(".svg")) return "image/svg+xml";
    if (lower.endsWith(".ico")) return "image/x-icon";
    if (lower.endsWith(".bmp")) return "image/bmp";
    if (lower.endsWith(".avif")) return "image/avif";
    if (lower.endsWith(".heic")) return "image/heic";
    if (lower.endsWith(".heif")) return "image/heif";
    if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
    if (lower.endsWith(".webm")) return "video/webm";
    if (lower.endsWith(".mov")) return "video/quicktime";
    return "application/octet-stream";
  }

  private static String resolveOtaAssetUrl(String target) {
    if (target == null || target.isEmpty()) return target;
    String lower = target.toLowerCase(Locale.US);
    if (!BASE_URL.isEmpty() && (lower.startsWith("/uploads/") || lower.startsWith("/api/uploads/"))) {
      return BASE_URL + target;
    }
    return target;
  }

  private static String appendVersionToLocalAssets(String html, int ver, long ts) {
    if (html == null || html.isEmpty()) return html;
    try {
      Pattern p = Pattern.compile(
        "(href|src)=([\\\"'])([^\\\"']+)\\\\2",
        Pattern.CASE_INSENSITIVE
      );
      Matcher m = p.matcher(html);
      StringBuffer sb = new StringBuffer();
      while (m.find()) {
        String attr = m.group(1);
        String quote = m.group(2);
        String target = m.group(3);
        String lower = target == null ? "" : target.toLowerCase();
        boolean isAsset = Pattern.compile(
          "\\\\.(?:css|js|mjs|json|png|jpg|jpeg|jfif|webp|gif|bmp|avif|heic|heif|svg|ico|xml|txt|csv)(?:[?#]|$)",
          Pattern.CASE_INSENSITIVE
        ).matcher(lower).find() || lower.contains("/uploads/") || lower.contains("/api/uploads/");
        boolean isRemotePage = (lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("//"))
          && !isAsset;
        if (!isAsset || isRemotePage) {
          m.appendReplacement(sb, Matcher.quoteReplacement(m.group(0)));
        } else {
          String resolvedTarget = resolveOtaAssetUrl(target);
          m.appendReplacement(sb, Matcher.quoteReplacement(attr + "=" + quote + addVersionQuery(resolvedTarget, ver, ts) + quote));
        }
      }
      m.appendTail(sb);
      return appendVersionToCssUrls(sb.toString(), ver, ts);
    } catch (Throwable ignored) {
      return html;
    }
  }

  private static String appendVersionToCssUrls(String css, int ver, long ts) {
    if (css == null || css.isEmpty()) return css;
    try {
      Pattern p = Pattern.compile("url\\\\(\\\\s*([\\\"']?)([^\\\"')]+)\\\\1\\\\s*\\\\)", Pattern.CASE_INSENSITIVE);
      Matcher m = p.matcher(css);
      StringBuffer sb = new StringBuffer();
      while (m.find()) {
        String quote = m.group(1) == null ? "" : m.group(1);
        String target = m.group(2) == null ? "" : m.group(2).trim();
        String lower = target.toLowerCase();
        boolean isAsset = Pattern.compile(
          "\\\\.(?:png|jpg|jpeg|jfif|webp|gif|bmp|avif|heic|heif|svg|ico|woff2?|ttf|otf|json)(?:[?#]|$)",
          Pattern.CASE_INSENSITIVE
        ).matcher(lower).find() || lower.contains("/uploads/") || lower.contains("/api/uploads/");
        if (!isAsset || lower.startsWith("data:") || lower.startsWith("blob:")) {
          m.appendReplacement(sb, Matcher.quoteReplacement(m.group(0)));
        } else {
          String resolvedTarget = resolveOtaAssetUrl(target);
          m.appendReplacement(sb, Matcher.quoteReplacement("url(" + quote + addVersionQuery(resolvedTarget, ver, ts) + quote + ")"));
        }
      }
      m.appendTail(sb);
      return sb.toString();
    } catch (Throwable ignored) {
      return css;
    }
  }

  private static String sha256Hex(String input) {
    try {
      MessageDigest md = MessageDigest.getInstance("SHA-256");
      byte[] digest = md.digest((input == null ? "" : input).getBytes(StandardCharsets.UTF_8));
      StringBuilder sb = new StringBuilder(digest.length * 2);
      for (byte b : digest) {
        sb.append(String.format("%02x", b));
      }
      return sb.toString();
    } catch (Throwable ignored) {
      return String.valueOf((input == null ? "" : input).hashCode());
    }
  }

  private static void syncFromServer(final Activity activity) throws Exception {
    if (!syncInFlight.compareAndSet(false, true)) {
      syncPending = true;
      return;
    }
    try {
      do {
        syncPending = false;
        syncFromServerOnce(activity);
      } while (syncPending && !activity.isFinishing());
    } finally {
      syncInFlight.set(false);
    }
  }

  private static void syncFromServerOnce(final Activity activity) throws Exception {
    SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    int localOta = prefs.getInt("installed_ota_version", BUILD_OTA_VERSION);

    String pkgEnc = URLEncoder.encode(PACKAGE_NAME, "UTF-8");
    URL url = new URL(BASE_URL + "/api/app-runtime/" + pkgEnc + "?v=" + localOta + "&t=" + System.currentTimeMillis());
    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
    conn.setUseCaches(false);
    conn.setRequestProperty("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    conn.setRequestProperty("Pragma", "no-cache");
    conn.setRequestProperty("Expires", "0");
    conn.setConnectTimeout(8000);
    conn.setReadTimeout(8000);
    int code = conn.getResponseCode();
    if (code != HttpURLConnection.HTTP_OK) {
      conn.disconnect();
      return;
    }
    BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8));
    StringBuilder sb = new StringBuilder();
    String ln;
    while ((ln = br.readLine()) != null) sb.append(ln);
    conn.disconnect();

    String rawJson = sb.toString();
    JSONObject cfg = new JSONObject(rawJson);
    applyRuntimePayload(activity, cfg, rawJson, false);
  }

  private static synchronized void applyRuntimePayload(
      final Activity activity, final JSONObject cfg, final String rawJson, final boolean fromSsePush) throws Exception {
    SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);

    // 1. Live appearance, orientation & offline mode settings — applied instantaneously
    final String nextStatusBar = cfg.optString("statusBarMode", currentStatusBar);
    final String nextOrientation = cfg.optString("orientationMode", currentOrientation);
    final boolean nextAutoRotate = cfg.optBoolean("autoRotateOnVideo", currentAutoRotateVideo);
    final String nextVideoScaleMode = cfg.optString("videoScaleMode", "");
    currentHideScrollbar = cfg.optBoolean("hideScrollbar", currentHideScrollbar);
    currentMediaControls = cfg.optBoolean("mediaControlsEnabled", currentMediaControls);
    currentOfflineMode = cfg.optBoolean("offlineModeEnabled", currentOfflineMode);
    currentScreenshotProtect = cfg.optBoolean("screenshotProtectionEnabled", currentScreenshotProtect);
    if (cfg.has("screenshotProtectedPages")) {
      currentProtectedPages = cfg.optString("screenshotProtectedPages", currentProtectedPages);
    }
    currentFileSharing = cfg.optBoolean("fileSharingEnabled", currentFileSharing);
    currentLinkHandling = cfg.optBoolean("linkHandlingEnabled", currentLinkHandling);
    final String nextLinkMode = cfg.optString("linkOpenMode", currentLinkOpenMode);
    if ("in_app".equals(nextLinkMode) || "external".equals(nextLinkMode) || "ask".equals(nextLinkMode)) {
      currentLinkOpenMode = nextLinkMode;
    }
    currentDownloadManager = cfg.optBoolean("downloadManagerEnabled", currentDownloadManager);
    final boolean nextSiteBlocked = cfg.optBoolean("websiteSecurityBlocked", false);
    final String nextSiteBlockReason = cfg.optString("websiteSecurityBlockReason", "");
    final boolean wasSiteBlocked = currentWebsiteBlocked;
    currentWebsiteBlocked = nextSiteBlocked;
    currentWebsiteBlockReason = nextSiteBlockReason;
    if (nextSiteBlocked) {
      showOrUpdateWebsiteBlockOverlay(activity, nextSiteBlockReason);
    } else if (wasSiteBlocked) {
      hideWebsiteBlockOverlay(activity);
    }
    currentSplashFrequency = cfg.optString("splashFrequency", currentSplashFrequency);

    if (currentOfflineMode && rawJson != null && !rawJson.isEmpty()) {
      try {
        File offlineDir = new File(activity.getFilesDir(), "offline_cache");
        offlineDir.mkdirs();
        try (FileOutputStream snapOut = new FileOutputStream(new File(offlineDir, "runtime_snapshot.json"))) {
          snapOut.write(rawJson.getBytes(StandardCharsets.UTF_8));
        }
      } catch (Throwable ignored) {}
    }

    MAIN.post(() -> {
      if (!videoImmersiveActive) {
        applyStatusBarMode(activity, nextStatusBar);
      }
      currentAutoRotateVideo = nextAutoRotate;
      if ("fit".equals(nextVideoScaleMode) || "fill".equals(nextVideoScaleMode)) {
        applyVideoScaleMode(activity, nextVideoScaleMode, false);
      }
      applyOrientation(activity, nextOrientation, videoPlaying && nextAutoRotate);
      applyScreenshotProtection(activity, lastVisitedUrl);
    });

    // 2. Instant live OTA Web content update — NO caching, NO old version retained
    int serverOta = cfg.optInt("otaVersion", BUILD_OTA_VERSION);
    long serverOtaTs = cfg.optLong("otaTimestampMs", 0L);
    int localOta = prefs.getInt("installed_ota_version", BUILD_OTA_VERSION);
    long localOtaTs = prefs.getLong("installed_ota_timestamp", BUILD_OTA_TIMESTAMP);
    String localWwwHash = prefs.getString("last_www_fingerprint", "");

    JSONArray wwwFiles = cfg.optJSONArray("wwwFiles");
    String incomingWwwHash = (wwwFiles != null && wwwFiles.length() > 0) ? sha256Hex(wwwFiles.toString()) : "";
    boolean contentChanged = !incomingWwwHash.isEmpty() && !incomingWwwHash.equals(localWwwHash);
    boolean hasNewerOta = fromSsePush || serverOta > localOta || (serverOtaTs > 0L && serverOtaTs > localOtaTs) || contentChanged;

    if (hasNewerOta && attachedWebView != null && wwwFiles != null && wwwFiles.length() > 0) {
      final long effectiveTs = Math.max(serverOtaTs, System.currentTimeMillis());
      final int effectiveVer = Math.max(serverOta, localOta);
      final String versionFolderName = "v" + effectiveVer + "_" + effectiveTs;
      File otaRoot = new File(activity.getFilesDir(), "ota_www");
      otaRoot.mkdirs();
      File versionDir = new File(otaRoot, versionFolderName);
      if (versionDir.exists()) {
        deleteRecursive(versionDir);
      }
      versionDir.mkdirs();
      for (int i = 0; i < wwwFiles.length(); i++) {
        JSONObject f = wwwFiles.getJSONObject(i);
        String rel = f.optString("path", "");
        String content = f.optString("content", "");
        if (!rel.startsWith("www/") || rel.contains("..")) continue;
        String sub = rel.substring(4);
        String lowerSub = sub.toLowerCase();
        if (lowerSub.endsWith(".html") || lowerSub.endsWith(".htm")) {
          content = appendVersionToLocalAssets(content, effectiveVer, effectiveTs);
        } else if (lowerSub.endsWith(".css")) {
          content = appendVersionToCssUrls(content, effectiveVer, effectiveTs);
        }
        File target = new File(versionDir, sub);
        File parent = target.getParentFile();
        if (parent != null) parent.mkdirs();
        try (FileOutputStream fos = new FileOutputStream(target)) {
          fos.write(content.getBytes(StandardCharsets.UTF_8));
        }
      }
      File indexFile = new File(versionDir, "index.html");
      if (indexFile.exists()) {
        prefs.edit()
          .putInt("installed_ota_version", effectiveVer)
          .putLong("installed_ota_timestamp", effectiveTs)
          .putString("installed_ota_dir", versionFolderName)
          .putString("last_www_fingerprint", incomingWwwHash)
          .remove("last_runtime_etag")
          .apply();

        // Purge ALL previous versions and stray files inside ota_www immediately so zero old copy remains
        File[] siblings = otaRoot.listFiles();
        if (siblings != null) {
          for (File sib : siblings) {
            if (!sib.getName().equals(versionFolderName)) {
              deleteRecursive(sib);
            }
          }
        }

        final String nextUrl = "file://" + indexFile.getAbsolutePath() + "?v=" + effectiveVer + "&t=" + effectiveTs;
        MAIN.post(() -> {
          if (attachedWebView != null) {
            attachedWebView.getSettings().setCacheMode(
              currentOfflineMode && !isNetworkAvailable(activity)
                ? WebSettings.LOAD_CACHE_ELSE_NETWORK
                : WebSettings.LOAD_NO_CACHE
            );
            try { attachedWebView.clearCache(true); } catch (Throwable ignored) {}
            attachedWebView.loadUrl(nextUrl);
          }
        });
        postAnalyticsEvent(activity, "ota_applied", null);
      }
    }

    // 3. Name / Icon / APK version update -> modern "تتوفّر نسخة جديدة" card
    int serverIdentity = cfg.optInt("identityVersion", BUILD_IDENTITY_VERSION);
    int latestApkCode = cfg.optInt("latestApkVersionCode", BUILD_VERSION_CODE);
    final String latestApkVersionName = cfg.optString("latestApkVersionName", VERSION_NAME);
    boolean latestApkReady = cfg.optBoolean("latestApkAvailable", false);
    final String latestApkUrl = cfg.optString("latestApkDownloadUrl", "");
    final String serverAppName = cfg.optString("appName", APP_NAME);
    final String serverChangelog = cfg.optString("otaChangelog", "");
    final boolean serverForceUpdate = cfg.optBoolean("otaForceUpdate", false);

    if (latestApkReady && !latestApkUrl.isEmpty()
        && ((serverIdentity > BUILD_IDENTITY_VERSION && serverIdentity > lastPromptedIdentity)
            || (latestApkCode > BUILD_VERSION_CODE && !updateDialogShownForVersion))) {
      lastPromptedIdentity = serverIdentity;
      updateDialogShownForVersion = true;
      postAnalyticsEvent(activity, "version_update_prompted", null);
      MAIN.post(() -> showModernUpdateDialog(activity, serverAppName, latestApkVersionName, latestApkUrl, serverChangelog, serverForceUpdate));
    }

    // 3b. Remote app icon update (no APK rebuild required for supported runtime surfaces & pinned shortcut)
    final int serverRemoteIconVer = cfg.optInt("remoteIconVersion", BUILD_REMOTE_ICON_VERSION);
    final String serverRemoteIconUrl = cfg.optString("remoteIconUrl", "");
    if (!serverRemoteIconUrl.isEmpty()) {
      applyRemoteIconIfNeeded(activity, serverRemoteIconVer, serverRemoteIconUrl, fromSsePush);
    }

    // 4. Deliver any new push notifications
    JSONArray notifs = cfg.optJSONArray("notifications");
    if (notifs != null && notifs.length() > 0) {
      for (int i = notifs.length() - 1; i >= 0; i--) {
        JSONObject n = notifs.getJSONObject(i);
        deliverNotificationIfNew(
          activity,
          n.optInt("id", 0),
          n.optString("title", serverAppName),
          n.optString("body", ""),
          n.optString("imageUrl", ""),
          n.optString("notificationType", "general"),
          n.optString("versionName", latestApkVersionName),
          n.optString("downloadUrl", latestApkUrl),
          n.optString("body", ""),
          n.optBoolean("isMandatory", false)
        );
      }
    }
  }

  private static synchronized void deliverNotificationIfNew(
      final Activity activity,
      int id,
      final String title,
      final String body,
      String imageUrl,
      final String notificationType,
      final String versionName,
      final String downloadUrl,
      final String changelog,
      final boolean isMandatory) {
    if (id <= 0) return;
    SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    int lastId = prefs.getInt("last_seen_notif_id", 0);
    if (id <= lastId) return;
    prefs.edit().putInt("last_seen_notif_id", id).apply();

    Bitmap bigPicture = null;
    if (imageUrl != null && !imageUrl.isEmpty() && !"null".equals(imageUrl)) {
      String fullUrl = imageUrl.startsWith("/") ? BASE_URL + imageUrl : imageUrl;
      String freshUrl = addVersionQuery(fullUrl, Math.max(1, id), System.currentTimeMillis());
      try {
        URL u = new URL(freshUrl);
        HttpURLConnection c = (HttpURLConnection) u.openConnection();
        c.setUseCaches(false);
        c.setRequestProperty("Cache-Control", "no-store, no-cache, max-age=0");
        c.setRequestProperty("Pragma", "no-cache");
        c.setConnectTimeout(6000);
        c.setReadTimeout(6000);
        try (InputStream is = c.getInputStream()) {
          bigPicture = BitmapFactory.decodeStream(is);
        }
        c.disconnect();
      } catch (Throwable ignored) {}
    }

    final boolean isUpdateNotif = "app_update".equals(notificationType) && downloadUrl != null && !downloadUrl.isEmpty();

    NotificationManager nm = (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
    if (nm != null && areNotificationsGranted(activity)) {
      Intent openIntent = activity.getPackageManager().getLaunchIntentForPackage(activity.getPackageName());
      if (openIntent == null) openIntent = new Intent(activity, activity.getClass());
      openIntent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
      if (isUpdateNotif) {
        openIntent.putExtra(EXTRA_OPEN_UPDATE, true);
        openIntent.putExtra(EXTRA_UPDATE_VERSION, versionName);
        openIntent.putExtra(EXTRA_UPDATE_URL, downloadUrl);
        openIntent.putExtra(EXTRA_UPDATE_CHANGELOG, changelog);
        openIntent.putExtra(EXTRA_UPDATE_MANDATORY, isMandatory);
      }
      PendingIntent pi = PendingIntent.getActivity(
        activity,
        id,
        openIntent,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
      );
      int smallIcon = activity.getApplicationInfo().icon != 0
        ? activity.getApplicationInfo().icon
        : android.R.drawable.ic_dialog_info;

      Notification.Builder builder = Build.VERSION.SDK_INT >= 26
        ? new Notification.Builder(activity, CHANNEL_ID)
        : new Notification.Builder(activity);
      builder.setContentTitle(title)
        .setContentText(body)
        .setSmallIcon(smallIcon)
        .setAutoCancel(true)
        .setContentIntent(pi);
      Bitmap remoteLargeIcon = loadCachedRemoteIconBitmap(activity);
      if (remoteLargeIcon != null) {
        builder.setLargeIcon(remoteLargeIcon);
      }
      if (bigPicture != null) {
        builder.setStyle(new Notification.BigPictureStyle().bigPicture(bigPicture).setSummaryText(body));
      } else {
        builder.setStyle(new Notification.BigTextStyle().bigText(body));
      }
      nm.notify(id, builder.build());
    } else if (isUpdateNotif) {
      MAIN.post(() -> showModernUpdateDialog(activity, APP_NAME, versionName, downloadUrl, changelog, isMandatory));
    } else {
      MAIN.post(() -> {
        new AlertDialog.Builder(activity)
          .setTitle(title)
          .setMessage(body)
          .setPositiveButton("حسناً", null)
          .setNeutralButton("تفعيل الإشعارات", (d, w) -> triggerNotificationPermissionFlow(activity))
          .show();
      });
    }

    postAnalyticsEvent(activity, "notification_received", null);
  }

  private static String computeHmacSha256Hex(String secret, String message) {
    if (secret == null || secret.isEmpty()) return "";
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      SecretKeySpec keySpec = new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256");
      mac.init(keySpec);
      byte[] raw = mac.doFinal(message.getBytes(StandardCharsets.UTF_8));
      StringBuilder sb = new StringBuilder(raw.length * 2);
      for (byte b : raw) {
        sb.append(String.format("%02x", b));
      }
      return sb.toString();
    } catch (Throwable ignored) {
      return "";
    }
  }

  private static void enqueuePendingEvent(Context ctx, JSONObject payload) {
    synchronized (QUEUE_LOCK) {
      try {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(PREF_PENDING_EVENTS, "[]");
        JSONArray arr = new JSONArray(raw);
        arr.put(payload);
        while (arr.length() > 60) {
          JSONArray trimmed = new JSONArray();
          for (int i = 1; i < arr.length(); i++) {
            trimmed.put(arr.get(i));
          }
          arr = trimmed;
        }
        prefs.edit().putString(PREF_PENDING_EVENTS, arr.toString()).apply();
      } catch (Throwable ignored) {}
    }
  }

  private static void flushPendingEventsAsync(final Context ctx) {
    if (BASE_URL.isEmpty() || !isNetworkAvailable(ctx)) return;
    if (!flushInFlight.compareAndSet(false, true)) return;
    new Thread(() -> {
      try {
        JSONArray pending;
        synchronized (QUEUE_LOCK) {
          SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
          pending = new JSONArray(prefs.getString(PREF_PENDING_EVENTS, "[]"));
        }
        if (pending.length() == 0) return;
        JSONArray remaining = new JSONArray();
        String endpoint = BASE_URL + "/api/app-runtime/" + URLEncoder.encode(PACKAGE_NAME, "UTF-8") + "/event";
        for (int i = 0; i < pending.length(); i++) {
          JSONObject ev = pending.optJSONObject(i);
          if (ev == null) continue;
          try {
            int code = postSignedJson(
              endpoint,
              ev,
              ev.optString("deviceId", getDeviceId(ctx)),
              ev.optString("eventType", "interaction"),
              ev.optString("eventId", "")
            );
            if (code >= 500 || code == 0 || code == 429) {
              remaining.put(ev);
            }
          } catch (Throwable t) {
            remaining.put(ev);
          }
        }
        synchronized (QUEUE_LOCK) {
          ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(PREF_PENDING_EVENTS, remaining.toString())
            .apply();
        }
      } catch (Throwable ignored) {
      } finally {
        flushInFlight.set(false);
      }
    }, "appbuilder-analytics-flush").start();
  }

  private static void registerDeviceAsync(final Context ctx, final boolean notifEnabled, final boolean recordOpen) {
    if (BASE_URL.isEmpty()) return;
    new Thread(() -> {
      try {
        String deviceId = getDeviceId(ctx);
        String eventId = "reg_" + UUID.randomUUID().toString();
        JSONObject payload = new JSONObject();
        payload.put("deviceId", deviceId);
        payload.put("eventId", eventId);
        payload.put("platform", "android");
        payload.put("isPreview", false);
        payload.put("notificationsEnabled", notifEnabled);
        payload.put("installedVersionCode", BUILD_VERSION_CODE);
        payload.put("installedIdentityVersion", BUILD_IDENTITY_VERSION);
        payload.put("otaVersion", BUILD_OTA_VERSION);
        payload.put("recordOpen", recordOpen);
        postSignedJson(
          BASE_URL + "/api/app-runtime/" + URLEncoder.encode(PACKAGE_NAME, "UTF-8") + "/register",
          payload,
          deviceId,
          "register",
          eventId
        );
      } catch (Throwable ignored) {}
    }).start();
  }

  private static void postAnalyticsEvent(final Context ctx, final String eventType, final JSONObject meta) {
    if (BASE_URL.isEmpty()) return;
    final String deviceId = getDeviceId(ctx);
    final String eventId = "ev_" + UUID.randomUUID().toString();
    final JSONObject payload = new JSONObject();
    try {
      payload.put("deviceId", deviceId);
      payload.put("eventId", eventId);
      payload.put("platform", "android");
      payload.put("isPreview", false);
      payload.put("eventType", eventType);
      if (meta != null) payload.put("meta", meta);
    } catch (Throwable ignored) {
      return;
    }

    if (!isNetworkAvailable(ctx)) {
      enqueuePendingEvent(ctx, payload);
      return;
    }

    new Thread(() -> {
      try {
        int code = postSignedJson(
          BASE_URL + "/api/app-runtime/" + URLEncoder.encode(PACKAGE_NAME, "UTF-8") + "/event",
          payload,
          deviceId,
          eventType,
          eventId
        );
        if (code >= 500 || code == 0 || code == 429) {
          enqueuePendingEvent(ctx, payload);
        } else {
          flushPendingEventsAsync(ctx);
        }
      } catch (Throwable ignored) {
        enqueuePendingEvent(ctx, payload);
      }
    }).start();
  }

  private static int postSignedJson(String targetUrl, JSONObject payload, String deviceId, String eventType, String eventId) throws Exception {
    HttpURLConnection conn = (HttpURLConnection) new URL(targetUrl).openConnection();
    conn.setRequestMethod("POST");
    conn.setConnectTimeout(6000);
    conn.setReadTimeout(6000);
    conn.setDoOutput(true);
    conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
    String ts = String.valueOf(System.currentTimeMillis());
    conn.setRequestProperty("X-AppBuilder-Timestamp", ts);
    conn.setRequestProperty("X-AppBuilder-App-Id", APP_ID);
    conn.setRequestProperty("X-AppBuilder-Version-Code", String.valueOf(BUILD_VERSION_CODE));
    if (ANALYTICS_SECRET != null && !ANALYTICS_SECRET.isEmpty()) {
      String canonical = ts + "." + PACKAGE_NAME + "." + deviceId + "." + eventType + "." + (eventId == null ? "" : eventId);
      String sig = computeHmacSha256Hex(ANALYTICS_SECRET, canonical);
      if (!sig.isEmpty()) {
        conn.setRequestProperty("X-AppBuilder-Signature", sig);
      }
    }
    byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);
    try (OutputStream os = conn.getOutputStream()) {
      os.write(bytes);
    }
    int code = conn.getResponseCode();
    conn.disconnect();
    return code;
  }
}
`;
}
