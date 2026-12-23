import fs from 'node:fs';
import path from 'node:path';
import type { AppMonetizationConfig } from '../src/types/app-builder.ts';
import {
  ADMOB_GRADLE_DEPENDENCY,
  getEffectiveMonetizationConfig,
  hasActiveMonetization,
  YANDEX_GRADLE_DEPENDENCY,
} from '../src/utils/monetization.ts';

export { hasActiveMonetization };

function escapeXml(val: string): string {
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeJava(val: string): string {
  return String(val)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '')
    .replace(/\n/g, '\\n');
}

export function patchManifestForMonetization(
  manifestXml: string,
  config: AppMonetizationConfig | null | undefined,
): string {
  const eff = getEffectiveMonetizationConfig(config);
  if (!eff) return manifestXml;

  let out = manifestXml;
  const perms = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'com.google.android.gms.permission.AD_ID',
  ];
  const toAdd: string[] = [];
  for (const p of perms) {
    if (!out.includes(p)) toAdd.push(`  <uses-permission android:name="${p}" />`);
  }
  if (toAdd.length > 0) {
    out = out.replace(/(<manifest[^>]*>)/, `$1\n${toAdd.join('\n')}`);
  }

  if (eff.admob.enabled && eff.admob.appId) {
    const metaTag = `    <meta-data\n        android:name="com.google.android.gms.ads.APPLICATION_ID"\n        android:value="${escapeXml(eff.admob.appId)}" />`;
    if (/com\.google\.android\.gms\.ads\.APPLICATION_ID/.test(out)) {
      out = out.replace(
        /<meta-data[^>]*com\.google\.android\.gms\.ads\.APPLICATION_ID[^>]*\/?>/s,
        metaTag.trim(),
      );
    } else if (/<\/application>/i.test(out)) {
      out = out.replace(/<\/application>/i, `${metaTag}\n  </application>`);
    }
  }
  return out;
}

