import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import type { StoreApkInspection } from '../src/types/app-builder.ts';
import { detectToolchain } from './build-engine.ts';

const execFileAsync = promisify(execFile);

const DEFAULT_MAX_APK_MB = 120;
const MAX_ZIP_ENTRIES = 25000;
const MAX_DECOMPRESSED_BYTES = 750 * 1024 * 1024;
const DANGEROUS_ENTRY_RE = /\.(exe|dll|bat|cmd|msi|vbs|ps1|scr)$/i;

export function getMaxStoreApkBytes(): number {
  const raw = Number(process.env['APPBUILDER_MAX_STORE_APK_MB']);
  const mb = Number.isFinite(raw) && raw >= 5 && raw <= 500 ? raw : DEFAULT_MAX_APK_MB;
  return mb * 1024 * 1024;
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(64 * 1024);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function findBuildToolBinary(toolName: 'aapt2' | 'apksigner'): string | null {
  try {
    const tc = detectToolchain();
    if (tc.androidSdkPath) {
      const buildToolsRoot = path.join(tc.androidSdkPath, 'build-tools');
      if (fs.existsSync(buildToolsRoot)) {
        const versions = fs
          .readdirSync(buildToolsRoot, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        for (const v of versions) {
          const candidate = path.join(buildToolsRoot, v, toolName);
          if (fs.existsSync(candidate)) return candidate;
        }
      }
    }
  } catch {
    // ignore and try well-known paths
  }
  const fallbackRoots = [
    process.env['ANDROID_HOME'],
    process.env['ANDROID_SDK_ROOT'],
    '/home/appuser/.android-toolchain/android-sdk',
    '/www-data-home/.android-toolchain/android-sdk',
  ].filter((x): x is string => Boolean(x));

  for (const sdk of fallbackRoots) {
    const bt = path.join(sdk, 'build-tools');
    if (!fs.existsSync(bt)) continue;
    try {
      const versions = fs
        .readdirSync(bt, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const v of versions) {
        const candidate = path.join(bt, v, toolName);
        if (fs.existsSync(candidate)) return candidate;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function buildToolEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  try {
    const tc = detectToolchain();
    if (tc.javaHome) {
      env['JAVA_HOME'] = tc.javaHome;
      env['PATH'] = `${path.join(tc.javaHome, 'bin')}:${env['PATH'] || ''}`;
    }
  } catch {
    // ignore
  }
  return env;
}

function parseAapt2Badging(output: string): {
  packageName: string;
  versionName: string;
  versionCode: number;
  appLabel?: string;
  minSdk?: number | null;
  targetSdk?: number | null;
  permissions: string[];
} {
  let packageName = '';
  let versionName = '';
  let versionCode = 0;
  let appLabel: string | undefined;
  let minSdk: number | null = null;
  let targetSdk: number | null = null;
  const permissions: string[] = [];

  const pkgMatch = /package:\s+name='([^']+)'(?:\s+versionCode='(\d+)')?(?:\s+versionName='([^']*)')?/i.exec(output);
  if (pkgMatch) {
    packageName = (pkgMatch[1] || '').trim();
    versionCode = Number(pkgMatch[2] || '0') || 0;
    versionName = (pkgMatch[3] || '').trim();
  }

  const labelMatch = /application-label:'([^']*)'/i.exec(output);
  if (labelMatch && labelMatch[1]) {
    appLabel = labelMatch[1].trim();
  }

  const minSdkMatch = /sdkVersion:'(\d+)'/i.exec(output);
  if (minSdkMatch) minSdk = Number(minSdkMatch[1]) || null;

  const targetSdkMatch = /targetSdkVersion:'(\d+)'/i.exec(output);
  if (targetSdkMatch) targetSdk = Number(targetSdkMatch[1]) || null;

  const permRe = /uses-permission:\s+name='([^']+)'/gi;
  let m: RegExpExecArray | null;
  const seen = new Set<string>();
  while ((m = permRe.exec(output)) !== null) {
    const p = (m[1] || '').trim();
    if (p && !seen.has(p) && permissions.length < 40) {
      seen.add(p);
      permissions.push(p);
    }
  }

  return { packageName, versionName, versionCode, appLabel, minSdk, targetSdk, permissions };
}

function parseApkSignerOutput(output: string): {
  verified: boolean;
  certSha256: string | null;
  scheme?: string;
} {
  const verified = /\bVerifies\b/i.test(output) && !/DOES NOT VERIFY/i.test(output);
  const shaMatch = /certificate SHA-256 digest:\s*([0-9a-fA-F:]{32,128})/i.exec(output);
  const certSha256 = shaMatch ? shaMatch[1].replace(/:/g, '').toLowerCase() : null;
  const schemes: string[] = [];
  if (/Verified using v1 scheme \(JAR signing\):\s*true/i.test(output)) schemes.push('v1');
  if (/Verified using v2 scheme \(APK Signature Scheme v2\):\s*true/i.test(output)) schemes.push('v2');
  if (/Verified using v3 scheme \(APK Signature Scheme v3\):\s*true/i.test(output)) schemes.push('v3');
  if (/Verified using v4 scheme/i.test(output)) schemes.push('v4');
  return {
    verified,
    certSha256,
    scheme: schemes.length > 0 ? schemes.join('+') : undefined,
  };
}

