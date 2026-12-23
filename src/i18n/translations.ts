import type { LanguageCode } from '../types/app-builder.ts';

export const UI_COPY: Record<
  LanguageCode,
  {
    brand: string;
    navStacks: string;
    navIde: string;
    navSigning: string;
    navTemplates: string;
    navSupport: string;
    openIde: string;
    dashboard: string;
    heroTitle: string;
    heroSubtitle: string;
    ctaCreateProject: string;
    ctaExploreIde: string;
    createProjectTitle: string;
    createProjectSubtitle: string;
    login: string;
    register: string;
    lightMode: string;
    darkMode: string;
    switchLang: string;
  }
> = {
  ar: {
    brand: 'App Builder',
    navStacks: 'التقنيات',
    navIde: 'بيئة IDE',
    navSigning: 'البناء والتوقيع',
    navTemplates: 'القوالب',
    navSupport: 'الدعم',
    openIde: 'مساحة العمل',
    dashboard: 'المشاريع ولوحة التحكم',
    heroTitle: 'بيئة تطوير تطبيقات Android بالكود وبناء حزم APK و AAB حقيقية',
    heroSubtitle:
      'اكتب تطبيقاتك مباشرة بلغات Java و Kotlin و Dart (Flutter) و HTML / CSS / JavaScript داخل محرر برمجي مستوحى من Android Studio و VS Code، مع إدارة ملفات Gradle وتوقيع Keystore وتنزيل APK جاهز للتثبيت على هاتفك.',
    ctaCreateProject: 'إنشاء مشروع جديد',
    ctaExploreIde: 'استعراض التقنيات',
    createProjectTitle: 'إنشاء مشروع جديد',
    createProjectSubtitle:
      'اختر لغة البرمجة التي تريد التطوير بها لتهيئة بيئة المشروع وملفاته الأساسية وإعدادات البناء والانطلاق مباشرة إلى المحرر.',
    login: 'تسجيل الدخول',
    register: 'حساب جديد',
    lightMode: 'الوضع الفاتح',
    darkMode: 'الوضع الداكن',
    switchLang: 'English',
  },
  en: {
    brand: 'App Builder',
    navStacks: 'Stacks',
    navIde: 'Code IDE',
    navSigning: 'Build & Sign',
    navTemplates: 'Templates',
    navSupport: 'Support',
    openIde: 'Workspace',
    dashboard: 'Projects & Dashboard',
    heroTitle: 'Code-First Android IDE with Real APK & AAB Builds',
    heroSubtitle:
      'Develop real Java, Kotlin, Dart (Flutter), and HTML/CSS/JavaScript Android applications inside an editor inspired by Android Studio and VS Code, complete with Gradle dependency control, Keystore signing, and installable APK builds.',
    ctaCreateProject: 'Create New Project',
    ctaExploreIde: 'Explore Stacks',
    createProjectTitle: 'Create New Project',
    createProjectSubtitle:
      'Pick a programming language to initialize a complete workspace with starter files, build configuration, and open the code editor.',
    login: 'Sign In',
    register: 'Sign Up',
    lightMode: 'Light Mode',
    darkMode: 'Dark Mode',
    switchLang: 'العربية',
  },
};
