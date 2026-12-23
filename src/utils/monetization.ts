import type {
  AdFormatKey,
  AdNetworkId,
  AppMonetizationConfig,
} from '../types/app-builder.ts';

export const ADMOB_APP_ID_REGEX = /^ca-app-pub-\d{16}~\d{10}$/;
export const ADMOB_UNIT_ID_REGEX = /^ca-app-pub-\d{16}\/\d{10}$/;
export const YANDEX_APP_ID_REGEX = /^[A-Za-z0-9._-]{3,80}$/;
export const YANDEX_UNIT_ID_REGEX =
  /^(?:R-M-\d{4,16}-\d{1,6}|demo-(?:banner|interstitial|rewarded|native|appopen)-yandex)$/;

export const OFFICIAL_TEST_AD_IDS: Record<
  AdNetworkId,
  { appId: string; units: Record<AdFormatKey, string> }
> = {
  admob: {
    appId: 'ca-app-pub-3940256099942544~3347511713',
    units: {
      banner: 'ca-app-pub-3940256099942544/6300978111',
      interstitial: 'ca-app-pub-3940256099942544/1033173712',
      rewarded: 'ca-app-pub-3940256099942544/5224354917',
      native: 'ca-app-pub-3940256099942544/2247696110',
      appOpen: 'ca-app-pub-3940256099942544/9257395921',
    },
  },
  yandex: {
    appId: 'demo-app-yandex',
    units: {
      banner: 'demo-banner-yandex',
      interstitial: 'demo-interstitial-yandex',
      rewarded: 'demo-rewarded-yandex',
      native: 'demo-native-yandex',
      appOpen: 'demo-appopen-yandex',
    },
  },
};

export const ADMOB_GRADLE_DEPENDENCY = 'com.google.android.gms:play-services-ads:23.3.0';
export const YANDEX_GRADLE_DEPENDENCY = 'com.yandex.android:mobileads:7.5.0';

export const ADMOB_FLUTTER_DEPENDENCY = 'google_mobile_ads: ^5.1.0';
export const YANDEX_FLUTTER_DEPENDENCY = 'yandex_mobileads: ^7.5.0';

export const DEFAULT_MONETIZATION_CONFIG: AppMonetizationConfig = {
  enabled: false,
  testMode: true,
  primaryNetwork: 'admob',
  formats: {
    banner: true,
    interstitial: false,
    rewarded: false,
    native: false,
    appOpen: false,
  },
  networks: {
    admob: {
      enabled: true,
      appId: '',
      units: {
        banner: '',
        interstitial: '',
        rewarded: '',
        native: '',
        appOpen: '',
      },
    },
    yandex: {
      enabled: false,
      appId: '',
      units: {
        banner: '',
        interstitial: '',
        rewarded: '',
        native: '',
        appOpen: '',
      },
    },
  },
  placements: {
    bannerPosition: 'bottom',
    autoShowBanner: true,
    autoShowAppOpenOnLaunch: true,
    interstitialEveryPages: 3,
    interstitialCooldownSec: 60,
    autoShowNativeCard: false,
    rewardedLabelAr: 'شاهد إعلاناً للحصول على مكافأة',
    rewardedLabelEn: 'Watch ad to earn reward',
  },
};

export function createDefaultMonetizationConfig(): AppMonetizationConfig {
  return {
    ...DEFAULT_MONETIZATION_CONFIG,
    formats: { ...DEFAULT_MONETIZATION_CONFIG.formats },
    networks: {
      admob: {
        ...DEFAULT_MONETIZATION_CONFIG.networks.admob,
        units: { ...DEFAULT_MONETIZATION_CONFIG.networks.admob.units },
      },
      yandex: {
        ...DEFAULT_MONETIZATION_CONFIG.networks.yandex,
        units: { ...DEFAULT_MONETIZATION_CONFIG.networks.yandex.units },
      },
    },
    placements: { ...DEFAULT_MONETIZATION_CONFIG.placements },
  };
}

export function isValidAdMobAppId(val: string | undefined | null): boolean {
  return ADMOB_APP_ID_REGEX.test(String(val || '').trim());
}

export function isValidAdMobUnitId(val: string | undefined | null): boolean {
  return ADMOB_UNIT_ID_REGEX.test(String(val || '').trim());
}

export function isValidYandexUnitId(val: string | undefined | null): boolean {
  return YANDEX_UNIT_ID_REGEX.test(String(val || '').trim());
}

export function isValidYandexAppId(val: string | undefined | null): boolean {
  const s = String(val || '').trim();
  if (!s) return true;
  return YANDEX_APP_ID_REGEX.test(s);
}

