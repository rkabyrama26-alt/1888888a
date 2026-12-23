export type LanguageCode = 'ar' | 'en';

export type ProjectStack = 'java' | 'kotlin' | 'flutter' | 'web';

export type BuildFormat = 'apk' | 'aab' | 'source';
export type BuildMode = 'debug' | 'release';

export interface ProjectFile {
  path: string;
  content: string;
}

export interface ProjectSigningConfig {
  hasCustomKeystore: boolean;
  keystoreFileName?: string;
  keystoreAlias?: string;
  storePasswordEnc?: string;
  keyPasswordEnc?: string;
  dnCommonName?: string;
  sha256Fingerprint?: string;
  updatedAt?: string;
}

export type StatusBarMode = 'default' | 'transparent' | 'hidden';
export type OrientationMode = 'portrait' | 'landscape' | 'auto';
export type VideoScaleMode = 'fit' | 'fill';
export type SplashFrequency = 'always' | 'once';
export type LinkOpenMode = 'in_app' | 'external' | 'ask';
export type PreviewDeviceModel = 'iphone' | 'galaxy-s25';

export interface RemoteIconHistoryEntry {
  version: number;
  url: string;
  thumbUrl?: string;
  label?: string;
  updatedAt: string;
}

export type PrayerCalcMethod =
  | 'umm_al_qura'
  | 'mwl'
  | 'egypt'
  | 'karachi'
  | 'isna'
  | 'dubai';

export type PrayerAsrSchool = 'shafi' | 'hanafi';

export type PrayerSoundMode = 'adhan' | 'notification' | 'silent';

export type PrayerSoundId =
  | 'adhan_makkah'
  | 'adhan_madinah'
  | 'adhan_soft'
  | 'notif_tone'
  | 'default';

export type PrayerKey = 'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha';

export interface SmartPrayerConfig {
  enabled: boolean;
  locationMode: 'city' | 'gps';
  cityId: string;
  cityNameAr: string;
  cityNameEn: string;
  latitude: number;
  longitude: number;
  timezoneOffsetMinutes: number;
  calcMethod: PrayerCalcMethod;
  asrSchool: PrayerAsrSchool;
  soundMode: PrayerSoundMode;
  soundId: PrayerSoundId;
  adhanEnabledByPrayer: Record<PrayerKey, boolean>;
  notificationsEnabledByPrayer: Record<PrayerKey, boolean>;
  requireUserConsent: boolean;
  autoRefreshOnDateOrLocation: boolean;
  showInAppScheduleButton: boolean;
}

export interface SmartScheduledNotificationItem {
  id: string;
  title: string;
  body: string;
  timeHHMM: string;
  repeatDaily: boolean;
  enabled: boolean;
}

export interface SmartReminderItem {
  id: string;
  title: string;
  body: string;
  timeHHMM: string;
  frequency: 'daily' | 'weekly';
  weekdays: number[]; // 1=Sun .. 7=Sat (Android Calendar.DAY_OF_WEEK)
  enabled: boolean;
}

export type SmartServiceId =
  | 'prayerTimes'
  | 'scheduledNotifications'
  | 'reminders'
  | 'exactAlarms'
  | 'appUpdateAlerts'
  | 'backgroundWorker';

export interface SmartServicesConfig {
  prayerTimes: SmartPrayerConfig;
  scheduledNotifications: {
    enabled: boolean;
    items: SmartScheduledNotificationItem[];
  };
  reminders: {
    enabled: boolean;
    items: SmartReminderItem[];
  };
  exactAlarms: {
    enabled: boolean;
    allowFallbackInexact: boolean;
  };
  appUpdateAlerts: {
    enabled: boolean;
    checkIntervalHours: number;
    showDialogInApp: boolean;
  };
  backgroundWorker: {
    enabled: boolean;
    intervalMinutes: number;
    requireNetwork: boolean;
  };
  permissionsByService?: Partial<Record<SmartServiceId, string[]>>;
}

export type AdNetworkId = 'admob' | 'yandex';

export type AdFormatKey = 'banner' | 'interstitial' | 'rewarded' | 'native' | 'appOpen';

export type BannerPosition = 'top' | 'bottom';

export interface AdFormatUnits {
  banner: string;
  interstitial: string;
  rewarded: string;
  native: string;
  appOpen: string;
}

export interface AdFormatToggles {
  banner: boolean;
  interstitial: boolean;
  rewarded: boolean;
  native: boolean;
  appOpen: boolean;
}

export interface AdNetworkConfig {
  enabled: boolean;
  appId: string; // Required for AdMob (ca-app-pub-xxxxxxxxxxxxxxxx~xxxxxxxxxx); optional for Yandex
  units: AdFormatUnits;
}

export interface AdPlacementConfig {
  bannerPosition: BannerPosition;
  autoShowBanner: boolean;
  autoShowAppOpenOnLaunch: boolean;
  interstitialEveryPages: number; // 0 = manual only, >=1 = every N page navigations
  interstitialCooldownSec: number; // minimum seconds between interstitials
  autoShowNativeCard: boolean;
  rewardedLabelAr: string;
  rewardedLabelEn: string;
}

