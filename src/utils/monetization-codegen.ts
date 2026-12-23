import type {
  AppMonetizationConfig,
  ProjectFile,
  ProjectStack,
} from '../types/app-builder.ts';
import {
  ADMOB_FLUTTER_DEPENDENCY,
  getEffectiveMonetizationConfig,
  YANDEX_FLUTTER_DEPENDENCY,
} from './monetization.ts';

function patchPubspecForAds(
  pubspecContent: string,
  enableAdmob: boolean,
  enableYandex: boolean,
): string {
  let out = pubspecContent;
  if (!enableAdmob) {
    out = out.replace(/^\s*google_mobile_ads:.*\r?\n?/gm, '');
  }
  if (!enableYandex) {
    out = out.replace(/^\s*yandex_mobileads:.*\r?\n?/gm, '');
  }
  const toAdd: string[] = [];
  if (enableAdmob && !/^\s*google_mobile_ads:/m.test(out)) {
    toAdd.push(`  ${ADMOB_FLUTTER_DEPENDENCY}`);
  }
  if (enableYandex && !/^\s*yandex_mobileads:/m.test(out)) {
    toAdd.push(`  ${YANDEX_FLUTTER_DEPENDENCY}`);
  }
  if (toAdd.length === 0) return out;
  if (/dependencies:\s*\r?\n\s+flutter:\s*\r?\n\s+sdk:\s*flutter/.test(out)) {
    return out.replace(
      /(dependencies:\s*\r?\n\s+flutter:\s*\r?\n\s+sdk:\s*flutter)/,
      `$1\n${toAdd.join('\n')}`,
    );
  }
  if (/^dependencies:\s*$/m.test(out)) {
    return out.replace(/^dependencies:\s*$/m, `dependencies:\n${toAdd.join('\n')}`);
  }
  return `${out.trimEnd()}\n\ndependencies:\n${toAdd.join('\n')}\n`;
}

export function generateFlutterAdsHelperSource(
  cfg: AppMonetizationConfig,
): string | null {
  const eff = getEffectiveMonetizationConfig(cfg);
  if (!eff) return null;
  return `import 'package:flutter/services.dart';

class AppBuilderAds {
  static const MethodChannel _channel = MethodChannel('com.appbuilder/ads');
  static const bool enabled = true;
  static const bool testMode = ${eff.testMode ? 'true' : 'false'};
  static const String primaryNetwork = '${eff.primaryNetwork}';
  static const String bannerPosition = '${eff.placements.bannerPosition}';

  static Future<bool> isEnabled() async {
    try { return (await _channel.invokeMethod<bool>('isEnabled')) ?? enabled; } catch (_) { return false; }
  }
  static Future<void> showBanner({String? position}) async {
    try { await _channel.invokeMethod('showBanner', {'position': position ?? bannerPosition}); } catch (_) {}
  }
  static Future<void> hideBanner() async {
    try { await _channel.invokeMethod('hideBanner'); } catch (_) {}
  }
  static Future<bool> showInterstitial() async {
    try { return (await _channel.invokeMethod<bool>('showInterstitial')) ?? false; } catch (_) { return false; }
  }
  static Future<bool> showRewarded() async {
    try { return (await _channel.invokeMethod<bool>('showRewarded')) ?? false; } catch (_) { return false; }
  }
  static Future<void> showNative() async {
    try { await _channel.invokeMethod('showNative'); } catch (_) {}
  }
  static Future<void> hideNative() async {
    try { await _channel.invokeMethod('hideNative'); } catch (_) {}
  }
  static Future<bool> showAppOpen() async {
    try { return (await _channel.invokeMethod<bool>('showAppOpen')) ?? false; } catch (_) { return false; }
  }
}
`;
}

export function generateJavaAdsHelperSource(
  packageName: string,
  cfg: AppMonetizationConfig,
): string | null {
  if (!getEffectiveMonetizationConfig(cfg)) return null;
  return `package ${packageName};

import android.app.Activity;

public final class AdsHelper {
  private AdsHelper() {}
  public static boolean isEnabled() { return AppBuilderAdsManager.isEnabled(); }
  public static void showBanner(Activity activity) { AppBuilderAdsManager.showBanner(activity); }
  public static void hideBanner(Activity activity) { AppBuilderAdsManager.hideBanner(activity); }
  public static void showInterstitial(Activity activity) { AppBuilderAdsManager.showInterstitial(activity); }
  public static void showRewarded(Activity activity, AppBuilderAdsManager.RewardListener listener) { AppBuilderAdsManager.showRewarded(activity, listener); }
  public static void showNative(Activity activity) { AppBuilderAdsManager.showNative(activity); }
  public static void hideNative(Activity activity) { AppBuilderAdsManager.hideNative(activity); }
  public static void showAppOpen(Activity activity) { AppBuilderAdsManager.showAppOpen(activity); }
}
`;
}

