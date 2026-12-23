import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  BuildDiagnostic,
  IdeProjectMetadata,
  ProjectFile,
  ProjectSigningConfig,
} from '../types/app-builder.ts';

export const plans = pgTable('plans', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  nameAr: text('name_ar').notNull(),
  nameEn: text('name_en').notNull(),
  descriptionAr: text('description_ar').notNull(),
  priceMonthly: integer('price_monthly').notNull().default(0),
  maxProjects: integer('max_projects').notNull().default(10),
  maxAiGenerations: integer('max_ai_generations').notNull().default(20),
  maxBuildsPerMonth: integer('max_builds_per_month').notNull().default(50),
  allowAabExport: boolean('allow_aab_export').notNull().default(true),
  allowCustomCode: boolean('allow_custom_code').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').unique(),
  email: text('email').notNull().unique(),
  username: text('username').notNull(),
  passwordHash: text('password_hash'),
  avatarUrl: text('avatar_url'),
  role: text('role').notNull().default('user'),
  status: text('status').notNull().default('active'),
  planId: integer('plan_id')
    .references(() => plans.id)
    .notNull(),
  aiCreditsUsed: integer('ai_credits_used').notNull().default(0),
  buildsThisMonth: integer('builds_this_month').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const templates = pgTable('templates', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  stack: text('stack').notNull().default('kotlin'),
  titleAr: text('title_ar').notNull(),
  titleEn: text('title_en').notNull(),
  category: text('category').notNull(),
  descriptionAr: text('description_ar').notNull(),
  previewImage: text('preview_image').notNull(),
  accentColor: text('accent_color').notNull().default('#10B981'),
  files: jsonb('files').$type<ProjectFile[]>().notNull().default([]),
  appConfig: jsonb('app_config').$type<IdeProjectMetadata>().notNull(),
  isActive: boolean('is_active').notNull().default(true),
  usageCount: integer('usage_count').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const projects = pgTable(
  'projects',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    templateId: integer('template_id').references(() => templates.id, {
      onDelete: 'set null',
    }),
    name: text('name').notNull(),
    stack: text('stack').notNull().default('kotlin'),
    packageName: text('package_name').notNull(),
    versionName: text('version_name').notNull().default('1.0.0'),
    versionCode: integer('version_code').notNull().default(1),
    status: text('status').notNull().default('draft'),
    files: jsonb('files').$type<ProjectFile[]>().notNull().default([]),
    signingConfig: jsonb('signing_config').$type<ProjectSigningConfig | null>(),
    analyticsSecret: text('analytics_secret'),
    appConfig: jsonb('app_config').$type<IdeProjectMetadata>().notNull(),
    lastSavedAt: timestamp('last_saved_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('projects_user_package_unique').on(table.userId, table.packageName),
  ],
);

export const builds = pgTable('builds', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  stack: text('stack').notNull().default('kotlin'),
  format: text('format').notNull().default('apk'),
  buildMode: text('build_mode').notNull().default('release'),
  signedWithCustomKey: boolean('signed_with_custom_key').notNull().default(false),
  appName: text('app_name').notNull(),
  packageName: text('package_name').notNull(),
  versionName: text('version_name').notNull(),
  versionCode: integer('version_code').notNull(),
  status: text('status').notNull().default('queued'),
  progress: integer('progress').notNull().default(0),
  fileName: text('file_name'),
  fileSizeBytes: integer('file_size_bytes'),
  sha256: text('sha256'),
  buildLogs: text('build_logs'),
  diagnostics: jsonb('diagnostics').$type<BuildDiagnostic[]>().notNull().default([]),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  completedAt: timestamp('completed_at'),
});

export const ads = pgTable('ads', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  placement: text('placement').notNull().default('landing_banner'),
  targetUrl: text('target_url').notNull(),
  badgeText: text('badge_text').notNull().default('App Builder'),
  isActive: boolean('is_active').notNull().default(true),
  clicks: integer('clicks').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const supportTickets = pgTable('support_tickets', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  email: text('email').notNull(),
  subject: text('subject').notNull(),
  message: text('message').notNull(),
  category: text('category').notNull().default('general'),
  status: text('status').notNull().default('open'),
  adminReply: text('admin_reply'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const passwordResets = pgTable('password_resets', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const adminCredentials = pgTable('admin_credentials', {
  id: serial('id').primaryKey(),
  adminEmail: text('admin_email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  claimedAt: timestamp('claimed_at').defaultNow().notNull(),
});

export const appNotifications = pgTable('app_notifications', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  imageUrl: text('image_url'),
  notificationType: text('notification_type').notNull().default('general'),
  updateVersionCode: integer('update_version_code'),
  isMandatory: boolean('is_mandatory').notNull().default(false),
  downloadUrl: text('download_url'),
  sentCount: integer('sent_count').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const appDevices = pgTable('app_devices', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  packageName: text('package_name').notNull(),
  deviceId: text('device_id').notNull(),
  deviceHash: text('device_hash'),
  platform: text('platform').notNull().default('android'),
  isPreview: boolean('is_preview').notNull().default(false),
  notificationsEnabled: boolean('notifications_enabled').notNull().default(false),
  installedVersionCode: integer('installed_version_code').notNull().default(1),
  installedIdentityVersion: integer('installed_identity_version').notNull().default(1),
  lastOtaVersion: integer('last_ota_version').notNull().default(1),
  lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const appAnalyticsEvents = pgTable('app_analytics_events', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  deviceId: text('device_id').notNull(),
  deviceHash: text('device_hash'),
  eventId: text('event_id'),
  isPreview: boolean('is_preview').notNull().default(false),
  eventType: text('event_type').notNull(),
  meta: jsonb('meta').$type<Record<string, unknown> | null>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const dailyStats = pgTable('daily_stats', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  day: text('day').notNull(),
  opens: integer('opens').notNull().default(0),
  interactions: integer('interactions').notNull().default(0),
  installs: integer('installs').notNull().default(0),
  notifDelivered: integer('notif_delivered').notNull().default(0),
  otaApplied: integer('ota_applied').notNull().default(0),
  videoRotations: integer('video_rotations').notNull().default(0),
  updatePrompts: integer('update_prompts').notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const deletionAuditLogs = pgTable('deletion_audit_logs', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  packageName: text('package_name').notNull(),
  deletedByUserId: integer('deleted_by_user_id').notNull(),
  deletedAt: timestamp('deleted_at').defaultNow().notNull(),
  summary: text('summary').notNull().default('hard_delete'),
});

export const mediaAssets = pgTable('media_assets', {
  id: serial('id').primaryKey(),
  fileName: text('file_name').notNull().unique(),
  ownerUserId: integer('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
  projectId: integer('project_id').references(() => projects.id, { onDelete: 'set null' }),
  purpose: text('purpose').notNull().default('asset'),
  mimeType: text('mime_type').notNull().default('image/png'),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: text('sha256').notNull(),
  dataBase64: text('data_base64').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const storeApps = pgTable('store_apps', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  ownerUserId: integer('owner_user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  developerName: text('developer_name').notNull(),
  developerEmail: text('developer_email').notNull(),
  appName: text('app_name').notNull(),
  shortDescription: text('short_description').notNull(),
  fullDescription: text('full_description').notNull(),
  category: text('category').notNull().default('tools'),
  iconUrl: text('icon_url').notNull(),
  iconThumbUrl: text('icon_thumb_url'),
  screenshots: jsonb('screenshots').$type<string[]>().notNull().default([]),
  packageName: text('package_name').notNull(),
  versionName: text('version_name').notNull(),
  versionCode: integer('version_code').notNull().default(1),
  apkFileName: text('apk_file_name').notNull(),
  apkSizeBytes: integer('apk_size_bytes').notNull().default(0),
  apkSha256: text('apk_sha256').notNull(),
  signingCertSha256: text('signing_cert_sha256'),
  minSdk: integer('min_sdk'),
  targetSdk: integer('target_sdk'),
  inspectionReport: jsonb('inspection_report').$type<Record<string, unknown> | null>(),
  status: text('status').notNull().default('pending_review'),
  isFeatured: boolean('is_featured').notNull().default(false),
  rejectionReason: text('rejection_reason'),
  reviewNote: text('review_note'),
  reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  reviewedAt: timestamp('reviewed_at'),
  downloadsCount: integer('downloads_count').notNull().default(0),
  latestChangelog: text('latest_changelog'),
  publishedAt: timestamp('published_at'),
  lastUpdatedAt: timestamp('last_updated_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const storeAppUpdates = pgTable('store_app_updates', {
  id: serial('id').primaryKey(),
  storeAppId: integer('store_app_id')
    .references(() => storeApps.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUserId: integer('owner_user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  packageName: text('package_name').notNull(),
  versionName: text('version_name').notNull(),
  versionCode: integer('version_code').notNull(),
  changelog: text('changelog').notNull(),
  apkFileName: text('apk_file_name').notNull(),
  apkSizeBytes: integer('apk_size_bytes').notNull().default(0),
  apkSha256: text('apk_sha256').notNull(),
  signingCertSha256: text('signing_cert_sha256'),
  minSdk: integer('min_sdk'),
  targetSdk: integer('target_sdk'),
  inspectionReport: jsonb('inspection_report').$type<Record<string, unknown> | null>(),
  packageMatches: boolean('package_matches').notNull().default(false),
  signatureMatches: boolean('signature_matches').notNull().default(false),
  versionCodeHigher: boolean('version_code_higher').notNull().default(false),
  status: text('status').notNull().default('pending_review'),
  rejectionReason: text('rejection_reason'),
  reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const storeEmailLogs = pgTable('store_email_logs', {
  id: serial('id').primaryKey(),
  recipientEmail: text('recipient_email').notNull(),
  subject: text('subject').notNull(),
  emailType: text('email_type').notNull(),
  storeAppId: integer('store_app_id').references(() => storeApps.id, { onDelete: 'set null' }),
  storeUpdateId: integer('store_update_id').references(() => storeAppUpdates.id, { onDelete: 'set null' }),
  status: text('status').notNull().default('queued_no_smtp'),
  errorMessage: text('error_message'),
  htmlBody: text('html_body').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const storeActionTokens = pgTable('store_action_tokens', {
  id: serial('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  storeAppId: integer('store_app_id').references(() => storeApps.id, { onDelete: 'cascade' }),
  storeUpdateId: integer('store_update_id').references(() => storeAppUpdates.id, { onDelete: 'cascade' }),
  action: text('action').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const storeStagedApks = pgTable('store_staged_apks', {
  id: serial('id').primaryKey(),
  uploadToken: text('upload_token').notNull().unique(),
  ownerUserId: integer('owner_user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  apkFileName: text('apk_file_name').notNull(),
  originalFileName: text('original_file_name').notNull(),
  apkSizeBytes: integer('apk_size_bytes').notNull(),
  apkSha256: text('apk_sha256').notNull(),
  packageName: text('package_name').notNull(),
  versionName: text('version_name').notNull(),
  versionCode: integer('version_code').notNull(),
  signingCertSha256: text('signing_cert_sha256'),
  minSdk: integer('min_sdk'),
  targetSdk: integer('target_sdk'),
  inspectionReport: jsonb('inspection_report').$type<Record<string, unknown> | null>(),
  consumed: boolean('consumed').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

