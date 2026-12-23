import { db } from '../src/db/index.ts';
import { ads, plans, templates } from '../src/db/schema.ts';
import { createStarterProjectFiles } from '../src/data/project-starters.ts';
import { sql } from 'drizzle-orm';

let seededOnce = false;

export async function ensureDatabaseSeeded(): Promise<void> {
  if (seededOnce) return;

  const existingPlans = await db.select({ count: sql<number>`count(*)` }).from(plans);
  if (Number(existingPlans[0]?.count ?? 0) === 0) {
    await db
      .insert(plans)
      .values([
        {
          slug: 'free',
          nameAr: 'باقة المطورين المجانية',
          nameEn: 'Developer Free',
          descriptionAr: 'تطوير وبناء حقيقي لملفات APK و AAB وتوقيع Keystore لجميع التقنيات الأربع.',
          priceMonthly: 0,
          maxProjects: 10,
          maxAiGenerations: 20,
          maxBuildsPerMonth: 50,
          allowAabExport: true,
          allowCustomCode: true,
          isActive: true,
          sortOrder: 1,
        },
        {
          slug: 'pro',
          nameAr: 'الباقة الاحترافية',
          nameEn: 'Pro Studio',
          descriptionAr: 'للمطورين المحترفين مع مشاريع أكثر وأولوية في طابور البناء.',
          priceMonthly: 19,
          maxProjects: 40,
          maxAiGenerations: 200,
          maxBuildsPerMonth: 300,
          allowAabExport: true,
          allowCustomCode: true,
          isActive: true,
          sortOrder: 2,
        },
        {
          slug: 'enterprise',
          nameAr: 'باقة الفرق والشركات',
          nameEn: 'Team Studio',
          descriptionAr: 'مشاريع غير محدودة وبناء مستمر لفرق التطوير وإدارة الإصدارات.',
          priceMonthly: 49,
          maxProjects: 200,
          maxAiGenerations: 1000,
          maxBuildsPerMonth: 1500,
          allowAabExport: true,
          allowCustomCode: true,
          isActive: true,
          sortOrder: 3,
        },
      ])
      .onConflictDoNothing();
  }

  const existingTemplates = await db.select({ count: sql<number>`count(*)` }).from(templates);
  if (Number(existingTemplates[0]?.count ?? 0) === 0) {
    const javaStarter = createStarterProjectFiles({
      stack: 'java',
      appName: 'تطبيق Java قياسي',
      packageName: 'com.appbuilder.javastarter',
    });
    const kotlinStarter = createStarterProjectFiles({
      stack: 'kotlin',
      appName: 'تطبيق Kotlin حديث',
      packageName: 'com.appbuilder.kotlinstarter',
    });
    const flutterStarter = createStarterProjectFiles({
      stack: 'flutter',
      appName: 'تطبيق Flutter Dart',
      packageName: 'com.appbuilder.flutterstarter',
    });
    const webStarter = createStarterProjectFiles({
      stack: 'web',
      appName: 'تطبيق ويب Android',
      packageName: 'com.appbuilder.webstarter',
    });

    await db
      .insert(templates)
      .values([
        {
          slug: 'kotlin-native-starter',
          stack: 'kotlin',
          titleAr: 'مشروع Kotlin Android قياسي',
          titleEn: 'Kotlin Android Starter',
          category: 'kotlin',
          descriptionAr: 'بنية Kotlin Android كاملة مع Gradle 8.7 وAndroidManifest.xml جاهزة للبناء.',
          previewImage: '/src/assets/images/hero_najm_studio_1797503944430.jpg',
          accentColor: '#3B82F6',
          files: kotlinStarter.files,
          appConfig: kotlinStarter.metadata,
          isActive: true,
        },
        {
          slug: 'java-native-starter',
          stack: 'java',
          titleAr: 'مشروع Java Android قياسي',
          titleEn: 'Java Android Starter',
          category: 'java',
          descriptionAr: 'مشروع Java 17 كامل مع ملفات XML Layout وMainActivity.java.',
          previewImage: '/src/assets/images/template_ecommerce_preview_1797503942969.jpg',
          accentColor: '#F59E0B',
          files: javaStarter.files,
          appConfig: javaStarter.metadata,
          isActive: true,
        },
        {
          slug: 'flutter-dart-starter',
          stack: 'flutter',
          titleAr: 'مشروع Dart (Flutter) كامل',
          titleEn: 'Flutter Dart Starter',
          category: 'flutter',
          descriptionAr: 'ملف pubspec.yaml وlib/main.dart وإعدادات Android Runner جاهزة.',
          previewImage: '/src/assets/images/template_media_streaming_1797503944729.jpg',
          accentColor: '#06B6D4',
          files: flutterStarter.files,
          appConfig: flutterStarter.metadata,
          isActive: true,
        },
        {
          slug: 'web-android-starter',
          stack: 'web',
          titleAr: 'تطبيق HTML / CSS / JS لنظام Android',
          titleEn: 'HTML/CSS/JS Android Wrapper',
          category: 'web',
          descriptionAr: 'كود HTML/CSS/JS مع جسر اتصال أصلي بالنظام لتحويله إلى APK حقيقي.',
          previewImage: '/src/assets/images/template_education_platform_1797503942877.jpg',
          accentColor: '#10B981',
          files: webStarter.files,
          appConfig: webStarter.metadata,
          isActive: true,
        },
      ])
      .onConflictDoNothing();
  }

  const existingAds = await db.select({ count: sql<number>`count(*)` }).from(ads);
  if (Number(existingAds[0]?.count ?? 0) === 0) {
    await db.insert(ads).values([
      {
        title: 'بيئة البناء الحقيقية مفعّلة: صمّم بالكود وابنِ APK/AAB موقعاً جاهزاً للتثبيت على Android.',
        placement: 'landing_banner',
        targetUrl: '#stacks',
        badgeText: 'App Builder IDE',
        isActive: true,
      },
    ]);
  }

  seededOnce = true;
}
