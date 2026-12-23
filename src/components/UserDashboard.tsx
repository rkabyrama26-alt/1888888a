import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Copy,
  Download,
  FolderGit2,
  Globe,
  KeyRound,
  LogOut,
  Moon,
  Package,
  Plus,
  Search,
  Shield,
  Store,
  Sun,
  Trash2,
  Upload,
  User as UserIcon,
  X,
} from 'lucide-react';
import type {
  AppBuild,
  AppProject,
  LanguageCode,
  ProjectStack,
  UserProfile,
} from '../types/app-builder.ts';
import { apiRequest, downloadBuildArtifact } from '../utils/api.ts';
import { dedupeProjects } from '../utils/builder-logic.ts';
import {
  deleteProjectFromFirestore,
  syncProjectToFirestore,
} from '../lib/firebase.ts';
import { AppManageModal } from './AppManageModal.tsx';
import { MonetizationSection } from './MonetizationSection.tsx';
import { StackBadgeIcon } from './StackIcons.tsx';

interface UserDashboardProps {
  user: UserProfile;
  themeMode: 'dark' | 'light';
  lang: LanguageCode;
  onToggleTheme: () => void;
  onToggleLang: () => void;
  onOpenCreateProjectPage: () => void;
  onOpenUrlToApp?: () => void;
  onOpenEditor: (project: AppProject) => void;
  onOpenAdmin: () => void;
  onOpenStore?: () => void;
  onOpenLanding: () => void;
  onUserUpdated: (updated: UserProfile) => void;
  onLogout: () => void;
}

