import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ImagePlus,
  Loader2,
  Package,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  StoreApkInspection,
  StoreApp,
  StoreAppCategory,
} from '../types/app-builder.ts';
import { apiRequest } from '../utils/api.ts';
import { uploadAppIconFile, uploadSplashMediaFile } from '../utils/media-upload.ts';
import { formatBytesAr, STORE_CATEGORIES } from '../utils/store-categories.ts';

interface StoreSubmitModalProps {
  mode: 'new' | 'update';
  targetApp?: StoreApp | null;
  defaultDeveloperName?: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export const StoreSubmitModal: React.FC<StoreSubmitModalProps> = ({
  mode,
  targetApp,
  defaultDeveloperName = '',
  onClose,
  onSuccess,
}) => {
  const isUpdate = mode === 'update' && Boolean(targetApp);

  const [appName, setAppName] = useState(targetApp?.appName || '');
  const [developerName, setDeveloperName] = useState(
    targetApp?.developerName || defaultDeveloperName || '',
  );
  const [category, setCategory] = useState<StoreAppCategory>(targetApp?.category || 'tools');
  const [versionName, setVersionName] = useState('');
  const [shortDescription, setShortDescription] = useState('');
  const [fullDescription, setFullDescription] = useState('');
  const [changelog, setChangelog] = useState('');

  const [iconUrl, setIconUrl] = useState('');
  const [iconThumbUrl, setIconThumbUrl] = useState('');
  const [iconUploading, setIconUploading] = useState(false);

  const [screenshots, setScreenshots] = useState<string[]>([]);
  const [screenshotUploading, setScreenshotUploading] = useState(false);

  const [apkUploadToken, setApkUploadToken] = useState('');
  const [apkFileName, setApkFileName] = useState('');
  const [apkInspection, setApkInspection] = useState<StoreApkInspection | null>(null);
  const [apkUploading, setApkUploading] = useState(false);
  const [apkError, setApkError] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submittedDone, setSubmittedDone] = useState(false);

  const iconInputRef = useRef<HTMLInputElement>(null);
  const screenshotInputRef = useRef<HTMLInputElement>(null);
  const apkInputRef = useRef<HTMLInputElement>(null);

  const handleIconSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setIconUploading(true);
    try {
      const res = await uploadAppIconFile(file);
      setIconUrl(res.url);
      setIconThumbUrl(res.thumbUrl || res.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر رفع أيقونة التطبيق.');
    } finally {
      setIconUploading(false);
    }
  };

  const handleScreenshotsSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const remaining = 8 - screenshots.length;
    if (remaining <= 0) {
      setError('يمكنك رفع حتى 8 صور كحد أقصى.');
      return;
    }

