import type { StoreAppCategory, StoreAppStatus } from '../types/app-builder.ts';

export interface StoreCategoryMeta {
  id: StoreAppCategory;
  labelAr: string;
}

export const STORE_CATEGORIES: StoreCategoryMeta[] = [
  { id: 'tools', labelAr: 'أدوات' },
  { id: 'productivity', labelAr: 'إنتاجية' },
  { id: 'games', labelAr: 'ألعاب' },
  { id: 'education', labelAr: 'تعليم' },
  { id: 'media', labelAr: 'وسائط وصوت' },
  { id: 'social', labelAr: 'تواصل' },
  { id: 'shopping', labelAr: 'تسوق' },
  { id: 'religion', labelAr: 'إسلاميات' },
  { id: 'health', labelAr: 'صحة ولياقة' },
  { id: 'business', labelAr: 'أعمال' },
  { id: 'other', labelAr: 'أخرى' },
];

export function getStoreCategoryLabel(category: StoreAppCategory | string): string {
  const found = STORE_CATEGORIES.find((c) => c.id === category);
  return found ? found.labelAr : 'أخرى';
}

export function getStoreStatusMeta(status: StoreAppStatus | 'pending_review' | 'approved' | 'rejected' | 'suspended'): {
  labelAr: string;
  className: string;
} {
  switch (status) {
    case 'approved':
      return {
        labelAr: 'منشور',
        className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
      };
    case 'pending_review':
      return {
        labelAr: 'قيد المراجعة',
        className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
      };
    case 'rejected':
      return {
        labelAr: 'مرفوض',
        className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
      };
    case 'suspended':
      return {
        labelAr: 'موقوف مؤقتاً',
        className: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
      };
    default:
      return {
        labelAr: 'غير معروف',
        className: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
      };
  }
}

export function formatBytesAr(bytes: number): string {
  const n = Number(bytes || 0);
  if (n <= 0) return '0 كيلوبايت';
  if (n < 1024 * 1024) {
    return `${Math.max(1, Math.round(n / 1024))} كيلوبايت`;
  }
  return `${(n / (1024 * 1024)).toFixed(1)} ميجابايت`;
}

export function formatDateAr(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('ar-IQ', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function readInstalledStoreVersion(appId: number): number | null {
  try {
    const raw = localStorage.getItem(`ab_store_installed_ver_${appId}`);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function markStoreVersionDownloaded(appId: number, versionCode: number): void {
  try {
    localStorage.setItem(`ab_store_installed_ver_${appId}`, String(versionCode));
  } catch {
    // ignore storage quota errors
  }
}
