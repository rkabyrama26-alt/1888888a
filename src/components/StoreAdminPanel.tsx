import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Download,
  Eye,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type { StoreApp, StoreAppUpdate, StoreEmailLog } from '../types/app-builder.ts';
import { apiRequest, downloadAuthenticatedFile } from '../utils/api.ts';
import {
  formatBytesAr,
  formatDateAr,
  getStoreCategoryLabel,
  getStoreStatusMeta,
} from '../utils/store-categories.ts';
import { StoreAppDetail } from './StoreAppDetail.tsx';

type AdminUpdateRow = StoreAppUpdate & {
  appName: string;
  appIconUrl: string;
  developerName: string;
  currentVersionName: string;
  currentVersionCode: number;
};

type AdminSubTab = 'pending_apps' | 'pending_updates' | 'published' | 'rejected' | 'emails';

export const StoreAdminPanel: React.FC = () => {
  const [subTab, setSubTab] = useState<AdminSubTab>('pending_apps');
  const [apps, setApps] = useState<StoreApp[]>([]);
  const [updates, setUpdates] = useState<AdminUpdateRow[]>([]);
  const [emailLogs, setEmailLogs] = useState<StoreEmailLog[]>([]);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [adminEmail, setAdminEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [previewApp, setPreviewApp] = useState<StoreApp | null>(null);
  const [previewEmail, setPreviewEmail] = useState<StoreEmailLog | null>(null);
  const [rejectModal, setRejectModal] = useState<{
    kind: 'app' | 'update';
    id: number;
    title: string;
  } | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiRequest<{
        apps: StoreApp[];
        updates: AdminUpdateRow[];
        emailLogs: StoreEmailLog[];
        smtpConfigured: boolean;
        adminEmail: string;
      }>('/api/admin/store/overview', { requireAuth: true });
      setApps(data.apps || []);
      setUpdates(data.updates || []);
      setEmailLogs(data.emailLogs || []);
      setSmtpConfigured(Boolean(data.smtpConfigured));
      setAdminEmail(data.adminEmail || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات مراجعة المتجر.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 4500);
  };

  const handleReviewApp = async (appId: number, action: 'approve' | 'reject', reason?: string) => {
    setBusyId(`app-${appId}`);
    setError('');
    try {
      await apiRequest(`/api/admin/store/apps/${appId}/review`, {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({ action, rejectionReason: reason }),
      });
      showNotice(action === 'approve' ? 'تم قبول التطبيق ونشره في المتجر.' : 'تم رفض التطبيق وإرسال السبب لصاحبه.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تنفيذ قرار المراجعة.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReviewUpdate = async (updateId: number, action: 'approve' | 'reject', reason?: string) => {
    setBusyId(`upd-${updateId}`);
    setError('');
    try {
      await apiRequest(`/api/admin/store/updates/${updateId}/review`, {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({ action, rejectionReason: reason }),
      });
      showNotice(action === 'approve' ? 'تم قبول التحديث ونشره على صفحة التطبيق.' : 'تم رفض التحديث وإشعار المطور.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر مراجعة التحديث.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleFeatured = async (app: StoreApp) => {
    setBusyId(`app-${app.id}`);
    try {
      await apiRequest(`/api/admin/store/apps/${app.id}`, {
        method: 'PATCH',
        requireAuth: true,
        body: JSON.stringify({ isFeatured: !app.isFeatured }),
      });
      showNotice(app.isFeatured ? 'تمت إزالة التطبيق من المميزة.' : 'تمت إضافة التطبيق إلى المميزة.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث تمييز التطبيق.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleSuspend = async (app: StoreApp) => {
    const nextStatus = app.status === 'suspended' ? 'approved' : 'suspended';
    setBusyId(`app-${app.id}`);
    try {
      await apiRequest(`/api/admin/store/apps/${app.id}`, {
        method: 'PATCH',
        requireAuth: true,
        body: JSON.stringify({ status: nextStatus }),
      });
      showNotice(nextStatus === 'suspended' ? 'تم إيقاف التطبيق مؤقتاً.' : 'تم إعادة نشر التطبيق.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تغيير حالة التطبيق.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteApp = async (app: StoreApp) => {
    setBusyId(`app-${app.id}`);
    try {
      await apiRequest(`/api/admin/store/apps/${app.id}`, {
        method: 'DELETE',
        requireAuth: true,
      });
      showNotice('تم حذف التطبيق نهائياً.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حذف التطبيق.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadAdminApk = async (url: string, filename: string, key: string) => {
    setBusyId(key);
    setError('');
    try {
      await downloadAuthenticatedFile(url, filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل ملف APK للفحص.');
    } finally {
      setBusyId(null);
    }
  };

  const submitRejectModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectModal) return;
    if (rejectReason.trim().length < 3) {
      setError('يرجى كتابة سبب واضح للرفض.');
      return;
    }
    const target = rejectModal;
    const reason = rejectReason.trim();
    setRejectModal(null);
    setRejectReason('');
    if (target.kind === 'app') {
      await handleReviewApp(target.id, 'reject', reason);
    } else {
      await handleReviewUpdate(target.id, 'reject', reason);
    }
  };

  if (previewApp) {
    return (
      <StoreAppDetail
        app={previewApp}
        isPreview
        onBack={() => setPreviewApp(null)}
      />
    );
  }

  const pendingApps = apps.filter((a) => a.status === 'pending_review');
  const publishedApps = apps.filter((a) => a.status === 'approved');
  const rejectedApps = apps.filter((a) => a.status === 'rejected' || a.status === 'suspended');
  const pendingUpdates = updates.filter((u) => u.status === 'pending_review');

  const tabs: Array<{ id: AdminSubTab; label: string; count?: number }> = [
    { id: 'pending_apps', label: 'تطبيقات بانتظار المراجعة', count: pendingApps.length },
    { id: 'pending_updates', label: 'تحديثات معلقة', count: pendingUpdates.length },
    { id: 'published', label: 'التطبيقات المنشورة', count: publishedApps.length },
    { id: 'rejected', label: 'المرفوضة والموقوفة', count: rejectedApps.length },
    { id: 'emails', label: 'سجل إشعارات البريد', count: emailLogs.length },
  ];

  const renderAppCard = (app: StoreApp) => {
    const busy = busyId === `app-${app.id}`;
    const statusMeta = getStoreStatusMeta(app.status);
    return (
      <article
        key={app.id}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            <img
              src={app.iconUrl}
              alt={app.appName}
              className="h-16 w-16 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 shrink-0"
              referrerPolicy="no-referrer"
            />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {app.appName}
                </h3>
                <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${statusMeta.className}`}>
                  {statusMeta.labelAr}
                </span>
                {app.isFeatured && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30">
                    مميز
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-2 gap-y-0.5 tabular-nums">
                <span>المطور: {app.developerName}</span>
                {app.developerEmail && (
                  <>
                    <span>·</span>
                    <span dir="ltr">{app.developerEmail}</span>
                  </>
                )}
                <span>·</span>
                <span>{getStoreCategoryLabel(app.category)}</span>
                <span>·</span>
                <span dir="ltr">v{app.versionName} ({app.versionCode})</span>
                <span>·</span>
                <span>{formatBytesAr(app.apkSizeBytes)}</span>
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate" dir="ltr">
                {app.packageName}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPreviewApp(app)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer whitespace-nowrap"
            >
              <Eye className="h-3.5 w-3.5" />
              معاينة الصفحة
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                handleDownloadAdminApk(
                  `/api/admin/store/apps/${app.id}/download`,
                  `REVIEW-${app.packageName}-v${app.versionName}.apk`,
                  `app-${app.id}`,
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 transition cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              فحص APK
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-700 dark:text-slate-300 leading-6 line-clamp-3">
          {app.fullDescription}
        </p>

        {/* Screenshots Strip */}
        {app.screenshots && app.screenshots.length > 0 && (
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {app.screenshots.map((shot, idx) => (
              <img
                key={`${shot}-${idx}`}
                src={shot}
                alt={`لقطة ${idx + 1}`}
                className="h-28 w-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                referrerPolicy="no-referrer"
              />
            ))}
          </div>
        )}

        {/* Inspection Summary */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800 pt-3">
          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
            <ShieldCheck className="h-3.5 w-3.5" />
            {app.signingCertSha256 ? 'توقيع موثّق' : 'فحص بنيوي مكتمل'}
          </span>
          <span>التحميلات: {app.downloadsCount.toLocaleString('en-US')}</span>
          <span>تاريخ الرفع: {formatDateAr(app.createdAt)}</span>
          {app.apkSha256 && (
            <span className="font-mono truncate max-w-[240px]" dir="ltr">
              SHA-256: {app.apkSha256.slice(0, 16)}…
            </span>
          )}
        </div>

        {app.rejectionReason && app.status === 'rejected' && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            سبب الرفض المسجّل: {app.rejectionReason}
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {app.status === 'pending_review' && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleReviewApp(app.id, 'approve')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-bold text-white transition cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                قبول ونشر التطبيق
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setRejectModal({ kind: 'app', id: app.id, title: app.appName });
                  setRejectReason('');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-4 py-2 text-xs font-bold text-rose-700 dark:text-rose-300 transition cursor-pointer disabled:opacity-50"
              >
                <XCircle className="h-3.5 w-3.5" />
                رفض التطبيق
              </button>
            </>
          )}

          {app.status === 'approved' && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleToggleFeatured(app)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 px-3.5 py-2 text-xs font-semibold text-cyan-700 dark:text-cyan-300 transition cursor-pointer disabled:opacity-50"
              >
                <Star className="h-3.5 w-3.5" />
                {app.isFeatured ? 'إزالة من المميزة' : 'إضافة إلى المميزة'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleToggleSuspend(app)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-3.5 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300 transition cursor-pointer disabled:opacity-50"
              >
                <Ban className="h-3.5 w-3.5" />
                إيقاف مؤقت
              </button>
            </>
          )}

          {app.status === 'suspended' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleToggleSuspend(app)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-white transition cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              إعادة نشر
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => handleDeleteApp(app)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer ms-auto disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            حذف
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header + SMTP Transparency Notice */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            لوحة مراجعة متجر App Builder
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            لا يظهر أي تطبيق أو تحديث للعامة إلا بعد الموافقة اليدوية من الإدارة
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer shrink-0 whitespace-nowrap"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          تحديث القائمة
        </button>
      </div>

      {!smtpConfigured && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
          <Mail className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            إعدادات SMTP غير مفعّلة في بيئة الخادم حالياً؛ جميع إشعارات البريد ({adminEmail || 'بريد الإدارة'} وأصحاب التطبيقات) تُحفظ كاملة داخل تبويب «سجل إشعارات البريد» للمعاينة الفورية، وتُرسل فعلياً تلقائياً عند إضافة متغيرات <code className="font-mono">SMTP_HOST</code> و<code className="font-mono">SMTP_USER</code> و<code className="font-mono">SMTP_PASS</code>.
          </span>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-slate-200 dark:border-slate-800">
        {tabs.map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3.5 py-2 rounded-t-xl text-xs font-bold transition whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                active
                  ? 'border-cyan-500 text-cyan-700 dark:text-cyan-300 bg-cyan-500/5'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
              {typeof t.count === 'number' && (
                <span className="ms-1.5 text-[11px] tabular-nums opacity-75">
                  ({t.count})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Body */}
      {loading && apps.length === 0 ? (
        <div className="py-14 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" />
          جاري تحميل طلبات المتجر...
        </div>
      ) : subTab === 'pending_apps' ? (
        pendingApps.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            لا توجد تطبيقات جديدة بانتظار المراجعة حالياً.
          </div>
        ) : (
          <div className="space-y-4">{pendingApps.map(renderAppCard)}</div>
        )
      ) : subTab === 'published' ? (
        publishedApps.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            لم يتم نشر أي تطبيقات بعد.
          </div>
        ) : (
          <div className="space-y-4">{publishedApps.map(renderAppCard)}</div>
        )
      ) : subTab === 'rejected' ? (
        rejectedApps.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            لا توجد تطبيقات مرفوضة أو موقوفة.
          </div>
        ) : (
          <div className="space-y-4">{rejectedApps.map(renderAppCard)}</div>
        )
      ) : subTab === 'pending_updates' ? (
        pendingUpdates.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            لا توجد تحديثات معلقة بانتظار المراجعة.
          </div>
        ) : (
          <div className="space-y-4">
            {pendingUpdates.map((u) => {
              const busy = busyId === `upd-${u.id}`;
              const allOk = u.packageMatches && u.signatureMatches && u.versionCodeHigher;
              return (
                <article
                  key={u.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0">
                      {u.appIconUrl && (
                        <img
                          src={u.appIconUrl}
                          alt={u.appName}
                          className="h-12 w-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                          referrerPolicy="no-referrer"
                        />
                      )}
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                          تحديث لـ {u.appName}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          {u.developerName} · من v{u.currentVersionName} ({u.currentVersionCode}) إلى{' '}
                          <span className="font-semibold text-cyan-600 dark:text-cyan-400" dir="ltr">
                            v{u.versionName} ({u.versionCode})
                          </span>
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        handleDownloadAdminApk(
                          `/api/admin/store/updates/${u.id}/download`,
                          `UPDATE-${u.packageName}-v${u.versionName}.apk`,
                          `upd-${u.id}`,
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 cursor-pointer whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      تحميل وفحص التحديث
                    </button>
                  </div>

                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-6">
                    {u.changelog}
                  </p>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    <span className={u.packageMatches ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                      {u.packageMatches ? '✓' : '✗'} مطابقة اسم الحزمة
                    </span>
                    <span className={u.signatureMatches ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                      {u.signatureMatches ? '✓' : '✗'} مطابقة توقيع APK
                    </span>
                    <span className={u.versionCodeHigher ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                      {u.versionCodeHigher ? '✓' : '✗'} رقم الإصدار أحدث
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      disabled={busy || !allOk}
                      onClick={() => handleReviewUpdate(u.id, 'approve')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-bold text-white transition cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      قبول ونشر التحديث
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setRejectModal({ kind: 'update', id: u.id, title: `${u.appName} v${u.versionName}` });
                        setRejectReason('');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-4 py-2 text-xs font-bold text-rose-700 dark:text-rose-300 transition cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      رفض التحديث
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : emailLogs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          لا توجد رسائل مسجّلة حتى الآن.
        </div>
      ) : (
        <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] overflow-hidden">
          {emailLogs.map((log) => (
            <div
              key={log.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  {log.subject}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-2">
                  <span dir="ltr">{log.recipientEmail}</span>
                  <span>·</span>
                  <span>{formatDateAr(log.createdAt)}</span>
                  <span>·</span>
                  <span
                    className={
                      log.status === 'sent'
                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        : log.status === 'failed'
                          ? 'text-rose-600 dark:text-rose-400 font-semibold'
                          : 'text-amber-600 dark:text-amber-400 font-semibold'
                    }
                  >
                    {log.status === 'sent'
                      ? 'تم الإرسال'
                      : log.status === 'failed'
                        ? 'فشل الإرسال'
                        : 'محفوظ (بانتظار SMTP)'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewEmail(log)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                <Eye className="h-3.5 w-3.5" />
                معاينة الرسالة
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Reject Reason Modal */}
      {rejectModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
          dir="rtl"
        >
          <form
            onSubmit={submitRejectModal}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                رفض: {rejectModal.title}
              </h3>
              <button
                type="button"
                onClick={() => setRejectModal(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                سبب الرفض (سيصل مباشرة إلى صاحب التطبيق) *
              </label>
              <textarea
                rows={4}
                required
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="مثال: الصور المرفقة غير واضحة أو وصف التطبيق ناقص..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:border-rose-500 focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModal(null)}
                className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="rounded-xl bg-rose-600 hover:bg-rose-500 px-5 py-2 text-xs font-bold text-white cursor-pointer"
              >
                تأكيد الرفض وإشعار المطور
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Sandboxed Email HTML Preview Modal */}
      {previewEmail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
          dir="rtl"
          onClick={() => setPreviewEmail(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  {previewEmail.subject}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400" dir="ltr">
                  To: {previewEmail.recipientEmail}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewEmail(null)}
                className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <iframe
              title="معاينة رسالة البريد"
              srcDoc={previewEmail.htmlBody}
              sandbox=""
              className="w-full h-[68vh] bg-[#0B0F17] border-0"
            />
          </div>
        </div>
      )}
    </div>
  );
};
