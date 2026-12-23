import test from 'node:test';
import assert from 'node:assert/strict';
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
  injectGradleDependency,
  injectPubspecDependency,
  isPreviewTelemetryEvent,
  lintProjectFileStatic,
  normalizeIdeMetadata,
  parseGradleDependencies,
  parsePubspecDependencies,
  removeGradleDependency,
  resolveUploadFileNameFromUrl,
  sanitizeExternalUrl,
  sanitizeProjectFilePath,
  searchProjectFiles,
  shouldSendAutoUpdateNotification,
  validatePackageName,
  validateVersionName,
} from './builder-logic.ts';

test('validatePackageName accepts valid Android application IDs and rejects invalid ones', () => {
  assert.equal(validatePackageName('com.appbuilder.store').valid, true);
  assert.equal(validatePackageName('net.dev_1.app2').valid, true);
  assert.equal(validatePackageName('invalid').valid, false);
  assert.equal(validatePackageName('Com.Upper.App').valid, false);
  assert.equal(validatePackageName('com.123.app').valid, false);
});

test('validateVersionName enforces numeric dot semver', () => {
  assert.equal(validateVersionName('1.0.0'), true);
  assert.equal(validateVersionName('2.4'), true);
  assert.equal(validateVersionName('v1.0.0'), false);
});

test('sanitizeExternalUrl blocks unsafe schemes and preserves http/https and relative paths', () => {
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), '#');
  assert.equal(sanitizeExternalUrl('https://example.com/app'), 'https://example.com/app');
  assert.equal(sanitizeExternalUrl('/uploads/logo.png'), '/uploads/logo.png');
});

test('sanitizeProjectFilePath blocks zip-slip traversal and normalizes slashes', () => {
  assert.equal(sanitizeProjectFilePath('../etc/passwd'), null);
  assert.equal(sanitizeProjectFilePath('app/../../secret.txt'), null);
  assert.equal(sanitizeProjectFilePath('/www\\index.html'), 'www/index.html');
  assert.equal(sanitizeProjectFilePath('app/src/main/java/MainActivity.kt'), 'app/src/main/java/MainActivity.kt');
});

test('detectStackFromFiles accurately identifies flutter, kotlin, java, and web projects', () => {
  assert.equal(detectStackFromFiles([{ path: 'pubspec.yaml', content: 'name: app' }]), 'flutter');
  assert.equal(detectStackFromFiles([{ path: 'app/src/main/java/MainActivity.kt', content: '' }]), 'kotlin');
  assert.equal(detectStackFromFiles([{ path: 'app/src/main/java/MainActivity.java', content: '' }]), 'java');
  assert.equal(detectStackFromFiles([{ path: 'www/index.html', content: '' }]), 'web');
});

test('searchProjectFiles locates case-insensitive matches with exact line numbers', () => {
  const hits = searchProjectFiles(
    [
      { path: 'www/index.html', content: '<h1>Hello</h1>\n<button id="tap">Tap</button>' },
      { path: 'www/app.js', content: 'console.log("TAP");' },
    ],
    'tap',
  );
  assert.equal(hits.length, 2);
  assert.deepEqual(hits[0], { path: 'www/index.html', line: 2, snippet: '<button id="tap">Tap</button>' });
  assert.equal(hits[1].path, 'www/app.js');
});

test('lintProjectFileStatic catches unclosed braces and invalid JSON', () => {
  const javaDiag = lintProjectFileStatic({
    path: 'MainActivity.java',
    content: 'public class MainActivity {\n  void run() {\n}',
  });
  assert.equal(javaDiag.length, 1);
  assert.equal(javaDiag[0].severity, 'error');

  const jsonDiag = lintProjectFileStatic({ path: 'data.json', content: '{ bad json' });
  assert.equal(jsonDiag.length, 1);
});

