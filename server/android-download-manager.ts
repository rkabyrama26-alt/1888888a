function escapeJavaString(value: string): string {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '')
    .replace(/\n/g, '\\n');
}

export function buildDownloadServiceJavaSource(opts: {
  packageName: string;
  appName: string;
}): string {
  const pkg = opts.packageName;
  const appName = escapeJavaString(opts.appName || 'AppBuilder');

  return `package ${pkg};

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.MimeTypeMap;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLDecoder;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONObject;

public final class AppBuilderDownloadService extends Service {
  public static final String ACTION_START = "${escapeJavaString(pkg)}.DL_START";
  public static final String ACTION_PAUSE = "${escapeJavaString(pkg)}.DL_PAUSE";
  public static final String ACTION_RESUME = "${escapeJavaString(pkg)}.DL_RESUME";
  public static final String ACTION_CANCEL = "${escapeJavaString(pkg)}.DL_CANCEL";
  public static final String ACTION_RETRY = "${escapeJavaString(pkg)}.DL_RETRY";
  public static final String ACTION_OPEN_UI = "${escapeJavaString(pkg)}.DL_OPEN_UI";
  public static final String EXTRA_OPEN_DOWNLOADS_UI = "ab_open_downloads_ui";
  public static final String EXTRA_ID = "ab_dl_id";
  public static final String EXTRA_URL = "ab_dl_url";
  public static final String EXTRA_FILENAME = "ab_dl_filename";
  public static final String EXTRA_MIME = "ab_dl_mime";
  public static final String EXTRA_FORCE = "ab_dl_force";
  public static final String EXTRA_USER_AGENT = "ab_dl_ua";
  public static final String DOWNLOADS_DIR_NAME = "ab_downloads";

  private static final String CHANNEL_PROGRESS = "ab_downloads_progress_ch";
  private static final String CHANNEL_EVENTS = "ab_downloads_events_ch";
  private static final int SUMMARY_NOTIF_ID = 8600;
  private static final int BASE_NOTIF_ID = 8610;
  private static final int MAX_CONCURRENT = 3;
  private static final int MAX_HISTORY = 100;
  private static final int MAX_REDIRECTS = 6;
  private static final int BUFFER_SIZE = 64 * 1024;
  private static final String PREFS = "appbuilder_downloads_prefs";
  private static final String PREF_HISTORY = "ab_download_history_json";
  private static final String PREF_TREE_URI = "ab_dl_tree_uri";
  private static final String PREF_TREE_NAME = "ab_dl_tree_name";
  private static final String APP_FOLDER = "${appName}";

  public interface UpdateListener {
    void onDownloadUpdated(JSONObject record);
  }

  private static final class DownloadItem {
    final String id;
    String url;
    String fileName;
    String mimeType;
    String userAgent;
    long downloadedBytes;
    long totalBytes;
    long speedBps;
    int progress;
    String status; // queued, downloading, paused, waiting_network, completed, failed, cancelled
    boolean resumable;
    String etag;
    String lastModified;
    String partPath;
    String savedUri;
    String savedPath;
    String errorMessage;
    long createdAt;
    long updatedAt;
    int notifId;
    final AtomicBoolean pauseRequested = new AtomicBoolean(false);
    final AtomicBoolean cancelRequested = new AtomicBoolean(false);
    volatile boolean networkDropPaused = false;
    volatile long lastEmitMs = 0L;

    DownloadItem(String id, String url, String fileName, String mimeType, String userAgent, int notifId) {
      this.id = id;
      this.url = url;
      this.fileName = fileName;
      this.mimeType = mimeType;
      this.userAgent = userAgent == null ? "" : userAgent;
      this.status = "queued";
      this.resumable = false;
      this.totalBytes = -1L;
      this.createdAt = System.currentTimeMillis();
      this.updatedAt = this.createdAt;
      this.notifId = notifId;
    }

    JSONObject toJson() {
      JSONObject o = new JSONObject();
      try {
        o.put("id", id);
        o.put("url", url == null ? "" : url);
        o.put("fileName", fileName == null ? "file" : fileName);
        o.put("mimeType", mimeType == null ? "application/octet-stream" : mimeType);
        o.put("downloadedBytes", Math.max(0L, downloadedBytes));
        o.put("totalBytes", totalBytes);
        o.put("speedBps", Math.max(0L, speedBps));
        o.put("progress", Math.max(0, Math.min(100, progress)));
        o.put("status", status == null ? "queued" : status);
        o.put("resumable", resumable);
        o.put("etag", etag == null ? "" : etag);
        o.put("lastModified", lastModified == null ? "" : lastModified);
        o.put("partPath", partPath == null ? "" : partPath);
        o.put("savedUri", savedUri == null ? "" : savedUri);
        o.put("savedPath", savedPath == null ? "" : savedPath);
        o.put("errorMessage", errorMessage == null ? "" : errorMessage);
        o.put("createdAt", createdAt);
        o.put("updatedAt", updatedAt);
        o.put("notifId", notifId);
        o.put("downloadedFormatted", formatBytes(downloadedBytes));
        o.put("totalFormatted", totalBytes > 0 ? formatBytes(totalBytes) : "غير معروف");
        o.put("speedFormatted", formatSpeed(speedBps));
      } catch (Throwable ignored) {}
      return o;
    }

    static DownloadItem fromJson(JSONObject o) {
      if (o == null) return null;
      String id = o.optString("id", "");
      String url = o.optString("url", "");
      if (id.isEmpty() || url.isEmpty()) return null;
      DownloadItem d = new DownloadItem(
        id,
        url,
        o.optString("fileName", "file"),
        o.optString("mimeType", "application/octet-stream"),
        "",
        o.optInt("notifId", allocateNotifId())
      );
      d.downloadedBytes = Math.max(0L, o.optLong("downloadedBytes", 0L));
      d.totalBytes = o.optLong("totalBytes", -1L);
      d.speedBps = 0L;
      d.progress = Math.max(0, Math.min(100, o.optInt("progress", 0)));
      d.status = o.optString("status", "paused");
      if ("downloading".equals(d.status) || "queued".equals(d.status)) {
        d.status = d.resumable || d.downloadedBytes > 0 ? "paused" : "failed";
      }
      d.resumable = o.optBoolean("resumable", false);
      d.etag = o.optString("etag", "");
      d.lastModified = o.optString("lastModified", "");
      d.partPath = o.optString("partPath", "");
      d.savedUri = o.optString("savedUri", "");
      d.savedPath = o.optString("savedPath", "");
      d.errorMessage = o.optString("errorMessage", "");
      d.createdAt = o.optLong("createdAt", System.currentTimeMillis());
      d.updatedAt = o.optLong("updatedAt", d.createdAt);
      return d;
    }
  }

  private static final Object LOCK = new Object();
  private static final Map<String, DownloadItem> items = new LinkedHashMap<>();
  private static final ConcurrentHashMap<String, Boolean> activeTasks = new ConcurrentHashMap<>();
  private static final Handler MAIN = new Handler(Looper.getMainLooper());
  private static ExecutorService executor = Executors.newFixedThreadPool(MAX_CONCURRENT);
  private static volatile boolean loadedFromPrefs = false;
  private static int nextNotifCounter = 1;
  private static volatile UpdateListener uiListener = null;
  private static WeakReference<Dialog> activeDialogRef = null;
  private static volatile boolean networkCallbackRegistered = false;
  private static ConnectivityManager.NetworkCallback networkCallback = null;
  private static volatile AppBuilderDownloadService runningService = null;

  private static int allocateNotifId() {
    synchronized (LOCK) {
      int n = BASE_NOTIF_ID + (nextNotifCounter++ % 500);
      return n;
    }
  }

  private static String normalizeUrl(String rawUrl) {
    if (rawUrl == null) return "";
    String trimmed = rawUrl.trim();
    int hash = trimmed.indexOf('#');
    if (hash >= 0) trimmed = trimmed.substring(0, hash);
    return trimmed;
  }

  private static boolean isValidHttpUrl(String rawUrl) {
    if (rawUrl == null) return false;
    String lower = rawUrl.trim().toLowerCase(Locale.US);
    return lower.startsWith("http://") || lower.startsWith("https://");
  }

  private static void ensureLoaded(Context ctx) {
    if (loadedFromPrefs || ctx == null) return;
    synchronized (LOCK) {
      if (loadedFromPrefs) return;
      loadedFromPrefs = true;
      try {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = sp.getString(PREF_HISTORY, "[]");
        JSONArray arr = new JSONArray(raw);
        for (int i = 0; i < arr.length(); i++) {
          DownloadItem item = DownloadItem.fromJson(arr.optJSONObject(i));
          if (item != null) items.put(item.id, item);
        }
      } catch (Throwable ignored) {}
    }
  }

  private static void persistHistory(Context ctx) {
    if (ctx == null) return;
    try {
      JSONArray arr = new JSONArray();
      synchronized (LOCK) {
        List<DownloadItem> list = new ArrayList<>(items.values());
        Collections.sort(list, (a, b) -> Long.compare(b.createdAt, a.createdAt));
        int count = 0;
        for (DownloadItem d : list) {
          if (count >= MAX_HISTORY) break;
          if ("cancelled".equals(d.status)) continue;
          arr.put(d.toJson());
          count++;
        }
      }
      ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        .edit()
        .putString(PREF_HISTORY, arr.toString())
        .apply();
    } catch (Throwable ignored) {}
  }

  private static void notifyUpdate(Context ctx, DownloadItem item, boolean forcePersist) {
    if (item == null) return;
    item.updatedAt = System.currentTimeMillis();
    final JSONObject json = item.toJson();
    if (forcePersist) persistHistory(ctx);
    MAIN.post(() -> {
      try {
        if (uiListener != null) uiListener.onDownloadUpdated(json);
      } catch (Throwable ignored) {}
      try {
        AppBuilderRuntime.dispatchDownloadUpdateEvent(json.toString());
      } catch (Throwable ignored) {}
    });
  }

  private static void ensureChannels(Context ctx) {
    if (Build.VERSION.SDK_INT < 26 || ctx == null) return;
    try {
      NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm == null) return;
      if (nm.getNotificationChannel(CHANNEL_PROGRESS) == null) {
        NotificationChannel ch = new NotificationChannel(
          CHANNEL_PROGRESS,
          "التحميلات الجارية",
          NotificationManager.IMPORTANCE_LOW
        );
        ch.setDescription("عرض تقدم التحميلات النشطة وسرعة التنزيل");
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
      }
      if (nm.getNotificationChannel(CHANNEL_EVENTS) == null) {
        NotificationChannel ch2 = new NotificationChannel(
          CHANNEL_EVENTS,
          "حالة التحميلات",
          NotificationManager.IMPORTANCE_DEFAULT
        );
        ch2.setDescription("إشعارات اكتمال التحميل أو فشله");
        nm.createNotificationChannel(ch2);
      }
    } catch (Throwable ignored) {}
  }

  private static boolean canPostNotifications(Context ctx) {
    if (ctx == null) return false;
    if (Build.VERSION.SDK_INT >= 33) {
      try {
        return ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED;
      } catch (Throwable ignored) {
        return false;
      }
    }
    return true;
  }

  private static boolean isOnline(Context ctx) {
    try {
      ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
      if (cm == null) return true;
      if (Build.VERSION.SDK_INT >= 23) {
        Network net = cm.getActiveNetwork();
        if (net == null) return false;
        NetworkCapabilities caps = cm.getNetworkCapabilities(net);
        return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
      }
      android.net.NetworkInfo info = cm.getActiveNetworkInfo();
      return info != null && info.isConnected();
    } catch (Throwable ignored) {
      return true;
    }
  }

  private static String sanitizeFileName(String name) {
    String clean = name == null ? "" : name.trim();
    try { clean = URLDecoder.decode(clean, "UTF-8"); } catch (Throwable ignored) {}
    clean = clean.replaceAll("[\\\\/:*?\\"<>|\\\\r\\\\n\\\\t]+", "_");
    clean = clean.replaceAll("^\\\\.+", "");
    if (clean.isEmpty()) clean = "download_" + System.currentTimeMillis();
    if (clean.length() > 140) {
      int dot = clean.lastIndexOf('.');
      if (dot > 0 && clean.length() - dot <= 10) {
        clean = clean.substring(0, 128) + clean.substring(dot);
      } else {
        clean = clean.substring(0, 140);
      }
    }
    return clean;
  }

  private static String guessFileName(String url, String contentDisposition, String mimeType) {
    if (contentDisposition != null && !contentDisposition.isEmpty()) {
      String lower = contentDisposition.toLowerCase(Locale.US);
      int idxUtf = lower.indexOf("filename*=");
      if (idxUtf >= 0) {
        String sub = contentDisposition.substring(idxUtf + 10).trim();
        int semi = sub.indexOf(';');
        if (semi >= 0) sub = sub.substring(0, semi).trim();
        int tick = sub.lastIndexOf("''");
        if (tick >= 0) sub = sub.substring(tick + 2);
        sub = sub.replaceAll("^\\"|\\"$", "");
        if (!sub.isEmpty()) return sanitizeFileName(sub);
      }
      int idx = lower.indexOf("filename=");
      if (idx >= 0) {
        String sub = contentDisposition.substring(idx + 9).trim();
        int semi = sub.indexOf(';');
        if (semi >= 0) sub = sub.substring(0, semi).trim();
        sub = sub.replaceAll("^\\"|\\"$", "");
        if (!sub.isEmpty()) return sanitizeFileName(sub);
      }
    }
    try {
      String path = Uri.parse(url).getLastPathSegment();
      if (path != null && !path.trim().isEmpty()) {
        String cleaned = sanitizeFileName(path);
        if (cleaned.contains(".") || mimeType == null || mimeType.isEmpty()) {
          return cleaned;
        }
        String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType);
        if (ext != null && !ext.isEmpty()) return cleaned + "." + ext;
        return cleaned;
      }
    } catch (Throwable ignored) {}
    String ext = (mimeType != null && !mimeType.isEmpty())
      ? MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType)
      : null;
    return "file_" + System.currentTimeMillis() + (ext != null && !ext.isEmpty() ? "." + ext : "");
  }

  private static String normalizeMime(String mimeType, String fileName) {
    String m = mimeType == null ? "" : mimeType.split(";")[0].trim().toLowerCase(Locale.US);
    if (!m.isEmpty() && !"application/octet-stream".equals(m)) return m;
    if (fileName != null) {
      int dot = fileName.lastIndexOf('.');
      if (dot > 0 && dot < fileName.length() - 1) {
        String ext = fileName.substring(dot + 1).toLowerCase(Locale.US);
        String guessed = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        if (guessed != null && !guessed.isEmpty()) return guessed;
        if ("apk".equals(ext)) return "application/vnd.android.package-archive";
        if ("pdf".equals(ext)) return "application/pdf";
        if ("zip".equals(ext)) return "application/zip";
        if ("mp4".equals(ext)) return "video/mp4";
        if ("mp3".equals(ext)) return "audio/mpeg";
        if ("webp".equals(ext)) return "image/webp";
      }
    }
    return m.isEmpty() ? "application/octet-stream" : m;
  }

  private static String formatBytes(long bytes) {
    if (bytes < 0) return "0 B";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return String.format(Locale.US, "%.1f KB", bytes / 1024.0);
    if (bytes < 1024L * 1024L * 1024L) return String.format(Locale.US, "%.2f MB", bytes / (1024.0 * 1024.0));
    return String.format(Locale.US, "%.2f GB", bytes / (1024.0 * 1024.0 * 1024.0));
  }

  private static String formatSpeed(long bps) {
    if (bps <= 0) return "";
    return formatBytes(bps) + "/s";
  }

  private static boolean doesSavedFileExist(Context ctx, DownloadItem item) {
    if (ctx == null || item == null) return false;
    if (item.savedPath != null && !item.savedPath.isEmpty()) {
      File f = new File(item.savedPath);
      if (f.exists() && f.length() > 0) return true;
    }
    if (item.savedUri != null && !item.savedUri.isEmpty()) {
      try {
        Uri uri = Uri.parse(item.savedUri);
        try (ParcelFileDescriptor pfd = ctx.getContentResolver().openFileDescriptor(uri, "r")) {
          if (pfd != null) return true;
        }
      } catch (Throwable ignored) {}
    }
    return false;
  }

  // ===== Public Static API (called by AppBuilderRuntime & JS bridge) =====

  public static String extractFileName(String url, String contentDisposition, String mimeType) {
    return guessFileName(url, contentDisposition, mimeType);
  }

  public static String enqueueDownload(
      Context ctx,
      String rawUrl,
      String suggestedFileName,
      String mimeType,
      String userAgent,
      boolean force
  ) {
    JSONObject res = new JSONObject();
    try {
      if (ctx == null) {
        res.put("ok", false);
        res.put("error", "تعذر الوصول إلى سياق التطبيق.");
        return res.toString();
      }
      ensureLoaded(ctx);
      String url = normalizeUrl(rawUrl);
      if (!isValidHttpUrl(url)) {
        res.put("ok", false);
        res.put("error", "الرابط غير مدعوم. يجب أن يبدأ بـ http:// أو https://");
        return res.toString();
      }

      // Duplicate prevention
      if (!force) {
        synchronized (LOCK) {
          for (DownloadItem existing : items.values()) {
            if (!url.equals(existing.url)) continue;
            if ("downloading".equals(existing.status) || "queued".equals(existing.status) || "paused".equals(existing.status) || "waiting_network".equals(existing.status)) {
              res.put("ok", true);
              res.put("duplicate", true);
              res.put("id", existing.id);
              res.put("status", existing.status);
              res.put("message", "هذا الملف قيد التحميل بالفعل.");
              res.put("item", existing.toJson());
              return res.toString();
            }
            if ("completed".equals(existing.status) && doesSavedFileExist(ctx, existing)) {
              res.put("ok", true);
              res.put("duplicate", true);
              res.put("id", existing.id);
              res.put("status", "completed");
              res.put("message", "تم تحميل هذا الملف مسبقاً.");
              res.put("item", existing.toJson());
              return res.toString();
            }
          }
        }
      }

      String id = "dl_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
      String safeMime = normalizeMime(mimeType, suggestedFileName);
      String name = (suggestedFileName != null && !suggestedFileName.trim().isEmpty())
        ? sanitizeFileName(suggestedFileName)
        : guessFileName(url, null, safeMime);
      DownloadItem item = new DownloadItem(id, url, name, safeMime, userAgent, allocateNotifId());
      File partDir = new File(ctx.getFilesDir(), "ab_dl_parts");
      partDir.mkdirs();
      item.partPath = new File(partDir, id + ".part").getAbsolutePath();

      synchronized (LOCK) {
        items.put(id, item);
      }
      persistHistory(ctx);
      notifyUpdate(ctx, item, false);

      Intent svc = new Intent(ctx, AppBuilderDownloadService.class);
      svc.setAction(ACTION_START);
      svc.putExtra(EXTRA_ID, id);
      svc.putExtra(EXTRA_URL, url);
      svc.putExtra(EXTRA_FILENAME, name);
      svc.putExtra(EXTRA_MIME, safeMime);
      svc.putExtra(EXTRA_USER_AGENT, userAgent == null ? "" : userAgent);
      svc.putExtra(EXTRA_FORCE, force);
      startServiceCompat(ctx, svc);

      res.put("ok", true);
      res.put("duplicate", false);
      res.put("id", id);
      res.put("status", "queued");
      res.put("item", item.toJson());
      return res.toString();
    } catch (Throwable t) {
      try {
        res.put("ok", false);
        res.put("error", "تعذر بدء التحميل: " + (t.getMessage() == null ? "خطأ غير متوقع" : t.getMessage()));
      } catch (Throwable ignored) {}
      return res.toString();
    }
  }

  public static void sendAction(Context ctx, String action, String id) {
    if (ctx == null || action == null || id == null || id.isEmpty()) return;
    ensureLoaded(ctx);
    Intent svc = new Intent(ctx, AppBuilderDownloadService.class);
    svc.setAction(action);
    svc.putExtra(EXTRA_ID, id);
    startServiceCompat(ctx, svc);
  }

  private static void startServiceCompat(Context ctx, Intent intent) {
    try {
      if (Build.VERSION.SDK_INT >= 26) {
        ctx.startForegroundService(intent);
      } else {
        ctx.startService(intent);
      }
    } catch (Throwable ignored) {
      try { ctx.startService(intent); } catch (Throwable ignored2) {}
    }
  }

  public static String listDownloadsJson(Context ctx) {
    ensureLoaded(ctx);
    JSONArray arr = new JSONArray();
    synchronized (LOCK) {
      List<DownloadItem> list = new ArrayList<>(items.values());
      Collections.sort(list, (a, b) -> Long.compare(b.createdAt, a.createdAt));
      for (DownloadItem d : list) arr.put(d.toJson());
    }
    return arr.toString();
  }

  public static boolean removeDownload(Context ctx, String id) {
    if (ctx == null || id == null || id.isEmpty()) return false;
    ensureLoaded(ctx);
    DownloadItem removed;
    synchronized (LOCK) {
      removed = items.remove(id);
    }
    if (removed == null) return false;
    removed.cancelRequested.set(true);
    try {
      if (removed.partPath != null && !removed.partPath.isEmpty()) {
        new File(removed.partPath).delete();
      }
    } catch (Throwable ignored) {}
    try {
      NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) nm.cancel(removed.notifId);
    } catch (Throwable ignored) {}
    persistHistory(ctx);
    JSONObject ev = removed.toJson();
    try { ev.put("status", "removed"); } catch (Throwable ignored) {}
    final String payload = ev.toString();
    MAIN.post(() -> {
      try { if (uiListener != null) uiListener.onDownloadUpdated(ev); } catch (Throwable ignored) {}
      try { AppBuilderRuntime.dispatchDownloadUpdateEvent(payload); } catch (Throwable ignored) {}
    });
    return true;
  }

  public static int clearCompleted(Context ctx) {
    if (ctx == null) return 0;
    ensureLoaded(ctx);
    int removedCount = 0;
    List<String> toRemove = new ArrayList<>();
    synchronized (LOCK) {
      for (DownloadItem d : items.values()) {
        if ("completed".equals(d.status) || "cancelled".equals(d.status)) {
          toRemove.add(d.id);
        }
      }
      for (String id : toRemove) {
        items.remove(id);
        removedCount++;
      }
    }
    persistHistory(ctx);
    return removedCount;
  }

  public static void savePickedFolder(Context ctx, Uri treeUri) {
    if (ctx == null || treeUri == null) return;
    try {
      String displayName = treeUri.getLastPathSegment();
      if (displayName != null) {
        int colon = displayName.indexOf(':');
        if (colon >= 0 && colon < displayName.length() - 1) {
          displayName = displayName.substring(colon + 1);
        }
      }
      if (displayName == null || displayName.isEmpty()) displayName = "مجلد مخصص";
      ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        .edit()
        .putString(PREF_TREE_URI, treeUri.toString())
        .putString(PREF_TREE_NAME, displayName)
        .apply();
    } catch (Throwable ignored) {}
  }

  public static String getFolderInfoJson(Context ctx) {
    JSONObject o = new JSONObject();
    try {
      if (ctx != null) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String uri = sp.getString(PREF_TREE_URI, "");
        String name = sp.getString(PREF_TREE_NAME, "");
        o.put("custom", !uri.isEmpty());
        o.put("uri", uri);
        o.put("name", uri.isEmpty() ? ("Downloads/" + APP_FOLDER) : name);
      } else {
        o.put("custom", false);
        o.put("uri", "");
        o.put("name", "Downloads/" + APP_FOLDER);
      }
    } catch (Throwable ignored) {}
    return o.toString();
  }

  public static void resetFolder(Context ctx) {
    if (ctx == null) return;
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .remove(PREF_TREE_URI)
      .remove(PREF_TREE_NAME)
      .apply();
  }

  private static Uri resolveShareableUri(Context ctx, DownloadItem item) {
    if (ctx == null || item == null) return null;
    if (item.savedUri != null && !item.savedUri.isEmpty()) {
      try {
        Uri u = Uri.parse(item.savedUri);
        if ("content".equals(u.getScheme())) return u;
      } catch (Throwable ignored) {}
    }
    if (item.savedPath != null && !item.savedPath.isEmpty()) {
      File f = new File(item.savedPath);
      if (f.exists()) {
        try {
          File dlRoot = new File(ctx.getFilesDir(), DOWNLOADS_DIR_NAME);
          String dlCanon = dlRoot.getCanonicalPath();
          String fileCanon = f.getCanonicalPath();
          if (fileCanon.startsWith(dlCanon + File.separator)) {
            return Uri.parse("content://" + ctx.getPackageName() + ".abshareprovider/d/" + Uri.encode(f.getName()));
          }
          // Copy fallback into ab_share for safe content:// URI exposure
          File shareRoot = new File(ctx.getCacheDir(), "ab_share");
          shareRoot.mkdirs();
          File copy = new File(shareRoot, sanitizeFileName(item.fileName));
          try (InputStream in = new FileInputStream(f); OutputStream out = new FileOutputStream(copy)) {
            byte[] buf = new byte[BUFFER_SIZE];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
          }
          return Uri.parse("content://" + ctx.getPackageName() + ".abshareprovider/" + Uri.encode(copy.getName()));
        } catch (Throwable ignored) {}
      }
    }
    return null;
  }

  public static boolean openDownload(Context ctx, String id) {
    if (ctx == null || id == null || id.isEmpty()) return false;
    ensureLoaded(ctx);
    DownloadItem item;
    synchronized (LOCK) { item = items.get(id); }
    if (item == null || !"completed".equals(item.status)) return false;
    Uri uri = resolveShareableUri(ctx, item);
    if (uri == null) return false;
    try {
      Intent viewIntent = new Intent(Intent.ACTION_VIEW);
      viewIntent.setDataAndType(uri, item.mimeType == null || item.mimeType.isEmpty() ? "*/*" : item.mimeType);
      viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
      ctx.startActivity(Intent.createChooser(viewIntent, "فتح الملف بواسطة").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      return true;
    } catch (Throwable ignored) {
      return false;
    }
  }

  public static boolean shareDownload(Context ctx, String id) {
    if (ctx == null || id == null || id.isEmpty()) return false;
    ensureLoaded(ctx);
    DownloadItem item;
    synchronized (LOCK) { item = items.get(id); }
    if (item == null || !"completed".equals(item.status)) return false;
    Uri uri = resolveShareableUri(ctx, item);
    if (uri == null) return false;
    try {
      Intent share = new Intent(Intent.ACTION_SEND);
      share.setType(item.mimeType == null || item.mimeType.isEmpty() ? "*/*" : item.mimeType);
      share.putExtra(Intent.EXTRA_STREAM, uri);
      share.setClipData(ClipData.newRawUri(item.fileName, uri));
      share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      Intent chooser = Intent.createChooser(share, "مشاركة الملف");
      chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      ctx.startActivity(chooser);
      return true;
    } catch (Throwable ignored) {
      return false;
    }
  }

  // ===== Service Lifecycle =====

  @Override
  public void onCreate() {
    super.onCreate();
    runningService = this;
    ensureLoaded(this);
    ensureChannels(this);
    registerNetworkCallback();
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    ensureLoaded(this);
    ensureChannels(this);
    startForegroundSummary();

    if (intent == null || intent.getAction() == null) {
      maybeStopSelf();
      return START_STICKY;
    }

    String action = intent.getAction();
    String id = intent.getStringExtra(EXTRA_ID);

    if (ACTION_START.equals(action) && id != null) {
      DownloadItem item;
      synchronized (LOCK) { item = items.get(id); }
      if (item != null) {
        item.pauseRequested.set(false);
        item.cancelRequested.set(false);
        item.networkDropPaused = false;
        submitDownloadTask(item);
      }
    } else if (ACTION_PAUSE.equals(action) && id != null) {
      DownloadItem item;
      synchronized (LOCK) { item = items.get(id); }
      if (item != null) {
        item.pauseRequested.set(true);
        item.networkDropPaused = false;
        if (!activeTasks.containsKey(id)) {
          item.status = "paused";
          item.speedBps = 0L;
          notifyUpdate(this, item, true);
          postProgressNotification(item);
        }
      }
    } else if (ACTION_RESUME.equals(action) && id != null) {
      DownloadItem item;
      synchronized (LOCK) { item = items.get(id); }
      if (item != null && ("paused".equals(item.status) || "waiting_network".equals(item.status) || "failed".equals(item.status))) {
        item.pauseRequested.set(false);
        item.cancelRequested.set(false);
        item.networkDropPaused = false;
        item.errorMessage = "";
        submitDownloadTask(item);
      }
    } else if (ACTION_RETRY.equals(action) && id != null) {
      DownloadItem item;
      synchronized (LOCK) { item = items.get(id); }
      if (item != null) {
        item.pauseRequested.set(false);
        item.cancelRequested.set(false);
        item.networkDropPaused = false;
        item.errorMessage = "";
        if (!item.resumable) {
          item.downloadedBytes = 0L;
          item.progress = 0;
          if (item.partPath != null && !item.partPath.isEmpty()) {
            try { new File(item.partPath).delete(); } catch (Throwable ignored) {}
          }
        }
        submitDownloadTask(item);
      }
    } else if (ACTION_CANCEL.equals(action) && id != null) {
      DownloadItem item;
      synchronized (LOCK) { item = items.get(id); }
      if (item != null) {
        item.cancelRequested.set(true);
        item.pauseRequested.set(false);
        if (!activeTasks.containsKey(id)) {
          finalizeCancelled(item);
        }
      }
    }

    maybeStopSelf();
    return START_STICKY;
  }

  @Override
  public void onDestroy() {
    runningService = null;
    unregisterNetworkCallback();
    super.onDestroy();
  }

  private void startForegroundSummary() {
    try {
      Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
      if (launch == null) launch = new Intent();
      launch.putExtra(EXTRA_OPEN_DOWNLOADS_UI, true);
      launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
      int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
      PendingIntent pi = PendingIntent.getActivity(this, SUMMARY_NOTIF_ID, launch, piFlags);

      Notification.Builder b = Build.VERSION.SDK_INT >= 26
        ? new Notification.Builder(this, CHANNEL_PROGRESS)
        : new Notification.Builder(this);
      b.setSmallIcon(android.R.drawable.stat_sys_download)
        .setContentTitle("مدير التحميل")
        .setContentText("جاري إدارة التحميلات بالخلفية...")
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setContentIntent(pi);

      Notification notif = b.build();
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(SUMMARY_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
      } else {
        startForeground(SUMMARY_NOTIF_ID, notif);
      }
    } catch (Throwable ignored) {}
  }

  private void maybeStopSelf() {
    if (activeTasks.isEmpty()) {
      boolean hasQueued = false;
      synchronized (LOCK) {
        for (DownloadItem d : items.values()) {
          if ("queued".equals(d.status) || "downloading".equals(d.status) || "waiting_network".equals(d.status)) {
            hasQueued = true;
            break;
          }
        }
      }
      if (!hasQueued) {
        try { stopForeground(true); } catch (Throwable ignored) {}
        try { stopSelf(); } catch (Throwable ignored) {}
      }
    }
  }

  private void registerNetworkCallback() {
    if (networkCallbackRegistered || Build.VERSION.SDK_INT < 24) return;
    try {
      ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
      if (cm == null) return;
      networkCallback = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onAvailable(Network network) {
          resumeWaitingDownloads();
        }
      };
      NetworkRequest req = new NetworkRequest.Builder()
        .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        .build();
      cm.registerNetworkCallback(req, networkCallback);
      networkCallbackRegistered = true;
    } catch (Throwable ignored) {}
  }

  private void unregisterNetworkCallback() {
    if (!networkCallbackRegistered || networkCallback == null) return;
    try {
      ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
      if (cm != null) cm.unregisterNetworkCallback(networkCallback);
    } catch (Throwable ignored) {}
    networkCallbackRegistered = false;
    networkCallback = null;
  }

  private void resumeWaitingDownloads() {
    List<DownloadItem> toResume = new ArrayList<>();
    synchronized (LOCK) {
      for (DownloadItem d : items.values()) {
        if ("waiting_network".equals(d.status) && !activeTasks.containsKey(d.id)) {
          d.networkDropPaused = false;
          d.pauseRequested.set(false);
          d.errorMessage = "";
          toResume.add(d);
        }
      }
    }
    for (DownloadItem d : toResume) {
      submitDownloadTask(d);
    }
  }

  private void submitDownloadTask(final DownloadItem item) {
    if (activeTasks.putIfAbsent(item.id, Boolean.TRUE) != null) return;
    item.status = "queued";
    notifyUpdate(this, item, true);
    postProgressNotification(item);
    if (executor == null || executor.isShutdown()) {
      executor = Executors.newFixedThreadPool(MAX_CONCURRENT);
    }
    executor.execute(() -> {
      try {
        executeDownload(item);
      } finally {
        activeTasks.remove(item.id);
        MAIN.post(this::maybeStopSelf);
      }
    });
  }

  private void executeDownload(DownloadItem item) {
    if (item.cancelRequested.get()) {
      finalizeCancelled(item);
      return;
    }
    if (!isOnline(this)) {
      item.status = "waiting_network";
      item.speedBps = 0L;
      item.errorMessage = "لا يوجد اتصال بالإنترنت — سيُستكمل التحميل تلقائياً عند عودة الشبكة.";
      notifyUpdate(this, item, true);
      postProgressNotification(item);
      return;
    }

    File partFile = (item.partPath != null && !item.partPath.isEmpty())
      ? new File(item.partPath)
      : new File(new File(getFilesDir(), "ab_dl_parts"), item.id + ".part");
    if (partFile.getParentFile() != null) partFile.getParentFile().mkdirs();
    item.partPath = partFile.getAbsolutePath();

    long existingOffset = partFile.exists() ? partFile.length() : 0L;
    boolean attemptingResume = existingOffset > 0 && item.resumable;
    if (!attemptingResume && partFile.exists()) {
      existingOffset = 0L;
    }

    HttpURLConnection conn = null;
    InputStream in = null;
    FileOutputStream out = null;

    try {
      String currentUrl = item.url;
      int redirects = 0;
      int code = -1;

      while (true) {
        if (!isValidHttpUrl(currentUrl)) {
          throw new IOException("INVALID_URL");
        }
        conn = (HttpURLConnection) new URL(currentUrl).openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(15_000);
        conn.setReadTimeout(20_000);
        conn.setRequestMethod("GET");
        if (item.userAgent != null && !item.userAgent.isEmpty()) {
          conn.setRequestProperty("User-Agent", item.userAgent);
        }
        if (attemptingResume && existingOffset > 0) {
          conn.setRequestProperty("Range", "bytes=" + existingOffset + "-");
          if (item.etag != null && !item.etag.isEmpty()) {
            conn.setRequestProperty("If-Range", item.etag);
          } else if (item.lastModified != null && !item.lastModified.isEmpty()) {
            conn.setRequestProperty("If-Range", item.lastModified);
          }
        }
        conn.connect();
        code = conn.getResponseCode();

        if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
          String loc = conn.getHeaderField("Location");
          conn.disconnect();
          if (loc == null || loc.trim().isEmpty() || ++redirects > MAX_REDIRECTS) {
            throw new IOException("TOO_MANY_REDIRECTS");
          }
          currentUrl = new URL(new URL(currentUrl), loc.trim()).toString();
          continue;
        }
        break;
      }

      if (code == 416 && attemptingResume) {
        // Already downloaded completely or invalid range — restart cleanly once
        partFile.delete();
        existingOffset = 0L;
        attemptingResume = false;
        item.resumable = false;
        conn.disconnect();
        throw new IOException("RANGE_RESET");
      }

      if (code < 200 || code >= 300) {
        throw new IOException("HTTP_" + code);
      }

      String acceptRanges = conn.getHeaderField("Accept-Ranges");
      boolean serverSupportsRange = code == 206 || (acceptRanges != null && acceptRanges.toLowerCase(Locale.US).contains("bytes"));
      item.resumable = serverSupportsRange;
      String etag = conn.getHeaderField("ETag");
      if (etag != null && !etag.isEmpty()) item.etag = etag;
      String lm = conn.getHeaderField("Last-Modified");
      if (lm != null && !lm.isEmpty()) item.lastModified = lm;

      String disposition = conn.getHeaderField("Content-Disposition");
      String headerMime = conn.getContentType();
      String guessedMime = normalizeMime(headerMime, item.fileName);
      if (!guessedMime.isEmpty()) item.mimeType = guessedMime;
      if (disposition != null && !disposition.isEmpty()) {
        String depName = guessFileName(currentUrl, disposition, item.mimeType);
        if (!depName.isEmpty()) item.fileName = depName;
      }

      long contentLen = -1L;
      if (Build.VERSION.SDK_INT >= 24) {
        contentLen = conn.getContentLengthLong();
      } else {
        contentLen = conn.getContentLength();
      }

      boolean appendMode = false;
      if (code == 206 && attemptingResume && existingOffset > 0) {
        appendMode = true;
        item.downloadedBytes = existingOffset;
        String contentRange = conn.getHeaderField("Content-Range");
        long parsedTotal = parseTotalFromContentRange(contentRange);
        if (parsedTotal > 0) item.totalBytes = parsedTotal;
        else if (contentLen > 0) item.totalBytes = existingOffset + contentLen;
      } else {
        existingOffset = 0L;
        item.downloadedBytes = 0L;
        if (contentLen > 0) item.totalBytes = contentLen;
      }

      item.status = "downloading";
      item.errorMessage = "";
      notifyUpdate(this, item, true);
      postProgressNotification(item);

      in = new BufferedInputStream(conn.getInputStream(), BUFFER_SIZE);
      out = new FileOutputStream(partFile, appendMode);

      byte[] buf = new byte[BUFFER_SIZE];
      long sampleStartMs = System.currentTimeMillis();
      long sampleBytes = 0L;
      int read;

      while ((read = in.read(buf)) != -1) {
        if (item.cancelRequested.get()) {
          closeQuietly(out);
          closeQuietly(in);
          finalizeCancelled(item);
          return;
        }
        if (item.pauseRequested.get()) {
          out.flush();
          closeQuietly(out);
          closeQuietly(in);
          item.status = item.networkDropPaused ? "waiting_network" : "paused";
          item.speedBps = 0L;
          notifyUpdate(this, item, true);
          postProgressNotification(item);
          return;
        }

        out.write(buf, 0, read);
        item.downloadedBytes += read;
        sampleBytes += read;

        long now = System.currentTimeMillis();
        long elapsed = now - sampleStartMs;
        if (elapsed >= 400L) {
          item.speedBps = (sampleBytes * 1000L) / Math.max(1L, elapsed);
          sampleStartMs = now;
          sampleBytes = 0L;
          if (item.totalBytes > 0) {
            item.progress = (int) Math.min(100L, (item.downloadedBytes * 100L) / item.totalBytes);
          }
          if (now - item.lastEmitMs >= 350L) {
            item.lastEmitMs = now;
            notifyUpdate(this, item, false);
            postProgressNotification(item);
          }
        }
      }

      out.flush();
      closeQuietly(out);
      out = null;
      closeQuietly(in);
      in = null;

      if (item.totalBytes <= 0) item.totalBytes = item.downloadedBytes;
      item.progress = 100;
      item.speedBps = 0L;

      boolean saved = saveCompletedFile(item, partFile);
      if (!saved) {
        throw new IOException("SAVE_FAILED");
      }
      try { partFile.delete(); } catch (Throwable ignored) {}
      item.partPath = "";
      item.status = "completed";
      item.errorMessage = "";
      notifyUpdate(this, item, true);
      postCompletionNotification(item);
    } catch (Throwable err) {
      closeQuietly(out);
      closeQuietly(in);
      if (item.cancelRequested.get()) {
        finalizeCancelled(item);
        return;
      }
      if (item.pauseRequested.get()) {
        item.status = item.networkDropPaused ? "waiting_network" : "paused";
        item.speedBps = 0L;
        notifyUpdate(this, item, true);
        postProgressNotification(item);
        return;
      }

      String msg = err.getMessage() == null ? "" : err.getMessage();
      if ("RANGE_RESET".equals(msg)) {
        executeDownload(item);
        return;
      }

      boolean droppedNet = !isOnline(this) || err instanceof UnknownHostException || err instanceof SocketTimeoutException;
      if (droppedNet && item.resumable && item.downloadedBytes > 0) {
        item.status = "waiting_network";
        item.speedBps = 0L;
        item.errorMessage = "انقطع الاتصال بالإنترنت — سيُستكمل التحميل تلقائياً عند عودة الاتصال.";
        notifyUpdate(this, item, true);
        postProgressNotification(item);
      } else {
        item.status = "failed";
        item.speedBps = 0L;
        item.errorMessage = translateDownloadError(err, msg);
        notifyUpdate(this, item, true);
        postFailureNotification(item);
      }
    } finally {
      if (conn != null) {
        try { conn.disconnect(); } catch (Throwable ignored) {}
      }
    }
  }

  private boolean saveCompletedFile(DownloadItem item, File partFile) {
    // 1. User-picked SAF folder (highest priority)
    try {
      SharedPreferences sp = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      String treeStr = sp.getString(PREF_TREE_URI, "");
      if (treeStr != null && !treeStr.isEmpty()) {
        Uri treeUri = Uri.parse(treeStr);
        String docId = DocumentsContract.getTreeDocumentId(treeUri);
        Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
        Uri docUri = DocumentsContract.createDocument(
          getContentResolver(),
          parentUri,
          item.mimeType == null || item.mimeType.isEmpty() ? "application/octet-stream" : item.mimeType,
          item.fileName
        );
        if (docUri != null) {
          try (InputStream in = new FileInputStream(partFile);
               OutputStream out = getContentResolver().openOutputStream(docUri)) {
            if (out != null) {
              copyStream(in, out);
              item.savedUri = docUri.toString();
              item.savedPath = "";
              return true;
            }
          }
        }
      }
    } catch (Throwable ignored) {}

    // 2. Android 10+ MediaStore.Downloads (scoped storage compliant)
    if (Build.VERSION.SDK_INT >= 29) {
      try {
        ContentResolver resolver = getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, item.fileName);
        values.put(MediaStore.Downloads.MIME_TYPE, item.mimeType == null || item.mimeType.isEmpty() ? "application/octet-stream" : item.mimeType);
        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + sanitizeFileName(APP_FOLDER));
        values.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri != null) {
          try (InputStream in = new FileInputStream(partFile);
               OutputStream out = resolver.openOutputStream(uri)) {
            if (out != null) {
              copyStream(in, out);
              values.clear();
              values.put(MediaStore.Downloads.IS_PENDING, 0);
              resolver.update(uri, values, null, null);
              item.savedUri = uri.toString();
              item.savedPath = "";
              return true;
            }
          } catch (Throwable writeErr) {
            try { resolver.delete(uri, null, null); } catch (Throwable ignored) {}
          }
        }
      } catch (Throwable ignored) {}
    }

    // 3. Public Downloads folder (Android 7-9)
    if (Build.VERSION.SDK_INT < 29) {
      try {
        File pubDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), sanitizeFileName(APP_FOLDER));
        if (pubDir.exists() || pubDir.mkdirs()) {
          File target = resolveUniqueFile(pubDir, item.fileName);
          try (InputStream in = new FileInputStream(partFile);
               OutputStream out = new FileOutputStream(target)) {
            copyStream(in, out);
            item.savedPath = target.getAbsolutePath();
            item.savedUri = "";
            return true;
          }
        }
      } catch (Throwable ignored) {}
    }

    // 4. Safe internal fallback served via AppBuilderShareProvider
    try {
      File dir = new File(getFilesDir(), DOWNLOADS_DIR_NAME);
      dir.mkdirs();
      File target = resolveUniqueFile(dir, item.fileName);
      try (InputStream in = new FileInputStream(partFile);
           OutputStream out = new FileOutputStream(target)) {
        copyStream(in, out);
        item.savedPath = target.getAbsolutePath();
        item.savedUri = "";
        return true;
      }
    } catch (Throwable ignored) {
      return false;
    }
  }

  private static File resolveUniqueFile(File dir, String rawName) {
    String name = sanitizeFileName(rawName);
    File candidate = new File(dir, name);
    if (!candidate.exists()) return candidate;
    int dot = name.lastIndexOf('.');
    String base = dot > 0 ? name.substring(0, dot) : name;
    String ext = dot > 0 ? name.substring(dot) : "";
    for (int i = 1; i <= 999; i++) {
      File next = new File(dir, base + " (" + i + ")" + ext);
      if (!next.exists()) return next;
    }
    return new File(dir, System.currentTimeMillis() + "_" + name);
  }

  private static void copyStream(InputStream in, OutputStream out) throws IOException {
    byte[] buf = new byte[BUFFER_SIZE];
    int n;
    while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
    out.flush();
  }

  private static long parseTotalFromContentRange(String header) {
    if (header == null) return -1L;
    int slash = header.lastIndexOf('/');
    if (slash < 0 || slash >= header.length() - 1) return -1L;
    try {
      String totalStr = header.substring(slash + 1).trim();
      if ("*".equals(totalStr)) return -1L;
      return Long.parseLong(totalStr);
    } catch (Throwable ignored) {
      return -1L;
    }
  }

  private static String translateDownloadError(Throwable err, String code) {
    if (err instanceof UnknownHostException) return "تعذر الاتصال بالخادم — تحقق من اتصال الإنترنت.";
    if (err instanceof SocketTimeoutException) return "انتهت مهلة الاتصال بالخادم.";
    if ("INVALID_URL".equals(code)) return "رابط التحميل غير صالح (يجب أن يكون HTTP أو HTTPS).";
    if ("TOO_MANY_REDIRECTS".equals(code)) return "تجاوز الرابط الحد المسموح من إعادة التوجيه.";
    if ("HTTP_404".equals(code)) return "الملف غير موجود على الخادم (404).";
    if ("HTTP_403".equals(code)) return "رفض الخادم صلاحية الوصول إلى الملف (403).";
    if ("HTTP_401".equals(code)) return "يتطلب التحميل تسجيل الدخول أو صلاحية (401).";
    if (code.startsWith("HTTP_5")) return "خطأ داخلي في الخادم (" + code.replace("HTTP_", "") + ").";
    if (code.startsWith("HTTP_")) return "فشل التحميل برمز خطأ: " + code.replace("HTTP_", "");
    if ("SAVE_FAILED".equals(code)) return "تعذر حفظ الملف — تحقق من مساحة التخزين وصلاحيات المجلد.";
    if (code.toLowerCase(Locale.US).contains("enospc") || code.toLowerCase(Locale.US).contains("space")) {
      return "مساحة التخزين غير كافية لحفظ الملف.";
    }
    return "حدث خطأ أثناء التحميل: " + (code.isEmpty() ? "تعذرت القراءة من الشبكة" : code);
  }

  private void finalizeCancelled(DownloadItem item) {
    item.status = "cancelled";
    item.speedBps = 0L;
    try {
      if (item.partPath != null && !item.partPath.isEmpty()) {
        new File(item.partPath).delete();
      }
    } catch (Throwable ignored) {}
    try {
      NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) nm.cancel(item.notifId);
    } catch (Throwable ignored) {}
    notifyUpdate(this, item, true);
    synchronized (LOCK) { items.remove(item.id); }
    persistHistory(this);
  }

  private static void closeQuietly(java.io.Closeable c) {
    if (c == null) return;
    try { c.close(); } catch (Throwable ignored) {}
  }

  // ===== Native Notifications =====

  private PendingIntent makeServiceAction(String action, String id, int reqCode) {
    Intent i = new Intent(this, AppBuilderDownloadService.class);
    i.setAction(action);
    i.putExtra(EXTRA_ID, id);
    int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
    return PendingIntent.getService(this, reqCode, i, flags);
  }

  private PendingIntent makeOpenDownloadsIntent(int reqCode) {
    Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
    if (launch == null) launch = new Intent();
    launch.putExtra(EXTRA_OPEN_DOWNLOADS_UI, true);
    launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
    return PendingIntent.getActivity(this, reqCode, launch, flags);
  }

  private void postProgressNotification(DownloadItem item) {
    if (!canPostNotifications(this)) return;
    try {
      NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm == null) return;

      Notification.Builder b = Build.VERSION.SDK_INT >= 26
        ? new Notification.Builder(this, CHANNEL_PROGRESS)
        : new Notification.Builder(this);

      String sizePart = item.totalBytes > 0
        ? (formatBytes(item.downloadedBytes) + " / " + formatBytes(item.totalBytes))
        : formatBytes(item.downloadedBytes);
      String speedPart = item.speedBps > 0 ? (" • " + formatSpeed(item.speedBps)) : "";
      String content;
      boolean ongoing = false;

      if ("paused".equals(item.status)) {
        content = "متوقف مؤقتاً • " + sizePart;
      } else if ("waiting_network".equals(item.status)) {
        content = "بانتظار عودة الإنترنت • " + sizePart;
      } else if ("queued".equals(item.status)) {
        content = "في قائمة الانتظار...";
        ongoing = true;
      } else {
        content = (item.totalBytes > 0 ? (item.progress + "% • ") : "") + sizePart + speedPart;
        ongoing = true;
      }

      boolean indet = "queued".equals(item.status) || ("downloading".equals(item.status) && item.totalBytes <= 0);
      b.setSmallIcon(ongoing ? android.R.drawable.stat_sys_download : android.R.drawable.stat_sys_download_done)
        .setContentTitle(item.fileName)
        .setContentText(content)
        .setOngoing(ongoing)
        .setOnlyAlertOnce(true)
        .setProgress(100, item.progress, indet)
        .setContentIntent(makeOpenDownloadsIntent(item.notifId));

      if ("downloading".equals(item.status) || "queued".equals(item.status)) {
        b.addAction(android.R.drawable.ic_media_pause, "إيقاف مؤقت", makeServiceAction(ACTION_PAUSE, item.id, item.notifId * 10 + 1));
      } else {
        b.addAction(android.R.drawable.ic_media_play, "استكمال", makeServiceAction(ACTION_RESUME, item.id, item.notifId * 10 + 2));
      }
      b.addAction(android.R.drawable.ic_menu_close_clear_cancel, "إلغاء", makeServiceAction(ACTION_CANCEL, item.id, item.notifId * 10 + 3));

      nm.notify(item.notifId, b.build());
    } catch (Throwable ignored) {}
  }

  private void postCompletionNotification(DownloadItem item) {
    if (!canPostNotifications(this)) return;
    try {
      NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm == null) return;

      Uri uri = resolveShareableUri(this, item);
      PendingIntent pi;
      if (uri != null) {
        Intent viewIntent = new Intent(Intent.ACTION_VIEW);
        viewIntent.setDataAndType(uri, item.mimeType == null || item.mimeType.isEmpty() ? "*/*" : item.mimeType);
        viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        pi = PendingIntent.getActivity(this, item.notifId * 10 + 4, viewIntent, flags);
      } else {
        pi = makeOpenDownloadsIntent(item.notifId);
      }

      Notification.Builder b = Build.VERSION.SDK_INT >= 26
        ? new Notification.Builder(this, CHANNEL_EVENTS)
        : new Notification.Builder(this);
      b.setSmallIcon(android.R.drawable.stat_sys_download_done)
        .setContentTitle("اكتمل التحميل")
        .setContentText(item.fileName + " • " + formatBytes(item.downloadedBytes))
        .setAutoCancel(true)
        .setContentIntent(pi);

      nm.notify(item.notifId, b.build());
    } catch (Throwable ignored) {}
  }

  private void postFailureNotification(DownloadItem item) {
    if (!canPostNotifications(this)) return;
    try {
      NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm == null) return;

      Notification.Builder b = Build.VERSION.SDK_INT >= 26
        ? new Notification.Builder(this, CHANNEL_EVENTS)
        : new Notification.Builder(this);
      b.setSmallIcon(android.R.drawable.stat_notify_error)
        .setContentTitle("فشل تحميل: " + item.fileName)
        .setContentText(item.errorMessage == null || item.errorMessage.isEmpty() ? "حدث خطأ أثناء التحميل" : item.errorMessage)
        .setStyle(new Notification.BigTextStyle().bigText(item.errorMessage))
        .setAutoCancel(true)
        .setContentIntent(makeOpenDownloadsIntent(item.notifId))
        .addAction(android.R.drawable.ic_popup_sync, "إعادة المحاولة", makeServiceAction(ACTION_RETRY, item.id, item.notifId * 10 + 5));

      nm.notify(item.notifId, b.build());
    } catch (Throwable ignored) {}
  }

  // ===== Native In-App Download Manager UI Dialog =====

  private static int dp(Activity a, int v) {
    return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, a.getResources().getDisplayMetrics()));
  }

  public static void showDownloadsDialog(final Activity activity) {
    if (activity == null || activity.isFinishing()) return;
    ensureLoaded(activity);
    MAIN.post(() -> {
      try {
        if (activeDialogRef != null) {
          Dialog prev = activeDialogRef.get();
          if (prev != null && prev.isShowing()) prev.dismiss();
        }
        final Dialog dialog = new Dialog(activity);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        if (dialog.getWindow() != null) {
          dialog.getWindow().setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        }

        LinearLayout root = new LinearLayout(activity);
        root.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable rootBg = new GradientDrawable();
        rootBg.setColor(0xFF0F172A);
        rootBg.setCornerRadius(dp(activity, 18));
        rootBg.setStroke(dp(activity, 1), 0xFF334155);
        root.setBackground(rootBg);
        root.setPadding(dp(activity, 14), dp(activity, 14), dp(activity, 14), dp(activity, 14));

        // Header
        LinearLayout header = new LinearLayout(activity);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        TextView title = new TextView(activity);
        title.setText("مدير التحميلات");
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        title.setTypeface(null, Typeface.BOLD);
        LinearLayout.LayoutParams tLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        header.addView(title, tLp);

        TextView closeBtn = makeActionChip(activity, "إغلاق", 0xFF334155, Color.WHITE);
        closeBtn.setOnClickListener(v -> dialog.dismiss());
        header.addView(closeBtn);
        root.addView(header);

        // Folder bar
        final TextView folderLabel = new TextView(activity);
        folderLabel.setTextColor(0xFF94A3B8);
        folderLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        folderLabel.setPadding(0, dp(activity, 6), 0, dp(activity, 6));
        root.addView(folderLabel);

        LinearLayout tools = new LinearLayout(activity);
        tools.setOrientation(LinearLayout.HORIZONTAL);
        TextView pickFolderBtn = makeActionChip(activity, "تغيير المجلد", 0xFF059669, Color.WHITE);
        pickFolderBtn.setOnClickListener(v -> AppBuilderRuntime.launchDownloadFolderPicker(activity));
        tools.addView(pickFolderBtn);

        View sp1 = new View(activity);
        tools.addView(sp1, new LinearLayout.LayoutParams(dp(activity, 8), 1));

        TextView clearBtn = makeActionChip(activity, "مسح المكتملة", 0xFF1E293B, 0xFFCBD5E1);
        tools.addView(clearBtn);
        root.addView(tools);

        View divider = new View(activity);
        divider.setBackgroundColor(0xFF1E293B);
        LinearLayout.LayoutParams dLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(activity, 1));
        dLp.topMargin = dp(activity, 10);
        dLp.bottomMargin = dp(activity, 8);
        root.addView(divider, dLp);

        ScrollView scroll = new ScrollView(activity);
        final LinearLayout listBox = new LinearLayout(activity);
        listBox.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(listBox);
        root.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(activity, 360)));

        final Runnable refreshList = () -> {
          try {
            JSONObject fi = new JSONObject(getFolderInfoJson(activity));
            folderLabel.setText("مجلد الحفظ: " + fi.optString("name", "Downloads/" + APP_FOLDER));
          } catch (Throwable ignored) {}
          listBox.removeAllViews();
          List<DownloadItem> snapshot;
          synchronized (LOCK) {
            snapshot = new ArrayList<>(items.values());
            Collections.sort(snapshot, (a, b) -> Long.compare(b.createdAt, a.createdAt));
          }
          if (snapshot.isEmpty()) {
            TextView empty = new TextView(activity);
            empty.setText("لا توجد تحميلات حتى الآن.");
            empty.setTextColor(0xFF64748B);
            empty.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            empty.setGravity(Gravity.CENTER);
            empty.setPadding(0, dp(activity, 40), 0, dp(activity, 40));
            listBox.addView(empty);
            return;
          }
          for (final DownloadItem d : snapshot) {
            listBox.addView(buildDownloadRow(activity, d));
          }
        };

        clearBtn.setOnClickListener(v -> {
          clearCompleted(activity);
          refreshList.run();
        });

        uiListener = rec -> MAIN.post(refreshList);
        dialog.setOnDismissListener(d -> {
          uiListener = null;
          activeDialogRef = null;
        });

        refreshList.run();
        dialog.setContentView(root);
        if (dialog.getWindow() != null) {
          int w = Math.round(activity.getResources().getDisplayMetrics().widthPixels * 0.94f);
          dialog.getWindow().setLayout(w, ViewGroup.LayoutParams.WRAP_CONTENT);
        }
        activeDialogRef = new WeakReference<>(dialog);
        dialog.show();
      } catch (Throwable ignored) {}
    });
  }

  private static View buildDownloadRow(final Activity activity, final DownloadItem d) {
    LinearLayout card = new LinearLayout(activity);
    card.setOrientation(LinearLayout.VERTICAL);
    GradientDrawable bg = new GradientDrawable();
    bg.setColor(0xFF1E293B);
    bg.setCornerRadius(dp(activity, 12));
    card.setBackground(bg);
    card.setPadding(dp(activity, 10), dp(activity, 10), dp(activity, 10), dp(activity, 10));
    LinearLayout.LayoutParams cLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    cLp.bottomMargin = dp(activity, 8);
    card.setLayoutParams(cLp);

    TextView name = new TextView(activity);
    name.setText(d.fileName);
    name.setTextColor(Color.WHITE);
    name.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
    name.setTypeface(null, Typeface.BOLD);
    name.setSingleLine(true);
    card.addView(name);

    TextView meta = new TextView(activity);
    String sizeTxt = d.totalBytes > 0 ? (formatBytes(d.downloadedBytes) + " / " + formatBytes(d.totalBytes)) : formatBytes(d.downloadedBytes);
    String statusAr = statusLabelAr(d.status);
    String extra = ("downloading".equals(d.status) && d.speedBps > 0) ? (" • " + formatSpeed(d.speedBps)) : "";
    meta.setText(statusAr + " • " + sizeTxt + extra);
    meta.setTextColor("failed".equals(d.status) ? 0xFFF87171 : ("completed".equals(d.status) ? 0xFF34D399 : 0xFF94A3B8));
    meta.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
    meta.setPadding(0, dp(activity, 3), 0, dp(activity, 4));
    card.addView(meta);

    if ("downloading".equals(d.status) || "paused".equals(d.status) || "waiting_network".equals(d.status) || "queued".equals(d.status)) {
      ProgressBar bar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
      bar.setMax(100);
      bar.setIndeterminate("queued".equals(d.status) || ("downloading".equals(d.status) && d.totalBytes <= 0));
      bar.setProgress(d.progress);
      card.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(activity, 10)));
    }

    if ("failed".equals(d.status) && d.errorMessage != null && !d.errorMessage.isEmpty()) {
      TextView err = new TextView(activity);
      err.setText(d.errorMessage);
      err.setTextColor(0xFFFCA5A5);
      err.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
      card.addView(err);
    }

    LinearLayout actions = new LinearLayout(activity);
    actions.setOrientation(LinearLayout.HORIZONTAL);
    LinearLayout.LayoutParams aLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    aLp.topMargin = dp(activity, 6);
    actions.setLayoutParams(aLp);

    if ("downloading".equals(d.status) || "queued".equals(d.status)) {
      TextView pBtn = makeActionChip(activity, "إيقاف مؤقت", 0xFFD97706, Color.WHITE);
      pBtn.setOnClickListener(v -> sendAction(activity, ACTION_PAUSE, d.id));
      actions.addView(pBtn);
      addGap(activity, actions);
      TextView cBtn = makeActionChip(activity, "إلغاء", 0xFFDC2626, Color.WHITE);
      cBtn.setOnClickListener(v -> sendAction(activity, ACTION_CANCEL, d.id));
      actions.addView(cBtn);
    } else if ("paused".equals(d.status) || "waiting_network".equals(d.status)) {
      TextView rBtn = makeActionChip(activity, "استكمال", 0xFF059669, Color.WHITE);
      rBtn.setOnClickListener(v -> sendAction(activity, ACTION_RESUME, d.id));
      actions.addView(rBtn);
      addGap(activity, actions);
      TextView cBtn = makeActionChip(activity, "إلغاء", 0xFFDC2626, Color.WHITE);
      cBtn.setOnClickListener(v -> sendAction(activity, ACTION_CANCEL, d.id));
      actions.addView(cBtn);
    } else if ("failed".equals(d.status)) {
      TextView retryBtn = makeActionChip(activity, "إعادة المحاولة", 0xFF059669, Color.WHITE);
      retryBtn.setOnClickListener(v -> sendAction(activity, ACTION_RETRY, d.id));
      actions.addView(retryBtn);
      addGap(activity, actions);
      TextView delBtn = makeActionChip(activity, "حذف", 0xFF334155, Color.WHITE);
      delBtn.setOnClickListener(v -> { removeDownload(activity, d.id); });
      actions.addView(delBtn);
    } else if ("completed".equals(d.status)) {
      TextView openBtn = makeActionChip(activity, "فتح", 0xFF059669, Color.WHITE);
      openBtn.setOnClickListener(v -> {
        if (!openDownload(activity, d.id)) {
          Toast.makeText(activity, "لا يوجد تطبيق مناسب لفتح هذا الملف.", Toast.LENGTH_SHORT).show();
        }
      });
      actions.addView(openBtn);
      addGap(activity, actions);
      TextView shareBtn = makeActionChip(activity, "مشاركة", 0xFF2563EB, Color.WHITE);
      shareBtn.setOnClickListener(v -> {
        if (!shareDownload(activity, d.id)) {
          Toast.makeText(activity, "تعذرت مشاركة هذا الملف.", Toast.LENGTH_SHORT).show();
        }
      });
      actions.addView(shareBtn);
      addGap(activity, actions);
      TextView delBtn = makeActionChip(activity, "حذف", 0xFF334155, Color.WHITE);
      delBtn.setOnClickListener(v -> { removeDownload(activity, d.id); });
      actions.addView(delBtn);
    }
    card.addView(actions);
    return card;
  }

  private static void addGap(Activity a, LinearLayout row) {
    View gap = new View(a);
    row.addView(gap, new LinearLayout.LayoutParams(dp(a, 6), 1));
  }

  private static TextView makeActionChip(Activity a, String label, int bgColor, int textColor) {
    TextView tv = new TextView(a);
    tv.setText(label);
    tv.setTextColor(textColor);
    tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
    tv.setPadding(dp(a, 10), dp(a, 6), dp(a, 10), dp(a, 6));
    GradientDrawable gd = new GradientDrawable();
    gd.setColor(bgColor);
    gd.setCornerRadius(dp(a, 8));
    tv.setBackground(gd);
    return tv;
  }

  private static String statusLabelAr(String status) {
    if ("downloading".equals(status)) return "جاري التحميل";
    if ("queued".equals(status)) return "في الانتظار";
    if ("paused".equals(status)) return "متوقف مؤقتاً";
    if ("waiting_network".equals(status)) return "بانتظار الإنترنت";
    if ("completed".equals(status)) return "مكتمل";
    if ("failed".equals(status)) return "فشل";
    if ("cancelled".equals(status)) return "ملغي";
    return status == null ? "" : status;
  }
}
`;
}
