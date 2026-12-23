import { Download, ExternalLink, Share2, ShieldAlert, SlidersHorizontal } from 'lucide-react';
import type { LanguageCode, LinkOpenMode } from '../types/app-builder.ts';

export interface AdvancedAppServicesValue {
  screenshotProtectionEnabled: boolean;
  screenshotProtectedPages: string;
  fileSharingEnabled: boolean;
  linkHandlingEnabled: boolean;
  linkOpenMode: LinkOpenMode;
  downloadManagerEnabled: boolean;
}

interface AdvancedAppServicesCardProps {
  lang: LanguageCode;
  variant?: 'page' | 'compact';
  value: AdvancedAppServicesValue;
  onChange: (patch: Partial<AdvancedAppServicesValue>) => void;
}

const LINK_MODES: Array<{
  id: LinkOpenMode;
  labelAr: string;
  labelEn: string;
  hintAr: string;
  hintEn: string;
}> = [
  {
    id: 'in_app',
    labelAr: 'داخل التطبيق',
    labelEn: 'In-App',
    hintAr: 'نافذة داخلية مدمجة',
    hintEn: 'Built-in viewer',
  },
  {
    id: 'external',
    labelAr: 'خارج التطبيق',
    labelEn: 'External',
    hintAr: 'المتصفح أو التطبيق الأصلي',
    hintEn: 'Browser / native app',
  },
  {
    id: 'ask',
    labelAr: 'السؤال عند الضغط',
    labelEn: 'Ask Every Time',
    hintAr: 'اختيار المستخدم',
    hintEn: 'Let user choose',
  },
];

