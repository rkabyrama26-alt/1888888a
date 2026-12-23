import type { ProjectFile, ProjectStack, SmartServicesConfig } from '../types/app-builder.ts';
import { hasAnySmartServiceEnabled } from './smart-services.ts';

export function getSmartServiceHelperPath(stack: ProjectStack, packageName: string): string {
  const pkgPath = packageName.replace(/\./g, '/');
  if (stack === 'kotlin') return `app/src/main/java/${pkgPath}/SmartServicesHelper.kt`;
  if (stack === 'flutter') return 'lib/smart_services.dart';
  if (stack === 'web') return 'www/smart-services.js';
  return `app/src/main/java/${pkgPath}/SmartServicesHelper.java`;
}

export function isSmartServiceHelperPath(filePath: string): boolean {
  return (
    filePath.endsWith('/SmartServicesHelper.java') ||
    filePath.endsWith('/SmartServicesHelper.kt') ||
    filePath === 'lib/smart_services.dart' ||
    filePath === 'www/smart-services.js'
  );
}

export function generateStackHelperContent(
  stack: ProjectStack,
  packageName: string,
  config: SmartServicesConfig,
): string {
  if (stack === 'kotlin') {
    return `package ${packageName}

import android.app.Activity

/**
 * App Builder Smart Services — Kotlin Helper (auto-generated).
 * Works directly with the native Android services injected at build time.
 */
object SmartServicesHelper {
    @JvmStatic
    fun init(activity: Activity) {
        AppBuilderSmartServices.init(activity)
    }

    @JvmStatic
    fun openPrayerTimes(activity: Activity) {
        AppBuilderSmartServices.showPrayerTimesDialog(activity)
    }

    @JvmStatic
    fun openSettings(activity: Activity) {
        AppBuilderSmartServices.showSettingsDialog(activity)
    }

    @JvmStatic
    fun getPrayerTimesJson(activity: Activity): String {
        return AppBuilderSmartServices.getTodayPrayerTimesJson(activity)
    }

    @JvmStatic
    fun stopAdhan(activity: Activity) {
        AppBuilderSmartServices.stopAdhan(activity)
    }

    @JvmStatic
    fun setCity(activity: Activity, nameAr: String, lat: Double, lng: Double, tzMinutes: Int) {
        AppBuilderSmartServices.setCity(activity, nameAr, lat, lng, tzMinutes)
    }

    @JvmStatic
    fun requestDeviceLocation(activity: Activity) {
        AppBuilderSmartServices.requestDeviceLocation(activity)
    }

    @JvmStatic
    fun setPrayerAdhanEnabled(activity: Activity, prayerKey: String, enabled: Boolean) {
        AppBuilderSmartServices.setPrayerAdhanEnabled(activity, prayerKey, enabled)
    }

    @JvmStatic
    fun scheduleAlert(
        activity: Activity,
        id: Int,
        title: String,
        body: String,
        triggerAtMillis: Long,
        exact: Boolean = ${config.exactAlarms.enabled ? 'true' : 'false'}
    ) {
        AppBuilderSmartServices.scheduleOneTimeAlert(activity, id, title, body, triggerAtMillis, exact)
    }

    @JvmStatic
    fun cancelAlert(activity: Activity, id: Int) {
        AppBuilderSmartServices.cancelAlert(activity, id)
    }

    @JvmStatic
    fun setUserConsent(activity: Activity, granted: Boolean) {
        AppBuilderSmartServices.setUserConsent(activity, granted)
    }
}
`;
  }

  if (stack === 'flutter') {
    return `import 'dart:convert';
import 'package:flutter/services.dart';

/// App Builder Smart Services — Flutter/Dart Helper (auto-generated).
/// Communicates with native Android services via MethodChannel.
class AppBuilderSmartServices {
  static const MethodChannel _channel =
      MethodChannel('com.appbuilder/smart_services');

  static Future<void> init() async {
    await _channel.invokeMethod('init');
  }

  static Future<void> openPrayerTimes() async {
    await _channel.invokeMethod('openPrayerTimes');
  }

  static Future<void> openSettings() async {
    await _channel.invokeMethod('openSettings');
  }

  static Future<Map<String, dynamic>> getPrayerTimes() async {
    final raw = await _channel.invokeMethod<String>('getPrayerTimesJson');
    if (raw == null || raw.isEmpty) return <String, dynamic>{};
    return jsonDecode(raw) as Map<String, dynamic>;
  }

  static Future<void> stopAdhan() async {
    await _channel.invokeMethod('stopAdhan');
  }

  static Future<void> setCity({
    required String nameAr,
    required double latitude,
    required double longitude,
    required int timezoneOffsetMinutes,
  }) async {
    await _channel.invokeMethod('setCity', {
      'nameAr': nameAr,
      'latitude': latitude,
      'longitude': longitude,
      'timezoneOffsetMinutes': timezoneOffsetMinutes,
    });
  }

  static Future<void> requestDeviceLocation() async {
    await _channel.invokeMethod('requestDeviceLocation');
  }

  static Future<void> setPrayerAdhanEnabled(String prayerKey, bool enabled) async {
    await _channel.invokeMethod('setPrayerAdhanEnabled', {
      'prayerKey': prayerKey,
      'enabled': enabled,
    });
  }

  static Future<void> setUserConsent(bool granted) async {
    await _channel.invokeMethod('setUserConsent', {'granted': granted});
  }

  static Future<void> scheduleAlert({
    required int id,
    required String title,
    required String body,
    required int triggerAtMillis,
    bool exact = ${config.exactAlarms.enabled ? 'true' : 'false'},
  }) async {
    await _channel.invokeMethod('scheduleAlert', {
      'id': id,
      'title': title,
      'body': body,
      'triggerAtMillis': triggerAtMillis,
      'exact': exact,
    });
  }

  static Future<void> cancelAlert(int id) async {
    await _channel.invokeMethod('cancelAlert', {'id': id});
  }
}
`;
  }

  if (stack === 'web') {
    const safeDefaultsJson = JSON.stringify(
      {
        cityNameAr: config.prayerTimes.cityNameAr,
        latitude: config.prayerTimes.latitude,
        longitude: config.prayerTimes.longitude,
        timezoneOffsetMinutes: config.prayerTimes.timezoneOffsetMinutes,
        calcMethod: config.prayerTimes.calcMethod,
        asrSchool: config.prayerTimes.asrSchool,
        soundMode: config.prayerTimes.soundMode,
        soundId: config.prayerTimes.soundId,
        enabled: config.prayerTimes.enabled,
      },
      null,
      2,
    );
    return `/**
 * App Builder Smart Services — HTML / CSS / JavaScript Helper (auto-generated).
 * Automatically bridges to native Android services when running inside APK/AAB.
 */
(function () {
  var DEFAULTS = ${safeDefaultsJson};
  var bridge = function () {
    return window.AppBuilderSmartServicesBridge || null;
  };

  window.AppBuilderSmartServices = {
    isNative: function () { return !!bridge(); },
    openPrayerTimes: function () {
      if (bridge() && bridge().openPrayerTimes) return bridge().openPrayerTimes();
    },
    openSettings: function () {
      if (bridge() && bridge().openSettings) return bridge().openSettings();
    },
    getPrayerTimes: function () {
      try {
        if (bridge() && bridge().getPrayerTimesJson) {
          return JSON.parse(bridge().getPrayerTimesJson());
        }
      } catch (e) {}
      return { city: DEFAULTS.cityNameAr, method: DEFAULTS.calcMethod, offlineFallback: true };
    },
    stopAdhan: function () {
      if (bridge() && bridge().stopAdhan) return bridge().stopAdhan();
    },
    setCity: function (nameAr, lat, lng, tzMinutes) {
      if (bridge() && bridge().setCity) return bridge().setCity(String(nameAr), Number(lat), Number(lng), Number(tzMinutes));
    },
    requestDeviceLocation: function () {
      if (bridge() && bridge().requestDeviceLocation) return bridge().requestDeviceLocation();
    },
    setPrayerAdhanEnabled: function (prayerKey, enabled) {
      if (bridge() && bridge().setPrayerAdhanEnabled) return bridge().setPrayerAdhanEnabled(String(prayerKey), !!enabled);
    },
    setSoundSettings: function (soundMode, soundId) {
      if (bridge() && bridge().setSoundSettings) return bridge().setSoundSettings(String(soundMode), String(soundId));
    },
    setUserConsent: function (granted) {
      if (bridge() && bridge().setUserConsent) return bridge().setUserConsent(!!granted);
    },
    scheduleAlert: function (id, title, body, triggerAtMillis, exact) {
      if (bridge() && bridge().scheduleAlert) {
        return bridge().scheduleAlert(Number(id), String(title), String(body), Number(triggerAtMillis), !!exact);
      }
    },
    cancelAlert: function (id) {
      if (bridge() && bridge().cancelAlert) return bridge().cancelAlert(Number(id));
    }
  };
})();
`;
  }

  // Default: Java
  return `package ${packageName};

import android.app.Activity;

/**
 * App Builder Smart Services — Java Helper (auto-generated).
 * Ready-to-use wrapper around injected native Android services.
 */
public final class SmartServicesHelper {
  private SmartServicesHelper() {}

  public static void init(Activity activity) {
    AppBuilderSmartServices.init(activity);
  }

  public static void openPrayerTimes(Activity activity) {
    AppBuilderSmartServices.showPrayerTimesDialog(activity);
  }

  public static void openSettings(Activity activity) {
    AppBuilderSmartServices.showSettingsDialog(activity);
  }

  public static String getPrayerTimesJson(Activity activity) {
    return AppBuilderSmartServices.getTodayPrayerTimesJson(activity);
  }

  public static void stopAdhan(Activity activity) {
    AppBuilderSmartServices.stopAdhan(activity);
  }

  public static void setCity(Activity activity, String nameAr, double lat, double lng, int tzMinutes) {
    AppBuilderSmartServices.setCity(activity, nameAr, lat, lng, tzMinutes);
  }

  public static void requestDeviceLocation(Activity activity) {
    AppBuilderSmartServices.requestDeviceLocation(activity);
  }

  public static void setPrayerAdhanEnabled(Activity activity, String prayerKey, boolean enabled) {
    AppBuilderSmartServices.setPrayerAdhanEnabled(activity, prayerKey, enabled);
  }

  public static void setUserConsent(Activity activity, boolean granted) {
    AppBuilderSmartServices.setUserConsent(activity, granted);
  }

  public static void scheduleAlert(Activity activity, int id, String title, String body, long triggerAtMillis, boolean exact) {
    AppBuilderSmartServices.scheduleOneTimeAlert(activity, id, title, body, triggerAtMillis, exact);
  }

  public static void cancelAlert(Activity activity, int id) {
    AppBuilderSmartServices.cancelAlert(activity, id);
  }
}
`;
}

