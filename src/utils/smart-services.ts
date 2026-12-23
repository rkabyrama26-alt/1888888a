import type {
  PrayerAsrSchool,
  PrayerCalcMethod,
  PrayerKey,
  PrayerSoundId,
  PrayerSoundMode,
  SmartReminderItem,
  SmartScheduledNotificationItem,
  SmartServiceId,
  SmartServicesConfig,
} from '../types/app-builder.ts';

export interface SmartServicePermissionSpec {
  id: string;
  labelAr: string;
  labelEn: string;
  defaultEnabled: boolean;
}

export interface SmartServiceCatalogItem {
  id: SmartServiceId;
  titleAr: string;
  titleEn: string;
  descAr: string;
  descEn: string;
  permissions: SmartServicePermissionSpec[];
}

export const SMART_SERVICE_CATALOG: SmartServiceCatalogItem[] = [
  {
    id: 'prayerTimes',
    titleAr: 'مواقيت الصلاة والأذان',
    titleEn: 'Prayer Times & Adhan',
    descAr: 'حساب مواقيت الصلاة وإشعارات الأذان الأصلية داخل التطبيق.',
    descEn: 'Offline prayer times engine & native Adhan alerts.',
    permissions: [
      { id: 'android.permission.POST_NOTIFICATIONS', labelAr: 'إرسال الإشعارات', labelEn: 'Post notifications', defaultEnabled: true },
      { id: 'android.permission.SCHEDULE_EXACT_ALARM', labelAr: 'جدولة الأوقات بدقة', labelEn: 'Exact alarm scheduling', defaultEnabled: true },
      { id: 'android.permission.RECEIVE_BOOT_COMPLETED', labelAr: 'إعادة الجدولة بعد التشغيل', labelEn: 'Reschedule on boot', defaultEnabled: true },
      { id: 'android.permission.WAKE_LOCK', labelAr: 'منع السكون أثناء الأذان', labelEn: 'Wake lock for audio', defaultEnabled: true },
      { id: 'android.permission.ACCESS_COARSE_LOCATION', labelAr: 'الموقع التقريبي', labelEn: 'Coarse location', defaultEnabled: false },
      { id: 'android.permission.ACCESS_FINE_LOCATION', labelAr: 'الموقع الدقيق (GPS)', labelEn: 'Fine location (GPS)', defaultEnabled: false },
    ],
  },
  {
    id: 'scheduledNotifications',
    titleAr: 'الإشعارات التلقائية المجدولة',
    titleEn: 'Scheduled Notifications',
    descAr: 'جدولة إشعارات تلقائية محلية دون الحاجة لخادم خارجي.',
    descEn: 'Local scheduled notification engine.',
    permissions: [
      { id: 'android.permission.POST_NOTIFICATIONS', labelAr: 'إرسال الإشعارات', labelEn: 'Post notifications', defaultEnabled: true },
      { id: 'android.permission.RECEIVE_BOOT_COMPLETED', labelAr: 'إعادة الجدولة بعد التشغيل', labelEn: 'Reschedule on boot', defaultEnabled: true },
    ],
  },
  {
    id: 'reminders',
    titleAr: 'التذكيرات اليومية والأسبوعية',
    titleEn: 'Daily & Weekly Reminders',
    descAr: 'محرك تذكيرات متكررة يومياً وأسبوعياً عبر نظام أندرويد.',
    descEn: 'Recurring daily and weekly Android reminders.',
    permissions: [
      { id: 'android.permission.POST_NOTIFICATIONS', labelAr: 'إرسال الإشعارات', labelEn: 'Post notifications', defaultEnabled: true },
      { id: 'android.permission.RECEIVE_BOOT_COMPLETED', labelAr: 'إعادة الجدولة بعد التشغيل', labelEn: 'Reschedule on boot', defaultEnabled: true },
    ],
  },
  {
    id: 'exactAlarms',
    titleAr: 'التنبيهات حسب وقت محدد',
    titleEn: 'Exact Timed Alarms',
    descAr: 'تنبيهات زمنية دقيقة متوافقة مع قيود أندرويد 12+.',
    descEn: 'Exact alarms with Android 12+ safe fallback.',
    permissions: [
      { id: 'android.permission.SCHEDULE_EXACT_ALARM', labelAr: 'المنبّه الدقيق', labelEn: 'Schedule exact alarm', defaultEnabled: true },
      { id: 'android.permission.POST_NOTIFICATIONS', labelAr: 'إرسال الإشعارات', labelEn: 'Post notifications', defaultEnabled: true },
      { id: 'android.permission.RECEIVE_BOOT_COMPLETED', labelAr: 'إعادة الجدولة بعد التشغيل', labelEn: 'Reschedule on boot', defaultEnabled: true },
    ],
  },
  {
    id: 'appUpdateAlerts',
    titleAr: 'إشعارات تحديث التطبيق',
    titleEn: 'App Update Alerts',
    descAr: 'تنبيه المستخدمين عند توفر إصدار جديد للتطبيق.',
    descEn: 'Notify users when a new app version is available.',
    permissions: [
      { id: 'android.permission.INTERNET', labelAr: 'الاتصال بالإنترنت', labelEn: 'Internet access', defaultEnabled: true },
      { id: 'android.permission.POST_NOTIFICATIONS', labelAr: 'إرسال الإشعارات', labelEn: 'Post notifications', defaultEnabled: true },
    ],
  },
  {
    id: 'backgroundWorker',
    titleAr: 'خدمات الخلفية عند الحاجة',
    titleEn: 'Background Worker',
    descAr: 'تنفيذ مهام دورية خفيفة بالخلفية مع الحفاظ على البطارية.',
    descEn: 'Battery-friendly periodic background tasks.',
    permissions: [
      { id: 'android.permission.RECEIVE_BOOT_COMPLETED', labelAr: 'الاستئناف بعد إعادة التشغيل', labelEn: 'Resume after boot', defaultEnabled: true },
      { id: 'android.permission.WAKE_LOCK', labelAr: 'إبقاء المعالج نشطاً مؤقتاً', labelEn: 'Short wake lock', defaultEnabled: true },
    ],
  },
];