export function UserDashboard({
  user,
  themeMode,
  lang,
  onToggleTheme,
  onToggleLang,
  onOpenCreateProjectPage,
  onOpenUrlToApp,
  onOpenEditor,
  onOpenAdmin,
  onOpenStore,
  onOpenLanding,
  onUserUpdated,
  onLogout,
}: UserDashboardProps) {
  const isAr = lang === 'ar';

  const [tab, setTab] = useState<'projects' | 'builds' | 'monetization' | 'profile'>('projects');
  const [projectsList, setProjectsList] = useState<AppProject[]>([]);
  const [buildsList, setBuildsList] = useState<AppBuild[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [stackFilter, setStackFilter] = useState<'all' | ProjectStack>('all');

  // Import ZIP drawer state
  const [showImport, setShowImport] = useState(false);
  const [importName, setImportName] = useState('');
  const [importPkg, setImportPkg] = useState(`com.appbuilder.imp${Math.floor(100 + Math.random() * 899)}`);
  const [importZipBase64, setImportZipBase64] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importing, setImporting] = useState(false);

  // Manage Modal (Analytics / Push / OTA) & Safe Delete Confirmation
  const [manageProject, setManageProject] = useState<AppProject | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AppProject | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Profile
  const [username, setUsername] = useState(user.username);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  const loadWorkspaceData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [pRes, bRes] = await Promise.all([
        apiRequest<{ projects: AppProject[] }>('/api/projects', { requireAuth: true }),
        apiRequest<{ builds: AppBuild[] }>('/api/builds', { requireAuth: true }),
      ]);
      setProjectsList(dedupeProjects(pRes.projects));
      setBuildsList(bRes.builds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error loading workspace');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadWorkspaceData();
  }, []);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projectsList.filter((p) => {
      if (stackFilter !== 'all' && p.stack !== stackFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.packageName.toLowerCase().includes(q) ||
        p.stack.toLowerCase().includes(q)
      );
    });
  }, [projectsList, searchQuery, stackFilter]);

  const handleZipFilePick = (file: File | undefined) => {
    if (!file) return;
    setImportFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setImportZipBase64(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleImportZip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importZipBase64) return;
    setImporting(true);
    setError(null);
    try {
      const res = await apiRequest<{ project: AppProject }>('/api/projects/import-zip', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          name: importName.trim() || 'Imported App',
          packageName: importPkg.trim().toLowerCase(),
          zipBase64: importZipBase64,
        }),
      });
      setProjectsList((prev) => dedupeProjects([res.project, ...prev]));
      void syncProjectToFirestore(res.project);
      setShowImport(false);
      onOpenEditor(res.project);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ZIP import failed');
    } finally {
      setImporting(false);
    }
  };

  const handleDuplicate = async (projId: number) => {
    try {
      const res = await apiRequest<{ project: AppProject }>(`/api/projects/${projId}/duplicate`, {
        method: 'POST',
        requireAuth: true,
      });
      setProjectsList((prev) => dedupeProjects([res.project, ...prev]));
      void syncProjectToFirestore(res.project);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Duplicate failed');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setError(null);
    const targetId = deleteTarget.id;
    const targetPkg = deleteTarget.packageName;
    try {
      await apiRequest(`/api/projects/${targetId}`, { method: 'DELETE', requireAuth: true });
      await deleteProjectFromFirestore(targetId, targetPkg).catch(() => {});
      // Purge any cached client storage entries tied to the deleted project or packageName
      for (const store of [window.localStorage, window.sessionStorage]) {
        try {
          const keysToRemove: string[] = [];
          for (let i = 0; i < store.length; i++) {
            const k = store.key(i);
            if (!k) continue;
            if (
              k.includes(targetPkg) ||
              k.includes(`proj_${targetId}`) ||
              k.includes(`project_${targetId}`) ||
              k.includes(`_${targetId}_`)
            ) {
              keysToRemove.push(k);
            }
          }
          for (const k of keysToRemove) store.removeItem(k);
        } catch {
          // ignore storage access errors
        }
      }
      setProjectsList((prev) => prev.filter((p) => p.id !== targetId));
      setBuildsList((prev) => prev.filter((b) => b.projectId !== targetId));
      if (manageProject?.id === targetId) setManageProject(null);
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileNotice(null);
    try {
      const res = await apiRequest<{ user: UserProfile }>('/api/auth/profile', {
        method: 'PATCH',
        requireAuth: true,
        body: JSON.stringify({ username }),
      });
      onUserUpdated(res.user);
      setProfileNotice(isAr ? 'تم تحديث الاسم بنجاح.' : 'Profile updated.');
    } catch (err) {
      setProfileNotice(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileNotice(null);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setProfileNotice(isAr ? 'تم تحديث كلمة المرور بنجاح.' : 'Password changed.');
    } catch (err) {
      setProfileNotice(err instanceof Error ? err.message : 'Password change failed');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      {/* Workspace Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#111723]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onOpenLanding}
            className="flex items-center gap-2.5 font-extrabold text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src="/assets/brand/appbuilder-icon.png"
              alt="App Builder"
              className="w-8 h-8 rounded-lg object-contain shrink-0"
            />
            <span className="text-base sm:text-lg">App Builder</span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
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
              <span>{isAr ? 'EN' : 'AR'}</span>
            </button>
            {onOpenStore && (
              <button
                type="button"
                onClick={onOpenStore}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
              >
                <Store className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{isAr ? 'المتجر' : 'Store'}</span>
              </button>
            )}
            {user.role === 'admin' && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap"
              >
                <Shield className="w-3.5 h-3.5 text-emerald-400" />
                <span className="hidden sm:inline">{isAr ? 'الإدارة' : 'Admin'}</span>
              </button>
            )}
            <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-xs">
              <UserIcon className="w-3.5 h-3.5 text-emerald-500" />
              <span className="font-semibold max-w-[140px] truncate">{user.username}</span>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 transition-colors whitespace-nowrap"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">{isAr ? 'خروج' : 'Logout'}</span>
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Tabs + Actions */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#111723] border border-slate-200 dark:border-slate-800 overflow-x-auto">
            {[
              { id: 'projects' as const, label: isAr ? `المشاريع (${projectsList.length})` : `Projects (${projectsList.length})` },
              { id: 'builds' as const, label: isAr ? `البناء والتنزيلات (${buildsList.length})` : `Builds (${buildsList.length})` },
              { id: 'monetization' as const, label: isAr ? 'تحقيق الأرباح والإعلانات' : 'Monetization & Ads' },
              { id: 'profile' as const, label: isAr ? 'الحساب' : 'Account' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  tab === item.id
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {onOpenUrlToApp && (
              <button
                type="button"
                onClick={onOpenUrlToApp}
                data-testid="dashboard-url-to-app-btn"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-bold transition-colors whitespace-nowrap"
              >
                <Globe className="w-4 h-4" />
                <span>{isAr ? 'تحويل موقع إلى تطبيق' : 'URL to App'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowImport((v) => !v)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723] hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Upload className="w-4 h-4 text-emerald-500" />
              <span>{isAr ? 'استيراد ZIP' : 'Import ZIP'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenCreateProjectPage}
              data-testid="dashboard-new-project-btn"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{isAr ? 'إنشاء مشروع جديد' : 'New Project'}</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
            {error}
          </div>
        )}

        {/* Import ZIP Drawer */}
        {showImport && (
          <form
            onSubmit={(e) => void handleImportZip(e)}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-5 space-y-4"
          >
            <h2 className="text-sm font-bold">{isAr ? 'استيراد كود مشروع من ملف ZIP' : 'Import Project Source from ZIP'}</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <input
                type="text"
                required
                value={importName}
                onChange={(e) => setImportName(e.target.value)}
                placeholder={isAr ? 'اسم المشروع' : 'Project Name'}
                className="px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
              <input
                dir="ltr"
                type="text"
                required
                value={importPkg}
                onChange={(e) => setImportPkg(e.target.value)}
                className="px-3 py-2.5 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
              <label className="px-3 py-2.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-xs flex items-center justify-center cursor-pointer hover:border-emerald-500">
                <span className="truncate">{importFileName || (isAr ? 'اختر أرشيف .zip' : 'Select .zip file')}</span>
                <input type="file" accept=".zip" className="hidden" onChange={(e) => handleZipFilePick(e.target.files?.[0])} />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={importing || !importZipBase64}
                className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold"
              >
                {importing ? (isAr ? 'جاري الاستيراد...' : 'Importing...') : isAr ? 'استيراد وفتح في IDE' : 'Import & Open'}
              </button>
            </div>
          </form>
        )}

        {/* Projects List */}
        {tab === 'projects' && (
          <div className="space-y-4">
            {/* Search & Stack Filter Bar */}
            {projectsList.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute top-3 start-3" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={isAr ? 'ابحث باسم التطبيق أو Package Name...' : 'Search by app name or package...'}
                    className="w-full ps-9 pe-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-white dark:bg-[#111723] border border-slate-200 dark:border-slate-800 overflow-x-auto">
                  {(['all', 'java', 'kotlin', 'flutter', 'web'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStackFilter(st)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        stackFilter === st
                          ? 'bg-slate-900 dark:bg-slate-800 text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {st === 'all' ? (isAr ? 'الكل' : 'All') : st === 'web' ? 'HTML/JS' : st.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-44 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-5" />
                ))}
              </div>
            ) : projectsList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723] p-10 text-center space-y-4">
                <FolderGit2 className="w-10 h-10 text-slate-400 mx-auto" />
                <div className="space-y-1">
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {isAr ? 'لا توجد مشاريع برمجية بعد' : 'No Projects Yet'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isAr
                      ? 'أنشئ مشروعك الأول باختيار Java أو Kotlin أو Flutter أو HTML/CSS/JS.'
                      : 'Create your first project with Java, Kotlin, Flutter, or HTML/CSS/JS.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenCreateProjectPage}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>{isAr ? 'إنشاء مشروع جديد' : 'Create New Project'}</span>
                </button>
              </div>
            ) : filteredProjects.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                {isAr ? 'لا توجد مشاريع مطابقة للبحث.' : 'No matching projects found.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredProjects.map((proj) => (
                  <div
                    key={proj.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-5 flex flex-col justify-between space-y-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {proj.appConfig?.appIcon ? (
                            <img
                              src={proj.appConfig.appIcon}
                              alt={proj.name}
                              className="w-8 h-8 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            />
                          ) : (
                            <StackBadgeIcon stack={proj.stack} className="w-6 h-6 shrink-0" />
                          )}
                          <span className="text-xs font-mono font-semibold uppercase text-slate-600 dark:text-slate-300">
                            {proj.stack}
                          </span>
                        </div>
                        <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                          v{proj.versionName} ({proj.versionCode})
                        </span>
                      </div>

                      <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">{proj.name}</h3>
                      <p dir="ltr" className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                        {proj.packageName}
                      </p>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>
                          {proj.files.length} {isAr ? 'ملفات' : 'files'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">OTA v{proj.appConfig?.otaVersion || 1}</span>
                        {proj.signingSummary?.hasCustomKeystore && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                              <KeyRound className="w-3 h-3" /> Keystore
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                      <button
                        type="button"
                        onClick={() => onOpenEditor(proj)}
                        className="flex-1 py-2.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors whitespace-nowrap"
                      >
                        {isAr ? 'فتح في IDE' : 'Open IDE'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setManageProject(proj)}
                        data-testid={`dashboard-manage-btn-${proj.id}`}
                        title={isAr ? 'الإشعارات والإحصائيات' : 'Push & Analytics'}
                        aria-label={isAr ? 'الإشعارات والإحصائيات' : 'Push & Analytics'}
                        className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-emerald-500 text-xs font-semibold transition-colors whitespace-nowrap"
                      >
                        <BarChart3 className="w-4 h-4 text-emerald-500" />
                        <span className="hidden sm:inline">{isAr ? 'إدارة' : 'Manage'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDuplicate(proj.id)}
                        title={isAr ? 'نسخ' : 'Duplicate'}
                        aria-label={isAr ? 'نسخ المشروع' : 'Duplicate project'}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(proj)}
                        data-testid={`dashboard-delete-btn-${proj.id}`}
                        title={isAr ? 'حذف' : 'Delete'}
                        aria-label={isAr ? 'حذف المشروع' : 'Delete project'}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-500 hover:bg-red-500/10 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Builds List */}
        {tab === 'builds' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] overflow-hidden">
            {buildsList.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                <Package className="w-9 h-9 mx-auto mb-2 text-slate-400" />
                {isAr ? 'لا توجد عمليات بناء حتى الآن.' : 'No build history yet.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {buildsList.map((b) => (
                  <div key={b.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-bold text-slate-900 dark:text-white">{b.appName}</span>
                        <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {b.stack.toUpperCase()} · {b.format.toUpperCase()} ({b.buildMode})
                        </span>
                      </div>
                      <p dir="ltr" className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {b.packageName} · v{b.versionName} ({b.versionCode}) · {b.status}
                        {b.fileSizeBytes ? ` · ${(b.fileSizeBytes / 1024).toFixed(1)} KB` : ''}
                      </p>
                    </div>
                    {b.status === 'completed' && b.fileName && (
                      <button
                        type="button"
                        onClick={() => void downloadBuildArtifact(b.id, b.fileName || `${b.packageName}.${b.format}`)}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shrink-0 transition-colors"
                      >
                        <Download className="w-4 h-4" />
                        <span>{isAr ? 'تنزيل' : 'Download'}</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Monetization & Ads */}
        {tab === 'monetization' && (
          <MonetizationSection
            projects={projectsList}
            lang={lang}
            onProjectUpdated={(updated) => {
              setProjectsList((prev) =>
                dedupeProjects(prev.map((p) => (p.id === updated.id ? updated : p))),
              );
              void syncProjectToFirestore(updated);
            }}
            onOpenEditor={(proj) => onOpenEditor(proj)}
          />
        )}

        {/* Profile */}
        {tab === 'profile' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <form
              onSubmit={(e) => void handleUpdateProfile(e)}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-6 space-y-4"
            >
              <h3 className="font-bold text-base">{isAr ? 'الملف الشخصي' : 'Developer Profile'}</h3>
              <div>
                <label className="block text-xs text-slate-500 mb-1">{isAr ? 'البريد الإلكتروني' : 'Email'}</label>
                <input
                  type="text"
                  disabled
                  value={user.email}
                  className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0B0F17] opacity-70"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">{isAr ? 'اسم المطور' : 'Username'}</label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
              <button type="submit" className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors">
                {isAr ? 'حفظ الاسم' : 'Save Profile'}
              </button>
            </form>

            <form
              onSubmit={(e) => void handleChangePassword(e)}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] p-6 space-y-4"
            >
              <h3 className="font-bold text-base">{isAr ? 'تغيير كلمة المرور' : 'Change Password'}</h3>
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder={isAr ? 'كلمة المرور الحالية' : 'Current Password'}
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={isAr ? 'كلمة المرور الجديدة (8+ أحرف)' : 'New Password (8+ chars)'}
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
              <button type="submit" className="px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition-colors">
                {isAr ? 'تحديث كلمة المرور' : 'Update Password'}
              </button>
              {profileNotice && <p className="text-xs text-emerald-600 dark:text-emerald-400">{profileNotice}</p>}
            </form>
          </div>
        )}
      </div>

      {/* App Management Modal (Analytics + Push Notifications + OTA) */}
      <AppManageModal
        isOpen={Boolean(manageProject)}
        project={manageProject}
        lang={lang}
        onClose={() => setManageProject(null)}
        onProjectUpdated={(updated) => {
          setManageProject(updated);
          setProjectsList((prev) => dedupeProjects(prev.map((p) => (p.id === updated.id ? updated : p))));
          void syncProjectToFirestore(updated);
        }}
        onOpenBuild={() => {
          if (manageProject) {
            onOpenEditor(manageProject);
          }
        }}
      />

      {/* Safe Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-project-title"
          data-testid="confirm-delete-modal"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111723] border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-500/15 text-red-500 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="delete-project-title" className="text-base font-extrabold text-slate-900 dark:text-white">
                    {isAr ? 'تأكيد حذف المشروع' : 'Confirm Project Deletion'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {deleteTarget.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {isAr
                ? `هل أنت متأكد من الحذف النهائي؟ سيتم حذف "${deleteTarget.name}" (${deleteTarget.packageName}) وكل بياناته وملفاته نهائياً بدون سلة محذوفات.`
                : `Are you sure you want to permanently delete "${deleteTarget.name}" (${deleteTarget.packageName}) and all its data, builds, and files? This cannot be undone.`}
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                data-testid="confirm-delete-cancel"
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                data-testid="confirm-delete-submit"
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white text-xs font-bold transition-colors"
              >
                {deleting ? (isAr ? 'جاري الحذف النهائي...' : 'Deleting...') : isAr ? 'حذف نهائي' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className="mt-10 border-t border-slate-200 dark:border-slate-800/80 py-5 text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3">
            <div className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-300">
              <img
                src="/assets/brand/appbuilder-icon.png"
                alt="App Builder"
                className="w-5 h-5 rounded object-contain shrink-0"
              />
              <span>App Builder</span>
            </div>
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