test('Gradle and pubspec dependency helpers add, parse, and remove packages cleanly', () => {
  const gradle = 'dependencies {\n}\n';
  const added = injectGradleDependency(gradle, 'com.squareup.okhttp3:okhttp:4.12.0');
  assert.deepEqual(parseGradleDependencies(added), ['com.squareup.okhttp3:okhttp:4.12.0']);
  const removed = removeGradleDependency(added, 'com.squareup.okhttp3:okhttp:4.12.0');
  assert.deepEqual(parseGradleDependencies(removed), []);

  const pub = 'dependencies:\n  flutter:\n    sdk: flutter\n';
  const pubAdded = injectPubspecDependency(pub, 'http: ^1.2.1');
  assert.deepEqual(parsePubspecDependencies(pubAdded), ['http: ^1.2.1']);
});

test('checkPlanQuota enforces project, build, and AAB constraints', () => {
  const freePlan = {
    maxProjects: 3,
    maxAiGenerations: 5,
    maxBuildsPerMonth: 10,
    allowAabExport: false,
  };
  assert.equal(checkPlanQuota({ plan: freePlan, currentProjectsCount: 3, aiCreditsUsed: 0, buildsThisMonth: 0, action: 'create_project' }).allowed, false);
  assert.equal(checkPlanQuota({ plan: freePlan, currentProjectsCount: 0, aiCreditsUsed: 0, buildsThisMonth: 0, action: 'build_aab' }).allowed, false);
  assert.equal(checkPlanQuota({ plan: freePlan, currentProjectsCount: 0, aiCreditsUsed: 0, buildsThisMonth: 0, action: 'build_apk' }).allowed, true);
});

test('hasAppIdentityChanged detects name or icon edits accurately', () => {
  assert.equal(
    hasAppIdentityChanged({ prevName: 'تطبيق 1', nextName: 'تطبيق 1', prevIcon: 'data:image/png;base64,AA', nextIcon: 'data:image/png;base64,AA' }),
    false,
  );
  assert.equal(
    hasAppIdentityChanged({ prevName: 'تطبيق 1', nextName: 'تطبيق 2', prevIcon: undefined, nextIcon: undefined }),
    true,
  );
  assert.equal(
    hasAppIdentityChanged({ prevName: 'تطبيق 1', nextName: 'تطبيق 1', prevIcon: undefined, nextIcon: 'data:image/png;base64,BB' }),
    true,
  );
});

test('normalizeIdeMetadata preserves transparent status bar, orientation, autoRotateOnVideo, and notification defaults', () => {
  const meta = normalizeIdeMetadata(
    {
      statusBarMode: 'transparent',
      orientationMode: 'portrait',
      autoRotateOnVideo: true,
      notificationPromptEnabled: true,
      otaVersion: 4,
      identityVersion: 2,
    },
    'web',
  );
  assert.equal(meta.statusBarMode, 'transparent');
  assert.equal(meta.fullscreen, false);
  assert.equal(meta.orientationMode, 'portrait');
  assert.equal(meta.autoRotateOnVideo, true);
  assert.equal(meta.notificationPromptEnabled, true);
  assert.equal(meta.otaVersion, 4);
  assert.equal(meta.identityVersion, 2);
  assert.equal(meta.permissions.includes('android.permission.POST_NOTIFICATIONS'), true);
  assert.equal(meta.hideScrollbar, true);
  assert.equal(meta.mediaControlsEnabled, true);
});

test('normalizeIdeMetadata validates splash image/video URLs, clamps duration 1..30s, and respects opt-out flags', () => {
  const validVideo = normalizeIdeMetadata(
    {
      splashEnabled: true,
      splashMediaUrl: '/uploads/media_1_demo.mp4',
      splashDurationSec: 99,
      hideScrollbar: false,
      mediaControlsEnabled: false,
    },
    'kotlin',
  );
  assert.equal(validVideo.splashEnabled, true);
  assert.equal(validVideo.splashMediaType, 'video');
  assert.equal(validVideo.splashDurationSec, 30);
  assert.equal(validVideo.hideScrollbar, false);
  assert.equal(validVideo.mediaControlsEnabled, false);

  const unsafeSplash = normalizeIdeMetadata(
    {
      splashEnabled: true,
      splashMediaUrl: 'javascript:alert(1)',
      splashDurationSec: -5,
    },
    'web',
  );
  assert.equal(unsafeSplash.splashEnabled, false);
  assert.equal(unsafeSplash.splashMediaUrl, undefined);
  assert.equal(unsafeSplash.splashDurationSec, 1);
});

