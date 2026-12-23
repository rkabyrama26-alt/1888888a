import { useState } from 'react';
import { X, KeyRound, Upload, ShieldCheck, Trash2, CheckCircle2 } from 'lucide-react';
import type { AppProject, LanguageCode } from '../types/app-builder.ts';
import { apiRequest } from '../utils/api.ts';

interface KeystoreModalProps {
  isOpen: boolean;
  project: AppProject;
  lang: LanguageCode;
  onClose: () => void;
  onProjectUpdated: (updated: AppProject) => void;
}

export function KeystoreModal({ isOpen, project, lang, onClose, onProjectUpdated }: KeystoreModalProps) {
  const [tab, setTab] = useState<'generate' | 'upload'>('generate');
  const [alias, setAlias] = useState('releasekey');
  const [storePassword, setStorePassword] = useState('');
  const [keyPassword, setKeyPassword] = useState('');
  const [commonName, setCommonName] = useState(project.name);
  const [organization, setOrganization] = useState('App Builder');
  const [country, setCountry] = useState('SA');
  const [uploadFileName, setUploadFileName] = useState('');
  const [uploadBase64, setUploadBase64] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!isOpen) return null;

  const isAr = lang === 'ar';
  const summary = project.signingSummary;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ project: AppProject }>(`/api/projects/${project.id}/keystore/generate`, {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          alias,
          storePassword,
          keyPassword: keyPassword || storePassword,
          commonName,
          organization,
          country,
        }),
      });
      onProjectUpdated(res.project);
      setSuccess(isAr ? 'تم إنشاء مفتاح التوقيع الرقمي وحفظه مشفراً بنجاح.' : 'Signing keystore generated and encrypted successfully.');
      setStorePassword('');
      setKeyPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إنشاء Keystore.');
    } finally {
      setBusy(false);
    }
  };

  const handleFilePick = (file: File | undefined) => {
    if (!file) return;
    setUploadFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setUploadBase64(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ project: AppProject }>(`/api/projects/${project.id}/keystore/upload`, {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          fileName: uploadFileName,
          base64Data: uploadBase64,
          alias,
          storePassword,
          keyPassword: keyPassword || storePassword,
        }),
      });
      onProjectUpdated(res.project);
      setSuccess(isAr ? 'تم رفع والتحقق من صحة ملف Keystore وحفظه للمشروع.' : 'Custom keystore verified and attached to project.');
      setStorePassword('');
      setKeyPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر رفع Keystore.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ project: AppProject }>(`/api/projects/${project.id}/keystore`, {
        method: 'DELETE',
        requireAuth: true,
      });
      onProjectUpdated(res.project);
      setSuccess(isAr ? 'تمت إزالة المفتاح المخصص.' : 'Custom keystore removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إزالة المفتاح.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="keystore-modal-title">
      <div className="w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-2xl bg-white dark:bg-[#111723] border border-slate-200 dark:border-slate-800 p-4 sm:p-6 shadow-2xl">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <KeyRound className="w-5 h-5 text-emerald-500 shrink-0" />
            <h2 id="keystore-modal-title" className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
              {isAr ? 'توقيع التطبيق ومفتاح Keystore' : 'App Signing & Keystore'}
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label={isAr ? 'إغلاق' : 'Close'} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mb-4 p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
          {summary?.hasCustomKeystore ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  <ShieldCheck className="w-4 h-4" />
                  {isAr ? 'مفتاح توقيع مخصص مفعّل' : 'Custom Keystore Active'}
                </span>
                <button type="button" onClick={() => void handleRemove()} disabled={busy} className="inline-flex items-center gap-1 text-xs text-red-600 dark:text-red-400 hover:underline">
                  <Trash2 className="w-3.5 h-3.5" />
                  {isAr ? 'إزالة' : 'Remove'}
                </button>
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-300 font-mono">
                File: {summary.keystoreFileName} | Alias: {summary.keystoreAlias}
              </p>
              {summary.sha256Fingerprint && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono break-all">
                  SHA-256: {summary.sha256Fingerprint}
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {isAr
                ? 'لا يوجد مفتاح مخصص حالياً — عند بناء نسخة Release سيُستخدم مفتاح توقيع ثابت خاص بهذا المشروع تلقائياً لضمان قبول تحديثات التطبيق على الهاتف.'
                : 'No custom keystore attached yet — release builds automatically use a persistent per-project signing key.'}
            </p>
          )}
        </div>

        <div className="flex gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 mb-4">
          <button
            type="button"
            onClick={() => setTab('generate')}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors ${
              tab === 'generate' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {isAr ? 'إنشاء Keystore جديد' : 'Generate Keystore'}
          </button>
          <button
            type="button"
            onClick={() => setTab('upload')}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors ${
              tab === 'upload' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {isAr ? 'رفع ملف JKS / P12' : 'Upload JKS / P12'}
          </button>
        </div>

        {error && <div className="mb-3 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">{error}</div>}
        {success && (
          <div className="mb-3 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{success}</span>
          </div>
        )}

        {tab === 'generate' ? (
          <form onSubmit={(e) => void handleGenerate(e)} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Key Alias</label>
                <input type="text" dir="ltr" required value={alias} onChange={(e) => setAlias(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white font-mono" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">{isAr ? 'اسم المطور / الشركة (CN)' : 'Common Name (CN)'}</label>
                <input type="text" required value={commonName} onChange={(e) => setCommonName(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white" />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Store Password</label>
                <input type="password" required minLength={6} value={storePassword} onChange={(e) => setStorePassword(e.target.value)} placeholder="6+ chars" className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Key Password</label>
                <input type="password" value={keyPassword} onChange={(e) => setKeyPassword(e.target.value)} placeholder={isAr ? 'نفس كلمة المتجر إن تُرك فارغاً' : 'Same as store if empty'} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white" />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Organization (O)</label>
                <input type="text" value={organization} onChange={(e) => setOrganization(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Country Code (C)</label>
                <input type="text" dir="ltr" maxLength={2} value={country} onChange={(e) => setCountry(e.target.value.toUpperCase())} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white font-mono" />
              </div>
            </div>
            <button type="submit" disabled={busy} className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors">
              {busy ? (isAr ? 'جاري الإنشاء...' : 'Generating...') : isAr ? 'إنشاء وحفظ Keystore مشفر' : 'Generate & Encrypt Keystore'}
            </button>
          </form>
        ) : (
          <form onSubmit={(e) => void handleUpload(e)} className="space-y-3">
            <label className="flex flex-col items-center justify-center p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] cursor-pointer hover:border-emerald-500 transition-colors">
              <Upload className="w-5 h-5 text-emerald-500 mb-1.5" />
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300 text-center">
                {uploadFileName || (isAr ? 'اختر ملف .jks أو .keystore أو .p12' : 'Choose .jks, .keystore, or .p12')}
              </span>
              <input type="file" accept=".jks,.keystore,.p12,.pfx" className="hidden" onChange={(e) => handleFilePick(e.target.files?.[0])} />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Key Alias</label>
                <input type="text" dir="ltr" required value={alias} onChange={(e) => setAlias(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white font-mono" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Store Password</label>
                <input type="password" required value={storePassword} onChange={(e) => setStorePassword(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white" />
              </div>
            </div>
            <button type="submit" disabled={busy || !uploadBase64} className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors">
              {busy ? (isAr ? 'جاري التحقق...' : 'Verifying...') : isAr ? 'رفع والتحقق من Keystore' : 'Upload & Verify Keystore'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
