import type { IdeProjectMetadata, ProjectFile, ProjectStack } from '../types/app-builder.ts';

export const STACK_INFO: Record<
  ProjectStack,
  {
    id: ProjectStack;
    label: string;
    shortLabel: string;
    descriptionAr: string;
    descriptionEn: string;
    compilerLabel: string;
    entryFile: string;
  }
> = {
  java: {
    id: 'java',
    label: 'Java (Android SDK)',
    shortLabel: 'Java',
    descriptionAr: 'تطبيقات Android أصلية بلغة Java 17 مع ملفات Gradle وموارد XML.',
    descriptionEn: 'Native Android apps in Java 17 with Gradle and XML layouts.',
    compilerLabel: 'Gradle 8.7 + javac 17 + Android SDK 34',
    entryFile: 'app/src/main/java/MainActivity.java',
  },
  kotlin: {
    id: 'kotlin',
    label: 'Kotlin (Android SDK)',
    shortLabel: 'Kotlin',
    descriptionAr: 'تطوير تطبيقات Android الحديثة بلغة Kotlin وبنية Android Gradle القياسية.',
    descriptionEn: 'Modern Android development with Kotlin and standard Gradle build scripts.',
    compilerLabel: 'Gradle 8.7 + Kotlin 1.9 + Android SDK 34',
    entryFile: 'app/src/main/java/MainActivity.kt',
  },
  flutter: {
    id: 'flutter',
    label: 'Dart (Flutter)',
    shortLabel: 'Flutter',
    descriptionAr: 'تطوير تطبيقات Flutter عبر لغة Dart وإدارة حزم pubspec.yaml وبناء Android.',
    descriptionEn: 'Cross-platform Flutter apps in Dart with pubspec.yaml & Android runner.',
    compilerLabel: 'Flutter SDK + Dart Compiler + Android Gradle',
    entryFile: 'lib/main.dart',
  },
  web: {
    id: 'web',
    label: 'HTML / CSS / JavaScript',
    shortLabel: 'HTML/JS',
    descriptionAr: 'تطبيقات ويب تُحوَّل فعلياً إلى تطبيق Android أصلي مدمج بواجهة WebView Bridge.',
    descriptionEn: 'Web apps compiled into real Android APK/AAB with native WebView bridge.',
    compilerLabel: 'Android WebView Packager + Gradle 8.7 + SDK 34',
    entryFile: 'www/index.html',
  },
};

export const POPULAR_DEPENDENCIES: Record<ProjectStack, Array<{ name: string; spec: string; summary: string }>> = {
  java: [
    { name: 'AndroidX AppCompat', spec: 'androidx.appcompat:appcompat:1.6.1', summary: 'دعم التوافق وعناصر Material الأساسية' },
    { name: 'Material Components', spec: 'com.google.android.material:material:1.11.0', summary: 'مكونات Material Design 3' },
    { name: 'OkHttp 4', spec: 'com.squareup.okhttp3:okhttp:4.12.0', summary: 'اتصالات الشبكة وواجهات REST API' },
    { name: 'Gson', spec: 'com.google.code.gson:gson:2.10.1', summary: 'تحويل وقراءة بيانات JSON' },
  ],
  kotlin: [
    { name: 'AndroidX Core KTX', spec: 'androidx.core:core-ktx:1.12.0', summary: 'إضافات Kotlin لنواة Android' },
    { name: 'AndroidX AppCompat', spec: 'androidx.appcompat:appcompat:1.6.1', summary: 'التوافق مع إصدارات Android' },
    { name: 'Material Components', spec: 'com.google.android.material:material:1.11.0', summary: 'مكونات واجهة Material الحديثة' },
    { name: 'Kotlin Coroutines', spec: 'org.jetbrains.kotlinx:kotlinx-coroutines-android:1.7.3', summary: 'العمليات غير المتزامنة' },
  ],
  flutter: [
    { name: 'http', spec: 'http: ^1.2.1', summary: 'تنفيذ طلبات HTTP وواجهات API' },
    { name: 'shared_preferences', spec: 'shared_preferences: ^2.2.3', summary: 'حفظ الإعدادات محلياً على الجهاز' },
    { name: 'url_launcher', spec: 'url_launcher: ^6.2.6', summary: 'فتح الروابط والاتصال بالهاتف' },
    { name: 'provider', spec: 'provider: ^6.1.2', summary: 'إدارة حالة التطبيق' },
  ],
  web: [
    { name: 'WebKit AssetLoader', spec: 'androidx.webkit:webkit:1.10.0', summary: 'تحميل أصول WebView بسرعة وأمان' },
    { name: 'AndroidX AppCompat', spec: 'androidx.appcompat:appcompat:1.6.1', summary: 'دعم شريط الحالة والتوافق' },
  ],
};

