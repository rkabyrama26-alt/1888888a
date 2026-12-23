import { useEffect, useState } from 'react';
import { Folder, Globe, Menu, Moon, Plus, Store, Sun, X } from 'lucide-react';
import brandCubeImg from '../assets/images/brand_cube_icon_1797761230971.jpg';
import type { LanguageCode, UserProfile } from '../types/app-builder.ts';

interface NavbarProps {
  lang: LanguageCode;
  themeMode: 'dark' | 'light';
  user: UserProfile | null;
  onToggleTheme: () => void;
  onToggleLang: () => void;
  onNavigateLanding: () => void;
  onOpenCreateApp: () => void;
  onOpenDashboard: () => void;
  onOpenStore?: () => void;
  onOpenAuth: () => void;
}

export function Navbar({
  lang,
  themeMode,
  user,
  onToggleTheme,
  onToggleLang,
  onNavigateLanding,
  onOpenCreateApp,
  onOpenDashboard,
  onOpenStore,
  onOpenAuth,
}: NavbarProps) {
  const isAr = lang === 'ar';
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth >= 1024) setMenuOpen(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const navLinks = [
    { href: '#features', label: isAr ? 'بنك التطوير' : 'Dev Bank' },
    { href: '#platform-showcase', label: isAr ? 'التحديثات والإشعارات' : 'Updates & Push' },
    { href: '#why-appbuilder', label: isAr ? 'الوثائق والمساعدة' : 'Docs & Help' },
  ];

  const handleWorkspaceClick = () => {
    setMenuOpen(false);
    if (user) {
      onOpenDashboard();
    } else {
      onOpenAuth();
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 dark:border-cyan-400/15 bg-white/90 dark:bg-[#030916]/85 backdrop-blur-xl">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        {/* Brand lockup: 3D cube icon + App Builder ONLY on a single line */}
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onNavigateLanding();
          }}
          aria-label="App Builder"
          className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded-lg"
        >
          <span className="w-9 h-9 rounded-lg overflow-hidden bg-[#030916] flex items-center justify-center shrink-0 ring-1 ring-cyan-400/20 dark:ring-cyan-400/30 shadow-[0_0_16px_rgba(0,210,255,0.2)]">
            <img
              src={brandCubeImg}
              alt="App Builder"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover scale-110"
            />
          </span>
          <span dir="ltr" className="text-lg sm:text-[19px] font-extrabold tracking-tight leading-none whitespace-nowrap">
            <span className="text-slate-900 dark:text-white">App </span>
            <span className="text-sky-600 dark:text-[#00D2FF]">Builder</span>
          </span>
        </button>

        {/* Desktop navigation links */}
        <nav
          aria-label={isAr ? 'التنقل الرئيسي' : 'Primary navigation'}
          className="hidden lg:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-200"
        >
          {navLinks.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="hover:text-sky-600 dark:hover:text-[#00D2FF] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded px-1 py-0.5"
            >
              {item.label}
            </a>
          ))}
          {onOpenStore && (
            <button
              type="button"
              onClick={onOpenStore}
              data-testid="navbar-store-btn"
              className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded px-1 py-0.5"
            >
              <Store className="w-4 h-4" />
              <span>{isAr ? 'المتجر' : 'Store'}</span>
            </button>
          )}
        </nav>

        {/* Desktop utilities + primary CTA */}
        <div className="hidden lg:flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={themeMode === 'dark' ? (isAr ? 'الوضع الفاتح' : 'Light mode') : (isAr ? 'الوضع الداكن' : 'Dark mode')}
            className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-sky-600 dark:hover:text-[#00D2FF] hover:bg-slate-100 dark:hover:bg-white/5 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            {themeMode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onToggleLang}
            aria-label={isAr ? 'تبديل اللغة إلى الإنجليزية' : 'Switch language to Arabic'}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-sky-600 dark:hover:text-[#00D2FF] hover:bg-slate-100 dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <Globe className="w-4 h-4 text-slate-500 dark:text-slate-300" />
            <span>{isAr ? 'English' : 'العربية'}</span>
          </button>

          <button
            type="button"
            onClick={handleWorkspaceClick}
            data-testid="navbar-workspace-btn"
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-sky-600 dark:hover:text-[#00D2FF] hover:bg-slate-100 dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <Folder className="w-4 h-4 text-slate-500 dark:text-slate-300" />
            <span>{isAr ? 'مساحة العمل' : 'Workspace'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenCreateApp}
            data-testid="navbar-create-btn"
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-gradient-to-l from-[#00D2FF] to-[#0EA5E9] hover:from-[#22D3EE] hover:to-[#38BDF8] text-[#031126] text-sm font-extrabold shadow-[0_0_24px_rgba(0,210,255,0.45)] hover:shadow-[0_0_32px_rgba(0,210,255,0.65)] transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
          >
            <Plus className="w-4 h-4 stroke-[2.75]" />
            <span>{isAr ? 'إنشاء مشروع جديد' : 'Create New Project'}</span>
          </button>
        </div>

        {/* Mobile actions: + إنشاء مشروع جديد + Burger menu */}
        <div className="flex lg:hidden items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenCreateApp}
            data-testid="navbar-mobile-create-btn"
            className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] rounded-full bg-gradient-to-l from-[#00D2FF] to-[#0EA5E9] text-[#031126] text-xs font-extrabold shadow-[0_0_18px_rgba(0,210,255,0.4)] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.75]" />
            <span>{isAr ? 'إنشاء مشروع جديد' : 'New Project'}</span>
          </button>

          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label={menuOpen ? (isAr ? 'إغلاق القائمة' : 'Close menu') : (isAr ? 'فتح القائمة' : 'Open menu')}
            aria-expanded={menuOpen}
            data-testid="navbar-burger-btn"
            className="w-10 h-10 rounded-lg inline-flex items-center justify-center border border-slate-200 dark:border-cyan-400/25 bg-slate-50 dark:bg-[#071530]/80 text-slate-700 dark:text-slate-100 hover:dark:border-cyan-400/60 transition-colors cursor-pointer shrink-0"
          >
            {menuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {menuOpen && (
        <div
          data-testid="navbar-mobile-menu"
          className="lg:hidden border-t border-slate-200 dark:border-cyan-400/20 bg-white dark:bg-[#040D1F] px-4 py-4 space-y-3 shadow-2xl"
        >
          <nav className="flex flex-col space-y-1">
            {navLinks.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMenuOpen(false)}
                className="px-3 py-3 rounded-xl text-sm font-semibold text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-cyan-400/10 hover:dark:text-[#00D2FF] transition-colors"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="pt-3 border-t border-slate-200 dark:border-cyan-400/15 flex flex-col gap-2">
            {onOpenStore && (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenStore();
                }}
                className="w-full inline-flex items-center justify-between px-3 py-3 rounded-xl text-sm font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/30"
              >
                <span className="inline-flex items-center gap-2">
                  <Store className="w-4 h-4" />
                  <span>{isAr ? 'متجر التطبيقات' : 'App Store'}</span>
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={handleWorkspaceClick}
              className="w-full inline-flex items-center justify-between px-3 py-3 rounded-xl text-sm font-semibold text-slate-800 dark:text-slate-100 bg-slate-100/80 dark:bg-[#081734] border border-slate-200 dark:border-cyan-400/20"
            >
              <span className="inline-flex items-center gap-2">
                <Folder className="w-4 h-4 text-sky-600 dark:text-[#00D2FF]" />
                <span>{isAr ? 'مساحة العمل' : 'Workspace'}</span>
              </span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  onToggleLang();
                  setMenuOpen(false);
                }}
                className="inline-flex items-center justify-center gap-2 px-3 py-3 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-cyan-400/20 bg-slate-50 dark:bg-[#071530]"
              >
                <Globe className="w-4 h-4 text-sky-600 dark:text-[#00D2FF]" />
                <span>{isAr ? 'English' : 'العربية'}</span>
              </button>

              <button
                type="button"
                onClick={onToggleTheme}
                className="inline-flex items-center justify-center gap-2 px-3 py-3 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-cyan-400/20 bg-slate-50 dark:bg-[#071530]"
              >
                {themeMode === 'dark' ? (
                  <>
                    <Sun className="w-4 h-4 text-cyan-400" />
                    <span>{isAr ? 'الوضع الفاتح' : 'Light'}</span>
                  </>
                ) : (
                  <>
                    <Moon className="w-4 h-4 text-sky-600" />
                    <span>{isAr ? 'الوضع الداكن' : 'Dark'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
