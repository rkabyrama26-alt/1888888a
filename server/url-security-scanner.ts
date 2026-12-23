import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { DATA_DIR } from './storage-paths.ts';

export type SecuritySeverity = 'critical' | 'high' | 'medium' | 'low';
export type SecurityDecision = 'approved' | 'rejected';
export type OwnershipMethod =
  | 'verified_meta'
  | 'verified_file'
  | 'verified_dns'
  | 'authorized_declaration'
  | 'pending';

export interface SecurityFinding {
  id: string;
  stage:
    | 'availability'
    | 'content'
    | 'phishing'
    | 'malware'
    | 'policy'
    | 'ownership'
    | 'ssrf';
  severity: SecuritySeverity;
  titleAr: string;
  titleEn: string;
  detailAr: string;
  detailEn: string;
  evidence?: string;
}

export interface ScannedPageSummary {
  url: string;
  statusCode: number;
  title: string;
  contentType: string;
  bytes: number;
  formsCount: number;
  passwordFormsCount: number;
  externalScriptsCount: number;
  externalLinksCount: number;
}

export interface WebsiteSecurityReport {
  scanId: string;
  userId: number;
  requestedUrl: string;
  finalUrl: string;
  hostname: string;
  domain: string;
  siteName: string;
  description: string;
  faviconUrl: string | null;
  checkedAt: string;
  expiresAt: string;
  stagesCompleted: string[];
  availabilityStatus: {
    reachable: boolean;
    statusCode: number | null;
    isHttps: boolean;
    tlsValid: boolean;
    responseTimeMs: number;
    redirectCount: number;
    redirectChain: string[];
    securityHeaders: {
      hsts: boolean;
      csp: boolean;
      xFrameOptions: boolean;
      xContentTypeOptions: boolean;
    };
  };
  detectedContent: {
    pagesScanned: number;
    pages: ScannedPageSummary[];
    hasForms: boolean;
    hasPasswordForms: boolean;
    hasPaymentIndicators: boolean;
    externalOrigins: string[];
    suspiciousDownloads: string[];
    hasPrivacyPolicy: boolean;
    hasTermsOfService: boolean;
    hasManifest: boolean;
  };
  violationsAndRisks: SecurityFinding[];
  requiredPermissionsAndOrigins: {
    permissions: Array<{ name: string; reasonAr: string; reasonEn: string }>;
    externalOrigins: string[];
  };
  ownershipVerification: {
    status: OwnershipMethod;
    challengeToken: string;
    metaTag: string;
    wellKnownUrl: string;
    wellKnownFileContent: string;
    dnsTxtRecord: string;
    verifiedAt: string | null;
    declaredByUser: boolean;
    declaredRole: string | null;
  };
  riskScore: number;
  riskLevel: 'safe' | 'low' | 'medium' | 'high' | 'critical';
  securityResult: 'pass' | 'warning' | 'blocked';
  finalDecision: SecurityDecision;
  rejectionReasonsAr: string[];
  disclaimerAr: string;
  disclaimerEn: string;
  approvalSignature?: string;
}

interface PersistedScanStore {
  scans: Record<string, WebsiteSecurityReport>;
  challenges: Record<string, { token: string; domain: string; userId: number; createdAt: string }>;
}

const SCANS_FILE = path.join(DATA_DIR, 'url-security-scans.json');
const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB per page
const REQUEST_TIMEOUT_MS = 8000;
const MAX_INTERNAL_PAGES = 5;
const SCAN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const ALLOWED_PORTS = new Set([80, 443]);

const HMAC_SECRET =
  (process.env.URL_SCAN_SECRET || process.env.SESSION_SECRET || '').trim() ||
  crypto.randomBytes(32).toString('hex');

const DISCLAIMER_AR =
  'تنبيه مهم: نجاح الفحص الآلي يقلل المخاطر المحتملة لكنه لا يشكّل ضماناً مطلقاً لسلامة الموقع أو قانونيته. تقع مسؤولية المحتوى والتصاريح القانونية على صاحب التطبيق، وتستمر المنصة في المراقبة الدورية مع إمكانية إيقاف التطبيق إذا ظهرت مخاطر جديدة.';
const DISCLAIMER_EN =
  'Note: Passing automated security checks reduces risk but is not an absolute guarantee of website safety or legality. The app owner remains legally responsible, and continuous monitoring may suspend the app if new risks emerge.';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
  'broadcasthost',
  'ip6-localhost',
  'ip6-loopback',
]);

const SHORTENER_DOMAINS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'is.gd',
  'ow.ly',
  'rb.gy',
  'cutt.ly',
  'shorturl.at',
  'rebrand.ly',
]);

const SUSPICIOUS_TLDS = new Set([
  'zip',
  'mov',
  'tk',
  'ml',
  'ga',
  'cf',
  'gq',
  'top',
  'work',
  'click',
  'loan',
  'kim',
  'country',
  'xin',
]);

