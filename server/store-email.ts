import nodemailer from 'nodemailer';
import { db } from '../src/db/index.ts';
import { storeEmailLogs } from '../src/db/schema.ts';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeUrl(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (/^https?:\/\//i.test(trimmed)) return escapeHtml(trimmed);
  return '#';
}

export function isSmtpConfigured(): boolean {
  return Boolean(
    process.env['SMTP_HOST']?.trim() &&
      process.env['SMTP_USER']?.trim() &&
      process.env['SMTP_PASS']?.trim(),
  );
}

export function getStoreAdminEmail(fallbackAdminEmail?: string | null): string {
  return (
    process.env['STORE_ADMIN_EMAIL']?.trim() ||
    process.env['ADMIN_EMAIL']?.trim() ||
    fallbackAdminEmail?.trim() ||
    'yah417967@gmail.com'
  );
}

function createTransporter() {
  const host = process.env['SMTP_HOST']?.trim();
  const port = Number(process.env['SMTP_PORT']?.trim() || '587') || 587;
  const user = process.env['SMTP_USER']?.trim();
  const pass = process.env['SMTP_PASS']?.trim();
  const secure =
    process.env['SMTP_SECURE'] === 'true' ||
    process.env['SMTP_SECURE'] === '1' ||
    port === 465;

  if (!host || !user || !pass) return null;
  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function wrapEmailLayout(params: {
  title: string;
  subtitle: string;
  bodyHtml: string;
}): string {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.title)}</title>
</head>
<body style="margin:0;padding:24px;background-color:#050b16;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Tahoma,Arial,sans-serif;direction:rtl;color:#e2e8f0;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:620px;margin:0 auto;background-color:#0d1627;border:1px solid #1e2d45;border-radius:16px;overflow:hidden;">
    <tr>
      <td style="padding:24px 28px;background:linear-gradient(135deg,#07152b 0%,#0b2238 100%);border-bottom:1px solid #1e2d45;">
        <div style="font-size:13px;font-weight:700;color:#22d3ee;letter-spacing:0.3px;margin-bottom:8px;">App Builder Store</div>
        <h1 style="margin:0;font-size:21px;line-height:1.4;color:#ffffff;font-weight:800;">${escapeHtml(params.title)}</h1>
        <p style="margin:8px 0 0;font-size:13px;color:#94a3b8;line-height:1.6;">${escapeHtml(params.subtitle)}</p>
      </td>
    </tr>
    <tr>
      <td style="padding:24px 28px;">
        ${params.bodyHtml}
      </td>
    </tr>
    <tr>
      <td style="padding:16px 28px;background-color:#08101d;border-top:1px solid #1e2d45;text-align:center;font-size:12px;color:#64748b;">
        رسالة تلقائية من متجر التطبيقات الرسمي في منصة App Builder
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function dispatchAndLogEmail(params: {
  recipientEmail: string;
  subject: string;
  emailType: string;
  htmlBody: string;
  storeAppId?: number | null;
  storeUpdateId?: number | null;
}): Promise<{ status: 'sent' | 'queued_no_smtp' | 'failed'; errorMessage?: string }> {
  let status: 'sent' | 'queued_no_smtp' | 'failed' = 'queued_no_smtp';
  let errorMessage: string | undefined;

  const transporter = createTransporter();
  if (transporter) {
    try {
      const fromAddr =
        process.env['SMTP_FROM']?.trim() ||
        `App Builder Store <${process.env['SMTP_USER']!.trim()}>`;
      await transporter.sendMail({
        from: fromAddr,
        to: params.recipientEmail,
        subject: params.subject,
        html: params.htmlBody,
      });
      status = 'sent';
    } catch (err) {
      status = 'failed';
      errorMessage = err instanceof Error ? err.message : 'SMTP delivery failed';
      console.warn('[Store Email] Failed to send email:', errorMessage);
    }
  } else {
    errorMessage = 'SMTP غير مضبوط في متغيرات البيئة (تم حفظ الإشعار داخل سجل الإدارة للمعاينة).';
  }

  try {
    await db.insert(storeEmailLogs).values({
      recipientEmail: params.recipientEmail,
      subject: params.subject,
      emailType: params.emailType,
      storeAppId: params.storeAppId ?? null,
      storeUpdateId: params.storeUpdateId ?? null,
      status,
      errorMessage: errorMessage ?? null,
      htmlBody: params.htmlBody,
    });
  } catch (err) {
    console.warn('[Store Email] Failed to log email:', err);
  }

  return { status, errorMessage };
}

export async function sendAdminNewAppEmail(params: {
  adminEmail: string;
  storeAppId: number;
  appName: string;
  developerName: string;
  shortDescription: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  apkSizeBytes: number;
  signatureVerified: boolean;
  iconUrl: string;
  screenshots: string[];
  reviewUrl: string;
  previewUrl: string;
  approveUrl: string;
  rejectUrl: string;
}): Promise<void> {
  const screenshotsHtml = params.screenshots
    .slice(0, 4)
    .map(
      (url) =>
        `<td style="padding:4px;"><img src="${safeUrl(url)}" alt="Screenshot" style="width:120px;height:200px;object-fit:cover;border-radius:10px;border:1px solid #1e2d45;display:block;" /></td>`,
    )
    .join('');

  const bodyHtml = `
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin-bottom:20px;">
      <tr>
        <td style="width:76px;vertical-align:top;">
          <img src="${safeUrl(params.iconUrl)}" alt="${escapeHtml(params.appName)}" style="width:68px;height:68px;border-radius:16px;object-fit:cover;border:1px solid #1e2d45;display:block;" />
        </td>
        <td style="vertical-align:top;padding-right:12px;">
          <div style="font-size:18px;font-weight:800;color:#ffffff;">${escapeHtml(params.appName)}</div>
          <div style="font-size:13px;color:#94a3b8;margin-top:4px;">المطور: ${escapeHtml(params.developerName)}</div>
          <div style="font-size:12px;color:#64748b;margin-top:4px;font-family:monospace;" dir="ltr">${escapeHtml(params.packageName)} · v${escapeHtml(params.versionName)} (${params.versionCode}) · ${escapeHtml(formatBytes(params.apkSizeBytes))}</div>
        </td>
      </tr>
    </table>

    <p style="margin:0 0 16px;font-size:14px;line-height:1.7;color:#cbd5e1;">${escapeHtml(params.shortDescription)}</p>

    <div style="padding:12px 14px;border-radius:12px;background-color:#081221;border:1px solid #1e2d45;margin-bottom:18px;font-size:13px;color:#cbd5e1;">
      حالة فحص APK: ${params.signatureVerified ? '<strong style="color:#34d399;">التوقيع الرقمي سليم ومتحقق منه</strong>' : '<strong style="color:#fbbf24;">يتطلب تدقيق التوقيع يدوياً</strong>'}
    </div>

    ${screenshotsHtml ? `<div style="margin-bottom:20px;"><div style="font-size:12px;color:#94a3b8;margin-bottom:8px;">صور من داخل التطبيق:</div><table role="presentation" cellpadding="0" cellspacing="0"><tr>${screenshotsHtml}</tr></table></div>` : ''}

    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin-top:16px;">
      <tr>
        <td style="padding:4px 0 4px 4px;" width="50%">
          <a href="${safeUrl(params.reviewUrl)}" style="display:block;text-align:center;padding:12px 16px;border-radius:10px;background-color:#0284c7;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;">فتح صفحة المراجعة</a>
        </td>
        <td style="padding:4px 4px 4px 0;" width="50%">
          <a href="${safeUrl(params.previewUrl)}" style="display:block;text-align:center;padding:12px 16px;border-radius:10px;background-color:#1e293b;color:#e2e8f0;text-decoration:none;font-weight:700;font-size:13px;border:1px solid #334155;">معاينة التطبيق</a>
        </td>
      </tr>
      <tr>
        <td style="padding:6px 0 0 4px;" width="50%">
          <a href="${safeUrl(params.approveUrl)}" style="display:block;text-align:center;padding:12px 16px;border-radius:10px;background-color:#059669;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;">قبول التطبيق</a>
        </td>
        <td style="padding:6px 4px 0 0;" width="50%">
          <a href="${safeUrl(params.rejectUrl)}" style="display:block;text-align:center;padding:12px 16px;border-radius:10px;background-color:#b91c1c;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;">رفض التطبيق</a>
        </td>
      </tr>
    </table>
  `;

  await dispatchAndLogEmail({
    recipientEmail: params.adminEmail,
    subject: `تطبيق جديد بانتظار المراجعة: ${params.appName}`,
    emailType: 'new_app',
    storeAppId: params.storeAppId,
    htmlBody: wrapEmailLayout({
      title: 'تطبيق جديد بانتظار المراجعة',
      subtitle: 'لا يظهر التطبيق للعامة إلا بعد موافقتك اليدوية.',
      bodyHtml,
    }),
  });
}

export async function sendAdminNewUpdateEmail(params: {
  adminEmail: string;
  storeAppId: number;
  storeUpdateId: number;
  appName: string;
  developerName: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  changelog: string;
  apkSizeBytes: number;
  signatureMatches: boolean;
  packageMatches: boolean;
  reviewUrl: string;
  approveUrl: string;
  rejectUrl: string;
}): Promise<void> {
  const bodyHtml = `
    <div style="font-size:17px;font-weight:800;color:#ffffff;margin-bottom:6px;">${escapeHtml(params.appName)} — الإصدار v${escapeHtml(params.versionName)} (${params.versionCode})</div>
    <div style="font-size:13px;color:#94a3b8;margin-bottom:14px;">المطور: ${escapeHtml(params.developerName)} · الحجم: ${escapeHtml(formatBytes(params.apkSizeBytes))}</div>
    <div style="padding:14px;border-radius:12px;background-color:#081221;border:1px solid #1e2d45;margin-bottom:16px;font-size:13px;line-height:1.7;color:#cbd5e1;">
      <strong style="color:#ffffff;display:block;margin-bottom:4px;">وصف التعديلات الجديدة:</strong>
      ${escapeHtml(params.changelog)}
    </div>
    <div style="font-size:12px;color:#cbd5e1;margin-bottom:18px;line-height:1.8;">
      مطابقة اسم الحزمة (${escapeHtml(params.packageName)}): ${params.packageMatches ? '<strong style="color:#34d399;">مطابق</strong>' : '<strong style="color:#f87171;">غير مطابق</strong>'}<br/>
      مطابقة توقيع APK: ${params.signatureMatches ? '<strong style="color:#34d399;">مطابق</strong>' : '<strong style="color:#f87171;">غير مطابق</strong>'}
    </div>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td colspan="2" style="padding-bottom:8px;">
          <a href="${safeUrl(params.reviewUrl)}" style="display:block;text-align:center;padding:12px 16px;border-radius:10px;background-color:#0284c7;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;">فتح لوحة مراجعة التحديث</a>
        </td>
      </tr>
      <tr>
        <td style="padding:0 0 0 4px;" width="50%">
          <a href="${safeUrl(params.approveUrl)}" style="display:block;text-align:center;padding:12px 16px;border-radius:10px;background-color:#059669;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;">قبول التحديث</a>
        </td>
        <td style="padding:0 4px 0 0;" width="50%">
          <a href="${safeUrl(params.rejectUrl)}" style="display:block;text-align:center;padding:12px 16px;border-radius:10px;background-color:#b91c1c;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;">رفض التحديث</a>
        </td>
      </tr>
    </table>
  `;

  await dispatchAndLogEmail({
    recipientEmail: params.adminEmail,
    subject: `تحديث جديد بانتظار المراجعة: ${params.appName} v${params.versionName}`,
    emailType: 'new_update',
    storeAppId: params.storeAppId,
    storeUpdateId: params.storeUpdateId,
    htmlBody: wrapEmailLayout({
      title: 'تحديث جديد بانتظار المراجعة',
      subtitle: 'تم فحص توافق الحزمة والتوقيع ورقم الإصدار تلقائياً.',
      bodyHtml,
    }),
  });
}

export async function sendDeveloperReviewResultEmail(params: {
  developerEmail: string;
  developerName: string;
  storeAppId: number;
  storeUpdateId?: number | null;
  appName: string;
  versionName: string;
  decision: 'approved' | 'rejected';
  isUpdate: boolean;
  rejectionReason?: string | null;
  appUrl: string;
}): Promise<void> {
  const approved = params.decision === 'approved';
  const kind = params.isUpdate ? 'التحديث' : 'التطبيق';
  const subject = approved
    ? `تم قبول ${kind} ونشره في App Builder Store: ${params.appName}`
    : `تم رفض ${kind} في App Builder Store: ${params.appName}`;

  const bodyHtml = `
    <p style="margin:0 0 14px;font-size:14px;color:#e2e8f0;">مرحباً ${escapeHtml(params.developerName)}،</p>
    <p style="margin:0 0 16px;font-size:14px;line-height:1.8;color:#cbd5e1;">
      ${
        approved
          ? `يسعدنا إبلاغك بأن إدارة المتجر وافقت على ${kind} الخاص بك <strong style="color:#ffffff;">${escapeHtml(params.appName)} (v${escapeHtml(params.versionName)})</strong> وأصبح الآن منشوراً ومتاحاً للتحميل داخل App Builder Store.`
          : `نأسف لإبلاغك بأنه لم يتم قبول ${kind} الخاص بك <strong style="color:#ffffff;">${escapeHtml(params.appName)} (v${escapeHtml(params.versionName)})</strong> في هذه المراجعة.`
      }
    </p>
    ${
      !approved && params.rejectionReason
        ? `<div style="padding:14px;border-radius:12px;background-color:#2a1215;border:1px solid #7f1d1d;color:#fecaca;font-size:13px;line-height:1.7;margin-bottom:18px;">
            <strong style="display:block;margin-bottom:4px;color:#fca5a5;">سبب الرفض:</strong>
            ${escapeHtml(params.rejectionReason)}
          </div>`
        : ''
    }
    <a href="${safeUrl(params.appUrl)}" style="display:inline-block;padding:12px 22px;border-radius:10px;background-color:${approved ? '#059669' : '#0284c7'};color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;">
      ${approved ? 'عرض التطبيق في المتجر' : 'فتح قسم تطبيقاتي'}
    </a>
  `;

  await dispatchAndLogEmail({
    recipientEmail: params.developerEmail,
    subject,
    emailType: params.isUpdate
      ? approved
        ? 'update_approved'
        : 'update_rejected'
      : approved
        ? 'app_approved'
        : 'app_rejected',
    storeAppId: params.storeAppId,
    storeUpdateId: params.storeUpdateId ?? null,
    htmlBody: wrapEmailLayout({
      title: approved ? `تم قبول ونشر ${kind}` : `نتيجة مراجعة ${kind}`,
      subtitle: `${params.appName} — v${params.versionName}`,
      bodyHtml,
    }),
  });
}
