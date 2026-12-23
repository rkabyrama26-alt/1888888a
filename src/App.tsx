import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  auth,
  getGoogleRedirectOutcome,
  logOutFirebase,
  syncProjectToFirestore,
  syncUserAccountToFirestore,
  testFirestoreConnection,
} from './lib/firebase.ts';
import type {
  AppProject,
  AppTemplate,
  LanguageCode,
  OrientationMode,
  PlatformAd,
  ProjectStack,
  SplashFrequency,
  StatusBarMode,
  UserProfile,
} from './types/app-builder.ts';
import { apiRequest, setMemoryAuthToken } from './utils/api.ts';
import { uploadSplashMediaFile } from './utils/media-upload.ts';
import { Navbar } from './components/Navbar.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { CreateProjectPage } from './components/CreateProjectPage.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { UserDashboard } from './components/UserDashboard.tsx';
import { IdeWorkspace } from './components/IdeWorkspace.tsx';
import { AdminDashboard, type AdminTabId } from './components/AdminDashboard.tsx';
import { AppStorePage } from './components/AppStorePage.tsx';
import { UrlToAppModal } from './components/UrlToAppModal.tsx';

type ViewScreen = 'landing' | 'create-project' | 'dashboard' | 'editor' | 'admin' | 'store';