const DANGEROUS_DOWNLOAD_EXT_RE = /\.(exe|msi|bat|cmd|ps1|sh|scr|vbs|js|jse|hta|jar|dll|com|pif|apk)(\?|#|$)/i;

const BRAND_IMPERSONATION_RULES: Array<{ brand: string; officialDomains: string[]; keywords: RegExp }> = [
  { brand: 'PayPal', officialDomains: ['paypal.com', 'paypalobjects.com'], keywords: /\bpaypal\b/i },
  { brand: 'Google', officialDomains: ['google.com', 'googleapis.com', 'googleusercontent.com', 'gmail.com'], keywords: /\b(google account|sign in with google|تسجيل الدخول إلى جوجل)\b/i },
  { brand: 'Apple', officialDomains: ['apple.com', 'icloud.com'], keywords: /\b(apple id|icloud sign in|حساب أبل)\b/i },
  { brand: 'Facebook', officialDomains: ['facebook.com', 'fb.com', 'meta.com'], keywords: /\b(facebook login|تسجيل الدخول إلى فيسبوك)\b/i },
  { brand: 'Instagram', officialDomains: ['instagram.com'], keywords: /\b(instagram login|verify instagram|توثيق إنستغرام|توثيق انستقرام)\b/i },
  { brand: 'WhatsApp', officialDomains: ['whatsapp.com', 'wa.me'], keywords: /\b(whatsapp web|whatsapp verify|تفعيل واتساب|واتساب ويب)\b/i },
  { brand: 'Telegram', officialDomains: ['telegram.org', 't.me'], keywords: /\b(telegram login|telegram verify|توثيق تليجرام|توثيق تلغرام)\b/i },
  { brand: 'Binance', officialDomains: ['binance.com'], keywords: /\b(binance login|binance wallet|بينانس)\b/i },
  { brand: 'Visa / Mastercard', officialDomains: ['visa.com', 'mastercard.com'], keywords: /\b(verify your visa|mastercard security check|تحديث بطاقة فيزا)\b/i },
];

const MALWARE_PATTERNS: Array<{ re: RegExp; titleAr: string; detailAr: string; severity: SecuritySeverity }> = [
  {
    re: /(coinhive|cryptonight|webminepool|minero\.cc|coin-hive|jsecoin)/i,
    titleAr: 'اكتشاف سكربت تعدين عملات خفي',
    detailAr: 'تم العثور على مؤشرات لمكتبات تعدين العملات الرقمية داخل متصفح المستخدم (Cryptojacking).',
    severity: 'critical',
  },
  {
    re: /eval\s*\(\s*(atob|unescape|decodeURIComponent|String\.fromCharCode)\s*\(/i,
    titleAr: 'كود JavaScript مموّه ومشبوه',
    detailAr: 'يحتوي الموقع على تعليمات eval مموهة تُستخدم غالباً لإخفاء برمجيات خبيثة أو سرقة الجلسات.',
    severity: 'high',
  },
  {
    re: /document\.write\s*\(\s*unescape\s*\(/i,
    titleAr: 'حقن محتوى مموّه عبر document.write',
    detailAr: 'تم اكتشاف نمط شائع لحقن إعلانات خبيثة أو نوافذ تصيد مخفية.',
    severity: 'high',
  },
];

const PHISHING_PATTERNS: Array<{ re: RegExp; titleAr: string; detailAr: string; severity: SecuritySeverity }> = [
  {
    re: /(seed\s*phrase|recovery\s*phrase|mnemonic\s*phrase|12[\s-]*word\s*phrase|24[\s-]*word\s*phrase|عبارة\s*الاسترداد|كلمات\s*الاسترداد)/i,
    titleAr: 'مؤشر لسرقة محافظ العملات الرقمية',
    detailAr: 'يطلب الموقع كلمات أو عبارة الاسترداد السرية للمحافظ الرقمية، وهو نمط تصيد شديد الخطورة.',
    severity: 'critical',
  },
  {
    re: /(verify\s+your\s+(account|card|identity)\s+immediately|account\s+will\s+be\s+suspended\s+in\s+\d+|سيتم\s+(إيقاف|تعليق|حظر)\s+حسابك\s+خلال)/i,
    titleAr: 'لغة تخويف واستعجال شائعة في التصيد',
    detailAr: 'تظهر عبارات تحث المستخدم على إدخال بياناته بشكل عاجل لتفادي إيقاف الحساب.',
    severity: 'high',
  },
  {
    re: /(enter\s+(your\s+)?(cvv|cvc|pin\s+code)|رقم\s*البطاقة.*رمز\s*(الأمان|cvv))/i,
    titleAr: 'جمع مباشر لبيانات البطاقات البنكية',
    detailAr: 'تم العثور على طلب مباشر لرقم البطاقة ورمز الأمان CVV داخل الصفحة.',
    severity: 'high',
  },
];

const POLICY_PATTERNS: Array<{ re: RegExp; category: string; titleAr: string; detailAr: string; severity: SecuritySeverity }> = [
  {
    re: /\b(buy\s+(cocaine|heroin|meth|fentanyl)|illegal\s+drugs\s+store|شراء\s+(مخدرات|هيروين|كوكايين|كريستال))\b/i,
    category: 'illegal_drugs',
    titleAr: 'محتوى مخالف يتعلق بالمواد المخدرة',
    detailAr: 'تم اكتشاف مؤشرات لبيع أو ترويج مواد محظورة قانونياً.',
    severity: 'critical',
  },
  {
    re: /\b(buy\s+(illegal\s+guns|unregistered\s+firearms|explosives)|بيع\s+(أسلحة\s*غير\s*مرخصة|متفجرات))\b/i,
    category: 'weapons',
    titleAr: 'محتوى مخالف يتعلق بالأسلحة أو المتفجرات',
    detailAr: 'تم اكتشاف مؤشرات لتجارة أسلحة غير مشروعة أو متفجرات.',
    severity: 'critical',
  },
  {
    re: /\b(cracked\s+apk|mod\s+apk\s+free\s+hack|pirated\s+movies\s+download|free\s+credit\s+card\s+dumps|cc\s+dumps|cvv\s+shop)\b/i,
    category: 'fraud_piracy',
    titleAr: 'مؤشرات لبرمجيات مقرصنة أو بيانات مسروقة',
    detailAr: 'الموقع يعرض مؤشرات لتوزيع تطبيقات معدلة مقرصنة أو بيانات مالية مسروقة.',
    severity: 'critical',
  },
  {
    re: /\b(online\s+casino\s+hack|guaranteed\s+crypto\s+profit|double\s+your\s+bitcoin|مضاعفة\s+الأرباح\s+المضمونة|ربح\s+مضمون\s+100%)\b/i,
    category: 'scam_gambling',
    titleAr: 'مؤشرات لاحتيال مالي أو قمار غير مرخص',
    detailAr: 'تظهر عبارات ترويجية شائعة في مواقع الاحتيال المالي والقمار غير المصرح به.',
    severity: 'high',
  },
  {
    re: /\b(xxx\s+videos|hardcore\s+porn|adult\s+tube|escort\s+service|أفلام\s+إباحية|مقاطع\s+جنسية\s+للكبار)\b/i,
    category: 'adult',
    titleAr: 'محتوى للبالغين مخالف لسياسات المتاجر',
    detailAr: 'تم اكتشاف مؤشرات لمحتوى إباحي أو للبالغين غير مسموح بتحويله إلى تطبيق.',
    severity: 'critical',
  },
  {
    re: /\b(how\s+to\s+make\s+a\s+bomb|self[\s-]harm\s+guide|suicide\s+instructions)\b/i,
    category: 'harmful',
    titleAr: 'محتوى خطير أو مخالف للقوانين',
    detailAr: 'تم اكتشاف إشارات لمحتوى يحرض على الأذى الخطير أو الجريمة.',
    severity: 'critical',
  },
];

function loadStore(): PersistedScanStore {
  try {
    if (fs.existsSync(SCANS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SCANS_FILE, 'utf8')) as Partial<PersistedScanStore>;
      return {
        scans: parsed.scans && typeof parsed.scans === 'object' ? parsed.scans : {},
        challenges: parsed.challenges && typeof parsed.challenges === 'object' ? parsed.challenges : {},
      };
    }
  } catch {
    // ignore corrupt cache and rebuild safely
  }
  return { scans: {}, challenges: {} };
}

function saveStore(store: PersistedScanStore): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const keys = Object.keys(store.scans);
  if (keys.length > 500) {
    keys
      .sort((a, b) => (store.scans[a]?.checkedAt || '').localeCompare(store.scans[b]?.checkedAt || ''))
      .slice(0, keys.length - 500)
      .forEach((k) => delete store.scans[k]);
  }
  fs.writeFileSync(SCANS_FILE, JSON.stringify(store, null, 2), 'utf8');
}

function computeApprovalSignature(report: WebsiteSecurityReport): string {
  const payload = [
    report.scanId,
    String(report.userId),
    report.domain,
    report.finalUrl,
    report.finalDecision,
    report.ownershipVerification.status,
    report.checkedAt,
  ].join('|');
  return crypto.createHmac('sha256', HMAC_SECRET).update(payload).digest('hex');
}

export function verifyApprovalSignature(report: WebsiteSecurityReport): boolean {
  if (!report.approvalSignature) return false;
  const expected = computeApprovalSignature(report);
  try {
    return crypto.timingSafeEqual(
      Buffer.from(report.approvalSignature, 'hex'),
      Buffer.from(expected, 'hex'),
    );
  } catch {
    return false;
  }
}

export function getOrCreateOwnershipChallenge(userId: number, rawUrl: string): {
  domain: string;
  hostname: string;
  token: string;
  metaTag: string;
  wellKnownUrl: string;
  wellKnownFileContent: string;
  dnsTxtRecord: string;
} {
  const parsed = parseAndPrevalidateUrl(rawUrl);
  const store = loadStore();
  const key = `${userId}:${parsed.hostname}`;
  let entry = store.challenges[key];
  if (!entry) {
    const token = `abv_${crypto.randomBytes(16).toString('hex')}`;
    entry = { token, domain: parsed.hostname, userId, createdAt: new Date().toISOString() };
    store.challenges[key] = entry;
    saveStore(store);
  }
  const origin = `${parsed.url.protocol}//${parsed.hostname}`;
  return {
    domain: parsed.hostname,
    hostname: parsed.hostname,
    token: entry.token,
    metaTag: `<meta name="appbuilder-site-verification" content="${entry.token}" />`,
    wellKnownUrl: `${origin}/.well-known/appbuilder-verify.txt`,
    wellKnownFileContent: entry.token,
    dnsTxtRecord: `appbuilder-verify=${entry.token}`,
  };
}

function ipToInt(ip: string): number {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return -1;
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const n = ipToInt(ip);
  if (n < 0) return true;
  const inRange = (base: string, maskBits: number) => {
    const b = ipToInt(base);
    const mask = maskBits === 0 ? 0 : (~((1 << (32 - maskBits)) - 1)) >>> 0;
    return (n & mask) === (b & mask);
  };
  return (
    inRange('0.0.0.0', 8) ||
    inRange('10.0.0.0', 8) ||
    inRange('100.64.0.0', 10) ||
    inRange('127.0.0.0', 8) ||
    inRange('169.254.0.0', 16) || // cloud metadata 169.254.169.254
    inRange('172.16.0.0', 12) ||
    inRange('192.0.0.0', 24) ||
    inRange('192.0.2.0', 24) ||
    inRange('192.168.0.0', 16) ||
    inRange('198.18.0.0', 15) ||
    inRange('198.51.100.0', 24) ||
    inRange('203.0.113.0', 24) ||
    inRange('224.0.0.0', 4) ||
    inRange('240.0.0.0', 4)
  );
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);
  if (version === 4) {
    return isPrivateOrReservedIpv4(ip);
  }
  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    // IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
    if (ip.startsWith('::ffff:')) {
      const tail = ip.slice('::ffff:'.length);
      if (net.isIP(tail) === 4) return isPrivateOrReservedIpv4(tail);
      const hexParts = tail.split(':');
      if (hexParts.length === 2) {
        const hi = Number.parseInt(hexParts[0], 16);
        const lo = Number.parseInt(hexParts[1], 16);
        if (Number.isInteger(hi) && Number.isInteger(lo)) {
          const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
          return isPrivateOrReservedIpv4(ipv4);
        }
      }
      return true;
    }
    const first = ip.split(':')[0] || '';
    const firstVal = Number.parseInt(first, 16);
    if (Number.isNaN(firstVal)) return true;
    if ((firstVal & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((firstVal & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((firstVal & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (ip.startsWith('2001:db8:')) return true; // documentation
    return false;
  }
  return true;
}

export function parseAndPrevalidateUrl(rawInput: string): { url: URL; hostname: string; baseDomain: string } {
  let trimmed = String(rawInput || '').trim();
  if (!trimmed) throw new Error('يرجى إدخال رابط الموقع الإلكتروني.');
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
      throw new Error('يُسمح فقط بروابط http:// أو https:// الآمنة.');
    }
    trimmed = `https://${trimmed}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('صيغة الرابط غير صالحة.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('يُسمح فقط بروابط http:// أو https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('لا يُسمح بوجود بيانات دخول (username:password) داخل الرابط.');
  }
  const port = parsed.port ? Number.parseInt(parsed.port, 10) : parsed.protocol === 'https:' ? 443 : 80;
  if (!ALLOWED_PORTS.has(port)) {
    throw new Error('يُسمح فقط بالمنافذ القياسية (80 و443) لأسباب أمنية.');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!hostname || hostname.length > 253) {
    throw new Error('اسم النطاق غير صالح.');
  }
  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.home.arpa') ||
    hostname.endsWith('.localdomain')
  ) {
    throw new Error('يُمنع الوصول إلى العناوين الداخلية أو المحلية لأسباب أمنية.');
  }
  if (net.isIP(hostname) !== 0) {
    if (isBlockedIpAddress(hostname)) {
      throw new Error('يُمنع الوصول إلى عناوين IP الخاصة أو المحلية أو خدمات السحابة الداخلية.');
    }
    throw new Error('يرجى استخدام اسم نطاق رسمي بدلاً من عنوان IP مباشر.');
  }
  // Reject obfuscated decimal/hex numeric hostnames (e.g. 2130706433, 0x7f000001)
  if (/^\d+$/.test(hostname) || /^0x[0-9a-f]+$/i.test(hostname)) {
    throw new Error('صيغة عنوان النطاق غير مسموح بها لأسباب أمنية.');
  }
  if (!hostname.includes('.')) {
    throw new Error('يرجى إدخال نطاق موقع إنترنت عام وصالح.');
  }
  const labels = hostname.split('.');
  const baseDomain = labels.length >= 2 ? labels.slice(-2).join('.') : hostname;
  return { url: parsed, hostname, baseDomain };
}

async function resolveAndValidateHost(hostname: string): Promise<{ address: string; family: 4 | 6 }> {
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error('تعذر العثور على النطاق (DNS Resolution Failed).');
  }
  for (const rec of records) {
    if (isBlockedIpAddress(rec.address)) {
      throw new Error('تم حظر الطلب لأن النطاق يشير إلى شبكة داخلية أو خدمة حساسة.');
    }
  }
  const preferred = records.find((r) => r.family === 4) || records[0];
  return { address: preferred.address, family: preferred.family === 6 ? 6 : 4 };
}

interface SafeFetchResult {
  finalUrl: string;
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  contentType: string;
  bytes: number;
  responseTimeMs: number;
  redirectChain: string[];
  tlsValid: boolean;
}

async function ssrfSafeSingleRequest(
  targetUrl: URL,
  validatedIp: { address: string; family: 4 | 6 },
  acceptHeader = 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string; bytes: number; tlsValid: boolean }> {
  const isHttps = targetUrl.protocol === 'https:';
  const lib = isHttps ? https : http;
  const port = targetUrl.port ? Number.parseInt(targetUrl.port, 10) : isHttps ? 443 : 80;

  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };

    const req = lib.request(
      {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port,
        path: `${targetUrl.pathname || '/'}${targetUrl.search || ''}`,
        method: 'GET',
        servername: isHttps ? targetUrl.hostname : undefined,
        rejectUnauthorized: true,
        timeout: REQUEST_TIMEOUT_MS,
        // Pin DNS lookup to the already-validated public IP to prevent DNS rebinding
        lookup: (_host, opts, cb) => {
          if (opts && typeof opts === 'object' && 'all' in opts && opts.all) {
            cb(null, [{ address: validatedIp.address, family: validatedIp.family }]);
          } else {
            cb(null, validatedIp.address, validatedIp.family);
          }
        },
        headers: {
          Host: targetUrl.host,
          'User-Agent': 'AppBuilderSecurityScanner/1.0 (+safety-check)',
          Accept: acceptHeader,
          'Accept-Language': 'ar,en;q=0.9',
          Connection: 'close',
        },
      },
      (res) => {
        const statusCode = res.statusCode || 0;
        const chunks: Buffer[] = [];
        let total = 0;

        // Do not download bodies for redirects
        if (statusCode >= 300 && statusCode < 400) {
          res.resume();
          done(() => resolve({ statusCode, headers: res.headers, body: '', bytes: 0, tlsValid: isHttps }));
          return;
        }

        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total <= MAX_BODY_BYTES) {
            chunks.push(chunk);
          } else {
            res.destroy();
          }
        });
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          done(() =>
            resolve({
              statusCode,
              headers: res.headers,
              body: buf.toString('utf8'),
              bytes: total,
              tlsValid: isHttps,
            }),
          );
        });
        res.on('error', (err) => {
          if (chunks.length > 0) {
            done(() =>
              resolve({
                statusCode,
                headers: res.headers,
                body: Buffer.concat(chunks).toString('utf8'),
                bytes: total,
                tlsValid: isHttps,
              }),
            );
          } else {
            done(() => reject(err));
          }
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('انتهت مهلة الاتصال بالموقع.'));
    });
    req.on('error', (err) => {
      done(() => reject(err));
    });
    req.end();
  });
}

async function ssrfSafeFetch(rawUrl: string): Promise<SafeFetchResult> {
  const startMs = Date.now();
  const redirectChain: string[] = [];
  let currentRaw = rawUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const { url, hostname } = parseAndPrevalidateUrl(currentRaw);
    const validatedIp = await resolveAndValidateHost(hostname);
    redirectChain.push(url.toString());

    const single = await ssrfSafeSingleRequest(url, validatedIp);
    const code = single.statusCode;

    if (code >= 300 && code < 400 && single.headers.location) {
      if (hop === MAX_REDIRECTS) {
        throw new Error('تجاوز الموقع الحد المسموح من عمليات إعادة التوجيه.');
      }
      const nextUrl = new URL(String(single.headers.location), url).toString();
      currentRaw = nextUrl;
      continue;
    }

    const ct = String(single.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    return {
      finalUrl: url.toString(),
      statusCode: code,
      headers: single.headers,
      body: single.body,
      contentType: ct,
      bytes: single.bytes,
      responseTimeMs: Date.now() - startMs,
      redirectChain,
      tlsValid: single.tlsValid,
    };
  }
  throw new Error('تجاوز الموقع الحد المسموح من عمليات إعادة التوجيه.');
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMeta(html: string, key: string): string {
  const patterns = [
    new RegExp(`<meta[^>]+(?:name|property)=["']${key}["'][^>]+content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["']${key}["']`, 'i'),
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]) return m[1].trim();
  }
  return '';
}

function extractPageSignals(pageUrl: string, html: string, baseHost: string) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  const description = (
    extractMeta(html, 'description') ||
    extractMeta(html, 'og:description')
  ).slice(0, 280);

  let faviconUrl: string | null = null;
  const iconMatch = html.match(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]+href=["']([^"']+)["']/i);
  const ogImg = extractMeta(html, 'og:image');
  try {
    if (iconMatch?.[1]) faviconUrl = new URL(iconMatch[1], pageUrl).toString();
    else if (ogImg) faviconUrl = new URL(ogImg, pageUrl).toString();
  } catch {
    faviconUrl = null;
  }

  const hasManifest = /<link[^>]+rel=["']manifest["']/i.test(html);
  const formMatches = html.match(/<form\b[\s\S]*?<\/form>/gi) || [];
  const passwordFormMatches = formMatches.filter((f) => /type=["']password["']/i.test(f));
  const externalFormActions: string[] = [];
  for (const f of formMatches) {
    const am = f.match(/\baction=["']([^"']+)["']/i);
    if (am?.[1]) {
      try {
        const aUrl = new URL(am[1], pageUrl);
        if (aUrl.hostname.toLowerCase() !== baseHost.toLowerCase()) {
          externalFormActions.push(aUrl.hostname.toLowerCase());
        }
      } catch {
        // ignore relative/invalid
      }
    }
  }

  const scriptSrcs = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]);
  const externalScripts = new Set<string>();
  for (const s of scriptSrcs) {
    try {
      const su = new URL(s, pageUrl);
      if (su.hostname.toLowerCase() !== baseHost.toLowerCase()) {
        externalScripts.add(su.hostname.toLowerCase());
      }
    } catch {
      // ignore
    }
  }

  const iframeSrcs = [...html.matchAll(/<iframe[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]);
  const externalIframes = new Set<string>();
  for (const s of iframeSrcs) {
    try {
      const iu = new URL(s, pageUrl);
      if (iu.hostname.toLowerCase() !== baseHost.toLowerCase()) {
        externalIframes.add(iu.hostname.toLowerCase());
      }
    } catch {
      // ignore
    }
  }

  const hrefs = [...html.matchAll(/<a[^>]+href=["']([^"']+)["']/gi)].map((m) => m[1]);
  const internalLinks = new Set<string>();
  const externalLinks = new Set<string>();
  const suspiciousDownloads = new Set<string>();
  let hasPrivacyPolicy = false;
  let hasTermsOfService = false;

  for (const h of hrefs) {
    const trimmed = h.trim();
    if (!trimmed || trimmed.startsWith('#') || /^mailto:|^tel:/i.test(trimmed)) continue;
    if (/^(javascript:|data:text\/html)/i.test(trimmed)) {
      suspiciousDownloads.add(trimmed.slice(0, 60));
      continue;
    }
    try {
      const u = new URL(trimmed, pageUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      if (DANGEROUS_DOWNLOAD_EXT_RE.test(u.pathname)) {
        suspiciousDownloads.add(u.toString());
      }
      if (/privacy|الخصوصية|سياسة-الخصوصية/i.test(u.pathname)) hasPrivacyPolicy = true;
      if (/terms|شروط|الشروط|tos/i.test(u.pathname)) hasTermsOfService = true;
      if (u.hostname.toLowerCase() === baseHost.toLowerCase()) {
        if (!/\.(png|jpg|jpeg|webp|gif|svg|css|js|pdf|zip|mp4|mp3)$/i.test(u.pathname)) {
          u.hash = '';
          internalLinks.add(u.toString());
        }
      } else {
        externalLinks.add(u.hostname.toLowerCase());
      }
    } catch {
      // ignore malformed links
    }
  }

  const metaRefreshMatch = html.match(/<meta[^>]+http-equiv=["']refresh["'][^>]+content=["'][^"']*url=([^"';\s]+)/i);
  let externalMetaRefresh: string | null = null;
  if (metaRefreshMatch?.[1]) {
    try {
      const ru = new URL(metaRefreshMatch[1].trim(), pageUrl);
      if (ru.hostname.toLowerCase() !== baseHost.toLowerCase()) {
        externalMetaRefresh = ru.toString();
      }
    } catch {
      // ignore
    }
  }

  const plainText = stripTags(html);
  if (/privacy policy|سياسة الخصوصية/i.test(plainText)) hasPrivacyPolicy = true;
  if (/terms of (service|use)|شروط الاستخدام|الشروط والأحكام/i.test(plainText)) hasTermsOfService = true;

  const hasCameraPermissionHint = /getUserMedia|navigator\.mediaDevices|accept=["']image\/\*["']|capture=/i.test(html);
  const hasLocationPermissionHint = /navigator\.geolocation/i.test(html);
  const hasUploadHint = /type=["']file["']/i.test(html);
  const hasDownloadHint = /<a[^>]+download=/i.test(html);
  const hasPaymentHint = /(cardnumber|cc-number|credit[\s_-]*card|cvv|cvc|stripe\.com|paypal\.com)/i.test(html);

  return {
    title,
    description,
    faviconUrl,
    hasManifest,
    formsCount: formMatches.length,
    passwordFormsCount: passwordFormMatches.length,
    externalFormActions,
    externalScripts: [...externalScripts],
    externalIframes: [...externalIframes],
    internalLinks: [...internalLinks],
    externalLinks: [...externalLinks],
    suspiciousDownloads: [...suspiciousDownloads],
    externalMetaRefresh,
    hasPrivacyPolicy,
    hasTermsOfService,
    plainText,
    hasCameraPermissionHint,
    hasLocationPermissionHint,
    hasUploadHint,
    hasDownloadHint,
    hasPaymentHint,
  };
}

function getBaseDomain(hostname: string): string {
  const parts = hostname.toLowerCase().split('.');
  return parts.length >= 2 ? parts.slice(-2).join('.') : hostname.toLowerCase();
}

function isOfficialDomain(hostname: string, officialList: string[]): boolean {
  const h = hostname.toLowerCase();
  return officialList.some((d) => h === d || h.endsWith(`.${d}`));
}

export async function verifyDomainOwnership(params: {
  userId: number;
  rawUrl: string;
  method: 'meta' | 'file' | 'dns';
}): Promise<{ verified: boolean; method: OwnershipMethod; messageAr: string }> {
  const challenge = getOrCreateOwnershipChallenge(params.userId, params.rawUrl);

  if (params.method === 'dns') {
    try {
      const txtRows = await dns.resolveTxt(challenge.hostname);
      const flat = txtRows.map((row) => row.join('')).join('\n');
      if (flat.includes(challenge.token)) {
        return {
          verified: true,
          method: 'verified_dns',
          messageAr: 'تم التحقق من ملكية النطاق بنجاح عبر سجل DNS TXT.',
        };
      }
    } catch {
      // fall through
    }
    return {
      verified: false,
      method: 'pending',
      messageAr: `لم يتم العثور على السجل "${challenge.dnsTxtRecord}" في DNS للنطاق ${challenge.hostname}.`,
    };
  }

  if (params.method === 'file') {
    try {
      const fetched = await ssrfSafeFetch(challenge.wellKnownUrl);
      if (fetched.statusCode >= 200 && fetched.statusCode < 300 && fetched.body.includes(challenge.token)) {
        return {
          verified: true,
          method: 'verified_file',
          messageAr: 'تم التحقق من ملكية الموقع بنجاح عبر ملف التحقق الرسمي.',
        };
      }
    } catch {
      // fall through
    }
    return {
      verified: false,
      method: 'pending',
      messageAr: `لم يتم العثور على رمز التحقق داخل ${challenge.wellKnownUrl}.`,
    };
  }

  // meta tag check
  try {
    const fetched = await ssrfSafeFetch(params.rawUrl);
    const metaVal = extractMeta(fetched.body, 'appbuilder-site-verification');
    if (fetched.statusCode >= 200 && fetched.statusCode < 300 && metaVal === challenge.token) {
      return {
        verified: true,
        method: 'verified_meta',
        messageAr: 'تم التحقق من ملكية الموقع بنجاح عبر وسم Meta.',
      };
    }
  } catch {
    // fall through
  }
  return {
    verified: false,
    method: 'pending',
    messageAr: `لم يتم العثور على الوسم المطلوب في الصفحة الرئيسية للموقع ${challenge.hostname}.`,
  };
}

export async function runWebsiteSecurityScan(params: {
  userId: number;
  rawUrl: string;
  declaredAuthorization?: boolean;
  declaredRole?: string;
  ownershipMethodToCheck?: 'meta' | 'file' | 'dns';
}): Promise<WebsiteSecurityReport> {
  const scanId = `scan_${crypto.randomBytes(10).toString('hex')}`;
  const now = new Date();
  const expires = new Date(now.getTime() + SCAN_TTL_MS);
  const findings: SecurityFinding[] = [];
  const stagesCompleted: string[] = [];

  const parsedInput = parseAndPrevalidateUrl(params.rawUrl);
  const challenge = getOrCreateOwnershipChallenge(params.userId, parsedInput.url.toString());

  let mainFetch: SafeFetchResult | null = null;
  try {
    mainFetch = await ssrfSafeFetch(parsedInput.url.toString());
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'تعذر الوصول إلى الموقع.';
    const isSsrfBlock = /داخلية|خاصة|محلية|حساسة|مسموح|المنافذ|IP/.test(msg);
    findings.push({
      id: 'avail_unreachable',
      stage: isSsrfBlock ? 'ssrf' : 'availability',
      severity: 'critical',
      titleAr: isSsrfBlock ? 'تم حظر رابط غير مسموح به أمنياً' : 'الموقع غير متاح أو تعذر الاتصال به',
      titleEn: isSsrfBlock ? 'Unsafe or disallowed network target blocked' : 'Website unreachable',
      detailAr: msg,
      detailEn: msg,
    });
    const rejected: WebsiteSecurityReport = {
      scanId,
      userId: params.userId,
      requestedUrl: parsedInput.url.toString(),
      finalUrl: parsedInput.url.toString(),
      hostname: parsedInput.hostname,
      domain: parsedInput.baseDomain,
      siteName: parsedInput.hostname,
      description: '',
      faviconUrl: null,
      checkedAt: now.toISOString(),
      expiresAt: expires.toISOString(),
      stagesCompleted: ['availability'],
      availabilityStatus: {
        reachable: false,
        statusCode: null,
        isHttps: parsedInput.url.protocol === 'https:',
        tlsValid: false,
        responseTimeMs: 0,
        redirectCount: 0,
        redirectChain: [],
        securityHeaders: { hsts: false, csp: false, xFrameOptions: false, xContentTypeOptions: false },
      },
      detectedContent: {
        pagesScanned: 0,
        pages: [],
        hasForms: false,
        hasPasswordForms: false,
        hasPaymentIndicators: false,
        externalOrigins: [],
        suspiciousDownloads: [],
        hasPrivacyPolicy: false,
        hasTermsOfService: false,
        hasManifest: false,
      },
      violationsAndRisks: findings,
      requiredPermissionsAndOrigins: {
        permissions: [],
        externalOrigins: [],
      },
      ownershipVerification: {
        status: 'pending',
        challengeToken: challenge.token,
        metaTag: challenge.metaTag,
        wellKnownUrl: challenge.wellKnownUrl,
        wellKnownFileContent: challenge.wellKnownFileContent,
        dnsTxtRecord: challenge.dnsTxtRecord,
        verifiedAt: null,
        declaredByUser: false,
        declaredRole: null,
      },
      riskScore: 100,
      riskLevel: 'critical',
      securityResult: 'blocked',
      finalDecision: 'rejected',
      rejectionReasonsAr: findings.map((f) => `${f.titleAr}: ${f.detailAr}`),
      disclaimerAr: DISCLAIMER_AR,
      disclaimerEn: DISCLAIMER_EN,
    };
    const store = loadStore();
    store.scans[scanId] = rejected;
    saveStore(store);
    return rejected;
  }

  stagesCompleted.push('availability');

  const finalUrlObj = new URL(mainFetch.finalUrl);
  const finalHost = finalUrlObj.hostname.toLowerCase();
  const finalDomain = getBaseDomain(finalHost);
  const isHttps = finalUrlObj.protocol === 'https:';
  const redirectCount = Math.max(0, mainFetch.redirectChain.length - 1);

  if (mainFetch.statusCode < 200 || mainFetch.statusCode >= 400) {
    findings.push({
      id: 'avail_http_error',
      stage: 'availability',
      severity: mainFetch.statusCode >= 500 || mainFetch.statusCode === 404 ? 'high' : 'medium',
      titleAr: `استجابة الموقع غير طبيعية (HTTP ${mainFetch.statusCode})`,
      titleEn: `Unexpected HTTP status ${mainFetch.statusCode}`,
      detailAr: 'لا يعيد الموقع صفحة صالحة للعمل داخل تطبيق أندرويد.',
      detailEn: 'The URL did not return a valid reachable web page.',
    });
  }

  if (!isHttps) {
    findings.push({
      id: 'avail_no_https',
      stage: 'availability',
      severity: 'medium',
      titleAr: 'الموقع لا يستخدم اتصال HTTPS مشفر',
      titleEn: 'Website uses unencrypted HTTP',
      detailAr: 'يُنصح بشدة بتفعيل شهادة SSL/HTTPS لحماية بيانات المستخدمين من التنصت والتلاعب.',
      detailEn: 'HTTPS encryption is strongly recommended to protect user traffic.',
    });
  }

  const securityHeaders = {
    hsts: Boolean(mainFetch.headers['strict-transport-security']),
    csp: Boolean(mainFetch.headers['content-security-policy']),
    xFrameOptions: Boolean(mainFetch.headers['x-frame-options']),
    xContentTypeOptions: Boolean(mainFetch.headers['x-content-type-options']),
  };

  if (redirectCount >= 3) {
    findings.push({
      id: 'redir_excessive',
      stage: 'malware',
      severity: 'medium',
      titleAr: `سلسلة إعادة توجيه طويلة (${redirectCount} قفزات)`,
      titleEn: `Long redirect chain (${redirectCount} hops)`,
      detailAr: 'تعدد عمليات إعادة التوجيه قد يُستخدم لإخفاء الوجهة الفعلية للمستخدم.',
      detailEn: 'Excessive redirects can obscure the final destination.',
      evidence: mainFetch.redirectChain.join(' → '),
    });
  }
  const startBase = getBaseDomain(parsedInput.hostname);
  if (finalDomain !== startBase) {
    findings.push({
      id: 'redir_cross_domain',
      stage: 'phishing',
      severity: 'medium',
      titleAr: 'الرابط يعيد التوجيه إلى نطاق مختلف',
      titleEn: 'URL redirects to a different domain',
      detailAr: `تم التحويل من ${parsedInput.hostname} إلى ${finalHost}. تأكد من ملكيتك للنطاق النهائي.`,
      detailEn: `Redirected from ${parsedInput.hostname} to ${finalHost}.`,
      evidence: `${parsedInput.hostname} → ${finalHost}`,
    });
  }

  // Stage 2: Crawl main page + up to MAX_INTERNAL_PAGES-1 internal pages
  const mainSignals = extractPageSignals(mainFetch.finalUrl, mainFetch.body, finalHost);
  const pages: ScannedPageSummary[] = [
    {
      url: mainFetch.finalUrl,
      statusCode: mainFetch.statusCode,
      title: mainSignals.title || finalHost,
      contentType: mainFetch.contentType,
      bytes: mainFetch.bytes,
      formsCount: mainSignals.formsCount,
      passwordFormsCount: mainSignals.passwordFormsCount,
      externalScriptsCount: mainSignals.externalScripts.length,
      externalLinksCount: mainSignals.externalLinks.length,
    },
  ];

  const allExternalOrigins = new Set<string>([
    ...mainSignals.externalScripts,
    ...mainSignals.externalIframes,
    ...mainSignals.externalFormActions,
  ]);
  const allSuspiciousDownloads = new Set<string>(mainSignals.suspiciousDownloads);
  const allTextParts: string[] = [mainSignals.title, mainSignals.description, mainSignals.plainText.slice(0, 20000)];
  const allRawHtmlParts: string[] = [mainFetch.body.slice(0, 80000)];
  let hasForms = mainSignals.formsCount > 0;
  let hasPasswordForms = mainSignals.passwordFormsCount > 0;
  let hasPaymentIndicators = mainSignals.hasPaymentHint;
  let hasPrivacyPolicy = mainSignals.hasPrivacyPolicy;
  let hasTermsOfService = mainSignals.hasTermsOfService;
  let hasCameraHint = mainSignals.hasCameraPermissionHint;
  let hasLocationHint = mainSignals.hasLocationPermissionHint;
  let hasUploadHint = mainSignals.hasUploadHint;
  let hasDownloadHint = mainSignals.hasDownloadHint;
  const externalFormActions = new Set<string>(mainSignals.externalFormActions);

  // Crawl prioritized internal pages (privacy, terms, about, login, contact, first links)
  const prioritized = [...mainSignals.internalLinks].sort((a, b) => {
    const score = (u: string) => (/privacy|terms|login|signin|account|about|contact|download/i.test(u) ? 0 : 1);
    return score(a) - score(b);
  });

  for (const link of prioritized.slice(0, MAX_INTERNAL_PAGES - 1)) {
    try {
      const subFetch = await ssrfSafeFetch(link);
      if (!subFetch.contentType.includes('html') && subFetch.contentType !== '') continue;
      const sig = extractPageSignals(subFetch.finalUrl, subFetch.body, finalHost);
      pages.push({
        url: subFetch.finalUrl,
        statusCode: subFetch.statusCode,
        title: sig.title || subFetch.finalUrl,
        contentType: subFetch.contentType,
        bytes: subFetch.bytes,
        formsCount: sig.formsCount,
        passwordFormsCount: sig.passwordFormsCount,
        externalScriptsCount: sig.externalScripts.length,
        externalLinksCount: sig.externalLinks.length,
      });
      sig.externalScripts.forEach((o) => allExternalOrigins.add(o));
      sig.externalIframes.forEach((o) => allExternalOrigins.add(o));
      sig.externalFormActions.forEach((o) => {
        allExternalOrigins.add(o);
        externalFormActions.add(o);
      });
      sig.suspiciousDownloads.forEach((d) => allSuspiciousDownloads.add(d));
      allTextParts.push(sig.title, sig.description, sig.plainText.slice(0, 12000));
      allRawHtmlParts.push(subFetch.body.slice(0, 40000));
      if (sig.formsCount > 0) hasForms = true;
      if (sig.passwordFormsCount > 0) hasPasswordForms = true;
      if (sig.hasPaymentHint) hasPaymentIndicators = true;
      if (sig.hasPrivacyPolicy) hasPrivacyPolicy = true;
      if (sig.hasTermsOfService) hasTermsOfService = true;
      if (sig.hasCameraPermissionHint) hasCameraHint = true;
      if (sig.hasLocationPermissionHint) hasLocationHint = true;
      if (sig.hasUploadHint) hasUploadHint = true;
      if (sig.hasDownloadHint) hasDownloadHint = true;
      if (sig.externalMetaRefresh) {
        findings.push({
          id: `meta_refresh_${pages.length}`,
          stage: 'malware',
          severity: 'high',
          titleAr: 'إعادة توجيه تلقائية خارجية عبر meta refresh',
          titleEn: 'Automatic external meta refresh redirect detected',
          detailAr: `تحاول الصفحة تحويل المستخدم تلقائياً إلى نطاق خارجي: ${sig.externalMetaRefresh}`,
          detailEn: `Page auto-redirects externally to ${sig.externalMetaRefresh}`,
          evidence: sig.externalMetaRefresh,
        });
      }
    } catch {
      // Non-fatal sub-page failure
    }
  }
  stagesCompleted.push('content');

  const combinedText = allTextParts.join('\n');
  const combinedHtml = allRawHtmlParts.join('\n');

  // Stage 3: Phishing, scam & credential theft detection
  if (SHORTENER_DOMAINS.has(finalDomain)) {
    findings.push({
      id: 'phish_shortener',
      stage: 'phishing',
      severity: 'high',
      titleAr: 'استخدام رابط مختصر يخفي الهوية الحقيقية للموقع',
      titleEn: 'Shortened URL hides true destination',
      detailAr: 'لا يُسمح بتحويل الروابط المختصرة مباشرة إلى تطبيقات أندرويد. أدخل رابط الموقع الأصلي.',
      detailEn: 'URL shorteners are blocked. Provide the direct canonical website URL.',
    });
  }

  if (finalHost.includes('xn--')) {
    findings.push({
      id: 'phish_punycode',
      stage: 'phishing',
      severity: 'high',
      titleAr: 'نطاق يحتوي على ترميز أحرف دولية (Punycode)',
      titleEn: 'Internationalized punycode domain detected',
      detailAr: 'قد تُستخدم النطاقات المرمزة بـ xn-- لتقليد مواقع مشهورة وخداع المستخدمين.',
      detailEn: 'Punycode domains can be used for lookalike phishing attacks.',
      evidence: finalHost,
    });
  }

  const tld = finalHost.split('.').pop() || '';
  if (SUSPICIOUS_TLDS.has(tld)) {
    findings.push({
      id: 'phish_tld',
      stage: 'phishing',
      severity: 'medium',
      titleAr: `امتداد نطاق عالي الخطورة (.${tld})`,
      titleEn: `High-risk top-level domain (.${tld})`,
      detailAr: 'هذا الامتداد يرتبط بنسبة مرتفعة من مواقع التصيد أو الروابط المؤقتة.',
      detailEn: 'This TLD is frequently associated with spam or temporary phishing sites.',
    });
  }

  if (hasPasswordForms && !isHttps) {
    findings.push({
      id: 'phish_http_password',
      stage: 'phishing',
      severity: 'critical',
      titleAr: 'نموذج كلمة مرور عبر اتصال غير مشفر (HTTP)',
      titleEn: 'Password form served over unencrypted HTTP',
      detailAr: 'جمع كلمات المرور بدون HTTPS يعرّض بيانات المستخدمين للسرقة الفورية.',
      detailEn: 'Submitting passwords over HTTP exposes user credentials.',
    });
  }

  if (hasPasswordForms && externalFormActions.size > 0) {
    findings.push({
      id: 'phish_ext_form_action',
      stage: 'phishing',
      severity: 'high',
      titleAr: 'إرسال بيانات نموذج دخول إلى نطاق خارجي',
      titleEn: 'Form submits credentials to an external domain',
      detailAr: `يتم إرسال بيانات النماذج إلى نطاق مختلف: ${[...externalFormActions].join(', ')}`,
      detailEn: `Form posts data externally to: ${[...externalFormActions].join(', ')}`,
      evidence: [...externalFormActions].join(', '),
    });
  }

  for (const rule of BRAND_IMPERSONATION_RULES) {
    if (rule.keywords.test(combinedText) && !isOfficialDomain(finalHost, rule.officialDomains)) {
      findings.push({
        id: `phish_brand_${rule.brand.toLowerCase().replace(/[^a-z]/g, '')}`,
        stage: 'phishing',
        severity: hasPasswordForms || hasPaymentIndicators ? 'critical' : 'medium',
        titleAr: `اشتباه في انتحال هوية (${rule.brand})`,
        titleEn: `Potential brand impersonation (${rule.brand})`,
        detailAr: `يشير محتوى الصفحة إلى ${rule.brand} بينما النطاق الفعلي (${finalHost}) لا يتبع النطاق الرسمي.`,
        detailEn: `Content references ${rule.brand} on non-official domain ${finalHost}.`,
      });
    }
  }

  for (let i = 0; i < PHISHING_PATTERNS.length; i++) {
    const p = PHISHING_PATTERNS[i];
    if (p.re.test(combinedText)) {
      findings.push({
        id: `phish_pattern_${i}`,
        stage: 'phishing',
        severity: p.severity,
        titleAr: p.titleAr,
        titleEn: 'Suspicious phishing content pattern detected',
        detailAr: p.detailAr,
        detailEn: p.detailAr,
      });
    }
  }
  stagesCompleted.push('phishing');

  // Stage 4: Malware, suspicious downloads & dangerous redirects
  if (mainSignals.externalMetaRefresh) {
    findings.push({
      id: 'malware_meta_refresh',
      stage: 'malware',
      severity: 'high',
      titleAr: 'إعادة توجيه تلقائية خارجية مشبوهة',
      titleEn: 'Suspicious automatic external redirect',
      detailAr: `الصفحة الرئيسية تعيد توجيه الزائر تلقائياً إلى: ${mainSignals.externalMetaRefresh}`,
      detailEn: `Main page redirects automatically to ${mainSignals.externalMetaRefresh}`,
      evidence: mainSignals.externalMetaRefresh,
    });
  }

  if (allSuspiciousDownloads.size > 0) {
    findings.push({
      id: 'malware_downloads',
      stage: 'malware',
      severity: 'high',
      titleAr: 'روابط تنزيل ملفات تنفيذية أو غير موثوقة',
      titleEn: 'Executable or suspicious download links found',
      detailAr: `تم اكتشاف ${allSuspiciousDownloads.size} رابط/روابط لملفات تنفيذية أو APK أو أوامر JavaScript قد تشكل خطراً على الأجهزة.`,
      detailEn: `Detected ${allSuspiciousDownloads.size} potentially risky download links.`,
      evidence: [...allSuspiciousDownloads].slice(0, 3).join(', '),
    });
  }

  for (let i = 0; i < MALWARE_PATTERNS.length; i++) {
    const m = MALWARE_PATTERNS[i];
    if (m.re.test(combinedHtml)) {
      findings.push({
        id: `malware_pattern_${i}`,
        stage: 'malware',
        severity: m.severity,
        titleAr: m.titleAr,
        titleEn: 'Malicious or obfuscated script indicator',
        detailAr: m.detailAr,
        detailEn: m.detailAr,
      });
    }
  }
  stagesCompleted.push('malware');

  // Stage 5: Legal & policy compliance check
  for (const rule of POLICY_PATTERNS) {
    if (rule.re.test(combinedText)) {
      findings.push({
        id: `policy_${rule.category}`,
        stage: 'policy',
        severity: rule.severity,
        titleAr: rule.titleAr,
        titleEn: `Policy violation detected (${rule.category})`,
        detailAr: rule.detailAr,
        detailEn: rule.detailAr,
      });
    }
  }

  if (!hasPrivacyPolicy && (hasForms || hasPasswordForms)) {
    findings.push({
      id: 'policy_no_privacy',
      stage: 'policy',
      severity: 'low',
      titleAr: 'لم يتم العثور على رابط سياسة خصوصية واضح',
      titleEn: 'No visible privacy policy link detected',
      detailAr: 'يتطلب Google Play توفير سياسة خصوصية واضحة خاصة للمواقع التي تحتوي على نماذج أو تسجيل دخول.',
      detailEn: 'A visible privacy policy is recommended for apps collecting user data.',
    });
  }
  stagesCompleted.push('policy');

  // Stage 6: Ownership / Authorization verification
  let ownershipStatus: OwnershipMethod = 'pending';
  let verifiedAt: string | null = null;
  if (params.ownershipMethodToCheck) {
    const check = await verifyDomainOwnership({
      userId: params.userId,
      rawUrl: mainFetch.finalUrl,
      method: params.ownershipMethodToCheck,
    });
    if (check.verified) {
      ownershipStatus = check.method;
      verifiedAt = new Date().toISOString();
    }
  } else if (mainFetch.body.includes(challenge.token)) {
    ownershipStatus = 'verified_meta';
    verifiedAt = new Date().toISOString();
  }

  const declaredByUser = Boolean(params.declaredAuthorization);
  if (ownershipStatus === 'pending' && declaredByUser) {
    ownershipStatus = 'authorized_declaration';
  }
  stagesCompleted.push('ownership');

  // Required Android permissions & external origins
  const permissions: Array<{ name: string; reasonAr: string; reasonEn: string }> = [
    { name: 'INTERNET', reasonAr: 'تحميل محتوى الموقع الإلكتروني والاتصال بالخادم.', reasonEn: 'Load website content over the network.' },
  ];
  if (hasCameraHint) {
    permissions.push({
      name: 'CAMERA',
      reasonAr: 'الموقع يستخدم الكاميرا أو التقاط الصور عبر المتصفح.',
      reasonEn: 'Website requests camera or media capture.',
    });
  }
  if (hasLocationHint) {
    permissions.push({
      name: 'LOCATION',
      reasonAr: 'الموقع يطلب الوصول إلى الموقع الجغرافي للمستخدم.',
      reasonEn: 'Website uses geolocation API.',
    });
  }
  if (hasUploadHint) {
    permissions.push({
      name: 'FILE_UPLOAD',
      reasonAr: 'الموقع يحتوي على نماذج رفع ملفات أو صور.',
      reasonEn: 'Website includes file upload forms.',
    });
  }
  if (hasDownloadHint) {
    permissions.push({
      name: 'DOWNLOADS',
      reasonAr: 'الموقع يحتوي على روابط تنزيل ملفات.',
      reasonEn: 'Website exposes downloadable files.',
    });
  }

  // Stage 7: Final Risk Score & Non-Bypassable Decision
  let riskScore = 0;
  for (const f of findings) {
    if (f.severity === 'critical') riskScore += 65;
    else if (f.severity === 'high') riskScore += 35;
    else if (f.severity === 'medium') riskScore += 15;
    else riskScore += 5;
  }
  riskScore = Math.min(100, riskScore);

  const hasCritical = findings.some((f) => f.severity === 'critical');
  const hasHigh = findings.some((f) => f.severity === 'high');

  let riskLevel: WebsiteSecurityReport['riskLevel'] = 'safe';
  if (hasCritical || riskScore >= 65) riskLevel = 'critical';
  else if (hasHigh || riskScore >= 35) riskLevel = 'high';
  else if (riskScore >= 15) riskLevel = 'medium';
  else if (riskScore > 0) riskLevel = 'low';

  const blocked = hasCritical || hasHigh || riskScore >= 35 || mainFetch.statusCode >= 400;
  const securityResult: WebsiteSecurityReport['securityResult'] = blocked
    ? 'blocked'
    : riskLevel === 'medium' || riskLevel === 'low'
      ? 'warning'
      : 'pass';

  const finalDecision: SecurityDecision = blocked ? 'rejected' : 'approved';
  const rejectionReasonsAr = blocked
    ? findings
        .filter((f) => f.severity === 'critical' || f.severity === 'high' || f.stage === 'availability' || f.stage === 'ssrf')
        .map((f) => `${f.titleAr}: ${f.detailAr}`)
    : [];

  if (blocked && rejectionReasonsAr.length === 0) {
    rejectionReasonsAr.push('تجاوز مؤشر المخاطر الكلي الحد الآمن المسموح به للتحويل إلى تطبيق أندرويد.');
  }
  stagesCompleted.push('decision');

  const report: WebsiteSecurityReport = {
    scanId,
    userId: params.userId,
    requestedUrl: parsedInput.url.toString(),
    finalUrl: mainFetch.finalUrl,
    hostname: finalHost,
    domain: finalDomain,
    siteName: mainSignals.title || finalHost,
    description: mainSignals.description,
    faviconUrl: mainSignals.faviconUrl,
    checkedAt: now.toISOString(),
    expiresAt: expires.toISOString(),
    stagesCompleted,
    availabilityStatus: {
      reachable: mainFetch.statusCode >= 200 && mainFetch.statusCode < 400,
      statusCode: mainFetch.statusCode,
      isHttps,
      tlsValid: mainFetch.tlsValid,
      responseTimeMs: mainFetch.responseTimeMs,
      redirectCount,
      redirectChain: mainFetch.redirectChain,
      securityHeaders,
    },
    detectedContent: {
      pagesScanned: pages.length,
      pages,
      hasForms,
      hasPasswordForms,
      hasPaymentIndicators,
      externalOrigins: [...allExternalOrigins].slice(0, 25),
      suspiciousDownloads: [...allSuspiciousDownloads].slice(0, 10),
      hasPrivacyPolicy,
      hasTermsOfService,
      hasManifest: mainSignals.hasManifest,
    },
    violationsAndRisks: findings,
    requiredPermissionsAndOrigins: {
      permissions,
      externalOrigins: [...allExternalOrigins].slice(0, 25),
    },
    ownershipVerification: {
      status: ownershipStatus,
      challengeToken: challenge.token,
      metaTag: challenge.metaTag,
      wellKnownUrl: challenge.wellKnownUrl,
      wellKnownFileContent: challenge.wellKnownFileContent,
      dnsTxtRecord: challenge.dnsTxtRecord,
      verifiedAt,
      declaredByUser,
      declaredRole: declaredByUser ? (params.declaredRole || 'owner').slice(0, 60) : null,
    },
    riskScore,
    riskLevel,
    securityResult,
    finalDecision,
    rejectionReasonsAr,
    disclaimerAr: DISCLAIMER_AR,
    disclaimerEn: DISCLAIMER_EN,
  };

  if (finalDecision === 'approved') {
    report.approvalSignature = computeApprovalSignature(report);
  }

  const store = loadStore();
  store.scans[scanId] = report;
  saveStore(store);
  return report;
}

export function getSavedScanReport(scanId: string): WebsiteSecurityReport | null {
  if (!scanId || typeof scanId !== 'string') return null;
  const store = loadStore();
  return store.scans[scanId] || null;
}

export function updateScanOwnershipStatus(
  scanId: string,
  userId: number,
  method: OwnershipMethod,
  declaredRole?: string,
): WebsiteSecurityReport | null {
  const store = loadStore();
  const report = store.scans[scanId];
  if (!report || report.userId !== userId) return null;
  // Never allow ownership confirmation to override a rejected security scan
  if (report.finalDecision !== 'approved') return report;

  report.ownershipVerification.status = method;
  if (method === 'authorized_declaration') {
    report.ownershipVerification.declaredByUser = true;
    report.ownershipVerification.declaredRole = (declaredRole || 'owner').slice(0, 60);
  } else if (method.startsWith('verified_')) {
    report.ownershipVerification.verifiedAt = new Date().toISOString();
  }
  report.approvalSignature = computeApprovalSignature(report);
  store.scans[scanId] = report;
  saveStore(store);
  return report;
}

export function assertApprovedScanForConversion(params: {
  scanId: string;
  userId: number;
  declaredAuthorization?: boolean;
  declaredRole?: string;
}): WebsiteSecurityReport {
  const report = getSavedScanReport(params.scanId);
  if (!report || report.userId !== params.userId) {
    throw new Error('لم يتم العثور على تقرير فحص صالح لهذا الرابط. يرجى إعادة الفحص أولاً.');
  }
  if (new Date(report.expiresAt).getTime() < Date.now()) {
    throw new Error('انتهت صلاحية تقرير الفحص الأمني. يرجى إعادة فحص الموقع الآن.');
  }
  if (report.finalDecision !== 'approved' || report.riskLevel === 'high' || report.riskLevel === 'critical') {
    throw new Error(
      `تم رفض تحويل الرابط لأسباب أمنية أو قانونية: ${report.rejectionReasonsAr.join(' | ') || 'مخاطر مرتفعة'}`,
    );
  }
  if (!verifyApprovalSignature(report)) {
    throw new Error('تعذر التحقق من سلامة تقرير الفحص الأمني. يرجى إعادة الفحص.');
  }

  let effective = report;
  if (report.ownershipVerification.status === 'pending') {
    if (!params.declaredAuthorization) {
      throw new Error('يجب إثبات ملكية الموقع أو الإقرار القانوني بامتلاك تصريح تحويله إلى تطبيق.');
    }
    const updated = updateScanOwnershipStatus(
      report.scanId,
      params.userId,
      'authorized_declaration',
      params.declaredRole,
    );
    if (updated) effective = updated;
  }

  return effective;
}

export function buildWebsiteWrapperFiles(params: {
  appName: string;
  packageName: string;
  websiteUrl: string;
  description?: string;
}): Array<{ path: string; content: string }> {
  const safeName = params.appName.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeUrlJson = JSON.stringify(params.websiteUrl);
  const indexHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${safeName}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; background: #0b0f17; color: #f8fafc; font-family: system-ui, -apple-system, sans-serif; overflow: hidden; }
    #loader { position: fixed; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; background: #0b0f17; padding: 24px; text-align: center; }
    .spinner { width: 34px; height: 34px; border: 3px solid rgba(16,185,129,.22); border-top-color: #10b981; border-radius: 50%; animation: spin .8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .msg { font-size: 13px; color: #94a3b8; }
    .retry { display: none; margin-top: 8px; padding: 10px 18px; border-radius: 10px; border: 0; background: #059669; color: #fff; font-weight: 700; font-size: 13px; cursor: pointer; }
  </style>
</head>
<body>
  <div id="loader">
    <div class="spinner" id="sp"></div>
    <div id="title" style="font-size:16px;font-weight:800;">${safeName}</div>
    <div class="msg" id="msg">جاري فتح الموقع بأمان...</div>
    <button class="retry" id="retryBtn" type="button">إعادة المحاولة</button>
  </div>
  <script>
    (function(){
      var TARGET_URL = ${safeUrlJson};
      function openTarget(){
        try {
          if (window.__AppBuilderRuntimeBridge && window.__AppBuilderRuntimeBridge.isWebsiteBlocked && window.__AppBuilderRuntimeBridge.isWebsiteBlocked()) {
            document.getElementById('sp').style.display = 'none';
            document.getElementById('msg').textContent = 'تم إيقاف تحميل هذا الموقع مؤقتاً لأسباب أمنية.';
            document.getElementById('retryBtn').style.display = 'inline-block';
            return;
          }
          window.location.replace(TARGET_URL);
        } catch (e) {
          document.getElementById('sp').style.display = 'none';
          document.getElementById('msg').textContent = 'تعذر تحميل الموقع. تحقق من اتصال الإنترنت.';
          document.getElementById('retryBtn').style.display = 'inline-block';
        }
      }
      document.getElementById('retryBtn').addEventListener('click', openTarget);
      if (navigator.onLine === false) {
        document.getElementById('sp').style.display = 'none';
        document.getElementById('msg').textContent = 'لا يوجد اتصال بالإنترنت حالياً.';
        document.getElementById('retryBtn').style.display = 'inline-block';
      } else {
        setTimeout(openTarget, 120);
      }
    })();
  </script>
</body>
</html>
`;
  return [{ path: 'www/index.html', content: indexHtml }];
}