test('normalizeIdeMetadata handles offlineModeEnabled and otaTimestampMs, and hasOtaPayloadChanged detects updates', () => {
  const prevMeta = normalizeIdeMetadata({ offlineModeEnabled: false, otaVersion: 2, otaTimestampMs: 1700000000000 }, 'web');
  const nextMeta = normalizeIdeMetadata({ offlineModeEnabled: true, otaVersion: 2, otaTimestampMs: 1700000005000 }, 'web');
  assert.equal(prevMeta.offlineModeEnabled, false);
  assert.equal(nextMeta.offlineModeEnabled, true);
  assert.equal(nextMeta.otaTimestampMs, 1700000005000);

  const sameFiles = [{ path: 'www/index.html', content: '<h1>v1</h1>' }];
  const changedFiles = [{ path: 'www/index.html', content: '<h1>v2</h1>' }];
  assert.equal(hasOtaPayloadChanged({ prevFiles: sameFiles, nextFiles: sameFiles, prevMeta, nextMeta: prevMeta }), false);
  assert.equal(hasOtaPayloadChanged({ prevFiles: sameFiles, nextFiles: changedFiles, prevMeta, nextMeta: prevMeta }), true);
  assert.equal(hasOtaPayloadChanged({ prevFiles: sameFiles, nextFiles: sameFiles, prevMeta, nextMeta }), true);
});

test('normalizeIdeMetadata accepts /uploads icon URLs and defaults splashFrequency to always', () => {
  const metaDefault = normalizeIdeMetadata(
    {
      appIcon: '/uploads/icon_1_abc_512.png',
      appIconThumb: '/uploads/icon_1_abc_256.webp',
    },
    'web',
  );
  assert.equal(metaDefault.appIcon, '/uploads/icon_1_abc_512.png');
  assert.equal(metaDefault.appIconThumb, '/uploads/icon_1_abc_256.webp');
  assert.equal(metaDefault.splashFrequency, 'always');

  const metaOnce = normalizeIdeMetadata(
    {
      splashFrequency: 'once',
      otaChangelog: 'تحسين الأداء وإصلاح الأخطاء',
      otaForceUpdate: true,
      otaLastDeliveryLog: {
        otaVersion: 2,
        targetedDevices: 12,
        skippedUpToDate: 5,
        forceUpdate: true,
        changelog: 'إصلاح أمني',
        identityChanged: false,
        sentAt: '2026-12-19T00:00:00.000Z',
      },
    },
    'kotlin',
  );
  assert.equal(metaOnce.splashFrequency, 'once');
  assert.equal(metaOnce.otaChangelog, 'تحسين الأداء وإصلاح الأخطاء');
  assert.equal(metaOnce.otaForceUpdate, true);
  assert.equal(metaOnce.otaLastDeliveryLog?.targetedDevices, 12);

  const metaUnsafe = normalizeIdeMetadata({ appIcon: 'javascript:alert(1)' }, 'web');
  assert.equal(metaUnsafe.appIcon, undefined);

  const changedSplashFreq = hasOtaPayloadChanged({
    prevFiles: [],
    nextFiles: [],
    prevMeta: metaDefault,
    nextMeta: normalizeIdeMetadata({ ...metaDefault, splashFrequency: 'once' }, 'web'),
  });
  assert.equal(changedSplashFreq, true);
});

test('getStackBuildCapability reflects truthful direct SDK, Gradle, and Flutter capabilities', () => {
  const noFlutter = {
    javaAvailable: true,
    androidSdkPath: '/home/appuser/.android-toolchain/android-sdk',
    gradleBinary: '/home/appuser/.android-toolchain/gradle/bin/gradle',
    flutterBinary: null,
  };
  assert.equal(getStackBuildCapability('web', noFlutter).mode, 'direct-sdk');
  assert.equal(getStackBuildCapability('web', noFlutter).canBuildApk, true);
  assert.equal(getStackBuildCapability('java', noFlutter).canBuildApk, true);
  assert.equal(getStackBuildCapability('kotlin', noFlutter).mode, 'gradle');
  assert.equal(getStackBuildCapability('kotlin', noFlutter).canBuildApk, true);
  assert.equal(getStackBuildCapability('flutter', noFlutter).mode, 'source-only');
  assert.equal(getStackBuildCapability('flutter', noFlutter).canBuildApk, false);
  assert.equal(getStackBuildCapability('flutter', noFlutter).canBuildAab, false);

  const withFlutter = { ...noFlutter, flutterBinary: '/opt/flutter/bin/flutter' };
  assert.equal(getStackBuildCapability('flutter', withFlutter).mode, 'flutter');
  assert.equal(getStackBuildCapability('flutter', withFlutter).canBuildApk, true);
});