export function patchGradleForMonetization(
  gradleContent: string,
  config: AppMonetizationConfig | null | undefined,
): string {
  const eff = getEffectiveMonetizationConfig(config);
  if (!eff) return gradleContent;

  let out = gradleContent;
  const depsToAdd: string[] = [];
  if (eff.admob.enabled && !out.includes('play-services-ads')) {
    depsToAdd.push(`  implementation "${ADMOB_GRADLE_DEPENDENCY}"`);
  }
  if (eff.yandex.enabled && !out.includes('com.yandex.android:mobileads')) {
    depsToAdd.push(`  implementation "${YANDEX_GRADLE_DEPENDENCY}"`);
  }
  if (depsToAdd.length === 0) return out;

  if (/dependencies\s*\{/.test(out)) {
    return out.replace(/dependencies\s*\{/, `dependencies {\n${depsToAdd.join('\n')}`);
  }
  return `${out.trimEnd()}\n\ndependencies {\n${depsToAdd.join('\n')}\n}\n`;
}

export function ensureGradleSettingsAndPropsForAds(
  androidRoot: string,
  config: AppMonetizationConfig | null | undefined,
): void {
  if (!hasActiveMonetization(config)) return;

  const propsPath = path.join(androidRoot, 'gradle.properties');
  if (fs.existsSync(propsPath)) {
    let props = fs.readFileSync(propsPath, 'utf8');
    if (!/^android\.useAndroidX\s*=/m.test(props)) {
      props = `${props.trimEnd()}\nandroid.useAndroidX=true\n`;
      fs.writeFileSync(propsPath, props, 'utf8');
    }
  } else {
    fs.writeFileSync(
      propsPath,
      `org.gradle.jvmargs=-Xmx1024m -XX:MaxMetaspaceSize=384m\norg.gradle.daemon=false\nandroid.useAndroidX=true\n`,
      'utf8',
    );
  }
}

export function buildAdsManagerJavaSource(params: {
  packageName: string;
  config: AppMonetizationConfig;
}): string | null {
  const eff = getEffectiveMonetizationConfig(params.config);
  if (!eff) return null;

  const pkg = params.packageName;
  const useAdmob = eff.admob.enabled;
  const useYandex = eff.yandex.enabled;

  const admobImports = useAdmob
    ? `import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.AdListener;
import com.google.android.gms.ads.AdLoader;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.AdSize;
import com.google.android.gms.ads.AdView;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.OnUserEarnedRewardListener;
import com.google.android.gms.ads.appopen.AppOpenAd;
import com.google.android.gms.ads.interstitial.InterstitialAd;
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback;
import com.google.android.gms.ads.nativead.NativeAd;
import com.google.android.gms.ads.nativead.NativeAdView;
import com.google.android.gms.ads.rewarded.RewardItem;
import com.google.android.gms.ads.rewarded.RewardedAd;
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback;`
    : '';

  const yandexImports = useYandex
    ? `import com.yandex.mobile.ads.appopenad.AppOpenAdLoadListener;
import com.yandex.mobile.ads.appopenad.AppOpenAdLoader;
import com.yandex.mobile.ads.banner.BannerAdSize;
import com.yandex.mobile.ads.banner.BannerAdView;
import com.yandex.mobile.ads.common.AdRequestConfiguration;
import com.yandex.mobile.ads.common.AdRequestError;
import com.yandex.mobile.ads.common.ImpressionData;
import com.yandex.mobile.ads.interstitial.InterstitialAdLoadListener;
import com.yandex.mobile.ads.interstitial.InterstitialAdLoader;
import com.yandex.mobile.ads.nativeads.NativeAdAssets;
import com.yandex.mobile.ads.nativeads.NativeAdLoadListener;
import com.yandex.mobile.ads.nativeads.NativeAdLoader;
import com.yandex.mobile.ads.nativeads.NativeAdRequestConfiguration;
import com.yandex.mobile.ads.nativeads.NativeAdViewBinder;
import com.yandex.mobile.ads.rewarded.Reward;
import com.yandex.mobile.ads.rewarded.RewardedAdLoadListener;
import com.yandex.mobile.ads.rewarded.RewardedAdLoader;`
    : '';

  const admobFields = useAdmob
    ? `  private static AdView admobBannerView;
  private static InterstitialAd admobInterstitial;
  private static RewardedAd admobRewarded;
  private static AppOpenAd admobAppOpen;
  private static NativeAd admobNativeAd;
  private static boolean admobInitialized = false;`
    : '';

  const yandexFields = useYandex
    ? `  private static BannerAdView yandexBannerView;
  private static com.yandex.mobile.ads.interstitial.InterstitialAd yandexInterstitial;
  private static InterstitialAdLoader yandexInterstitialLoader;
  private static com.yandex.mobile.ads.rewarded.RewardedAd yandexRewarded;
  private static RewardedAdLoader yandexRewardedLoader;
  private static com.yandex.mobile.ads.appopenad.AppOpenAd yandexAppOpen;
  private static AppOpenAdLoader yandexAppOpenLoader;
  private static com.yandex.mobile.ads.nativeads.NativeAd yandexNativeAd;
  private static NativeAdLoader yandexNativeLoader;
  private static boolean yandexInitialized = false;`
    : '';

  const initBodyAdmob = useAdmob
    ? `    if (!admobInitialized) {
      admobInitialized = true;
      try {
        MobileAds.initialize(activity.getApplicationContext(), status -> MAIN.post(() -> {
          if (AUTO_SHOW_BANNER && FMT_BANNER && !ADMOB_BANNER_ID.isEmpty() && "admob".equals(pickNetworkFor("banner"))) showBanner(activity);
          if (FMT_INTERSTITIAL && !ADMOB_INTERSTITIAL_ID.isEmpty()) preloadAdmobInterstitial(activity);
          if (FMT_REWARDED && !ADMOB_REWARDED_ID.isEmpty()) preloadAdmobRewarded(activity);
          if (FMT_APP_OPEN && !ADMOB_APP_OPEN_ID.isEmpty()) preloadAdmobAppOpen(activity, AUTO_SHOW_APP_OPEN && !appOpenShownOnce);
          if (AUTO_SHOW_NATIVE && FMT_NATIVE && !ADMOB_NATIVE_ID.isEmpty() && "admob".equals(pickNetworkFor("native"))) showNative(activity);
        }));
      } catch (Throwable ignored) {}
    }`
    : '';

  const initBodyYandex = useYandex
    ? `    if (!yandexInitialized) {
      yandexInitialized = true;
      try {
        com.yandex.mobile.ads.common.MobileAds.initialize(activity.getApplicationContext(), () -> MAIN.post(() -> {
          if (AUTO_SHOW_BANNER && FMT_BANNER && !YANDEX_BANNER_ID.isEmpty() && "yandex".equals(pickNetworkFor("banner"))) showBanner(activity);
          if (FMT_INTERSTITIAL && !YANDEX_INTERSTITIAL_ID.isEmpty()) preloadYandexInterstitial(activity);
          if (FMT_REWARDED && !YANDEX_REWARDED_ID.isEmpty()) preloadYandexRewarded(activity);
          if (FMT_APP_OPEN && !YANDEX_APP_OPEN_ID.isEmpty()) preloadYandexAppOpen(activity, AUTO_SHOW_APP_OPEN && !appOpenShownOnce);
          if (AUTO_SHOW_NATIVE && FMT_NATIVE && !YANDEX_NATIVE_ID.isEmpty() && "yandex".equals(pickNetworkFor("native"))) showNative(activity);
        }));
      } catch (Throwable ignored) {}
    }`
    : '';

  const admobBannerMethod = useAdmob
    ? `  private static void attachAdmobBanner(final Activity activity) {
    if (ADMOB_BANNER_ID.isEmpty()) return;
    try {
      FrameLayout slot = ensureBannerSlot(activity);
      if (slot == null) return;
      slot.removeAllViews();
      if (admobBannerView != null) { try { admobBannerView.destroy(); } catch (Throwable ignored) {} }
      AdView adView = new AdView(activity);
      adView.setAdSize(AdSize.BANNER);
      adView.setAdUnitId(ADMOB_BANNER_ID);
      adView.setAdListener(new AdListener() {
        @Override public void onAdLoaded() { slot.setVisibility(View.VISIBLE); }
        @Override public void onAdFailedToLoad(LoadAdError err) { slot.setVisibility(View.GONE); }
      });
      slot.addView(adView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
      admobBannerView = adView;
      adView.loadAd(new AdRequest.Builder().build());
    } catch (Throwable ignored) {}
  }`
    : '';

  const yandexBannerMethod = useYandex
    ? `  private static void attachYandexBanner(final Activity activity) {
    if (YANDEX_BANNER_ID.isEmpty()) return;
    try {
      FrameLayout slot = ensureBannerSlot(activity);
      if (slot == null) return;
      slot.removeAllViews();
      if (yandexBannerView != null) { try { yandexBannerView.destroy(); } catch (Throwable ignored) {} }
      DisplayMetrics dm = activity.getResources().getDisplayMetrics();
      int widthDp = Math.max(300, Math.round(dm.widthPixels / Math.max(1f, dm.density)));
      BannerAdView banner = new BannerAdView(activity);
      banner.setAdUnitId(YANDEX_BANNER_ID);
      banner.setAdSize(BannerAdSize.stickySize(activity, widthDp));
      banner.setBannerAdEventListener(new com.yandex.mobile.ads.banner.BannerAdEventListener() {
        @Override public void onAdLoaded() { slot.setVisibility(View.VISIBLE); }
        @Override public void onAdFailedToLoad(AdRequestError error) { slot.setVisibility(View.GONE); }
        @Override public void onAdClicked() {}
        @Override public void onLeftApplication() {}
        @Override public void onReturnedToApplication() {}
        @Override public void onImpression(ImpressionData impressionData) {}
      });
      slot.addView(banner, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
      yandexBannerView = banner;
      banner.loadAd(new com.yandex.mobile.ads.common.AdRequest.Builder().build());
    } catch (Throwable ignored) {}
  }`
    : '';

  const admobInterstitialMethods = useAdmob
    ? `  private static void preloadAdmobInterstitial(final Activity activity) {
    if (ADMOB_INTERSTITIAL_ID.isEmpty() || admobInterstitial != null) return;
    try {
      InterstitialAd.load(activity.getApplicationContext(), ADMOB_INTERSTITIAL_ID, new AdRequest.Builder().build(), new InterstitialAdLoadCallback() {
        @Override public void onAdLoaded(InterstitialAd ad) { admobInterstitial = ad; }
        @Override public void onAdFailedToLoad(LoadAdError err) { admobInterstitial = null; }
      });
    } catch (Throwable ignored) {}
  }
  private static boolean tryShowAdmobInterstitial(final Activity activity) {
    if (admobInterstitial == null) { preloadAdmobInterstitial(activity); return false; }
    try {
      InterstitialAd ad = admobInterstitial;
      admobInterstitial = null;
      ad.setFullScreenContentCallback(new FullScreenContentCallback() {
        @Override public void onAdDismissedFullScreenContent() { preloadAdmobInterstitial(activity); }
        @Override public void onAdFailedToShowFullScreenContent(AdError e) { preloadAdmobInterstitial(activity); }
      });
      ad.show(activity);
      lastInterstitialShownMs = System.currentTimeMillis();
      return true;
    } catch (Throwable ignored) { return false; }
  }`
    : '';

  const yandexInterstitialMethods = useYandex
    ? `  private static void preloadYandexInterstitial(final Activity activity) {
    if (YANDEX_INTERSTITIAL_ID.isEmpty() || yandexInterstitial != null) return;
    try {
      if (yandexInterstitialLoader == null) yandexInterstitialLoader = new InterstitialAdLoader(activity.getApplicationContext());
      yandexInterstitialLoader.setAdLoadListener(new InterstitialAdLoadListener() {
        @Override public void onAdLoaded(com.yandex.mobile.ads.interstitial.InterstitialAd ad) { yandexInterstitial = ad; }
        @Override public void onAdFailedToLoad(AdRequestError error) { yandexInterstitial = null; }
      });
      yandexInterstitialLoader.loadAd(new AdRequestConfiguration.Builder(YANDEX_INTERSTITIAL_ID).build());
    } catch (Throwable ignored) {}
  }
  private static boolean tryShowYandexInterstitial(final Activity activity) {
    if (yandexInterstitial == null) { preloadYandexInterstitial(activity); return false; }
    try {
      com.yandex.mobile.ads.interstitial.InterstitialAd ad = yandexInterstitial;
      yandexInterstitial = null;
      ad.setAdEventListener(new com.yandex.mobile.ads.interstitial.InterstitialAdEventListener() {
        @Override public void onAdShown() {}
        @Override public void onAdFailedToShow(com.yandex.mobile.ads.common.AdError e) { preloadYandexInterstitial(activity); }
        @Override public void onAdDismissed() { preloadYandexInterstitial(activity); }
        @Override public void onAdClicked() {}
        @Override public void onAdImpression(ImpressionData data) {}
      });
      ad.show(activity);
      lastInterstitialShownMs = System.currentTimeMillis();
      return true;
    } catch (Throwable ignored) { return false; }
  }`
    : '';

  const admobRewardedMethods = useAdmob
    ? `  private static void preloadAdmobRewarded(final Activity activity) {
    if (ADMOB_REWARDED_ID.isEmpty() || admobRewarded != null) return;
    try {
      RewardedAd.load(activity.getApplicationContext(), ADMOB_REWARDED_ID, new AdRequest.Builder().build(), new RewardedAdLoadCallback() {
        @Override public void onAdLoaded(RewardedAd ad) { admobRewarded = ad; }
        @Override public void onAdFailedToLoad(LoadAdError err) { admobRewarded = null; }
      });
    } catch (Throwable ignored) {}
  }
  private static boolean tryShowAdmobRewarded(final Activity activity, final RewardListener listener) {
    if (admobRewarded == null) { preloadAdmobRewarded(activity); return false; }
    try {
      RewardedAd ad = admobRewarded;
      admobRewarded = null;
      ad.setFullScreenContentCallback(new FullScreenContentCallback() {
        @Override public void onAdDismissedFullScreenContent() { preloadAdmobRewarded(activity); }
        @Override public void onAdFailedToShowFullScreenContent(AdError e) { preloadAdmobRewarded(activity); }
      });
      ad.show(activity, new OnUserEarnedRewardListener() {
        @Override public void onUserEarnedReward(RewardItem item) {
          if (listener != null) listener.onEarned(item.getType(), item.getAmount());
          notifyWebReward(activity, item.getType(), item.getAmount());
        }
      });
      return true;
    } catch (Throwable ignored) { return false; }
  }`
    : '';

  const yandexRewardedMethods = useYandex
    ? `  private static void preloadYandexRewarded(final Activity activity) {
    if (YANDEX_REWARDED_ID.isEmpty() || yandexRewarded != null) return;
    try {
      if (yandexRewardedLoader == null) yandexRewardedLoader = new RewardedAdLoader(activity.getApplicationContext());
      yandexRewardedLoader.setAdLoadListener(new RewardedAdLoadListener() {
        @Override public void onAdLoaded(com.yandex.mobile.ads.rewarded.RewardedAd ad) { yandexRewarded = ad; }
        @Override public void onAdFailedToLoad(AdRequestError error) { yandexRewarded = null; }
      });
      yandexRewardedLoader.loadAd(new AdRequestConfiguration.Builder(YANDEX_REWARDED_ID).build());
    } catch (Throwable ignored) {}
  }
  private static boolean tryShowYandexRewarded(final Activity activity, final RewardListener listener) {
    if (yandexRewarded == null) { preloadYandexRewarded(activity); return false; }
    try {
      com.yandex.mobile.ads.rewarded.RewardedAd ad = yandexRewarded;
      yandexRewarded = null;
      ad.setAdEventListener(new com.yandex.mobile.ads.rewarded.RewardedAdEventListener() {
        @Override public void onAdShown() {}
        @Override public void onAdFailedToShow(com.yandex.mobile.ads.common.AdError e) { preloadYandexRewarded(activity); }
        @Override public void onAdDismissed() { preloadYandexRewarded(activity); }
        @Override public void onAdClicked() {}
        @Override public void onAdImpression(ImpressionData data) {}
        @Override public void onRewarded(Reward reward) {
          if (listener != null) listener.onEarned(reward.getType(), reward.getAmount());
          notifyWebReward(activity, reward.getType(), reward.getAmount());
        }
      });
      ad.show(activity);
      return true;
    } catch (Throwable ignored) { return false; }
  }`
    : '';

  const admobAppOpenMethods = useAdmob
    ? `  private static void preloadAdmobAppOpen(final Activity activity, final boolean showWhenLoaded) {
    if (ADMOB_APP_OPEN_ID.isEmpty() || admobAppOpen != null) return;
    try {
      AppOpenAd.load(activity.getApplicationContext(), ADMOB_APP_OPEN_ID, new AdRequest.Builder().build(), new AppOpenAd.AppOpenAdLoadCallback() {
        @Override public void onAdLoaded(AppOpenAd ad) { admobAppOpen = ad; if (showWhenLoaded && !appOpenShownOnce) tryShowAdmobAppOpen(activity); }
        @Override public void onAdFailedToLoad(LoadAdError err) { admobAppOpen = null; }
      });
    } catch (Throwable ignored) {}
  }
  private static boolean tryShowAdmobAppOpen(final Activity activity) {
    if (admobAppOpen == null) { preloadAdmobAppOpen(activity, false); return false; }
    try {
      appOpenShownOnce = true;
      AppOpenAd ad = admobAppOpen;
      admobAppOpen = null;
      ad.setFullScreenContentCallback(new FullScreenContentCallback() {
        @Override public void onAdDismissedFullScreenContent() { preloadAdmobAppOpen(activity, false); }
        @Override public void onAdFailedToShowFullScreenContent(AdError e) { preloadAdmobAppOpen(activity, false); }
      });
      ad.show(activity);
      return true;
    } catch (Throwable ignored) { return false; }
  }`
    : '';

  const yandexAppOpenMethods = useYandex
    ? `  private static void preloadYandexAppOpen(final Activity activity, final boolean showWhenLoaded) {
    if (YANDEX_APP_OPEN_ID.isEmpty() || yandexAppOpen != null) return;
    try {
      if (yandexAppOpenLoader == null) yandexAppOpenLoader = new AppOpenAdLoader(activity.getApplicationContext());
      yandexAppOpenLoader.setAdLoadListener(new AppOpenAdLoadListener() {
        @Override public void onAdLoaded(com.yandex.mobile.ads.appopenad.AppOpenAd ad) { yandexAppOpen = ad; if (showWhenLoaded && !appOpenShownOnce) tryShowYandexAppOpen(activity); }
        @Override public void onAdFailedToLoad(AdRequestError error) { yandexAppOpen = null; }
      });
      yandexAppOpenLoader.loadAd(new AdRequestConfiguration.Builder(YANDEX_APP_OPEN_ID).build());
    } catch (Throwable ignored) {}
  }
  private static boolean tryShowYandexAppOpen(final Activity activity) {
    if (yandexAppOpen == null) { preloadYandexAppOpen(activity, false); return false; }
    try {
      appOpenShownOnce = true;
      com.yandex.mobile.ads.appopenad.AppOpenAd ad = yandexAppOpen;
      yandexAppOpen = null;
      ad.setAdEventListener(new com.yandex.mobile.ads.appopenad.AppOpenAdEventListener() {
        @Override public void onAdShown() {}
        @Override public void onAdFailedToShow(com.yandex.mobile.ads.common.AdError e) { preloadYandexAppOpen(activity, false); }
        @Override public void onAdDismissed() { preloadYandexAppOpen(activity, false); }
        @Override public void onAdClicked() {}
        @Override public void onAdImpression(ImpressionData data) {}
      });
      ad.show(activity);
      return true;
    } catch (Throwable ignored) { return false; }
  }`
    : '';

  const admobNativeMethod = useAdmob
    ? `  private static void loadAdmobNativeCard(final Activity activity) {
    if (ADMOB_NATIVE_ID.isEmpty()) return;
    try {
      new AdLoader.Builder(activity, ADMOB_NATIVE_ID)
        .forNativeAd(nativeAd -> MAIN.post(() -> {
          if (admobNativeAd != null) { try { admobNativeAd.destroy(); } catch (Throwable ignored) {} }
          admobNativeAd = nativeAd;
          renderAdmobNativeCard(activity, nativeAd);
        }))
        .build()
        .loadAd(new AdRequest.Builder().build());
    } catch (Throwable ignored) {}
  }
  private static void renderAdmobNativeCard(final Activity activity, final NativeAd nativeAd) {
    try {
      FrameLayout slot = ensureNativeSlot(activity);
      if (slot == null) return;
      slot.removeAllViews();
      NativeAdView adView = new NativeAdView(activity);
      LinearLayout card = new LinearLayout(activity);
      card.setOrientation(LinearLayout.VERTICAL);
      card.setPadding(dp(activity, 12), dp(activity, 10), dp(activity, 12), dp(activity, 10));
      GradientDrawable bg = new GradientDrawable();
      bg.setColor(Color.parseColor("#F8FAFC"));
      bg.setCornerRadius(dp(activity, 12));
      bg.setStroke(dp(activity, 1), Color.parseColor("#CBD5E1"));
      card.setBackground(bg);

      LinearLayout topRow = new LinearLayout(activity);
      topRow.setOrientation(LinearLayout.HORIZONTAL);
      topRow.setGravity(Gravity.CENTER_VERTICAL);
      TextView badge = new TextView(activity);
      badge.setText("AD");
      badge.setTextSize(10f);
      badge.setTextColor(Color.WHITE);
      badge.setPadding(dp(activity, 5), dp(activity, 2), dp(activity, 5), dp(activity, 2));
      GradientDrawable badgeBg = new GradientDrawable();
      badgeBg.setColor(Color.parseColor("#059669"));
      badgeBg.setCornerRadius(dp(activity, 4));
      badge.setBackground(badgeBg);

      TextView headline = new TextView(activity);
      headline.setText(nativeAd.getHeadline() != null ? nativeAd.getHeadline() : "Sponsored");
      headline.setTextSize(13f);
      headline.setTextColor(Color.parseColor("#0F172A"));
      headline.setTypeface(null, Typeface.BOLD);
      headline.setPadding(dp(activity, 8), 0, dp(activity, 8), 0);

      TextView closeBtn = new TextView(activity);
      closeBtn.setText("✕");
      closeBtn.setTextSize(14f);
      closeBtn.setTextColor(Color.parseColor("#64748B"));
      closeBtn.setPadding(dp(activity, 6), 0, dp(activity, 6), 0);
      closeBtn.setOnClickListener(v -> hideNative(activity));

      topRow.addView(badge);
      topRow.addView(headline, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
      topRow.addView(closeBtn);
      card.addView(topRow);

      TextView bodyView = new TextView(activity);
      if (nativeAd.getBody() != null && !nativeAd.getBody().isEmpty()) {
        bodyView.setText(nativeAd.getBody());
        bodyView.setTextSize(12f);
        bodyView.setTextColor(Color.parseColor("#475569"));
        bodyView.setPadding(0, dp(activity, 4), 0, dp(activity, 6));
        card.addView(bodyView);
      }
      Button cta = new Button(activity);
      cta.setText(nativeAd.getCallToAction() != null ? nativeAd.getCallToAction() : "Open");
      cta.setAllCaps(false);
      cta.setTextColor(Color.WHITE);
      GradientDrawable ctaBg = new GradientDrawable();
      ctaBg.setColor(Color.parseColor("#059669"));
      ctaBg.setCornerRadius(dp(activity, 8));
      cta.setBackground(ctaBg);
      card.addView(cta, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(activity, 36)));

      adView.addView(card);
      adView.setHeadlineView(headline);
      adView.setBodyView(bodyView);
      adView.setCallToActionView(cta);
      adView.setNativeAd(nativeAd);
      slot.addView(adView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
      slot.setVisibility(View.VISIBLE);
    } catch (Throwable ignored) {}
  }`
    : '';

  const yandexNativeMethod = useYandex
    ? `  private static void loadYandexNativeCard(final Activity activity) {
    if (YANDEX_NATIVE_ID.isEmpty()) return;
    try {
      if (yandexNativeLoader == null) yandexNativeLoader = new NativeAdLoader(activity.getApplicationContext());
      yandexNativeLoader.setNativeAdLoadListener(new NativeAdLoadListener() {
        @Override public void onAdLoaded(final com.yandex.mobile.ads.nativeads.NativeAd nativeAd) {
          MAIN.post(() -> { yandexNativeAd = nativeAd; renderYandexNativeCard(activity, nativeAd); });
        }
        @Override public void onAdFailedToLoad(AdRequestError error) {}
      });
      yandexNativeLoader.loadAd(new NativeAdRequestConfiguration.Builder(YANDEX_NATIVE_ID).build());
    } catch (Throwable ignored) {}
  }
  private static void renderYandexNativeCard(final Activity activity, final com.yandex.mobile.ads.nativeads.NativeAd nativeAd) {
    try {
      FrameLayout slot = ensureNativeSlot(activity);
      if (slot == null) return;
      slot.removeAllViews();
      com.yandex.mobile.ads.nativeads.NativeAdView adView = new com.yandex.mobile.ads.nativeads.NativeAdView(activity);
      LinearLayout card = new LinearLayout(activity);
      card.setOrientation(LinearLayout.VERTICAL);
      card.setPadding(dp(activity, 12), dp(activity, 10), dp(activity, 12), dp(activity, 10));
      GradientDrawable bg = new GradientDrawable();
      bg.setColor(Color.parseColor("#F8FAFC"));
      bg.setCornerRadius(dp(activity, 12));
      bg.setStroke(dp(activity, 1), Color.parseColor("#CBD5E1"));
      card.setBackground(bg);

      NativeAdAssets assets = nativeAd.getAdAssets();
      LinearLayout topRow = new LinearLayout(activity);
      topRow.setOrientation(LinearLayout.HORIZONTAL);
      topRow.setGravity(Gravity.CENTER_VERTICAL);
      TextView titleView = new TextView(activity);
      titleView.setText(assets.getTitle() != null ? assets.getTitle() : "Sponsored");
      titleView.setTextSize(13f);
      titleView.setTextColor(Color.parseColor("#0F172A"));
      titleView.setTypeface(null, Typeface.BOLD);

      TextView closeBtn = new TextView(activity);
      closeBtn.setText("✕");
      closeBtn.setTextSize(14f);
      closeBtn.setTextColor(Color.parseColor("#64748B"));
      closeBtn.setPadding(dp(activity, 6), 0, dp(activity, 6), 0);
      closeBtn.setOnClickListener(v -> hideNative(activity));

      topRow.addView(titleView, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
      topRow.addView(closeBtn);
      card.addView(topRow);

      TextView bodyView = new TextView(activity);
      if (assets.getBody() != null) {
        bodyView.setText(assets.getBody());
        bodyView.setTextSize(12f);
        bodyView.setTextColor(Color.parseColor("#475569"));
        bodyView.setPadding(0, dp(activity, 4), 0, dp(activity, 6));
        card.addView(bodyView);
      }
      TextView ctaView = new TextView(activity);
      ctaView.setText(assets.getCallToAction() != null ? assets.getCallToAction() : "Open");
      ctaView.setTextColor(Color.WHITE);
      ctaView.setPadding(dp(activity, 14), dp(activity, 8), dp(activity, 14), dp(activity, 8));
      GradientDrawable ctaBg = new GradientDrawable();
      ctaBg.setColor(Color.parseColor("#059669"));
      ctaBg.setCornerRadius(dp(activity, 8));
      ctaView.setBackground(ctaBg);
      card.addView(ctaView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

      adView.addView(card);
      NativeAdViewBinder binder = new NativeAdViewBinder.Builder(adView)
        .setTitleView(titleView)
        .setBodyView(bodyView)
        .setCallToActionView(ctaView)
        .build();
      nativeAd.bindNativeAd(binder);
      slot.addView(adView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
      slot.setVisibility(View.VISIBLE);
    } catch (Throwable ignored) {}
  }`
    : '';

  return `package ${pkg};

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
${admobImports}
${yandexImports}

public final class AppBuilderAdsManager {
  public interface RewardListener { void onEarned(String rewardType, int amount); }

  private static final boolean ADS_ENABLED = true;
  private static final boolean TEST_MODE = ${eff.testMode ? 'true' : 'false'};
  private static final String PRIMARY_NETWORK = "${escapeJava(eff.primaryNetwork)}";

  private static final boolean ADMOB_ENABLED = ${useAdmob ? 'true' : 'false'};
  private static final String ADMOB_BANNER_ID = "${escapeJava(eff.admob.units.banner)}";
  private static final String ADMOB_INTERSTITIAL_ID = "${escapeJava(eff.admob.units.interstitial)}";
  private static final String ADMOB_REWARDED_ID = "${escapeJava(eff.admob.units.rewarded)}";
  private static final String ADMOB_NATIVE_ID = "${escapeJava(eff.admob.units.native)}";
  private static final String ADMOB_APP_OPEN_ID = "${escapeJava(eff.admob.units.appOpen)}";

  private static final boolean YANDEX_ENABLED = ${useYandex ? 'true' : 'false'};
  private static final String YANDEX_BANNER_ID = "${escapeJava(eff.yandex.units.banner)}";
  private static final String YANDEX_INTERSTITIAL_ID = "${escapeJava(eff.yandex.units.interstitial)}";
  private static final String YANDEX_REWARDED_ID = "${escapeJava(eff.yandex.units.rewarded)}";
  private static final String YANDEX_NATIVE_ID = "${escapeJava(eff.yandex.units.native)}";
  private static final String YANDEX_APP_OPEN_ID = "${escapeJava(eff.yandex.units.appOpen)}";

  private static final boolean FMT_BANNER = ${eff.formats.banner ? 'true' : 'false'};
  private static final boolean FMT_INTERSTITIAL = ${eff.formats.interstitial ? 'true' : 'false'};
  private static final boolean FMT_REWARDED = ${eff.formats.rewarded ? 'true' : 'false'};
  private static final boolean FMT_NATIVE = ${eff.formats.native ? 'true' : 'false'};
  private static final boolean FMT_APP_OPEN = ${eff.formats.appOpen ? 'true' : 'false'};

  private static final String BANNER_POSITION = "${escapeJava(eff.placements.bannerPosition)}";
  private static final boolean AUTO_SHOW_BANNER = ${eff.placements.autoShowBanner ? 'true' : 'false'};
  private static final boolean AUTO_SHOW_APP_OPEN = ${eff.placements.autoShowAppOpenOnLaunch ? 'true' : 'false'};
  private static final boolean AUTO_SHOW_NATIVE = ${eff.placements.autoShowNativeCard ? 'true' : 'false'};
  private static final int INTERSTITIAL_EVERY_PAGES = ${eff.placements.interstitialEveryPages};
  private static final long INTERSTITIAL_COOLDOWN_MS = ${eff.placements.interstitialCooldownSec * 1000}L;

  private static final Handler MAIN = new Handler(Looper.getMainLooper());
  private static final String BANNER_SLOT_TAG = "ab_ads_banner_slot";
  private static final String NATIVE_SLOT_TAG = "ab_ads_native_slot";
  private static volatile boolean appOpenShownOnce = false;
  private static volatile long lastInterstitialShownMs = 0L;
  private static volatile int pageTransitionCounter = 0;
  private static volatile WebView attachedWebView = null;
${admobFields}
${yandexFields}

  private AppBuilderAdsManager() {}
  public static boolean isEnabled() { return ADS_ENABLED; }
  public static boolean isTestMode() { return TEST_MODE; }
  public static void attachWebView(WebView webView) { attachedWebView = webView; }

  public static void init(final Activity activity) {
    if (activity == null || !ADS_ENABLED) return;
    MAIN.post(() -> {
${initBodyAdmob}
${initBodyYandex}
    });
  }

  public static void onPageNavigated(final Activity activity) {
    if (activity == null || !FMT_INTERSTITIAL || INTERSTITIAL_EVERY_PAGES <= 0) return;
    pageTransitionCounter++;
    if (pageTransitionCounter >= INTERSTITIAL_EVERY_PAGES) {
      long now = System.currentTimeMillis();
      if (now - lastInterstitialShownMs >= INTERSTITIAL_COOLDOWN_MS) {
        pageTransitionCounter = 0;
        showInterstitial(activity);
      }
    }
  }

  public static void showBanner(final Activity activity) {
    if (activity == null || !FMT_BANNER) return;
    MAIN.post(() -> {
      String net = pickNetworkFor("banner");
      ${useAdmob ? 'if ("admob".equals(net)) { attachAdmobBanner(activity); return; }' : ''}
      ${useYandex ? 'if ("yandex".equals(net)) { attachYandexBanner(activity); return; }' : ''}
    });
  }

  public static void hideBanner(final Activity activity) {
    if (activity == null) return;
    MAIN.post(() -> {
      try { View slot = activity.getWindow().getDecorView().findViewWithTag(BANNER_SLOT_TAG); if (slot != null) slot.setVisibility(View.GONE); } catch (Throwable ignored) {}
    });
  }

  public static boolean showInterstitial(final Activity activity) {
    if (activity == null || !FMT_INTERSTITIAL) return false;
    long now = System.currentTimeMillis();
    if (now - lastInterstitialShownMs < INTERSTITIAL_COOLDOWN_MS && lastInterstitialShownMs > 0L) return false;
    String net = pickNetworkFor("interstitial");
    ${useAdmob ? 'if ("admob".equals(net) && tryShowAdmobInterstitial(activity)) return true;' : ''}
    ${useYandex ? 'if ("yandex".equals(net) && tryShowYandexInterstitial(activity)) return true;' : ''}
    ${useAdmob ? 'if (tryShowAdmobInterstitial(activity)) return true;' : ''}
    ${useYandex ? 'if (tryShowYandexInterstitial(activity)) return true;' : ''}
    return false;
  }

  public static boolean showRewarded(final Activity activity, final RewardListener listener) {
    if (activity == null || !FMT_REWARDED) return false;
    String net = pickNetworkFor("rewarded");
    ${useAdmob ? 'if ("admob".equals(net) && tryShowAdmobRewarded(activity, listener)) return true;' : ''}
    ${useYandex ? 'if ("yandex".equals(net) && tryShowYandexRewarded(activity, listener)) return true;' : ''}
    ${useAdmob ? 'if (tryShowAdmobRewarded(activity, listener)) return true;' : ''}
    ${useYandex ? 'if (tryShowYandexRewarded(activity, listener)) return true;' : ''}
    return false;
  }

  public static boolean showAppOpen(final Activity activity) {
    if (activity == null || !FMT_APP_OPEN) return false;
    String net = pickNetworkFor("appOpen");
    ${useAdmob ? 'if ("admob".equals(net) && tryShowAdmobAppOpen(activity)) return true;' : ''}
    ${useYandex ? 'if ("yandex".equals(net) && tryShowYandexAppOpen(activity)) return true;' : ''}
    ${useAdmob ? 'if (tryShowAdmobAppOpen(activity)) return true;' : ''}
    ${useYandex ? 'if (tryShowYandexAppOpen(activity)) return true;' : ''}
    return false;
  }

  public static void showNative(final Activity activity) {
    if (activity == null || !FMT_NATIVE) return;
    MAIN.post(() -> {
      String net = pickNetworkFor("native");
      ${useAdmob ? 'if ("admob".equals(net)) { loadAdmobNativeCard(activity); return; }' : ''}
      ${useYandex ? 'if ("yandex".equals(net)) { loadYandexNativeCard(activity); return; }' : ''}
    });
  }

  public static void hideNative(final Activity activity) {
    if (activity == null) return;
    MAIN.post(() -> {
      try { View slot = activity.getWindow().getDecorView().findViewWithTag(NATIVE_SLOT_TAG); if (slot != null) slot.setVisibility(View.GONE); } catch (Throwable ignored) {}
    });
  }

  public static void onDestroy(Activity activity) {
    ${useAdmob ? 'try { if (admobBannerView != null) { admobBannerView.destroy(); admobBannerView = null; } } catch (Throwable ignored) {}' : ''}
    ${useAdmob ? 'try { if (admobNativeAd != null) { admobNativeAd.destroy(); admobNativeAd = null; } } catch (Throwable ignored) {}' : ''}
    ${useYandex ? 'try { if (yandexBannerView != null) { yandexBannerView.destroy(); yandexBannerView = null; } } catch (Throwable ignored) {}' : ''}
  }

  private static void notifyWebReward(final Activity activity, final String type, final int amount) {
    final WebView wv = attachedWebView;
    if (wv == null) return;
    final String safeType = type == null ? "reward" : type.replace("'", "");
    MAIN.post(() -> {
      try { wv.evaluateJavascript("if(typeof window.__abOnAdReward==='function'){window.__abOnAdReward({type:'" + safeType + "',amount:" + amount + "});}", null); } catch (Throwable ignored) {}
    });
  }

  private static FrameLayout ensureBannerSlot(final Activity activity) {
    try {
      ViewGroup content = activity.findViewById(android.R.id.content);
      if (content == null) return null;
      View existing = content.findViewWithTag(BANNER_SLOT_TAG);
      if (existing instanceof FrameLayout) return (FrameLayout) existing;
      if (content.getChildCount() > 0 && !(content.getChildAt(0).getTag() instanceof String && "ab_ads_host".equals(content.getChildAt(0).getTag()))) {
        View appRoot = content.getChildAt(0);
        content.removeView(appRoot);
        LinearLayout host = new LinearLayout(activity);
        host.setTag("ab_ads_host");
        host.setOrientation(LinearLayout.VERTICAL);
        FrameLayout bannerSlot = new FrameLayout(activity);
        bannerSlot.setTag(BANNER_SLOT_TAG);
        bannerSlot.setVisibility(View.GONE);
        bannerSlot.setBackgroundColor(Color.TRANSPARENT);
        LinearLayout.LayoutParams appLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);
        LinearLayout.LayoutParams bannerLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        if ("top".equals(BANNER_POSITION)) { host.addView(bannerSlot, bannerLp); host.addView(appRoot, appLp); }
        else { host.addView(appRoot, appLp); host.addView(bannerSlot, bannerLp); }
        content.addView(host, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        return bannerSlot;
      }
    } catch (Throwable ignored) {}
    return null;
  }

  private static FrameLayout ensureNativeSlot(final Activity activity) {
    try {
      ViewGroup content = activity.findViewById(android.R.id.content);
      if (content == null) return null;
      View existing = content.findViewWithTag(NATIVE_SLOT_TAG);
      if (existing instanceof FrameLayout) return (FrameLayout) existing;
      FrameLayout slot = new FrameLayout(activity);
      slot.setTag(NATIVE_SLOT_TAG);
      slot.setVisibility(View.GONE);
      FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
      int m = dp(activity, 12);
      lp.setMargins(m, m, m, dp(activity, 64));
      content.addView(slot, lp);
      return slot;
    } catch (Throwable ignored) {}
    return null;
  }

  private static int dp(Activity activity, float val) {
    return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, val, activity.getResources().getDisplayMetrics()));
  }

  private static String pickNetworkFor(String format) {
    if ("admob".equals(PRIMARY_NETWORK) && hasUnit("admob", format)) return "admob";
    if ("yandex".equals(PRIMARY_NETWORK) && hasUnit("yandex", format)) return "yandex";
    if (hasUnit("admob", format)) return "admob";
    if (hasUnit("yandex", format)) return "yandex";
    return "";
  }

  private static boolean hasUnit(String network, String format) {
    if ("admob".equals(network)) {
      if (!ADMOB_ENABLED) return false;
      if ("banner".equals(format)) return !ADMOB_BANNER_ID.isEmpty();
      if ("interstitial".equals(format)) return !ADMOB_INTERSTITIAL_ID.isEmpty();
      if ("rewarded".equals(format)) return !ADMOB_REWARDED_ID.isEmpty();
      if ("native".equals(format)) return !ADMOB_NATIVE_ID.isEmpty();
      if ("appOpen".equals(format)) return !ADMOB_APP_OPEN_ID.isEmpty();
    }
    if ("yandex".equals(network)) {
      if (!YANDEX_ENABLED) return false;
      if ("banner".equals(format)) return !YANDEX_BANNER_ID.isEmpty();
      if ("interstitial".equals(format)) return !YANDEX_INTERSTITIAL_ID.isEmpty();
      if ("rewarded".equals(format)) return !YANDEX_REWARDED_ID.isEmpty();
      if ("native".equals(format)) return !YANDEX_NATIVE_ID.isEmpty();
      if ("appOpen".equals(format)) return !YANDEX_APP_OPEN_ID.isEmpty();
    }
    return false;
  }

${admobBannerMethod}
${yandexBannerMethod}
${admobInterstitialMethods}
${yandexInterstitialMethods}
${admobRewardedMethods}
${yandexRewardedMethods}
${admobAppOpenMethods}
${yandexAppOpenMethods}
${admobNativeMethod}
${yandexNativeMethod}

  public static final class AdsJsBridge {
    private final Activity activity;
    public AdsJsBridge(Activity activity) { this.activity = activity; }
    @JavascriptInterface public boolean isEnabled() { return AppBuilderAdsManager.isEnabled(); }
    @JavascriptInterface public boolean isTestMode() { return AppBuilderAdsManager.isTestMode(); }
    @JavascriptInterface public void showBanner() { AppBuilderAdsManager.showBanner(activity); }
    @JavascriptInterface public void hideBanner() { AppBuilderAdsManager.hideBanner(activity); }
    @JavascriptInterface public void showInterstitial() { MAIN.post(() -> AppBuilderAdsManager.showInterstitial(activity)); }
    @JavascriptInterface public void showRewarded() { MAIN.post(() -> AppBuilderAdsManager.showRewarded(activity, null)); }
    @JavascriptInterface public void showNative() { AppBuilderAdsManager.showNative(activity); }
    @JavascriptInterface public void hideNative() { AppBuilderAdsManager.hideNative(activity); }
    @JavascriptInterface public void showAppOpen() { MAIN.post(() -> AppBuilderAdsManager.showAppOpen(activity)); }
  }
}
`;
}

export function writeMonetizationAndroidFiles(params: {
  androidRoot: string;
  packageName: string;
  config: AppMonetizationConfig | null | undefined;
}): { injected: boolean; activeNetworks: string[]; testMode: boolean } {
  const eff = getEffectiveMonetizationConfig(params.config);
  if (!eff || !params.config) {
    return { injected: false, activeNetworks: [], testMode: false };
  }

  const pkgPath = params.packageName.replace(/\./g, '/');
  const pkgDir = path.join(params.androidRoot, 'app', 'src', 'main', 'java', pkgPath);
  fs.mkdirSync(pkgDir, { recursive: true });

  const javaSource = buildAdsManagerJavaSource({ packageName: params.packageName, config: params.config });
  if (!javaSource) return { injected: false, activeNetworks: [], testMode: false };
  fs.writeFileSync(path.join(pkgDir, 'AppBuilderAdsManager.java'), javaSource, 'utf8');

  return { injected: true, activeNetworks: eff.activeNetworks, testMode: eff.testMode };
}

export function injectFlutterAdsChannel(
  androidRoot: string,
  packageName: string,
  config: AppMonetizationConfig | null | undefined,
): boolean {
  if (!hasActiveMonetization(config)) return false;
  const pkgPath = packageName.replace(/\./g, '/');
  const ktPath = path.join(androidRoot, 'app', 'src', 'main', 'kotlin', pkgPath, 'MainActivity.kt');
  if (!fs.existsSync(ktPath)) return false;

  let code = fs.readFileSync(ktPath, 'utf8');
  if (code.includes('com.appbuilder/ads')) return true;

  if (!code.includes('import io.flutter.embedding.engine.FlutterEngine')) {
    code = code.replace(
      /package\s+[^\n]+\n/,
      `$&\nimport io.flutter.embedding.engine.FlutterEngine\nimport io.flutter.plugin.common.MethodChannel\n`,
    );
  }

  const channelBlock = `
  override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
    super.configureFlutterEngine(flutterEngine)
    AppBuilderAdsManager.init(this)
    MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "com.appbuilder/ads").setMethodCallHandler { call, result ->
      when (call.method) {
        "isEnabled" -> result.success(AppBuilderAdsManager.isEnabled())
        "showBanner" -> { AppBuilderAdsManager.showBanner(this); result.success(true) }
        "hideBanner" -> { AppBuilderAdsManager.hideBanner(this); result.success(true) }
        "showInterstitial" -> result.success(AppBuilderAdsManager.showInterstitial(this))
        "showRewarded" -> result.success(AppBuilderAdsManager.showRewarded(this, null))
        "showNative" -> { AppBuilderAdsManager.showNative(this); result.success(true) }
        "hideNative" -> { AppBuilderAdsManager.hideNative(this); result.success(true) }
        "showAppOpen" -> result.success(AppBuilderAdsManager.showAppOpen(this))
        else -> result.notImplemented()
      }
    }
  }
`;

  if (/override\s+fun\s+configureFlutterEngine/.test(code)) {
    code = code.replace(
      /(super\.configureFlutterEngine\([^)]*\))/,
      `$1\n    AppBuilderAdsManager.init(this)\n    MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "com.appbuilder/ads").setMethodCallHandler { call, result ->\n      when (call.method) {\n        "isEnabled" -> result.success(AppBuilderAdsManager.isEnabled())\n        "showBanner" -> { AppBuilderAdsManager.showBanner(this); result.success(true) }\n        "hideBanner" -> { AppBuilderAdsManager.hideBanner(this); result.success(true) }\n        "showInterstitial" -> result.success(AppBuilderAdsManager.showInterstitial(this))\n        "showRewarded" -> result.success(AppBuilderAdsManager.showRewarded(this, null))\n        "showNative" -> { AppBuilderAdsManager.showNative(this); result.success(true) }\n        "hideNative" -> { AppBuilderAdsManager.hideNative(this); result.success(true) }\n        "showAppOpen" -> result.success(AppBuilderAdsManager.showAppOpen(this))\n        else -> result.notImplemented()\n      }\n    }`,
    );
  } else if (/class\s+MainActivity\s*:\s*FlutterActivity\(\)\s*$/.test(code.trim())) {
    code = code.replace(/class\s+MainActivity\s*:\s*FlutterActivity\(\)/, `class MainActivity : FlutterActivity() {\n${channelBlock}}`);
  } else {
    const lastBrace = code.lastIndexOf('}');
    if (lastBrace !== -1) code = code.slice(0, lastBrace) + channelBlock + code.slice(lastBrace);
  }

  fs.writeFileSync(ktPath, code, 'utf8');
  return true;
}