export interface AppMonetizationConfig {
  enabled: boolean;
  testMode: boolean;
  primaryNetwork: AdNetworkId;
  formats: AdFormatToggles;
  networks: Record<AdNetworkId, AdNetworkConfig>;
  placements: AdPlacementConfig;
}

export interface IdeProjectMetadata {
  minSdk: number;
  targetSdk: number;
  compileSdk: number;
  permissions: string[];
  dependencies: string[];
  entryFile: string;
  appIcon?: string;
  appIconThumb?: string;
  originalAppIcon?: string;
  originalAppIconThumb?: string;
  remoteIconUrl?: string;
  remoteIconThumbUrl?: string;
  remoteIconVersion?: number;
  remoteIconUpdatedAt?: string;
  remoteIconHistory?: RemoteIconHistoryEntry[];
  fullscreen?: boolean;
  statusBarMode?: StatusBarMode;
  orientationMode?: OrientationMode;
  autoRotateOnVideo?: boolean;
  videoScaleMode?: VideoScaleMode;
  notificationPromptEnabled?: boolean;
  autoNotificationsEnabled?: boolean;
  hideScrollbar?: boolean;
  splashEnabled?: boolean;
  splashMediaUrl?: string;
  splashMediaType?: 'image' | 'video';
  splashDurationSec?: number;
  splashFrequency?: SplashFrequency;
  mediaControlsEnabled?: boolean;
  offlineModeEnabled?: boolean;
  screenshotProtectionEnabled?: boolean;
  screenshotProtectedPages?: string;
  fileSharingEnabled?: boolean;
  linkHandlingEnabled?: boolean;
  linkOpenMode?: LinkOpenMode;
  downloadManagerEnabled?: boolean;
  smartServices?: SmartServicesConfig;
  monetization?: AppMonetizationConfig;
  sourceWebsiteUrl?: string;
  websiteSecurityScanId?: string;
  websiteSecurityStatus?: 'approved' | 'warning' | 'suspended';
  websiteSecurityBlockReason?: string;
  websiteSecurityLastCheckedAt?: string;
  websiteOwnershipStatus?: string;
  otaVersion?: number;
  otaTimestampMs?: number;
  otaChangelog?: string;
  otaForceUpdate?: boolean;
  otaLastDeliveryLog?: {
    otaVersion: number;
    targetedDevices: number;
    skippedUpToDate: number;
    forceUpdate: boolean;
    changelog: string;
    identityChanged: boolean;
    sentAt: string;
  };
  identityVersion?: number;
  lastNotifiedVersionCode?: number;
  lastOtaPublishedAt?: string;
  serverBaseUrl?: string;
}

export interface AppPushNotification {
  id: number;
  projectId: number;
  userId: number;
  title: string;
  body: string;
  imageUrl?: string | null;
  notificationType?: 'general' | 'app_update';
  updateVersionCode?: number | null;
  isMandatory?: boolean;
  downloadUrl?: string | null;
  sentCount: number;
  createdAt: string;
}

export type AppAnalyticsEventType =
  | 'app_open'
  | 'interaction'
  | 'notification_permission_granted'
  | 'notification_permission_denied'
  | 'notification_received'
  | 'ota_applied'
  | 'video_landscape_enter'
  | 'version_update_prompted';

export interface AppAnalyticsSummary {
  projectId: number;
  totalInstalls: number;
  activeDevices24h: number;
  notificationsEnabledDevices: number;
  notificationOptInRate: number;
  totalOpens: number;
  totalInteractions: number;
  totalNotificationsSent: number;
  totalNotificationsDelivered: number;
  totalOtaUpdatesApplied: number;
  totalVideoRotations: number;
  totalUpdatePrompts?: number;
  previewEventsCount?: number;
  previewDevicesCount?: number;
  totalBuilds: number;
  recentNotifications: AppPushNotification[];
  recentEvents: Array<{
    id: number;
    deviceId: string;
    eventType: AppAnalyticsEventType;
    isPreview?: boolean;
    meta?: Record<string, unknown> | null;
    createdAt: string;
  }>;
  dailySeries: Array<{
    date: string;
    opens: number;
    interactions: number;
  }>;
}

export interface BuildDiagnostic {
  file: string;
  line: number;
  column?: number;
  severity: 'error' | 'warning';
  message: string;
  messageAr: string;
}

