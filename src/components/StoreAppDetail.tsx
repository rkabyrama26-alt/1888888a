import React, { useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Download,
  HardDrive,
  Loader2,
  Package,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { StoreApp } from '../types/app-builder.ts';
import { apiRequest } from '../utils/api.ts';
import {
  formatBytesAr,
  formatDateAr,
  getStoreCategoryLabel,
  getStoreStatusMeta,
  markStoreVersionDownloaded,
  readInstalledStoreVersion,
} from '../utils/store-categories.ts';

interface StoreAppDetailProps {
  app: StoreApp;
  onBack: () => void;
  onDownloadSuccess?: (appId: number) => void;
  isPreview?: boolean;
}

export const StoreAppDetail: React.FC<StoreAppDetailProps> = ({
  app,
  onBack,
  onDownloadSuccess,
  isPreview = false,
}) => {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [installedVer, setInstalledVer] = useState<number | null>(() =>
    readInstalledStoreVersion(app.id),
  );

  const hasNewerUpdate =
    installedVer !== null && app.versionCode > installedVer;

  const handleDownload = async () => {
    if (app.status !== 'approved') return;
    setError('');
    setDownloading(true);
    try {
      const ticket = await apiRequest<{
        downloadUrl: string;
        fileName: string;
        versionCode: number;
      }>(`/api/store/apps/${app.id}/download-ticket`, {
        method: 'POST',
      });

      const a = document.createElement('a');
      a.href = ticket.downloadUrl;
      a.download = ticket.fileName || `${app.packageName}-v${app.versionName}.apk`;
      document.body.appendChild(a);
      a.click();
      a.remove();

      markStoreVersionDownloaded(app.id, ticket.versionCode || app.versionCode);
      setInstalledVer(ticket.versionCode || app.versionCode);
      onDownloadSuccess?.(app.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر بدء تحميل ملف APK.');
    } finally {
      setDownloading(false);
    }
  };

  const approvedUpdates = (app.updates || []).filter((u) => u.status === 'approved');
  const statusMeta = getStoreStatusMeta(app.status);

  return (
    <div className="space-y-8" dir="rtl">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
      >
        <ArrowRight className="h-4 w-4" />
        العودة إلى المتجر
      </button>

      {isPreview && app.status !== 'approved' && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs font-semibold text-amber-800 dark:text-amber-300">
          وضع المعاينة الإدارية: حالة هذا التطبيق هي «{statusMeta.labelAr}» ولا يظهر للعامة حالياً.
        </div>
      )}

      {/* Hero App Header (Google Play inspired) */}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] p-6 sm:p-8">
        <div className="flex items-start gap-5 min-w-0">
          <div className="h-24 w-24 sm:h-28 sm:w-28 rounded-3xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 shrink-0 shadow-md">
            <img
              src={app.iconUrl}
              alt={app.appName}
              className="h-full w-full object-cover"
              referrerPolicy="no-referrer"
            />
          </div>

          <div className="min-w-0 space-y-2">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              {app.appName}
            </h1>
            <div className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
              {app.developerName}
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>{getStoreCategoryLabel(app.category)}</span>
              <span>·</span>
              <span dir="ltr">v{app.versionName}</span>
              <span>·</span>
              <span>{formatBytesAr(app.apkSizeBytes)}</span>
              <span>·</span>
              <span>{app.downloadsCount.toLocaleString('en-US')} تحميل</span>
            </div>
            {app.signingCertSha256 && (
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-700 dark:text-cyan-400 pt-1">
                <ShieldCheck className="h-4 w-4" />
                <span>ملف APK موقّع ومفحوص</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col items-stretch sm:items-end gap-2.5 shrink-0">
          <button
            type="button"
            disabled={downloading || app.status !== 'approved'}
            onClick={handleDownload}
            className="inline-flex items-center justify-center gap-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-7 py-3.5 text-sm font-bold shadow-sm transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {downloading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : hasNewerUpdate ? (
              <RefreshCw className="h-4 w-4" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {app.status !== 'approved'
              ? 'غير متاح للتحميل العام'
              : hasNewerUpdate
                ? `تحديث إلى v${app.versionName}`
                : 'تحميل التطبيق (APK)'}
          </button>
          {installedVer !== null && !hasNewerUpdate && app.status === 'approved' && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400 text-center sm:text-end">
              لديك أحدث إصدار (Code {installedVer})
            </span>
          )}
          {error && (
            <span className="text-xs text-rose-600 dark:text-rose-400 max-w-xs text-end">
              {error}
            </span>
          )}
        </div>
      </div>

      {/* Screenshots Horizontal Gallery */}
      {app.screenshots && app.screenshots.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            لقطات من داخل التطبيق
          </h2>
          <div className="flex gap-4 overflow-x-auto pb-3 snap-x">
            {app.screenshots.map((shot, idx) => (
              <button
                key={`${shot}-${idx}`}
                type="button"
                onClick={() => setLightboxUrl(shot)}
                className="group relative h-72 sm:h-80 aspect-[9/16] shrink-0 snap-start overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 cursor-pointer hover:border-cyan-500 transition"
              >
                <img
                  src={shot}
                  alt={`${app.appName} - صورة ${idx + 1}`}
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                  referrerPolicy="no-referrer"
                />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Details & Metadata Grid */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] p-6 space-y-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              عن هذا التطبيق
            </h2>
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-8 whitespace-pre-line">
              {app.fullDescription}
            </p>
          </section>

          {app.latestChangelog && (
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] p-6 space-y-2.5">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                ما الجديد في الإصدار v{app.versionName}
              </h2>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-7 whitespace-pre-line">
                {app.latestChangelog}
              </p>
            </section>
          )}

          {approvedUpdates.length > 0 && (
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] p-6 space-y-4">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                سجل الإصدارات السابقة
              </h2>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {approvedUpdates.map((u) => (
                  <div key={u.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-slate-900 dark:text-white tabular-nums" dir="ltr">
                        v{u.versionName} ({u.versionCode})
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {formatDateAr(u.reviewedAt || u.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-6">
                      {u.changelog}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Right Info Rail */}
        <aside className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] p-6 h-fit space-y-4">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            معلومات إضافية
          </h2>
          <dl className="space-y-3.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                <Package className="h-4 w-4" />
                الإصدار الحالي
              </dt>
              <dd className="font-semibold text-slate-900 dark:text-white tabular-nums" dir="ltr">
                {app.versionName} ({app.versionCode})
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                <HardDrive className="h-4 w-4" />
                حجم التطبيق
              </dt>
              <dd className="font-semibold text-slate-900 dark:text-white tabular-nums">
                {formatBytesAr(app.apkSizeBytes)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                <Calendar className="h-4 w-4" />
                آخر تحديث
              </dt>
              <dd className="font-semibold text-slate-900 dark:text-white">
                {formatDateAr(app.lastUpdatedAt)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                <Download className="h-4 w-4" />
                عدد التحميلات
              </dt>
              <dd className="font-semibold text-slate-900 dark:text-white tabular-nums">
                {app.downloadsCount.toLocaleString('en-US')}
              </dd>
            </div>
            {app.minSdk && (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">الحد الأدنى للأندرويد</dt>
                <dd className="font-semibold text-slate-900 dark:text-white tabular-nums">
                  API {app.minSdk}
                </dd>
              </div>
            )}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="text-slate-500 dark:text-slate-400">اسم الحزمة</div>
              <div className="font-mono text-[11px] text-slate-900 dark:text-slate-200 break-all" dir="ltr">
                {app.packageName}
              </div>
            </div>
            {app.apkSha256 && (
              <div className="pt-2 space-y-1.5">
                <div className="text-slate-500 dark:text-slate-400">بصمة الملف (SHA-256)</div>
                <div className="font-mono text-[10px] text-slate-600 dark:text-slate-400 break-all" dir="ltr">
                  {app.apkSha256}
                </div>
              </div>
            )}
          </dl>
        </aside>
      </div>

      {/* Screenshot Lightbox */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4 backdrop-blur-sm"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label="إغلاق المعاينة"
            className="absolute top-4 left-4 rounded-xl bg-slate-900/90 p-2.5 text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="معاينة لقطة الشاشة"
            className="max-h-[88vh] max-w-[92vw] rounded-2xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
            referrerPolicy="no-referrer"
          />
        </div>
      )}
    </div>
  );
};
