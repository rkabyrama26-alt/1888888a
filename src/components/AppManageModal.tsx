import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  CheckCircle2,
  History,
  ImagePlus,
  Info,
  Loader2,
  Package,
  RefreshCw,
  Rocket,
  RotateCcw,
  Send,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AppAnalyticsEventType,
  AppAnalyticsSummary,
  AppProject,
  AppPushNotification,
  LanguageCode,
} from '../types/app-builder.ts';
import { apiRequest } from '../utils/api.ts';
import { uploadAppIconFile } from '../utils/media-upload.ts';

interface AppManageModalProps {
  isOpen: boolean;
  project: AppProject | null;
  lang: LanguageCode;
  initialTab?: 'analytics' | 'notifications' | 'ota' | 'icon';
  onClose: () => void;
  onProjectUpdated?: (updated: AppProject) => void;
  onOpenBuild?: () => void;
}

type ManageTab = 'analytics' | 'notifications' | 'ota' | 'icon';

async function prepareNotificationImageDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('BROWSER_DECODE_FAILED'));
      el.src = objectUrl;
    });
    const maxW = 960;
    const maxH = 540;
    const w = img.naturalWidth || 640;
    const h = img.naturalHeight || 360;
    const scale = Math.min(1, maxW / w, maxH / h);
    const outW = Math.max(1, Math.round(w * scale));
    const outH = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, outW, outH);
      return canvas.toDataURL('image/png');
    }
  } catch {
    // Fallback to raw data URL so the server converts any format (HEIC/TIFF/AVIF/SVG/etc.) automatically.
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) reject(new Error('تعذر قراءة ملف الصورة.'));
      else resolve(result);
    };
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
    reader.readAsDataURL(file);
  });
}

function eventLabel(type: AppAnalyticsEventType, isAr: boolean): string {
  const map: Record<AppAnalyticsEventType, { ar: string; en: string }> = {
    app_open: { ar: 'فتح التطبيق', en: 'App Open' },
    interaction: { ar: 'تفاعل داخل التطبيق', en: 'In-App Interaction' },
    notification_permission_granted: { ar: 'تم السماح بالإشعارات', en: 'Notifications Granted' },
    notification_permission_denied: { ar: 'رفض صلاحية الإشعارات', en: 'Notifications Denied' },
    notification_received: { ar: 'تم استلام إشعار', en: 'Notification Received' },
    ota_applied: { ar: 'تطبيق تحديث مباشر OTA', en: 'OTA Update Applied' },
    video_landscape_enter: { ar: 'تدوير أفقي للفيديو', en: 'Video Landscape Enter' },
    version_update_prompted: { ar: 'عرض نافذة تثبيت نسخة جديدة', en: 'New Version Prompted' },
  };
  return isAr ? map[type]?.ar || type : map[type]?.en || type;
}

