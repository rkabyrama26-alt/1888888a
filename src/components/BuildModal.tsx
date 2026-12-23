import { useEffect, useState } from 'react';
import {
  X,
  Download,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Package,
  Smartphone,
  Terminal,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import type {
  AppBuild,
  AppProject,
  BuildDiagnostic,
  BuildFormat,
  BuildMode,
  LanguageCode,
  ToolchainCapabilities,
} from '../types/app-builder.ts';
import { apiRequest, downloadBuildArtifact } from '../utils/api.ts';
import { getStackBuildCapability } from '../utils/builder-logic.ts';

interface BuildModalProps {
  isOpen: boolean;
  project: AppProject;
  allowAabExport: boolean;
  lang: LanguageCode;
  onClose: () => void;
  onSaveProjectVersion: (versionName: string, versionCode: number) => Promise<void>;
  onJumpToDiagnostic?: (diag: BuildDiagnostic) => void;
  onOpenKeystore: () => void;
}

export function BuildModal({
  isOpen,
  project,
  allowAabExport,
  lang,
  onClose,
  onSaveProjectVersion,
  onJumpToDiagnostic,
  onOpenKeystore,
}: BuildModalProps) {
  const [format, setFormat] = useState<BuildFormat>('apk');
  const [buildMode, setBuildMode] = useState<BuildMode>('release');
  const [versionName, setVersionName] = useState(project.versionName);
  const [versionCode, setVersionCode] = useState(project.versionCode);
  const [activeBuild, setActiveBuild] = useState<AppBuild | null>(null);
  const [recentBuilds, setRecentBuilds] = useState<AppBuild[]>([]);
  const [toolchain, setToolchain] = useState<ToolchainCapabilities | null>(null);
  const [starting, setStarting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isAr = lang === 'ar';
  const capability = getStackBuildCapability(project.stack, toolchain || undefined);

  useEffect(() => {
    if (!isOpen) return;
    setVersionName(project.versionName);
    setVersionCode(project.versionCode);
    setError(null);

    fetch('/api/system/toolchain')
      .then((r) => r.json())
      .then((d: { toolchain?: ToolchainCapabilities }) => {
        if (d.toolchain) {
          setToolchain(d.toolchain);
          const cap = getStackBuildCapability(project.stack, d.toolchain);
          if (!cap.canBuildApk) {
            setFormat('source');
          }
        }
      })
      .catch(() => {});

    apiRequest<{ builds: AppBuild[] }>('/api/builds', { requireAuth: true })
      .then((res) => {
        const projBuilds = res.builds.filter((b) => b.projectId === project.id).slice(0, 6);
        setRecentBuilds(projBuilds);
        const running = projBuilds.find(
          (b) => b.status === 'queued' || b.status === 'compiling' || b.status === 'packaging',
        );
        if (running) {
          setActiveBuild(running);
        }
      })
      .catch(() => {});
  }, [isOpen, project.id, project.stack, project.versionName, project.versionCode]);

  useEffect(() => {
    if (!isOpen || !activeBuild) return;
    if (activeBuild.status === 'completed' || activeBuild.status === 'failed') return;

    const timer = setInterval(() => {
      apiRequest<{ build: AppBuild }>(`/api/builds/${activeBuild.id}`, { requireAuth: true })
        .then((res) => {
          setActiveBuild(res.build);
          if (res.build.status === 'completed' || res.build.status === 'failed') {
            setRecentBuilds((prev) => [res.build, ...prev.filter((item) => item.id !== res.build.id)].slice(0, 6));
          }
        })
        .catch(() => {});
    }, 1500);

    return () => clearInterval(timer);
  }, [isOpen, activeBuild]);

  if (!isOpen) return null;

  const handleStartBuild = async () => {
    setError(null);
    setStarting(true);
    try {
      if (versionName !== project.versionName || versionCode !== project.versionCode) {
        await onSaveProjectVersion(versionName, versionCode);
      }
      const res = await apiRequest<{ build: AppBuild }>('/api/builds', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({ projectId: project.id, format, buildMode }),
      });
      setActiveBuild(res.build);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر بدء عملية البناء.');
    } finally {
      setStarting(false);
    }
  };

  const handleDownload = async (buildItem: AppBuild) => {
    setDownloading(true);
    setError(null);
    try {
      await downloadBuildArtifact(buildItem.id, buildItem.fileName || `${project.packageName}.${buildItem.format}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تنزيل الملف.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="build-modal-title">
      <div className="w-full max-w-2xl max-h-[92dvh] overflow-y-auto rounded-2xl bg-white dark:bg-[#111723] border border-slate-200 dark:border-slate-800 p-4 sm:p-6 shadow-2xl">
        <div className="flex items-center justify-between gap-3 mb-5">
          <div className="flex items-center gap-3 min-w-0">
            {project.appConfig?.appIcon ? (
              <img
                src={project.appConfig.appIcon}
                alt={project.name}
                className="w-10 h-10 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <Package className="w-5 h-5 text-emerald-500 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <h2 id="build-modal-title" className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                  {isAr ? `بناء وتصدير: ${project.name}` : `Build & Export: ${project.name}`}
                </h2>
                {(project.appConfig?.statusBarMode === 'hidden' || project.appConfig?.fullscreen) && (
                  <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                    · {isAr ? 'ملء الشاشة' : 'Fullscreen'}
                  </span>
                )}
                {project.appConfig?.statusBarMode === 'transparent' && (
                  <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                    · {isAr ? 'شريط شفاف' : 'Transparent Bar'}
                  </span>
                )}
              </div>
              <p dir="ltr" className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                {project.packageName} · {project.stack.toUpperCase()}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label={isAr ? 'إغلاق' : 'Close'} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div
          className={`mb-4 p-3 rounded-xl border text-xs flex items-start justify-between gap-3 ${
            capability.canBuildApk
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
          }`}
          data-testid="build-capability-banner"
        >
          <div className="space-y-0.5">
            <p className="font-bold">{isAr ? capability.labelAr : capability.labelEn}</p>
            <p className="text-[11px] opacity-90">{isAr ? capability.descriptionAr : capability.descriptionEn}</p>
          </div>
          <span className="text-[10px] font-mono uppercase shrink-0 opacity-80">{project.stack}</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-5">
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {isAr ? 'صيغة التصدير' : 'Output Format'}
              </span>
              <div className="flex gap-1.5">
                {(['apk', 'aab', 'source'] as BuildFormat[]).map((fmt) => {
                  const disabled =
                    (fmt === 'apk' && !capability.canBuildApk) ||
                    (fmt === 'aab' && (!allowAabExport || !capability.canBuildAab));
                  return (
                    <button
                      key={fmt}
                      type="button"
                      disabled={disabled}
                      onClick={() => setFormat(fmt)}
                      data-testid={`build-format-${fmt}`}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                        format === fmt
                          ? 'bg-emerald-600 text-white'
                          : 'bg-white dark:bg-[#111723] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                      } disabled:opacity-40 disabled:cursor-not-allowed`}
                    >
                      {fmt === 'source' ? (isAr ? 'SOURCE ZIP' : 'SOURCE ZIP') : fmt.toUpperCase()}
                    </button>
                  );
                })}
              </div>
            </div>

            {format !== 'source' && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {isAr ? 'وضع التجميع' : 'Build Mode'}
                </span>
                <div className="flex gap-1.5">
                  {(['release', 'debug'] as BuildMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setBuildMode(m)}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                        buildMode === m
                          ? 'bg-slate-900 dark:bg-emerald-500/20 text-white dark:text-emerald-300 border border-emerald-500/40'
                          : 'bg-white dark:bg-[#111723] text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {m === 'release' ? 'Release (Signed)' : 'Debug'}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>
                  {project.signingSummary?.hasCustomKeystore
                    ? `${project.signingSummary.keystoreAlias}`
                    : isAr
                      ? 'توقيع تلقائي ثابت للمشروع'
                      : 'Project release keystore'}
                </span>
              </div>
              <button type="button" onClick={onOpenKeystore} className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline">
                {isAr ? 'إدارة Keystore' : 'Configure Keystore'}
              </button>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {isAr ? 'تحديث رقم الإصدار' : 'App Release Version'}
              </span>
              <button type="button" onClick={() => setVersionCode((c) => c + 1)} className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 hover:underline">
                <RefreshCw className="w-3 h-3" />
                {isAr ? 'ترقية Version Code' : 'Bump Code'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Version Name</label>
                <input type="text" dir="ltr" value={versionName} onChange={(e) => setVersionName(e.target.value)} className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723] text-slate-900 dark:text-white font-mono" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Version Code</label>
                <input type="number" dir="ltr" min={1} value={versionCode} onChange={(e) => setVersionCode(Math.max(1, Number(e.target.value) || 1))} className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111723] text-slate-900 dark:text-white font-mono tabular-nums" />
              </div>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isAr
                ? 'احتفظ بنفس Package Name والمفتاح لتثبيت النسخة الجديدة كتحديث فوق القديمة.'
                : 'Keep the same Package Name & Keystore to install updates over existing builds.'}
            </p>
          </div>
        </div>

        {error && <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-sm text-red-600 dark:text-red-400">{error}</div>}

        <button
          type="button"
          onClick={() => void handleStartBuild()}
          disabled={
            starting ||
            (format !== 'source' && !capability.canBuildApk) ||
            (activeBuild !== null && activeBuild.status !== 'completed' && activeBuild.status !== 'failed')
          }
          data-testid="start-build-btn"
          className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors mb-5"
        >
          {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Package className="w-4 h-4" />}
          {format === 'source'
            ? isAr ? 'تصدير كود المصدر (ZIP)' : 'Export Source Code (ZIP)'
            : isAr ? `بدء البناء الحقيقي (${format.toUpperCase()})` : `Start Real Build (${format.toUpperCase()})`}
        </button>

        {activeBuild && (
          <div className="mb-5 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {activeBuild.status === 'completed' ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                ) : activeBuild.status === 'failed' ? (
                  <AlertCircle className="w-5 h-5 text-red-500" />
                ) : (
                  <Loader2 className="w-5 h-5 text-emerald-500 animate-spin" />
                )}
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  {activeBuild.status === 'completed'
                    ? isAr ? 'اكتمل البناء بنجاح!' : 'Build Succeeded!'
                    : activeBuild.status === 'failed'
                      ? isAr ? 'فشل البناء' : 'Build Failed'
                      : activeBuild.progress <= 34
                        ? isAr ? 'جاري تجهيز أدوات Android وتجميع APK...' : 'Preparing Android Toolchain & Compiling...'
                        : isAr ? 'جاري تجميع وتوقيع الحزمة على الخادم...' : 'Compiling & Signing Package...'}
                </span>
              </div>
              <span className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400">{activeBuild.progress}%</span>
            </div>

            <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div className={`h-full transition-all duration-500 ${activeBuild.status === 'failed' ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${activeBuild.progress}%` }} />
            </div>

            {activeBuild.errorMessage && <p className="text-xs text-red-600 dark:text-red-400">{activeBuild.errorMessage}</p>}

            {activeBuild.diagnostics && activeBuild.diagnostics.length > 0 && (
              <div className="space-y-1.5">
                {activeBuild.diagnostics.map((d, idx) => (
                  <button key={`${d.file}-${d.line}-${idx}`} type="button" onClick={() => onJumpToDiagnostic?.(d)} className="w-full text-right p-2 rounded-lg bg-red-500/10 hover:bg-red-500/15 border border-red-500/20 text-xs text-red-600 dark:text-red-400 flex items-center justify-between gap-2">
                    <span className="truncate">{d.messageAr || d.message}</span>
                    <span className="font-mono shrink-0">{d.file}:{d.line}</span>
                  </button>
                ))}
              </div>
            )}

            {activeBuild.status === 'completed' && activeBuild.fileName && (
              <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-slate-900 dark:text-white font-mono">{activeBuild.fileName}</p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                    {activeBuild.fileSizeBytes ? `${(activeBuild.fileSizeBytes / 1024).toFixed(1)} KB` : ''}
                    {activeBuild.sha256 ? ` • SHA256: ${activeBuild.sha256.slice(0, 16)}...` : ''}
                  </p>
                  {activeBuild.artifactVerified === false && (
                    <p className="text-[11px] font-semibold text-red-600 dark:text-red-400">
                      {isAr ? 'تعذر التحقق من سلامة الملف على الخادم.' : 'Artifact integrity verification failed on server.'}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={downloading || activeBuild.artifactVerified === false || !activeBuild.sha256}
                  onClick={() => void handleDownload(activeBuild)}
                  data-testid="download-build-btn"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold shrink-0"
                >
                  <Download className="w-4 h-4" />
                  {isAr ? 'تنزيل الحزمة الموثقة' : 'Download Verified'}
                </button>
              </div>
            )}

            {activeBuild.status === 'completed' && activeBuild.format === 'apk' && (
              <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                  <Smartphone className="w-4 h-4 text-emerald-500" />
                  <span>{isAr ? 'خطوات التثبيت على هاتف Android:' : 'Install on Android Phone:'}</span>
                </div>
                <p>
                  {isAr
                    ? '1) نزّل ملف APK وانقله إلى الهاتف أو افتحه من التنزيلات. 2) فعّل خيار التثبيت من مصادر غير معروفة عند الطلب. 3) اضغط تثبيت ثم افتح تطبيقك مباشرة.'
                    : '1) Transfer the APK to your Android phone. 2) Allow installing from this source when prompted. 3) Tap Install and launch your app.'}
                </p>
              </div>
            )}

            {activeBuild.buildLogs && (
              <div className="rounded-lg bg-[#0D1117] border border-slate-800 p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 mb-2">
                  <Terminal className="w-3.5 h-3.5" />
                  <span>Build Output</span>
                </div>
                <pre dir="ltr" className="text-[11px] leading-relaxed text-slate-300 font-mono max-h-44 overflow-y-auto whitespace-pre-wrap break-all">
                  {activeBuild.buildLogs}
                </pre>
              </div>
            )}
          </div>
        )}

        {recentBuilds.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-400">
              {isAr ? 'آخر النسخ المبنية لهذا المشروع' : 'Recent Builds for This Project'}
            </h3>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {recentBuilds.map((b) => (
                <div key={b.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white dark:bg-slate-900/40 text-xs">
                  <div className="min-w-0">
                    <p className="font-mono font-semibold text-slate-800 dark:text-slate-200 truncate">
                      {b.format.toUpperCase()} v{b.versionName} ({b.versionCode}) • {b.buildMode}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {b.status === 'completed' ? `${((b.fileSizeBytes || 0) / 1024).toFixed(1)} KB` : b.status === 'failed' ? b.errorMessage || 'Failed' : `${b.progress}%`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {b.status === 'completed' && b.fileName && (
                      <button
                        type="button"
                        disabled={b.artifactVerified === false || !b.sha256}
                        onClick={() => void handleDownload(b)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white font-medium"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {isAr ? 'تنزيل' : 'Download'}
                      </button>
                    )}
                    <button type="button" onClick={() => setActiveBuild(b)} className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                      {isAr ? 'السجل' : 'Logs'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
