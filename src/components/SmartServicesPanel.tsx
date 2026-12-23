import { useMemo } from 'react';
import {
  AlarmClock,
  Bell,
  CalendarClock,
  Clock,
  Cpu,
  DownloadCloud,
  Sparkles,
} from 'lucide-react';
import type {
  LanguageCode,
  ProjectStack,
  SmartServiceId,
  SmartServicesConfig,
} from '../types/app-builder.ts';
import {
  getRequiredSmartServicePermissions,
  getServiceDefaultPermissions,
  getServiceEnabledPermissions,
  isSmartServiceEnabled,
  normalizeSmartServicesConfig,
  SMART_SERVICE_CATALOG,
} from '../utils/smart-services.ts';
import { getSmartServiceHelperPath } from '../utils/smart-services-codegen.ts';

interface SmartServicesPanelProps {
  lang: LanguageCode;
  stack: ProjectStack;
  packageName: string;
  value?: SmartServicesConfig;
  onChange: (next: SmartServicesConfig) => void;
}

const SERVICE_ICONS: Record<SmartServiceId, typeof Clock> = {
  prayerTimes: Clock,
  scheduledNotifications: Bell,
  reminders: CalendarClock,
  exactAlarms: AlarmClock,
  appUpdateAlerts: DownloadCloud,
  backgroundWorker: Cpu,
};

export function SmartServicesPanel({
  lang,
  stack,
  packageName,
  value,
  onChange,
}: SmartServicesPanelProps) {
  const isAr = lang === 'ar';
  const cfg = useMemo(() => normalizeSmartServicesConfig(value), [value]);

  const activeCount = useMemo(
    () => SMART_SERVICE_CATALOG.filter((s) => isSmartServiceEnabled(cfg, s.id)).length,
    [cfg],
  );
  const totalPerms = useMemo(() => getRequiredSmartServicePermissions(cfg).length, [cfg]);
  const helperPath = getSmartServiceHelperPath(stack, packageName);

  const toggleService = (serviceId: SmartServiceId, enabled: boolean) => {
    const next = structuredClone(cfg);
    next[serviceId] = { ...next[serviceId], enabled } as never;
    const nextPermsMap = { ...(next.permissionsByService || {}) };
    if (enabled) {
      nextPermsMap[serviceId] = getServiceDefaultPermissions(serviceId);
    } else {
      delete nextPermsMap[serviceId];
    }
    next.permissionsByService = nextPermsMap;
    onChange(normalizeSmartServicesConfig(next));
  };

  const togglePermission = (serviceId: SmartServiceId, permId: string, enabled: boolean) => {
    const next = structuredClone(cfg);
    const current = new Set(getServiceEnabledPermissions(next, serviceId));
    if (enabled) current.add(permId);
    else current.delete(permId);
    next.permissionsByService = {
      ...(next.permissionsByService || {}),
      [serviceId]: Array.from(current),
    };
    if (serviceId === 'prayerTimes') {
      const hasLocation =
        current.has('android.permission.ACCESS_FINE_LOCATION') ||
        current.has('android.permission.ACCESS_COARSE_LOCATION');
      next.prayerTimes = {
        ...next.prayerTimes,
        locationMode: hasLocation ? 'gps' : 'city',
      };
    }
    onChange(normalizeSmartServicesConfig(next));
  };

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
      {/* Header */}
      <div className="p-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/5 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-extrabold text-emerald-700 dark:text-emerald-300">
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>{isAr ? 'الخدمات الذكية' : 'Smart Services'}</span>
          </span>
          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-600 text-white uppercase">
            {stack === 'web' ? 'HTML/JS' : stack}
          </span>
        </div>
        <p className="text-[10px] text-slate-600 dark:text-slate-400">
          {activeCount > 0
            ? isAr
              ? `مفعّل: ${activeCount} خدمة · ${totalPerms} صلاحية · يُحقن الملف: ${helperPath.split('/').pop()}`
              : `Active: ${activeCount} services · ${totalPerms} permissions`
            : isAr
              ? 'فعّل أي خدمة لإظهار صلاحياتها وحقنها تلقائياً حسب لغة المشروع.'
              : 'Enable a service to configure its permissions and auto-inject it.'}
        </p>
      </div>

      {/* Developer Service Cards */}
      {SMART_SERVICE_CATALOG.map((service) => {
        const Icon = SERVICE_ICONS[service.id];
        const enabled = isSmartServiceEnabled(cfg, service.id);
        const enabledPerms = getServiceEnabledPermissions(cfg, service.id);

        return (
          <div
            key={service.id}
            data-testid={`smart-service-card-${service.id}`}
            className={`p-2.5 rounded-xl border transition-colors space-y-2 ${
              enabled
                ? 'border-emerald-500/40 bg-emerald-500/[0.04]'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <Icon
                  className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                    enabled ? 'text-emerald-500' : 'text-slate-400'
                  }`}
                />
                <div className="min-w-0">
                  <div className="font-bold text-slate-800 dark:text-slate-100 leading-tight">
                    {isAr ? service.titleAr : service.titleEn}
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                    {isAr ? service.descAr : service.descEn}
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                aria-label={isAr ? service.titleAr : service.titleEn}
                data-testid={`smart-toggle-${service.id}`}
                onClick={() => toggleService(service.id, !enabled)}
                className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  enabled ? 'bg-emerald-600 justify-end' : 'bg-slate-300 dark:bg-slate-700 justify-start'
                }`}
              >
                <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
              </button>
            </div>

            {/* Per-Permission Switches (ONLY shown when this service is ON) */}
            {enabled && (
              <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-1.5">
                <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                  {isAr ? 'الصلاحيات المطلوبة لهذه الخدمة' : 'Service Permissions'}
                </div>
                {service.permissions.map((perm) => {
                  const permOn = enabledPerms.includes(perm.id);
                  const shortPerm = perm.id.replace('android.permission.', '');
                  return (
                    <div
                      key={`${service.id}-${perm.id}`}
                      className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-white dark:bg-[#111723] border border-slate-200/70 dark:border-slate-800"
                    >
                      <div className="min-w-0">
                        <div className="text-[10px] font-semibold text-slate-700 dark:text-slate-200 leading-tight">
                          {isAr ? perm.labelAr : perm.labelEn}
                        </div>
                        <div dir="ltr" className="text-[9px] font-mono text-slate-400 truncate">
                          {shortPerm}
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={permOn}
                        aria-label={shortPerm}
                        data-testid={`smart-perm-${service.id}-${shortPerm}`}
                        onClick={() => togglePermission(service.id, perm.id, !permOn)}
                        className={`inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                          permOn ? 'bg-emerald-600 justify-end' : 'bg-slate-300 dark:bg-slate-700 justify-start'
                        }`}
                      >
                        <span className="h-3 w-3 rounded-full bg-white shadow-sm" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