test('classifyUpdateTargetDevices targets only older active devices and respects forceUpdate', () => {
  const devices = [
    { deviceId: 'd1', installedVersionCode: 1, installedIdentityVersion: 1, otaVersion: 1, notificationsEnabled: true },
    { deviceId: 'd2', installedVersionCode: 2, installedIdentityVersion: 2, otaVersion: 5, notificationsEnabled: true },
    { deviceId: 'd3', installedVersionCode: 1, installedIdentityVersion: 1, otaVersion: 1, notificationsEnabled: false },
  ];
  const normal = classifyUpdateTargetDevices({
    devices,
    targetOtaVersion: 5,
    targetVersionCode: 2,
    targetIdentityVersion: 2,
    identityChanged: false,
    forceUpdate: false,
  });
  assert.deepEqual(normal.targetedIds, ['d1']);
  assert.equal(normal.skippedUpToDate, 1);
  assert.equal(normal.skippedNotificationsDisabled, 1);

  const forced = classifyUpdateTargetDevices({
    devices,
    targetOtaVersion: 5,
    targetVersionCode: 2,
    targetIdentityVersion: 2,
    identityChanged: false,
    forceUpdate: true,
  });
  assert.deepEqual(forced.targetedIds, ['d1', 'd2']);
  assert.equal(forced.skippedUpToDate, 0);
});

