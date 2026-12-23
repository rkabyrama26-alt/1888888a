# دليل التشغيل والنشر — منصة نجم Apps

## 1. المتطلبات الأساسية
- Node.js 22+
- قاعدة بيانات PostgreSQL (مرتبطة عبر `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`)
- مفتاح Gemini API في متغير البيئة `GEMINI_API_KEY` (يُقرأ على الخادم فقط)

## 2. تشغيل الموقع محلياً أو على الخادم
1. تثبيت الاعتماديات:
   ```bash
   npm install
   ```
2. دفع مخطط قاعدة البيانات إلى PostgreSQL:
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts --force
   ```
3. تشغيل بيئة التطوير:
   ```bash
   npm run dev
   ```
4. بناء نسخة الإنتاج وتشغيلها:
   ```bash
   npm run build
   NODE_ENV=production npm start
   ```

## 3. خادم بناء تطبيقات Android المستقل
- يوجد ملف `build-server/Dockerfile` وتعليمات التشغيل في `build-server/README.md` لتشغيل حاوية مزودة بحزمة Android SDK 34 و JDK 17 وتنفيذ أوامر Gradle (`assembleRelease` / `bundleRelease`) تلقائياً عند ضبط `ANDROID_HOME`.

## 4. حساب المدير وطريقة الدخول الآمنة
- عند أول تشغيل، انتقل إلى **لوحة الإدارة** من تذييل الصفحة أو نافذة تسجيل الدخول واختر تبويب **الإدارة** لإعداد كلمة مرور المدير لأول مرة (أو اضبط `ADMIN_PASSCODE` في أسرار البيئة)، كما يدعم تسجيل الدخول التلقائي عبر حساب Google المعتمد للمدير.