export async function verifyAndInspectApk(filePath: string): Promise<StoreApkInspection> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const inspectedWith: string[] = ['zip-scanner'];

  const stat = fs.statSync(filePath);
  const maxBytes = getMaxStoreApkBytes();
  if (stat.size <= 0) {
    throw new Error('ملف APK فارغ أو غير صالح.');
  }
  if (stat.size > maxBytes) {
    throw new Error(`حجم ملف APK يتجاوز الحد الأقصى المسموح (${Math.round(maxBytes / (1024 * 1024))} ميجابايت).`);
  }

  // 1. Verify ZIP magic bytes (PK\x03\x04)
  const fd = fs.openSync(filePath, 'r');
  const magic = Buffer.alloc(4);
  try {
    fs.readSync(fd, magic, 0, 4, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (magic[0] !== 0x50 || magic[1] !== 0x4b || (magic[2] !== 0x03 && magic[2] !== 0x05)) {
    throw new Error('الملف المرفوع ليس حزمة APK / ZIP صالحة.');
  }

  const sha256 = computeFileSha256(filePath);

  // 2. Scan archive structure & defend against zip-bombs / path traversal / dangerous payloads
  const buffer = fs.readFileSync(filePath);
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer, { createFolders: false });
  } catch {
    throw new Error('ملف APK تالف أو تعذر فك بنية الأرشيف الخاصة به.');
  }

  const entryNames = Object.keys(zip.files);
  if (entryNames.length === 0) {
    throw new Error('حزمة APK لا تحتوي على أي ملفات.');
  }
  if (entryNames.length > MAX_ZIP_ENTRIES) {
    throw new Error('تم رفض الملف لأنه يحتوي على عدد مريب من الملفات الداخلية.');
  }

  let hasManifest = false;
  let hasDex = false;
  let hasResources = false;
  let totalUncompressed = 0;

  for (const name of entryNames) {
    if (name.includes('..') || name.startsWith('/') || name.includes('\\')) {
      throw new Error('تم رفض الملف لاحتوائه على مسارات غير آمنة داخل الحزمة.');
    }
    if (name === 'AndroidManifest.xml') hasManifest = true;
    if (/^classes\d*\.dex$/i.test(name)) hasDex = true;
    if (name === 'resources.arsc') hasResources = true;

    const entry = zip.files[name] as any;
    const rawSize = Number(entry?._data?.uncompressedSize || 0);
    if (Number.isFinite(rawSize) && rawSize > 0) {
      totalUncompressed += rawSize;
    }
    if (DANGEROUS_ENTRY_RE.test(name)) {
      throw new Error(`تم رفض الملف لاحتوائه على ملف تنفيذي غير مسموح: ${path.basename(name)}`);
    }
  }

  if (totalUncompressed > MAX_DECOMPRESSED_BYTES) {
    throw new Error('تم رفض الملف لأن حجمه بعد فك الضغط يتجاوز الحد الآمن.');
  }
  if (!hasManifest) {
    throw new Error('ملف APK غير صالح: يفتقد إلى AndroidManifest.xml.');
  }
  if (!hasDex) {
    errors.push('ملف APK يفتقد إلى classes.dex (لا يحتوي على كود تنفيذي لأندرويد).');
  }
  if (!hasResources) {
    warnings.push('الحزمة لا تحتوي على ملف resources.arsc.');
  }

  // 3. Extract authoritative metadata via aapt2
  let packageName = '';
  let versionName = '';
  let versionCode = 0;
  let appLabel: string | undefined;
  let minSdk: number | null = null;
  let targetSdk: number | null = null;
  let permissions: string[] = [];

  const aapt2 = findBuildToolBinary('aapt2');
  const env = buildToolEnv();
  if (aapt2) {
    inspectedWith.push('aapt2');
    try {
      const { stdout, stderr } = await execFileAsync(aapt2, ['dump', 'badging', filePath], {
        env,
        timeout: 25_000,
        maxBuffer: 4 * 1024 * 1024,
      });
      const parsed = parseAapt2Badging(`${stdout}\n${stderr}`);
      packageName = parsed.packageName;
      versionName = parsed.versionName;
      versionCode = parsed.versionCode;
      appLabel = parsed.appLabel;
      minSdk = parsed.minSdk ?? null;
      targetSdk = parsed.targetSdk ?? null;
      permissions = parsed.permissions;
    } catch (err: any) {
      const msg = String(err?.stderr || err?.message || '').slice(0, 220);
      errors.push(`تعذر قراءة بيانات AndroidManifest عبر aapt2: ${msg || 'ملف APK غير قياسي'}`);
    }
  } else {
    warnings.push('أداة aapt2 غير متوفرة حالياً في بيئة الخادم؛ يرجى التحقق اليدوي من البيانات.');
  }

  // 4. Verify cryptographic signature & extract SHA-256 certificate fingerprint via apksigner
  let signatureVerified = false;
  let signingCertSha256: string | null = null;
  let signatureScheme: string | undefined;

  const apksigner = findBuildToolBinary('apksigner');
  if (apksigner) {
    inspectedWith.push('apksigner');
    try {
      const { stdout, stderr } = await execFileAsync(
        apksigner,
        ['verify', '--verbose', '--print-certs', filePath],
        {
          env,
          timeout: 30_000,
          maxBuffer: 4 * 1024 * 1024,
        },
      );
      const sig = parseApkSignerOutput(`${stdout}\n${stderr}`);
      signatureVerified = sig.verified;
      signingCertSha256 = sig.certSha256;
      signatureScheme = sig.scheme;
      if (!sig.verified) {
        errors.push('فشل التحقق من التوقيع الرقمي لملف APK. لا يُسمح برفع تطبيقات غير موقّعة.');
      }
    } catch (err: any) {
      const combined = String(`${err?.stdout || ''}\n${err?.stderr || ''}\n${err?.message || ''}`);
      if (/DOES NOT VERIFY|No signatures|Missing META-INF/i.test(combined)) {
        errors.push('ملف APK غير موقّع رقمياً أو تم التلاعب بتوقيعه.');
      } else {
        warnings.push('تعذر إتمام الفحص التلقائي للتوقيع عبر apksigner.');
      }
    }
  } else {
    warnings.push('أداة apksigner غير متوفرة حالياً في بيئة الخادم؛ سيُراجع التوقيع يدوياً.');
  }

  if (aapt2 && (!packageName || !/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(packageName))) {
    errors.push('اسم الحزمة (Package Name) غير صالح أو غير موجود داخل ملف APK.');
  }
  if (versionCode < 1 && aapt2) {
    warnings.push('لم يتم العثور على versionCode صالح (>= 1) داخل APK.');
  }

  const highRiskPerms = [
    'android.permission.READ_SMS',
    'android.permission.SEND_SMS',
    'android.permission.RECEIVE_SMS',
    'android.permission.CALL_PHONE',
    'android.permission.READ_CALL_LOG',
    'android.permission.SYSTEM_ALERT_WINDOW',
    'android.permission.REQUEST_INSTALL_PACKAGES',
    'android.permission.BIND_ACCESSIBILITY_SERVICE',
  ];
  const flaggedPerms = permissions.filter((p) => highRiskPerms.includes(p));
  if (flaggedPerms.length > 0) {
    warnings.push(`يحتوي التطبيق على أذونات حساسة تحتاج مراجعة يدوية: ${flaggedPerms.map((p) => p.split('.').pop()).join(', ')}`);
  }

  return {
    valid: errors.length === 0,
    packageName,
    versionName: versionName || '1.0.0',
    versionCode: Math.max(1, versionCode || 1),
    appLabel,
    minSdk,
    targetSdk,
    fileSizeBytes: stat.size,
    sha256,
    signingCertSha256,
    signatureVerified,
    signatureScheme,
    permissions,
    entriesCount: entryNames.length,
    warnings,
    errors,
    inspectedWith,
  };
}

