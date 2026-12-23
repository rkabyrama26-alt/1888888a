import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlarmClock,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bell,
  Check,
  Clock,
  Code2,
  Columns2,
  Download,
  EyeOff,
  FileCode2,
  FilePlus2,
  Film,
  FolderTree,
  Globe,
  ImagePlus,
  KeyRound,
  Layers,
  Loader2,
  Moon,
  Music,
  Package,
  PanelLeft,
  Pencil,
  Play,
  Plus,
  Rocket,
  RotateCw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AppProject,
  BuildDiagnostic,
  IdeProjectMetadata,
  LanguageCode,
  OrientationMode,
  ProjectFile,
  ProjectStack,
  StatusBarMode,
} from '../types/app-builder.ts';
import { apiRequest, getMemoryAuthToken } from '../utils/api.ts';
import { auth, syncProjectToFirestore } from '../lib/firebase.ts';
import { AdvancedAppServicesCard } from './AdvancedAppServicesCard.tsx';
import { SmartServicesPanel } from './SmartServicesPanel.tsx';
import { syncSmartServiceHelperFiles } from '../utils/smart-services-codegen.ts';
import {
  injectGradleDependency,
  injectPubspecDependency,
  lintProjectFileStatic,
  parseGradleDependencies,
  parsePubspecDependencies,
  removeGradleDependency,
  removePubspecDependency,
  sanitizeProjectFilePath,
  searchProjectFiles,
} from '../utils/builder-logic.ts';
import { convertImageFileToAppIcon } from '../utils/icon-helper.ts';
import { uploadAppIconFile, uploadSplashMediaFile } from '../utils/media-upload.ts';
import { AppManageModal } from './AppManageModal.tsx';
import { CodeMirrorEditor } from './CodeMirrorEditor.tsx';
import { KeystoreModal } from './KeystoreModal.tsx';
import { BuildModal } from './BuildModal.tsx';
import { PhonePreviewPane } from './PhonePreviewPane.tsx';
import { StackBadgeIcon } from './StackIcons.tsx';

interface IdeWorkspaceProps {
  project: AppProject;
  allowAabExport: boolean;
  lang: LanguageCode;
  themeMode: 'dark' | 'light';
  onToggleLang?: () => void;
  onToggleTheme?: () => void;
  onBackToDashboard: () => void;
  onProjectSaved: (updated: AppProject) => void;
}

type RailTab = 'files' | 'search' | 'deps' | 'sdk' | 'smart';
type BottomTab = 'problems' | 'console';
type WorkspaceMode = 'code' | 'split' | 'phone';

const STACK_LABEL: Record<ProjectStack, string> = {
  kotlin: 'Kotlin',
  java: 'Java',
  flutter: 'Flutter',
  web: 'HTML / CSS / JS',
};

const COMMON_PERMISSIONS = [
  { id: 'android.permission.INTERNET', labelAr: 'الإنترنت والشبكة', labelEn: 'Internet Access', runtime: false },
  { id: 'android.permission.ACCESS_NETWORK_STATE', labelAr: 'حالة الاتصال', labelEn: 'Network State', runtime: false },
  { id: 'android.permission.POST_NOTIFICATIONS', labelAr: 'الإشعارات', labelEn: 'Notifications', runtime: true },
  { id: 'android.permission.CAMERA', labelAr: 'الكاميرا', labelEn: 'Camera', runtime: true },
  { id: 'android.permission.RECORD_AUDIO', labelAr: 'الميكروفون والصوت', labelEn: 'Microphone Audio', runtime: true },
  { id: 'android.permission.ACCESS_FINE_LOCATION', labelAr: 'الموقع الجغرافي الدقيق', labelEn: 'Fine Location', runtime: true },
  { id: 'android.permission.READ_MEDIA_IMAGES', labelAr: 'قراءة الصور والملفات', labelEn: 'Read Media Images', runtime: true },
];

const GRADLE_PRESETS = [
  'androidx.appcompat:appcompat:1.7.0',
  'com.google.android.material:material:1.12.0',
  'androidx.recyclerview:recyclerview:1.3.2',
  'com.squareup.okhttp3:okhttp:4.12.0',
];

const FLUTTER_PRESETS = [
  'http: ^1.2.2',
  'shared_preferences: ^2.3.2',
  'provider: ^6.1.2',
  'url_launcher: ^6.3.0',
];

