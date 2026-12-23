import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgeDollarSign,
  CheckCircle2,
  ExternalLink,
  Eye,
  FlaskConical,
  FolderGit2,
  Gift,
  Layers,
  LayoutTemplate,
  Maximize2,
  Play,
  Save,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import type {
  AdFormatKey,
  AdNetworkId,
  AppMonetizationConfig,
  AppProject,
  LanguageCode,
} from '../types/app-builder.ts';
import { apiRequest } from '../utils/api.ts';
import {
  createDefaultMonetizationConfig,
  getEffectiveMonetizationConfig,
  isValidAdMobAppId,
  isValidAdMobUnitId,
  isValidYandexUnitId,
  normalizeMonetizationConfig,
  OFFICIAL_TEST_AD_IDS,
  validateMonetizationConfig,
} from '../utils/monetization.ts';
import { syncMonetizationHelperFiles } from '../utils/monetization-codegen.ts';
import { StackBadgeIcon } from './StackIcons.tsx';

interface MonetizationSectionProps {
  projects: AppProject[];
  lang: LanguageCode;
  onProjectUpdated: (updated: AppProject) => void;
  onOpenEditor: (project: AppProject) => void;
}

const AD_FORMAT_META: Array<{
  key: AdFormatKey;
  labelAr: string;
  labelEn: string;
  descAr: string;
  descEn: string;
  icon: typeof LayoutTemplate;
}> = [
  {
    key: 'banner',
    labelAr: 'إعلانات البانر (Banner Ads)',
    labelEn: 'Banner Ads',
    descAr: 'شريط إعلاني ثابت أعلى أو أسفل شاشة التطبيق دون تغطية المحتوى.',
    descEn: 'Docked banner bar at top or bottom without covering app controls.',
    icon: LayoutTemplate,
  },
  {
    key: 'interstitial',
    labelAr: 'إعلانات ملء الشاشة (Interstitial Ads)',
    labelEn: 'Interstitial Ads',
    descAr: 'تظهر عند الانتقال بين الصفحات وفق فاصل زمني محدد أو عند الاستدعاء البرمجي.',
    descEn: 'Full-screen ad shown between page transitions or via code trigger.',
    icon: Maximize2,
  },
  {
    key: 'rewarded',
    labelAr: 'إعلانات المكافآت (Rewarded Ads)',
    labelEn: 'Rewarded Ads',
    descAr: 'يختار المستخدم مشاهدة إعلان كامل مقابل مكافأة داخل التطبيق.',
    descEn: 'Users opt in to watch an ad in exchange for an in-app reward.',
    icon: Gift,
  },
  {
    key: 'native',
    labelAr: 'إعلانات مدمجة (Native Ads)',
    labelEn: 'Native Ads',
    descAr: 'بطاقة إعلانية منسجمة مع تصميم واجهة التطبيق وقابلة للإغلاق.',
    descEn: 'In-feed ad card styled natively to blend with app content.',
    icon: Layers,
  },
  {
    key: 'appOpen',
    labelAr: 'إعلانات فتح التطبيق (App Open Ads)',
    labelEn: 'App Open Ads',
    descAr: 'تظهر تلقائياً عند فتح التطبيق (مدعومة رسمياً في AdMob وYandex).',
    descEn: 'Shown automatically when launching the app (AdMob & Yandex).',
    icon: Play,
  },
];

function Switch({
  checked,
  onChange,
  ariaLabel,
  testId,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className={`w-11 h-6 rounded-full p-0.5 transition-colors flex items-center shrink-0 cursor-pointer ${
        checked ? 'bg-emerald-600 justify-end' : 'bg-slate-300 dark:bg-slate-700 justify-start'
      }`}
    >
      <span className="w-5 h-5 rounded-full bg-white shadow-sm block" />
    </button>
  );
}

