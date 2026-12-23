import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  X,
  XCircle,
} from 'lucide-react';
import type { AppProject, LanguageCode } from '../types/app-builder.ts';
import { apiRequest } from '../utils/api.ts';
import { syncProjectToFirestore } from '../lib/firebase.ts';

interface SecurityFinding {
  id: string;
  stage: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  titleAr: string;
  titleEn: string;
  detailAr: string;
  detailEn: string;
  evidence?: string;
}

interface WebsiteSecurityReport {
  scanId: string;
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
    pages: Array<{
      url: string;
      statusCode: number;
      title: string;
      contentType: string;
      bytes: number;
      formsCount: number;
      passwordFormsCount: number;
      externalScriptsCount: number;
      externalLinksCount: number;
    }>;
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
    status: 'verified_meta' | 'verified_file' | 'verified_dns' | 'authorized_declaration' | 'pending';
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
  finalDecision: 'approved' | 'rejected';
  rejectionReasonsAr: string[];
  disclaimerAr: string;
  disclaimerEn: string;
}

interface OwnershipChallenge {
  token: string;
  domain: string;
  hostname: string;
  metaTag: string;
  wellKnownUrl: string;
  wellKnownFileContent: string;
  dnsTxtRecord: string;
}

interface UrlToAppModalProps {
  isOpen: boolean;
  lang: LanguageCode;
  isAuthenticated: boolean;
  onClose: () => void;
  onRequireAuth?: () => void;
  onProjectCreated: (project: AppProject) => void;
}

const INSPECTION_STAGES = [
  { ar: 'التحقق من عمل الرابط وحالة الاتصال والشهادة', en: 'Verify URL reachability & HTTPS/TLS' },
  { ar: 'فحص محتوى الموقع وصفحاته وروابطه الداخلية', en: 'Inspect content, pages & internal links' },
  { ar: 'كشف التصيّد والاحتيال وانتحال العلامات التجارية', en: 'Detect phishing & impersonation' },
  { ar: 'كشف البرمجيات الخبيثة والتعدين والتنزيلات الخطيرة', en: 'Detect malware & dangerous scripts' },
  { ar: 'فحص المحتوى المخالف أو غير القانوني والسياسات', en: 'Check illegal or policy-violating content' },
  { ar: 'التحقق من ملكية الموقع أو التصريح بتحويله', en: 'Verify ownership or authorization' },
  { ar: 'إصدار القرار النهائي ومنع أي تجاوز عند وجود مخاطر', en: 'Final decision & strict risk block' },
];