export default function App() {
  const [view, setView] = useState<ViewScreen>('landing');
  const [storeAppSlug, setStoreAppSlug] = useState<string | null>(null);
  const [storeInitialTab, setStoreInitialTab] = useState<'browse' | 'my_apps' | 'admin'>('browse');
  const [adminInitialTab, setAdminInitialTab] = useState<AdminTabId>('overview');
  const [themeMode, setThemeMode] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('appbuilder_theme');
    return saved === 'light' ? 'light' : 'dark';
  });
  const [lang, setLang] = useState<LanguageCode>(() => {
    const saved = localStorage.getItem('appbuilder_lang');
    return saved === 'en' ? 'en' : 'ar';
  });

  const [user, setUser] = useState<UserProfile | null>(null);
  const [templates, setTemplates] = useState<AppTemplate[]>([]);
  const [ads, setAds] = useState<PlatformAd[]>([]);
  const [totalAppsCount, setTotalAppsCount] = useState<number | null>(null);
  const [activeProject, setActiveProject] = useState<AppProject | null>(null);
  const [pendingTemplate, setPendingTemplate] = useState<AppTemplate | null>(null);
  const [pendingCreate, setPendingCreate] = useState<{
    stack: ProjectStack;
    name: string;
    packageName: string;
    appIcon?: string;
    appIconThumb?: string;
    fullscreen?: boolean;
    statusBarMode?: StatusBarMode;
    orientationMode?: OrientationMode;
    autoRotateOnVideo?: boolean;
    videoScaleMode?: 'fit' | 'fill';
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
    linkOpenMode?: 'in_app' | 'external' | 'ask';
    downloadManagerEnabled?: boolean;
  } | null>(null);
  const [creatingStack, setCreatingStack] = useState<ProjectStack | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [urlToAppOpen, setUrlToAppOpen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register' | 'admin'>('login');
  const [authInitialError, setAuthInitialError] = useState<unknown>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (themeMode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('appbuilder_theme', themeMode);
  }, [themeMode]);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = lang;
    root.dir = lang === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('appbuilder_lang', lang);
  }, [lang]);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const qView = params.get('view');
      if (qView === 'store') {
        setView('store');
        const slug = params.get('app');
        if (slug) setStoreAppSlug(slug);
        const st = params.get('storeTab');
        if (st === 'my_apps' || st === 'admin' || st === 'browse') {
          setStoreInitialTab(st);
        }
      } else if (qView === 'admin') {
        const at = params.get('adminTab');
        if (at === 'store') {
          setAdminInitialTab('store');
        }
      }
    } catch {
      // ignore malformed URL params
    }
    void testFirestoreConnection();
    apiRequest<{
      templates: AppTemplate[];
      ads: PlatformAd[];
      totalApps?: number;
    }>('/api/public/bootstrap')
      .then((res) => {
        setTemplates(res.templates);
        setAds(res.ads);
        if (typeof res.totalApps === 'number' && Number.isFinite(res.totalApps)) {
          setTotalAppsCount(Math.max(0, Math.floor(res.totalApps)));
        }
      })
      .catch((err) => {
        console.error('Bootstrap error:', err);
      });
  }, []);

  useEffect(() => {
    let active = true;
    void getGoogleRedirectOutcome()
      .then(async ({ credential: cred, error: redirectError }) => {
        if (!active) return;
        if (redirectError) {
          setAuthInitialError(redirectError);
          setAuthInitialMode('login');
          setAuthModalOpen(true);
          return;
        }
        if (!cred) return;
        const idToken = await cred.user.getIdToken();
        const res = await apiRequest<{ token?: string; user: UserProfile }>('/api/auth/google', {
          method: 'POST',
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (!active) return;
        setMemoryAuthToken(res.token || null);
        setUser(res.user);
        void syncUserAccountToFirestore(res.user);
        try {
          const rawPending = sessionStorage.getItem('ab_pending_create');
          if (rawPending) {
            sessionStorage.removeItem('ab_pending_create');
            const parsed = JSON.parse(rawPending) as NonNullable<typeof pendingCreate>;
            if (parsed && parsed.stack && parsed.name && parsed.packageName) {
              await createProjectAndOpenIde(parsed);
              return;
            }
          }
        } catch {
          try { sessionStorage.removeItem('ab_pending_create'); } catch { /* ignore */ }
        }
        setView((prev) => (prev === 'landing' ? 'dashboard' : prev));
      })
      .catch((err) => {
        if (!active) return;
        setAuthInitialError(err);
        setAuthInitialMode('login');
        setAuthModalOpen(true);
      });

    apiRequest<{ user: UserProfile }>('/api/auth/me', { requireAuth: true })
      .then((res) => {
        if (active) setUser(res.user);
      })
      .catch(() => {
        // Not signed in yet
      });

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        try {
          const res = await apiRequest<{ user: UserProfile }>('/api/auth/me', { requireAuth: true });
          if (active) setUser(res.user);
        } catch {
          // ignore
        }
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const createProjectAndOpenIde = async (params: {
    stack: ProjectStack;
    name: string;
    packageName: string;
    appIcon?: string;
    appIconThumb?: string;
    fullscreen?: boolean;
    statusBarMode?: StatusBarMode;
    orientationMode?: OrientationMode;
    autoRotateOnVideo?: boolean;
    videoScaleMode?: 'fit' | 'fill';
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
    linkOpenMode?: 'in_app' | 'external' | 'ask';
    downloadManagerEnabled?: boolean;
  }) => {
    setCreateError(null);
    setCreatingStack(params.stack);
    try {
      const appConfigPayload: Record<string, unknown> = {};
      if (params.appIcon) appConfigPayload.appIcon = params.appIcon;
      if (params.appIconThumb) appConfigPayload.appIconThumb = params.appIconThumb;
      if (params.fullscreen !== undefined) appConfigPayload.fullscreen = params.fullscreen;
      if (params.statusBarMode) appConfigPayload.statusBarMode = params.statusBarMode;
      if (params.orientationMode) appConfigPayload.orientationMode = params.orientationMode;
      if (params.autoRotateOnVideo !== undefined) {
        appConfigPayload.autoRotateOnVideo = params.autoRotateOnVideo;
      }
      if (params.videoScaleMode) {
        appConfigPayload.videoScaleMode = params.videoScaleMode;
      }
      if (params.notificationPromptEnabled !== undefined) {
        appConfigPayload.notificationPromptEnabled = params.notificationPromptEnabled;
      }
      if (params.autoNotificationsEnabled !== undefined) {
        appConfigPayload.autoNotificationsEnabled = params.autoNotificationsEnabled;
      }
      if (params.hideScrollbar !== undefined) {
        appConfigPayload.hideScrollbar = params.hideScrollbar;
      }
      if (params.offlineModeEnabled !== undefined) {
        appConfigPayload.offlineModeEnabled = params.offlineModeEnabled;
      }
      if (params.mediaControlsEnabled !== undefined) {
        appConfigPayload.mediaControlsEnabled = params.mediaControlsEnabled;
      }
      if (params.screenshotProtectionEnabled !== undefined) {
        appConfigPayload.screenshotProtectionEnabled = params.screenshotProtectionEnabled;
      }
      if (params.screenshotProtectedPages !== undefined) {
        appConfigPayload.screenshotProtectedPages = params.screenshotProtectedPages;
      }
      if (params.fileSharingEnabled !== undefined) {
        appConfigPayload.fileSharingEnabled = params.fileSharingEnabled;
      }
      if (params.linkHandlingEnabled !== undefined) {
        appConfigPayload.linkHandlingEnabled = params.linkHandlingEnabled;
      }
      if (params.linkOpenMode) {
        appConfigPayload.linkOpenMode = params.linkOpenMode;
      }
      if (params.downloadManagerEnabled !== undefined) {
        appConfigPayload.downloadManagerEnabled = params.downloadManagerEnabled;
      }
      if (params.splashFrequency) {
        appConfigPayload.splashFrequency = params.splashFrequency;
      }
      if (params.splashEnabled && params.splashPendingFile) {
        const uploaded = await uploadSplashMediaFile(params.splashPendingFile);
        appConfigPayload.splashEnabled = true;
        appConfigPayload.splashMediaUrl = uploaded.url;
        appConfigPayload.splashMediaType = uploaded.mediaType;
        appConfigPayload.splashDurationSec = Math.min(30, Math.max(1, Number(params.splashDurationSec) || 3));
      } else if (params.splashEnabled !== undefined) {
        appConfigPayload.splashEnabled = params.splashEnabled;
      }
      const hasConfig = Object.keys(appConfigPayload).length > 0;
      const res = await apiRequest<{ project: AppProject }>('/api/projects', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          name: params.name,
          stack: params.stack,
          packageName: params.packageName,
          ...(hasConfig ? { appConfig: appConfigPayload } : {}),
        }),
      });
      setActiveProject(res.project);
      void syncProjectToFirestore(res.project);
      setView('editor');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'تعذر إنشاء المشروع.');
    } finally {
      setCreatingStack(null);
    }
  };

  const handleOpenTemplate = async (tpl: AppTemplate) => {
    if (!user) {
      setPendingTemplate(tpl);
      setAuthInitialMode('register');
      setAuthModalOpen(true);
      return;
    }
    try {
      const res = await apiRequest<{ project: AppProject }>('/api/projects', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          name: lang === 'ar' ? tpl.titleAr : tpl.titleEn,
          stack: tpl.stack,
          packageName: `com.appbuilder.${tpl.stack}${Date.now().toString().slice(-3)}`,
          templateId: tpl.id,
        }),
      });
      setActiveProject(res.project);
      void syncProjectToFirestore(res.project);
      setView('editor');
    } catch {
      setView('dashboard');
    }
  };

  const handleCreateFromStack = async (params: {
    stack: ProjectStack;
    name: string;
    packageName: string;
    appIcon?: string;
    appIconThumb?: string;
    fullscreen?: boolean;
    statusBarMode?: StatusBarMode;
    orientationMode?: OrientationMode;
    autoRotateOnVideo?: boolean;
    videoScaleMode?: 'fit' | 'fill';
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
    linkOpenMode?: 'in_app' | 'external' | 'ask';
    downloadManagerEnabled?: boolean;
  }) => {
    if (!user) {
      setPendingCreate(params);
      try {
        const { splashPendingFile: _ignoredFile, ...serializable } = params;
        const json = JSON.stringify(serializable);
        if (json.length < 2_500_000) {
          sessionStorage.setItem('ab_pending_create', json);
        }
      } catch {
        // Ignore storage quota errors
      }
      setAuthInitialMode('register');
      setAuthModalOpen(true);
      return;
    }
    await createProjectAndOpenIde(params);
  };

  const handleSelectStackFromLanding = (stack: ProjectStack) => {
    const defaultName = lang === 'ar' ? `تطبيق ${stack.toUpperCase()}` : `${stack.toUpperCase()} App`;
    const defaultPkg = `com.appbuilder.${stack}${Date.now().toString().slice(-3)}`;
    void handleCreateFromStack({ stack, name: defaultName, packageName: defaultPkg });
  };

  const handleAuthenticated = async (loggedUser: UserProfile, openAdmin = false) => {
    setUser(loggedUser);
    void syncUserAccountToFirestore(loggedUser);
    if (openAdmin && loggedUser.role === 'admin') {
      setView('admin');
      return;
    }
    if (pendingCreate) {
      const cfg = pendingCreate;
      setPendingCreate(null);
      try { sessionStorage.removeItem('ab_pending_create'); } catch { /* ignore */ }
      await createProjectAndOpenIde(cfg);
      return;
    }
    if (pendingTemplate) {
      const tpl = pendingTemplate;
      setPendingTemplate(null);
      await handleOpenTemplate(tpl);
      return;
    }
    setView('dashboard');
  };

  const handleLogout = async () => {
    setMemoryAuthToken(null);
    try { sessionStorage.removeItem('ab_pending_create'); } catch { /* ignore */ }
    await logOutFirebase().catch(() => {});
    setUser(null);
    setActiveProject(null);
    setPendingCreate(null);
    setPendingTemplate(null);
    setCreateError(null);
    setView('landing');
  };

  return (
    <>
      {view === 'landing' && (
        <>
          <Navbar
            lang={lang}
            themeMode={themeMode}
            user={user}
            onToggleTheme={() => setThemeMode((m) => (m === 'dark' ? 'light' : 'dark'))}
            onToggleLang={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
            onNavigateLanding={() => setView('landing')}
            onOpenCreateApp={() => {
              setCreateError(null);
              setView('create-project');
            }}
            onOpenDashboard={() => setView('dashboard')}
            onOpenStore={() => {
              setStoreAppSlug(null);
              setStoreInitialTab('browse');
              setView('store');
            }}
            onOpenAuth={() => {
              setAuthInitialMode('login');
              setAuthModalOpen(true);
            }}
          />
          <LandingPage
            lang={lang}
            user={user}
            templates={templates}
            ads={ads}
            initialTotalApps={totalAppsCount}
            onStartNewApp={() => {
              setCreateError(null);
              setView('create-project');
            }}
            onOpenDashboard={() => setView('dashboard')}
            onSelectStack={handleSelectStackFromLanding}
            onSelectTemplate={(tpl) => void handleOpenTemplate(tpl)}
            onOpenAuth={(mode = 'login') => {
              setAuthInitialMode(mode);
              setAuthModalOpen(true);
            }}
          />
        </>
      )}

      {view === 'create-project' && (
        <CreateProjectPage
          lang={lang}
          themeMode={themeMode}
          busyStack={creatingStack}
          error={createError}
          onToggleTheme={() => setThemeMode((m) => (m === 'dark' ? 'light' : 'dark'))}
          onToggleLang={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
          onBack={() => setView(user ? 'dashboard' : 'landing')}
          onOpenUrlToApp={() => setUrlToAppOpen(true)}
          onCreateWithStack={(params) => void handleCreateFromStack(params)}
        />
      )}

      {view === 'dashboard' && user && (
        <UserDashboard
          user={user}
          themeMode={themeMode}
          lang={lang}
          onToggleTheme={() => setThemeMode((m) => (m === 'dark' ? 'light' : 'dark'))}
          onToggleLang={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
          onOpenCreateProjectPage={() => {
            setCreateError(null);
            setView('create-project');
          }}
          onOpenUrlToApp={() => setUrlToAppOpen(true)}
          onOpenEditor={(proj) => {
            setActiveProject(proj);
            setView('editor');
          }}
          onOpenAdmin={() => {
            setAdminInitialTab('overview');
            setView('admin');
          }}
          onOpenStore={() => {
            setStoreAppSlug(null);
            setStoreInitialTab('browse');
            setView('store');
          }}
          onOpenLanding={() => setView('landing')}
          onUserUpdated={(updated) => setUser(updated)}
          onLogout={() => void handleLogout()}
        />
      )}

      {view === 'editor' && user && activeProject && (
        <IdeWorkspace
          project={activeProject}
          allowAabExport={true}
          lang={lang}
          themeMode={themeMode}
          onToggleLang={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
          onToggleTheme={() => setThemeMode((m) => (m === 'dark' ? 'light' : 'dark'))}
          onBackToDashboard={() => setView('dashboard')}
          onProjectSaved={(updated) => setActiveProject(updated)}
        />
      )}

      {view === 'admin' && user?.role === 'admin' && (
        <AdminDashboard
          initialTab={adminInitialTab}
          onBackToUserDashboard={() => setView('dashboard')}
        />
      )}

      {view === 'store' && (
        <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#030916] text-slate-900 dark:text-slate-100">
          <Navbar
            lang={lang}
            themeMode={themeMode}
            user={user}
            onToggleTheme={() => setThemeMode((m) => (m === 'dark' ? 'light' : 'dark'))}
            onToggleLang={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
            onNavigateLanding={() => setView('landing')}
            onOpenCreateApp={() => {
              setCreateError(null);
              setView('create-project');
            }}
            onOpenDashboard={() => setView('dashboard')}
            onOpenStore={() => {
              setStoreAppSlug(null);
              setStoreInitialTab('browse');
              setView('store');
            }}
            onOpenAuth={() => {
              setAuthInitialMode('login');
              setAuthModalOpen(true);
            }}
          />
          <AppStorePage
            user={user}
            initialAppSlug={storeAppSlug}
            initialTab={storeInitialTab}
            onRequireAuth={() => {
              setAuthInitialMode('login');
              setAuthModalOpen(true);
            }}
          />
        </div>
      )}

      <AuthModal
        isOpen={authModalOpen}
        initialMode={authInitialMode}
        initialError={authInitialError}
        lang={lang}
        onClose={() => {
          setAuthModalOpen(false);
          setAuthInitialError(null);
        }}
        onAuthenticated={(u, openAdmin) => {
          setAuthInitialError(null);
          void handleAuthenticated(u, openAdmin);
        }}
      />

      <UrlToAppModal
        isOpen={urlToAppOpen}
        lang={lang}
        isAuthenticated={Boolean(user)}
        onClose={() => setUrlToAppOpen(false)}
        onRequireAuth={() => {
          setUrlToAppOpen(false);
          setAuthInitialMode('login');
          setAuthModalOpen(true);
        }}
        onProjectCreated={(proj) => {
          setActiveProject(proj);
          setView('editor');
        }}
      />
    </>
  );
}