export function syncSmartServiceHelperFiles(
  files: ProjectFile[],
  stack: ProjectStack,
  packageName: string,
  config: SmartServicesConfig,
): ProjectFile[] {
  const withoutOld = files.filter((f) => !isSmartServiceHelperPath(f.path));
  if (!hasAnySmartServiceEnabled(config)) {
    return withoutOld;
  }
  const helperPath = getSmartServiceHelperPath(stack, packageName);
  const content = generateStackHelperContent(stack, packageName, config);
  return [...withoutOld, { path: helperPath, content }];
}

export function getSmartServiceUsageSnippet(stack: ProjectStack): string {
  if (stack === 'kotlin') {
    return `// عرض جدول مواقيت الصلاة أو الإعدادات من أي مكان
SmartServicesHelper.openPrayerTimes(this)
SmartServicesHelper.openSettings(this)
// قراءة الأوقات بصيغة JSON
val json = SmartServicesHelper.getPrayerTimesJson(this)`;
  }
  if (stack === 'flutter') {
    return `import 'smart_services.dart';

// عرض جدول مواقيت الصلاة أو الإعدادات
await AppBuilderSmartServices.openPrayerTimes();
await AppBuilderSmartServices.openSettings();
// قراءة المواقيت اليومية
final times = await AppBuilderSmartServices.getPrayerTimes();`;
  }
  if (stack === 'web') {
    return `// يعمل تلقائياً داخل APK/AAB بدون تعديل كودك
window.AppBuilderSmartServices.openPrayerTimes();
window.AppBuilderSmartServices.openSettings();
const times = window.AppBuilderSmartServices.getPrayerTimes();`;
  }
  return `// عرض جدول مواقيت الصلاة أو الإعدادات
SmartServicesHelper.openPrayerTimes(this);
SmartServicesHelper.openSettings(this);
// قراءة الأوقات بصيغة JSON
String json = SmartServicesHelper.getPrayerTimesJson(this);`;
}