export function AppManageModal({
  isOpen,
  project,
  lang,
  initialTab = 'analytics',
  onClose,
  onProjectUpdated,
  onOpenBuild,
}: AppManageModalProps) {
  const isAr = lang === 'ar';
  const [tab, setTab] = useState<ManageTab>(initialTab);
  const [analytics, setAnalytics] = useState<AppAnalyticsSummary | null>(null);
  const [notifications, setNotifications] = useState<AppPushNotification[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Push notification composer
  const [notifTitle, setNotifTitle] = useState('');
  const [notifBody, setNotifBody] = useState('');
  const [notifImageDataUrl, setNotifImageDataUrl] = useState<string | null>(null);
  const [sendingNotif, setSendingNotif] = useState(false);
  const [notifSuccess, setNotifSuccess] = useState<string | null>(null);
  const notifImgInputRef = useRef<HTMLInputElement | null>(null);

  // OTA publish
  const [publishingOta, setPublishingOta] = useState(false);
  const [otaNotice, setOtaNotice] = useState<string | null>(null);
  const [otaChangelog, setOtaChangelog] = useState('');
  const [otaForceUpdate, setOtaForceUpdate] = useState(false);
  const [otaOfficialUpdate, setOtaOfficialUpdate] = useState(false);
  const [otaSendUpdateNotif, setOtaSendUpdateNotif] = useState(true);
  const [otaNextVersionName, setOtaNextVersionName] = useState('');

  // Remote icon change
  const [stagedIcon, setStagedIcon] = useState<{ url: string; thumbUrl?: string; name: string } | null>(null);
  const [remoteIconLabel, setRemoteIconLabel] = useState('');
  const [uploadingIcon, setUploadingIcon] = useState(false);
  const [applyingIcon, setApplyingIcon] = useState(false);
  const [restoringIconKey, setRestoringIconKey] = useState<string | null>(null);
  const [iconNotice, setIconNotice] = useState<string | null>(null);
  const remoteIconInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTab(initialTab);
    setError(null);
    setNotifSuccess(null);
    setOtaNotice(null);
    setIconNotice(null);
    setStagedIcon(null);
    setRemoteIconLabel('');
  }, [isOpen, initialTab, project?.id]);

  const loadData = async (projId: number) => {
    setLoading(true);
    setError(null);
    try {
      const [aRes, nRes] = await Promise.all([
        apiRequest<{ analytics: AppAnalyticsSummary }>(`/api/projects/${projId}/analytics`, {
          requireAuth: true,
        }),
        apiRequest<{ notifications: AppPushNotification[] }>(`/api/projects/${projId}/notifications`, {
          requireAuth: true,
        }),
      ]);
      setAnalytics(aRes.analytics);
      setNotifications(nRes.notifications);
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذر جلب البيانات.' : 'Failed to load data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && project) {
      void loadData(project.id);
    }
  }, [isOpen, project?.id]);

  if (!isOpen || !project) return null;

  const handlePickNotifImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await prepareNotificationImageDataUrl(file);
      setNotifImageDataUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذر قراءة الصورة.' : 'Image load failed.');
    }
  };

  const handleSendNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!notifTitle.trim() || !notifBody.trim()) return;
    setSendingNotif(true);
    setError(null);
    setNotifSuccess(null);
    try {
      const res = await apiRequest<{ notification: AppPushNotification }>(
        `/api/projects/${project.id}/notifications`,
        {
          method: 'POST',
          requireAuth: true,
          body: JSON.stringify({
            title: notifTitle.trim(),
            body: notifBody.trim(),
            ...(notifImageDataUrl ? { imageDataUrl: notifImageDataUrl } : {}),
          }),
        },
      );
      setNotifications((prev) => [res.notification, ...prev]);
      setNotifTitle('');
      setNotifBody('');
      setNotifImageDataUrl(null);
      setNotifSuccess(
        isAr
          ? `تم إرسال الإشعار الفوري بنجاح (${res.notification.sentCount} جهاز/جلسة متصلة).`
          : `Push notification sent (${res.notification.sentCount} connected devices/sessions).`,
      );
      void loadData(project.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذر إرسال الإشعار.' : 'Push failed.');
    } finally {
      setSendingNotif(false);
    }
  };

  const handlePublishOta = async () => {
    setPublishingOta(true);
    setError(null);
    setOtaNotice(null);
    try {
      const res = await apiRequest<{
        project: AppProject;
        otaVersion: number;
        otaTimestampMs?: number;
        versionCode?: number;
        versionName?: string;
        identityChanged?: boolean;
        autoNotificationSent?: boolean;
        deliveryLog?: { targetedDevices: number; skippedUpToDate: number; forceUpdate: boolean };
      }>(`/api/projects/${project.id}/publish-ota`, {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          changelog: otaChangelog.trim() || undefined,
          forceUpdate: otaForceUpdate,
          isOfficialUpdate: otaOfficialUpdate || otaForceUpdate,
          sendUpdateNotification: (otaOfficialUpdate || otaForceUpdate) && otaSendUpdateNotif,
          ...(otaNextVersionName.trim() ? { nextVersionName: otaNextVersionName.trim() } : {}),
        }),
      });
      onProjectUpdated?.(res.project);
      const targeted = res.deliveryLog?.targetedDevices ?? 0;
      const skipped = res.deliveryLog?.skippedUpToDate ?? 0;
      setOtaChangelog('');
      setOtaForceUpdate(false);
      setOtaOfficialUpdate(false);
      setOtaNextVersionName('');
      const notifMsg = res.autoNotificationSent
        ? isAr
          ? ' · تم إرسال إشعار التحديث تلقائياً'
          : ' · Update push sent'
        : '';
      setOtaNotice(
        isAr
          ? `تم نشر OTA v${res.otaVersion} بنجاح (مستهدف: ${targeted} جهاز · مُحدّث مسبقاً: ${skipped}${notifMsg}).`
          : `Published OTA v${res.otaVersion} (targeted: ${targeted}, already up to date: ${skipped}${notifMsg}).`,
      );
      void loadData(project.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذر نشر التحديث المباشر.' : 'OTA publish failed.');
    } finally {
      setPublishingOta(false);
    }
  };

  const handlePickRemoteIcon = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingIcon(true);
    setError(null);
    setIconNotice(null);
    try {
      const uploaded = await uploadAppIconFile(file, project.id);
      setStagedIcon({
        url: uploaded.url,
        thumbUrl: uploaded.webpUrl || uploaded.thumbUrl,
        name: file.name,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر رفع الصورة ومعالجتها كأيقونة أندرويد.'
            : 'Failed to upload and process icon image.',
      );
    } finally {
      setUploadingIcon(false);
    }
  };

  const handleApplyRemoteIcon = async () => {
    if (!stagedIcon) return;
    setApplyingIcon(true);
    setError(null);
    setIconNotice(null);
    try {
      const res = await apiRequest<{
        project: AppProject;
        remoteIconVersion: number;
        remoteIconUrl: string;
        targetedDevices: number;
      }>(`/api/projects/${project.id}/remote-icon`, {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          iconUrl: stagedIcon.url,
          iconThumbUrl: stagedIcon.thumbUrl,
          ...(remoteIconLabel.trim() ? { label: remoteIconLabel.trim() } : {}),
        }),
      });
      onProjectUpdated?.(res.project);
      setStagedIcon(null);
      setRemoteIconLabel('');
      setIconNotice(
        isAr
          ? `تم تحديث أيقونة التطبيق عن بُعد (الإصدار v${res.remoteIconVersion}) وإرسالها مباشرة إلى ${res.targetedDevices} جهاز متصل بدون الحاجة لبناء APK جديد.`
          : `Remote icon updated (v${res.remoteIconVersion}) and pushed live to ${res.targetedDevices} connected devices without rebuilding the APK.`,
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر تطبيق الأيقونة الجديدة عن بُعد.'
            : 'Failed to apply remote icon.',
      );
    } finally {
      setApplyingIcon(false);
    }
  };

  const handleRestoreRemoteIcon = async (payload: { target?: 'original' | 'previous'; version?: number }, key: string) => {
    setRestoringIconKey(key);
    setError(null);
    setIconNotice(null);
    try {
      const res = await apiRequest<{
        project: AppProject;
        remoteIconVersion: number;
        remoteIconUrl: string;
        targetedDevices: number;
      }>(`/api/projects/${project.id}/remote-icon/restore`, {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify(payload),
      });
      onProjectUpdated?.(res.project);
      setStagedIcon(null);
      setIconNotice(
        isAr
          ? `تمت استعادة الأيقونة بنجاح (الإصدار v${res.remoteIconVersion}) وبث التحديث مباشرة إلى ${res.targetedDevices} جهاز متصل.`
          : `Icon restored (v${res.remoteIconVersion}) and pushed live to ${res.targetedDevices} connected devices.`,
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر استعادة الأيقونة السابقة.'
            : 'Failed to restore previous icon.',
      );
    } finally {
      setRestoringIconKey(null);
    }
  };

  const activeIconUrl = project.appConfig?.remoteIconUrl || project.appConfig?.appIcon || '';
  const activeIconVersion = Math.max(1, project.appConfig?.remoteIconVersion || 1);
  const originalIconUrl = project.appConfig?.originalAppIcon || '';
  const iconHistory = Array.isArray(project.appConfig?.remoteIconHistory)
    ? project.appConfig.remoteIconHistory
    : [];
  const canRestoreOriginal = Boolean(originalIconUrl && originalIconUrl !== activeIconUrl);

  const maxDailyTotal = Math.max(
    1,
    ...(analytics?.dailySeries.map((d) => d.opens + d.interactions) || [1]),
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-manage-modal-title"
    >
      <div className="w-full max-w-3xl max-h-[92dvh] flex flex-col rounded-2xl bg-white dark:bg-[#111723] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {activeIconUrl ? (
              <img
                src={activeIconUrl}
                alt={project.name}
                className="w-10 h-10 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                <Activity className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <h2
                id="app-manage-modal-title"
                className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate"
              >
                {project.name}
              </h2>
              <p dir="ltr" className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {project.packageName} · OTA v{project.appConfig?.otaVersion || 1} · ID v{project.appConfig?.identityVersion || 1}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadData(project.id)}
              title={isAr ? 'تحديث الإحصائيات' : 'Refresh'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={isAr ? 'إغلاق' : 'Close'}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 sm:px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto shrink-0 bg-slate-50 dark:bg-[#0B0F17]">
          {[
            { id: 'analytics' as const, icon: BarChart3, label: isAr ? 'إحصائيات حقيقية' : 'Real Analytics' },
            { id: 'notifications' as const, icon: Bell, label: isAr ? 'الإشعارات الفورية' : 'Push Notifications' },
            { id: 'ota' as const, icon: Rocket, label: isAr ? 'التحديثات المباشرة' : 'Live OTA & Version' },
            { id: 'icon' as const, icon: ImagePlus, label: isAr ? 'تغيير الأيقونة' : 'Change Icon' },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                data-testid={`manage-tab-${item.id}`}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-bold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
              {error}
            </div>
          )}

          {/* TAB 1: REAL ANALYTICS */}
          {tab === 'analytics' && (
            <div className="space-y-5">
              {loading && !analytics ? (
                <div className="py-12 flex items-center justify-center text-slate-500 gap-2 text-sm">
                  <Loader2 className="w-5 h-5 animate-spin text-emerald-500" />
                  <span>{isAr ? 'جاري قراءة السجلات الفعلية...' : 'Loading live analytics...'}</span>
                </div>
              ) : analytics ? (
                <>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isAr
                      ? `الإحصائيات الرسمية تُحسب من أجهزة المستخدمين الفعلية فقط (تم استبعاد ${analytics.previewEventsCount || 0} حدث معاينة تجريبية).`
                      : `Official metrics count real installed devices only (${analytics.previewEventsCount || 0} preview events excluded).`}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      {
                        label: isAr ? 'الأجهزة المثبّتة' : 'Installed Devices',
                        value: analytics.totalInstalls,
                      },
                      {
                        label: isAr ? 'نشط خلال 24 ساعة' : 'Active (24h)',
                        value: analytics.activeDevices24h,
                      },
                      {
                        label: isAr ? 'تفعيل الإشعارات' : 'Push Opt-In',
                        value: `${analytics.notificationOptInRate}%`,
                      },
                      {
                        label: isAr ? 'مرات الفتح الفعلية' : 'Total Opens',
                        value: analytics.totalOpens,
                      },
                      {
                        label: isAr ? 'تفاعلات المستخدمين' : 'Interactions',
                        value: analytics.totalInteractions,
                      },
                      {
                        label: isAr ? 'إشعارات مُسلّمة' : 'Push Delivered',
                        value: analytics.totalNotificationsDelivered,
                      },
                      {
                        label: isAr ? 'تحديثات OTA مطبّقة' : 'OTA Applied',
                        value: analytics.totalOtaUpdatesApplied,
                      },
                      {
                        label: isAr ? 'تدوير الفيديو الأفقي' : 'Video Rotations',
                        value: analytics.totalVideoRotations,
                      },
                    ].map((stat) => (
                      <div
                        key={stat.label}
                        className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]"
                      >
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">{stat.label}</p>
                        <p className="text-xl font-extrabold text-slate-900 dark:text-white mt-1 tabular-nums">
                          {stat.value}
                        </p>
                      </div>
                    ))}
                  </div>

                  {/* 7-Day Activity Bar Chart */}
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        {isAr ? 'النشاط اليومي الحقيقي (آخر 7 أيام)' : 'Real Daily Activity (Last 7 Days)'}
                      </span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {isAr ? 'الفتح + التفاعلات' : 'Opens + Interactions'}
                      </span>
                    </div>
                    <div className="grid grid-cols-7 gap-2 items-end h-28 pt-2">
                      {analytics.dailySeries.map((day) => {
                        const total = day.opens + day.interactions;
                        const pct = Math.max(4, Math.round((total / maxDailyTotal) * 100));
                        return (
                          <div key={day.date} className="flex flex-col items-center gap-1 h-full justify-end">
                            <span className="text-[10px] font-mono text-slate-500 tabular-nums">{total}</span>
                            <div className="w-full max-w-[32px] flex-1 flex items-end">
                              <div
                                className={`w-full rounded-t-md transition-all ${
                                  total > 0 ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-800'
                                }`}
                                style={{ height: `${total > 0 ? pct : 8}%` }}
                              />
                            </div>
                            <span dir="ltr" className="text-[10px] font-mono text-slate-400 tabular-nums">
                              {day.date.slice(5)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Recent Live Events */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      {isAr ? 'آخر الأحداث الفعلية المسجلة' : 'Recent Recorded Events'}
                    </h3>
                    {analytics.recentEvents.length === 0 ? (
                      <div className="p-6 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500">
                        {isAr
                          ? 'لم تصل أحداث من أجهزة مثبتة بعد. افتح المعاينة أو ثبّت الـ APK لتسجيل الفتح والتفاعل.'
                          : 'No device events yet. Interact with the live preview or installed APK to record events.'}
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                        {analytics.recentEvents.slice(0, 12).map((ev) => (
                          <div
                            key={ev.id}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs bg-white dark:bg-[#0B0F17]"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                                {eventLabel(ev.eventType, isAr)}
                              </p>
                              <p dir="ltr" className="text-[11px] font-mono text-slate-400 truncate">
                                {ev.deviceId}
                              </p>
                            </div>
                            <span dir="ltr" className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
                              {new Date(ev.createdAt).toLocaleTimeString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          )}

          {/* TAB 2: PUSH NOTIFICATIONS */}
          {tab === 'notifications' && (
            <div className="space-y-6">
              <form
                onSubmit={(e) => void handleSendNotification(e)}
                className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {isAr ? 'إرسال إشعار فوري الآن لجميع المستخدمين' : 'Send Instant Push Notification'}
                  </h3>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {analytics
                      ? isAr
                        ? `${analytics.notificationsEnabledDevices} جهاز مفعّل`
                        : `${analytics.notificationsEnabledDevices} opted-in`
                      : ''}
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    {isAr ? 'عنوان الإشعار' : 'Notification Title'}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={notifTitle}
                    onChange={(e) => setNotifTitle(e.target.value)}
                    placeholder={isAr ? 'مثال: عرض جديد أو تحديث مهم!' : 'e.g. New feature or announcement!'}
                    data-testid="push-title-input"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    {isAr ? 'نص الإشعار' : 'Notification Body'}
                  </label>
                  <textarea
                    rows={3}
                    required
                    maxLength={1000}
                    value={notifBody}
                    onChange={(e) => setNotifBody(e.target.value)}
                    placeholder={isAr ? 'اكتب محتوى الرسالة التي ستظهر في شريط إشعارات الهاتف...' : 'Write the alert message...'}
                    data-testid="push-body-input"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723] resize-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <input
                      ref={notifImgInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => void handlePickNotifImage(e)}
                    />
                    <button
                      type="button"
                      onClick={() => notifImgInputRef.current?.click()}
                      data-testid="push-upload-image-btn"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723] hover:border-emerald-500 text-xs font-semibold transition-colors"
                    >
                      <ImagePlus className="w-4 h-4 text-emerald-500" />
                      <span>
                        {notifImageDataUrl
                          ? isAr ? 'تغيير صورة الإشعار' : 'Change Image'
                          : isAr ? 'إرفاق صورة من الهاتف/الحاسوب' : 'Attach Image'}
                      </span>
                    </button>
                    {notifImageDataUrl && (
                      <div className="flex items-center gap-2">
                        <img
                          src={notifImageDataUrl}
                          alt="Preview"
                          className="w-10 h-10 rounded-lg object-cover border border-slate-300 dark:border-slate-700"
                        />
                        <button
                          type="button"
                          onClick={() => setNotifImageDataUrl(null)}
                          className="p-1.5 rounded-lg text-red-500 hover:bg-red-500/10"
                          aria-label={isAr ? 'حذف الصورة' : 'Remove image'}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={sendingNotif || !notifTitle.trim() || !notifBody.trim()}
                    data-testid="push-send-btn"
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold transition-colors"
                  >
                    {sendingNotif ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    <span>{isAr ? 'إرسال الإشعار فوراً' : 'Send Push Now'}</span>
                  </button>
                </div>

                {notifSuccess && (
                  <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">{notifSuccess}</p>
                )}
              </form>

              <div className="space-y-2.5">
                <h4 className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  {isAr ? 'سجل الإشعارات المرسلة' : 'Sent Notifications History'}
                </h4>
                {notifications.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    {isAr ? 'لم يتم إرسال أي إشعارات لهذا التطبيق بعد.' : 'No notifications sent yet.'}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {notifications.map((n) => (
                      <div
                        key={n.id}
                        className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] flex items-start justify-between gap-3"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          {n.imageUrl ? (
                            <img
                              src={n.imageUrl}
                              alt={n.title}
                              className="w-14 h-14 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-emerald-500/12 text-emerald-500 flex items-center justify-center shrink-0">
                              <Bell className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{n.title}</p>
                            <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">{n.body}</p>
                          </div>
                        </div>
                        <div className="text-end shrink-0 space-y-0.5">
                          <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 tabular-nums block">
                            {n.sentCount} {isAr ? 'استلام' : 'sent'}
                          </span>
                          <span dir="ltr" className="text-[10px] font-mono text-slate-400 block tabular-nums">
                            {new Date(n.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: LIVE OTA & VERSION UPDATE */}
          {tab === 'ota' && (
            <div className="space-y-4">
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      {isAr ? 'التحديثات المباشرة عبر الهواء (OTA)' : 'Live Over-The-Air (OTA) Updates'}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      {isAr
                        ? 'ينشر تغييرات الكود والمحتوى والإعدادات مباشرة للأجهزة المفتوحة دون إعادة تشغيل يدوي.'
                        : 'Pushes code, content, and status bar/orientation settings live to active apps without manual reload.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handlePublishOta()}
                    disabled={publishingOta}
                    data-testid="manage-publish-ota-btn"
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold shrink-0 transition-colors"
                  >
                    {publishingOta ? <Loader2 className="w-4 h-4 animate-spin" /> : <Rocket className="w-4 h-4" />}
                    <span>{isAr ? 'نشر تحديث مباشر الآن' : 'Publish OTA Now'}</span>
                  </button>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      {isAr ? 'ملاحظات التحديث (Changelog - اختياري)' : 'Update Changelog (Optional)'}
                    </label>
                    <input
                      type="text"
                      maxLength={300}
                      value={otaChangelog}
                      onChange={(e) => setOtaChangelog(e.target.value)}
                      placeholder={isAr ? 'مثال: تحسين سرعة القوائم وإصلاح عرض الصوت' : 'e.g. Faster lists and audio playback fix'}
                      data-testid="manage-ota-changelog"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723]"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={otaOfficialUpdate}
                      onChange={(e) => setOtaOfficialUpdate(e.target.checked)}
                      data-testid="manage-ota-official-update"
                      className="rounded accent-emerald-500"
                    />
                    <span>
                      {isAr
                        ? 'إصدار رسمي جديد (ترقية Version Code وإظهار شاشة التحديث)'
                        : 'Official version release (bumps Version Code & prompts update screen)'}
                    </span>
                  </label>
                  {(otaOfficialUpdate || otaForceUpdate) && (
                    <div className="ps-6 space-y-2">
                      <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={otaSendUpdateNotif}
                          onChange={(e) => setOtaSendUpdateNotif(e.target.checked)}
                          data-testid="manage-ota-send-update-notif"
                          className="rounded accent-emerald-500"
                        />
                        <span>
                          {isAr
                            ? 'إرسال إشعار تحديث تلقائي لجميع المستخدمين (مرة واحدة لكل إصدار)'
                            : 'Auto-send update push notification once for this version'}
                        </span>
                      </label>
                      <input
                        type="text"
                        maxLength={24}
                        value={otaNextVersionName}
                        onChange={(e) => setOtaNextVersionName(e.target.value)}
                        placeholder={isAr ? `اسم الإصدار الجديد (اختياري، الحالي ${project.versionName})` : `New version name (optional, current ${project.versionName})`}
                        className="w-full max-w-xs px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723]"
                      />
                    </div>
                  )}
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={otaForceUpdate}
                      onChange={(e) => setOtaForceUpdate(e.target.checked)}
                      data-testid="manage-ota-force-update"
                      className="rounded accent-amber-500"
                    />
                    <span>
                      {isAr
                        ? 'تحديث أمني إلزامي (يتجاوز الانتظار ويطلب التحديث من جميع الأجهزة)'
                        : 'Security Force Update (mandatory, notifies all devices immediately)'}
                    </span>
                  </label>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <span className="text-[11px] text-slate-500 block">{isAr ? 'إصدار OTA الحالي' : 'OTA Version'}</span>
                    <span className="text-base font-extrabold font-mono text-slate-900 dark:text-white tabular-nums">
                      v{project.appConfig?.otaVersion || 1}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">{isAr ? 'إصدار الهوية' : 'Identity Version'}</span>
                    <span className="text-base font-extrabold font-mono text-slate-900 dark:text-white tabular-nums">
                      v{project.appConfig?.identityVersion || 1}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">{isAr ? 'العمل بدون نت' : 'Offline Mode'}</span>
                    <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      {project.appConfig?.offlineModeEnabled ? (isAr ? 'مفعّل' : 'Enabled') : isAr ? 'متوقف' : 'Off'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">{isAr ? 'آخر نشر مباشر' : 'Last OTA Push'}</span>
                    <span dir="ltr" className="text-[11px] font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                      {project.appConfig?.lastOtaPublishedAt
                        ? new Date(project.appConfig.lastOtaPublishedAt).toLocaleString()
                        : '—'}
                    </span>
                  </div>
                </div>

                {project.appConfig?.otaLastDeliveryLog && (
                  <div className="p-3 rounded-lg bg-white dark:bg-[#111723] border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {isAr
                        ? `آخر إرسال: ${project.appConfig.otaLastDeliveryLog.targetedDevices} مستهدف · ${project.appConfig.otaLastDeliveryLog.skippedUpToDate} محدّث مسبقاً`
                        : `Last delivery: ${project.appConfig.otaLastDeliveryLog.targetedDevices} targeted · ${project.appConfig.otaLastDeliveryLog.skippedUpToDate} up to date`}
                    </span>
                    <span dir="ltr" className="font-mono text-slate-400 tabular-nums">
                      ts: {project.appConfig.otaTimestampMs || '—'}
                    </span>
                  </div>
                )}

                {otaNotice && (
                  <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">{otaNotice}</p>
                )}
              </div>

              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <Smartphone className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                      {isAr ? 'تحديث الاسم أو الأيقونة الأساسية (APK جديد)' : 'App Name & Base Icon (New APK)'}
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {isAr
                        ? 'لتغيير الأيقونة عن بُعد بدون إعادة بناء APK استخدم تبويب «تغيير الأيقونة». أما عند تعديل اسم التطبيق أو رغبتك في تحديث الأيقونة المدمجة داخل ملف الـ APK فتظهر للمستخدمين نافذة "تثبيت نسخة جديدة".'
                        : 'Use the "Change Icon" tab to update the icon remotely without rebuilding. Rebuilding the APK updates the app name or built-in launcher resource and prompts users to install.'}
                    </p>
                  </div>
                </div>
                {onOpenBuild && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenBuild();
                    }}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-xs font-bold shrink-0 transition-colors"
                  >
                    <Package className="w-4 h-4 text-emerald-500" />
                    <span>{isAr ? 'بناء APK محدث' : 'Build Updated APK'}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: REMOTE APP ICON CHANGE */}
          {tab === 'icon' && (
            <div className="space-y-4">
              {iconNotice && (
                <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-500" />
                  <span>{iconNotice}</span>
                </div>
              )}

              {/* Current Active Icon + Upload */}
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    {activeIconUrl ? (
                      <img
                        src={activeIconUrl}
                        alt={project.name}
                        className="w-16 h-16 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] shrink-0 shadow-sm"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-2xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0 border border-emerald-500/20">
                        <ImagePlus className="w-7 h-7" />
                      </div>
                    )}
                    <div className="min-w-0 space-y-1">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        {isAr ? 'تغيير أيقونة التطبيق عن بُعد' : 'Remote App Icon Change'}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {isAr
                          ? `الأيقونة النشطة حالياً · الإصدار v${activeIconVersion}`
                          : `Active icon · Version v${activeIconVersion}`}
                      </p>
                      {project.appConfig?.remoteIconUpdatedAt && (
                        <p dir="ltr" className="text-[11px] font-mono text-slate-400 tabular-nums">
                          {new Date(project.appConfig.remoteIconUpdatedAt).toLocaleString()}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      ref={remoteIconInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => void handlePickRemoteIcon(e)}
                    />
                    <button
                      type="button"
                      onClick={() => remoteIconInputRef.current?.click()}
                      disabled={uploadingIcon || applyingIcon}
                      data-testid="remote-icon-upload-btn"
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold transition-colors"
                    >
                      {uploadingIcon ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Upload className="w-4 h-4" />
                      )}
                      <span>
                        {uploadingIcon
                          ? isAr
                            ? 'جاري معالجة الصورة...'
                            : 'Processing...'
                          : isAr
                            ? 'رفع صورة جديدة'
                            : 'Upload New Icon'}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Live Preview Before Applying */}
                {stagedIcon && (
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        {isAr ? 'معاينة الأيقونة قبل الاعتماد' : 'Live Preview Before Applying'}
                      </h4>
                      <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                        {isAr ? 'تم التحقق والتجهيز لأندرويد' : 'Validated for Android'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] flex items-center justify-around gap-3">
                        <div className="flex flex-col items-center gap-1.5">
                          {activeIconUrl ? (
                            <img
                              src={activeIconUrl}
                              alt="Current"
                              className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700 opacity-75"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-xl bg-slate-200 dark:bg-slate-800" />
                          )}
                          <span className="text-[10px] text-slate-500">
                            {isAr ? 'الحالية' : 'Current'}
                          </span>
                        </div>
                        <span className="text-slate-400 text-sm font-bold">{isAr ? '←' : '→'}</span>
                        <div className="flex flex-col items-center gap-1.5">
                          <img
                            src={stagedIcon.url}
                            alt="New Square"
                            className="w-14 h-14 rounded-2xl object-cover border-2 border-emerald-500 shadow-md"
                          />
                          <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                            {isAr ? 'مربّعة' : 'Squircle'}
                          </span>
                        </div>
                        <div className="flex flex-col items-center gap-1.5">
                          <img
                            src={stagedIcon.url}
                            alt="New Circle"
                            className="w-14 h-14 rounded-full object-cover border-2 border-emerald-500 shadow-md"
                          />
                          <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                            {isAr ? 'دائرية' : 'Circle'}
                          </span>
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] flex flex-col justify-center gap-2">
                        <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          {isAr ? 'معاينة شريط التطبيق / الإشعارات' : 'App Switcher / Notification Preview'}
                        </label>
                        <div className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                          <img
                            src={stagedIcon.url}
                            alt="Banner Preview"
                            className="w-8 h-8 rounded-lg object-cover shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {project.name}
                            </p>
                            <p className="text-[10px] text-slate-500 truncate">{stagedIcon.name}</p>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                      <input
                        type="text"
                        maxLength={60}
                        value={remoteIconLabel}
                        onChange={(e) => setRemoteIconLabel(e.target.value)}
                        placeholder={
                          isAr ? 'اسم أو وصف لهذه النسخة (اختياري، مثل: أيقونة رمضان)' : 'Optional label (e.g. Holiday icon)'
                        }
                        className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723]"
                      />
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setStagedIcon(null);
                            setRemoteIconLabel('');
                          }}
                          disabled={applyingIcon}
                          className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          {isAr ? 'إلغاء' : 'Cancel'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleApplyRemoteIcon()}
                          disabled={applyingIcon}
                          data-testid="remote-icon-apply-btn"
                          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold transition-colors"
                        >
                          {applyingIcon ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {isAr ? 'اعتماد وتطبيق الأيقونة عن بُعد' : 'Confirm & Push Icon Live'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Restore Original / Previous Icons */}
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-emerald-500" />
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                      {isAr ? 'استعادة الأيقونة القديمة' : 'Restore Previous Icon'}
                    </h4>
                  </div>
                  {canRestoreOriginal && (
                    <button
                      type="button"
                      onClick={() => void handleRestoreRemoteIcon({ target: 'original' }, 'original')}
                      disabled={restoringIconKey !== null}
                      data-testid="remote-icon-restore-original-btn"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-60 text-emerald-700 dark:text-emerald-300 text-xs font-bold transition-colors"
                    >
                      {restoringIconKey === 'original' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      <span>{isAr ? 'استعادة الأيقونة الأصلية' : 'Restore Original Icon'}</span>
                    </button>
                  )}
                </div>

                {iconHistory.length === 0 && !canRestoreOriginal ? (
                  <p className="text-xs text-slate-500 py-2">
                    {isAr
                      ? 'لا توجد أيقونات سابقة محفوظة بعد. عند تغيير الأيقونة سيتم حفظ النسخة القديمة هنا تلقائياً للاستعادة في أي وقت.'
                      : 'No previous icons saved yet. Past icons are automatically archived here when you change the icon.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {iconHistory.map((item) => {
                      const rowKey = `v-${item.version}`;
                      return (
                        <div
                          key={`${item.version}-${item.url}`}
                          className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#111723] flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <img
                              src={item.thumbUrl || item.url}
                              alt={`v${item.version}`}
                              className="w-11 h-11 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                {item.label || (isAr ? `الإصدار v${item.version}` : `Version v${item.version}`)}
                              </p>
                              <p dir="ltr" className="text-[10px] font-mono text-slate-400 tabular-nums truncate">
                                v{item.version} · {new Date(item.updatedAt).toLocaleDateString()}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleRestoreRemoteIcon({ version: item.version }, rowKey)}
                            disabled={restoringIconKey !== null}
                            data-testid={`remote-icon-restore-v${item.version}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-emerald-500 disabled:opacity-60 text-[11px] font-bold text-slate-700 dark:text-slate-200 shrink-0 transition-colors"
                          >
                            {restoringIconKey === rowKey ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <RotateCcw className="w-3 h-3" />
                            )}
                            <span>{isAr ? 'استعادة' : 'Restore'}</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Honest Android OS Technical Notice */}
              <div className="p-4 rounded-xl border border-amber-500/25 bg-amber-500/5 text-xs text-slate-700 dark:text-slate-300 flex items-start gap-2.5 leading-relaxed">
                <Info className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {isAr ? 'كيف يعمل التحديث على نظام أندرويد؟' : 'How Remote Icon Works on Android'}
                  </p>
                  <p>
                    {isAr
                      ? 'يتم تحديث الأيقونة تلقائياً وفوراً داخل مبدّل التطبيقات، والإشعارات، ومشغّل الوسائط، وداخل التطبيق دون الحاجة لإصدار APK جديد. أما أيقونة الشاشة الرئيسية فيستخدم أندرويد نظام الاختصار المثبّت (ShortcutManager): يتطلب موافقة النظام لمرة واحدة فقط ثم تتغير الأيقونة تلقائياً بعد ذلك. ملاحظة: التطبيقات التي بُنيت قبل إضافة هذه الميزة تحتاج إعادة بناء لمرة واحدة فقط لاستلام دعم تغيير الأيقونة عن بُعد.'
                      : 'Icons update silently inside Recents, notifications, media controls, and the in-app bridge without rebuilding the APK. For the home-screen launcher icon, Android uses ShortcutManager: a one-time system confirmation pins the dynamic shortcut, after which future changes update automatically. Apps built before this feature need one APK rebuild to receive the new runtime.'}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
