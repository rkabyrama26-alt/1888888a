import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Layers,
  Megaphone,
  MessageSquare,
  Package,
  Plus,
  Server,
  Shield,
  Store,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AppTemplate,
  PlatformAd,
  ProjectStack,
  SupportTicket,
} from '../types/app-builder.ts';
import { apiRequest } from '../utils/api.ts';
import { StoreAdminPanel } from './StoreAdminPanel.tsx';

export type AdminTabId = 'overview' | 'store' | 'users' | 'projects' | 'builds' | 'templates' | 'ads' | 'tickets';

interface AdminDashboardProps {
  onBackToUserDashboard: () => void;
  initialTab?: AdminTabId;
}

interface AdminOverview {
  stats: {
    usersCount: number;
    projectsCount: number;
    buildsCount: number;
    templatesCount: number;
    openTicketsCount: number;
  };
  serverTelemetry: {
    platform: string;
    arch: string;
    nodeVersion: string;
    cpuCount: number;
    memoryTotalMb: number;
    memoryUsedMb: number;
    memoryUsagePct: number;
  };
}

export function AdminDashboard({ onBackToUserDashboard, initialTab = 'overview' }: AdminDashboardProps) {
  const [tab, setTab] = useState<AdminTabId>(initialTab);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [usersList, setUsersList] = useState<Array<{ id: number; email: string; username: string; role: string; status: string }>>([]);
  const [projectsList, setProjectsList] = useState<Array<{ id: number; name: string; stack: string; packageName: string; versionName: string; status: string; ownerEmail: string }>>([]);
  const [buildsList, setBuildsList] = useState<Array<{ id: number; appName: string; stack: string; format: string; buildMode: string; status: string; ownerEmail: string }>>([]);
  const [templatesList, setTemplatesList] = useState<AppTemplate[]>([]);
  const [adsList, setAdsList] = useState<PlatformAd[]>([]);
  const [ticketsList, setTicketsList] = useState<SupportTicket[]>([]);

  const [tplStack, setTplStack] = useState<ProjectStack>('kotlin');
  const [tplTitleAr, setTplTitleAr] = useState('');
  const [tplDescAr, setTplDescAr] = useState('');

  const [adTitle, setAdTitle] = useState('');
  const [adBadge, setAdBadge] = useState('App Builder');
  const [adTargetUrl, setAdTargetUrl] = useState('#templates');

  const loadAll = async () => {
    const [ov, us, pr, bu, tp, ad, tk] = await Promise.all([
      apiRequest<AdminOverview>('/api/admin/overview', { requireAuth: true }),
      apiRequest<{ users: typeof usersList }>('/api/admin/users', { requireAuth: true }),
      apiRequest<{ projects: typeof projectsList }>('/api/admin/projects', { requireAuth: true }),
      apiRequest<{ builds: typeof buildsList }>('/api/admin/builds', { requireAuth: true }),
      apiRequest<{ templates: AppTemplate[] }>('/api/admin/templates', { requireAuth: true }),
      apiRequest<{ ads: PlatformAd[] }>('/api/admin/ads', { requireAuth: true }),
      apiRequest<{ tickets: SupportTicket[] }>('/api/admin/tickets', { requireAuth: true }),
    ]);
    setOverview(ov);
    setUsersList(us.users);
    setProjectsList(pr.projects);
    setBuildsList(bu.builds);
    setTemplatesList(tp.templates);
    setAdsList(ad.ads);
    setTicketsList(tk.tickets);
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleToggleUserStatus = async (u: { id: number; status: string }) => {
    const next = u.status === 'active' ? 'suspended' : 'active';
    await apiRequest(`/api/admin/users/${u.id}`, {
      method: 'PATCH',
      requireAuth: true,
      body: JSON.stringify({ status: next }),
    });
    await loadAll();
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/admin/templates', {
      method: 'POST',
      requireAuth: true,
      body: JSON.stringify({
        stack: tplStack,
        titleAr: tplTitleAr,
        descriptionAr: tplDescAr,
      }),
    });
    setTplTitleAr('');
    setTplDescAr('');
    await loadAll();
  };

  const handleDeleteTemplate = async (id: number) => {
    await apiRequest(`/api/admin/templates/${id}`, { method: 'DELETE', requireAuth: true });
    await loadAll();
  };

  const handleCreateAd = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/admin/ads', {
      method: 'POST',
      requireAuth: true,
      body: JSON.stringify({
        title: adTitle,
        badgeText: adBadge,
        targetUrl: adTargetUrl,
        placement: 'landing_banner',
      }),
    });
    setAdTitle('');
    await loadAll();
  };

  const handleToggleAd = async (ad: PlatformAd) => {
    await apiRequest(`/api/admin/ads/${ad.id}`, {
      method: 'PATCH',
      requireAuth: true,
      body: JSON.stringify({ isActive: !ad.isActive }),
    });
    await loadAll();
  };

  const handleDeleteAd = async (id: number) => {
    await apiRequest(`/api/admin/ads/${id}`, { method: 'DELETE', requireAuth: true });
    await loadAll();
  };

  const handleUpdateTicket = async (id: number, status: string) => {
    await apiRequest(`/api/admin/tickets/${id}`, {
      method: 'PATCH',
      requireAuth: true,
      body: JSON.stringify({ status }),
    });
    await loadAll();
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-[#111723]/95 backdrop-blur-md px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-600/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <Shield className="w-4 h-4 text-emerald-500" />
          </div>
          <h1 className="font-bold text-sm sm:text-base truncate">لوحة إدارة App Builder</h1>
        </div>
        <button
          type="button"
          onClick={onBackToUserDashboard}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
        >
          <ArrowRight className="w-4 h-4" />
          <span>العودة إلى المشاريع</span>
        </button>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {[
            { id: 'overview' as const, label: 'نظرة عامة', icon: Server },
            { id: 'store' as const, label: 'متجر التطبيقات', icon: Store },
            { id: 'users' as const, label: 'المستخدمون', icon: Users },
            { id: 'projects' as const, label: 'المشاريع', icon: Layers },
            { id: 'builds' as const, label: 'سجل البناء', icon: Package },
            { id: 'templates' as const, label: 'القوالب', icon: Plus },
            { id: 'ads' as const, label: 'الإعلانات', icon: Megaphone },
            { id: 'tickets' as const, label: 'تذاكر الدعم', icon: MessageSquare },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  tab === item.id
                    ? 'bg-emerald-600 text-white'
                    : 'bg-white dark:bg-[#111723] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {tab === 'overview' && overview && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
              {[
                { label: 'المستخدمون', val: overview.stats.usersCount },
                { label: 'المشاريع', val: overview.stats.projectsCount },
                { label: 'عمليات البناء', val: overview.stats.buildsCount },
                { label: 'القوالب', val: overview.stats.templatesCount },
                { label: 'تذاكر مفتوحة', val: overview.stats.openTicketsCount },
              ].map((s) => (
                <div
                  key={s.label}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-4"
                >
                  <p className="text-xs text-slate-500 dark:text-slate-400">{s.label}</p>
                  <p className="text-2xl font-extrabold font-mono tabular-nums mt-1 text-slate-900 dark:text-white">
                    {s.val}
                  </p>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-5">
              <h2 className="text-sm font-bold mb-3 flex items-center gap-2">
                <Server className="w-4 h-4 text-emerald-500" />
                <span>بيئة الخادم وموارد البناء</span>
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div>
                  <p className="text-slate-500 dark:text-slate-400">النظام والمعمارية</p>
                  <p dir="ltr" className="font-mono font-semibold mt-0.5">
                    {overview.serverTelemetry.platform} / {overview.serverTelemetry.arch}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">إصدار Node.js</p>
                  <p dir="ltr" className="font-mono font-semibold mt-0.5">
                    {overview.serverTelemetry.nodeVersion}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">الأنوية المتاحة</p>
                  <p className="font-mono tabular-nums font-semibold mt-0.5">
                    {overview.serverTelemetry.cpuCount} CPU
                  </p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">استخدام الذاكرة</p>
                  <p dir="ltr" className="font-mono tabular-nums font-semibold mt-0.5">
                    {overview.serverTelemetry.memoryUsedMb} / {overview.serverTelemetry.memoryTotalMb} MB ({overview.serverTelemetry.memoryUsagePct}%)
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'users' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] divide-y divide-slate-200 dark:divide-slate-800">
            {usersList.map((u) => (
              <div key={u.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {u.username} <span className="font-mono text-emerald-600 dark:text-emerald-400">({u.role})</span>
                  </p>
                  <p dir="ltr" className="text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                    {u.email} · {u.status}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleToggleUserStatus(u)}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold self-start sm:self-auto shrink-0"
                >
                  {u.status === 'active' ? 'إيقاف الحساب' : 'تفعيل الحساب'}
                </button>
              </div>
            ))}
          </div>
        )}

        {tab === 'projects' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] divide-y divide-slate-200 dark:divide-slate-800">
            {projectsList.map((p) => (
              <div key={p.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {p.name} <span className="font-mono text-emerald-600 dark:text-emerald-400">[{p.stack}]</span>
                  </p>
                  <p dir="ltr" className="text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                    {p.packageName} · v{p.versionName} · {p.ownerEmail}
                  </p>
                </div>
                <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0">{p.status}</span>
              </div>
            ))}
          </div>
        )}

        {tab === 'builds' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] divide-y divide-slate-200 dark:divide-slate-800">
            {buildsList.map((b) => (
              <div key={b.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {b.appName} — {b.format.toUpperCase()} ({b.buildMode})
                  </p>
                  <p dir="ltr" className="text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                    {b.stack} · {b.ownerEmail}
                  </p>
                </div>
                <span
                  className={`font-mono font-semibold shrink-0 ${
                    b.status === 'completed'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : b.status === 'failed'
                        ? 'text-red-500'
                        : 'text-amber-500'
                  }`}
                >
                  {b.status}
                </span>
              </div>
            ))}
          </div>
        )}

        {tab === 'templates' && (
          <div className="space-y-4">
            <form
              onSubmit={(e) => void handleCreateTemplate(e)}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-4 grid grid-cols-1 md:grid-cols-4 gap-3"
            >
              <select
                value={tplStack}
                onChange={(e) => setTplStack(e.target.value as ProjectStack)}
                className="px-3 py-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              >
                <option value="kotlin">Kotlin</option>
                <option value="java">Java</option>
                <option value="flutter">Flutter (Dart)</option>
                <option value="web">Web (HTML/CSS/JS)</option>
              </select>
              <input
                type="text"
                required
                value={tplTitleAr}
                onChange={(e) => setTplTitleAr(e.target.value)}
                placeholder="عنوان القالب"
                className="px-3 py-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
              <input
                type="text"
                required
                value={tplDescAr}
                onChange={(e) => setTplDescAr(e.target.value)}
                placeholder="وصف مختصر"
                className="px-3 py-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
              <button type="submit" className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold">
                إضافة قالب
              </button>
            </form>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] divide-y divide-slate-200 dark:divide-slate-800">
              {templatesList.map((tpl) => (
                <div key={tpl.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold">
                      {tpl.titleAr} <span className="font-mono text-emerald-500">[{tpl.stack}]</span>
                    </p>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">{tpl.descriptionAr}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteTemplate(tpl.id)}
                    aria-label="حذف القالب"
                    className="text-red-500 hover:bg-red-500/10 p-2 rounded-lg shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'ads' && (
          <div className="space-y-4">
            <form
              onSubmit={(e) => void handleCreateAd(e)}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-4 grid grid-cols-1 md:grid-cols-4 gap-3"
            >
              <input
                type="text"
                required
                value={adTitle}
                onChange={(e) => setAdTitle(e.target.value)}
                placeholder="عنوان الإعلان أو التنبيه"
                className="px-3 py-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
              <input
                type="text"
                value={adBadge}
                onChange={(e) => setAdBadge(e.target.value)}
                placeholder="الوسم (مثال: تحديث)"
                className="px-3 py-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
              <input
                type="text"
                dir="ltr"
                value={adTargetUrl}
                onChange={(e) => setAdTargetUrl(e.target.value)}
                placeholder="#templates"
                className="px-3 py-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] font-mono"
              />
              <button type="submit" className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold">
                إضافة إعلان
              </button>
            </form>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] divide-y divide-slate-200 dark:divide-slate-800">
              {adsList.map((a) => (
                <div key={a.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white">{a.title}</p>
                    <p className="text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                      {a.badgeText} · {a.clicks} clicks · {a.isActive ? 'Active' : 'Paused'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleToggleAd(a)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                    >
                      {a.isActive ? 'إيقاف' : 'تفعيل'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteAd(a.id)}
                      aria-label="حذف الإعلان"
                      className="text-red-500 hover:bg-red-500/10 p-2 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'tickets' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] divide-y divide-slate-200 dark:divide-slate-800">
            {ticketsList.map((t) => (
              <div key={t.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {t.subject} — {t.name} (<span dir="ltr" className="font-mono">{t.email}</span>)
                  </p>
                  <p className="text-slate-500 dark:text-slate-400 mt-1">{t.message}</p>
                </div>
                <select
                  value={t.status}
                  onChange={(e) => void handleUpdateTicket(t.id, e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] self-start sm:self-auto shrink-0"
                >
                  <option value="open">مفتوحة</option>
                  <option value="in_progress">قيد المعالجة</option>
                  <option value="resolved">تم الحل</option>
                  <option value="closed">مغلقة</option>
                </select>
              </div>
            ))}
          </div>
        )}

        {tab === 'store' && <StoreAdminPanel />}
      </div>
    </div>
  );
}