export function isSmartServiceEnabled(
  cfg: SmartServicesConfig | null | undefined,
  serviceId: SmartServiceId,
): boolean {
  if (!cfg) return false;
  return Boolean(cfg[serviceId]?.enabled);
}

export function getServiceDefaultPermissions(serviceId: SmartServiceId): string[] {
  const item = SMART_SERVICE_CATALOG.find((s) => s.id === serviceId);
  if (!item) return [];
  return item.permissions.filter((p) => p.defaultEnabled).map((p) => p.id);
}

export function getServiceEnabledPermissions(
  cfg: SmartServicesConfig | null | undefined,
  serviceId: SmartServiceId,
): string[] {
  if (!cfg || !isSmartServiceEnabled(cfg, serviceId)) return [];
  const item = SMART_SERVICE_CATALOG.find((s) => s.id === serviceId);
  if (!item) return [];
  const allowedIds = new Set(item.permissions.map((p) => p.id));
  const explicit = cfg.permissionsByService?.[serviceId];
  if (Array.isArray(explicit)) {
    return Array.from(new Set(explicit.filter((id) => allowedIds.has(id))));
  }
  return getServiceDefaultPermissions(serviceId);
}

export interface SmartCityPreset {
  id: string;
  nameAr: string;
  nameEn: string;
  countryAr: string;
  latitude: number;
  longitude: number;
  timezoneOffsetMinutes: number;
  defaultMethod: PrayerCalcMethod;
}