    setError('');
    setScreenshotUploading(true);
    try {
      const uploaded: string[] = [];
      for (const file of files.slice(0, remaining)) {
        const isImg =
          (file.type || '').startsWith('image/') ||
          /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(file.name);
        if (!isImg) {
          throw new Error('لقطات الشاشة يجب أن تكون ملفات صور فقط.');
        }
        const res = await uploadSplashMediaFile(file);
        if (res.mediaType !== 'image') {
          throw new Error('لقطات الشاشة يجب أن تكون صوراً ثابتة وليست فيديو.');
        }
        uploaded.push(res.url);
      }
      setScreenshots((prev) => [...prev, ...uploaded].slice(0, 8));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر رفع إحدى الصور.');
    } finally {
      setScreenshotUploading(false);
    }
  };

  const handleApkSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.apk$/i.test(file.name)) {
      setApkError('يجب اختيار ملف أندرويد بصيغة APK فقط.');
      return;
    }
    setApkError('');
    setError('');
    setApkUploading(true);
    setApkInspection(null);
    setApkUploadToken('');
    setApkFileName(file.name);

    try {
      const res = await apiRequest<{ uploadToken: string; inspection: StoreApkInspection }>(
        '/api/store/upload-apk',
        {
          method: 'POST',
          requireAuth: true,
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Upload-Filename': encodeURIComponent(file.name),
          },
          body: file,
        },
      );
      setApkUploadToken(res.uploadToken);
      setApkInspection(res.inspection);
      if (!versionName.trim() && res.inspection.versionName) {
        setVersionName(res.inspection.versionName);
      }
      if (!isUpdate && !appName.trim() && res.inspection.appLabel) {
        setAppName(res.inspection.appLabel);
      }
    } catch (err) {
      setApkError(err instanceof Error ? err.message : 'فشل فحص ملف APK.');
    } finally {
      setApkUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!apkUploadToken) {
      setError('يرجى رفع ملف APK وفحصه بنجاح أولاً.');
      return;
    }

    if (isUpdate && targetApp) {
      if (changelog.trim().length < 5) {
        setError('يرجى كتابة وصف واضح للتعديلات الجديدة في هذا الإصدار.');
        return;
      }
      setSubmitting(true);
      try {
        await apiRequest(`/api/store/apps/${targetApp.id}/updates`, {
          method: 'POST',
          requireAuth: true,
          body: JSON.stringify({
            apkUploadToken,
            versionName: versionName.trim() || apkInspection?.versionName,
            changelog: changelog.trim(),
          }),
        });
        setSubmittedDone(true);
        onSuccess('تم إرسال التحديث للمراجعة بنجاح. لن يظهر للمستخدمين إلا بعد موافقة الإدارة.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذر إرسال التحديث للمراجعة.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (appName.trim().length < 2) {
      setError('يرجى إدخال اسم التطبيق (حرفين على الأقل).');
      return;
    }
    if (!developerName.trim()) {
      setError('يرجى إدخال اسم المطور.');
      return;
    }
    if (!iconUrl) {
      setError('يرجى رفع أيقونة التطبيق.');
      return;
    }
    if (screenshots.length < 3) {
      setError('يجب رفع 3 صور على الأقل من داخل التطبيق قبل الإرسال.');
      return;
    }
    if (fullDescription.trim().length < 15) {
      setError('يرجى كتابة وصف كامل للتطبيق (15 حرفاً على الأقل).');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/api/store/apps', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          appName: appName.trim(),
          developerName: developerName.trim(),
          category,
          versionName: versionName.trim() || apkInspection?.versionName,
          shortDescription: shortDescription.trim() || fullDescription.trim().slice(0, 140),
          fullDescription: fullDescription.trim(),
          iconUrl,
          iconThumbUrl: iconThumbUrl || iconUrl,
          screenshots,
          apkUploadToken,
        }),
      });
      setSubmittedDone(true);
      onSuccess('تم استلام تطبيقك وإرساله للمراجعة. سيصلك إشعار فور قرار الإدارة.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال التطبيق للمراجعة.');
    } finally {
      setSubmitting(false);
    }
  };

  // Live compatibility check preview in update mode
  const compatPackageOk =
    isUpdate && targetApp && apkInspection
      ? apkInspection.packageName === targetApp.packageName
      : true;
  const compatSigOk =
    isUpdate && targetApp && apkInspection
      ? Boolean(
          targetApp.signingCertSha256 &&
            apkInspection.signingCertSha256 &&
            targetApp.signingCertSha256.toLowerCase() === apkInspection.signingCertSha256.toLowerCase(),
        )
      : true;
  const compatVerOk =
    isUpdate && targetApp && apkInspection
      ? apkInspection.versionCode > targetApp.versionCode
      : true;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      dir="rtl"
    >
      <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0D131D]/95 backdrop-blur px-6 py-4">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white truncate">
              {isUpdate ? `رفع تحديث جديد: ${targetApp?.appName}` : 'رفع تطبيق جديد إلى متجر App Builder'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isUpdate
                ? `الإصدار الحالي: v${targetApp?.versionName} (Code ${targetApp?.versionCode}) · الحزمة: ${targetApp?.packageName}`
                : 'لا يظهر التطبيق للعامة إلا بعد مراجعته وموافقة الإدارة يدوياً'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="rounded-xl p-2 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {submittedDone ? (
          <div className="px-6 py-12 text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <h3 className="text-xl font-bold text-slate-900 dark:text-white">
              {isUpdate ? 'تم إرسال التحديث للمراجعة' : 'تم إرسال التطبيق للمراجعة'}
            </h3>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              طلبك الآن ضمن قائمة مراجعة الإدارة. تم تسجيل إشعار بريدي للإدارة، وسيصلك إشعار بالقرار فور الانتهاء من الفحص اليدوي.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-6 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-6 py-2.5 text-sm font-semibold transition cursor-pointer"
            >
              العودة إلى المتجر
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 space-y-6">
            {error && (
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-700 dark:text-rose-300">
                <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Step 1: APK Upload & Live Inspection */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Package className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {isUpdate ? 'ملف APK للإصدار الجديد *' : 'ملف APK الخاص بالتطبيق *'}
                  </h3>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  فحص تلقائي للبنية والتوقيع
                </span>
              </div>

              <input
                ref={apkInputRef}
                type="file"
                accept=".apk,application/vnd.android.package-archive"
                className="hidden"
                onChange={handleApkSelect}
              />

              <button
                type="button"
                onClick={() => apkInputRef.current?.click()}
                disabled={apkUploading}
                className="w-full flex items-center justify-center gap-2 rounded-xl border border-dashed border-cyan-500/50 bg-cyan-500/5 hover:bg-cyan-500/10 px-4 py-4 text-sm font-semibold text-cyan-700 dark:text-cyan-300 transition cursor-pointer disabled:opacity-60"
              >
                {apkUploading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    جاري رفع وفحص ملف APK...
                  </>
                ) : (
                  <>
                    <Upload className="h-4 w-4" />
                    {apkFileName ? `تغيير ملف APK (${apkFileName})` : 'اختر ملف APK لرفعه وفحصه'}
                  </>
                )}
              </button>

              {apkError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{apkError}</span>
                </div>
              )}

              {apkInspection && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    <ShieldCheck className="h-4 w-4" />
                    <span>تم فحص ملف APK بنجاح</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">الحزمة</div>
                      <div className="font-mono text-slate-900 dark:text-white truncate mt-0.5" dir="ltr">
                        {apkInspection.packageName}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">الإصدار</div>
                      <div className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5" dir="ltr">
                        v{apkInspection.versionName} ({apkInspection.versionCode})
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">الحجم</div>
                      <div className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                        {formatBytesAr(apkInspection.fileSizeBytes)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">التوقيع الرقمي</div>
                      <div className="font-semibold text-emerald-700 dark:text-emerald-300 mt-0.5">
                        {apkInspection.signatureVerified ? 'موثّق' : 'غير موثّق'}
                      </div>
                    </div>
                  </div>
                  {apkInspection.signingCertSha256 && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate" dir="ltr">
                      SHA-256: {apkInspection.signingCertSha256}
                    </div>
                  )}

                  {isUpdate && targetApp && (
                    <div className="pt-2 border-t border-emerald-500/20 flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
                      <span className={compatPackageOk ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                        {compatPackageOk ? '✓' : '✗'} مطابقة اسم الحزمة
                      </span>
                      <span className={compatSigOk ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                        {compatSigOk ? '✓' : '✗'} مطابقة توقيع APK
                      </span>
                      <span className={compatVerOk ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                        {compatVerOk ? '✓' : '✗'} رقم الإصدار أحدث ({apkInspection.versionCode} &gt; {targetApp.versionCode})
                      </span>
                    </div>
                  )}

                  {apkInspection.warnings.length > 0 && (
                    <div className="text-xs text-amber-700 dark:text-amber-300 pt-1">
                      تنبيهات الفحص: {apkInspection.warnings.join(' · ')}
                    </div>
                  )}
                </div>
              )}
            </section>

            {isUpdate ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    اسم الإصدار الجديد
                  </label>
                  <input
                    type="text"
                    value={versionName}
                    onChange={(e) => setVersionName(e.target.value)}
                    placeholder={apkInspection?.versionName || 'مثال: 1.1.0'}
                    dir="ltr"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    وصف التعديلات الجديدة (ما الجديد في هذا الإصدار؟) *
                  </label>
                  <textarea
                    rows={4}
                    value={changelog}
                    onChange={(e) => setChangelog(e.target.value)}
                    placeholder="مثال: تحسين سرعة التطبيق وإصلاح مشكلة تسجيل الدخول وإضافة الوضع الداكن..."
                    required
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <>
                {/* App Details */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      اسم التطبيق *
                    </label>
                    <input
                      type="text"
                      required
                      value={appName}
                      onChange={(e) => setAppName(e.target.value)}
                      placeholder="مثال: قارئ القرآن الكريم"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      اسم المطور *
                    </label>
                    <input
                      type="text"
                      required
                      value={developerName}
                      onChange={(e) => setDeveloperName(e.target.value)}
                      placeholder="اسمك أو اسم الاستوديو"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      التصنيف *
                    </label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value as StoreAppCategory)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                    >
                      {STORE_CATEGORIES.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.labelAr}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      رقم الإصدار *
                    </label>
                    <input
                      type="text"
                      value={versionName}
                      onChange={(e) => setVersionName(e.target.value)}
                      placeholder={apkInspection?.versionName || '1.0.0'}
                      dir="ltr"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Icon Upload */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    أيقونة التطبيق *
                  </label>
                  <input
                    ref={iconInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleIconSelect}
                  />
                  <div className="flex items-center gap-4">
                    <div className="h-20 w-20 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 overflow-hidden flex items-center justify-center shrink-0">
                      {iconUrl ? (
                        <img
                          src={iconUrl}
                          alt="معاينة الأيقونة"
                          className="h-full w-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <ImagePlus className="h-7 w-7 text-slate-400" />
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => iconInputRef.current?.click()}
                        disabled={iconUploading}
                        className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-4 py-2 text-xs font-semibold text-slate-900 dark:text-white transition cursor-pointer disabled:opacity-60"
                      >
                        {iconUploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                        {iconUrl ? 'تغيير الأيقونة' : 'رفع أيقونة التطبيق'}
                      </button>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        يُنصح بصورة مربعة 512×512 (PNG أو JPG أو WebP)
                      </p>
                    </div>
                  </div>
                </div>

                {/* Screenshots Upload (>= 3) */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      صور من داخل التطبيق (3 صور على الأقل) *
                    </label>
                    <span
                      className={`text-xs font-semibold tabular-nums ${
                        screenshots.length >= 3
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {screenshots.length} / 3 كحد أدنى
                    </span>
                  </div>
                  <input
                    ref={screenshotInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={handleScreenshotsSelect}
                  />
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                    {screenshots.map((url, idx) => (
                      <div
                        key={`${url}-${idx}`}
                        className="group relative aspect-[9/16] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900"
                      >
                        <img
                          src={url}
                          alt={`لقطة شاشة ${idx + 1}`}
                          className="h-full w-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                        <button
                          type="button"
                          onClick={() => setScreenshots((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label="حذف الصورة"
                          className="absolute top-1.5 left-1.5 rounded-lg bg-slate-950/75 p-1.5 text-white hover:bg-rose-600 transition cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                    {screenshots.length < 8 && (
                      <button
                        type="button"
                        onClick={() => screenshotInputRef.current?.click()}
                        disabled={screenshotUploading}
                        className="aspect-[9/16] flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 hover:border-cyan-500 text-slate-500 dark:text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-400 transition cursor-pointer disabled:opacity-60"
                      >
                        {screenshotUploading ? (
                          <Loader2 className="h-5 w-5 animate-spin" />
                        ) : (
                          <>
                            <ImagePlus className="h-5 w-5" />
                            <span className="text-[11px] font-semibold">إضافة صور</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* Descriptions */}
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      وصف مختصر (يظهر في البطاقة)
                    </label>
                    <input
                      type="text"
                      maxLength={200}
                      value={shortDescription}
                      onChange={(e) => setShortDescription(e.target.value)}
                      placeholder="سطر واحد يلخّص فائدة التطبيق للمستخدمين"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      الوصف الكامل للتطبيق *
                    </label>
                    <textarea
                      rows={5}
                      required
                      value={fullDescription}
                      onChange={(e) => setFullDescription(e.target.value)}
                      placeholder="اشرح مميزات التطبيق وطريقة استخدامه وأهم ما يقدمه للمستخدمين..."
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                </div>
              </>
            )}

            {/* Submit Bar */}
            <div className="flex flex-wrap items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-300 dark:border-slate-700 px-5 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={
                  submitting ||
                  apkUploading ||
                  iconUploading ||
                  screenshotUploading ||
                  (isUpdate && Boolean(apkInspection) && (!compatPackageOk || !compatSigOk || !compatVerOk))
                }
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-6 py-2.5 text-sm font-bold text-white transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {isUpdate ? 'إرسال التحديث للمراجعة' : 'إرسال التطبيق للمراجعة'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