test('checkOtaRateLimit enforces cooldown unless forceUpdate is true', () => {
  const now = 1_700_000_030_000;
  const blocked = checkOtaRateLimit({
    lastOtaPublishedAt: new Date(now - 10_000).toISOString(),
    nowMs: now,
    cooldownMs: 30_000,
    forceUpdate: false,
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSec, 20);

  const allowedExpired = checkOtaRateLimit({
    lastOtaPublishedAt: new Date(now - 35_000).toISOString(),
    nowMs: now,
    cooldownMs: 30_000,
    forceUpdate: false,
  });
  assert.equal(allowedExpired.allowed, true);

  const allowedForced = checkOtaRateLimit({
    lastOtaPublishedAt: new Date(now - 2_000).toISOString(),
    nowMs: now,
    cooldownMs: 30_000,
    forceUpdate: true,
  });
  assert.equal(allowedForced.allowed, true);
});

test('isPreviewTelemetryEvent accurately separates web preview and real Android devices', () => {
  assert.equal(isPreviewTelemetryEvent({ isPreview: true, platform: 'android', deviceId: 'and_1' }), true);
  assert.equal(isPreviewTelemetryEvent({ platform: 'web_preview', deviceId: 'abc' }), true);
  assert.equal(isPreviewTelemetryEvent({ platform: 'preview', deviceId: 'abc' }), true);
  assert.equal(isPreviewTelemetryEvent({ platform: 'android', deviceId: 'preview_xyz123' }), true);
  assert.equal(isPreviewTelemetryEvent({ platform: 'android', deviceId: 'and_real123456' }), false);
});

test('shouldSendAutoUpdateNotification fires once per official version release only', () => {
  assert.equal(
    shouldSendAutoUpdateNotification({ isOfficialUpdate: false, sendUpdateNotification: true, versionCode: 2, lastNotifiedVersionCode: 1 }),
    false,
  );
  assert.equal(
    shouldSendAutoUpdateNotification({ isOfficialUpdate: true, sendUpdateNotification: false, versionCode: 2, lastNotifiedVersionCode: 1 }),
    false,
  );
  assert.equal(
    shouldSendAutoUpdateNotification({ isOfficialUpdate: true, sendUpdateNotification: true, versionCode: 2, lastNotifiedVersionCode: 2 }),
    false,
  );
  assert.equal(
    shouldSendAutoUpdateNotification({ isOfficialUpdate: true, sendUpdateNotification: true, versionCode: 3, lastNotifiedVersionCode: 2 }),
    true,
  );
});

test('extractUploadFileNamesFromRefs extracts deduplicated safe filenames from upload URLs', () => {
  const names = extractUploadFileNamesFromRefs([
    '/uploads/icon_1_abc.png?v=2&t=123',
    'https://example.com/api/uploads/splash_2_def.mp4',
    '/uploads/icon_1_abc.png',
    'https://cdn.example.com/other.png',
    null,
  ]);
  assert.deepEqual(names.sort(), ['icon_1_abc.png', 'splash_2_def.mp4']);
});

test('dedupeProjects keeps only the latest record per (userId, packageName) case-insensitively', () => {
  const deduped = dedupeProjects([
    { id: 1, userId: 4, packageName: 'com.app.One', updatedAt: '2026-12-18T10:00:00Z' },
    { id: 2, userId: 4, packageName: 'com.app.one', updatedAt: '2026-12-19T10:00:00Z' },
    { id: 3, userId: 5, packageName: 'com.app.one', updatedAt: '2026-12-18T10:00:00Z' },
    { id: 4, userId: 4, packageName: 'com.app.two', updatedAt: '2026-12-18T12:00:00Z' },
  ]);
  assert.deepEqual(
    deduped.map((p) => p.id).sort((a, b) => a - b),
    [2, 3, 4],
  );
});

test('resolveUploadFileNameFromUrl parses relative, API, and same-origin URLs safely while rejecting foreign origins and traversal', () => {
  const origin = 'https://builder.example.com';

  assert.equal(resolveUploadFileNameFromUrl('/uploads/photo_1.png'), 'photo_1.png');
  assert.equal(resolveUploadFileNameFromUrl('/api/uploads/photo_2.JPG?v=3#top'), 'photo_2.JPG');
  assert.equal(
    resolveUploadFileNameFromUrl('https://builder.example.com/uploads/cam_123.heic?cache=1', origin),
    'cam_123.heic',
  );
  assert.equal(
    resolveUploadFileNameFromUrl('https://builder.example.com/api/uploads/banner_1.heif', origin),
    'banner_1.heif',
  );
  assert.equal(
    resolveUploadFileNameFromUrl('https://builder.example.com/uploads/card_1.jfif', origin),
    'card_1.jfif',
  );
  assert.equal(
    resolveUploadFileNameFromUrl('https://builder.example.com/uploads/intro_1.m4v', origin),
    'intro_1.m4v',
  );

  // Foreign origin must be rejected when serverBaseUrl is provided
  assert.equal(
    resolveUploadFileNameFromUrl('https://evil.example.org/uploads/photo_1.png', origin),
    null,
  );
  // Path traversal & unsafe filenames must be rejected
  assert.equal(resolveUploadFileNameFromUrl('/uploads/../secret.png'), null);
  assert.equal(resolveUploadFileNameFromUrl('/uploads/%2e%2e/secret.png'), null);
  assert.equal(resolveUploadFileNameFromUrl('/uploads/nested/photo.png'), null);
  assert.equal(resolveUploadFileNameFromUrl('/uploads/shell.sh'), null);
  assert.equal(resolveUploadFileNameFromUrl('javascript:alert(1)'), null);
  assert.equal(resolveUploadFileNameFromUrl(''), null);
});

test('extractUploadFileNamesFromRefs finds uploads inside HTML and CSS strings including query strings and mobile formats', () => {
  const html = `
    <img src="/uploads/hero_1.JPG?v=2" alt="hero" />
    <img src="https://builder.example.com/api/uploads/icon_2.heif#view" />
  `;
  const css = `
    .banner { background-image: url('/uploads/bg_3.jfif'); }
    .splash { background: url(/uploads/clip_4.m4v?t=1); }
  `;
  const extracted = extractUploadFileNamesFromRefs([html, css]);
  assert.deepEqual(
    extracted.sort(),
    ['bg_3.jfif', 'clip_4.m4v', 'hero_1.JPG', 'icon_2.heif'],
  );
});

