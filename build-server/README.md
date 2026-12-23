# خادم بناء تطبيقات Android المستقل — نجم Apps Build Server

تم فصل منطق بناء التطبيقات في `server/build-engine.ts` ليعمل بشكل غير متزامن دون التأثير على استجابة الموقع الرئيسي، كما يدعم التشغيل كحاوية مستقلة مزودة بحزمة Android SDK 34 و JDK 17.

## التشغيل مع Android SDK الحقيقي (Gradle Release APK / AAB)

1. بناء صورة Docker الخاصة بخادم البناء:
   ```bash
   docker build -f build-server/Dockerfile -t najm-build-server .
   ```
2. تشغيل الحاوية مع تمرير متغيرات قاعدة البيانات ومجلد التخزين المشترك:
   ```bash
   docker run -d \
     -e ANDROID_HOME=/opt/android-sdk \
     -e BUILD_STORAGE_DIR=/data/builds \
     -e SQL_HOST=... -e SQL_USER=... -e SQL_PASSWORD=... -e SQL_DB_NAME=... \
     -v najm_builds:/data/builds \
     najm-build-server
   ```
3. عند ضبط `ANDROID_HOME` وتضمين `gradlew` داخل مشروع القالب، يقوم `server/build-engine.ts` تلقائياً بتشغيل `./gradlew assembleRelease` (لـ APK) أو `./gradlew bundleRelease` (لـ AAB).
4. في بيئات المعاينة بدون Android SDK، يولّد الخادم حزمة المشروع الكاملة (Kotlin + AndroidManifest + Gradle + WebView Bridge + أصول التطبيق) مع ملف SHA-256 وقابلة للتشغيل مباشرة عبر Android Studio.