export function generateKotlinAdsHelperSource(
  packageName: string,
  cfg: AppMonetizationConfig,
): string | null {
  if (!getEffectiveMonetizationConfig(cfg)) return null;
  return `package ${packageName}

import android.app.Activity

object AdsHelper {
  fun isEnabled(): Boolean = AppBuilderAdsManager.isEnabled()
  fun showBanner(activity: Activity) = AppBuilderAdsManager.showBanner(activity)
  fun hideBanner(activity: Activity) = AppBuilderAdsManager.hideBanner(activity)
  fun showInterstitial(activity: Activity) = AppBuilderAdsManager.showInterstitial(activity)
  fun showRewarded(activity: Activity, onReward: (String, Int) -> Unit) {
    AppBuilderAdsManager.showRewarded(activity) { type, amount -> onReward(type ?: "reward", amount) }
  }
  fun showNative(activity: Activity) = AppBuilderAdsManager.showNative(activity)
  fun hideNative(activity: Activity) = AppBuilderAdsManager.hideNative(activity)
  fun showAppOpen(activity: Activity) = AppBuilderAdsManager.showAppOpen(activity)
}
`;
}

export function generateWebAdsHelperSource(
  cfg: AppMonetizationConfig,
): string | null {
  const eff = getEffectiveMonetizationConfig(cfg);
  if (!eff) return null;
  return `/* App Builder Monetization Helper (AdMob & Yandex Native Bridge) */
(function () {
  if (window.AppBuilderAds) return;
  function bridge() { return window.AppBuilderAdsBridge || null; }
  window.AppBuilderAds = {
    enabled: true,
    testMode: ${eff.testMode ? 'true' : 'false'},
    primaryNetwork: "${eff.primaryNetwork}",
    isEnabled: function () { var b = bridge(); return !!(b && b.isEnabled && b.isEnabled()); },
    showBanner: function () { var b = bridge(); if (b && b.showBanner) b.showBanner(); },
    hideBanner: function () { var b = bridge(); if (b && b.hideBanner) b.hideBanner(); },
    showInterstitial: function () { var b = bridge(); if (b && b.showInterstitial) b.showInterstitial(); },
    showRewarded: function (cb) { window.__abOnAdReward = typeof cb === "function" ? cb : null; var b = bridge(); if (b && b.showRewarded) b.showRewarded(); },
    showNative: function () { var b = bridge(); if (b && b.showNative) b.showNative(); },
    hideNative: function () { var b = bridge(); if (b && b.hideNative) b.hideNative(); },
    showAppOpen: function () { var b = bridge(); if (b && b.showAppOpen) b.showAppOpen(); }
  };
})();
`;
}

const MANAGED_AD_HELPER_PATHS = ['lib/app_ads.dart', 'www/app-ads.js'];

export function syncMonetizationHelperFiles(params: {
  files: ProjectFile[];
  stack: ProjectStack;
  packageName: string;
  config?: AppMonetizationConfig | null;
}): ProjectFile[] {
  const pkgPath = params.packageName.replace(/\./g, '/');
  const eff = getEffectiveMonetizationConfig(params.config);
  const managedPaths = new Set([
    ...MANAGED_AD_HELPER_PATHS,
    `app/src/main/java/${pkgPath}/AdsHelper.java`,
    `app/src/main/java/${pkgPath}/AdsHelper.kt`,
  ]);

  let next = params.files.filter((f) => !managedPaths.has(f.path));

  if (params.stack === 'flutter') {
    next = next.map((f) =>
      f.path === 'pubspec.yaml'
        ? {
            ...f,
            content: patchPubspecForAds(f.content, Boolean(eff?.admob.enabled), Boolean(eff?.yandex.enabled)),
          }
        : f,
    );
  }

  if (!eff || !params.config) return next;

  if (params.stack === 'flutter') {
    const dart = generateFlutterAdsHelperSource(params.config);
    if (dart) next.push({ path: 'lib/app_ads.dart', content: dart });
  } else if (params.stack === 'kotlin') {
    const kt = generateKotlinAdsHelperSource(params.packageName, params.config);
    if (kt) next.push({ path: `app/src/main/java/${pkgPath}/AdsHelper.kt`, content: kt });
  } else if (params.stack === 'java') {
    const java = generateJavaAdsHelperSource(params.packageName, params.config);
    if (java) next.push({ path: `app/src/main/java/${pkgPath}/AdsHelper.java`, content: java });
  } else {
    const js = generateWebAdsHelperSource(params.config);
    if (js) next.push({ path: 'www/app-ads.js', content: js });
  }

  return next;
}