export function MonetizationSection({
  projects,
  lang,
  onProjectUpdated,
  onOpenEditor,
}: MonetizationSectionProps) {
  const isAr = lang === 'ar';

  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(projects[0]?.id ?? null);
  const [config, setConfig] = useState<AppMonetizationConfig>(() => createDefaultMonetizationConfig());
  const [previewMode, setPreviewMode] = useState<'screen' | 'interstitial' | 'rewarded' | 'appOpen'>('screen');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (projects.length === 0) {
      setSelectedProjectId(null);
      return;
    }
    if (!selectedProjectId || !projects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId(projects[0].id);
    }
  }, [projects, selectedProjectId]);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );

  useEffect(() => {
    if (!selectedProject) return;
    setConfig(normalizeMonetizationConfig(selectedProject.appConfig?.monetization));
    setNotice(null);
    setPreviewMode('screen');
  }, [selectedProject?.id]);

  const effective = useMemo(() => getEffectiveMonetizationConfig(config), [config]);
  const issues = useMemo(() => validateMonetizationConfig(config), [config]);
  const hasBlockingErrors = config.enabled && !config.testMode && issues.length > 0;

  const updateFormat = (key: AdFormatKey, value: boolean) => {
    setConfig((prev) => ({ ...prev, formats: { ...prev.formats, [key]: value } }));
    setNotice(null);
  };

  const updateNetwork = (net: AdNetworkId, patch: Partial<AppMonetizationConfig['networks']['admob']>) => {
    setConfig((prev) => ({
      ...prev,
      networks: { ...prev.networks, [net]: { ...prev.networks[net], ...patch } },
    }));
    setNotice(null);
  };

  const updateNetworkUnit = (net: AdNetworkId, fmt: AdFormatKey, value: string) => {
    setConfig((prev) => ({
      ...prev,
      networks: {
        ...prev.networks,
        [net]: { ...prev.networks[net], units: { ...prev.networks[net].units, [fmt]: value } },
      },
    }));
    setNotice(null);
  };

  const updatePlacement = (patch: Partial<AppMonetizationConfig['placements']>) => {
    setConfig((prev) => ({ ...prev, placements: { ...prev.placements, ...patch } }));
    setNotice(null);
  };

  const handleSave = async () => {
    if (!selectedProject || saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const normalized = normalizeMonetizationConfig(config);
      const nextFiles = syncMonetizationHelperFiles({
        files: selectedProject.files || [],
        stack: selectedProject.stack,
        packageName: selectedProject.packageName,
        config: normalized,
      });
      const res = await apiRequest<{ project: AppProject }>(`/api/projects/${selectedProject.id}`, {
        method: 'PATCH',
        requireAuth: true,
        body: JSON.stringify({
          files: nextFiles,
          appConfig: { ...selectedProject.appConfig, monetization: normalized },
        }),
      });
      onProjectUpdated(res.project);
      setConfig(normalizeMonetizationConfig(res.project.appConfig?.monetization));
      setNotice({
        type: 'ok',
        text: isAr
          ? 'تم حفظ إعدادات تحقيق الأرباح والإعلانات لهذا المشروع بنجاح.'
          : 'Monetization settings saved for this project.',
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : isAr ? 'تعذر حفظ الإعدادات.' : 'Failed to save settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  if (projects.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723] p-10 text-center space-y-3">
        <FolderGit2 className="w-10 h-10 text-slate-400 mx-auto" />
        <p className="text-sm font-bold text-slate-900 dark:text-white">
          {isAr ? 'لا توجد مشاريع لتفعيل الإعلانات عليها بعد' : 'No Projects Available Yet'}
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isAr
            ? 'أنشئ تطبيقك الأول ثم عُد إلى قسم تحقيق الأرباح والإعلانات لربط AdMob أو Yandex Ads.'
            : 'Create a project first, then return here to connect Google AdMob or Yandex Ads.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="monetization-section">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <BadgeDollarSign className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
              {isAr ? 'تحقيق الأرباح والإعلانات' : 'Monetization & Ads'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-2xl">
              {isAr
                ? 'اربط تطبيقك بشبكتي Google AdMob وYandex Ads الرسميتين مباشرة داخل ملفات APK وAAB. كل مشروع يحتفظ بإعداداته ومعرفاته بشكل مستقل.'
                : 'Connect official Google AdMob and Yandex Ads SDKs directly inside built APK & AAB packages. Each project stores independent ad settings.'}
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
          <select
            aria-label={isAr ? 'اختر المشروع' : 'Select project'}
            data-testid="monetization-project-select"
            value={selectedProjectId ?? ''}
            onChange={(e) => setSelectedProjectId(Number(e.target.value))}
            className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-xs sm:text-sm font-semibold text-slate-900 dark:text-white min-w-[220px]"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.stack.toUpperCase()})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={saving || !selectedProject}
            onClick={() => void handleSave()}
            data-testid="monetization-save-btn"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : isAr ? 'حفظ الإعدادات' : 'Save Settings'}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${
            notice.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {notice.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 space-y-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] divide-y divide-slate-200 dark:divide-slate-800">
            <div className="p-5 flex items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  {selectedProject && <StackBadgeIcon stack={selectedProject.stack} className="w-4 h-4 shrink-0" />}
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {isAr ? 'تفعيل الإعلانات في التطبيق' : 'Enable Ads in App'}
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isAr
                    ? 'عند الإيقاف لن يتم حقن أي مكتبة إعلانية أو عرض أي إعلان، ويبقى البناء بأقصى سرعة.'
                    : 'When disabled, no ad SDK is injected and builds stay on the fast direct-SDK path.'}
                </p>
              </div>
              <Switch
                checked={config.enabled}
                onChange={(v) => setConfig((prev) => ({ ...prev, enabled: v }))}
                ariaLabel={isAr ? 'تفعيل الإعلانات' : 'Enable ads'}
                testId="monetization-master-toggle"
              />
            </div>

            <div className={`p-5 flex items-center justify-between gap-4 ${!config.enabled ? 'opacity-60' : ''}`}>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <FlaskConical className="w-4 h-4 text-amber-500" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {isAr ? 'وضع الإعلانات التجريبية (Test Ads)' : 'Test Ads Mode'}
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isAr
                    ? 'يستخدم معرفات الاختبار الرسمية من Google وYandex لتجربة الإعلانات بأمان دون إعلانات حقيقية أو خطر إيقاف الحساب.'
                    : 'Uses official Google & Yandex sample test IDs for safe testing before publishing real ads.'}
                </p>
              </div>
              <Switch
                checked={config.testMode}
                onChange={(v) => setConfig((prev) => ({ ...prev, testMode: v }))}
                ariaLabel={isAr ? 'وضع الإعلانات التجريبية' : 'Test ads mode'}
                testId="monetization-test-mode-toggle"
              />
            </div>
          </div>

          {config.enabled && !config.testMode && issues.length > 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {isAr
                    ? 'لن يتم حقن أو عرض الإعلانات حتى تُصحَّح المعرفات التالية (أو يُفعَّل الوضع التجريبي):'
                    : 'Ads will NOT be injected or displayed until these IDs are valid (or Test Mode is enabled):'}
                </span>
              </div>
              <ul className="list-disc list-inside text-xs text-amber-800/90 dark:text-amber-200/90 space-y-0.5">
                {issues.map((iss, i) => (
                  <li key={`${iss.field}-${i}`}>{isAr ? iss.messageAr : iss.messageEn}</li>
                ))}
              </ul>
            </div>
          )}

          <div className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-5 space-y-4 ${!config.enabled ? 'opacity-65' : ''}`}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {isAr ? 'أنواع الإعلانات المدعومة' : 'Supported Ad Formats'}
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {Object.values(config.formats).filter(Boolean).length} / 5 {isAr ? 'مفعّلة' : 'active'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {AD_FORMAT_META.map((item) => {
                const Icon = item.icon;
                const active = config.formats[item.key];
                return (
                  <div
                    key={item.key}
                    className={`rounded-xl border p-3.5 flex items-start justify-between gap-3 transition-colors ${
                      active
                        ? 'border-emerald-500/50 bg-emerald-500/5'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F17]/60'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${active ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`} />
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-white">{isAr ? item.labelAr : item.labelEn}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">{isAr ? item.descAr : item.descEn}</p>
                      </div>
                    </div>
                    <Switch
                      checked={active}
                      onChange={(v) => updateFormat(item.key, v)}
                      ariaLabel={isAr ? item.labelAr : item.labelEn}
                      testId={`monetization-format-${item.key}`}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className={`space-y-4 ${!config.enabled ? 'opacity-65' : ''}`}>
            {(['admob', 'yandex'] as AdNetworkId[]).map((net) => {
              const isAdmob = net === 'admob';
              const netCfg = config.networks[net];
              const isPrimary = config.primaryNetwork === net;
              const testIds = OFFICIAL_TEST_AD_IDS[net];

              return (
                <div key={net} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className={`w-9 h-9 rounded-lg flex items-center justify-center font-extrabold text-xs shrink-0 ${isAdmob ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400' : 'bg-red-500/15 text-red-600 dark:text-red-400'}`}>
                        {isAdmob ? 'AM' : 'YA'}
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">{isAdmob ? 'Google AdMob' : 'Yandex Ads'}</h3>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {isAdmob ? 'play-services-ads:23.3.0' : 'com.yandex.android:mobileads:7.5.0'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      {netCfg.enabled && (
                        <button
                          type="button"
                          onClick={() => setConfig((prev) => ({ ...prev, primaryNetwork: net }))}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                            isPrimary
                              ? 'bg-emerald-600 text-white'
                              : 'border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-500'
                          }`}
                        >
                          {isPrimary ? (isAr ? 'الشبكة الأساسية' : 'Primary') : isAr ? 'تعيين كأساسية' : 'Set Primary'}
                        </button>
                      )}
                      <Switch
                        checked={netCfg.enabled}
                        onChange={(v) => updateNetwork(net, { enabled: v })}
                        ariaLabel={isAdmob ? 'Enable Google AdMob' : 'Enable Yandex Ads'}
                        testId={`monetization-network-${net}`}
                      />
                    </div>
                  </div>

                  {netCfg.enabled && (
                    <div className="space-y-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                            {isAdmob ? (isAr ? 'معرف التطبيق (AdMob App ID)' : 'AdMob App ID') : isAr ? 'معرف التطبيق (Yandex App ID - اختياري)' : 'Yandex App ID (optional)'}
                          </label>
                          {!config.testMode && isAdmob && netCfg.appId && (
                            <span className={`text-[11px] font-semibold ${isValidAdMobAppId(netCfg.appId) ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>
                              {isValidAdMobAppId(netCfg.appId) ? (isAr ? 'صالح' : 'Valid') : isAr ? 'صيغة غير صحيحة' : 'Invalid format'}
                            </span>
                          )}
                        </div>
                        <input
                          dir="ltr"
                          type="text"
                          disabled={config.testMode}
                          value={config.testMode ? testIds.appId : netCfg.appId}
                          onChange={(e) => updateNetwork(net, { appId: e.target.value })}
                          placeholder={isAdmob ? 'ca-app-pub-3940256099942544~3347511713' : isAr ? 'اتركه فارغاً أو أدخل معرف التطبيق' : 'Optional Yandex App ID'}
                          className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] disabled:opacity-70"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {AD_FORMAT_META.filter((f) => config.formats[f.key]).map((fmt) => {
                          const val = netCfg.units[fmt.key];
                          const valid = !val || (isAdmob ? isValidAdMobUnitId(val) : isValidYandexUnitId(val));
                          return (
                            <div key={fmt.key} className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                  {isAr ? fmt.labelAr : fmt.labelEn}
                                </label>
                                {!config.testMode && val && (
                                  <span className={`text-[10px] font-bold ${valid ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>
                                    {valid ? (isAr ? '✓' : 'OK') : isAr ? 'غير صالح' : 'Invalid'}
                                  </span>
                                )}
                              </div>
                              <input
                                dir="ltr"
                                type="text"
                                disabled={config.testMode}
                                value={config.testMode ? testIds.units[fmt.key] : val}
                                onChange={(e) => updateNetworkUnit(net, fmt.key, e.target.value)}
                                placeholder={testIds.units[fmt.key]}
                                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] disabled:opacity-70"
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-5 space-y-4 ${!config.enabled ? 'opacity-65' : ''}`}>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {isAr ? 'إعدادات مواقع ظهور الإعلانات' : 'Ad Placement Settings'}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {isAr ? 'موقع إعلان البانر' : 'Banner Position'}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['bottom', 'top'] as const).map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      onClick={() => updatePlacement({ bannerPosition: pos })}
                      className={`py-2 px-3 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                        config.placements.bannerPosition === pos
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-500'
                      }`}
                    >
                      {pos === 'bottom' ? (isAr ? 'أسفل الشاشة' : 'Bottom') : isAr ? 'أعلى الشاشة' : 'Top'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {isAr ? 'ظهور إعلان ملء الشاشة كل (N) انتقالات (0 = يدوي فقط)' : 'Interstitial every (N) pages (0 = manual only)'}
                </label>
                <input
                  dir="ltr"
                  type="number"
                  min={0}
                  max={30}
                  value={config.placements.interstitialEveryPages}
                  onChange={(e) => updatePlacement({ interstitialEveryPages: Math.max(0, Math.min(30, Number(e.target.value) || 0)) })}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {isAr ? 'الحد الأدنى بين إعلانات ملء الشاشة (ثانية)' : 'Minimum cooldown between interstitials (sec)'}
                </label>
                <input
                  dir="ltr"
                  type="number"
                  min={15}
                  max={600}
                  value={config.placements.interstitialCooldownSec}
                  onChange={(e) => updatePlacement({ interstitialCooldownSec: Math.max(15, Math.min(600, Number(e.target.value) || 60)) })}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {isAr ? 'عنوان زر إعلان المكافأة' : 'Rewarded Ad Button Label'}
                </label>
                <input
                  type="text"
                  value={isAr ? config.placements.rewardedLabelAr : config.placements.rewardedLabelEn}
                  onChange={(e) => updatePlacement(isAr ? { rewardedLabelAr: e.target.value } : { rewardedLabelEn: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              {[
                { label: isAr ? 'عرض البانر تلقائياً' : 'Auto-show Banner', value: config.placements.autoShowBanner, onChange: (v: boolean) => updatePlacement({ autoShowBanner: v }) },
                { label: isAr ? 'إعلان عند فتح التطبيق تلقائياً' : 'Auto-show App Open', value: config.placements.autoShowAppOpenOnLaunch, onChange: (v: boolean) => updatePlacement({ autoShowAppOpenOnLaunch: v }) },
                { label: isAr ? 'عرض البطاقة المدمجة تلقائياً' : 'Auto-show Native Card', value: config.placements.autoShowNativeCard, onChange: (v: boolean) => updatePlacement({ autoShowNativeCard: v }) },
              ].map((opt) => (
                <div key={opt.label} className="flex items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{opt.label}</span>
                  <Switch checked={opt.value} onChange={opt.onChange} ariaLabel={opt.label} />
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="xl:col-span-4 space-y-4 xl:sticky xl:top-20">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-emerald-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {isAr ? 'معاينة مواقع الإعلانات قبل البناء' : 'Pre-Build Placement Preview'}
                </h3>
              </div>
              <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                {config.enabled
                  ? effective
                    ? config.testMode ? (isAr ? 'وضع تجريبي' : 'Test Ads') : isAr ? 'جاهز' : 'Ready'
                    : isAr ? 'بانتظار معرفات' : 'Needs IDs'
                  : isAr ? 'معطل' : 'Disabled'}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17]">
              {([
                { id: 'screen', label: isAr ? 'الواجهة' : 'Main' },
                { id: 'interstitial', label: isAr ? 'ملء الشاشة' : 'Full' },
                { id: 'rewarded', label: isAr ? 'مكافأة' : 'Reward' },
                { id: 'appOpen', label: isAr ? 'الفتح' : 'Open' },
              ] as const).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPreviewMode(m.id)}
                  className={`py-1.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                    previewMode === m.id ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="mx-auto w-[236px] h-[440px] rounded-[28px] border-[6px] border-slate-800 dark:border-slate-700 bg-slate-100 dark:bg-[#0B0F17] flex flex-col overflow-hidden relative shadow-xl">
              <div className="h-5 px-4 flex items-center justify-between text-[9px] font-mono text-slate-500 bg-white/80 dark:bg-slate-900/80 shrink-0">
                <span>9:41</span>
                <span className="flex items-center gap-1"><Smartphone className="w-2.5 h-2.5" /> 5G</span>
              </div>

              {previewMode === 'screen' && effective?.formats.banner && config.placements.bannerPosition === 'top' && (
                <div className="bg-amber-400/20 border-b border-amber-500/40 px-2.5 py-2 text-center shrink-0">
                  <span className="text-[10px] font-bold text-amber-800 dark:text-amber-300">
                    {effective.testMode ? 'TEST BANNER · ' : 'BANNER · '}{effective.primaryNetwork.toUpperCase()}
                  </span>
                </div>
              )}

              <div className="flex-1 p-3.5 flex flex-col justify-between gap-2 overflow-hidden relative">
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center text-[11px] font-bold">
                      {(selectedProject?.name || 'A')[0]?.toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{selectedProject?.name}</p>
                      <p className="text-[9px] font-mono text-slate-500 truncate">{selectedProject?.packageName}</p>
                    </div>
                  </div>
                  <div className="h-16 rounded-xl bg-white dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 p-2.5 space-y-1.5">
                    <div className="h-2.5 w-24 rounded bg-slate-200 dark:bg-slate-700" />
                    <div className="h-2 w-full rounded bg-slate-100 dark:bg-slate-700/60" />
                    <div className="h-2 w-3/4 rounded bg-slate-100 dark:bg-slate-700/60" />
                  </div>
                  {effective?.formats.rewarded && (
                    <div className="rounded-lg bg-emerald-600 text-white text-[10px] font-bold py-2 px-2.5 text-center truncate">
                      <Gift className="w-3 h-3 inline me-1" />
                      {isAr ? config.placements.rewardedLabelAr : config.placements.rewardedLabelEn}
                    </div>
                  )}
                </div>

                {previewMode === 'screen' && effective?.formats.native && (
                  <div className="rounded-xl border border-emerald-500/40 bg-white dark:bg-slate-900 p-2.5 space-y-1.5 shadow-sm">
                    <div className="flex items-center justify-between text-[9px]">
                      <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold">{effective.testMode ? 'TEST AD' : 'AD'}</span>
                      <span className="text-slate-400">{effective.primaryNetwork.toUpperCase()} Native</span>
                    </div>
                    <p className="text-[10px] font-bold text-slate-900 dark:text-white">{isAr ? 'إعلان مدمج متناسق مع المحتوى' : 'Native Sponsored Card'}</p>
                    <div className="inline-block px-2 py-1 rounded bg-emerald-600 text-white text-[9px] font-bold">{isAr ? 'فتح العرض' : 'Open'}</div>
                  </div>
                )}

                {!effective && (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 text-center text-[10px] text-slate-500">
                    {isAr ? 'لا توجد إعلانات نشطة — سيظهر التطبيق بدون أي إعلانات.' : 'No active ads — app displays clean with zero ads.'}
                  </div>
                )}

                {previewMode !== 'screen' && (
                  <div className="absolute inset-0 bg-slate-950/92 text-white p-4 flex flex-col items-center justify-center text-center gap-3">
                    <Sparkles className="w-8 h-8 text-amber-400" />
                    <div className="space-y-1">
                      <p className="text-xs font-extrabold">
                        {previewMode === 'interstitial' ? (isAr ? 'إعلان ملء الشاشة' : 'Interstitial Ad') : previewMode === 'rewarded' ? (isAr ? 'إعلان بمكافأة' : 'Rewarded Ad') : isAr ? 'إعلان فتح التطبيق' : 'App Open Ad'}
                      </p>
                      <p className="text-[10px] text-slate-300">
                        {effective ? `${effective.primaryNetwork.toUpperCase()} · ${effective.testMode ? 'TEST MODE' : 'LIVE'}` : isAr ? 'غير مفعّل لهذا المشروع' : 'Inactive for this project'}
                      </p>
                    </div>
                    <button type="button" onClick={() => setPreviewMode('screen')} className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-[10px] font-bold cursor-pointer">
                      {isAr ? 'إغلاق المعاينة' : 'Close Preview'}
                    </button>
                  </div>
                )}
              </div>

              {previewMode === 'screen' && effective?.formats.banner && config.placements.bannerPosition === 'bottom' && (
                <div className="bg-amber-400/20 border-t border-amber-500/40 px-2.5 py-2 text-center shrink-0">
                  <span className="text-[10px] font-bold text-amber-800 dark:text-amber-300">
                    {effective.testMode ? 'TEST BANNER · ' : 'BANNER · '}{effective.primaryNetwork.toUpperCase()}
                  </span>
                </div>
              )}
            </div>

            <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 p-3.5 space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">{isAr ? 'الشبكات الفعّالة' : 'Active Networks'}</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">{effective ? effective.activeNetworks.join(', ').toUpperCase() : isAr ? 'لا شيء' : 'NONE'}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">{isAr ? 'مسار البناء' : 'Build Engine'}</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">{effective ? 'Gradle (APK / AAB)' : isAr ? 'سريع مباشر (Direct SDK)' : 'Fast Direct SDK'}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">{isAr ? 'اللغات المدعومة' : 'Supported Stacks'}</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">Java · Kotlin · Flutter · HTML/JS</span>
              </div>
            </div>

            {selectedProject && (
              <button
                type="button"
                disabled={hasBlockingErrors}
                onClick={() => onOpenEditor(selectedProject)}
                className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-xs font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5 text-emerald-500" />
                <span>{isAr ? 'فتح المشروع للبناء (APK / AAB)' : 'Open Project to Build (APK / AAB)'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
