import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { StoreApp, StoreAppCategory, UserProfile } from '../types/app-builder.ts';
import { apiRequest } from '../utils/api.ts';
import {
  formatBytesAr,
  formatDateAr,
  getStoreCategoryLabel,
  getStoreStatusMeta,
  STORE_CATEGORIES,
} from '../utils/store-categories.ts';
import { StoreAppDetail } from './StoreAppDetail.tsx';
import { StoreSubmitModal } from './StoreSubmitModal.tsx';
import { StoreAdminPanel } from './StoreAdminPanel.tsx';
import storeHeroBanner from '../assets/images/store_hero_banner_1797880849348.jpg';

type StoreTab = 'browse' | 'my_apps' | 'admin';

interface AppStorePageProps {
  user: UserProfile | null;
  initialAppSlug?: string | null;
  initialTab?: StoreTab;
  onRequireAuth: () => void;
}

export const AppStorePage: React.FC<AppStorePageProps> = ({
  user,
  initialAppSlug = null,
  initialTab = 'browse',
  onRequireAuth,
}) => {
  const [tab, setTab] = useState<StoreTab>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<StoreAppCategory | 'all'>('all');

  const [loading, setLoading] = useState(true);
  const [apps, setApps] = useState<StoreApp[]>([]);
  const [featured, setFeatured] = useState<StoreApp[]>([]);
  const [latest, setLatest] = useState<StoreApp[]>([]);
  const [mostDownloaded, setMostDownloaded] = useState<StoreApp[]>([]);
  const [categoryCounts, setCategoryCounts] = useState<Record<string, number>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [myApps, setMyApps] = useState<StoreApp[]>([]);
  const [myAppsLoading, setMyAppsLoading] = useState(false);

  const [activeApp, setActiveApp] = useState<StoreApp | null>(null);
  const [submitModal, setSubmitModal] = useState<{
    mode: 'new' | 'update';
    targetApp?: StoreApp | null;
  } | null>(null);

  const loadStore = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      if (selectedCategory !== 'all') params.set('category', selectedCategory);
      const data = await apiRequest<{
        apps: StoreApp[];
        featured: StoreApp[];
        latest: StoreApp[];
        mostDownloaded: StoreApp[];
        categoryCounts: Record<string, number>;
      }>(`/api/store/apps?${params.toString()}`);
      setApps(data.apps || []);
      setFeatured(data.featured || []);
      setLatest(data.latest || []);
      setMostDownloaded(data.mostDownloaded || []);
      setCategoryCounts(data.categoryCounts || {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل تطبيقات المتجر.');
    } finally {
      setLoading(false);
    }
  }, [searchQuery, selectedCategory]);

  const loadMyApps = useCallback(async () => {
    if (!user) {
      setMyApps([]);
      return;
    }
    setMyAppsLoading(true);
    try {
      const data = await apiRequest<{ apps: StoreApp[] }>('/api/store/my-apps', {
        requireAuth: true,
      });
      setMyApps(data.apps || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل تطبيقاتك.');
    } finally {
      setMyAppsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadStore();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadStore]);

  useEffect(() => {
    if (tab === 'my_apps' && user) {
      void loadMyApps();
    }
  }, [tab, user, loadMyApps]);

  const openAppDetail = useCallback(async (slugOrId: string | number) => {
    setError('');
    try {
      const data = await apiRequest<{ app: StoreApp }>(
        `/api/store/apps/${encodeURIComponent(String(slugOrId))}`,
      );
      setActiveApp(data.app);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر فتح صفحة التطبيق.');
    }
  }, []);

  useEffect(() => {
    if (initialAppSlug) {
      void openAppDetail(initialAppSlug);
    }
  }, [initialAppSlug, openAppDetail]);

  const openSubmitNew = () => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setSubmitModal({ mode: 'new' });
  };

  const handleSuccess = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 5500);
    void loadStore();
    if (user) void loadMyApps();
  };

  const isFiltering = Boolean(searchQuery.trim()) || selectedCategory !== 'all';

  const renderAppTile = (app: StoreApp, badgeText?: string) => (
    <button
      key={app.id}
      type="button"
      onClick={() => void openAppDetail(app.slug)}
      className="group text-start flex flex-col h-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] p-4 hover:border-cyan-500/60 hover:shadow-lg hover:shadow-cyan-500/5 transition cursor-pointer"
    >
      <div className="flex items-start gap-3.5">
        <div className="h-16 w-16 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 shrink-0">
          <img
            src={app.iconThumbUrl || app.iconUrl}
            alt={app.appName}
            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
            referrerPolicy="no-referrer"
          />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate group-hover:text-cyan-600 dark:group-hover:text-cyan-400 transition">
            {app.appName}
          </h3>
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {app.developerName}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {getStoreCategoryLabel(app.category)} · {formatBytesAr(app.apkSizeBytes)}
          </div>
        </div>
      </div>

      <p className="mt-3 text-xs text-slate-600 dark:text-slate-400 leading-5 line-clamp-2 flex-1">
        {app.shortDescription}
      </p>

      <div className="mt-3.5 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 text-[11px]">
        <span className="text-slate-500 dark:text-slate-400 tabular-nums inline-flex items-center gap-1">
          <Download className="h-3 w-3" />
          {app.downloadsCount.toLocaleString('en-US')}
        </span>
        <span className="font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums" dir="ltr">
          {badgeText || `v${app.versionName}`}
        </span>
      </div>
    </button>
  );

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 py-8 space-y-8" dir="rtl">
      {activeApp ? (
        <StoreAppDetail
          app={activeApp}
          onBack={() => setActiveApp(null)}
          onDownloadSuccess={(appId) => {
            setActiveApp((prev) =>
              prev && prev.id === appId
                ? { ...prev, downloadsCount: prev.downloadsCount + 1 }
                : prev,
            );
            void loadStore();
          }}
        />
      ) : (
        <>
          {/* Hero Banner */}
          <section className="relative overflow-hidden rounded-3xl border border-slate-800 bg-[#070B12] text-white">
            <img
              src={storeHeroBanner}
              alt="متجر تطبيقات App Builder"
              className="absolute inset-0 h-full w-full object-cover opacity-55"
            />
            <div className="absolute inset-0 bg-gradient-to-l from-[#070B12]/95 via-[#070B12]/80 to-[#070B12]/40" />

            <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6 p-7 sm:p-10">
              <div className="max-w-xl space-y-3">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-cyan-300">
                  <Sparkles className="h-4 w-4" />
                  <span>App Builder Store</span>
                </div>
                <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight">
                  متجر التطبيقات الرسمي
                </h1>
                <p className="text-sm text-slate-300 leading-7">
                  اكتشف التطبيقات المبنية عبر المنصة، أو ارفع تطبيقك يدوياً ليتم فحصه ومراجعته ونشره لجميع المستخدمين بتوقيع موثّق وتحديثات متوافقة.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={openSubmitNew}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-5 py-3 text-sm font-bold transition cursor-pointer whitespace-nowrap shadow-lg shadow-emerald-500/20"
                >
                  <Plus className="h-4 w-4" />
                  رفع تطبيق جديد
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!user) {
                      onRequireAuth();
                      return;
                    }
                    setTab('my_apps');
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 hover:bg-white/15 backdrop-blur px-5 py-3 text-sm font-semibold text-white transition cursor-pointer whitespace-nowrap"
                >
                  <Package className="h-4 w-4" />
                  تطبيقاتي
                </button>
              </div>
            </div>
          </section>

          {/* Navigation Tabs + Search */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setTab('browse')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap shrink-0 cursor-pointer ${
                  tab === 'browse'
                    ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                استكشاف المتجر
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!user) {
                    onRequireAuth();
                    return;
                  }
                  setTab('my_apps');
                }}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap shrink-0 cursor-pointer ${
                  tab === 'my_apps'
                    ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                تطبيقاتي
              </button>
              {user?.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => setTab('admin')}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap shrink-0 cursor-pointer ${
                    tab === 'admin'
                      ? 'bg-slate-900 text-white dark:bg-emerald-500 dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  مراجعة الإدارة
                </button>
              )}
            </div>

            {tab === 'browse' && (
              <div className="relative w-full md:w-80">
                <Search className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ابحث عن تطبيق أو مطور..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D131D] pr-10 pl-4 py-2.5 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
                />
              </div>
            )}
          </div>

          {notice && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* TAB: BROWSE */}
          {tab === 'browse' && (
            <div className="space-y-10">
              {/* Categories Strip */}
              <div className="flex items-center gap-2 overflow-x-auto pb-2">
                <button
                  type="button"
                  onClick={() => setSelectedCategory('all')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedCategory === 'all'
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-400 dark:hover:border-slate-600'
                  }`}
                >
                  الكل
                </button>
                {STORE_CATEGORIES.map((cat) => {
                  const count = categoryCounts[cat.id] || 0;
                  const active = selectedCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategory(cat.id)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-400 dark:hover:border-slate-600'
                      }`}
                    >
                      {cat.labelAr}
                      {count > 0 ? ` (${count})` : ''}
                    </button>
                  );
                })}
              </div>

              {loading ? (
                <div className="py-16 flex items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="h-5 w-5 animate-spin" />
                  جاري تحميل التطبيقات...
                </div>
              ) : isFiltering ? (
                <section className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      نتائج البحث ({apps.length})
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSelectedCategory('all');
                      }}
                      className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                    >
                      إعادة ضبط التصفية
                    </button>
                  </div>
                  {apps.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
                      لا توجد تطبيقات مطابقة لبحثك حالياً.
                    </div>
                  ) : (
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                      {apps.map((a) => renderAppTile(a))}
                    </div>
                  )}
                </section>
              ) : apps.length === 0 ? (
                <div className="rounded-3xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/50 dark:bg-[#0D131D]/50 px-6 py-16 text-center space-y-4">
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border border-cyan-500/20">
                    <Upload className="h-7 w-7" />
                  </div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    كن أول من ينشر تطبيقه في متجر App Builder
                  </h2>
                  <p className="mx-auto max-w-md text-sm text-slate-500 dark:text-slate-400 leading-7">
                    ارفع ملف APK مع أيقونة التطبيق وثلاث صور على الأقل، وبعد مراجعة الإدارة يظهر تطبيقك مباشرة لجميع زوار المتجر.
                  </p>
                  <button
                    type="button"
                    onClick={openSubmitNew}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-6 py-3 text-sm font-bold transition cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    رفع أول تطبيق
                  </button>
                </div>
              ) : (
                <>
                  {featured.length > 0 && (
                    <section className="space-y-4">
                      <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                        التطبيقات المميزة
                      </h2>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                        {featured.map((a) => renderAppTile(a))}
                      </div>
                    </section>
                  )}

                  {mostDownloaded.length > 0 && (
                    <section className="space-y-4">
                      <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                        الأكثر تحميلاً
                      </h2>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                        {mostDownloaded.map((a) => renderAppTile(a))}
                      </div>
                    </section>
                  )}

                  <section className="space-y-4">
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      أحدث التطبيقات المضافة
                    </h2>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                      {latest.map((a) => renderAppTile(a))}
                    </div>
                  </section>
                </>
              )}
            </div>
          )}

          {/* TAB: MY APPS (DEVELOPER ACCOUNT) */}
          {tab === 'my_apps' && (
            <section className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    تطبيقاتي في المتجر
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    تابع حالة المراجعة، عدد التحميلات، وأرسل تحديثات جديدة لتطبيقاتك
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openSubmitNew}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2.5 text-xs font-bold transition cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  رفع تطبيق جديد
                </button>
              </div>

              {myAppsLoading ? (
                <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="h-5 w-5 animate-spin" />
                  جاري تحميل تطبيقاتك...
                </div>
              ) : myApps.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-12 text-center space-y-3">
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    لم تقم برفع أي تطبيق إلى المتجر بعد.
                  </p>
                  <button
                    type="button"
                    onClick={openSubmitNew}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-5 py-2.5 text-xs font-bold transition cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    ارفع تطبيقك الأول
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Compact Developer Stats */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      { label: 'إجمالي المرفوعة', val: myApps.length },
                      { label: 'المنشورة', val: myApps.filter((a) => a.status === 'approved').length },
                      { label: 'قيد المراجعة', val: myApps.filter((a) => a.status === 'pending_review').length },
                      {
                        label: 'إجمالي التحميلات',
                        val: myApps.reduce((sum, a) => sum + (a.downloadsCount || 0), 0),
                      },
                    ].map((s) => (
                      <div
                        key={s.label}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] p-4"
                      >
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {s.label}
                        </div>
                        <div className="text-xl font-extrabold text-slate-900 dark:text-white tabular-nums mt-1">
                          {s.val.toLocaleString('en-US')}
                        </div>
                      </div>
                    ))}
                  </div>

                  {myApps.map((app) => {
                    const statusMeta = getStoreStatusMeta(app.status);
                    const pendingUpdates = (app.updates || []).filter(
                      (u) => u.status === 'pending_review',
                    );
                    const rejectedUpdates = (app.updates || []).filter(
                      (u) => u.status === 'rejected',
                    );
                    return (
                      <article
                        key={app.id}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131D] p-5 space-y-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="flex items-start gap-3.5 min-w-0">
                            <img
                              src={app.iconThumbUrl || app.iconUrl}
                              alt={app.appName}
                              className="h-14 w-14 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                              referrerPolicy="no-referrer"
                            />
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                                  {app.appName}
                                </h3>
                                <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${statusMeta.className}`}>
                                  {statusMeta.labelAr}
                                </span>
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums flex flex-wrap gap-x-2">
                                <span dir="ltr">v{app.versionName} ({app.versionCode})</span>
                                <span>·</span>
                                <span>{app.downloadsCount.toLocaleString('en-US')} تحميل</span>
                                <span>·</span>
                                <span>آخر تحديث: {formatDateAr(app.lastUpdatedAt)}</span>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void openAppDetail(app.id)}
                              className="rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                            >
                              معاينة
                            </button>
                            {app.status === 'approved' && (
                              <button
                                type="button"
                                onClick={() => setSubmitModal({ mode: 'update', targetApp: app })}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white px-3.5 py-2 text-xs font-bold cursor-pointer whitespace-nowrap"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                                رفع تحديث جديد
                              </button>
                            )}
                          </div>
                        </div>

                        {app.status === 'rejected' && app.rejectionReason && (
                          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                            سبب الرفض: {app.rejectionReason}
                          </div>
                        )}

                        {pendingUpdates.length > 0 && (
                          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200">
                            يوجد تحديث بانتظار مراجعة الإدارة: <span dir="ltr">v{pendingUpdates[0].versionName}</span>
                          </div>
                        )}

                        {rejectedUpdates.length > 0 && (
                          <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300">
                            آخر تحديث مرفوض (<span dir="ltr">v{rejectedUpdates[0].versionName}</span>):{' '}
                            {rejectedUpdates[0].rejectionReason || 'يرجى مراجعة التوافق والبيانات'}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* TAB: ADMIN */}
          {tab === 'admin' && user?.role === 'admin' && <StoreAdminPanel />}
        </>
      )}

      {submitModal && (
        <StoreSubmitModal
          mode={submitModal.mode}
          targetApp={submitModal.targetApp}
          defaultDeveloperName={user?.username || ''}
          onClose={() => setSubmitModal(null)}
          onSuccess={handleSuccess}
        />
      )}
    </div>
  );
};