function pkgToDir(pkg: string): string {
  return pkg.replace(/\./g, '/');
}

function escapeXml(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function createStarterProjectFiles(params: {
  stack: ProjectStack;
  appName: string;
  packageName: string;
  versionName?: string;
  versionCode?: number;
}): { files: ProjectFile[]; metadata: IdeProjectMetadata } {
  const pkg = params.packageName || 'com.appbuilder.myapp';
  const appName = params.appName || 'App Builder App';
  const safeXmlAppName = escapeXml(appName);
  const versionName = params.versionName || '1.0.0';
  const versionCode = params.versionCode || 1;
  const pkgPath = pkgToDir(pkg);

  if (params.stack === 'java') {
    const entry = `app/src/main/java/${pkgPath}/MainActivity.java`;
    return {
      metadata: {
        minSdk: 24,
        targetSdk: 34,
        compileSdk: 34,
        permissions: ['android.permission.INTERNET'],
        dependencies: [],
        entryFile: entry,
      },
      files: [
        {
          path: 'settings.gradle',
          content: `pluginManagement {\n  repositories {\n    google()\n    mavenCentral()\n    gradlePluginPortal()\n  }\n}\ndependencyResolutionManagement {\n  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)\n  repositories {\n    google()\n    mavenCentral()\n  }\n}\nrootProject.name = "${appName.replace(/"/g, '')}"\ninclude(":app")\n`,
        },
        {
          path: 'build.gradle',
          content: `plugins {\n  id "com.android.application" version "8.2.2" apply false\n}\n`,
        },
        {
          path: 'gradle.properties',
          content: `org.gradle.jvmargs=-Xmx1024m -XX:MaxMetaspaceSize=384m\norg.gradle.daemon=false\nandroid.useAndroidX=true\nandroid.nonTransitiveRClass=true\n`,
        },
        {
          path: 'app/build.gradle',
          content: `plugins {\n  id "com.android.application"\n}\n\nandroid {\n  namespace "${pkg}"\n  compileSdk 34\n\n  defaultConfig {\n    applicationId "${pkg}"\n    minSdk 24\n    targetSdk 34\n    versionCode ${versionCode}\n    versionName "${versionName}"\n  }\n\n  buildTypes {\n    release {\n      minifyEnabled false\n    }\n  }\n\n  compileOptions {\n    sourceCompatibility JavaVersion.VERSION_17\n    targetCompatibility JavaVersion.VERSION_17\n  }\n}\n\ndependencies {\n}\n`,
        },
        {
          path: 'app/src/main/AndroidManifest.xml',
          content: `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n  <uses-permission android:name="android.permission.INTERNET" />\n\n  <application\n      android:allowBackup="true"\n      android:label="@string/app_name"\n      android:theme="@android:style/Theme.Material.NoActionBar">\n    <activity\n        android:name=".MainActivity"\n        android:exported="true">\n      <intent-filter>\n        <action android:name="android.intent.action.MAIN" />\n        <category android:name="android.intent.category.LAUNCHER" />\n      </intent-filter>\n    </activity>\n  </application>\n</manifest>\n`,
        },
        {
          path: 'app/src/main/res/values/strings.xml',
          content: `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <string name="app_name">${safeXmlAppName}</string>\n  <string name="welcome_title">مرحباً بك في ${safeXmlAppName}</string>\n</resources>\n`,
        },
        {
          path: 'app/src/main/res/layout/activity_main.xml',
          content: `<?xml version="1.0" encoding="utf-8"?>\n<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"\n    android:layout_width="match_parent"\n    android:layout_height="match_parent"\n    android:orientation="vertical"\n    android:gravity="center"\n    android:padding="24dp"\n    android:background="#0D1117">\n\n  <TextView\n      android:id="@+id/titleView"\n      android:layout_width="wrap_content"\n      android:layout_height="wrap_content"\n      android:text="@string/welcome_title"\n      android:textColor="#F8FAFC"\n      android:textSize="22sp"\n      android:textStyle="bold" />\n\n  <TextView\n      android:id="@+id/counterView"\n      android:layout_width="wrap_content"\n      android:layout_height="wrap_content"\n      android:layout_marginTop="16dp"\n      android:text="0"\n      android:textColor="#10B981"\n      android:textSize="36sp"\n      android:textStyle="bold" />\n\n  <Button\n      android:id="@+id/incrementBtn"\n      android:layout_width="wrap_content"\n      android:layout_height="wrap_content"\n      android:layout_marginTop="20dp"\n      android:text="زيادة العداد" />\n\n</LinearLayout>\n`,
        },
        {
          path: entry,
          content: `package ${pkg};\n\nimport android.app.Activity;\nimport android.os.Bundle;\nimport android.widget.Button;\nimport android.widget.TextView;\n\npublic class MainActivity extends Activity {\n  private int count = 0;\n\n  @Override\n  protected void onCreate(Bundle savedInstanceState) {\n    super.onCreate(savedInstanceState);\n    setContentView(R.layout.activity_main);\n\n    TextView counterView = findViewById(R.id.counterView);\n    Button incrementBtn = findViewById(R.id.incrementBtn);\n\n    incrementBtn.setOnClickListener(v -> {\n      count++;\n      counterView.setText(String.valueOf(count));\n    });\n  }\n}\n`,
        },
      ],
    };
  }

  if (params.stack === 'kotlin') {
    const entry = `app/src/main/java/${pkgPath}/MainActivity.kt`;
    return {
      metadata: {
        minSdk: 24,
        targetSdk: 34,
        compileSdk: 34,
        permissions: ['android.permission.INTERNET'],
        dependencies: [],
        entryFile: entry,
      },
      files: [
        {
          path: 'settings.gradle',
          content: `pluginManagement {\n  repositories {\n    google()\n    mavenCentral()\n    gradlePluginPortal()\n  }\n}\ndependencyResolutionManagement {\n  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)\n  repositories {\n    google()\n    mavenCentral()\n  }\n}\nrootProject.name = "${appName.replace(/"/g, '')}"\ninclude(":app")\n`,
        },
        {
          path: 'build.gradle',
          content: `plugins {\n  id "com.android.application" version "8.2.2" apply false\n  id "org.jetbrains.kotlin.android" version "1.9.22" apply false\n}\n`,
        },
        {
          path: 'gradle.properties',
          content: `org.gradle.jvmargs=-Xmx1024m -XX:MaxMetaspaceSize=384m\norg.gradle.daemon=false\nkotlin.compiler.execution.strategy=in-process\nandroid.useAndroidX=true\nkotlin.code.style=official\n`,
        },
        {
          path: 'app/build.gradle',
          content: `plugins {\n  id "com.android.application"\n  id "org.jetbrains.kotlin.android"\n}\n\nandroid {\n  namespace "${pkg}"\n  compileSdk 34\n\n  defaultConfig {\n    applicationId "${pkg}"\n    minSdk 24\n    targetSdk 34\n    versionCode ${versionCode}\n    versionName "${versionName}"\n  }\n\n  buildTypes {\n    release {\n      minifyEnabled false\n    }\n  }\n\n  compileOptions {\n    sourceCompatibility JavaVersion.VERSION_17\n    targetCompatibility JavaVersion.VERSION_17\n  }\n  kotlinOptions {\n    jvmTarget = "17"\n  }\n}\n\ndependencies {\n}\n`,
        },
        {
          path: 'app/src/main/AndroidManifest.xml',
          content: `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n  <uses-permission android:name="android.permission.INTERNET" />\n\n  <application\n      android:allowBackup="true"\n      android:label="@string/app_name"\n      android:theme="@android:style/Theme.Material.NoActionBar">\n    <activity\n        android:name=".MainActivity"\n        android:exported="true">\n      <intent-filter>\n        <action android:name="android.intent.action.MAIN" />\n        <category android:name="android.intent.category.LAUNCHER" />\n      </intent-filter>\n    </activity>\n  </application>\n</manifest>\n`,
        },
        {
          path: 'app/src/main/res/values/strings.xml',
          content: `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <string name="app_name">${safeXmlAppName}</string>\n</resources>\n`,
        },
        {
          path: entry,
          content: `package ${pkg}\n\nimport android.app.Activity\nimport android.graphics.Color\nimport android.os.Bundle\nimport android.view.Gravity\nimport android.widget.Button\nimport android.widget.LinearLayout\nimport android.widget.TextView\n\nclass MainActivity : Activity() {\n  private var clicks = 0\n\n  override fun onCreate(savedInstanceState: Bundle?) {\n    super.onCreate(savedInstanceState)\n\n    val layout = LinearLayout(this).apply {\n      orientation = LinearLayout.VERTICAL\n      gravity = Gravity.CENTER\n      setBackgroundColor(Color.parseColor("#0D1117"))\n      setPadding(48, 48, 48, 48)\n    }\n\n    val title = TextView(this).apply {\n      text = "${appName}"\n      textSize = 24f\n      setTextColor(Color.WHITE)\n      gravity = Gravity.CENTER\n    }\n\n    val status = TextView(this).apply {\n      text = "تطبيق Kotlin مبني عبر App Builder"\n      textSize = 14f\n      setTextColor(Color.parseColor("#10B981"))\n      setPadding(0, 24, 0, 32)\n    }\n\n    val btn = Button(this).apply {\n      text = "اضغط للتجربة (0)"\n      setOnClickListener {\n        clicks++\n        text = "اضغط للتجربة ($clicks)"\n      }\n    }\n\n    layout.addView(title)\n    layout.addView(status)\n    layout.addView(btn)\n    setContentView(layout)\n  }\n}\n`,
        },
      ],
    };
  }

  if (params.stack === 'flutter') {
    const slug = pkg.split('.').pop() || 'app_builder_app';
    return {
      metadata: {
        minSdk: 24,
        targetSdk: 34,
        compileSdk: 34,
        permissions: ['android.permission.INTERNET'],
        dependencies: [],
        entryFile: 'lib/main.dart',
      },
      files: [
        {
          path: 'pubspec.yaml',
          content: `name: ${slug.replace(/[^a-zA-Z0-9_]/g, '_')}\ndescription: ${appName} built with App Builder\npublish_to: 'none'\nversion: ${versionName}+${versionCode}\n\nenvironment:\n  sdk: '>=3.2.0 <4.0.0'\n\ndependencies:\n  flutter:\n    sdk: flutter\n\nflutter:\n  uses-material-design: true\n`,
        },
        {
          path: 'lib/main.dart',
          content: `import 'package:flutter/material.dart';\n\nvoid main() {\n  runApp(const AppBuilderFlutterApp());\n}\n\nclass AppBuilderFlutterApp extends StatelessWidget {\n  const AppBuilderFlutterApp({super.key});\n\n  @override\n  Widget build(BuildContext context) {\n    return MaterialApp(\n      debugShowCheckedModeBanner: false,\n      title: '${appName}',\n      theme: ThemeData.dark().copyWith(\n        colorScheme: ColorScheme.fromSeed(\n          seedColor: const Color(0xFF10B981),\n          brightness: Brightness.dark,\n        ),\n      ),\n      home: const HomeScreen(),\n    );\n  }\n}\n\nclass HomeScreen extends StatefulWidget {\n  const HomeScreen({super.key});\n\n  @override\n  State<HomeScreen> createState() => _HomeScreenState();\n}\n\nclass _HomeScreenState extends State<HomeScreen> {\n  int _counter = 0;\n\n  @override\n  Widget build(BuildContext context) {\n    return Directionality(\n      textDirection: TextDirection.rtl,\n      child: Scaffold(\n        appBar: AppBar(title: const Text('${appName}')),\n        body: Center(\n          child: Column(\n            mainAxisAlignment: MainAxisAlignment.center,\n            children: [\n              const Text('تطبيق Flutter مبني بالكود', style: TextStyle(fontSize: 18)),\n              const SizedBox(height: 12),\n              Text('$_counter', style: const TextStyle(fontSize: 40, fontWeight: FontWeight.bold)),\n              const SizedBox(height: 20),\n              ElevatedButton(\n                onPressed: () => setState(() => _counter++),\n                child: const Text('زيادة العداد'),\n              ),\n            ],\n          ),\n        ),\n      ),\n    );\n  }\n}\n`,
        },
        {
          path: 'android/app/build.gradle',
          content: `plugins {\n  id "com.android.application"\n  id "kotlin-android"\n  id "dev.flutter.flutter-gradle-plugin"\n}\n\nandroid {\n  namespace "${pkg}"\n  compileSdk 34\n  defaultConfig {\n    applicationId "${pkg}"\n    minSdk 24\n    targetSdk 34\n    versionCode ${versionCode}\n    versionName "${versionName}"\n  }\n  compileOptions {\n    sourceCompatibility JavaVersion.VERSION_17\n    targetCompatibility JavaVersion.VERSION_17\n  }\n  kotlinOptions {\n    jvmTarget = "17"\n  }\n}\n\nflutter {\n  source "../.."\n}\n`,
        },
        {
          path: 'android/app/src/main/AndroidManifest.xml',
          content: `<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n  <uses-permission android:name="android.permission.INTERNET" />\n  <application android:label="${safeXmlAppName}" android:name="\${applicationName}">\n    <activity\n        android:name=".MainActivity"\n        android:exported="true"\n        android:launchMode="singleTop"\n        android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|layoutDirection|fontScale|screenLayout|density|uiMode"\n        android:hardwareAccelerated="true"\n        android:windowSoftInputMode="adjustResize">\n      <intent-filter>\n        <action android:name="android.intent.action.MAIN" />\n        <category android:name="android.intent.category.LAUNCHER" />\n      </intent-filter>\n    </activity>\n    <meta-data android:name="flutterEmbedding" android:value="2" />\n  </application>\n</manifest>\n`,
        },
        {
          path: `android/app/src/main/kotlin/${pkgPath}/MainActivity.kt`,
          content: `package ${pkg}\n\nimport io.flutter.embedding.android.FlutterActivity\n\nclass MainActivity : FlutterActivity()\n`,
        },
      ],
    };
  }

  const entryJava = `app/src/main/java/${pkgPath}/MainActivity.java`;
  return {
    metadata: {
      minSdk: 24,
      targetSdk: 34,
      compileSdk: 34,
      permissions: ['android.permission.INTERNET'],
      dependencies: [],
      entryFile: 'www/index.html',
    },
    files: [
      {
        path: 'www/index.html',
        content: `<!DOCTYPE html>\n<html lang="ar" dir="rtl">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />\n  <title>${appName}</title>\n  <link rel="stylesheet" href="styles.css" />\n</head>\n<body>\n  <main class="shell">\n    <header class="topbar">\n      <h1>${appName}</h1>\n      <span class="ver">v${versionName}</span>\n    </header>\n    <section class="card">\n      <h2>تطبيق ويب محول إلى Android حقيقي</h2>\n      <p>يمكنك تعديل ملفات HTML و CSS و JavaScript وبناء APK مباشرة.</p>\n      <div class="counter" id="counter">0</div>\n      <button id="tapBtn" type="button">اضغط للتفاعل</button>\n    </section>\n  </main>\n  <script src="app.js"></script>\n</body>\n</html>\n`,
      },
      {
        path: 'www/styles.css',
        content: `* { box-sizing: border-box; margin: 0; padding: 0; }\nbody {\n  font-family: system-ui, -apple-system, sans-serif;\n  background: #0d1117;\n  color: #f8fafc;\n  min-height: 100vh;\n  padding: 20px;\n}\n.topbar {\n  display: flex;\n  justify-content: space-between;\n  align-items: center;\n  padding-bottom: 16px;\n  border-bottom: 1px solid #1e293b;\n  margin-bottom: 24px;\n}\n.ver { color: #10b981; font-family: monospace; }\n.card {\n  background: #161b22;\n  border: 1px solid #30363d;\n  border-radius: 16px;\n  padding: 24px;\n  text-align: center;\n}\n.card p { color: #94a3b8; margin-top: 8px; line-height: 1.6; }\n.counter { font-size: 48px; font-weight: 700; color: #10b981; margin: 20px 0; }\nbutton {\n  width: 100%;\n  padding: 14px;\n  border: 0;\n  border-radius: 12px;\n  background: #10b981;\n  color: #052e16;\n  font-size: 16px;\n  font-weight: 700;\n}\n`,
      },
      {
        path: 'www/app.js',
        content: `let count = 0;\nconst counterEl = document.getElementById('counter');\nconst btn = document.getElementById('tapBtn');\n\nbtn.addEventListener('click', () => {\n  count += 1;\n  counterEl.textContent = String(count);\n  if (window.AppBuilderNative && typeof window.AppBuilderNative.showToast === 'function') {\n    window.AppBuilderNative.showToast('العدد الحالي: ' + count);\n  }\n});\n`,
      },
      {
        path: 'app/build.gradle',
        content: `plugins {\n  id "com.android.application"\n}\n\nandroid {\n  namespace "${pkg}"\n  compileSdk 34\n  defaultConfig {\n    applicationId "${pkg}"\n    minSdk 24\n    targetSdk 34\n    versionCode ${versionCode}\n    versionName "${versionName}"\n  }\n  compileOptions {\n    sourceCompatibility JavaVersion.VERSION_17\n    targetCompatibility JavaVersion.VERSION_17\n  }\n}\n\ndependencies {\n}\n`,
      },
      {
        path: 'app/src/main/AndroidManifest.xml',
        content: `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n  <uses-permission android:name="android.permission.INTERNET" />\n  <application\n      android:allowBackup="true"\n      android:label="${safeXmlAppName}"\n      android:usesCleartextTraffic="true"\n      android:theme="@android:style/Theme.Material.NoActionBar">\n    <activity\n        android:name=".MainActivity"\n        android:exported="true">\n      <intent-filter>\n        <action android:name="android.intent.action.MAIN" />\n        <category android:name="android.intent.category.LAUNCHER" />\n      </intent-filter>\n    </activity>\n  </application>\n</manifest>\n`,
      },
      {
        path: entryJava,
        content: `package ${pkg};\n\nimport android.annotation.SuppressLint;\nimport android.app.Activity;\nimport android.os.Bundle;\nimport android.webkit.JavascriptInterface;\nimport android.webkit.WebSettings;\nimport android.webkit.WebView;\nimport android.webkit.WebViewClient;\nimport android.widget.Toast;\n\npublic class MainActivity extends Activity {\n  private WebView webView;\n\n  public class NativeBridge {\n    @JavascriptInterface\n    public void showToast(String message) {\n      runOnUiThread(() -> Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show());\n    }\n  }\n\n  @SuppressLint("SetJavaScriptEnabled")\n  @Override\n  protected void onCreate(Bundle savedInstanceState) {\n    super.onCreate(savedInstanceState);\n    webView = new WebView(this);\n    WebSettings settings = webView.getSettings();\n    settings.setJavaScriptEnabled(true);\n    settings.setDomStorageEnabled(true);\n    settings.setAllowFileAccess(true);\n    webView.setWebViewClient(new WebViewClient());\n    webView.addJavascriptInterface(new NativeBridge(), "AppBuilderNative");\n    webView.loadUrl("file:///android_asset/www/index.html");\n    setContentView(webView);\n  }\n\n  @Override\n  public void onBackPressed() {\n    if (webView != null && webView.canGoBack()) {\n      webView.goBack();\n    } else {\n      super.onBackPressed();\n    }\n  }\n}\n`,
      },
    ],
  };
}