export function IdeWorkspace({
  project,
  allowAabExport,
  lang,
  themeMode,
  onToggleLang,
  onToggleTheme,
  onBackToDashboard,
  onProjectSaved,
}: IdeWorkspaceProps) {
  const isAr = lang === 'ar';

  const [projectName, setProjectName] = useState(project.name);
  const [packageName, setPackageName] = useState(project.packageName);
  const [versionName, setVersionName] = useState(project.versionName);
  const [versionCode, setVersionCode] = useState(project.versionCode);
  const [files, setFiles] = useState<ProjectFile[]>(project.files);
  const [appConfig, setAppConfig] = useState<IdeProjectMetadata>(project.appConfig);
  const [signingSummary, setSigningSummary] = useState(project.signingSummary);

  const initialEntry =
    project.files.find((f) => f.path === project.appConfig.entryFile)?.path ||
    project.files[0]?.path ||
    '';

  const [openTabs, setOpenTabs] = useState<string[]>(initialEntry ? [initialEntry] : []);
  const [activeFilePath, setActiveFilePath] = useState<string>(initialEntry);
  const [focusLine, setFocusLine] = useState<number | null>(null);

  const [railTab, setRailTab] = useState<RailTab>('files');
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('split');
  const [bottomTab, setBottomTab] = useState<BottomTab>('problems');
  const [bottomOpen, setBottomOpen] = useState(false);

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusIsError, setStatusIsError] = useState(false);
  const [consoleLines, setConsoleLines] = useState<string[]>([
    `[${new Date().toLocaleTimeString()}] App Builder IDE initialized (${project.stack.toUpperCase()} · ${project.packageName})`,
  ]);

  // File operations
  const [newFileName, setNewFileName] = useState('');
  const [addingFile, setAddingFile] = useState(false);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState('');

  // Search
  const [searchQuery, setSearchQuery] = useState('');

  // Dependencies
  const [customDep, setCustomDep] = useState('');

  // Modals & Live Publishing
  const [keystoreModalOpen, setKeystoreModalOpen] = useState(false);
  const [buildModalOpen, setBuildModalOpen] = useState(false);
  const [manageModalOpen, setManageModalOpen] = useState(false);
  const [manageModalInitialTab, setManageModalInitialTab] = useState<'analytics' | 'notifications' | 'ota' | 'icon'>('analytics');
  const [publishingOta, setPublishingOta] = useState(false);
  const [identityUpdatedBanner, setIdentityUpdatedBanner] = useState(false);
  const [splashUploading, setSplashUploading] = useState(false);
  const [iconUploading, setIconUploading] = useState(false);
  const [serverSavedLabel, setServerSavedLabel] = useState<string | null>(null);
  const [splashTriggerNonce, setSplashTriggerNonce] = useState(0);
  const [permissionTestRequest, setPermissionTestRequest] = useState<{
    permission: string;
    nonce: number;
  } | null>(null);
  const [siteRechecking, setSiteRechecking] = useState(false);
  const [siteToggling, setSiteToggling] = useState(false);

  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveInFlightRef = useRef<Promise<boolean> | null>(null);
  const iconUploadingRef = useRef(false);
  const splashUploadingRef = useRef(false);
  const appConfigRef = useRef<IdeProjectMetadata>(appConfig);
  const filesRef = useRef<ProjectFile[]>(files);
  const iconInputRef = useRef<HTMLInputElement | null>(null);
  const splashInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    appConfigRef.current = appConfig;
  }, [appConfig]);

  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  const cancelPendingAutoSave = () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  };

  const setNotice = (msg: string | null, isError = false) => {
    setStatusMessage(msg);
    setStatusIsError(Boolean(msg && isError));
  };

  const appendLog = (line: string) => {
    setConsoleLines((prev) => [...prev.slice(-80), `[${new Date().toLocaleTimeString()}] ${line}`]);
  };

  const handleAppIconUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    cancelPendingAutoSave();
    iconUploadingRef.current = true;
    setIconUploading(true);
    setNotice(isAr ? 'جاري رفع وحفظ أيقونة التطبيق...' : 'Uploading & saving app icon...', false);
    const prevConfig = appConfigRef.current;
    try {
      // Wait for any in-flight save to finish first so it cannot overwrite the new icon
      if (saveInFlightRef.current) {
        await saveInFlightRef.current.catch(() => false);
      }
      cancelPendingAutoSave();
      let nextIcon: string;
      let nextThumb: string | undefined;
      try {
        const uploaded = await uploadAppIconFile(file, project.id);
        nextIcon = uploaded.url;
        nextThumb = uploaded.webpUrl || uploaded.thumbUrl;
        appendLog(`Uploaded fast icon: ${uploaded.url}`);
      } catch (uploadErr) {
        const errMsg = uploadErr instanceof Error ? uploadErr.message : 'Icon upload failed';
        appendLog(`Server icon upload error: ${errMsg}`);
        if (/تسجيل الدخول|unauth|401/i.test(errMsg)) {
          throw new Error(
            isAr
              ? 'يرجى تسجيل الدخول أولاً ليتم رفع وحفظ أيقونة التطبيق.'
              : 'Please sign in first to upload and save your app icon.',
          );
        }
        const fallbackDataUrl = await convertImageFileToAppIcon(file, 256);
        if (!/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml|bmp)/i.test(fallbackDataUrl)) {
          throw new Error(errMsg);
        }
        nextIcon = fallbackDataUrl;
        nextThumb = undefined;
        appendLog('Updated app icon image (256x256 PNG fallback)');
      }
      const nextConfig: IdeProjectMetadata = {
        ...appConfigRef.current,
        appIcon: nextIcon,
        appIconThumb: nextThumb,
      };
      appConfigRef.current = nextConfig;
      setAppConfig(nextConfig);
      cancelPendingAutoSave();
      const savedOk = await saveProject({ appConfig: nextConfig });
      if (!savedOk) {
        appConfigRef.current = prevConfig;
        setAppConfig(prevConfig);
        throw new Error(
          isAr
            ? 'تم اختيار الصورة لكن تعذر حفظها على الخادم. يرجى التحقق من الاتصال والمحاولة مجدداً.'
            : 'Image was selected but failed to save to server. Please retry.',
        );
      }
      setNotice(isAr ? 'تم رفع أيقونة التطبيق وحفظها بنجاح' : 'App icon uploaded & saved', false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Icon upload error';
      setNotice(msg, true);
      appendLog(`Icon upload failed: ${msg}`);
    } finally {
      iconUploadingRef.current = false;
      setIconUploading(false);
    }
  };

  const handleRemoveAppIcon = async () => {
    cancelPendingAutoSave();
    iconUploadingRef.current = true;
    setIconUploading(true);
    try {
      if (saveInFlightRef.current) {
        await saveInFlightRef.current.catch(() => false);
      }
      cancelPendingAutoSave();
      const res = await apiRequest<{ project: AppProject; serverSavedAt?: string }>(
        `/api/projects/${project.id}`,
        {
          method: 'PATCH',
          requireAuth: true,
          body: JSON.stringify({
            appConfig: { appIcon: null, appIconThumb: null },
          }),
        },
      );
      appConfigRef.current = res.project.appConfig;
      setAppConfig(res.project.appConfig);
      onProjectSaved(res.project);
      void syncProjectToFirestore(res.project);
      setDirty(false);
      setNotice(isAr ? 'تم حذف أيقونة التطبيق نهائياً' : 'App icon permanently removed', false);
      appendLog('Permanently removed app icon from DB & storage.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Icon remove error';
      setNotice(msg, true);
      appendLog(`Icon remove failed: ${msg}`);
    } finally {
      iconUploadingRef.current = false;
      setIconUploading(false);
    }
  };

  const handleSplashMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    cancelPendingAutoSave();
    splashUploadingRef.current = true;
    setSplashUploading(true);
    const prevConfig = appConfigRef.current;
    try {
      if (saveInFlightRef.current) {
        await saveInFlightRef.current.catch(() => false);
      }
      cancelPendingAutoSave();
      const uploaded = await uploadSplashMediaFile(file, project.id);
      const nextConfig: IdeProjectMetadata = {
        ...appConfigRef.current,
        splashEnabled: true,
        splashMediaUrl: uploaded.url,
        splashMediaType: uploaded.mediaType,
        splashDurationSec: Math.min(30, Math.max(1, Number(appConfigRef.current.splashDurationSec) || 3)),
      };
      appConfigRef.current = nextConfig;
      setAppConfig(nextConfig);
      setSplashTriggerNonce((n) => n + 1);
      const savedOk = await saveProject({ appConfig: nextConfig });
      if (!savedOk) {
        appConfigRef.current = prevConfig;
        setAppConfig(prevConfig);
        throw new Error(
          isAr
            ? 'تم رفع شاشة الدخولية لكن تعذر حفظها على الخادم.'
            : 'Splash media uploaded but failed to save.',
        );
      }
      setNotice(isAr ? 'تم رفع شاشة الدخولية وحفظها' : 'Splash media uploaded & saved', false);
      appendLog(`Uploaded splash ${uploaded.mediaType}: ${uploaded.url}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Splash upload error';
      setNotice(msg, true);
      appendLog(`Splash upload failed: ${msg}`);
    } finally {
      splashUploadingRef.current = false;
      setSplashUploading(false);
    }
  };

  const handleRemoveSplashMedia = async () => {
    cancelPendingAutoSave();
    splashUploadingRef.current = true;
    setSplashUploading(true);
    try {
      if (saveInFlightRef.current) {
        await saveInFlightRef.current.catch(() => false);
      }
      cancelPendingAutoSave();
      const res = await apiRequest<{ project: AppProject; serverSavedAt?: string }>(
        `/api/projects/${project.id}`,
        {
          method: 'PATCH',
          requireAuth: true,
          body: JSON.stringify({
            appConfig: { splashEnabled: false, splashMediaUrl: null, splashMediaType: null },
          }),
        },
      );
      appConfigRef.current = res.project.appConfig;
      setAppConfig(res.project.appConfig);
      onProjectSaved(res.project);
      void syncProjectToFirestore(res.project);
      setDirty(false);
      setNotice(isAr ? 'تم حذف الشاشة الدخولية نهائياً' : 'Splash media permanently removed', false);
      appendLog('Permanently removed splash media from DB & storage.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Splash remove error';
      setNotice(msg, true);
      appendLog(`Splash remove failed: ${msg}`);
    } finally {
      splashUploadingRef.current = false;
      setSplashUploading(false);
    }
  };

  useEffect(() => {
    setProjectName(project.name);
    setPackageName(project.packageName);
    setVersionName(project.versionName);
    setVersionCode(project.versionCode);
    setFiles(project.files);
    setAppConfig(project.appConfig);
    setSigningSummary(project.signingSummary);
    const entry =
      project.files.find((f) => f.path === project.appConfig.entryFile)?.path ||
      project.files[0]?.path ||
      '';
    setOpenTabs(entry ? [entry] : []);
    setActiveFilePath(entry);
    setDirty(false);
  }, [project.id]);

  const activeFile = useMemo(
    () => files.find((f) => f.path === activeFilePath) || null,
    [files, activeFilePath],
  );

  const allDiagnostics = useMemo<BuildDiagnostic[]>(() => {
    return files.flatMap((f) => lintProjectFileStatic(f));
  }, [files]);

  const activeFileDiagnostics = useMemo(
    () => allDiagnostics.filter((d) => d.file === activeFilePath),
    [allDiagnostics, activeFilePath],
  );

  const searchResults = useMemo(
    () => (searchQuery.trim().length >= 2 ? searchProjectFiles(files, searchQuery) : []),
    [files, searchQuery],
  );

  const gradleFile = useMemo(
    () => files.find((f) => f.path === 'app/build.gradle' || f.path.endsWith('/build.gradle')),
    [files],
  );

  const pubspecFile = useMemo(() => files.find((f) => f.path === 'pubspec.yaml'), [files]);

  const parsedDeps = useMemo(() => {
    if (project.stack === 'flutter' && pubspecFile) {
      return parsePubspecDependencies(pubspecFile.content);
    }
    if ((project.stack === 'java' || project.stack === 'kotlin') && gradleFile) {
      return parseGradleDependencies(gradleFile.content);
    }
    return appConfig.dependencies || [];
  }, [project.stack, pubspecFile, gradleFile, appConfig.dependencies]);

  const saveProject = async (override?: {
    versionName?: string;
    versionCode?: number;
    files?: ProjectFile[];
    appConfig?: IdeProjectMetadata;
  }): Promise<boolean> => {
    cancelPendingAutoSave();
    const run = (async (): Promise<boolean> => {
      setSaving(true);
      setNotice(null, false);
      try {
        const res = await apiRequest<{
          project: AppProject;
          identityChanged?: boolean;
          serverSavedAt?: string;
          otaPending?: boolean;
        }>(
          `/api/projects/${project.id}`,
          {
            method: 'PATCH',
            requireAuth: true,
            body: JSON.stringify({
              name: projectName,
              packageName,
              versionName: override?.versionName ?? versionName,
              versionCode: override?.versionCode ?? versionCode,
              files: override?.files ?? filesRef.current,
              appConfig: override?.appConfig ?? appConfigRef.current,
            }),
          },
        );
        setSigningSummary(res.project.signingSummary);
        appConfigRef.current = res.project.appConfig;
        setAppConfig(res.project.appConfig);
        setDirty(false);
        onProjectSaved(res.project);
        void syncProjectToFirestore(res.project);
        const savedTime = res.serverSavedAt
          ? new Date(res.serverSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setServerSavedLabel(savedTime);
        setNotice(isAr ? `تم الحفظ ${savedTime}` : `Saved ${savedTime}`, false);
        appendLog(`Saved project on server (${res.project.files.length} files, v${res.project.versionName})`);
        if (res.otaPending) {
          appendLog('Changes saved safely — click "Live OTA" to push updates to devices.');
        }
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Save error';
        setNotice(msg, true);
        appendLog(`Save failed: ${msg}`);
        return false;
      } finally {
        setSaving(false);
      }
    })();
    saveInFlightRef.current = run;
    try {
      return await run;
    } finally {
      if (saveInFlightRef.current === run) {
        saveInFlightRef.current = null;
      }
    }
  };

  const handlePublishOta = async () => {
    setPublishingOta(true);
    setNotice(null, false);
    try {
      const res = await apiRequest<{
        project: AppProject;
        otaVersion: number;
        identityChanged?: boolean;
      }>(`/api/projects/${project.id}/publish-ota`, {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          name: projectName,
          files,
          appConfig,
        }),
      });
      appConfigRef.current = res.project.appConfig;
      setAppConfig(res.project.appConfig);
      setSigningSummary(res.project.signingSummary);
      setDirty(false);
      onProjectSaved(res.project);
      void syncProjectToFirestore(res.project);
      if (res.identityChanged) {
        setIdentityUpdatedBanner(true);
      }
      const msg = isAr ? `تم نشر التحديث المباشر OTA v${res.otaVersion}` : `Published OTA v${res.otaVersion}`;
      setNotice(msg, false);
      appendLog(`Published live OTA v${res.otaVersion} to active apps & previews.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OTA publish error';
      setNotice(msg, true);
      appendLog(`OTA publish failed: ${msg}`);
    } finally {
      setPublishingOta(false);
    }
  };

  // Debounced auto-save after edits (never fire while an icon/splash upload is running)
  useEffect(() => {
    if (!dirty || iconUploading || splashUploading) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      if (iconUploadingRef.current || splashUploadingRef.current) return;
      void saveProject();
    }, 3500);
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [dirty, files, appConfig, projectName, packageName, iconUploading, splashUploading]);

  const openFile = (filePath: string, line?: number) => {
    if (!openTabs.includes(filePath)) {
      setOpenTabs((prev) => [...prev, filePath]);
    }
    setActiveFilePath(filePath);
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setSidebarOpen(false);
    }
    if (line) {
      setFocusLine(line);
      setTimeout(() => setFocusLine(null), 300);
    }
  };

  const closeTab = (filePath: string) => {
    const nextTabs = openTabs.filter((t) => t !== filePath);
    setOpenTabs(nextTabs);
    if (activeFilePath === filePath) {
      setActiveFilePath(nextTabs[nextTabs.length - 1] || '');
    }
  };

  const updateActiveFileContent = (nextContent: string) => {
    setFiles((prev) =>
      prev.map((f) => (f.path === activeFilePath ? { ...f, content: nextContent } : f)),
    );
    setDirty(true);
  };

  const handleCreateFile = (e: React.FormEvent) => {
    e.preventDefault();
    const safe = sanitizeProjectFilePath(newFileName);
    if (!safe) {
      setStatusMessage(isAr ? 'مسار الملف غير صالح.' : 'Invalid file path.');
      return;
    }
    if (files.some((f) => f.path === safe)) {
      setStatusMessage(isAr ? 'يوجد ملف بنفس المسار مسبقاً.' : 'File already exists.');
      return;
    }
    const starterContent = safe.endsWith('.kt')
      ? `package ${packageName}\n\nclass NewHelper {\n  fun hello(): String = "App Builder"\n}\n`
      : safe.endsWith('.java')
        ? `package ${packageName};\n\npublic class NewHelper {\n  public static String hello() { return "App Builder"; }\n}\n`
        : safe.endsWith('.dart')
          ? `class NewWidgetHelper {\n  String label() => 'App Builder';\n}\n`
          : '';
    const nextFiles = [...files, { path: safe, content: starterContent }];
    setFiles(nextFiles);
    setDirty(true);
    setNewFileName('');
    setAddingFile(false);
    openFile(safe);
    appendLog(`Created file: ${safe}`);
  };

  const handleRenameFile = (oldPath: string) => {
    const safe = sanitizeProjectFilePath(renameTarget);
    if (!safe || safe === oldPath) {
      setRenamingPath(null);
      return;
    }
    if (files.some((f) => f.path === safe)) {
      setStatusMessage(isAr ? 'اسم الملف مستخدم بالفعل.' : 'Target file path already exists.');
      return;
    }
    setFiles((prev) => prev.map((f) => (f.path === oldPath ? { ...f, path: safe } : f)));
    setOpenTabs((prev) => prev.map((t) => (t === oldPath ? safe : t)));
    if (activeFilePath === oldPath) setActiveFilePath(safe);
    setRenamingPath(null);
    setDirty(true);
    appendLog(`Renamed ${oldPath} -> ${safe}`);
  };

  const handleDeleteFile = (filePath: string) => {
    if (files.length <= 1) {
      setStatusMessage(isAr ? 'يجب بقاء ملف واحد على الأقل في المشروع.' : 'At least one file is required.');
      return;
    }
    const nextFiles = files.filter((f) => f.path !== filePath);
    setFiles(nextFiles);
    closeTab(filePath);
    setDirty(true);
    appendLog(`Deleted file: ${filePath}`);
  };

  const handleAddDependency = (spec: string) => {
    const trimmed = spec.trim();
    if (!trimmed) return;
    if (project.stack === 'flutter' && pubspecFile) {
      const updated = injectPubspecDependency(pubspecFile.content, trimmed);
      setFiles((prev) => prev.map((f) => (f.path === pubspecFile.path ? { ...f, content: updated } : f)));
      setDirty(true);
      appendLog(`Added pubspec dependency: ${trimmed}`);
    } else if ((project.stack === 'java' || project.stack === 'kotlin') && gradleFile) {
      const updated = injectGradleDependency(gradleFile.content, trimmed);
      setFiles((prev) => prev.map((f) => (f.path === gradleFile.path ? { ...f, content: updated } : f)));
      setDirty(true);
      appendLog(`Added Gradle dependency: ${trimmed}`);
    } else {
      if (!appConfig.dependencies.includes(trimmed)) {
        setAppConfig((prev) => ({ ...prev, dependencies: [...prev.dependencies, trimmed] }));
        setDirty(true);
      }
    }
    setCustomDep('');
  };

  const handleRemoveDependency = (spec: string) => {
    if (project.stack === 'flutter' && pubspecFile) {
      const updated = removePubspecDependency(pubspecFile.content, spec);
      setFiles((prev) => prev.map((f) => (f.path === pubspecFile.path ? { ...f, content: updated } : f)));
      setDirty(true);
    } else if ((project.stack === 'java' || project.stack === 'kotlin') && gradleFile) {
      const updated = removeGradleDependency(gradleFile.content, spec);
      setFiles((prev) => prev.map((f) => (f.path === gradleFile.path ? { ...f, content: updated } : f)));
      setDirty(true);
    } else {
      setAppConfig((prev) => ({ ...prev, dependencies: prev.dependencies.filter((d) => d !== spec) }));
      setDirty(true);
    }
  };

  const togglePermission = (perm: string, isRuntime?: boolean) => {
    const exists = appConfig.permissions.includes(perm);
    const nextPerms = exists
      ? appConfig.permissions.filter((p) => p !== perm)
      : [...appConfig.permissions, perm];
    setAppConfig((prev) => ({ ...prev, permissions: nextPerms }));
    setDirty(true);
    if (!exists && isRuntime) {
      setPermissionTestRequest({ permission: perm, nonce: Date.now() });
      appendLog(`Enabled runtime service permission: ${perm}`);
    }
  };

  const handleExportSourceZip = async () => {
    try {
      if (dirty) await saveProject();
      let token = getMemoryAuthToken();
      if (!token && auth.currentUser) {
        token = await auth.currentUser.getIdToken();
      }
      if (!token) return;
      const res = await fetch(`/api/projects/${project.id}/export-zip`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${packageName}-v${versionName}-source.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      appendLog(`Exported source ZIP: ${packageName}-v${versionName}-source.zip`);
    } catch (err) {
      appendLog(`ZIP export failed: ${err instanceof Error ? err.message : 'error'}`);
    }
  };

  const handleOpenBuild = async () => {
    if (iconUploadingRef.current || splashUploadingRef.current) {
      setNotice(
        isAr
          ? 'يرجى الانتظار لحين اكتمال رفع وحفظ صورة التطبيق قبل بدء البناء.'
          : 'Please wait for the image upload and save to complete before building.',
        true,
      );
      return;
    }
    if (saveInFlightRef.current) {
      const ok = await saveInFlightRef.current.catch(() => false);
      if (!ok) {
        setNotice(
          isAr ? 'تعذر حفظ آخر التعديلات قبل البناء. يرجى الضغط على حفظ أولاً.' : 'Failed to save latest changes before building.',
          true,
        );
        return;
      }
    }
    if (dirty) {
      const ok = await saveProject();
      if (!ok) {
        setNotice(
          isAr ? 'تعذر حفظ آخر التعديلات قبل البناء. يرجى المحاولة مرة أخرى.' : 'Failed to save changes before building.',
          true,
        );
        return;
      }
    }
    setIdentityUpdatedBanner(false);
    setBuildModalOpen(true);
  };

  const renderSidebarContent = () => (
    <>
      {railTab === 'files' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
              {isAr ? 'مستكشف الملفات' : 'Project Explorer'}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setAddingFile((v) => !v)}
                title={isAr ? 'ملف جديد' : 'New File'}
                className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-emerald-600 dark:text-emerald-400"
              >
                <FilePlus2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Close sidebar"
                className="md:hidden p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {addingFile && (
            <form
              onSubmit={handleCreateFile}
              className="p-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2"
            >
              <input
                dir="ltr"
                type="text"
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
                placeholder={
                  project.stack === 'flutter'
                    ? 'lib/screens/home.dart'
                    : project.stack === 'web'
                      ? 'www/about.html'
                      : project.stack === 'java'
                        ? 'app/src/main/java/Helper.java'
                        : 'app/src/main/java/Helper.kt'
                }
                className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723]"
                autoFocus
              />
              <div className="flex gap-1.5">
                <button type="submit" className="flex-1 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold">
                  {isAr ? 'إنشاء' : 'Create'}
                </button>
                <button
                  type="button"
                  onClick={() => setAddingFile(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
              </div>
            </form>
          )}

          <div className="flex-1 overflow-y-auto py-1.5">
            {files.map((f) => {
              const isSelected = f.path === activeFilePath;
              const isRenaming = renamingPath === f.path;
              return (
                <div
                  key={f.path}
                  className={`group px-3 py-2 flex items-center justify-between gap-1.5 text-xs cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-semibold'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                  }`}
                  onClick={() => !isRenaming && openFile(f.path)}
                >
                  {isRenaming ? (
                    <div className="flex-1 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <input
                        dir="ltr"
                        value={renameTarget}
                        onChange={(e) => setRenameTarget(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleRenameFile(f.path);
                          if (e.key === 'Escape') setRenamingPath(null);
                        }}
                        className="flex-1 px-2 py-1 text-xs font-mono rounded border border-emerald-500 bg-white dark:bg-[#0B0F17]"
                        autoFocus
                      />
                      <button type="button" onClick={() => handleRenameFile(f.path)} className="p-1 text-emerald-500">
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div dir="ltr" className="flex items-center gap-2 min-w-0 flex-1 text-left">
                        <FileCode2 className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                        <span className="truncate font-mono text-[11.5px]">{f.path}</span>
                      </div>
                      <div className="flex md:hidden md:group-hover:flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingPath(f.path);
                            setRenameTarget(f.path);
                          }}
                          title={isAr ? 'إعادة تسمية' : 'Rename'}
                          className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteFile(f.path)}
                          title={isAr ? 'حذف' : 'Delete'}
                          className="p-1 text-slate-400 hover:text-red-500"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {railTab === 'search' && (
        <div className="flex-1 flex flex-col min-h-0 p-3 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
              {isAr ? 'بحث في ملفات المشروع' : 'Find in Project'}
            </span>
            <button type="button" onClick={() => setSidebarOpen(false)} aria-label="Close sidebar" className="md:hidden p-1 text-slate-500">
              <X className="w-4 h-4" />
            </button>
          </div>
          <input
            dir="ltr"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={isAr ? 'ابحث عن دالة أو نص...' : 'Search symbol or text...'}
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
          />
          <div className="flex-1 overflow-y-auto space-y-1.5">
            {searchResults.map((hit, idx) => (
              <button
                key={`${hit.path}-${hit.line}-${idx}`}
                type="button"
                onClick={() => openFile(hit.path, hit.line)}
                className="w-full text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-500/50 bg-slate-50 dark:bg-[#0B0F17]"
              >
                <p dir="ltr" className="text-[11px] font-mono font-semibold text-emerald-600 dark:text-emerald-400 truncate">
                  {hit.path}:{hit.line}
                </p>
                <p dir="ltr" className="text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate mt-0.5">
                  {hit.snippet}
                </p>
              </button>
            ))}
            {searchQuery.trim().length >= 2 && searchResults.length === 0 && (
              <p className="text-xs text-slate-500">{isAr ? 'لا توجد نتائج مطابقة.' : 'No matching lines found.'}</p>
            )}
          </div>
        </div>
      )}

      {railTab === 'deps' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-600 dark:text-slate-300">
              {project.stack === 'flutter'
                ? 'pubspec.yaml Dependencies'
                : project.stack === 'web'
                  ? 'Web Modules'
                  : 'Gradle Dependencies'}
            </h3>
            <button type="button" onClick={() => setSidebarOpen(false)} aria-label="Close sidebar" className="md:hidden p-1 text-slate-500">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex gap-1.5">
            <input
              dir="ltr"
              type="text"
              value={customDep}
              onChange={(e) => setCustomDep(e.target.value)}
              placeholder={project.stack === 'flutter' ? 'dio: ^5.7.0' : 'com.google.code.gson:gson:2.11.0'}
              className="flex-1 px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
            />
            <button
              type="button"
              onClick={() => handleAddDependency(customDep)}
              className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          {(project.stack === 'java' || project.stack === 'kotlin' || project.stack === 'flutter') && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-500">{isAr ? 'إضافة سريعة:' : 'Quick Add:'}</p>
              {(project.stack === 'flutter' ? FLUTTER_PRESETS : GRADLE_PRESETS).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handleAddDependency(preset)}
                  className="w-full text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-500/50 text-[11px] font-mono truncate"
                >
                  + {preset}
                </button>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold text-slate-500">{isAr ? 'الحزم المضافة حالياً:' : 'Installed:'}</p>
            {parsedDeps.length === 0 ? (
              <p className="text-xs text-slate-500">{isAr ? 'لا توجد مكتبات مضافة.' : 'No dependencies yet.'}</p>
            ) : (
              parsedDeps.map((dep) => (
                <div
                  key={dep}
                  className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800"
                >
                  <span dir="ltr" className="text-[11px] font-mono truncate">
                    {dep}
                  </span>
                  <button type="button" onClick={() => handleRemoveDependency(dep)} className="text-slate-400 hover:text-red-500 shrink-0">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {railTab === 'smart' && (
        <SmartServicesPanel
          lang={lang}
          stack={project.stack}
          packageName={packageName}
          value={appConfig.smartServices}
          onChange={(nextSmart) => {
            setAppConfig((p) => ({ ...p, smartServices: nextSmart }));
            setFiles((prevFiles) =>
              syncSmartServiceHelperFiles(prevFiles, project.stack, packageName, nextSmart),
            );
            setDirty(true);
          }}
        />
      )}

      {railTab === 'sdk' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
              {isAr ? 'إعدادات Android SDK والهوية' : 'Android SDK & Identity'}
            </span>
            <button type="button" onClick={() => setSidebarOpen(false)} aria-label="Close sidebar" className="md:hidden p-1 text-slate-500">
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* App Icon Photo Card */}
          <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2.5">
            <div className="flex items-center gap-2.5">
              <div className="w-12 h-12 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723] flex items-center justify-center overflow-hidden shrink-0">
                {appConfig.appIcon ? (
                  <img src={appConfig.appIcon} alt={projectName} className="w-full h-full object-cover" />
                ) : (
                  <StackBadgeIcon stack={project.stack} className="w-6 h-6" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  {isAr ? 'صورة / أيقونة التطبيق' : 'App Icon Photo'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isAr ? 'تُدمج كأيقونة داخل ملف APK' : 'Packaged as Android ic_launcher'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => iconInputRef.current?.click()}
                data-testid="sdk-upload-icon-btn"
                className="flex-1 py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>{appConfig.appIcon ? (isAr ? 'تغيير الصورة' : 'Change Photo') : isAr ? 'اختيار صورة' : 'Choose Photo'}</span>
              </button>
              {appConfig.appIcon && (
                <button
                  type="button"
                  disabled={iconUploading}
                  onClick={() => void handleRemoveAppIcon()}
                  data-testid="sdk-remove-icon-btn"
                  aria-label={isAr ? 'إزالة الصورة' : 'Remove Photo'}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-red-500 text-xs text-red-500 font-semibold disabled:opacity-60"
                >
                  {isAr ? 'إزالة' : 'Remove'}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setManageModalInitialTab('icon');
                setManageModalOpen(true);
              }}
              data-testid="sdk-open-remote-icon-btn"
              className="w-full py-1.5 px-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
            >
              <Rocket className="w-3.5 h-3.5" />
              <span>{isAr ? 'تغيير الأيقونة عن بُعد (بدون بناء APK)' : 'Change Icon Remotely (No APK)'}</span>
            </button>
          </div>

          {/* Identity Updated Notice */}
          {identityUpdatedBanner && (
            <div className="p-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 space-y-2">
              <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 leading-relaxed">
                {isAr
                  ? 'تم تحديث اسم أو أيقونة التطبيق! ابنِ نسخة APK جديدة ليثبّتها المستخدمون عبر نافذة "تثبيت نسخة جديدة".'
                  : 'App name or icon updated! Rebuild the APK so users get the new launcher identity.'}
              </p>
              <button
                type="button"
                onClick={() => void handleOpenBuild()}
                className="w-full py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
              >
                {isAr ? 'بناء APK المحدث الآن' : 'Build Updated APK'}
              </button>
            </div>
          )}

          {/* Status Bar Mode (Default / Transparent / Fullscreen Hidden) */}
          <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2">
            <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
              {isAr ? 'شريط الإشعارات أعلى الهاتف' : 'Status Bar Mode'}
            </p>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'default', labelAr: 'افتراضي', labelEn: 'Default' },
                  { id: 'transparent', labelAr: 'شفاف', labelEn: 'Transparent' },
                  { id: 'hidden', labelAr: 'مخفي', labelEn: 'Hidden' },
                ] as const
              ).map((item) => {
                const activeMode: StatusBarMode =
                  appConfig.statusBarMode || (appConfig.fullscreen ? 'hidden' : 'default');
                const active = activeMode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setAppConfig((p) => ({
                        ...p,
                        statusBarMode: item.id,
                        fullscreen: item.id === 'hidden',
                      }));
                      setDirty(true);
                    }}
                    data-testid={`sdk-statusbar-${item.id}`}
                    className={`py-1.5 px-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white dark:bg-[#111723] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {isAr ? item.labelAr : item.labelEn}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Orientation & Video Auto-Rotate + Notification Onboarding */}
          <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2.5">
            <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
              {isAr ? 'اتجاه الشاشة وتدوير الفيديو' : 'Orientation & Video Auto-Rotate'}
            </p>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'portrait', labelAr: 'عامودي', labelEn: 'Portrait' },
                  { id: 'landscape', labelAr: 'أفقي', labelEn: 'Landscape' },
                  { id: 'auto', labelAr: 'تلقائي', labelEn: 'Auto' },
                ] as const
              ).map((item) => {
                const activeOrientation: OrientationMode = appConfig.orientationMode || 'portrait';
                const active = activeOrientation === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setAppConfig((p) => ({ ...p, orientationMode: item.id }));
                      setDirty(true);
                    }}
                    data-testid={`sdk-orientation-${item.id}`}
                    className={`py-1.5 px-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white dark:bg-[#111723] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {isAr ? item.labelAr : item.labelEn}
                  </button>
                );
              })}
            </div>

            <label className="flex items-center justify-between gap-2 text-[11px] cursor-pointer pt-1">
              <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <RotateCw className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>{isAr ? 'تدوير أفقي تلقائي للفيديو والبث' : 'Auto-rotate on video/stream'}</span>
              </span>
              <input
                type="checkbox"
                checked={appConfig.autoRotateOnVideo !== false}
                onChange={(e) => {
                  setAppConfig((p) => ({ ...p, autoRotateOnVideo: e.target.checked }));
                  setDirty(true);
                }}
                className="rounded accent-emerald-600"
              />
            </label>

            <div className="space-y-1">
              <p className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                {isAr ? 'وضع ملء الشاشة للفيديو (Full Screen Video)' : 'Full Screen Video Scaling'}
              </p>
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    { id: 'fit', labelAr: 'حفظ الأبعاد', labelEn: 'Fit (Ratio)' },
                    { id: 'fill', labelAr: 'ملء كامل (قص)', labelEn: 'Fill (Crop)' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setAppConfig((p) => ({ ...p, videoScaleMode: item.id }));
                      setDirty(true);
                    }}
                    data-testid={`sdk-video-scale-${item.id}`}
                    className={`py-1 px-1.5 rounded-lg text-[10px] font-semibold border transition-colors whitespace-nowrap ${
                      (appConfig.videoScaleMode || 'fit') === item.id
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white dark:bg-[#111723] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {isAr ? item.labelAr : item.labelEn}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center justify-between gap-2 text-[11px] cursor-pointer">
              <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <Bell className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>{isAr ? 'طلب صلاحية الإشعارات عند الفتح' : 'Push permission onboarding'}</span>
              </span>
              <input
                type="checkbox"
                checked={appConfig.notificationPromptEnabled !== false}
                onChange={(e) => {
                  setAppConfig((p) => ({ ...p, notificationPromptEnabled: e.target.checked }));
                  setDirty(true);
                }}
                className="rounded accent-emerald-600"
              />
            </label>

            <div className="space-y-0.5">
              <label className="flex items-center justify-between gap-2 text-[11px] cursor-pointer">
                <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                  <AlarmClock className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>{isAr ? 'إشعارات تلقائية' : 'Auto Notifications'}</span>
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(appConfig.autoNotificationsEnabled)}
                  onChange={(e) => {
                    setAppConfig((p) => ({ ...p, autoNotificationsEnabled: e.target.checked }));
                    setDirty(true);
                  }}
                  data-testid="sdk-auto-notifications"
                  className="rounded accent-emerald-600"
                />
              </label>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 ps-5 leading-snug">
                {isAr
                  ? 'تفعيل تنبيهات تلقائية أو مجدولة داخل التطبيق'
                  : 'Enable automatic or scheduled alerts inside the app'}
              </p>
            </div>

            <label className="flex items-center justify-between gap-2 text-[11px] cursor-pointer">
              <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <EyeOff className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>{isAr ? 'إخفاء شريط التمرير الجانبي' : 'Hide scrollbar inside app'}</span>
              </span>
              <input
                type="checkbox"
                checked={appConfig.hideScrollbar !== false}
                onChange={(e) => {
                  setAppConfig((p) => ({ ...p, hideScrollbar: e.target.checked }));
                  setDirty(true);
                }}
                data-testid="sdk-hide-scrollbar"
                className="rounded accent-emerald-600"
              />
            </label>

            <label className="flex items-center justify-between gap-2 text-[11px] cursor-pointer">
              <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <Music className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>{isAr ? 'مشغل الصوت في شريط الإشعارات' : 'Background Media Notification'}</span>
              </span>
              <input
                type="checkbox"
                checked={appConfig.mediaControlsEnabled !== false}
                onChange={(e) => {
                  setAppConfig((p) => ({ ...p, mediaControlsEnabled: e.target.checked }));
                  setDirty(true);
                }}
                data-testid="sdk-media-controls"
                className="rounded accent-emerald-600"
              />
            </label>

            <div className="pt-1 space-y-1">
              <label className="flex items-center justify-between gap-2 text-[11px] cursor-pointer">
                <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                  <WifiOff className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>{isAr ? 'العمل بدون نت (Offline Mode)' : 'Offline Mode (Local Cache)'}</span>
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(appConfig.offlineModeEnabled)}
                  onChange={(e) => {
                    setAppConfig((p) => ({ ...p, offlineModeEnabled: e.target.checked }));
                    setDirty(true);
                  }}
                  data-testid="sdk-offline-mode"
                  className="rounded accent-emerald-600"
                />
              </label>
              {appConfig.offlineModeEnabled && (
                <p className="text-[10px] text-amber-600 dark:text-amber-400 leading-snug">
                  {isAr
                    ? 'يتم تخزين الواجهة والبيانات محلياً — تنبيه: البث المباشر يحتاج إنترنت.'
                    : 'Caches UI and local data — note: live streaming requires internet.'}
                </p>
              )}
            </div>
          </div>

          {/* Advanced App Services Card */}
          <AdvancedAppServicesCard
            lang={lang}
            variant="compact"
            value={{
              screenshotProtectionEnabled: Boolean(appConfig.screenshotProtectionEnabled),
              screenshotProtectedPages: appConfig.screenshotProtectedPages || '',
              fileSharingEnabled: Boolean(appConfig.fileSharingEnabled),
              linkHandlingEnabled: Boolean(appConfig.linkHandlingEnabled),
              linkOpenMode: appConfig.linkOpenMode || 'in_app',
              downloadManagerEnabled: Boolean(appConfig.downloadManagerEnabled),
            }}
            onChange={(patch) => {
              setAppConfig((p) => ({ ...p, ...patch }));
              setDirty(true);
            }}
          />

          {/* Continuous Website Security Monitor Card (only shown for URL-to-App projects) */}
          {appConfig.sourceWebsiteUrl && (
            <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
                  {appConfig.websiteSecurityStatus === 'suspended' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  )}
                  <span>{isAr ? 'مراقبة أمان الموقع' : 'Website Security'}</span>
                </span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                    appConfig.websiteSecurityStatus === 'suspended'
                      ? 'bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30'
                      : appConfig.websiteSecurityStatus === 'warning'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  }`}
                >
                  {appConfig.websiteSecurityStatus === 'suspended'
                    ? isAr ? 'موقوف أمنياً' : 'Suspended'
                    : appConfig.websiteSecurityStatus === 'warning'
                      ? isAr ? 'تحذير' : 'Warning'
                      : isAr ? 'نشط وآمن' : 'Active'}
                </span>
              </div>

              <div dir="ltr" className="text-[10px] font-mono text-slate-500 truncate" title={appConfig.sourceWebsiteUrl}>
                {appConfig.sourceWebsiteUrl}
              </div>

              {appConfig.websiteSecurityBlockReason && appConfig.websiteSecurityStatus === 'suspended' && (
                <p className="text-[10px] text-red-600 dark:text-red-400 leading-snug">
                  {appConfig.websiteSecurityBlockReason}
                </p>
              )}

              {appConfig.websiteSecurityLastCheckedAt && (
                <div className="text-[10px] text-slate-500">
                  {isAr ? 'آخر فحص:' : 'Last checked:'}{' '}
                  {new Date(appConfig.websiteSecurityLastCheckedAt).toLocaleString(isAr ? 'ar' : 'en')}
                </div>
              )}

              <div className="flex items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  disabled={siteRechecking || siteToggling}
                  onClick={() => {
                    void (async () => {
                      setSiteRechecking(true);
                      try {
                        const res = await apiRequest<{ project: AppProject }>(
                          `/api/projects/${project.id}/website-security/recheck`,
                          { method: 'POST', requireAuth: true },
                        );
                        setAppConfig(res.project.appConfig);
                        onProjectSaved(res.project);
                        setNotice(
                          res.project.appConfig.websiteSecurityStatus === 'suspended'
                            ? isAr
                              ? 'تم اكتشاف مخاطر وإيقاف تحميل الموقع فوراً في التطبيقات المثبتة.'
                              : 'Risks detected — website suspended.'
                            : isAr
                              ? 'تم إعادة فحص الموقع وتأكيد استمرار سلامته.'
                              : 'Website rechecked safely.',
                          res.project.appConfig.websiteSecurityStatus === 'suspended',
                        );
                      } catch (err) {
                        setNotice(err instanceof Error ? err.message : isAr ? 'تعذر إعادة الفحص.' : 'Recheck failed.', true);
                      } finally {
                        setSiteRechecking(false);
                      }
                    })();
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723] text-[10px] font-bold hover:border-emerald-500 disabled:opacity-50"
                >
                  {siteRechecking ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCw className="w-3 h-3" />}
                  <span>{isAr ? 'إعادة الفحص الآن' : 'Recheck'}</span>
                </button>

                <button
                  type="button"
                  disabled={siteRechecking || siteToggling}
                  onClick={() => {
                    const isSuspended = appConfig.websiteSecurityStatus === 'suspended';
                    void (async () => {
                      setSiteToggling(true);
                      try {
                        const res = await apiRequest<{ project: AppProject }>(
                          `/api/projects/${project.id}/website-security/status`,
                          {
                            method: 'POST',
                            requireAuth: true,
                            body: JSON.stringify({ action: isSuspended ? 'restore' : 'suspend' }),
                          },
                        );
                        setAppConfig(res.project.appConfig);
                        onProjectSaved(res.project);
                        setNotice(
                          isSuspended
                            ? isAr ? 'تم استئناف تحميل محتوى الموقع.' : 'Website content resumed.'
                            : isAr ? 'تم إيقاف تحميل محتوى الموقع فوراً.' : 'Website content suspended.',
                        );
                      } catch (err) {
                        setNotice(err instanceof Error ? err.message : isAr ? 'تعذر تحديث الحالة.' : 'Status update failed.', true);
                      } finally {
                        setSiteToggling(false);
                      }
                    })();
                  }}
                  className={`flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[10px] font-bold border disabled:opacity-50 ${
                    appConfig.websiteSecurityStatus === 'suspended'
                      ? 'bg-emerald-600/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600/25'
                      : 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/20'
                  }`}
                >
                  {siteToggling && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>
                    {appConfig.websiteSecurityStatus === 'suspended'
                      ? isAr ? 'استئناف المحتوى' : 'Resume'
                      : isAr ? 'إيقاف مؤقت' : 'Suspend'}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Splash Screen Studio Card */}
          <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
                <Film className="w-3.5 h-3.5 text-emerald-500" />
                <span>{isAr ? 'الشاشة الدخولية (Splash)' : 'Splash Screen'}</span>
              </span>
              <input
                type="checkbox"
                checked={Boolean(appConfig.splashEnabled && appConfig.splashMediaUrl)}
                disabled={!appConfig.splashMediaUrl}
                onChange={(e) => {
                  setAppConfig((p) => ({ ...p, splashEnabled: e.target.checked }));
                  setDirty(true);
                }}
                data-testid="sdk-splash-toggle"
                className="rounded accent-emerald-600"
              />
            </div>

            {appConfig.splashMediaUrl && (
              <div className="relative h-24 rounded-lg overflow-hidden border border-slate-300 dark:border-slate-700 bg-black">
                {appConfig.splashMediaType === 'video' ? (
                  <video
                    src={appConfig.splashMediaUrl}
                    muted
                    autoPlay
                    loop
                    playsInline
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <img
                    src={appConfig.splashMediaUrl}
                    alt="Splash Preview"
                    className="w-full h-full object-cover"
                  />
                )}
                <button
                  type="button"
                  onClick={() => setSplashTriggerNonce((n) => n + 1)}
                  data-testid="sdk-replay-splash-btn"
                  className="absolute bottom-1.5 end-1.5 px-2 py-1 rounded bg-black/75 text-white text-[10px] font-semibold hover:bg-emerald-600 transition-colors"
                >
                  {isAr ? 'معاينة الدخولية' : 'Preview'}
                </button>
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={splashUploading}
                onClick={() => splashInputRef.current?.click()}
                data-testid="sdk-upload-splash-btn"
                className="flex-1 py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                {splashUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Film className="w-3.5 h-3.5" />}
                <span>
                  {splashUploading
                    ? isAr ? 'جاري الرفع...' : 'Uploading...'
                    : appConfig.splashMediaUrl
                      ? isAr ? 'تغيير الصورة/الفيديو' : 'Change Media'
                      : isAr ? 'رفع صورة أو فيديو' : 'Upload Image / Video'}
                </span>
              </button>
              {appConfig.splashMediaUrl && (
                <button
                  type="button"
                  disabled={splashUploading}
                  onClick={() => void handleRemoveSplashMedia()}
                  data-testid="sdk-remove-splash-btn"
                  aria-label={isAr ? 'حذف الشاشة الدخولية' : 'Remove splash'}
                  className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-red-500 text-xs text-red-500 font-semibold disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="space-y-1 pt-1">
              <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                <span className="flex items-center gap-1">
                  <Clock className="w-3 h-3 text-emerald-500" />
                  <span>{isAr ? 'مدة الدخولية (ثانية)' : 'Duration (sec)'}</span>
                </span>
                <span dir="ltr" className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                  {appConfig.splashDurationSec || 3}s
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={1}
                  max={30}
                  value={appConfig.splashDurationSec || 3}
                  onChange={(e) => {
                    const nextDur = Math.min(30, Math.max(1, Number(e.target.value) || 3));
                    setAppConfig((p) => ({ ...p, splashDurationSec: nextDur }));
                    setDirty(true);
                  }}
                  data-testid="sdk-splash-duration-range"
                  className="flex-1 accent-emerald-600"
                />
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={appConfig.splashDurationSec || 3}
                  onChange={(e) => {
                    const nextDur = Math.min(30, Math.max(1, Number(e.target.value) || 3));
                    setAppConfig((p) => ({ ...p, splashDurationSec: nextDur }));
                    setDirty(true);
                  }}
                  data-testid="sdk-splash-duration-input"
                  className="w-12 px-1.5 py-1 text-[11px] font-mono text-center rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723]"
                />
              </div>

              <div className="pt-1.5 grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setAppConfig((p) => ({ ...p, splashFrequency: 'always' }));
                    setDirty(true);
                  }}
                  data-testid="sdk-splash-freq-always"
                  className={`py-1 px-1.5 rounded text-[10px] font-semibold border transition-colors ${
                    (appConfig.splashFrequency || 'always') === 'always'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-[#111723] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {isAr ? 'في كل فتح' : 'Every Launch'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAppConfig((p) => ({ ...p, splashFrequency: 'once' }));
                    setDirty(true);
                  }}
                  data-testid="sdk-splash-freq-once"
                  className={`py-1 px-1.5 rounded text-[10px] font-semibold border transition-colors ${
                    appConfig.splashFrequency === 'once'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-[#111723] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {isAr ? 'مرة واحدة' : 'Once Only'}
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">{isAr ? 'اسم التطبيق' : 'App Name'}</label>
              <input
                type="text"
                value={projectName}
                onChange={(e) => {
                  setProjectName(e.target.value);
                  setDirty(true);
                }}
                className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Package Name</label>
              <input
                dir="ltr"
                type="text"
                value={packageName}
                onChange={(e) => {
                  setPackageName(e.target.value);
                  setDirty(true);
                }}
                className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Version Name</label>
                <input
                  dir="ltr"
                  type="text"
                  value={versionName}
                  onChange={(e) => {
                    setVersionName(e.target.value);
                    setDirty(true);
                  }}
                  className="w-full px-2 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Version Code</label>
                <input
                  dir="ltr"
                  type="number"
                  min={1}
                  value={versionCode}
                  onChange={(e) => {
                    setVersionCode(Math.max(1, Number(e.target.value) || 1));
                    setDirty(true);
                  }}
                  className="w-full px-2 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">minSdk</label>
                <input
                  dir="ltr"
                  type="number"
                  min={21}
                  max={34}
                  value={appConfig.minSdk}
                  onChange={(e) => {
                    setAppConfig((p) => ({ ...p, minSdk: Number(e.target.value) || 24 }));
                    setDirty(true);
                  }}
                  className="w-full px-2 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">targetSdk</label>
                <input
                  dir="ltr"
                  type="number"
                  min={28}
                  max={35}
                  value={appConfig.targetSdk}
                  onChange={(e) => {
                    setAppConfig((p) => ({ ...p, targetSdk: Number(e.target.value) || 34 }));
                    setDirty(true);
                  }}
                  className="w-full px-2 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">compileSdk</label>
                <input
                  dir="ltr"
                  type="number"
                  min={30}
                  max={35}
                  value={appConfig.compileSdk}
                  onChange={(e) => {
                    setAppConfig((p) => ({ ...p, compileSdk: Number(e.target.value) || 34 }));
                    setDirty(true);
                  }}
                  className="w-full px-2 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              <span>{isAr ? 'الخدمات وصلاحيات Android:' : 'Services & Android Permissions:'}</span>
            </span>
            {COMMON_PERMISSIONS.map((perm) => {
              const checked = appConfig.permissions.includes(perm.id);
              return (
                <div key={perm.id} className="flex items-center justify-between gap-2 text-xs py-1">
                  <label className="flex items-center gap-2 cursor-pointer min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePermission(perm.id, perm.runtime)}
                      data-testid={`perm-toggle-${perm.id.split('.').pop()?.toLowerCase()}`}
                      className="rounded accent-emerald-600 shrink-0"
                    />
                    <span className="truncate">{isAr ? perm.labelAr : perm.labelEn}</span>
                  </label>
                  {perm.runtime && checked && (
                    <button
                      type="button"
                      onClick={() => setPermissionTestRequest({ permission: perm.id, nonce: Date.now() })}
                      data-testid={`perm-test-${perm.id.split('.').pop()?.toLowerCase()}`}
                      className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-semibold hover:bg-emerald-500/25 shrink-0"
                    >
                      {isAr ? 'اختبار الإذن' : 'Prompt'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setKeystoreModalOpen(true)}
              className="w-full py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-emerald-500/60 text-xs font-semibold flex items-center justify-center gap-2"
            >
              <KeyRound className="w-3.5 h-3.5 text-emerald-500" />
              <span>{isAr ? 'إدارة مفتاح التوقيع Keystore' : 'Manage Keystore Signing'}</span>
            </button>
          </div>
        </div>
      )}
    </>
  );

  const railItems = [
    { id: 'files' as const, icon: FolderTree, label: isAr ? 'الملفات' : 'Files' },
    { id: 'search' as const, icon: Search, label: isAr ? 'بحث' : 'Search' },
    { id: 'deps' as const, icon: Layers, label: isAr ? 'الحزم' : 'Packages' },
    { id: 'sdk' as const, icon: Settings2, label: isAr ? 'SDK' : 'SDK' },
    { id: 'smart' as const, icon: Sparkles, label: isAr ? 'الخدمات الذكية' : 'Smart Services' },
  ];

  return (
    <div className="h-[100dvh] flex flex-col bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Top IDE Toolbar */}
      <header className="h-14 px-2.5 sm:px-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 whitespace-nowrap"
          >
            {isAr ? <ArrowRight className="w-4 h-4" /> : <ArrowLeft className="w-4 h-4" />}
            <span className="hidden sm:inline">{isAr ? 'المشاريع' : 'Projects'}</span>
          </button>

          <button
            type="button"
            onClick={() => setSidebarOpen((s) => !s)}
            aria-label={isAr ? 'إظهار/إخفاء الشريط الجانبي' : 'Toggle Sidebar'}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1.5 min-w-0">
            <StackBadgeIcon stack={project.stack} className="w-4 h-4 shrink-0" />
            <span className="font-bold text-xs sm:text-sm truncate max-w-[100px] sm:max-w-[200px] whitespace-nowrap">
              {projectName}
            </span>
            <span dir="ltr" className="hidden 2xl:inline text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
              {packageName} · v{versionName} ({versionCode})
            </span>
          </div>
        </div>

        {/* 2-Pane Split / Code / iPhone Switcher */}
        <div
          className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 shrink-0"
          role="group"
          aria-label={isAr ? 'وضع العرض' : 'Workspace View'}
        >
          <button
            type="button"
            onClick={() => setWorkspaceMode('code')}
            title={isAr ? 'الكود فقط' : 'Code Only'}
            data-testid="mode-code-btn"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
              workspaceMode === 'code'
                ? 'bg-white dark:bg-[#161D2B] text-emerald-600 dark:text-emerald-400 shadow-sm'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isAr ? 'الكود' : 'Code'}</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('split')}
            title={isAr ? 'تقسيم الشاشة' : 'Split View'}
            data-testid="mode-split-btn"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
              workspaceMode === 'split'
                ? 'bg-white dark:bg-[#161D2B] text-emerald-600 dark:text-emerald-400 shadow-sm'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isAr ? 'تقسيم' : 'Split'}</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('phone')}
            title={isAr ? 'المعاينة فقط' : 'Preview Only'}
            data-testid="mode-phone-btn"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
              workspaceMode === 'phone'
                ? 'bg-white dark:bg-[#161D2B] text-emerald-600 dark:text-emerald-400 shadow-sm'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isAr ? 'المعاينة' : 'Preview'}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onToggleLang && (
            <button
              type="button"
              onClick={onToggleLang}
              data-testid="ide-lang-toggle"
              title={isAr ? 'Switch to English (LTR)' : 'التبديل إلى العربية (RTL)'}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold transition-colors whitespace-nowrap"
            >
              <Globe className="w-3.5 h-3.5 text-emerald-500" />
              <span>{isAr ? 'EN' : 'AR'}</span>
            </button>
          )}

          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              data-testid="ide-theme-toggle"
              aria-label="Toggle theme"
              className="hidden sm:inline-flex p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors"
            >
              {themeMode === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          )}

          <span
            className={`hidden 2xl:inline text-[11px] px-1 whitespace-nowrap ${
              statusIsError ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {saving
              ? isAr
                ? 'جاري الحفظ...'
                : 'Saving...'
              : dirty
                ? isAr
                  ? 'غير محفوظ'
                  : 'Unsaved'
                : statusMessage || (serverSavedLabel ? (isAr ? `محفوظ ${serverSavedLabel}` : `Saved ${serverSavedLabel}`) : isAr ? 'محفوظ' : 'Saved')}
          </span>

          <input
            ref={iconInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void handleAppIconUpload(e)}
          />
          <input
            ref={splashInputRef}
            type="file"
            accept="image/*,video/*"
            className="hidden"
            onChange={(e) => void handleSplashMediaUpload(e)}
          />

          <button
            type="button"
            disabled={iconUploading}
            onClick={() => iconInputRef.current?.click()}
            data-testid="toolbar-app-icon-btn"
            title={isAr ? 'تعيين صورة / أيقونة التطبيق' : 'Set App Icon Photo'}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-60"
          >
            {iconUploading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
            ) : appConfig.appIcon ? (
              <img src={appConfig.appIcon} alt="App Icon" className="w-4 h-4 rounded object-cover shrink-0" />
            ) : (
              <ImagePlus className="w-3.5 h-3.5 text-emerald-500" />
            )}
            <span className="hidden md:inline">{isAr ? 'صورة التطبيق' : 'App Icon'}</span>
          </button>

          <button
            type="button"
            onClick={() => void saveProject()}
            disabled={saving}
            data-testid="ide-save-btn"
            title={isAr ? 'حفظ المشروع' : 'Save Project'}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition-colors whitespace-nowrap"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5 text-emerald-500" />}
            <span className="hidden sm:inline">{isAr ? 'حفظ' : 'Save'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handlePublishOta()}
            disabled={publishingOta}
            data-testid="ide-publish-ota-btn"
            title={isAr ? 'نشر التعديلات مباشرة للأجهزة (OTA)' : 'Publish Live OTA Update'}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-bold transition-colors whitespace-nowrap"
          >
            {publishingOta ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Rocket className="w-3.5 h-3.5" />}
            <span className="hidden lg:inline">{isAr ? 'نشر مباشر' : 'Live OTA'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setManageModalInitialTab('analytics');
              setManageModalOpen(true);
            }}
            data-testid="ide-manage-btn"
            title={isAr ? 'الإشعارات الفورية والإحصائيات الحقيقية' : 'Push Notifications & Analytics'}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <BarChart3 className="w-3.5 h-3.5 text-emerald-500" />
            <span className="hidden 2xl:inline">{isAr ? 'الإشعارات والإحصائيات' : 'Push & Stats'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportSourceZip()}
            title={isAr ? 'تصدير كود المصدر ZIP' : 'Export Source ZIP'}
            className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>ZIP</span>
          </button>

          <button
            type="button"
            onClick={() => setKeystoreModalOpen(true)}
            data-testid="ide-keystore-btn"
            title={isAr ? 'مفتاح التوقيع Keystore' : 'Keystore Signing'}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap"
          >
            <KeyRound
              className={`w-3.5 h-3.5 ${signingSummary?.hasCustomKeystore ? 'text-emerald-500' : 'text-slate-400'}`}
            />
            <span className="hidden xl:inline">{isAr ? 'التوقيع' : 'Sign'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleOpenBuild()}
            data-testid="ide-build-btn"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span className="hidden sm:inline">{isAr ? 'بناء APK' : 'Build App'}</span>
            <span className="sm:hidden">{isAr ? 'بناء' : 'Build'}</span>
          </button>
        </div>
      </header>

      {/* Visible status/error banner for mobile & laptop viewports where toolbar status text is hidden */}
      {statusMessage && (statusIsError || iconUploading || splashUploading) && (
        <div
          role={statusIsError ? 'alert' : 'status'}
          className={`2xl:hidden px-3 py-1.5 text-xs font-medium flex items-center justify-between gap-2 border-b shrink-0 ${
            statusIsError
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          <span className="truncate">{statusMessage}</span>
          <button
            type="button"
            onClick={() => setNotice(null, false)}
            aria-label="Dismiss"
            className="p-0.5 rounded hover:bg-black/10 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Workbench Area */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Desktop Activity Rail */}
        <aside className="hidden md:flex w-12 border-e border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0B0F17] flex-col items-center py-2.5 gap-1.5 shrink-0">
          {railItems.map((item) => {
            const Icon = item.icon;
            const active = sidebarOpen && railTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                aria-label={item.label}
                onClick={() => {
                  if (railTab === item.id && sidebarOpen) {
                    setSidebarOpen(false);
                  } else {
                    setRailTab(item.id);
                    setSidebarOpen(true);
                  }
                }}
                className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4" />
              </button>
            );
          })}
        </aside>

        {/* Desktop Docked Sidebar */}
        {sidebarOpen && (
          <aside className="hidden md:flex w-72 border-e border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] flex-col min-h-0 shrink-0">
            {renderSidebarContent()}
          </aside>
        )}

        {/* Mobile Slide-Over Sidebar Drawer */}
        {sidebarOpen && (
          <div className="md:hidden fixed inset-0 z-50 flex">
            <div
              className="fixed inset-0 bg-black/60"
              onClick={() => setSidebarOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative z-10 w-[85vw] max-w-xs h-full bg-white dark:bg-[#111723] border-e border-slate-200 dark:border-slate-800 flex flex-col min-h-0 shadow-2xl">
              {renderSidebarContent()}
            </aside>
          </div>
        )}

        {/* Split Workbench: Top/Left Code Editor + Bottom/Right Live iPhone Preview */}
        <div className="flex-1 flex flex-col lg:flex-row min-w-0 min-h-0 overflow-hidden">
          {/* Screen 1: Code Editor + Bottom Diagnostics/Console */}
          {workspaceMode !== 'phone' && (
            <div
              className={`flex flex-col min-w-0 min-h-0 ${
                workspaceMode === 'split'
                  ? 'h-1/2 lg:h-full lg:flex-1 border-b-2 lg:border-b-0 lg:border-e border-emerald-500/30 dark:border-emerald-500/25'
                  : 'flex-1 h-full'
              }`}
            >
              {/* Open File Tabs */}
              <div className="h-9 border-b border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0B0F17] flex items-center overflow-x-auto shrink-0">
                {openTabs.map((tabPath) => {
                  const active = tabPath === activeFilePath;
                  const shortName = tabPath.split('/').pop() || tabPath;
                  return (
                    <div
                      key={tabPath}
                      onClick={() => openFile(tabPath)}
                      className={`h-full px-3 flex items-center gap-1.5 border-e border-slate-200 dark:border-slate-800 text-xs font-mono cursor-pointer shrink-0 ${
                        active
                          ? 'bg-white dark:bg-[#111723] text-emerald-600 dark:text-emerald-400 font-semibold border-t-2 border-t-emerald-500'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <span dir="ltr">{shortName}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          closeTab(tabPath);
                        }}
                        aria-label="Close tab"
                        className="p-0.5 rounded hover:bg-slate-300/60 dark:hover:bg-slate-700"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* CodeMirror Surface */}
              <div className="flex-1 min-h-0 bg-white dark:bg-[#0D1117]">
                {activeFile ? (
                  <CodeMirrorEditor
                    filePath={activeFile.path}
                    value={activeFile.content}
                    themeMode={themeMode}
                    diagnostics={activeFileDiagnostics}
                    focusLine={focusLine}
                    onChange={updateActiveFileContent}
                    onSaveShortcut={() => void saveProject()}
                  />
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-slate-500 text-sm p-6 text-center">
                    <Package className="w-10 h-10 text-slate-400 mb-2" />
                    <p>{isAr ? 'اختر ملفاً من المستكشف لبدء تحرير الكود.' : 'Select a file from the explorer to start coding.'}</p>
                  </div>
                )}
              </div>

              {/* Compact Problems & Console Dock */}
              <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] shrink-0">
                <div className="h-8 px-2.5 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setBottomTab('problems');
                        setBottomOpen((o) => (bottomTab === 'problems' ? !o : true));
                      }}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap tabular-nums ${
                        bottomOpen && bottomTab === 'problems'
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <AlertTriangle className="w-3 h-3" />
                      <span>{isAr ? `المشكلات (${allDiagnostics.length})` : `Problems (${allDiagnostics.length})`}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBottomTab('console');
                        setBottomOpen((o) => (bottomTab === 'console' ? !o : true));
                      }}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                        bottomOpen && bottomTab === 'console'
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <Terminal className="w-3 h-3" />
                      <span>{isAr ? 'وحدة التحكم' : 'Console'}</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBottomOpen((o) => !o)}
                    className="text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white px-2 py-0.5 whitespace-nowrap shrink-0"
                  >
                    {bottomOpen ? (isAr ? 'طي' : 'Hide') : isAr ? 'فتح' : 'Expand'}
                  </button>
                </div>

                {bottomOpen && (
                  <div className="h-28 sm:h-36 overflow-y-auto bg-slate-50 dark:bg-[#0B0F17] p-2.5">
                    {bottomTab === 'problems' && (
                      <div className="space-y-1.5">
                        {allDiagnostics.length === 0 ? (
                          <p className="text-xs text-emerald-600 dark:text-emerald-400">
                            {isAr ? 'لا توجد أخطاء صياغية في ملفات المشروع.' : 'No syntax issues detected across project files.'}
                          </p>
                        ) : (
                          allDiagnostics.map((d, idx) => (
                            <button
                              key={`${d.file}-${d.line}-${idx}`}
                              type="button"
                              onClick={() => openFile(d.file, d.line)}
                              className="w-full text-start p-2 rounded border border-red-500/20 bg-red-500/10 hover:bg-red-500/15 text-xs text-red-600 dark:text-red-400 flex items-center justify-between gap-2"
                            >
                              <span className="truncate">{d.messageAr || d.message}</span>
                              <span dir="ltr" className="font-mono shrink-0 tabular-nums">
                                {d.file}:{d.line}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    )}

                    {bottomTab === 'console' && (
                      <pre dir="ltr" className="text-[11px] leading-relaxed font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                        {consoleLines.join('\n')}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Screen 2: Live iPhone Preview Frame */}
          {workspaceMode !== 'code' && (
            <div
              className={`min-w-0 min-h-0 flex flex-col ${
                workspaceMode === 'split'
                  ? 'h-1/2 lg:h-full lg:w-[360px] xl:w-[400px] shrink-0'
                  : 'flex-1 h-full'
              }`}
            >
              <PhonePreviewPane
                stack={project.stack}
                appName={projectName}
                packageName={packageName}
                versionName={versionName}
                files={files}
                lang={lang}
                activeFilePath={activeFilePath}
                appIcon={appConfig.appIcon}
                fullscreen={Boolean(appConfig.fullscreen)}
                statusBarMode={appConfig.statusBarMode}
                orientationMode={appConfig.orientationMode}
                autoRotateOnVideo={appConfig.autoRotateOnVideo}
                notificationPromptEnabled={appConfig.notificationPromptEnabled}
                hideScrollbar={appConfig.hideScrollbar !== false}
                offlineModeEnabled={Boolean(appConfig.offlineModeEnabled)}
                splashEnabled={Boolean(appConfig.splashEnabled && appConfig.splashMediaUrl)}
                splashFrequency={appConfig.splashFrequency || 'always'}
                splashMediaUrl={appConfig.splashMediaUrl}
                splashMediaType={appConfig.splashMediaType}
                splashDurationSec={appConfig.splashDurationSec || 3}
                mediaControlsEnabled={appConfig.mediaControlsEnabled !== false}
                permissions={appConfig.permissions}
                splashTriggerNonce={splashTriggerNonce}
                permissionTestRequest={permissionTestRequest}
                identityVersion={appConfig.identityVersion || 1}
                otaVersion={appConfig.otaVersion || 1}
                otaChangelog={appConfig.otaChangelog}
                otaForceUpdate={Boolean(appConfig.otaForceUpdate)}
                onUpdateStatusBarMode={(mode) => {
                  setAppConfig((p) => ({
                    ...p,
                    statusBarMode: mode,
                    fullscreen: mode === 'hidden',
                  }));
                  setDirty(true);
                }}
                onToggleFullscreen={() => {
                  setAppConfig((p) => {
                    const nextFull = !p.fullscreen;
                    return {
                      ...p,
                      fullscreen: nextFull,
                      statusBarMode: nextFull ? 'hidden' : 'default',
                    };
                  });
                  setDirty(true);
                }}
                onApkUpdateClick={() => void handleOpenBuild()}
                isExpanded={workspaceMode === 'phone'}
                onToggleExpand={() =>
                  setWorkspaceMode((m) => (m === 'phone' ? 'split' : 'phone'))
                }
              />
            </div>
          )}
        </div>
      </div>

      {/* Mobile Bottom Tool Switcher Bar */}
      <nav className="md:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] grid grid-cols-4 shrink-0">
        {railItems.map((item) => {
          const Icon = item.icon;
          const active = sidebarOpen && railTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (railTab === item.id && sidebarOpen) {
                  setSidebarOpen(false);
                } else {
                  setRailTab(item.id);
                  setSidebarOpen(true);
                }
              }}
              className={`py-2 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                active ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-full px-1">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <KeystoreModal
        isOpen={keystoreModalOpen}
        project={{
          ...project,
          name: projectName,
          packageName,
          versionName,
          versionCode,
          files,
          appConfig,
          signingSummary,
        }}
        lang={lang}
        onClose={() => setKeystoreModalOpen(false)}
        onProjectUpdated={(updated) => {
          setSigningSummary(updated.signingSummary);
          onProjectSaved(updated);
          appendLog('Updated project Keystore configuration.');
        }}
      />

      <BuildModal
        isOpen={buildModalOpen}
        project={{
          ...project,
          name: projectName,
          packageName,
          versionName,
          versionCode,
          files,
          appConfig,
          signingSummary,
        }}
        allowAabExport={allowAabExport}
        lang={lang}
        onClose={() => setBuildModalOpen(false)}
        onSaveProjectVersion={async (nextVerName, nextVerCode) => {
          setVersionName(nextVerName);
          setVersionCode(nextVerCode);
          await saveProject({ versionName: nextVerName, versionCode: nextVerCode });
        }}
        onJumpToDiagnostic={(diag) => {
          setBuildModalOpen(false);
          openFile(diag.file, diag.line);
        }}
        onOpenKeystore={() => {
          setBuildModalOpen(false);
          setKeystoreModalOpen(true);
        }}
      />

      <AppManageModal
        isOpen={manageModalOpen}
        project={{
          ...project,
          name: projectName,
          packageName,
          versionName,
          versionCode,
          files,
          appConfig,
          signingSummary,
        }}
        lang={lang}
        initialTab={manageModalInitialTab}
        onClose={() => setManageModalOpen(false)}
        onProjectUpdated={(updated) => {
          setAppConfig(updated.appConfig);
          setSigningSummary(updated.signingSummary);
          onProjectSaved(updated);
          void syncProjectToFirestore(updated);
        }}
        onOpenBuild={() => void handleOpenBuild()}
      />
    </div>
  );
}