export function AdvancedAppServicesCard({
  lang,
  variant = 'page',
  value,
  onChange,
}: AdvancedAppServicesCardProps) {
  const isAr = lang === 'ar';
  const isCompact = variant === 'compact';
  const prefix = isCompact ? 'sdk' : 'create';

  return (
    <div
      className={
        isCompact
          ? 'p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2.5'
          : 'pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4'
      }
      data-testid={`${prefix}-advanced-services`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SlidersHorizontal
            className={`${isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-emerald-500 shrink-0`}
          />
          <h2
            className={
              isCompact
                ? 'text-xs font-bold text-slate-700 dark:text-slate-200'
                : 'text-sm font-bold text-slate-900 dark:text-white'
            }
          >
            {isAr ? 'خدمات التطبيق المتقدمة' : 'Advanced App Services'}
          </h2>
        </div>
        {!isCompact && (
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {isAr ? 'تُدمج فعلياً داخل ملف APK' : 'Compiled natively into APK'}
          </span>
        )}
      </div>

      <div className={isCompact ? 'space-y-2.5' : 'grid grid-cols-1 md:grid-cols-3 gap-3.5'}>
        {/* 1. Screenshot & Screen Recording Protection */}
        <div
          className={
            isCompact
              ? 'p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] space-y-2'
              : 'p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2.5 flex flex-col justify-between'
          }
        >
          <div className="space-y-1.5">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span
                className={`flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200 ${
                  isCompact ? 'text-[11px]' : 'text-xs'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>{isAr ? 'منع لقطات الشاشة' : 'Block Screenshots'}</span>
              </span>
              <input
                type="checkbox"
                checked={value.screenshotProtectionEnabled}
                onChange={(e) => onChange({ screenshotProtectionEnabled: e.target.checked })}
                data-testid={`${prefix}-screenshot-protection-toggle`}
                className="rounded accent-emerald-600 shrink-0"
              />
            </label>
            <p
              className={`${
                isCompact ? 'text-[10px]' : 'text-[11px]'
              } text-slate-500 dark:text-slate-400 leading-snug`}
            >
              {isAr
                ? 'منع التقاط لقطات الشاشة وتسجيل الشاشة في الصفحات المحمية.'
                : 'Prevent screenshots and screen recording on protected pages.'}
            </p>
          </div>

          {value.screenshotProtectionEnabled && (
            <div className="space-y-1 pt-1 border-t border-slate-200 dark:border-slate-800">
              <label
                htmlFor={`${prefix}-protected-pages-input`}
                className={`block font-medium text-slate-600 dark:text-slate-300 ${
                  isCompact ? 'text-[10px]' : 'text-[11px]'
                }`}
              >
                {isAr ? 'الصفحات المحمية (مفصولة بفاصلة)' : 'Protected pages (comma-separated)'}
              </label>
              <input
                id={`${prefix}-protected-pages-input`}
                dir="ltr"
                type="text"
                value={value.screenshotProtectedPages}
                onChange={(e) => onChange({ screenshotProtectedPages: e.target.value })}
                placeholder="/login, /account, /payments"
                data-testid={`${prefix}-protected-pages-input`}
                className={`w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  isCompact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[11px]'
                }`}
              />
              <p
                className={`${
                  isCompact ? 'text-[9px]' : 'text-[10px]'
                } text-slate-500 dark:text-slate-400 leading-snug`}
              >
                {isAr
                  ? 'اتركه فارغاً أو اكتب * لحماية جميع صفحات التطبيق.'
                  : 'Leave empty or enter * to protect all pages.'}
              </p>
            </div>
          )}
        </div>

        {/* 2. Native File Sharing */}
        <div
          className={
            isCompact
              ? 'p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] space-y-1.5'
              : 'p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2.5 flex flex-col justify-between'
          }
        >
          <div className="space-y-1.5">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span
                className={`flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200 ${
                  isCompact ? 'text-[11px]' : 'text-xs'
                }`}
              >
                <Share2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>{isAr ? 'مشاركة الملفات' : 'File Sharing'}</span>
              </span>
              <input
                type="checkbox"
                checked={value.fileSharingEnabled}
                onChange={(e) => onChange({ fileSharingEnabled: e.target.checked })}
                data-testid={`${prefix}-file-sharing-toggle`}
                className="rounded accent-emerald-600 shrink-0"
              />
            </label>
            <p
              className={`${
                isCompact ? 'text-[10px]' : 'text-[11px]'
              } text-slate-500 dark:text-slate-400 leading-snug`}
            >
              {isAr
                ? 'مشاركة الصور والفيديوهات والملفات عبر قائمة المشاركة الأصلية في أندرويد (واتساب، تليجرام وغيرها).'
                : 'Share images, videos, and files using Android native share sheet (WhatsApp, Telegram, etc.).'}
            </p>
          </div>
          {value.fileSharingEnabled && (
            <p
              className={`${
                isCompact ? 'text-[9px]' : 'text-[10px]'
              } text-emerald-600 dark:text-emerald-400 font-medium pt-1 border-t border-slate-200 dark:border-slate-800`}
            >
              {isAr
                ? 'مفعّل: يدعم مزوّد ملفات أندرويد الآمن وواجهة المشاركة المباشرة.'
                : 'Enabled: registers secure Android share provider and bridge.'}
            </p>
          )}
        </div>

        {/* 3. Link Opening Mode */}
        <div
          className={
            isCompact
              ? 'p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] space-y-2'
              : 'p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2.5 flex flex-col justify-between'
          }
        >
          <div className="space-y-1.5">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span
                className={`flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200 ${
                  isCompact ? 'text-[11px]' : 'text-xs'
                }`}
              >
                <ExternalLink className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>{isAr ? 'طريقة فتح الروابط' : 'Link Opening Mode'}</span>
              </span>
              <input
                type="checkbox"
                checked={value.linkHandlingEnabled}
                onChange={(e) => onChange({ linkHandlingEnabled: e.target.checked })}
                data-testid={`${prefix}-link-handling-toggle`}
                className="rounded accent-emerald-600 shrink-0"
              />
            </label>
            <p
              className={`${
                isCompact ? 'text-[10px]' : 'text-[11px]'
              } text-slate-500 dark:text-slate-400 leading-snug`}
            >
              {isAr
                ? 'التحكم بروابط الويب ومواقع التواصل (Facebook، Instagram، Telegram، YouTube).'
                : 'Control web and social links (Facebook, Instagram, Telegram, YouTube).'}
            </p>
          </div>

          {value.linkHandlingEnabled && (
            <div className="space-y-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
              <div className={isCompact ? 'grid grid-cols-3 gap-1' : 'grid grid-cols-3 gap-1.5'}>
                {LINK_MODES.map((mode) => {
                  const active = value.linkOpenMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => onChange({ linkOpenMode: mode.id })}
                      data-testid={`${prefix}-link-mode-${mode.id}`}
                      title={isAr ? mode.hintAr : mode.hintEn}
                      className={`rounded-lg font-semibold border transition-colors text-center leading-tight ${
                        isCompact ? 'py-1.5 px-1 text-[10px]' : 'py-1.5 px-1.5 text-[10px]'
                      } ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white dark:bg-[#111723] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-500'
                      }`}
                    >
                      {isAr ? mode.labelAr : mode.labelEn}
                    </button>
                  );
                })}
              </div>
              <p
                className={`${
                  isCompact ? 'text-[9px]' : 'text-[10px]'
                } text-slate-500 dark:text-slate-400 leading-snug`}
              >
                {value.linkOpenMode === 'in_app'
                  ? isAr
                    ? 'تُفتح الروابط داخل نافذة مدمجة مع زر للفتح الخارجي.'
                    : 'Opens links inside an in-app viewer with an external option.'
                  : value.linkOpenMode === 'external'
                    ? isAr
                      ? 'تُفتح الروابط مباشرة في المتصفح أو التطبيق المناسب.'
                      : 'Opens links directly in the browser or native app.'
                    : isAr
                      ? 'تظهر نافذة للمستخدم ليختار الفتح داخل أو خارج التطبيق.'
                      : 'Shows a dialog asking the user how to open each link.'}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* 4. Native Download Manager */}
      <div
        className={
          isCompact
            ? 'p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] space-y-1.5'
            : 'p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2'
        }
      >
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <span
            className={`flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200 ${
              isCompact ? 'text-[11px]' : 'text-xs'
            }`}
          >
            <Download className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span>
              {isAr
                ? 'مدير التحميل الأصلي (Native Download Manager)'
                : 'Native Download Manager'}
            </span>
          </span>
          <input
            type="checkbox"
            checked={value.downloadManagerEnabled}
            onChange={(e) => onChange({ downloadManagerEnabled: e.target.checked })}
            data-testid={`${prefix}-download-manager-toggle`}
            className="rounded accent-emerald-600 shrink-0"
          />
        </label>
        <p
          className={`${
            isCompact ? 'text-[10px]' : 'text-[11px]'
          } text-slate-500 dark:text-slate-400 leading-snug`}
        >
          {isAr
            ? 'تحميل أصلي في الخلفية مع إشعار أندرويد (اسم الملف، التقدم، الحجم، السرعة)، إيقاف مؤقت واستكمال وإلغاء، تحميل متعدد، سجل مع فتح ومشاركة، اختيار مجلد الحفظ، واستكمال تلقائي عند عودة الإنترنت.'
            : 'Native background downloads with progress notification, speed & size, pause/resume/cancel, concurrency, history with open/share, custom folder picker, duplicate guard, and auto-resume on reconnect.'}
        </p>
        {value.downloadManagerEnabled && (
          <p
            className={`${
              isCompact ? 'text-[9px]' : 'text-[10px]'
            } text-emerald-600 dark:text-emerald-400 font-medium pt-1 border-t border-slate-200 dark:border-slate-800`}
          >
            {isAr
              ? 'مفعّل: يدعم التحميل المباشر من روابط الويب وعبر واجهة البرمجة window.AppBuilderNative.downloads'
              : 'Enabled: intercepts WebView downloads and exposes window.AppBuilderNative.downloads API.'}
          </p>
        )}
      </div>
    </div>
  );
}