export interface AppProject {
  id: number;
  appId?: string;
  ownerId?: string;
  userId: number;
  templateId?: number | null;
  name: string;
  stack: ProjectStack;
  packageName: string;
  versionName: string;
  versionCode: number;
  status: 'draft' | 'ready' | 'building' | 'published';
  files: ProjectFile[];
  signingSummary?: {
    hasCustomKeystore: boolean;
    keystoreFileName?: string;
    keystoreAlias?: string;
    dnCommonName?: string;
    sha256Fingerprint?: string;
  };
  appConfig: IdeProjectMetadata;
  lastSavedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface AppBuild {
  id: number;
  projectId: number;
  userId: number;
  stack: ProjectStack;
  format: BuildFormat;
  buildMode: BuildMode;
  signedWithCustomKey: boolean;
  appName: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  status: 'queued' | 'compiling' | 'packaging' | 'completed' | 'failed';
  progress: number;
  fileName?: string | null;
  fileSizeBytes?: number | null;
  sha256?: string | null;
  artifactVerified?: boolean;
  buildLogs?: string | null;
  diagnostics?: BuildDiagnostic[];
  errorMessage?: string | null;
  createdAt: string;
  completedAt?: string | null;
}

export interface ToolchainCapabilities {
  javaAvailable: boolean;
  javaVersion: string | null;
  androidSdkPath: string | null;
  apksignerAvailable: boolean;
  gradleBinary: string | null;
  flutterBinary: string | null;
}

export interface SubscriptionPlan {
  id: number;
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  priceMonthly: number;
  maxProjects: number;
  maxAiGenerations: number;
  maxBuildsPerMonth: number;
  allowAabExport: boolean;
  allowCustomCode: boolean;
  isActive: boolean;
  sortOrder: number;
}

export interface UserProfile {
  id: number;
  uid?: string | null;
  email: string;
  username: string;
  avatarUrl?: string | null;
  role: 'user' | 'admin';
  status: 'active' | 'suspended';
  planId: number;
  planSlug?: string;
  planNameAr?: string;
  aiCreditsUsed: number;
  buildsThisMonth: number;
  createdAt: string;
}

export interface AppTemplate {
  id: number;
  slug: string;
  stack: ProjectStack;
  titleAr: string;
  titleEn: string;
  category: string;
  descriptionAr: string;
  previewImage: string;
  accentColor: string;
  files: ProjectFile[];
  appConfig: IdeProjectMetadata;
  isActive: boolean;
  usageCount: number;
}

export interface PlatformAd {
  id: number;
  title: string;
  placement: 'landing_banner' | 'dashboard_sidebar';
  targetUrl: string;
  badgeText: string;
  isActive: boolean;
  clicks: number;
}

export interface SupportTicket {
  id: number;
  userId?: number | null;
  name: string;
  email: string;
  subject: string;
  message: string;
  category: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  adminReply?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type StoreAppCategory =
  | 'tools'
  | 'productivity'
  | 'games'
  | 'education'
  | 'media'
  | 'social'
  | 'shopping'
  | 'religion'
  | 'health'
  | 'business'
  | 'other';

export type StoreAppStatus = 'pending_review' | 'approved' | 'rejected' | 'suspended';

export interface StoreApkInspection {
  valid: boolean;
  packageName: string;
  versionName: string;
  versionCode: number;
  appLabel?: string;
  minSdk?: number | null;
  targetSdk?: number | null;
  fileSizeBytes: number;
  sha256: string;
  signingCertSha256?: string | null;
  signatureVerified: boolean;
  signatureScheme?: string;
  permissions: string[];
  entriesCount: number;
  warnings: string[];
  errors: string[];
  inspectedWith: string[];
}

export interface StoreAppUpdate {
  id: number;
  storeAppId: number;
  ownerUserId: number;
  packageName: string;
  versionName: string;
  versionCode: number;
  changelog: string;
  apkSizeBytes: number;
  apkSha256: string;
  signingCertSha256?: string | null;
  minSdk?: number | null;
  targetSdk?: number | null;
  inspectionReport?: StoreApkInspection | null;
  packageMatches: boolean;
  signatureMatches: boolean;
  versionCodeHigher: boolean;
  status: 'pending_review' | 'approved' | 'rejected';
  rejectionReason?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
}

export interface StoreApp {
  id: number;
  slug: string;
  ownerUserId: number;
  developerName: string;
  developerEmail?: string;
  appName: string;
  shortDescription: string;
  fullDescription: string;
  category: StoreAppCategory;
  iconUrl: string;
  iconThumbUrl?: string | null;
  screenshots: string[];
  packageName: string;
  versionName: string;
  versionCode: number;
  apkSizeBytes: number;
  apkSha256: string;
  signingCertSha256?: string | null;
  minSdk?: number | null;
  targetSdk?: number | null;
  inspectionReport?: StoreApkInspection | null;
  status: StoreAppStatus;
  isFeatured: boolean;
  rejectionReason?: string | null;
  reviewNote?: string | null;
  reviewedAt?: string | null;
  downloadsCount: number;
  latestChangelog?: string | null;
  publishedAt?: string | null;
  lastUpdatedAt: string;
  createdAt: string;
  updatedAt: string;
  updates?: StoreAppUpdate[];
  pendingUpdateCount?: number;
}

export interface StoreEmailLog {
  id: number;
  recipientEmail: string;
  subject: string;
  emailType: string;
  storeAppId?: number | null;
  storeUpdateId?: number | null;
  status: 'sent' | 'queued_no_smtp' | 'failed';
  errorMessage?: string | null;
  htmlBody: string;
  createdAt: string;
}