function sanitizeId(raw: unknown, maxLen = 80): string {
  return typeof raw === 'string'
    ? raw.trim().replace(/["'<>\\\r\n]/g, '').slice(0, maxLen)
    : '';
}

function sanitizeLabel(raw: unknown, fallback: string, maxLen = 80): string {
  if (typeof raw !== 'string') return fallback;
  const clean = raw.trim().replace(/[\r\n<>]/g, '').slice(0, maxLen);
  return clean || fallback;
}

export function normalizeMonetizationConfig(
  raw: Partial<AppMonetizationConfig> | null | undefined,
): AppMonetizationConfig {
  const base = createDefaultMonetizationConfig();
  if (!raw || typeof raw !== 'object') return base;

  const rawFormats = raw.formats && typeof raw.formats === 'object' ? raw.formats : undefined;
  const rawNetworks = raw.networks && typeof raw.networks === 'object' ? raw.networks : undefined;
  const rawAdmob = rawNetworks?.admob && typeof rawNetworks.admob === 'object' ? rawNetworks.admob : undefined;
  const rawYandex = rawNetworks?.yandex && typeof rawNetworks.yandex === 'object' ? rawNetworks.yandex : undefined;
  const rawPlace = raw.placements && typeof raw.placements === 'object' ? raw.placements : undefined;

  const primaryNetwork: AdNetworkId = raw.primaryNetwork === 'yandex' ? 'yandex' : 'admob';
  const rawEvery = Number(rawPlace?.interstitialEveryPages);
  const rawCooldown = Number(rawPlace?.interstitialCooldownSec);

  return {
    enabled: Boolean(raw.enabled),
    testMode: raw.testMode !== false,
    primaryNetwork,
    formats: {
      banner: rawFormats ? Boolean(rawFormats.banner) : base.formats.banner,
      interstitial: rawFormats ? Boolean(rawFormats.interstitial) : base.formats.interstitial,
      rewarded: rawFormats ? Boolean(rawFormats.rewarded) : base.formats.rewarded,
      native: rawFormats ? Boolean(rawFormats.native) : base.formats.native,
      appOpen: rawFormats ? Boolean(rawFormats.appOpen) : base.formats.appOpen,
    },
    networks: {
      admob: {
        enabled: rawAdmob ? Boolean(rawAdmob.enabled) : base.networks.admob.enabled,
        appId: sanitizeId(rawAdmob?.appId, 60),
        units: {
          banner: sanitizeId(rawAdmob?.units?.banner, 60),
          interstitial: sanitizeId(rawAdmob?.units?.interstitial, 60),
          rewarded: sanitizeId(rawAdmob?.units?.rewarded, 60),
          native: sanitizeId(rawAdmob?.units?.native, 60),
          appOpen: sanitizeId(rawAdmob?.units?.appOpen, 60),
        },
      },
      yandex: {
        enabled: rawYandex ? Boolean(rawYandex.enabled) : base.networks.yandex.enabled,
        appId: sanitizeId(rawYandex?.appId, 80),
        units: {
          banner: sanitizeId(rawYandex?.units?.banner, 80),
          interstitial: sanitizeId(rawYandex?.units?.interstitial, 80),
          rewarded: sanitizeId(rawYandex?.units?.rewarded, 80),
          native: sanitizeId(rawYandex?.units?.native, 80),
          appOpen: sanitizeId(rawYandex?.units?.appOpen, 80),
        },
      },
    },
    placements: {
      bannerPosition: rawPlace?.bannerPosition === 'top' ? 'top' : 'bottom',
      autoShowBanner: rawPlace?.autoShowBanner !== false,
      autoShowAppOpenOnLaunch: rawPlace?.autoShowAppOpenOnLaunch !== false,
      interstitialEveryPages: Number.isFinite(rawEvery)
        ? Math.min(30, Math.max(0, Math.floor(rawEvery)))
        : base.placements.interstitialEveryPages,
      interstitialCooldownSec: Number.isFinite(rawCooldown)
        ? Math.min(600, Math.max(15, Math.floor(rawCooldown)))
        : base.placements.interstitialCooldownSec,
      autoShowNativeCard: Boolean(rawPlace?.autoShowNativeCard),
      rewardedLabelAr: sanitizeLabel(rawPlace?.rewardedLabelAr, base.placements.rewardedLabelAr),
      rewardedLabelEn: sanitizeLabel(rawPlace?.rewardedLabelEn, base.placements.rewardedLabelEn),
    },
  };
}

export interface EffectiveMonetizationConfig {
  testMode: boolean;
  primaryNetwork: AdNetworkId;
  activeNetworks: AdNetworkId[];
  admob: { enabled: boolean; appId: string; units: Record<AdFormatKey, string> };
  yandex: { enabled: boolean; appId: string; units: Record<AdFormatKey, string> };
  formats: Record<AdFormatKey, boolean>;
  placements: AppMonetizationConfig['placements'];
}

const AD_FORMAT_KEYS: AdFormatKey[] = ['banner', 'interstitial', 'rewarded', 'native', 'appOpen'];

export function getEffectiveMonetizationConfig(
  raw: AppMonetizationConfig | null | undefined,
): EffectiveMonetizationConfig | null {
  if (!raw || !raw.enabled) return null;
  const cfg = normalizeMonetizationConfig(raw);
  if (!AD_FORMAT_KEYS.some((k) => cfg.formats[k])) return null;

  const admobUnits: Record<AdFormatKey, string> = { banner: '', interstitial: '', rewarded: '', native: '', appOpen: '' };
  let admobActive = false;
  let admobAppId = '';
  if (cfg.networks.admob.enabled) {
    if (cfg.testMode) {
      admobAppId = OFFICIAL_TEST_AD_IDS.admob.appId;
      for (const fmt of AD_FORMAT_KEYS) {
        if (cfg.formats[fmt]) admobUnits[fmt] = OFFICIAL_TEST_AD_IDS.admob.units[fmt];
      }
      admobActive = AD_FORMAT_KEYS.some((fmt) => Boolean(admobUnits[fmt]));
    } else if (isValidAdMobAppId(cfg.networks.admob.appId)) {
      admobAppId = cfg.networks.admob.appId;
      for (const fmt of AD_FORMAT_KEYS) {
        if (cfg.formats[fmt] && isValidAdMobUnitId(cfg.networks.admob.units[fmt])) {
          admobUnits[fmt] = cfg.networks.admob.units[fmt];
        }
      }
      admobActive = AD_FORMAT_KEYS.some((fmt) => Boolean(admobUnits[fmt]));
    }
  }

  const yandexUnits: Record<AdFormatKey, string> = { banner: '', interstitial: '', rewarded: '', native: '', appOpen: '' };
  let yandexActive = false;
  let yandexAppId = '';
  if (cfg.networks.yandex.enabled) {
    if (cfg.testMode) {
      yandexAppId = OFFICIAL_TEST_AD_IDS.yandex.appId;
      for (const fmt of AD_FORMAT_KEYS) {
        if (cfg.formats[fmt]) yandexUnits[fmt] = OFFICIAL_TEST_AD_IDS.yandex.units[fmt];
      }
      yandexActive = AD_FORMAT_KEYS.some((fmt) => Boolean(yandexUnits[fmt]));
    } else {
      yandexAppId = isValidYandexAppId(cfg.networks.yandex.appId) ? cfg.networks.yandex.appId : '';
      for (const fmt of AD_FORMAT_KEYS) {
        if (cfg.formats[fmt] && isValidYandexUnitId(cfg.networks.yandex.units[fmt])) {
          yandexUnits[fmt] = cfg.networks.yandex.units[fmt];
        }
      }
      yandexActive = AD_FORMAT_KEYS.some((fmt) => Boolean(yandexUnits[fmt]));
    }
  }

  const activeNetworks: AdNetworkId[] = [];
  if (admobActive) activeNetworks.push('admob');
  if (yandexActive) activeNetworks.push('yandex');
  if (activeNetworks.length === 0) return null;

  const primaryNetwork: AdNetworkId = activeNetworks.includes(cfg.primaryNetwork)
    ? cfg.primaryNetwork
    : activeNetworks[0];

  const resolvedFormats: Record<AdFormatKey, boolean> = {
    banner: Boolean(cfg.formats.banner && (admobUnits.banner || yandexUnits.banner)),
    interstitial: Boolean(cfg.formats.interstitial && (admobUnits.interstitial || yandexUnits.interstitial)),
    rewarded: Boolean(cfg.formats.rewarded && (admobUnits.rewarded || yandexUnits.rewarded)),
    native: Boolean(cfg.formats.native && (admobUnits.native || yandexUnits.native)),
    appOpen: Boolean(cfg.formats.appOpen && (admobUnits.appOpen || yandexUnits.appOpen)),
  };

  return {
    testMode: cfg.testMode,
    primaryNetwork,
    activeNetworks,
    admob: { enabled: admobActive, appId: admobAppId, units: admobUnits },
    yandex: { enabled: yandexActive, appId: yandexAppId, units: yandexUnits },
    formats: resolvedFormats,
    placements: cfg.placements,
  };
}

export function hasActiveMonetization(raw: AppMonetizationConfig | null | undefined): boolean {
  return getEffectiveMonetizationConfig(raw) !== null;
}

export interface MonetizationValidationIssue {
  field: string;
  messageAr: string;
  messageEn: string;
}

export function validateMonetizationConfig(
  raw: AppMonetizationConfig | null | undefined,
): MonetizationValidationIssue[] {
  const issues: MonetizationValidationIssue[] = [];
  if (!raw || !raw.enabled) return issues;

  const cfg = normalizeMonetizationConfig(raw);
  if (!cfg.networks.admob.enabled && !cfg.networks.yandex.enabled) {
    issues.push({
      field: 'networks',
      messageAr: 'يجب تفعيل شبكة إعلانات واحدة على الأقل (AdMob أو Yandex).',
      messageEn: 'Enable at least one ad network (AdMob or Yandex).',
    });
    return issues;
  }

  if (!AD_FORMAT_KEYS.some((k) => cfg.formats[k])) {
    issues.push({
      field: 'formats',
      messageAr: 'يجب تفعيل نوع إعلان واحد على الأقل.',
      messageEn: 'Enable at least one ad format.',
    });
    return issues;
  }

  if (cfg.testMode) return issues;

  if (cfg.networks.admob.enabled) {
    if (!isValidAdMobAppId(cfg.networks.admob.appId)) {
      issues.push({
        field: 'admob.appId',
        messageAr: 'معرف تطبيق Google AdMob غير صالح (الصيغة: ca-app-pub-16رقماً~10أرقام).',
        messageEn: 'Invalid AdMob App ID (format: ca-app-pub-XXXXXXXXXXXXXXXX~XXXXXXXXXX).',
      });
    }
    let hasValidAdmobUnit = false;
    for (const fmt of AD_FORMAT_KEYS) {
      if (!cfg.formats[fmt]) continue;
      const val = cfg.networks.admob.units[fmt];
      if (!val) continue;
      if (!isValidAdMobUnitId(val)) {
        issues.push({
          field: `admob.units.${fmt}`,
          messageAr: `معرف وحدة AdMob (${fmt}) غير صالح (الصيغة: ca-app-pub-16رقماً/10أرقام).`,
          messageEn: `Invalid AdMob ${fmt} Ad Unit ID (format: ca-app-pub-XXXXXXXXXXXXXXXX/XXXXXXXXXX).`,
        });
      } else {
        hasValidAdmobUnit = true;
      }
    }
    if (!hasValidAdmobUnit) {
      issues.push({
        field: 'admob.units',
        messageAr: 'أدخل معرف وحدة إعلان AdMob واحداً صالحاً على الأقل للأنواع المفعّلة أو فعّل الوضع التجريبي.',
        messageEn: 'Enter at least one valid AdMob Ad Unit ID for enabled formats or turn on Test Mode.',
      });
    }
  }

  if (cfg.networks.yandex.enabled) {
    if (!isValidYandexAppId(cfg.networks.yandex.appId)) {
      issues.push({
        field: 'yandex.appId',
        messageAr: 'معرف تطبيق Yandex غير صالح.',
        messageEn: 'Invalid Yandex App ID format.',
      });
    }
    let hasValidYandexUnit = false;
    for (const fmt of AD_FORMAT_KEYS) {
      if (!cfg.formats[fmt]) continue;
      const val = cfg.networks.yandex.units[fmt];
      if (!val) continue;
      if (!isValidYandexUnitId(val)) {
        issues.push({
          field: `yandex.units.${fmt}`,
          messageAr: `معرف وحدة Yandex (${fmt}) غير صالح (مثال: R-M-123456-1 أو demo-banner-yandex).`,
          messageEn: `Invalid Yandex ${fmt} Ad Unit ID (example: R-M-123456-1 or demo-banner-yandex).`,
        });
      } else {
        hasValidYandexUnit = true;
      }
    }
    if (!hasValidYandexUnit) {
      issues.push({
        field: 'yandex.units',
        messageAr: 'أدخل معرف وحدة إعلان Yandex واحداً صالحاً على الأقل للأنواع المفعّلة أو فعّل الوضع التجريبي.',
        messageEn: 'Enter at least one valid Yandex Ad Unit ID for enabled formats or turn on Test Mode.',
      });
    }
  }

  return issues;
}
