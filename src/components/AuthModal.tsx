import { useEffect, useState } from 'react';
import { X, Mail, Lock, User, ShieldCheck, KeyRound, ArrowRight, ArrowLeft, Copy, Check, ExternalLink } from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import { signInWithGoogle } from '../lib/firebase.ts';
import { apiRequest, setMemoryAuthToken } from '../utils/api.ts';
import type { LanguageCode, UserProfile } from '../types/app-builder.ts';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset' | 'admin';

interface AuthModalProps {
  isOpen: boolean;
  initialMode?: AuthMode;
  initialError?: unknown;
  lang?: LanguageCode;
  onClose: () => void;
  onAuthenticated: (user: UserProfile, openAdmin?: boolean) => void;
}

function extractFirebaseErrorCode(err: unknown): string {
  const code = (err as { code?: string })?.code;
  if (typeof code === 'string' && code) return code;
  const raw = err instanceof Error ? err.message : '';
  const match = /\((auth\/[a-z0-9-]+)\)/i.exec(raw);
  return match ? match[1].toLowerCase() : raw;
}

function isUnauthorizedDomainError(err: unknown): boolean {
  const codeOrRaw = extractFirebaseErrorCode(err);
  const msg = err instanceof Error ? err.message : '';
  return codeOrRaw.includes('auth/unauthorized-domain') || msg.includes('auth/unauthorized-domain');
}

function formatGoogleAuthError(err: unknown, isAr: boolean): string {
  const codeOrRaw = extractFirebaseErrorCode(err);
  const raw = err instanceof Error ? err.message : '';
  if (isUnauthorizedDomainError(err)) {
    return isAr
      ? 'تسجيل الدخول عبر Google غير مصرّح لهذا النطاق بعد في إعدادات Firebase. أضف النطاق التالي إلى Authorized domains أو استخدم البريد الإلكتروني وكلمة المرور أدناه مباشرة:'
      : 'Google Sign-In is not authorized for this domain in Firebase yet. Add the domain below to Authorized domains, or sign in with email and password:';
  }
  if (codeOrRaw.includes('auth/popup-blocked') || raw.includes('auth/popup-blocked')) {
    return isAr
      ? 'المتصفح منع فتح نافذة Google المنبثقة. اسمح بالنوافذ المنبثقة أو استخدم البريد الإلكتروني وكلمة المرور.'
      : 'The browser blocked the Google sign-in popup. Allow popups or use email and password.';
  }
  if (
    codeOrRaw.includes('auth/popup-closed-by-user') ||
    codeOrRaw.includes('auth/cancelled-popup-request') ||
    raw.includes('auth/popup-closed-by-user') ||
    raw.includes('auth/cancelled-popup-request')
  ) {
    return isAr
      ? 'تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية.'
      : 'The sign-in window was closed before completing authentication.';
  }
  if (codeOrRaw.includes('auth/operation-not-allowed') || raw.includes('auth/operation-not-allowed')) {
    return isAr
      ? 'مزود Google غير مفعّل في إعدادات Firebase. استخدم البريد الإلكتروني وكلمة المرور أو فعّل Google Sign-In.'
      : 'Google Sign-In is disabled in Firebase settings. Use email and password instead.';
  }
  if (codeOrRaw.includes('auth/network-request-failed') || raw.includes('auth/network-request-failed')) {
    return isAr
      ? 'تعذر الاتصال بخدمة المصادقة. تحقق من الشبكة وحاول مجدداً.'
      : 'Unable to reach authentication service. Check your connection and try again.';
  }
  if (codeOrRaw.includes('auth/web-storage-unsupported') || raw.includes('auth/web-storage-unsupported')) {
    return isAr
      ? 'المتصفح يقيّد ملفات الارتباط أو مساحة التخزين المحلية المطلوبة لـ Google. فعّل ملفات الارتباط أو سجّل الدخول بالبريد الإلكتروني وكلمة المرور.'
      : 'Your browser restricts cookies or storage required for Google Sign-In. Enable storage or sign in with email and password.';
  }
  if (codeOrRaw.includes('auth/missing-or-invalid-nonce') || raw.includes('auth/missing-or-invalid-nonce')) {
    return isAr
      ? 'انتهت صلاحية جلسة التحقق مع Google. أعد المحاولة أو استخدم البريد الإلكتروني وكلمة المرور.'
      : 'The Google verification session expired. Please retry or use email and password.';
  }
  if (codeOrRaw.includes('auth/internal-error') || raw.includes('auth/internal-error')) {
    return isAr
      ? 'حدث خطأ مؤقت في نافذة Google (قد يكون بسبب حجب النوافذ أو ملفات الارتباط في المتصفح). أعد المحاولة أو سجّل الدخول بالبريد الإلكتروني وكلمة المرور.'
      : 'Temporary error in Google Sign-In (often caused by blocked popups or browser storage restrictions). Please retry or sign in with email and password.';
  }
  if (codeOrRaw.includes('auth/unauthorized-continue-uri') || raw.includes('auth/unauthorized-continue-uri')) {
    return isAr
      ? 'رابط العودة غير مصرّح به في Firebase Authentication.'
      : 'The redirect URL is not authorized in Firebase Authentication.';
  }
  return raw || (isAr ? 'تعذر تسجيل الدخول عبر Google.' : 'Unable to sign in with Google.');
}

