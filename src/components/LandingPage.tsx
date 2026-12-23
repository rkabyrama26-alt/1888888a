import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  FolderOpen,
  Gem,
  Headphones,
  Layers,
  LogIn,
  Rocket,
  ShieldCheck,
  Star,
  Zap,
} from 'lucide-react';
import brandCubeImg from '../assets/images/brand_cube_icon_1797761230971.jpg';
import heroCubesImg from '../assets/images/landing_hero_cubes_1797761231080.jpg';
import laptopDashboardImg from '../assets/images/landing_laptop_dashboard_1797761230223.jpg';
import type {
  AppTemplate,
  LanguageCode,
  PlatformAd,
  ProjectStack,
  UserProfile,
} from '../types/app-builder.ts';

interface LandingPageProps {
  lang: LanguageCode;
  user: UserProfile | null;
  templates: AppTemplate[];
  ads: PlatformAd[];
  initialTotalApps?: number | null;
  onStartNewApp: () => void;
  onOpenDashboard: () => void;
  onSelectStack: (stack: ProjectStack) => void;
  onSelectTemplate: (template: AppTemplate) => void;
  onOpenAuth: (mode?: 'login' | 'register' | 'admin') => void;
}

export function LandingPage({
  lang,
  user,
  initialTotalApps = null,
  onStartNewApp,
  onOpenDashboard,
  onOpenAuth,
}: LandingPageProps) {
  const isAr = lang === 'ar';
  const [totalApps, setTotalApps] = useState<number | null>(initialTotalApps);
  const [countPulse, setCountPulse] = useState(false);
  const prevCountRef = useRef<number | null>(initialTotalApps);

  useEffect(() => {
    if (typeof initialTotalApps === 'number' && Number.isFinite(initialTotalApps)) {
      const normalized = Math.max(0, Math.floor(initialTotalApps));
      setTotalApps(normalized);
      prevCountRef.current = normalized;
    }
  }, [initialTotalApps]);

  useEffect(() => {
    let active = true;
    let pulseTimer: number | null = null;

    const applyCount = (raw: unknown) => {
      const next = Number(raw);
      if (!active || !Number.isFinite(next) || next < 0) return;
      const normalized = Math.floor(next);
      if (prevCountRef.current !== null && prevCountRef.current !== normalized) {
        setCountPulse(true);
        if (pulseTimer) window.clearTimeout(pulseTimer);
        pulseTimer = window.setTimeout(() => {
          if (active) setCountPulse(false);
        }, 700);
      }
      prevCountRef.current = normalized;
      setTotalApps(normalized);
    };

    const fetchLatest = () => {
      fetch(`/api/public/stats?t=${Date.now()}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { totalApps?: number } | null) => {
          if (data && typeof data.totalApps === 'number') {
            applyCount(data.totalApps);
          }
        })
        .catch(() => {});
    };

    fetchLatest();

    const es = new EventSource(`/api/public/stats/stream?t=${Date.now()}`);
    es.addEventListener('apps_count', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as { totalApps?: number };
        applyCount(data.totalApps);
      } catch {
        // ignore malformed event
      }
    });

    const onVisibility = () => {
      if (!document.hidden) fetchLatest();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      active = false;
      if (pulseTimer) window.clearTimeout(pulseTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      es.close();
    };
  }, []);

  const formattedCount =
    totalApps !== null
      ? new Intl.NumberFormat(isAr ? 'ar-EG' : 'en-US').format(totalApps)
      : '—';

  const handleMyProjectsClick = () => {
    if (user) {
      onOpenDashboard();
    } else {
      onOpenAuth('login');
    }
  };

  const featureCards: Array<{
    icon: typeof Bell;
    title: string;
    subtitle?: string;
    subtitleLtr?: boolean;
  }> = [
    {
      icon: Bell,
      title: isAr ? 'إشعارات فورية وموثوقة' : 'Instant & Reliable Push',
    },
    {
      icon: Layers,
      title: isAr ? 'دعم متعدد اللغات' : 'Multi-Language Support',
      subtitle: '(Java, Kotlin, Flutter)',
      subtitleLtr: true,
    },
    {
      icon: ShieldCheck,
      title: isAr ? 'أمان عالي وحماية متقدمة' : 'High Security & Protection',
    },
    {
      icon: Rocket,
      title: isAr ? 'بناء سريع وأداء مستقر' : 'Fast Builds & Stable Speed',
    },
  ];

  const showcaseChecks = isAr
    ? [
        'إنشاء تطبيقات أندرويد بسهولة',
        'دعم تقنيات حديثة ومتطورة',
        'إحصائيات دقيقة وإدارة احترافية',
        'إدارة كاملة لمشاريعك وتحديثاتها',
      ]
    : [
        'Build Android applications effortlessly',
        'Powered by modern, proven technologies',
        'Accurate analytics & professional control',
        'Full management of projects and live updates',
      ];

  const whyCards = [
    {
      icon: Star,
      title: isAr ? 'تجربة مميزة' : 'Exceptional Experience',
      filled: true,
    },
    {
      icon: Headphones,
      title: isAr ? 'دعم فني متميز' : 'Dedicated Support',
      filled: false,
    },
    {
      icon: Gem,
      title: isAr ? 'جودة عالية' : 'High Quality',
      filled: false,
    },
    {
      icon: Zap,
      title: isAr ? 'أداء فائق السرعة' : 'Ultra-Fast Performance',
      filled: true,
    },
  ];

  return (
    <main className="relative min-h-[calc(100dvh-4rem)] overflow-x-clip bg-slate-50 dark:bg-[#030916] text-slate-900 dark:text-white flex flex-col justify-between">
      {/* Ambient midnight cyan background glows (dark mode only) */}
      <div
        aria-hidden="true"
        className="pointer-events-none hidden dark:block fixed inset-0 -z-10 bg-[radial-gradient(ellipse_60%_45%_at_18%_22%,rgba(0,170,255,0.16),transparent_65%),radial-gradient(ellipse_55%_45%_at_82%_68%,rgba(29,78,216,0.16),transparent_70%),radial-gradient(ellipse_50%_30%_at_50%_100%,rgba(0,210,255,0.14),transparent_70%)]"
      />

      {/* 1. Hero Section */}
      <section className="relative pt-10 sm:pt-14 lg:pt-16 pb-12 sm:pb-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-8 items-center">
          {/* Text & CTAs (Right in RTL, Left in LTR) */}
          <div className="lg:col-span-6 space-y-6 text-center lg:text-start z-10">
            <h1
              className={`font-extrabold tracking-tight leading-[1.22] text-slate-900 dark:text-white ${
                isAr
                  ? 'text-[clamp(2.1rem,4.3vw,3.65rem)]'
                  : 'text-[clamp(1.95rem,3.5vw,3.1rem)]'
              }`}
            >
              {isAr ? (
                <>
                  <span className="block">
                    منصة{' '}
                    <span dir="ltr" className="text-sky-600 dark:text-[#00D2FF]">
                      App Builder
                    </span>
                  </span>
                  <span className="block">لصناعة تطبيقات الأندرويد</span>
                  <span className="block">بكل سهولة واحترافية</span>
                </>
              ) : (
                <>
                  <span dir="ltr" className="block text-sky-600 dark:text-[#00D2FF]">
                    App Builder
                  </span>
                  <span className="block">Build Android Apps</span>
                  <span className="block">Simply &amp; Professionally</span>
                </>
              )}
            </h1>

            <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300/90 leading-relaxed max-w-xl mx-auto lg:mx-0">
              {isAr
                ? 'حوّل أفكارك إلى تطبيقات حقيقية بسرعة عالية مع أقوى الأدوات وأحدث التقنيات'
                : 'Turn your ideas into real Android apps at high speed with powerful tools and modern technologies'}
            </p>

            <div className="flex flex-wrap items-center justify-center lg:justify-start gap-4 pt-2">
              {user ? (
                <button
                  type="button"
                  onClick={onStartNewApp}
                  data-testid="hero-create-btn"
                  className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-full bg-gradient-to-l from-[#00D2FF] to-[#0EA5E9] hover:from-[#22D3EE] hover:to-[#38BDF8] text-[#031126] text-base font-extrabold shadow-[0_0_28px_rgba(0,210,255,0.5)] hover:shadow-[0_0_38px_rgba(0,210,255,0.7)] transition-all whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                >
                  <Rocket className="w-5 h-5" />
                  <span>{isAr ? 'ابدأ الآن مجاناً' : 'Start Free Now'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  data-testid="hero-login-btn"
                  className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-full bg-gradient-to-l from-[#00D2FF] to-[#0EA5E9] hover:from-[#22D3EE] hover:to-[#38BDF8] text-[#031126] text-base font-extrabold shadow-[0_0_28px_rgba(0,210,255,0.5)] hover:shadow-[0_0_38px_rgba(0,210,255,0.7)] transition-all whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                >
                  <LogIn className="w-5 h-5" />
                  <span>{isAr ? 'تسجيل دخول' : 'Sign In'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleMyProjectsClick}
                data-testid="hero-projects-btn"
                className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-full border border-slate-300 dark:border-cyan-400/35 bg-white dark:bg-[#081734]/75 hover:bg-slate-100 dark:hover:bg-[#0B204A]/90 text-slate-800 dark:text-white text-base font-bold backdrop-blur-md transition-all whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                <FolderOpen className="w-4 h-4 text-sky-600 dark:text-[#00D2FF]" />
                <span>{isAr ? 'مشاريعي' : 'My Projects'}</span>
              </button>
            </div>

            <div
              data-testid="live-apps-counter"
              className="inline-flex items-center gap-3 px-4 py-2.5 rounded-2xl border border-slate-200 dark:border-cyan-400/25 bg-white/80 dark:bg-[#071530]/75 backdrop-blur-md shadow-sm dark:shadow-[inset_0_1px_0_rgba(0,210,255,0.16)]"
            >
              <span className="w-8 h-8 rounded-xl bg-sky-100 dark:bg-cyan-400/15 border border-sky-200 dark:border-cyan-400/30 flex items-center justify-center shrink-0">
                <Layers className="w-4 h-4 text-sky-600 dark:text-[#00E0FF]" />
              </span>
              <div className="flex items-baseline gap-2 min-w-0">
                <span
                  data-testid="live-apps-counter-value"
                  dir="ltr"
                  aria-live="polite"
                  className={`text-xl font-extrabold tabular-nums transition-colors duration-300 ${
                    countPulse
                      ? 'text-sky-600 dark:text-[#00E0FF]'
                      : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {formattedCount}
                </span>
                <span className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300">
                  {isAr ? 'تطبيق تم إنشاؤه على المنصة' : 'apps created on the platform'}
                </span>
              </div>
            </div>
          </div>

          {/* Glowing 3D Isometric Cubes Visual */}
          <div className="lg:col-span-6 relative flex items-center justify-center">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute w-[78%] aspect-square rounded-full bg-cyan-500/20 dark:bg-[#00C8FF]/22 blur-[90px]"
            />
            <div className="relative w-full max-w-[520px] aspect-square rounded-3xl bg-[#030916] dark:bg-transparent overflow-hidden shadow-2xl shadow-sky-900/20 dark:shadow-none">
              <img
                src={heroCubesImg}
                alt={isAr ? 'مكعبات ثلاثية الأبعاد متوهجة تمثل منصة App Builder' : 'Glowing 3D isometric cubes representing App Builder'}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover dark:mix-blend-lighten dark:[mask-image:radial-gradient(ellipse_74%_72%_at_50%_50%,black_50%,transparent_96%)]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* 2. Four Feature Cards */}
      <section id="features" className="scroll-mt-20 py-8 sm:py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {featureCards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.title}
                  className="group relative rounded-2xl border border-slate-200 dark:border-cyan-400/25 hover:border-sky-400 dark:hover:border-cyan-400/60 bg-white dark:bg-[#071530]/75 backdrop-blur-md p-6 sm:p-7 flex flex-col items-center justify-center text-center gap-4 shadow-sm dark:shadow-[inset_0_1px_0_rgba(0,210,255,0.18),0_10px_30px_rgba(0,0,0,0.35)] hover:dark:shadow-[inset_0_1px_0_rgba(0,210,255,0.4),0_0_28px_rgba(0,200,255,0.18)] transition-all"
                >
                  <div className="w-12 h-12 rounded-xl flex items-center justify-center text-sky-600 dark:text-[#00E0FF] drop-shadow-[0_0_12px_rgba(0,210,255,0.55)] group-hover:scale-105 transition-transform">
                    <Icon className="w-8 h-8 stroke-[1.9]" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-base sm:text-[17px] font-bold text-slate-900 dark:text-white leading-snug">
                      {card.title}
                    </h2>
                    {card.subtitle && (
                      <p
                        dir={card.subtitleLtr ? 'ltr' : undefined}
                        className="text-sm font-semibold text-slate-700 dark:text-slate-200 leading-snug whitespace-nowrap"
                      >
                        {card.subtitle}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. All-in-One Platform Showcase */}
      <section id="platform-showcase" className="scroll-mt-20 py-14 sm:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Text & Checkmarks (Right side in RTL) */}
          <div className="lg:col-span-5 space-y-7 text-center lg:text-start">
            <div className="hidden lg:block h-px w-full bg-gradient-to-l from-slate-300 via-sky-300/60 to-transparent dark:from-cyan-400/25 dark:via-cyan-400/10 dark:to-transparent mb-4" />

            <h2 className="text-2xl sm:text-3xl lg:text-[2.15rem] font-extrabold tracking-tight leading-snug text-slate-900 dark:text-white">
              {isAr ? (
                <>
                  كل ما تحتاجه في{' '}
                  <span className="text-sky-600 dark:text-[#00D2FF]">منصة واحدة</span>
                </>
              ) : (
                <>
                  Everything You Need in{' '}
                  <span className="text-sky-600 dark:text-[#00D2FF]">One Platform</span>
                </>
              )}
            </h2>

            <ul className="space-y-4 inline-flex flex-col items-start text-start mx-auto lg:mx-0">
              {showcaseChecks.map((item) => (
                <li key={item} className="flex items-center gap-3.5 text-base sm:text-lg font-medium text-slate-700 dark:text-slate-100">
                  <span className="w-6 h-6 rounded-full bg-sky-100 dark:bg-cyan-400/15 border border-sky-300 dark:border-cyan-400/60 flex items-center justify-center shrink-0 shadow-sm dark:shadow-[0_0_12px_rgba(0,210,255,0.4)]">
                    <Check className="w-3.5 h-3.5 text-sky-600 dark:text-[#00E0FF] stroke-[3]" />
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* 3D Glowing Laptop Dashboard (Left side in RTL) */}
          <div className="lg:col-span-7 relative flex items-center justify-center">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-2 w-[78%] h-24 rounded-full bg-sky-400/25 dark:bg-[#00C8FF]/28 blur-[55px]"
            />
            <div className="relative w-full max-w-[680px] aspect-video rounded-3xl bg-[#030916] dark:bg-transparent overflow-hidden shadow-2xl shadow-sky-900/20 dark:shadow-none">
              <img
                src={laptopDashboardImg}
                alt={isAr ? 'لوحة تحكم App Builder على حاسوب محمول ثلاثي الأبعاد' : 'App Builder analytics dashboard rendered on a 3D laptop'}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover dark:mix-blend-lighten dark:[mask-image:radial-gradient(ellipse_78%_76%_at_50%_54%,black_52%,transparent_96%)]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* 4. Why Choose App Builder */}
      <section id="why-appbuilder" className="scroll-mt-20 py-10 sm:py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-10">
          <div className="text-center space-y-3 max-w-2xl mx-auto">
            <h2 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {isAr ? (
                <>
                  لماذا تختار{' '}
                  <span dir="ltr" className="text-sky-600 dark:text-[#00D2FF]">
                    App Builder
                  </span>{' '}
                  ؟
                </>
              ) : (
                <>
                  Why Choose{' '}
                  <span dir="ltr" className="text-sky-600 dark:text-[#00D2FF]">
                    App Builder
                  </span>
                  ?
                </>
              )}
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300/90">
              {isAr
                ? 'لأننا نمنحك القوة والمرونة لصناعة تطبيقات عصرية بجودة عالية'
                : 'Because we give you the power and flexibility to build modern, high-quality apps'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {whyCards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.title}
                  className="group rounded-2xl border border-slate-200 dark:border-cyan-400/25 hover:border-sky-400 dark:hover:border-cyan-400/60 bg-white dark:bg-[#071530]/75 backdrop-blur-md px-6 py-7 flex flex-col items-center text-center gap-4 shadow-sm dark:shadow-[inset_0_1px_0_rgba(0,210,255,0.18),0_10px_28px_rgba(0,0,0,0.35)] hover:dark:shadow-[inset_0_1px_0_rgba(0,210,255,0.38),0_0_26px_rgba(0,200,255,0.18)] transition-all"
                >
                  <div className="w-12 h-12 rounded-xl flex items-center justify-center text-sky-600 dark:text-[#00E0FF] drop-shadow-[0_0_12px_rgba(0,210,255,0.55)] group-hover:scale-105 transition-transform">
                    <Icon
                      className={`w-8 h-8 stroke-[1.9] ${
                        card.filled ? 'fill-sky-500/25 dark:fill-[#00E0FF]' : ''
                      }`}
                    />
                  </div>
                  <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                    {card.title}
                  </h3>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5. Footer & Community Banner */}
      <footer className="relative mt-8 sm:mt-12 pt-4 pb-8 overflow-hidden">
        {/* Bottom luminous cyan horizon glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none hidden dark:block absolute inset-x-0 bottom-0 h-28 bg-[radial-gradient(ellipse_70%_80%_at_50%_100%,rgba(0,195,255,0.28),transparent_72%)]"
        />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
          <div className="relative rounded-2xl border border-slate-200 dark:border-cyan-400/30 bg-white dark:bg-[#051026]/85 backdrop-blur-xl px-6 sm:px-10 py-6 sm:py-7 shadow-sm dark:shadow-[0_10px_40px_rgba(0,150,255,0.18),inset_0_-1px_0_rgba(0,224,255,0.45)] flex flex-col md:flex-row items-center justify-between gap-6">
            {/* Brand Lockup (Right in RTL) */}
            <div className="flex items-center gap-3 shrink-0">
              <span className="w-11 h-11 rounded-xl overflow-hidden bg-[#030916] flex items-center justify-center ring-1 ring-cyan-400/25 shadow-[0_0_18px_rgba(0,210,255,0.25)] shrink-0">
                <img
                  src={brandCubeImg}
                  alt="App Builder"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover scale-110"
                />
              </span>
              <span dir="ltr" className="text-xl sm:text-2xl font-extrabold tracking-tight whitespace-nowrap">
                <span className="text-slate-900 dark:text-white">App </span>
                <span className="text-sky-600 dark:text-[#00D2FF]">Builder</span>
              </span>
            </div>

            <div className="hidden md:block h-10 w-px bg-slate-200 dark:bg-cyan-400/20" />

            {/* Community Callout (Center) */}
            <div className="text-center space-y-1">
              <p className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                {isAr ? 'انضم إلى مجتمعنا' : 'Join Our Community'}
              </p>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300/85">
                {isAr
                  ? 'للحصول على آخر التحديثات والأخبار'
                  : 'Get the latest updates and platform news'}
              </p>
            </div>

            <div className="hidden md:block h-10 w-px bg-slate-200 dark:bg-cyan-400/20" />

            {/* Social Icons: Telegram & YouTube (Left in RTL) */}
            <div className="flex items-center gap-4 shrink-0">
              <a
                href="https://t.me/AppBuilder1"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Telegram"
                className="w-11 h-11 rounded-xl inline-flex items-center justify-center bg-sky-50 dark:bg-[#0A1F42] border border-sky-200 dark:border-cyan-400/25 hover:border-sky-400 dark:hover:border-cyan-400/60 hover:scale-105 transition-all"
              >
                <svg viewBox="0 0 24 24" className="w-6 h-6 text-sky-500 dark:text-[#29B6F6] fill-current" aria-hidden="true">
                  <path d="M21.9 4.6c.3-1.2-.8-2.2-1.9-1.8L2.6 9.5c-1.2.5-1.1 2.2.1 2.6l4.4 1.4 1.7 5.2c.3 1 1.6 1.2 2.3.5l2.4-2.4 4.5 3.3c.9.6 2.1.1 2.3-.9l1.6-14.6zM9.2 13.6l7.8-4.9c.3-.2.6.2.3.4l-6.4 5.9-.3 2.7-1.4-4.1z" />
                </svg>
              </a>

              <a
                href="https://www.youtube.com/@AppBuildera"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="YouTube"
                className="w-11 h-11 rounded-xl inline-flex items-center justify-center bg-rose-50 dark:bg-[#0A1F42] border border-rose-200 dark:border-cyan-400/25 hover:border-rose-400 dark:hover:border-rose-400/60 hover:scale-105 transition-all"
              >
                <svg viewBox="0 0 24 24" className="w-6 h-6 text-rose-600 dark:text-[#FF2E43] fill-current" aria-hidden="true">
                  <path d="M22.5 7.2a2.8 2.8 0 0 0-2-2C18.7 4.7 12 4.7 12 4.7s-6.7 0-8.5.5a2.8 2.8 0 0 0-2 2C1 9 1 12 1 12s0 3 .5 4.8a2.8 2.8 0 0 0 2 2c1.8.5 8.5.5 8.5.5s6.7 0 8.5-.5a2.8 2.8 0 0 0 2-2C23 15 23 12 23 12s0-3-.5-4.8zM9.8 15.1V8.9l5.7 3.1-5.7 3.1z" />
                </svg>
              </a>
            </div>
          </div>

          {/* Quiet Legal & Admin Row */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-2 text-xs text-slate-500 dark:text-slate-400">
            <p>
              {isAr
                ? '© 2026 App Builder. جميع الحقوق محفوظة.'
                : '© 2026 App Builder. All rights reserved.'}
            </p>
            <button
              type="button"
              onClick={() => onOpenAuth('admin')}
              className="font-semibold text-slate-600 dark:text-slate-300 hover:text-sky-600 dark:hover:text-[#00D2FF] transition-colors cursor-pointer whitespace-nowrap"
            >
              {isAr ? 'بوابة الإدارة' : 'Admin Portal'}
            </button>
          </div>
        </div>
      </footer>
    </main>
  );
}