export function checkUpdateCompatibility(params: {
  originalPackageName: string;
  originalVersionCode: number;
  originalSigningCertSha256?: string | null;
  candidate: StoreApkInspection;
}): {
  compatible: boolean;
  packageMatches: boolean;
  signatureMatches: boolean;
  versionCodeHigher: boolean;
  reasons: string[];
} {
  const { originalPackageName, originalVersionCode, originalSigningCertSha256, candidate } = params;
  const reasons: string[] = [];

  const packageMatches =
    Boolean(candidate.packageName) &&
    candidate.packageName.trim().toLowerCase() === originalPackageName.trim().toLowerCase();
  if (!packageMatches) {
    reasons.push(
      `اسم الحزمة غير مطابق: الأصلي (${originalPackageName}) بينما التحديث (${candidate.packageName || 'غير معروف'}).`,
    );
  }

  const versionCodeHigher = candidate.versionCode > originalVersionCode;
  if (!versionCodeHigher) {
    reasons.push(
      `رقم الإصدار (versionCode) يجب أن يكون أعلى من الإصدار المنشور حالياً (${originalVersionCode})؛ الإصدار المرفوع (${candidate.versionCode}).`,
    );
  }

  let signatureMatches = true;
  if (originalSigningCertSha256 && candidate.signingCertSha256) {
    signatureMatches =
      originalSigningCertSha256.replace(/:/g, '').toLowerCase() ===
      candidate.signingCertSha256.replace(/:/g, '').toLowerCase();
    if (!signatureMatches) {
      reasons.push(
        'توقيع ملف APK (Certificate SHA-256) لا يطابق مفتاح توقيع التطبيق الأصلي. يجب توقيع التحديث بنفس الـ Keystore.',
      );
    }
  } else if (originalSigningCertSha256 && !candidate.signingCertSha256) {
    signatureMatches = false;
    reasons.push('تعذر قراءة توقيع ملف APK للتحديث لمطابقته مع شهادة التطبيق الأصلي.');
  }

  return {
    compatible: packageMatches && signatureMatches && versionCodeHigher,
    packageMatches,
    signatureMatches,
    versionCodeHigher,
    reasons,
  };
}