export function UrlToAppModal({
  isOpen,
  lang,
  isAuthenticated,
  onClose,
  onRequireAuth,
  onProjectCreated,
}: UrlToAppModalProps) {
  const isAr = lang === 'ar';

  const [url, setUrl] = useState('');
  const [appName, setAppName] = useState('');
  const [packageName, setPackageName] = useState('');
  const [fileSharingEnabled, setFileSharingEnabled] = useState(true);
  const [downloadManagerEnabled, setDownloadManagerEnabled] = useState(false);
  const [linkHandlingEnabled, setLinkHandlingEnabled] = useState(true);
  const [screenshotProtectionEnabled, setScreenshotProtectionEnabled] = useState(false);

  const [declaredAuth, setDeclaredAuth] = useState(false);
  const [declaredRole, setDeclaredRole] = useState('owner');
  const [ownershipTab, setOwnershipTab] = useState<'meta' | 'file' | 'dns'>('meta');
  const [challenge, setChallenge] = useState<OwnershipChallenge | null>(null);
  const [loadingChallenge, setLoadingChallenge] = useState(false);
  const [verifyingOwnership, setVerifyingOwnership] = useState(false);
  const [ownershipNotice, setOwnershipNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [scanning, setScanning] = useState(false);
  const [scanStageIdx, setScanStageIdx] = useState(0);
  const [report, setReport] = useState<WebsiteSecurityReport | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!scanning) return;
    setScanStageIdx(0);
    const timer = setInterval(() => {
      setScanStageIdx((i) => Math.min(INSPECTION_STAGES.length - 1, i + 1));
    }, 650);
    return () => clearInterval(timer);
  }, [scanning]);

  if (!isOpen) return null;

  const ensureAuth = () => {
    if (!isAuthenticated) {
      if (onRequireAuth) onRequireAuth();
      setError(isAr ? 'يرجى تسجيل الدخول أولاً لاستخدام ميزة تحويل المواقع.' : 'Please sign in first.');
      return false;
    }
    return true;
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleLoadChallenge = async () => {
    if (!ensureAuth()) return;
    const trimmed = url.trim();
    if (!trimmed) {
      setError(isAr ? 'أدخل رابط الموقع أولاً للحصول على رمز التحقق.' : 'Enter a URL first.');
      return;
    }
    setError(null);
    setOwnershipNotice(null);
    setLoadingChallenge(true);
    try {
      const res = await apiRequest<{ challenge: OwnershipChallenge }>('/api/url-to-app/challenge', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({ url: trimmed }),
      });
      setChallenge(res.challenge);
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذر إنشاء رمز التحقق.' : 'Failed to create challenge.');
    } finally {
      setLoadingChallenge(false);
    }
  };

  const handleVerifyOwnership = async () => {
    if (!ensureAuth()) return;
    const trimmed = url.trim();
    if (!trimmed) return;
    setError(null);
    setOwnershipNotice(null);
    setVerifyingOwnership(true);
    try {
      const res = await apiRequest<{
        verified: boolean;
        method: string;
        messageAr: string;
        report?: WebsiteSecurityReport | null;
      }>('/api/url-to-app/verify-ownership', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          url: trimmed,
          method: ownershipTab,
          scanId: report?.scanId,
        }),
      });
      setOwnershipNotice({ ok: res.verified, msg: res.messageAr });
      if (res.report) {
        setReport(res.report);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذر التحقق من الملكية.' : 'Verification failed.');
    } finally {
      setVerifyingOwnership(false);
    }
  };

  const handleRunScan = async () => {
    if (!ensureAuth()) return;
    const trimmed = url.trim();
    if (!trimmed) {
      setError(isAr ? 'يرجى إدخال رابط الموقع المراد فحصه.' : 'Please enter a website URL.');
      return;
    }
    setError(null);
    setOwnershipNotice(null);
    setReport(null);
    setScanning(true);
    try {
      const res = await apiRequest<{ report: WebsiteSecurityReport }>('/api/url-to-app/scan', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          url: trimmed,
          declaredAuthorization: declaredAuth,
          declaredRole,
          ownershipMethodToCheck: challenge ? ownershipTab : undefined,
        }),
      });
      setReport(res.report);
      if (!appName.trim() && res.report.siteName) {
        setAppName(res.report.siteName.slice(0, 60));
      }
      if (!packageName.trim() && res.report.hostname) {
        const slug = res.report.hostname.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) || 'site';
        setPackageName(`com.appbuilder.${slug}${Math.floor(100 + Math.random() * 899)}`);
      }
      if (res.report.ownershipVerification?.challengeToken) {
        setChallenge({
          token: res.report.ownershipVerification.challengeToken,
          domain: res.report.domain,
          hostname: res.report.hostname,
          metaTag: res.report.ownershipVerification.metaTag,
          wellKnownUrl: res.report.ownershipVerification.wellKnownUrl,
          wellKnownFileContent: res.report.ownershipVerification.wellKnownFileContent,
          dnsTxtRecord: res.report.ownershipVerification.dnsTxtRecord,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذر إتمام الفحص الأمني للرابط.' : 'Security scan failed.');
    } finally {
      setScanning(false);
    }
  };

  const handleCreateApp = async () => {
    if (!ensureAuth() || !report || report.finalDecision !== 'approved') return;
    if (report.ownershipVerification.status === 'pending' && !declaredAuth) {
      setError(
        isAr
          ? 'يرجى إثبات ملكية الموقع أو تفعيل خيار الإقرار القانوني بامتلاك تصريح تحويله قبل المتابعة.'
          : 'Please verify ownership or confirm the legal authorization declaration first.',
      );
      return;
    }
    setError(null);
    setCreating(true);
    try {
      const res = await apiRequest<{ project: AppProject }>('/api/url-to-app/create', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          scanId: report.scanId,
          name: appName.trim() || report.siteName || report.hostname,
          packageName: packageName.trim() || undefined,
          declaredAuthorization: declaredAuth,
          declaredRole,
          fileSharingEnabled,
          downloadManagerEnabled,
          linkHandlingEnabled,
          linkOpenMode: 'in_app',
          screenshotProtectionEnabled,
        }),
      });
      void syncProjectToFirestore(res.project);
      onProjectCreated(res.project);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذر إنشاء تطبيق الموقع.' : 'Failed to create app.');
    } finally {
      setCreating(false);
    }
  };

  const severityBadge = (severity: SecurityFinding['severity']) => {
    if (severity === 'critical') return 'bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30';
    if (severity === 'high') return 'bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/30';
    if (severity === 'medium') return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
    return 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30';
  };

  const ownershipLabel = (status: WebsiteSecurityReport['ownershipVerification']['status']) => {
    if (status === 'verified_meta') return isAr ? 'تم التحقق عبر وسم Meta' : 'Verified via Meta Tag';
    if (status === 'verified_file') return isAr ? 'تم التحقق عبر ملف .well-known' : 'Verified via file';
    if (status === 'verified_dns') return isAr ? 'تم التحقق عبر سجل DNS TXT' : 'Verified via DNS TXT';
    if (status === 'authorized_declaration') {
      return isAr ? 'إقرار قانوني من المستخدم (غير موثق تقنياً)' : 'User declaration (unverified)';
    }
    return isAr ? 'قيد الانتظار — غير مؤكد بعد' : 'Pending verification';
  };

  const challengeSnippet =
    challenge && ownershipTab === 'meta'
      ? challenge.metaTag
      : challenge && ownershipTab === 'file'
        ? challenge.wellKnownFileContent
        : challenge
          ? challenge.dnsTxtRecord
          : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/65 backdrop-blur-sm"
      dir={isAr ? 'rtl' : 'ltr'}
    >
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center shrink-0">
              <Globe className="w-5 h-5 text-emerald-500" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold truncate">
                {isAr ? 'تحويل موقع إلكتروني إلى تطبيق أندرويد (APK / AAB)' : 'Convert Website URL to Android App'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {isAr
                  ? 'يمر الرابط بفحص أمني وقانوني مشدد من 7 مراحل قبل السماح بالتحويل'
                  : 'Every URL undergoes a strict 7-stage security & legal scan before conversion'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* URL & Basic Config */}
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                {isAr ? 'رابط الموقع الإلكتروني (URL)' : 'Website URL'}
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  dir="ltr"
                  type="url"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    setReport(null);
                    setOwnershipNotice(null);
                  }}
                  placeholder="https://example.com"
                  className="flex-1 px-3.5 py-2.5 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => void handleRunScan()}
                  disabled={scanning || !url.trim()}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold transition-colors whitespace-nowrap"
                >
                  {scanning ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  <span>
                    {scanning
                      ? isAr
                        ? 'جاري الفحص...'
                        : 'Scanning...'
                      : isAr
                        ? 'فحص الموقع أمنياً وقانونياً'
                        : 'Run Security Scan'}
                  </span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  {isAr ? 'اسم التطبيق (اختياري — يُجلب تلقائياً)' : 'App Name (optional)'}
                </label>
                <input
                  type="text"
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  placeholder={isAr ? 'اسم تطبيقي' : 'My Website App'}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  {isAr ? 'اسم الحزمة Package Name (اختياري)' : 'Package Name (optional)'}
                </label>
                <input
                  dir="ltr"
                  type="text"
                  value={packageName}
                  onChange={(e) => setPackageName(e.target.value)}
                  placeholder="com.appbuilder.mysite"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
            </div>

            {/* Quick Feature Toggles */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              {[
                { label: isAr ? 'المشاركة الأصلية' : 'Native Sharing', checked: fileSharingEnabled, set: setFileSharingEnabled },
                { label: isAr ? 'مدير التحميل' : 'Downloads', checked: downloadManagerEnabled, set: setDownloadManagerEnabled },
                { label: isAr ? 'فتح الروابط' : 'Link Handling', checked: linkHandlingEnabled, set: setLinkHandlingEnabled },
                { label: isAr ? 'منع لقطات الشاشة' : 'Anti-Screenshot', checked: screenshotProtectionEnabled, set: setScreenshotProtectionEnabled },
              ].map((opt) => (
                <label
                  key={opt.label}
                  className="flex items-center gap-2 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-[11px] cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={opt.checked}
                    onChange={(e) => opt.set(e.target.checked)}
                    className="rounded accent-emerald-600"
                  />
                  <span className="truncate">{opt.label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Ownership Verification Section */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold">
                <Lock className="w-3.5 h-3.5 text-emerald-500" />
                <span>{isAr ? 'التحقق من ملكية الموقع أو التصريح بتحويله' : 'Ownership & Authorization'}</span>
              </div>
              <button
                type="button"
                onClick={() => void handleLoadChallenge()}
                disabled={loadingChallenge || !url.trim()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723] text-[11px] font-semibold hover:border-emerald-500 disabled:opacity-50"
              >
                {loadingChallenge ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                <span>{isAr ? 'جلب رمز التحقق' : 'Get Verification Token'}</span>
              </button>
            </div>

            {challenge && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5">
                  {(['meta', 'file', 'dns'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setOwnershipTab(m)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                        ownershipTab === m
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {m === 'meta' ? 'Meta Tag' : m === 'file' ? '.well-known' : 'DNS TXT'}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void handleVerifyOwnership()}
                    disabled={verifyingOwnership}
                    className="ms-auto inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 text-[11px] font-bold hover:bg-emerald-600/25 disabled:opacity-50"
                  >
                    {verifyingOwnership && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>{isAr ? 'تحقق الآن' : 'Verify Now'}</span>
                  </button>
                </div>

                {ownershipTab === 'file' && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isAr ? 'ارفع الملف في المسار:' : 'Upload file to:'}{' '}
                    <span dir="ltr" className="font-mono text-slate-700 dark:text-slate-300">
                      {challenge.wellKnownUrl}
                    </span>
                  </p>
                )}

                <div className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-[#111723] border border-slate-200 dark:border-slate-800">
                  <code dir="ltr" className="flex-1 text-[11px] font-mono break-all text-slate-700 dark:text-slate-200">
                    {challengeSnippet}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText(ownershipTab, challengeSnippet)}
                    className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 shrink-0"
                  >
                    {copiedKey === ownershipTab ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            )}

            {ownershipNotice && (
              <div
                className={`p-2.5 rounded-lg text-[11px] border ${
                  ownershipNotice.ok
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                }`}
              >
                {ownershipNotice.msg}
              </div>
            )}

            <div className="pt-1 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <label className="flex items-start gap-2 text-[11px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={declaredAuth}
                  onChange={(e) => setDeclaredAuth(e.target.checked)}
                  className="mt-0.5 rounded accent-emerald-600"
                />
                <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
                  {isAr
                    ? 'أُقرّ قانونياً بأنني أملك هذا الموقع أو أمتلك تصريحاً رسمياً من مالكه لتحويله إلى تطبيق أندرويد (يُحفظ كإقرار فقط وليس توثيقاً تقنياً للملكية).'
                    : 'I legally declare that I own or have explicit authorization to convert this website into an Android app (stored as declaration only).'}
                </span>
              </label>
              {declaredAuth && (
                <select
                  value={declaredRole}
                  onChange={(e) => setDeclaredRole(e.target.value)}
                  className="px-2.5 py-1.5 text-[11px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723]"
                >
                  <option value="owner">{isAr ? 'الصفة: مالك الموقع' : 'Role: Website Owner'}</option>
                  <option value="authorized_developer">{isAr ? 'الصفة: مطوّر مخوّل' : 'Role: Authorized Developer'}</option>
                  <option value="official_representative">{isAr ? 'الصفة: ممثل رسمي' : 'Role: Official Representative'}</option>
                </select>
              )}
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
              {error}
            </div>
          )}

          {/* Scanning Progress (7 Mandatory Stages) */}
          {scanning && (
            <div className="p-4 rounded-xl border border-emerald-500/25 bg-emerald-500/5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isAr ? 'جاري تنفيذ مراحل الفحص الأمني والقانوني السبعة...' : 'Running 7 security inspection stages...'}</span>
              </div>
              <ul className="space-y-1.5">
                {INSPECTION_STAGES.map((st, idx) => (
                  <li key={st.en} className="flex items-center gap-2 text-[11px]">
                    {idx < scanStageIdx ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    ) : idx === scanStageIdx ? (
                      <Loader2 className="w-3.5 h-3.5 text-emerald-500 animate-spin shrink-0" />
                    ) : (
                      <span className="w-3.5 h-3.5 rounded-full border border-slate-300 dark:border-slate-700 shrink-0" />
                    )}
                    <span className={idx <= scanStageIdx ? 'text-slate-800 dark:text-slate-100' : 'text-slate-400'}>
                      {isAr ? st.ar : st.en}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Detailed Pre-Approval Security Report */}
          {report && !scanning && (
            <div className="space-y-4">
              {/* Decision Banner */}
              {report.finalDecision === 'approved' ? (
                <div className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h3 className="text-sm font-extrabold text-emerald-700 dark:text-emerald-300">
                      {isAr
                        ? 'أهلاً بك — اجتاز الموقع الفحص الأمني والقانوني بنجاح!'
                        : 'Welcome — Website passed the security & legal scan!'}
                    </h3>
                    <p className="text-xs text-emerald-800/90 dark:text-emerald-200/90">
                      {isAr
                        ? 'يمكنك الآن مراجعة التقرير المفصل أدناه ثم الضغط على «إنشاء التطبيق وفتح المحرر» لتصدير APK وAAB مع مراقبة أمنية مستمرة.'
                        : 'Review the detailed report below, then create your app to build APK & AAB with continuous monitoring.'}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl border border-red-500/40 bg-red-500/10 flex items-start gap-3">
                  <XCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                  <div className="space-y-2 flex-1">
                    <h3 className="text-sm font-extrabold text-red-700 dark:text-red-300">
                      {isAr
                        ? 'تم رفض تحويل هذا الرابط ولا يمكن تجاوز الفحص'
                        : 'Conversion Rejected — Scan cannot be bypassed'}
                    </h3>
                    <ul className="space-y-1 text-xs text-red-700 dark:text-red-300 list-disc list-inside">
                      {report.rejectionReasonsAr.map((reason, i) => (
                        <li key={i}>{reason}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {/* Site Summary Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                  <div className="text-[10px] text-slate-500">{isAr ? 'القرار النهائي' : 'Decision'}</div>
                  <div
                    className={`text-xs font-extrabold mt-0.5 ${
                      report.finalDecision === 'approved' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'
                    }`}
                  >
                    {report.finalDecision === 'approved'
                      ? isAr ? 'مسموح بالتحويل' : 'Approved'
                      : isAr ? 'مرفوض' : 'Rejected'}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                  <div className="text-[10px] text-slate-500">{isAr ? 'درجة المخاطر' : 'Risk Score'}</div>
                  <div className="text-xs font-extrabold mt-0.5 tabular-nums">
                    {report.riskScore} / 100
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                  <div className="text-[10px] text-slate-500">{isAr ? 'حالة الاتصال' : 'Availability'}</div>
                  <div className="text-xs font-extrabold mt-0.5">
                    {report.availabilityStatus.reachable
                      ? `${report.availabilityStatus.statusCode || 200} · ${report.availabilityStatus.responseTimeMs}ms`
                      : isAr ? 'غير متاح' : 'Unreachable'}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                  <div className="text-[10px] text-slate-500">{isAr ? 'حالة التشفير HTTPS' : 'HTTPS / TLS'}</div>
                  <div className="text-xs font-extrabold mt-0.5">
                    {report.availabilityStatus.isHttps
                      ? report.availabilityStatus.tlsValid
                        ? isAr ? 'آمن وصالح' : 'Valid HTTPS'
                        : isAr ? 'شهادة غير صالحة' : 'Invalid TLS'
                      : isAr ? 'غير مشفر HTTP' : 'Insecure HTTP'}
                  </div>
                </div>
              </div>

              {/* Site Info + Ownership */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">{report.siteName || report.hostname}</span>
                  <span className="text-[10px] px-2 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 font-semibold">
                    {ownershipLabel(report.ownershipVerification.status)}
                  </span>
                </div>
                <div dir="ltr" className="text-[11px] font-mono text-slate-500 break-all">
                  {report.finalUrl}
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] text-slate-600 dark:text-slate-400">
                  <span>{isAr ? `صفحات مفحوصة: ${report.detectedContent.pagesScanned}` : `Pages: ${report.detectedContent.pagesScanned}`}</span>
                  <span>{isAr ? `سياسة خصوصية: ${report.detectedContent.hasPrivacyPolicy ? 'متوفرة' : 'غير موجودة'}` : `Privacy: ${report.detectedContent.hasPrivacyPolicy ? 'Yes' : 'No'}`}</span>
                  <span>{isAr ? `نماذج إدخال: ${report.detectedContent.hasForms ? 'نعم' : 'لا'}` : `Forms: ${report.detectedContent.hasForms ? 'Yes' : 'No'}`}</span>
                  <span>{isAr ? `تحويلات: ${report.availabilityStatus.redirectCount}` : `Redirects: ${report.availabilityStatus.redirectCount}`}</span>
                </div>
              </div>

              {/* Findings / Violations */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                  <span>
                    {isAr
                      ? `الملاحظات والمخاطر المكتشفة (${report.violationsAndRisks.length})`
                      : `Detected Findings (${report.violationsAndRisks.length})`}
                  </span>
                </h4>
                {report.violationsAndRisks.length === 0 ? (
                  <p className="text-xs text-emerald-600 dark:text-emerald-400 p-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5">
                    {isAr
                      ? 'لم يتم رصد أي مخالفات أو مؤشرات خطر في الفحص الآلي.'
                      : 'No security or policy findings detected.'}
                  </p>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto pe-1">
                    {report.violationsAndRisks.map((f) => (
                      <div
                        key={f.id}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold">{isAr ? f.titleAr : f.titleEn}</span>
                          <span
                            className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-md border ${severityBadge(f.severity)}`}
                          >
                            {f.severity}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400">
                          {isAr ? f.detailAr : f.detailEn}
                        </p>
                        {f.evidence && (
                          <div dir="ltr" className="text-[10px] font-mono text-slate-500 break-all">
                            {f.evidence}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Permissions & External Origins */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1.5">
                  <div className="text-[11px] font-bold flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-emerald-500" />
                    <span>{isAr ? 'أذونات Android المطلوبة' : 'Required Android Permissions'}</span>
                  </div>
                  <ul className="space-y-1 text-[10px] text-slate-600 dark:text-slate-400">
                    {report.requiredPermissionsAndOrigins.permissions.map((p) => (
                      <li key={p.name}>
                        <code dir="ltr" className="font-mono text-slate-800 dark:text-slate-200">
                          {p.name}
                        </code>{' '}
                        — {isAr ? p.reasonAr : p.reasonEn}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1.5">
                  <div className="text-[11px] font-bold flex items-center gap-1.5">
                    <ExternalLink className="w-3.5 h-3.5 text-emerald-500" />
                    <span>
                      {isAr
                        ? `المصادر والنطاقات الخارجية (${report.requiredPermissionsAndOrigins.externalOrigins.length})`
                        : `External Origins (${report.requiredPermissionsAndOrigins.externalOrigins.length})`}
                    </span>
                  </div>
                  {report.requiredPermissionsAndOrigins.externalOrigins.length === 0 ? (
                    <p className="text-[10px] text-slate-500">
                      {isAr ? 'لا توجد نطاقات خارجية مكتشفة.' : 'None detected.'}
                    </p>
                  ) : (
                    <div dir="ltr" className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                      {report.requiredPermissionsAndOrigins.externalOrigins.slice(0, 18).map((origin) => (
                        <span
                          key={origin}
                          className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                        >
                          {origin}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Mandatory Disclaimer */}
              <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <span>{isAr ? report.disclaimerAr : report.disclaimerEn}</span>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            {isAr ? 'إغلاق' : 'Close'}
          </button>

          {report?.finalDecision === 'approved' ? (
            <button
              type="button"
              onClick={() => void handleCreateApp()}
              disabled={creating}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold transition-colors"
            >
              {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              <span>
                {creating
                  ? isAr ? 'جاري إنشاء التطبيق...' : 'Creating App...'
                  : isAr ? 'إنشاء التطبيق وفتح المحرر' : 'Create App & Open Editor'}
              </span>
            </button>
          ) : report?.finalDecision === 'rejected' ? (
            <span className="text-[11px] font-bold text-red-600 dark:text-red-400">
              {isAr ? 'لا يمكن المتابعة قبل إزالة المخاطر وإعادة الفحص.' : 'Blocked until risks are resolved.'}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
