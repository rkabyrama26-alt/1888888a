import { useEffect, useRef, useState } from 'react';
import {
  AlarmClock,
  ArrowLeft,
  ArrowRight,
  Bell,
  Clock,
  EyeOff,
  Film,
  Globe,
  ImagePlus,
  Loader2,
  Moon,
  Music,
  RotateCw,
  Smartphone,
  Sun,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { UI_COPY } from '../i18n/translations.ts';
import type {
  LanguageCode,
  LinkOpenMode,
  OrientationMode,
  ProjectStack,
  SplashFrequency,
  StatusBarMode,
  ToolchainCapabilities,
  VideoScaleMode,
} from '../types/app-builder.ts';
import { getStackBuildCapability } from '../utils/builder-logic.ts';
import { convertImageFileToAppIcon } from '../utils/icon-helper.ts';
import { uploadAppIconFile, validateSplashFile } from '../utils/media-upload.ts';
import { AdvancedAppServicesCard } from './AdvancedAppServicesCard.tsx';
import { StackBadgeIcon } from './StackIcons.tsx';

interface CreateProjectPageProps {
  lang: LanguageCode;
  themeMode: 'dark' | 'light';
  busyStack: ProjectStack | null;
  error: string | null;
  onToggleTheme: () => void;
  onToggleLang: () => void;
  onBack: () => void;
  onOpenUrlToApp?: () => void;
  onCreateWithStack: (params: {
    stack: ProjectStack;
    name: string;
    packageName: string;
    appIcon?: string;
    appIconThumb?: string;
    fullscreen?: boolean;
    statusBarMode?: StatusBarMode;
    orientationMode?: OrientationMode;
    autoRotateOnVideo?: boolean;
    videoScaleMode?: VideoScaleMode;
    notificationPromptEnabled?: boolean;
    autoNotificationsEnabled?: boolean;
    hideScrollbar?: boolean;
    offlineModeEnabled?: boolean;
    splashEnabled?: boolean;
    splashFrequency?: SplashFrequency;
    splashPendingFile?: File;
    splashMediaType?: 'image' | 'video';
    splashDurationSec?: number;
    mediaControlsEnabled?: boolean;
    screenshotProtectionEnabled?: boolean;
    screenshotProtectedPages?: string;
    fileSharingEnabled?: boolean;
    linkHandlingEnabled?: boolean;
    linkOpenMode?: LinkOpenMode;
    downloadManagerEnabled?: boolean;
  }) => void;
}

const STACK_CARDS: Array<{
  id: ProjectStack;
  name: string;
  subtitle: string;
  descAr: string;
  descEn: string;
}> = [
  {
    id: 'java',
    name: 'Java',
    subtitle: 'OpenJDK 17 · SDK 34',
    descAr: 'تطبيق Android بلغة Java',
    descEn: 'Native Android Java app',
  },
  {
    id: 'kotlin',
    name: 'Kotlin',
    subtitle: 'Kotlin 1.9 · Gradle 8.7',
    descAr: 'تطبيق Android بلغة Kotlin',
    descEn: 'Native Android Kotlin app',
  },
  {
    id: 'flutter',
    name: 'Flutter',
    subtitle: 'Dart 3 · Material 3',
    descAr: 'تطبيق Dart و Flutter',
    descEn: 'Dart & Flutter app',
  },
  {
    id: 'web',
    name: 'HTML / CSS / JavaScript',
    subtitle: 'WebView · Live OTA APK',
    descAr: 'تطبيق ويب مع تحديثات OTA مباشرة',
    descEn: 'Mobile WebView app with OTA',
  },
];

export function CreateProjectPage({
  lang,
  themeMode,
  busyStack,
  error,
  onToggleTheme,
  onToggleLang,
  onBack,
  onOpenUrlToApp,
  onCreateWithStack,
}: CreateProjectPageProps) {
  const isAr = lang === 'ar';
  const t = UI_COPY[lang];

  const [appName, setAppName] = useState('');
  const [packageName, setPackageName] = useState(
    () => `com.appbuilder.app${Math.floor(100 + Math.random() * 899)}`,
  );
  const [appIcon, setAppIcon] = useState<string | undefined>(undefined);
  const [appIconThumb, setAppIconThumb] = useState<string | undefined>(undefined);
  const [statusBarMode, setStatusBarMode] = useState<StatusBarMode>('default');
  const [orientationMode, setOrientationMode] = useState<OrientationMode>('portrait');
  const [autoRotateOnVideo, setAutoRotateOnVideo] = useState(true);
  const [videoScaleMode, setVideoScaleMode] = useState<VideoScaleMode>('fit');
  const [notificationPromptEnabled, setNotificationPromptEnabled] = useState(true);
  const [autoNotificationsEnabled, setAutoNotificationsEnabled] = useState(false);
  const [hideScrollbar, setHideScrollbar] = useState(true);
  const [mediaControlsEnabled, setMediaControlsEnabled] = useState(true);
  const [offlineModeEnabled, setOfflineModeEnabled] = useState(false);
  const [screenshotProtectionEnabled, setScreenshotProtectionEnabled] = useState(false);
  const [screenshotProtectedPages, setScreenshotProtectedPages] = useState('');
  const [fileSharingEnabled, setFileSharingEnabled] = useState(false);
  const [linkHandlingEnabled, setLinkHandlingEnabled] = useState(false);
  const [linkOpenMode, setLinkOpenMode] = useState<LinkOpenMode>('in_app');
  const [downloadManagerEnabled, setDownloadManagerEnabled] = useState(false);
  const [splashEnabled, setSplashEnabled] = useState(false);
  const [splashFrequency, setSplashFrequency] = useState<SplashFrequency>('always');
  const [splashFile, setSplashFile] = useState<File | undefined>(undefined);
  const [splashPreviewUrl, setSplashPreviewUrl] = useState<string | undefined>(undefined);
  const [splashMediaType, setSplashMediaType] = useState<'image' | 'video' | undefined>(undefined);
  const [splashDurationSec, setSplashDurationSec] = useState(3);
  const [iconError, setIconError] = useState<string | null>(null);
  const [iconUploading, setIconUploading] = useState(false);
  const [toolchain, setToolchain] = useState<ToolchainCapabilities | null>(null);
  const iconInputRef = useRef<HTMLInputElement | null>(null);
  const splashInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetch('/api/system/toolchain')
      .then((r) => r.json())
      .then((d: { toolchain?: ToolchainCapabilities }) => {
        if (d.toolchain) setToolchain(d.toolchain);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      if (splashPreviewUrl) URL.revokeObjectURL(splashPreviewUrl);
    };
  }, [splashPreviewUrl]);

  const handleIconFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIconError(null);
    setIconUploading(true);
    try {
      try {
        const uploaded = await uploadAppIconFile(file);
        setAppIcon(uploaded.url);
        setAppIconThumb(uploaded.webpUrl || uploaded.thumbUrl);
      } catch (uploadErr) {
        const errMsg = uploadErr instanceof Error ? uploadErr.message : '';
        const isAuthPrompt = errMsg.includes('تسجيل الدخول');
        try {
          const dataUrl = await convertImageFileToAppIcon(file, 256);
          const isBrowserRenderable = /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml|bmp)/i.test(dataUrl);
          if (!isBrowserRenderable) {
            throw new Error(
              isAuthPrompt
                ? isAr
                  ? 'يرجى تسجيل الدخول أولاً ليتم تحويل هذه الصيغة تلقائياً على الخادم وحفظها.'
                  : 'Please sign in first so this image format can be auto-converted on the server.'
                : errMsg || (isAr ? 'تعذر معالجة ورفع الصورة على الخادم.' : 'Failed to process and upload image.'),
            );
          }
          setAppIcon(dataUrl);
          setAppIconThumb(undefined);
          if (!isAuthPrompt && errMsg) {
            setIconError(errMsg);
          }
        } catch (fallbackErr) {
          throw new Error(
            fallbackErr instanceof Error
              ? fallbackErr.message
              : errMsg || (isAr ? 'تعذر تحميل الصورة.' : 'Failed to load image.'),
          );
        }
      }
    } catch (err) {
      setIconError(err instanceof Error ? err.message : isAr ? 'تعذر تحميل الصورة.' : 'Failed to load image.');
    } finally {
      setIconUploading(false);
    }
  };

  const handleSplashFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIconError(null);
    try {
      const kind = validateSplashFile(file);
      if (splashPreviewUrl) URL.revokeObjectURL(splashPreviewUrl);
      const objUrl = URL.createObjectURL(file);
      setSplashFile(file);
      setSplashPreviewUrl(objUrl);
      setSplashMediaType(kind);
      setSplashEnabled(true);
    } catch (err) {
      setIconError(err instanceof Error ? err.message : isAr ? 'ملف الشاشة الدخولية غير صالح.' : 'Invalid splash file.');
    }
  };

  const clearSplashFile = () => {
    if (splashPreviewUrl) URL.revokeObjectURL(splashPreviewUrl);
    setSplashFile(undefined);
    setSplashPreviewUrl(undefined);
    setSplashMediaType(undefined);
    setSplashEnabled(false);
  };

  const handleCardClick = (stack: ProjectStack, label: string) => {
    if (busyStack || iconUploading) return;
    const resolvedName =
      appName.trim() || (isAr ? `تطبيق ${label}` : `${label} App`);
    const resolvedPkg =
      packageName.trim().toLowerCase() ||
      `com.appbuilder.${stack}${Date.now().toString().slice(-3)}`;
    onCreateWithStack({
      stack,
      name: resolvedName,
      packageName: resolvedPkg,
      appIcon,
      appIconThumb,
      fullscreen: statusBarMode === 'hidden',
      statusBarMode,
      orientationMode,
      autoRotateOnVideo,
      videoScaleMode,
      notificationPromptEnabled,
      autoNotificationsEnabled,
      hideScrollbar,
      offlineModeEnabled,
      splashEnabled: Boolean(splashEnabled && splashFile),
      splashFrequency,
      splashPendingFile: splashFile,
      splashMediaType,
      splashDurationSec,
      mediaControlsEnabled,
      screenshotProtectionEnabled,
      screenshotProtectedPages: screenshotProtectedPages.trim(),
      fileSharingEnabled,
      linkHandlingEnabled,
      linkOpenMode,
      downloadManagerEnabled,
    });
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="h-14 sm:h-16 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] px-4 sm:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            {isAr ? <ArrowRight className="w-4 h-4" /> : <ArrowLeft className="w-4 h-4" />}
            <span>{isAr ? 'رجوع' : 'Back'}</span>
          </button>
          <div className="flex items-center gap-2 font-extrabold text-sm sm:text-base whitespace-nowrap shrink-0">
            <img
              src="/assets/brand/appbuilder-icon.png"
              alt={t.brand}
              className="w-7 h-7 rounded-md object-contain shrink-0"
            />
            <span>{t.brand}</span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={themeMode === 'dark' ? t.lightMode : t.darkMode}
            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            {themeMode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onToggleLang}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{t.switchLang}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {t.createProjectTitle}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
              {isAr
                ? 'اضبط هوية التطبيق وإعدادات الشريط والاتجاه والإشعارات ثم اختر بيئة البرمجة.'
                : 'Configure app identity, status bar, orientation, and push onboarding, then pick your stack.'}
            </p>
          </div>
          {onOpenUrlToApp && (
            <button
              type="button"
              onClick={onOpenUrlToApp}
              data-testid="create-url-to-app-btn"
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-bold transition-colors whitespace-nowrap shrink-0"
            >
              <Globe className="w-4 h-4" />
              <span>{isAr ? 'تحويل رابط موقع إلى تطبيق أندرويد' : 'Convert URL to Android App'}</span>
            </button>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="create-app-name" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                {isAr ? 'اسم التطبيق' : 'App Name'}
              </label>
              <input
                id="create-app-name"
                type="text"
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                placeholder={isAr ? 'مثال: تطبيقي' : 'My App'}
                data-testid="new-project-name"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="create-pkg-name" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                Package Name
              </label>
              <input
                id="create-pkg-name"
                dir="ltr"
                type="text"
                value={packageName}
                onChange={(e) => setPackageName(e.target.value)}
                data-testid="new-project-pkg"
                className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* Icon + Status Bar Mode */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-5 items-center">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-center overflow-hidden shrink-0">
                  {appIcon ? (
                    <img
                      src={appIcon}
                      alt="App icon preview"
                      className="w-full h-full object-cover"
                      onError={() => {
                        setAppIcon(undefined);
                        setAppIconThumb(undefined);
                        setIconError(isAr ? 'تعذر عرض الصورة المختارة. يرجى إعادة اختيارها.' : 'Failed to preview selected image. Please choose it again.');
                      }}
                    />
                  ) : (
                    <ImagePlus className="w-5 h-5 text-slate-400" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {isAr ? 'صورة / أيقونة التطبيق' : 'App Icon Photo'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {isAr ? 'تظهر كأيقونة للتطبيق على الهاتف' : 'Compiled as Android launcher icon'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <input
                  ref={iconInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleIconFileChange(e)}
                />
                  <button
                    type="button"
                    disabled={iconUploading}
                    onClick={() => iconInputRef.current?.click()}
                    data-testid="create-upload-icon-btn"
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {iconUploading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{appIcon ? (isAr ? 'تغيير' : 'Change') : isAr ? 'اختيار صورة' : 'Choose'}</span>
                  </button>
                  {appIcon && (
                    <button
                      type="button"
                      onClick={() => {
                        setAppIcon(undefined);
                        setAppIconThumb(undefined);
                      }}
                      aria-label={isAr ? 'حذف الصورة' : 'Remove icon'}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
              </div>
            </div>

            <div className="space-y-1.5 md:ps-5 md:border-s md:border-slate-200 dark:md:border-slate-800">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {isAr ? 'شريط الإشعارات أعلى الهاتف' : 'Status Bar Mode'}
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'default', labelAr: 'افتراضي', labelEn: 'Default' },
                    { id: 'transparent', labelAr: 'شفاف', labelEn: 'Transparent' },
                    { id: 'hidden', labelAr: 'ملء الشاشة', labelEn: 'Hidden' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setStatusBarMode(item.id)}
                    data-testid={`create-statusbar-${item.id}`}
                    className={`py-2 px-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                      statusBarMode === item.id
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {isAr ? item.labelAr : item.labelEn}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Orientation + Video Auto-Rotate + Notification Onboarding */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-5 items-center">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <Smartphone className="w-3.5 h-3.5 text-emerald-500" />
                <span>{isAr ? 'اتجاه التطبيق' : 'App Orientation'}</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'portrait', labelAr: 'عامودي', labelEn: 'Portrait' },
                    { id: 'landscape', labelAr: 'أفقي', labelEn: 'Landscape' },
                    { id: 'auto', labelAr: 'تلقائي', labelEn: 'Auto' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setOrientationMode(item.id)}
                    data-testid={`create-orientation-${item.id}`}
                    className={`py-2 px-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                      orientationMode === item.id
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {isAr ? item.labelAr : item.labelEn}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5 md:ps-5 md:border-s md:border-slate-200 dark:md:border-slate-800">
              <label className="flex items-center justify-between gap-3 cursor-pointer text-xs">
                <span className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium">
                  <RotateCw className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>{isAr ? 'تدوير أفقي تلقائي عند تشغيل الفيديو والبث' : 'Auto-rotate landscape on video & live streams'}</span>
                </span>
                <input
                  type="checkbox"
                  checked={autoRotateOnVideo}
                  onChange={(e) => setAutoRotateOnVideo(e.target.checked)}
                  className="rounded accent-emerald-600 shrink-0"
                />
              </label>

              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  {isAr ? 'وضع ملء الشاشة للفيديو (Full Screen Video)' : 'Full Screen Video Scaling'}
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'fit', labelAr: 'ملء مع حفظ الأبعاد', labelEn: 'Fit (Keep Ratio)' },
                      { id: 'fill', labelAr: 'ملء كامل (قص الزوائد)', labelEn: 'Fill (Crop Edges)' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setVideoScaleMode(item.id)}
                      data-testid={`create-video-scale-${item.id}`}
                      className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                        videoScaleMode === item.id
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {isAr ? item.labelAr : item.labelEn}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 cursor-pointer text-xs">
                <span className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium">
                  <Bell className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>{isAr ? 'طلب صلاحية الإشعارات عند فتح التطبيق' : 'Prompt notification permission on first open'}</span>
                </span>
                <input
                  type="checkbox"
                  checked={notificationPromptEnabled}
                  onChange={(e) => setNotificationPromptEnabled(e.target.checked)}
                  className="rounded accent-emerald-600 shrink-0"
                />
              </label>

              <div className="space-y-0.5">
                <label className="flex items-center justify-between gap-3 cursor-pointer text-xs">
                  <span className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium">
                    <AlarmClock className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>{isAr ? 'إشعارات تلقائية' : 'Auto Notifications'}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={autoNotificationsEnabled}
                    onChange={(e) => setAutoNotificationsEnabled(e.target.checked)}
                    data-testid="create-auto-notifications"
                    className="rounded accent-emerald-600 shrink-0"
                  />
                </label>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 ps-5.5 leading-snug">
                  {isAr
                    ? 'تفعيل تنبيهات تلقائية أو مجدولة داخل التطبيق'
                    : 'Enable automatic or scheduled alerts inside the app'}
                </p>
              </div>

              <label className="flex items-center justify-between gap-3 cursor-pointer text-xs">
                <span className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium">
                  <EyeOff className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>{isAr ? 'إخفاء شريط التمرير الجانبي داخل التطبيق' : 'Hide scrollbar inside app'}</span>
                </span>
                <input
                  type="checkbox"
                  checked={hideScrollbar}
                  onChange={(e) => setHideScrollbar(e.target.checked)}
                  data-testid="create-hide-scrollbar"
                  className="rounded accent-emerald-600 shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-3 cursor-pointer text-xs">
                <span className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium">
                  <Music className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>{isAr ? 'مشغل الصوت والقرآن في شريط الإشعارات' : 'Background Media Notification Controls'}</span>
                </span>
                <input
                  type="checkbox"
                  checked={mediaControlsEnabled}
                  onChange={(e) => setMediaControlsEnabled(e.target.checked)}
                  data-testid="create-media-controls"
                  className="rounded accent-emerald-600 shrink-0"
                />
              </label>

              <div className="pt-1 space-y-1">
                <label className="flex items-center justify-between gap-3 cursor-pointer text-xs">
                  <span className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium">
                    <WifiOff className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>{isAr ? 'العمل بدون نت (Offline Mode)' : 'Offline Mode (Local Cache)'}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={offlineModeEnabled}
                    onChange={(e) => setOfflineModeEnabled(e.target.checked)}
                    data-testid="create-offline-mode"
                    className="rounded accent-emerald-600 shrink-0"
                  />
                </label>
                {offlineModeEnabled && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 leading-snug">
                    {isAr
                      ? 'يتم حفظ الواجهة والبيانات المتاحة محلياً للعمل بدون إنترنت — تنبيه: البث المباشر يحتاج إنترنت.'
                      : 'UI and available data are cached locally for offline use — note: live streaming requires internet.'}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Splash Screen Studio */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-5 items-center">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-center overflow-hidden shrink-0">
                  {splashPreviewUrl ? (
                    splashMediaType === 'video' ? (
                      <video src={splashPreviewUrl} muted autoPlay loop playsInline className="w-full h-full object-cover" />
                    ) : (
                      <img src={splashPreviewUrl} alt="Splash preview" className="w-full h-full object-cover" />
                    )
                  ) : (
                    <Film className="w-5 h-5 text-slate-400" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {isAr ? 'شاشة دخولية (صورة أو فيديو قصير)' : 'Splash Screen (Image or Short Video)'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {isAr ? 'تظهر عند تشغيل التطبيق للمدة المحددة' : 'Shown on app launch for custom seconds'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <input
                  ref={splashInputRef}
                  type="file"
                  accept="image/*,video/*"
                  className="hidden"
                  onChange={handleSplashFileChange}
                />
                <button
                  type="button"
                  onClick={() => splashInputRef.current?.click()}
                  data-testid="create-upload-splash-btn"
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  {splashPreviewUrl ? (isAr ? 'تغيير' : 'Change') : isAr ? 'اختيار ملف' : 'Choose'}
                </button>
                {splashPreviewUrl && (
                  <button
                    type="button"
                    onClick={clearSplashFile}
                    aria-label={isAr ? 'إزالة الشاشة الدخولية' : 'Remove splash'}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-2 md:ps-5 md:border-s md:border-slate-200 dark:md:border-slate-800">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-emerald-500" />
                  <span>{isAr ? 'مدة بقاء الشاشة الدخولية (ثانية)' : 'Splash Duration (seconds)'}</span>
                </span>
                <span dir="ltr" className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {splashDurationSec}s
                </span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={1}
                  max={30}
                  value={splashDurationSec}
                  onChange={(e) => setSplashDurationSec(Math.min(30, Math.max(1, Number(e.target.value) || 3)))}
                  data-testid="create-splash-duration-range"
                  className="flex-1 accent-emerald-600"
                />
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={splashDurationSec}
                  onChange={(e) => setSplashDurationSec(Math.min(30, Math.max(1, Number(e.target.value) || 3)))}
                  data-testid="create-splash-duration-input"
                  className="w-16 px-2 py-1 text-xs font-mono text-center rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>

              <div className="pt-2 space-y-1.5">
                <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  {isAr ? 'تكرار ظهور الشاشة الدخولية' : 'Splash Display Frequency'}
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSplashFrequency('always')}
                    data-testid="create-splash-freq-always"
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border transition-colors ${
                      splashFrequency === 'always'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {isAr ? 'في كل فتح للتطبيق' : 'Every App Launch'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSplashFrequency('once')}
                    data-testid="create-splash-freq-once"
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border transition-colors ${
                      splashFrequency === 'once'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {isAr ? 'مرة واحدة فقط' : 'First Launch Only'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <AdvancedAppServicesCard
            lang={lang}
            variant="page"
            value={{
              screenshotProtectionEnabled,
              screenshotProtectedPages,
              fileSharingEnabled,
              linkHandlingEnabled,
              linkOpenMode,
              downloadManagerEnabled,
            }}
            onChange={(patch) => {
              if (patch.screenshotProtectionEnabled !== undefined) {
                setScreenshotProtectionEnabled(patch.screenshotProtectionEnabled);
              }
              if (patch.screenshotProtectedPages !== undefined) {
                setScreenshotProtectedPages(patch.screenshotProtectedPages);
              }
              if (patch.fileSharingEnabled !== undefined) {
                setFileSharingEnabled(patch.fileSharingEnabled);
              }
              if (patch.linkHandlingEnabled !== undefined) {
                setLinkHandlingEnabled(patch.linkHandlingEnabled);
              }
              if (patch.linkOpenMode !== undefined) {
                setLinkOpenMode(patch.linkOpenMode);
              }
              if (patch.downloadManagerEnabled !== undefined) {
                setDownloadManagerEnabled(patch.downloadManagerEnabled);
              }
            }}
          />

          {iconError && <p className="text-xs text-red-500">{iconError}</p>}
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs sm:text-sm text-red-600 dark:text-red-400">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {STACK_CARDS.map((card) => {
            const isBusy = busyStack === card.id;
            const disabled = Boolean(busyStack) || iconUploading;
            const cap = getStackBuildCapability(card.id, toolchain || undefined);
            return (
              <button
                key={card.id}
                type="button"
                disabled={disabled}
                onClick={() => handleCardClick(card.id, card.name)}
                data-testid={`create-card-${card.id}`}
                className="group text-start rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] hover:border-emerald-500 dark:hover:border-emerald-500 p-5 flex flex-col justify-between gap-4 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-11 h-11 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-center shrink-0">
                      {isBusy ? (
                        <Loader2 className="w-6 h-6 text-emerald-500 animate-spin" />
                      ) : (
                        <StackBadgeIcon stack={card.id} className="w-6 h-6" />
                      )}
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${
                        cap.canBuildApk
                          ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {isAr ? cap.labelAr : cap.labelEn}
                    </span>
                  </div>
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                      {card.name}
                    </h2>
                    <p dir="ltr" className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                      {card.subtitle}
                    </p>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {isAr ? card.descAr : card.descEn}
                  </p>
                </div>

                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 pt-2 border-t border-slate-100 dark:border-slate-800/80 block">
                  {isBusy
                    ? isAr ? 'جاري الإنشاء...' : 'Creating...'
                    : iconUploading
                      ? isAr ? 'جاري تجهيز الصورة...' : 'Preparing icon...'
                      : isAr ? 'إنشاء وفتح المحرر' : 'Create & Open'}
                </span>
              </button>
            );
          })}
        </div>
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800/80 py-4 text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3">
            <span className="font-semibold text-slate-700 dark:text-slate-300">App Builder</span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {isAr ? '© 2026 App Builder. جميع الحقوق محفوظة.' : '© 2026 App Builder. All rights reserved.'}
            </span>
          </div>
          <div className="flex items-center gap-4">
            <a
              href="https://t.me/AppBuilder1"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap"
            >
              {isAr ? 'تليجرام' : 'Telegram'}
            </a>
            <a
              href="https://www.youtube.com/@AppBuildera"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap"
            >
              {isAr ? 'يوتيوب' : 'YouTube'}
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