export function AuthModal({
  isOpen,
  initialMode = 'login',
  initialError = null,
  lang = 'ar',
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const isAr = lang !== 'en';
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [adminPasscode, setAdminPasscode] = useState('');
  const [adminStatus, setAdminStatus] = useState<{
    claimed: boolean;
    hasEnvPasscode: boolean;
    bootstrapEmail: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<string | null>(null);
  const [domainCopied, setDomainCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
    if (isOpen && initialError) {
      setError(formatGoogleAuthError(initialError, isAr));
      if (isUnauthorizedDomainError(initialError) && typeof window !== 'undefined') {
        setUnauthorizedDomain(window.location.hostname);
      } else {
        setUnauthorizedDomain(null);
      }
    } else {
      setError(null);
      setUnauthorizedDomain(null);
    }
    setDomainCopied(false);
    setNotice(null);
  }, [initialMode, initialError, isOpen, isAr]);

  useEffect(() => {
    if (isOpen && mode === 'admin') {
      apiRequest<{ claimed: boolean; hasEnvPasscode: boolean; bootstrapEmail: string }>(
        '/api/auth/admin/status',
      )
        .then((res) => {
          setAdminStatus(res);
          setEmail((prev) => prev || res.bootstrapEmail);
        })
        .catch(() => {
          // Ignore status fetch error
        });
    }
  }, [isOpen, mode]);

  if (!isOpen) return null;

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError(
        isAr
          ? 'يرجى إدخال البريد الإلكتروني وكلمة المرور.'
          : 'Please enter your email and password.',
      );
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail, password }),
      });
      setMemoryAuthToken(res.token);
      onAuthenticated(res.user);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : isAr ? 'تعذر تسجيل الدخول.' : 'Unable to sign in.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const cleanEmail = email.trim().toLowerCase();
    const cleanUsername = username.trim();
    if (cleanUsername.length < 2) {
      setError(
        isAr
          ? 'اسم المستخدم يجب أن لا يقل عن حرفين.'
          : 'Username must be at least 2 characters.',
      );
      return;
    }
    if (!cleanEmail.includes('@')) {
      setError(
        isAr ? 'يرجى إدخال بريد إلكتروني صحيح.' : 'Please enter a valid email address.',
      );
      return;
    }
    if (password.length < 8) {
      setError(
        isAr
          ? 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.'
          : 'Password must be at least 8 characters.',
      );
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail, username: cleanUsername, password }),
      });
      setMemoryAuthToken(res.token);
      onAuthenticated(res.user);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر إنشاء الحساب.'
            : 'Unable to create account.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      setNotice(res.message);
      setMode('reset');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر إرسال طلب الاستعادة.'
            : 'Unable to send reset request.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          code: resetCode.trim(),
          newPassword: password,
        }),
      });
      setNotice(
        isAr
          ? 'تم تحديث كلمة المرور بنجاح. يمكنك تسجيل الدخول الآن.'
          : 'Password updated successfully. You can sign in now.',
      );
      setMode('login');
      setPassword('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر إعادة تعيين كلمة المرور.'
            : 'Unable to reset password.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCopyDomain = async (domain: string) => {
    try {
      await navigator.clipboard.writeText(domain);
      setDomainCopied(true);
      setTimeout(() => setDomainCopied(false), 2000);
    } catch {
      // Fallback for restricted mobile webviews
      setDomainCopied(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setUnauthorizedDomain(null);
    setDomainCopied(false);
    setNotice(null);
    setLoading(true);
    try {
      const outcome = await signInWithGoogle();
      if (outcome.status === 'redirecting') {
        setNotice(
          isAr
            ? 'جاري تحويلك إلى صفحة Google لإتمام تسجيل الدخول...'
            : 'Redirecting to Google to complete sign-in...',
        );
        return;
      }
      const idToken = await outcome.credential.user.getIdToken();
      const res = await apiRequest<{ token?: string; user: UserProfile }>('/api/auth/google', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      setMemoryAuthToken(res.token || null);
      onAuthenticated(res.user, res.user.role === 'admin' && mode === 'admin');
      onClose();
    } catch (err) {
      setError(formatGoogleAuthError(err, isAr));
      if (isUnauthorizedDomainError(err) && typeof window !== 'undefined') {
        setUnauthorizedDomain(window.location.hostname);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleAdminClaimOrLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const cleanEmail = email.trim().toLowerCase();
    try {
      if (adminStatus?.claimed && !adminStatus.hasEnvPasscode) {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: cleanEmail, password }),
        });
        if (res.user.role !== 'admin') {
          throw new Error(
            isAr
              ? 'هذا الحساب لا يملك صلاحيات المدير.'
              : 'This account does not have administrator privileges.',
          );
        }
        setMemoryAuthToken(res.token);
        onAuthenticated(res.user, true);
        onClose();
      } else {
        const claimRes = await apiRequest<{ token: string }>('/api/auth/admin/claim', {
          method: 'POST',
          body: JSON.stringify({ email: cleanEmail, password, passcode: adminPasscode }),
        });
        setMemoryAuthToken(claimRes.token);
        const me = await apiRequest<{ user: UserProfile }>('/api/auth/me', { requireAuth: true });
        onAuthenticated(me.user, true);
        onClose();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر الدخول إلى لوحة المدير.'
            : 'Unable to sign in to admin console.',
      );
    } finally {
      setLoading(false);
    }
  };

  const inputBase =
    'w-full h-11 text-sm rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/90 dark:bg-[#0B1018] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/70 focus:border-emerald-500 transition-colors';
  const BackIcon = isAr ? ArrowRight : ArrowLeft;

  const titleText =
    mode === 'login'
      ? isAr
        ? 'مرحباً بعودتك'
        : 'Welcome back'
      : mode === 'register'
        ? isAr
          ? 'إنشاء حساب جديد'
          : 'Create your account'
        : mode === 'forgot'
          ? isAr
            ? 'استعادة كلمة المرور'
            : 'Reset password'
          : mode === 'reset'
            ? isAr
              ? 'تعيين كلمة مرور جديدة'
              : 'Set a new password'
            : isAr
              ? 'دخول الإدارة'
              : 'Admin access';

  const subtitleText =
    mode === 'login'
      ? isAr
        ? 'سجّل الدخول للمتابعة إلى مشاريعك على App Builder'
        : 'Sign in to manage your projects on App Builder'
      : mode === 'register'
        ? isAr
          ? 'ابدأ بناء وتصدير تطبيقاتك بسهولة'
          : 'Start building and exporting your apps in minutes'
        : mode === 'forgot'
          ? isAr
            ? 'أدخل بريدك الإلكتروني لإرسال رمز التحقق'
            : 'Enter your email address to receive a recovery code'
          : mode === 'reset'
            ? isAr
              ? 'أدخل رمز التحقق وكلمة المرور الجديدة'
              : 'Enter the verification code and your new password'
            : isAr
              ? 'وصول مخصص لإدارة منصة App Builder'
              : 'Authorized access for App Builder administration';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      dir={isAr ? 'rtl' : 'ltr'}
    >
      <div className="relative w-full max-w-[430px] max-h-[92dvh] overflow-y-auto rounded-2xl bg-white dark:bg-[#0F1621] border border-slate-200/90 dark:border-slate-800 shadow-[0_24px_80px_-16px_rgba(0,0,0,0.65)] overflow-x-hidden">
        {/* Subtle brand accent strip */}
        <div className="h-1 w-full bg-gradient-to-r from-emerald-600 via-emerald-400 to-teal-500" />

        <div className="p-5 sm:p-6">
          {/* Close button */}
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق نافذة الحساب' : 'Close account dialog'}
            className="absolute top-4 end-4 p-2 rounded-xl text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>

          {/* Brand identity header */}
          <div className="flex flex-col items-center text-center mb-5 pt-1">
            <div className="relative mb-3">
              <div className="w-14 h-14 rounded-2xl bg-[#0B1218] p-1 border border-emerald-500/35 shadow-lg shadow-emerald-950/30 flex items-center justify-center overflow-hidden">
                <img
                  src="/assets/brand/appbuilder-icon.png"
                  alt="App Builder"
                  className="w-full h-full rounded-xl object-cover"
                />
              </div>
            </div>
            <span className="text-[11px] font-bold tracking-[0.14em] uppercase text-emerald-600 dark:text-emerald-400 mb-1">
              App Builder
            </span>
            <h2
              id="auth-modal-title"
              className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight"
            >
              {titleText}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-[300px] leading-relaxed">
              {subtitleText}
            </p>
          </div>

          {/* Mode tabs */}
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-[#090D14] border border-slate-200/80 dark:border-slate-800 rounded-xl mb-5">
            <button
              type="button"
              onClick={() => { setMode('login'); setError(null); setUnauthorizedDomain(null); setNotice(null); }}
              className={`h-9 text-xs font-semibold rounded-lg transition-all ${
                mode === 'login'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm ring-1 ring-slate-200/70 dark:ring-slate-700'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {isAr ? 'دخول' : 'Sign in'}
            </button>
            <button
              type="button"
              onClick={() => { setMode('register'); setError(null); setUnauthorizedDomain(null); setNotice(null); }}
              className={`h-9 text-xs font-semibold rounded-lg transition-all ${
                mode === 'register'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm ring-1 ring-slate-200/70 dark:ring-slate-700'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {isAr ? 'حساب جديد' : 'Sign up'}
            </button>
            <button
              type="button"
              onClick={() => { setMode('admin'); setError(null); setUnauthorizedDomain(null); setNotice(null); }}
              className={`h-9 text-xs font-semibold rounded-lg transition-all ${
                mode === 'admin'
                  ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm ring-1 ring-emerald-500/25'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {isAr ? 'الإدارة' : 'Admin'}
            </button>
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 text-xs sm:text-[13px] leading-relaxed space-y-2.5">
              <p>{error}</p>
              {unauthorizedDomain && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center gap-2 rounded-lg bg-slate-900 dark:bg-slate-950/70 border border-red-500/30 px-2.5 py-2" dir="ltr">
                    <code className="flex-1 text-[11px] font-mono text-slate-100 select-all break-all">
                      {unauthorizedDomain}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyDomain(unauthorizedDomain)}
                      className="shrink-0 inline-flex items-center gap-1 rounded-md bg-white/10 hover:bg-white/20 px-2 py-1 text-[11px] font-semibold text-white transition-colors"
                    >
                      {domainCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{domainCopied ? (isAr ? 'تم' : 'Copied') : (isAr ? 'نسخ' : 'Copy')}</span>
                    </button>
                  </div>
                  <a
                    href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-red-700 dark:text-red-300 hover:text-red-800 dark:hover:text-red-200 underline underline-offset-2"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {isAr
                        ? 'فتح إعدادات النطاقات المصرّح بها في Firebase'
                        : 'Open Firebase Authorized domains settings'}
                    </span>
                  </a>
                </div>
              )}
            </div>
          )}
          {notice && (
            <div className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-xs sm:text-[13px] leading-relaxed">
              {notice}
            </div>
          )}

          {(mode === 'login' || mode === 'register') && (
            <>
              <form
                onSubmit={mode === 'login' ? handleEmailLogin : handleRegister}
                noValidate
                className="space-y-3.5"
              >
                {mode === 'register' && (
                  <div>
                    <label
                      htmlFor="auth-username"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {isAr ? 'اسم المستخدم' : 'Username'}
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                      <input
                        id="auth-username"
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder={isAr ? 'اسمك' : 'Your name'}
                        className={`${inputBase} ps-10 pe-3.5`}
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="auth-email"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {isAr ? 'البريد الإلكتروني' : 'Email address'}
                  </label>
                  <div className="relative" dir="ltr">
                    <Mail className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 left-3.5 pointer-events-none" />
                    <input
                      id="auth-email"
                      type="email"
                      dir="ltr"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      className={`${inputBase} pl-10 pr-3.5 text-left`}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="auth-password"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      {isAr ? 'كلمة المرور' : 'Password'}
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => setMode('forgot')}
                        className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                      >
                        {isAr ? 'نسيت كلمة المرور؟' : 'Forgot password?'}
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                    <input
                      id="auth-password"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={isAr ? '8 أحرف على الأقل' : 'At least 8 characters'}
                      className={`${inputBase} ps-10 pe-3.5`}
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 disabled:opacity-60 text-white text-sm font-bold shadow-sm shadow-emerald-950/20 transition-all"
                >
                  {loading
                    ? isAr
                      ? 'جاري المعالجة...'
                      : 'Processing...'
                    : mode === 'login'
                      ? isAr
                        ? 'تسجيل الدخول'
                        : 'Sign in'
                      : isAr
                        ? 'إنشاء الحساب'
                        : 'Create account'}
                </button>
              </form>

              <div className="my-4 flex items-center gap-3 text-[11px] font-medium text-slate-400">
                <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                <span>{isAr ? 'أو' : 'OR'}</span>
                <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
              </div>

              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={loading}
                className="w-full h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131C2A] hover:bg-slate-50 dark:hover:bg-slate-800/90 disabled:opacity-60 text-slate-800 dark:text-slate-100 text-sm font-semibold transition-colors flex items-center justify-center gap-2.5"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                <span>
                  {isAr ? 'المتابعة باستخدام Google' : 'Continue with Google'}
                </span>
              </button>
            </>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleForgot} className="space-y-3.5">
              <div>
                <label
                  htmlFor="forgot-email"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {isAr ? 'البريد الإلكتروني' : 'Email address'}
                </label>
                <div className="relative" dir="ltr">
                  <Mail className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 left-3.5 pointer-events-none" />
                  <input
                    id="forgot-email"
                    type="email"
                    dir="ltr"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className={`${inputBase} pl-10 pr-3.5 text-left`}
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-bold transition-colors"
              >
                {loading
                  ? isAr
                    ? 'جاري الإرسال...'
                    : 'Sending...'
                  : isAr
                    ? 'إرسال رمز الاستعادة'
                    : 'Send recovery code'}
              </button>
              <button
                type="button"
                onClick={() => setMode('login')}
                className="w-full h-10 text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center justify-center gap-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors"
              >
                <BackIcon className="w-3.5 h-3.5" />
                <span>{isAr ? 'العودة لتسجيل الدخول' : 'Back to sign in'}</span>
              </button>
            </form>
          )}

          {mode === 'reset' && (
            <form onSubmit={handleReset} className="space-y-3.5">
              <div>
                <label
                  htmlFor="reset-code"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {isAr ? 'رمز التحقق' : 'Verification code'}
                </label>
                <input
                  id="reset-code"
                  type="text"
                  required
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  className={`${inputBase} px-3.5 font-mono`}
                />
              </div>
              <div>
                <label
                  htmlFor="reset-pwd"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {isAr ? 'كلمة المرور الجديدة' : 'New password'}
                </label>
                <input
                  id="reset-pwd"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={`${inputBase} px-3.5`}
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-bold transition-colors"
              >
                {loading
                  ? isAr
                    ? 'جاري التحديث...'
                    : 'Updating...'
                  : isAr
                    ? 'حفظ كلمة المرور'
                    : 'Save password'}
              </button>
            </form>
          )}

          {mode === 'admin' && (
            <form onSubmit={handleAdminClaimOrLogin} className="space-y-3.5">
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center gap-2.5">
                <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>
                  {adminStatus?.claimed
                    ? isAr
                      ? 'دخول المدير المعتمد'
                      : 'Authorized administrator sign-in'
                    : isAr
                      ? 'إعداد كلمة مرور المدير'
                      : 'Configure administrator password'}
                </span>
              </div>

              <div>
                <label
                  htmlFor="admin-email"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {isAr ? 'بريد المدير' : 'Admin email'}
                </label>
                <div className="relative" dir="ltr">
                  <Mail className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 left-3.5 pointer-events-none" />
                  <input
                    id="admin-email"
                    type="email"
                    dir="ltr"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={`${inputBase} pl-10 pr-3.5 text-left`}
                  />
                </div>
              </div>

              {adminStatus?.hasEnvPasscode ? (
                <div>
                  <label
                    htmlFor="admin-passcode"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {isAr ? 'رمز المدير السري' : 'Admin secret passcode'}
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                    <input
                      id="admin-passcode"
                      type="password"
                      required
                      value={adminPasscode}
                      onChange={(e) => setAdminPasscode(e.target.value)}
                      className={`${inputBase} ps-10 pe-3.5`}
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="admin-password"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {isAr ? 'كلمة المرور (8 أحرف على الأقل)' : 'Password (min 8 characters)'}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                    <input
                      id="admin-password"
                      type="password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className={`${inputBase} ps-10 pe-3.5`}
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-bold transition-colors"
              >
                {loading
                  ? isAr
                    ? 'جاري التحقق...'
                    : 'Verifying...'
                  : isAr
                    ? 'دخول الإدارة'
                    : 'Sign in as admin'}
              </button>

              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={loading}
                className="w-full h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131C2A] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/90 transition-colors"
              >
                {isAr ? 'دخول المدير عبر Google' : 'Admin sign-in with Google'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