export const SMART_SERVICE_CITIES: SmartCityPreset[] = [
  { id: 'makkah', nameAr: 'مكة المكرمة', nameEn: 'Makkah', countryAr: 'السعودية', latitude: 21.4225, longitude: 39.8262, timezoneOffsetMinutes: 180, defaultMethod: 'umm_al_qura' },
  { id: 'madinah', nameAr: 'المدينة المنورة', nameEn: 'Madinah', countryAr: 'السعودية', latitude: 24.4672, longitude: 39.6111, timezoneOffsetMinutes: 180, defaultMethod: 'umm_al_qura' },
  { id: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh', countryAr: 'السعودية', latitude: 24.7136, longitude: 46.6753, timezoneOffsetMinutes: 180, defaultMethod: 'umm_al_qura' },
  { id: 'jeddah', nameAr: 'جدة', nameEn: 'Jeddah', countryAr: 'السعودية', latitude: 21.4858, longitude: 39.1925, timezoneOffsetMinutes: 180, defaultMethod: 'umm_al_qura' },
  { id: 'baghdad', nameAr: 'بغداد', nameEn: 'Baghdad', countryAr: 'العراق', latitude: 33.3152, longitude: 44.3661, timezoneOffsetMinutes: 180, defaultMethod: 'mwl' },
  { id: 'basra', nameAr: 'البصرة', nameEn: 'Basra', countryAr: 'العراق', latitude: 30.5085, longitude: 47.7804, timezoneOffsetMinutes: 180, defaultMethod: 'mwl' },
  { id: 'erbil', nameAr: 'أربيل', nameEn: 'Erbil', countryAr: 'العراق', latitude: 36.1911, longitude: 44.0092, timezoneOffsetMinutes: 180, defaultMethod: 'mwl' },
  { id: 'najaf', nameAr: 'النجف', nameEn: 'Najaf', countryAr: 'العراق', latitude: 31.9996, longitude: 44.3148, timezoneOffsetMinutes: 180, defaultMethod: 'mwl' },
  { id: 'mosul', nameAr: 'الموصل', nameEn: 'Mosul', countryAr: 'العراق', latitude: 36.3350, longitude: 43.1189, timezoneOffsetMinutes: 180, defaultMethod: 'mwl' },
  { id: 'cairo', nameAr: 'القاهرة', nameEn: 'Cairo', countryAr: 'مصر', latitude: 30.0444, longitude: 31.2357, timezoneOffsetMinutes: 120, defaultMethod: 'egypt' },
  { id: 'alexandria', nameAr: 'الإسكندرية', nameEn: 'Alexandria', countryAr: 'مصر', latitude: 31.2001, longitude: 29.9187, timezoneOffsetMinutes: 120, defaultMethod: 'egypt' },
  { id: 'dubai', nameAr: 'دبي', nameEn: 'Dubai', countryAr: 'الإمارات', latitude: 25.2048, longitude: 55.2708, timezoneOffsetMinutes: 240, defaultMethod: 'dubai' },
  { id: 'abudhabi', nameAr: 'أبوظبي', nameEn: 'Abu Dhabi', countryAr: 'الإمارات', latitude: 24.4539, longitude: 54.3773, timezoneOffsetMinutes: 240, defaultMethod: 'dubai' },
  { id: 'doha', nameAr: 'الدوحة', nameEn: 'Doha', countryAr: 'قطر', latitude: 25.2854, longitude: 51.5310, timezoneOffsetMinutes: 180, defaultMethod: 'umm_al_qura' },
  { id: 'kuwait', nameAr: 'الكويت', nameEn: 'Kuwait City', countryAr: 'الكويت', latitude: 29.3759, longitude: 47.9774, timezoneOffsetMinutes: 180, defaultMethod: 'umm_al_qura' },
  { id: 'amman', nameAr: 'عمّان', nameEn: 'Amman', countryAr: 'الأردن', latitude: 31.9454, longitude: 35.9284, timezoneOffsetMinutes: 180, defaultMethod: 'egypt' },
  { id: 'beirut', nameAr: 'بيروت', nameEn: 'Beirut', countryAr: 'لبنان', latitude: 33.8938, longitude: 35.5018, timezoneOffsetMinutes: 120, defaultMethod: 'egypt' },
  { id: 'damascus', nameAr: 'دمشق', nameEn: 'Damascus', countryAr: 'سوريا', latitude: 33.5138, longitude: 36.2765, timezoneOffsetMinutes: 180, defaultMethod: 'egypt' },
  { id: 'jerusalem', nameAr: 'القدس', nameEn: 'Jerusalem', countryAr: 'فلسطين', latitude: 31.7683, longitude: 35.2137, timezoneOffsetMinutes: 120, defaultMethod: 'egypt' },
  { id: 'casablanca', nameAr: 'الدار البيضاء', nameEn: 'Casablanca', countryAr: 'المغرب', latitude: 33.5731, longitude: -7.5898, timezoneOffsetMinutes: 60, defaultMethod: 'mwl' },
  { id: 'algiers', nameAr: 'الجزائر', nameEn: 'Algiers', countryAr: 'الجزائر', latitude: 36.7538, longitude: 3.0588, timezoneOffsetMinutes: 60, defaultMethod: 'mwl' },
  { id: 'tunis', nameAr: 'تونس', nameEn: 'Tunis', countryAr: 'تونس', latitude: 36.8065, longitude: 10.1815, timezoneOffsetMinutes: 60, defaultMethod: 'mwl' },
  { id: 'istanbul', nameAr: 'إسطنبول', nameEn: 'Istanbul', countryAr: 'تركيا', latitude: 41.0082, longitude: 28.9784, timezoneOffsetMinutes: 180, defaultMethod: 'mwl' },
  { id: 'london', nameAr: 'لندن', nameEn: 'London', countryAr: 'بريطانيا', latitude: 51.5074, longitude: -0.1278, timezoneOffsetMinutes: 0, defaultMethod: 'mwl' },
];

export const PRAYER_CALC_METHODS: Array<{
  id: PrayerCalcMethod;
  nameAr: string;
  nameEn: string;
  fajrAngle: number;
  ishaAngle: number;
  ishaMinutesAfterMaghrib?: number;
}> = [
  { id: 'umm_al_qura', nameAr: 'أم القرى (مكة المكرمة)', nameEn: 'Umm Al-Qura (Makkah)', fajrAngle: 18.5, ishaAngle: 0, ishaMinutesAfterMaghrib: 90 },
  { id: 'mwl', nameAr: 'رابطة العالم الإسلامي', nameEn: 'Muslim World League', fajrAngle: 18, ishaAngle: 17 },
  { id: 'egypt', nameAr: 'الهيئة المصرية العامة للمساحة', nameEn: 'Egyptian General Authority', fajrAngle: 19.5, ishaAngle: 17.5 },
  { id: 'dubai', nameAr: 'دبي (الإمارات)', nameEn: 'Dubai', fajrAngle: 18.2, ishaAngle: 18.2 },
  { id: 'karachi', nameAr: 'جامعة العلوم الإسلامية (كراتشي)', nameEn: 'Karachi', fajrAngle: 18, ishaAngle: 18 },
  { id: 'isna', nameAr: 'أمريكا الشمالية (ISNA)', nameEn: 'ISNA (North America)', fajrAngle: 15, ishaAngle: 15 },
];

export const PRAYER_SOUND_OPTIONS: Array<{
  id: PrayerSoundId;
  rawName: string | null;
  nameAr: string;
  nameEn: string;
  descAr: string;
}> = [
  { id: 'adhan_makkah', rawName: 'ab_adhan_makkah', nameAr: 'أذان بنغمة مكية هادئة', nameEn: 'Makkah Style Tone', descAr: 'ملف صوتي مدمج جاهز للعمل دون إنترنت' },
  { id: 'adhan_madinah', rawName: 'ab_adhan_madinah', nameAr: 'أذان بنغمة مدنية صافية', nameEn: 'Madinah Style Tone', descAr: 'نغمة روحانية متدرجة مدمجة داخل التطبيق' },
  { id: 'adhan_soft', rawName: 'ab_adhan_soft', nameAr: 'تنبيه أذان ناعم ومختصر', nameEn: 'Soft Adhan Chime', descAr: 'مناسب للعمل والأماكن الهادئة' },
  { id: 'notif_tone', rawName: 'ab_notif_tone', nameAr: 'نغمة إشعار خفيفة', nameEn: 'Gentle Notification Tone', descAr: 'نغمة قصيرة مزدوجة عند دخول الوقت' },
  { id: 'default', rawName: null, nameAr: 'صوت النظام الافتراضي', nameEn: 'System Default Sound', descAr: 'يستخدم نغمة إشعارات هاتف المستخدم' },
];

export const PRAYER_LABELS: Record<PrayerKey, { ar: string; en: string }> = {
  fajr: { ar: 'الفجر', en: 'Fajr' },
  dhuhr: { ar: 'الظهر', en: 'Dhuhr' },
  asr: { ar: 'العصر', en: 'Asr' },
  maghrib: { ar: 'المغرب', en: 'Maghrib' },
  isha: { ar: 'العشاء', en: 'Isha' },
};

export const DEFAULT_SMART_SERVICES_CONFIG: SmartServicesConfig = {
  prayerTimes: {
    enabled: false,
    locationMode: 'city',
    cityId: 'makkah',
    cityNameAr: 'مكة المكرمة',
    cityNameEn: 'Makkah',
    latitude: 21.4225,
    longitude: 39.8262,
    timezoneOffsetMinutes: 180,
    calcMethod: 'umm_al_qura',
    asrSchool: 'shafi',
    soundMode: 'adhan',
    soundId: 'adhan_makkah',
    adhanEnabledByPrayer: {
      fajr: true,
      dhuhr: true,
      asr: true,
      maghrib: true,
      isha: true,
    },
    notificationsEnabledByPrayer: {
      fajr: true,
      dhuhr: true,
      asr: true,
      maghrib: true,
      isha: true,
    },
    requireUserConsent: true,
    autoRefreshOnDateOrLocation: true,
    showInAppScheduleButton: true,
  },
  scheduledNotifications: {
    enabled: false,
    items: [],
  },
  reminders: {
    enabled: false,
    items: [],
  },
  exactAlarms: {
    enabled: false,
    allowFallbackInexact: true,
  },
  appUpdateAlerts: {
    enabled: false,
    checkIntervalHours: 12,
    showDialogInApp: true,
  },
  backgroundWorker: {
    enabled: false,
    intervalMinutes: 60,
    requireNetwork: false,
  },
};

function clampNum(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeTimeHHMM(raw: unknown, fallback = '09:00'): string {
  if (typeof raw !== 'string') return fallback;
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return fallback;
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const min = Math.min(59, Math.max(0, Number(m[2])));
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function normalizeSmartServicesConfig(raw: unknown): SmartServicesConfig {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<SmartServicesConfig>;
  const p = (src.prayerTimes && typeof src.prayerTimes === 'object' ? src.prayerTimes : {}) as Partial<SmartServicesConfig['prayerTimes']>;

  const validMethod = PRAYER_CALC_METHODS.some((m) => m.id === p.calcMethod)
    ? (p.calcMethod as PrayerCalcMethod)
    : 'umm_al_qura';
  const validSchool: PrayerAsrSchool = p.asrSchool === 'hanafi' ? 'hanafi' : 'shafi';
  const validSoundMode: PrayerSoundMode =
    p.soundMode === 'notification' || p.soundMode === 'silent' ? p.soundMode : 'adhan';
  const validSoundId: PrayerSoundId = PRAYER_SOUND_OPTIONS.some((s) => s.id === p.soundId)
    ? (p.soundId as PrayerSoundId)
    : 'adhan_makkah';

  const cityPreset =
    SMART_SERVICE_CITIES.find((c) => c.id === p.cityId) || SMART_SERVICE_CITIES[0];

  const adhanSrc = (p.adhanEnabledByPrayer && typeof p.adhanEnabledByPrayer === 'object'
    ? p.adhanEnabledByPrayer
    : {}) as Partial<Record<PrayerKey, boolean>>;
  const notifSrc = (p.notificationsEnabledByPrayer && typeof p.notificationsEnabledByPrayer === 'object'
    ? p.notificationsEnabledByPrayer
    : {}) as Partial<Record<PrayerKey, boolean>>;

  const schedItems: SmartScheduledNotificationItem[] = Array.isArray(src.scheduledNotifications?.items)
    ? src.scheduledNotifications.items
        .slice(0, 30)
        .filter((it) => it && typeof it === 'object')
        .map((it, idx) => ({
          id: typeof it.id === 'string' && it.id.trim() ? it.id.trim().slice(0, 40) : `sn_${idx + 1}`,
          title: typeof it.title === 'string' ? it.title.trim().slice(0, 80) : 'إشعار مجدول',
          body: typeof it.body === 'string' ? it.body.trim().slice(0, 200) : '',
          timeHHMM: sanitizeTimeHHMM(it.timeHHMM, '09:00'),
          repeatDaily: it.repeatDaily !== false,
          enabled: it.enabled !== false,
        }))
    : [];

  const reminderItems: SmartReminderItem[] = Array.isArray(src.reminders?.items)
    ? src.reminders.items
        .slice(0, 30)
        .filter((it) => it && typeof it === 'object')
        .map((it, idx) => ({
          id: typeof it.id === 'string' && it.id.trim() ? it.id.trim().slice(0, 40) : `rm_${idx + 1}`,
          title: typeof it.title === 'string' ? it.title.trim().slice(0, 80) : 'تذكير',
          body: typeof it.body === 'string' ? it.body.trim().slice(0, 200) : '',
          timeHHMM: sanitizeTimeHHMM(it.timeHHMM, '08:00'),
          frequency: it.frequency === 'weekly' ? 'weekly' : 'daily',
          weekdays: Array.isArray(it.weekdays)
            ? Array.from(
                new Set(
                  it.weekdays
                    .map((d) => Math.floor(Number(d)))
                    .filter((d) => d >= 1 && d <= 7),
                ),
              )
            : [1, 2, 3, 4, 5, 6, 7],
          enabled: it.enabled !== false,
        }))
    : [];

  return {
    prayerTimes: {
      enabled: Boolean(p.enabled),
      locationMode: p.locationMode === 'gps' ? 'gps' : 'city',
      cityId: cityPreset.id,
      cityNameAr:
        typeof p.cityNameAr === 'string' && p.cityNameAr.trim()
          ? p.cityNameAr.trim().slice(0, 60)
          : cityPreset.nameAr,
      cityNameEn:
        typeof p.cityNameEn === 'string' && p.cityNameEn.trim()
          ? p.cityNameEn.trim().slice(0, 60)
          : cityPreset.nameEn,
      latitude: clampNum(p.latitude, cityPreset.latitude, -89.9, 89.9),
      longitude: clampNum(p.longitude, cityPreset.longitude, -180, 180),
      timezoneOffsetMinutes: clampNum(
        p.timezoneOffsetMinutes,
        cityPreset.timezoneOffsetMinutes,
        -720,
        840,
      ),
      calcMethod: validMethod,
      asrSchool: validSchool,
      soundMode: validSoundMode,
      soundId: validSoundId,
      adhanEnabledByPrayer: {
        fajr: adhanSrc.fajr !== false,
        dhuhr: adhanSrc.dhuhr !== false,
        asr: adhanSrc.asr !== false,
        maghrib: adhanSrc.maghrib !== false,
        isha: adhanSrc.isha !== false,
      },
      notificationsEnabledByPrayer: {
        fajr: notifSrc.fajr !== false,
        dhuhr: notifSrc.dhuhr !== false,
        asr: notifSrc.asr !== false,
        maghrib: notifSrc.maghrib !== false,
        isha: notifSrc.isha !== false,
      },
      requireUserConsent: p.requireUserConsent !== false,
      autoRefreshOnDateOrLocation: p.autoRefreshOnDateOrLocation !== false,
      showInAppScheduleButton: p.showInAppScheduleButton !== false,
    },
    scheduledNotifications: {
      enabled: Boolean(src.scheduledNotifications?.enabled),
      items: schedItems,
    },
    reminders: {
      enabled: Boolean(src.reminders?.enabled),
      items: reminderItems,
    },
    exactAlarms: {
      enabled: Boolean(src.exactAlarms?.enabled),
      allowFallbackInexact: src.exactAlarms?.allowFallbackInexact !== false,
    },
    appUpdateAlerts: {
      enabled: Boolean(src.appUpdateAlerts?.enabled),
      checkIntervalHours: clampNum(src.appUpdateAlerts?.checkIntervalHours, 12, 1, 168),
      showDialogInApp: src.appUpdateAlerts?.showDialogInApp !== false,
    },
    backgroundWorker: {
      enabled: Boolean(src.backgroundWorker?.enabled),
      intervalMinutes: clampNum(src.backgroundWorker?.intervalMinutes, 60, 15, 1440),
      requireNetwork: Boolean(src.backgroundWorker?.requireNetwork),
    },
    ...(src.permissionsByService && typeof src.permissionsByService === 'object'
      ? {
          permissionsByService: Object.fromEntries(
            SMART_SERVICE_CATALOG.filter((s) =>
              Array.isArray(src.permissionsByService?.[s.id]),
            ).map((s) => {
              const allowed = new Set(s.permissions.map((p) => p.id));
              const list = Array.from(
                new Set(
                  (src.permissionsByService?.[s.id] || []).filter(
                    (id): id is string => typeof id === 'string' && allowed.has(id),
                  ),
                ),
              );
              return [s.id, list];
            }),
          ) as Partial<Record<SmartServiceId, string[]>>,
        }
      : {}),
  };
}

export function hasAnySmartServiceEnabled(cfg?: SmartServicesConfig | null): boolean {
  if (!cfg) return false;
  return Boolean(
    cfg.prayerTimes?.enabled ||
      cfg.scheduledNotifications?.enabled ||
      cfg.reminders?.enabled ||
      cfg.exactAlarms?.enabled ||
      cfg.appUpdateAlerts?.enabled ||
      cfg.backgroundWorker?.enabled,
  );
}

export function getRequiredSmartServicePermissions(cfg?: SmartServicesConfig | null): string[] {
  if (!cfg || !hasAnySmartServiceEnabled(cfg)) return [];
  const perms = new Set<string>();
  for (const item of SMART_SERVICE_CATALOG) {
    if (!isSmartServiceEnabled(cfg, item.id)) continue;
    for (const permId of getServiceEnabledPermissions(cfg, item.id)) {
      perms.add(permId);
    }
  }
  return Array.from(perms);
}

export interface CalculatedPrayerTimes {
  dateISO: string;
  fajr: string;
  sunrise: string;
  dhuhr: string;
  asr: string;
  maghrib: string;
  isha: string;
  minutes: Record<PrayerKey | 'sunrise', number>;
  nextPrayer: PrayerKey | null;
  minutesUntilNext: number;
}

function deg2rad(d: number): number {
  return (d * Math.PI) / 180;
}
function rad2deg(r: number): number {
  return (r * 180) / Math.PI;
}
function fixAngle(a: number): number {
  let res = a - 360 * Math.floor(a / 360);
  if (res < 0) res += 360;
  return res;
}
function fixHour(h: number): number {
  let res = h - 24 * Math.floor(h / 24);
  if (res < 0) res += 24;
  return res;
}
function julianDate(year: number, month: number, day: number): number {
  let y = year;
  let m = month;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);
  return (
    Math.floor(365.25 * (y + 4716)) +
    Math.floor(30.6001 * (m + 1)) +
    day +
    B -
    1524.5
  );
}
function formatHoursHHMM(hours: number): { hhmm: string; totalMinutes: number } {
  const normalized = fixHour(hours + 0.5 / 60);
  const h = Math.floor(normalized);
  const m = Math.floor((normalized - h) * 60);
  return {
    hhmm: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    totalMinutes: h * 60 + m,
  };
}

/**
 * Pure offline astronomical prayer times calculator (PrayTimes-compatible algorithm).
 * Matches PrayerTimesCalculator.java injected into Android apps identically.
 */
export function calculatePrayerTimes(params: {
  date?: Date;
  latitude: number;
  longitude: number;
  timezoneOffsetMinutes: number;
  method: PrayerCalcMethod;
  asrSchool: PrayerAsrSchool;
}): CalculatedPrayerTimes {
  const d = params.date || new Date();
  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const tzHours = params.timezoneOffsetMinutes / 60;
  const methodSpec =
    PRAYER_CALC_METHODS.find((m) => m.id === params.method) || PRAYER_CALC_METHODS[0];

  const jd = julianDate(year, month, day) - params.longitude / (15 * 24);
  const D = jd - 2451545.0;
  const g = fixAngle(357.529 + 0.98560028 * D);
  const q = fixAngle(280.459 + 0.98564736 * D);
  const L = fixAngle(q + 1.915 * Math.sin(deg2rad(g)) + 0.02 * Math.sin(deg2rad(2 * g)));
  const e = 23.439 - 0.00000036 * D;
  const RA = rad2deg(Math.atan2(Math.cos(deg2rad(e)) * Math.sin(deg2rad(L)), Math.cos(deg2rad(L)))) / 15;
  const eqt = q / 15 - fixHour(RA);
  const decl = rad2deg(Math.asin(Math.sin(deg2rad(e)) * Math.sin(deg2rad(L))));

  const midDay = fixHour(12 - eqt);
  const latRad = deg2rad(params.latitude);
  const declRad = deg2rad(decl);

  const sunAngleOffset = (angleDeg: number): number => {
    const cosH =
      (-Math.sin(deg2rad(angleDeg)) - Math.sin(latRad) * Math.sin(declRad)) /
      (Math.cos(latRad) * Math.cos(declRad));
    const clamped = Math.max(-1, Math.min(1, cosH));
    return rad2deg(Math.acos(clamped)) / 15;
  };

  const asrOffset = (factor: number): number => {
    const cotVal = factor + Math.tan(Math.abs(latRad - declRad));
    const angle = rad2deg(Math.atan(1 / cotVal));
    const cosH =
      (Math.sin(deg2rad(angle)) - Math.sin(latRad) * Math.sin(declRad)) /
      (Math.cos(latRad) * Math.cos(declRad));
    const clamped = Math.max(-1, Math.min(1, cosH));
    return rad2deg(Math.acos(clamped)) / 15;
  };

  const tzAdjust = tzHours - params.longitude / 15;
  const fajrH = midDay - sunAngleOffset(methodSpec.fajrAngle) + tzAdjust;
  const sunriseH = midDay - sunAngleOffset(0.833) + tzAdjust;
  const dhuhrH = midDay + 2 / 60 + tzAdjust; // slight 2-min safety margin past zenith
  const asrH = midDay + asrOffset(params.asrSchool === 'hanafi' ? 2 : 1) + tzAdjust;
  const maghribH = midDay + sunAngleOffset(0.833) + tzAdjust;
  const ishaH = methodSpec.ishaMinutesAfterMaghrib
    ? maghribH + methodSpec.ishaMinutesAfterMaghrib / 60
    : midDay + sunAngleOffset(methodSpec.ishaAngle) + tzAdjust;

  const fajr = formatHoursHHMM(fajrH);
  const sunrise = formatHoursHHMM(sunriseH);
  const dhuhr = formatHoursHHMM(dhuhrH);
  const asr = formatHoursHHMM(asrH);
  const maghrib = formatHoursHHMM(maghribH);
  const isha = formatHoursHHMM(ishaH);

  const nowLocalMinutes =
    ((d.getUTCHours() * 60 + d.getUTCMinutes() + params.timezoneOffsetMinutes) % 1440 + 1440) %
    1440;

  const order: Array<{ key: PrayerKey; min: number }> = [
    { key: 'fajr', min: fajr.totalMinutes },
    { key: 'dhuhr', min: dhuhr.totalMinutes },
    { key: 'asr', min: asr.totalMinutes },
    { key: 'maghrib', min: maghrib.totalMinutes },
    { key: 'isha', min: isha.totalMinutes },
  ];

  let nextPrayer: PrayerKey = 'fajr';
  let minutesUntilNext = 0;
  const found = order.find((p) => p.min > nowLocalMinutes);
  if (found) {
    nextPrayer = found.key;
    minutesUntilNext = found.min - nowLocalMinutes;
  } else {
    nextPrayer = 'fajr';
    minutesUntilNext = 1440 - nowLocalMinutes + fajr.totalMinutes;
  }

  return {
    dateISO: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    fajr: fajr.hhmm,
    sunrise: sunrise.hhmm,
    dhuhr: dhuhr.hhmm,
    asr: asr.hhmm,
    maghrib: maghrib.hhmm,
    isha: isha.hhmm,
    minutes: {
      fajr: fajr.totalMinutes,
      sunrise: sunrise.totalMinutes,
      dhuhr: dhuhr.totalMinutes,
      asr: asr.totalMinutes,
      maghrib: maghrib.totalMinutes,
      isha: isha.totalMinutes,
    },
    nextPrayer,
    minutesUntilNext,
  };
}
