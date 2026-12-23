import fs from 'node:fs';
import path from 'node:path';
import type { SmartServicesConfig } from '../src/types/app-builder.ts';
import {
  getRequiredSmartServicePermissions,
  hasAnySmartServiceEnabled,
  PRAYER_CALC_METHODS,
  SMART_SERVICE_CITIES,
} from '../src/utils/smart-services.ts';

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeJavaString(str: string): string {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
}

/**
 * Generates a clean 16-bit mono PCM WAV buffer from melodic harmonic notes.
 * Zero copyright risk, zero paid APIs, tiny file size, plays natively via MediaPlayer.
 */
function synthesizeWavBuffer(
  notes: Array<{ freq: number; durationMs: number; gain?: number }>,
  sampleRate = 11025,
): Buffer {
  const totalSamples = notes.reduce(
    (sum, n) => sum + Math.max(1, Math.floor((n.durationMs / 1000) * sampleRate)),
    0,
  );
  const dataSize = totalSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);

  // RIFF/WAVE header
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (const note of notes) {
    const count = Math.max(1, Math.floor((note.durationMs / 1000) * sampleRate));
    const gain = note.gain ?? 0.52;
    const attack = Math.min(count * 0.12, Math.floor(sampleRate * 0.08));
    const release = Math.min(count * 0.28, Math.floor(sampleRate * 0.22));

    for (let i = 0; i < count; i++) {
      let env = 1;
      if (i < attack && attack > 0) env = i / attack;
      else if (i > count - release && release > 0) env = (count - i) / release;

      let sample = 0;
      if (note.freq > 0) {
        const t = i / sampleRate;
        // Soft warm harmonic blend inspired by serene Hijaz/Bayati call cadences
        sample =
          (0.68 * Math.sin(2 * Math.PI * note.freq * t) +
            0.22 * Math.sin(2 * Math.PI * note.freq * 2 * t) +
            0.1 * Math.sin(2 * Math.PI * note.freq * 3 * t)) *
          env *
          gain;
      }
      const pcm = Math.max(-32767, Math.min(32767, Math.round(sample * 32767)));
      buf.writeInt16LE(pcm, offset);
      offset += 2;
    }
  }
  return buf;
}

export function writePrayerAudioRawAssets(resDir: string): void {
  const rawDir = path.join(resDir, 'raw');
  fs.mkdirSync(rawDir, { recursive: true });

  // 1. Makkah-inspired serene harmonic chime (~6.8s)
  const makkah = synthesizeWavBuffer([
    { freq: 293.66, durationMs: 900, gain: 0.48 }, // D4
    { freq: 311.13, durationMs: 650, gain: 0.46 }, // Eb4 (Hijaz color)
    { freq: 369.99, durationMs: 1100, gain: 0.52 }, // F#4
    { freq: 392.0, durationMs: 850, gain: 0.5 }, // G4
    { freq: 0, durationMs: 250, gain: 0 },
    { freq: 392.0, durationMs: 750, gain: 0.48 }, // G4
    { freq: 369.99, durationMs: 800, gain: 0.46 }, // F#4
    { freq: 311.13, durationMs: 600, gain: 0.42 }, // Eb4
    { freq: 293.66, durationMs: 1100, gain: 0.46 }, // D4
  ]);
  fs.writeFileSync(path.join(rawDir, 'ab_adhan_makkah.wav'), makkah);

  // 2. Madinah-inspired calm ascending chime (~6.6s)
  const madinah = synthesizeWavBuffer([
    { freq: 261.63, durationMs: 800, gain: 0.44 }, // C4
    { freq: 329.63, durationMs: 850, gain: 0.48 }, // E4
    { freq: 392.0, durationMs: 1000, gain: 0.52 }, // G4
    { freq: 349.23, durationMs: 650, gain: 0.45 }, // F4
    { freq: 0, durationMs: 200, gain: 0 },
    { freq: 329.63, durationMs: 800, gain: 0.46 }, // E4
    { freq: 293.66, durationMs: 800, gain: 0.42 }, // D4
    { freq: 261.63, durationMs: 1300, gain: 0.44 }, // C4
  ]);
  fs.writeFileSync(path.join(rawDir, 'ab_adhan_madinah.wav'), madinah);

  // 3. Soft soothing Adhan alert (~4.5s)
  const soft = synthesizeWavBuffer([
    { freq: 440.0, durationMs: 900, gain: 0.34 },
    { freq: 523.25, durationMs: 1000, gain: 0.36 },
    { freq: 0, durationMs: 200, gain: 0 },
    { freq: 493.88, durationMs: 900, gain: 0.32 },
    { freq: 440.0, durationMs: 1400, gain: 0.32 },
  ]);
  fs.writeFileSync(path.join(rawDir, 'ab_adhan_soft.wav'), soft);

  // 4. Gentle notification double chime (~1.1s)
  const notif = synthesizeWavBuffer([
    { freq: 587.33, durationMs: 260, gain: 0.42 },
    { freq: 0, durationMs: 90, gain: 0 },
    { freq: 783.99, durationMs: 420, gain: 0.45 },
    { freq: 0, durationMs: 120, gain: 0 },
  ]);
  fs.writeFileSync(path.join(rawDir, 'ab_notif_tone.wav'), notif);
}

/**
 * Patches AndroidManifest.xml with ONLY the permissions & receivers required
 * by services that the developer explicitly enabled.
 */
export function patchManifestForSmartServices(
  manifest: string,
  _packageName: string,
  cfg?: SmartServicesConfig | null,
): string {
  if (!cfg || !hasAnySmartServiceEnabled(cfg)) {
    return manifest;
  }

  let out = manifest;
  const requiredPerms = getRequiredSmartServicePermissions(cfg);
  for (const perm of requiredPerms) {
    if (!out.includes(`android:name="${perm}"`)) {
      out = out.replace(
        /(<manifest[^>]*>)/,
        `$1\n  <uses-permission android:name="${escapeXml(perm)}" />`,
      );
    }
  }

  const receiversToAdd: string[] = [];

  if (cfg.prayerTimes.enabled && !out.includes('PrayerAlarmReceiver')) {
    receiversToAdd.push(
      `    <receiver\n        android:name=".PrayerAlarmReceiver"\n        android:exported="false" />`,
    );
  }

  const needsAlerts =
    cfg.scheduledNotifications.enabled || cfg.reminders.enabled || cfg.exactAlarms.enabled;
  if (needsAlerts && !out.includes('SmartAlertReceiver')) {
    receiversToAdd.push(
      `    <receiver\n        android:name=".SmartAlertReceiver"\n        android:exported="false" />`,
    );
  }

  if (cfg.backgroundWorker.enabled && !out.includes('SmartBackgroundReceiver')) {
    receiversToAdd.push(
      `    <receiver\n        android:name=".SmartBackgroundReceiver"\n        android:exported="false" />`,
    );
  }

  const needsBoot =
    (cfg.prayerTimes.enabled || needsAlerts || cfg.backgroundWorker.enabled) &&
    requiredPerms.includes('android.permission.RECEIVE_BOOT_COMPLETED');
  if (needsBoot && !out.includes('SmartBootReceiver')) {
    receiversToAdd.push(
      `    <receiver\n        android:name=".SmartBootReceiver"\n        android:enabled="true"\n        android:exported="true">\n      <intent-filter>\n        <action android:name="android.intent.action.BOOT_COMPLETED" />\n        <action android:name="android.intent.action.TIME_SET" />\n        <action android:name="android.intent.action.TIMEZONE_CHANGED" />\n        <action android:name="android.intent.action.DATE_CHANGED" />\n      </intent-filter>\n    </receiver>`,
    );
  }

  if (receiversToAdd.length > 0) {
    out = out.replace(/<\/application>/, `${receiversToAdd.join('\n')}\n  </application>`);
  }

  return out;
}

function buildPrayerTimesCalculatorJava(packageName: string): string {
  return `package ${packageName};

import java.util.Calendar;
import java.util.Locale;
import org.json.JSONObject;

/**
 * Pure offline astronomical prayer times calculator (PrayTimes-compatible).
 * Zero network or paid API dependencies.
 */
public final class PrayerTimesCalculator {
  private PrayerTimesCalculator() {}

  private static double deg2rad(double d) { return (d * Math.PI) / 180.0; }
  private static double rad2deg(double r) { return (r * 180.0) / Math.PI; }
  private static double fixAngle(double a) {
    double res = a - 360.0 * Math.floor(a / 360.0);
    return res < 0 ? res + 360.0 : res;
  }
  private static double fixHour(double h) {
    double res = h - 24.0 * Math.floor(h / 24.0);
    return res < 0 ? res + 24.0 : res;
  }

  private static double julianDate(int year, int month, int day) {
    int y = year;
    int m = month;
    if (m <= 2) { y -= 1; m += 12; }
    int A = y / 100;
    int B = 2 - A + (A / 4);
    return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + day + B - 1524.5;
  }

  private static int toMinutes(double hours) {
    double norm = fixHour(hours + 0.5 / 60.0);
    int h = (int) Math.floor(norm);
    int m = (int) Math.floor((norm - h) * 60.0);
    return h * 60 + m;
  }

  public static String formatMinutes(int totalMin) {
    int m = ((totalMin % 1440) + 1440) % 1440;
    return String.format(Locale.US, "%02d:%02d", m / 60, m % 60);
  }

  private static double sunAngleOffset(double angleDeg, double latRad, double declRad) {
    double cosH = (-Math.sin(deg2rad(angleDeg)) - Math.sin(latRad) * Math.sin(declRad))
        / (Math.cos(latRad) * Math.cos(declRad));
    cosH = Math.max(-1.0, Math.min(1.0, cosH));
    return rad2deg(Math.acos(cosH)) / 15.0;
  }

  private static double asrOffset(double factor, double latRad, double declRad) {
    double cotVal = factor + Math.tan(Math.abs(latRad - declRad));
    double angle = rad2deg(Math.atan(1.0 / cotVal));
    double cosH = (Math.sin(deg2rad(angle)) - Math.sin(latRad) * Math.sin(declRad))
        / (Math.cos(latRad) * Math.cos(declRad));
    cosH = Math.max(-1.0, Math.min(1.0, cosH));
    return rad2deg(Math.acos(cosH)) / 15.0;
  }

  public static final class DayTimes {
    public final int fajrMin;
    public final int sunriseMin;
    public final int dhuhrMin;
    public final int asrMin;
    public final int maghribMin;
    public final int ishaMin;
    public final String dateISO;

    public DayTimes(String dateISO, int fajrMin, int sunriseMin, int dhuhrMin, int asrMin, int maghribMin, int ishaMin) {
      this.dateISO = dateISO;
      this.fajrMin = fajrMin;
      this.sunriseMin = sunriseMin;
      this.dhuhrMin = dhuhrMin;
      this.asrMin = asrMin;
      this.maghribMin = maghribMin;
      this.ishaMin = ishaMin;
    }

    public int getByKey(String key) {
      if ("fajr".equals(key)) return fajrMin;
      if ("dhuhr".equals(key)) return dhuhrMin;
      if ("asr".equals(key)) return asrMin;
      if ("maghrib".equals(key)) return maghribMin;
      if ("isha".equals(key)) return ishaMin;
      return fajrMin;
    }

    public JSONObject toJson() {
      JSONObject obj = new JSONObject();
      try {
        obj.put("dateISO", dateISO);
        obj.put("fajr", formatMinutes(fajrMin));
        obj.put("sunrise", formatMinutes(sunriseMin));
        obj.put("dhuhr", formatMinutes(dhuhrMin));
        obj.put("asr", formatMinutes(asrMin));
        obj.put("maghrib", formatMinutes(maghribMin));
        obj.put("isha", formatMinutes(ishaMin));
      } catch (Throwable ignored) {}
      return obj;
    }
  }

  public static DayTimes calculate(
      Calendar cal,
      double latitude,
      double longitude,
      int tzOffsetMinutes,
      String method,
      String asrSchool
  ) {
    int year = cal.get(Calendar.YEAR);
    int month = cal.get(Calendar.MONTH) + 1;
    int day = cal.get(Calendar.DAY_OF_MONTH);
    double tzHours = tzOffsetMinutes / 60.0;

    double fajrAngle = 18.5;
    double ishaAngle = 0.0;
    int ishaFixedAfterMaghrib = 90;

    if ("mwl".equals(method)) { fajrAngle = 18.0; ishaAngle = 17.0; ishaFixedAfterMaghrib = 0; }
    else if ("egypt".equals(method)) { fajrAngle = 19.5; ishaAngle = 17.5; ishaFixedAfterMaghrib = 0; }
    else if ("dubai".equals(method)) { fajrAngle = 18.2; ishaAngle = 18.2; ishaFixedAfterMaghrib = 0; }
    else if ("karachi".equals(method)) { fajrAngle = 18.0; ishaAngle = 18.0; ishaFixedAfterMaghrib = 0; }
    else if ("isna".equals(method)) { fajrAngle = 15.0; ishaAngle = 15.0; ishaFixedAfterMaghrib = 0; }

    double jd = julianDate(year, month, day) - longitude / (15.0 * 24.0);
    double D = jd - 2451545.0;
    double g = fixAngle(357.529 + 0.98560028 * D);
    double q = fixAngle(280.459 + 0.98564736 * D);
    double L = fixAngle(q + 1.915 * Math.sin(deg2rad(g)) + 0.02 * Math.sin(deg2rad(2.0 * g)));
    double e = 23.439 - 0.00000036 * D;
    double RA = rad2deg(Math.atan2(Math.cos(deg2rad(e)) * Math.sin(deg2rad(L)), Math.cos(deg2rad(L)))) / 15.0;
    double eqt = q / 15.0 - fixHour(RA);
    double decl = rad2deg(Math.asin(Math.sin(deg2rad(e)) * Math.sin(deg2rad(L))));

    double midDay = fixHour(12.0 - eqt);
    double latRad = deg2rad(latitude);
    double declRad = deg2rad(decl);
    double tzAdjust = tzHours - longitude / 15.0;

    double fajrH = midDay - sunAngleOffset(fajrAngle, latRad, declRad) + tzAdjust;
    double sunriseH = midDay - sunAngleOffset(0.833, latRad, declRad) + tzAdjust;
    double dhuhrH = midDay + 2.0 / 60.0 + tzAdjust;
    double factor = "hanafi".equals(asrSchool) ? 2.0 : 1.0;
    double asrH = midDay + asrOffset(factor, latRad, declRad) + tzAdjust;
    double maghribH = midDay + sunAngleOffset(0.833, latRad, declRad) + tzAdjust;
    double ishaH = ishaFixedAfterMaghrib > 0
        ? maghribH + (ishaFixedAfterMaghrib / 60.0)
        : midDay + sunAngleOffset(ishaAngle, latRad, declRad) + tzAdjust;

    String dateISO = String.format(Locale.US, "%04d-%02d-%02d", year, month, day);
    return new DayTimes(
        dateISO,
        toMinutes(fajrH),
        toMinutes(sunriseH),
        toMinutes(dhuhrH),
        toMinutes(asrH),
        toMinutes(maghribH),
        toMinutes(ishaH)
    );
  }
}
`;
}

function buildSmartAudioPlayerJava(packageName: string): string {
  return `package ${packageName};

import android.content.Context;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

public final class SmartAudioPlayer {
  private static MediaPlayer player;

  private SmartAudioPlayer() {}

  public static synchronized void play(Context context, String rawName, boolean asAlarm) {
    stop();
    try {
      Context appCtx = context.getApplicationContext();
      Uri uri = null;
      if (rawName != null && !rawName.isEmpty() && !"default".equals(rawName)) {
        int resId = appCtx.getResources().getIdentifier(rawName, "raw", appCtx.getPackageName());
        if (resId != 0) {
          uri = Uri.parse("android.resource://" + appCtx.getPackageName() + "/" + resId);
        }
      }
      if (uri == null) {
        uri = RingtoneManager.getDefaultUri(
            asAlarm ? RingtoneManager.TYPE_ALARM : RingtoneManager.TYPE_NOTIFICATION
        );
      }
      if (uri == null) return;

      MediaPlayer mp = new MediaPlayer();
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(asAlarm ? AudioAttributes.USAGE_ALARM : AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        mp.setAudioAttributes(attrs);
      }
      mp.setDataSource(appCtx, uri);
      mp.setOnCompletionListener(m -> stop());
      mp.setOnErrorListener((m, what, extra) -> {
        stop();
        return true;
      });
      mp.prepare();
      mp.start();
      player = mp;
    } catch (Throwable ignored) {
      stop();
    }
  }

  public static synchronized void stop() {
    if (player != null) {
      try {
        if (player.isPlaying()) player.stop();
      } catch (Throwable ignored) {}
      try { player.reset(); } catch (Throwable ignored) {}
      try { player.release(); } catch (Throwable ignored) {}
      player = null;
    }
  }
}
`;
}

function buildPrayerAlarmReceiverJava(packageName: string, appName: string): string {
  return `package ${packageName};

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

public class PrayerAlarmReceiver extends BroadcastReceiver {
  public static final String ACTION_STOP_ADHAN = "${escapeJavaString(packageName)}.ACTION_STOP_ADHAN";
  public static final String CHANNEL_ID = "ab_prayer_channel_v1";
  private static final int NOTIF_ID_BASE = 8400;

  @Override
  public void onReceive(Context context, Intent intent) {
    if (intent == null) return;
    if (ACTION_STOP_ADHAN.equals(intent.getAction())) {
      SmartAudioPlayer.stop();
      NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) {
        for (int i = 0; i < 6; i++) nm.cancel(NOTIF_ID_BASE + i);
      }
      return;
    }

    String prayerKey = intent.getStringExtra("prayerKey");
    if (prayerKey == null) prayerKey = "fajr";
    String prayerNameAr = intent.getStringExtra("prayerNameAr");
    if (prayerNameAr == null) prayerNameAr = "الصلاة";
    String cityName = intent.getStringExtra("cityName");
    if (cityName == null) cityName = "";

    // Respect user consent & per-prayer settings strictly
    boolean consent = AppBuilderSmartServices.isUserConsentGranted(context);
    boolean notifAllowed = AppBuilderSmartServices.isPrayerNotifEnabled(context, prayerKey);
    boolean adhanAllowed = AppBuilderSmartServices.isPrayerAdhanEnabled(context, prayerKey);
    String soundMode = AppBuilderSmartServices.getSoundMode(context);
    String soundRaw = AppBuilderSmartServices.getSoundRawName(context);

    if (consent && notifAllowed) {
      NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          NotificationChannel ch = new NotificationChannel(
              CHANNEL_ID,
              "مواقيت الصلاة والأذان",
              NotificationManager.IMPORTANCE_HIGH
          );
          ch.setDescription("إشعارات دخول أوقات الصلاة");
          nm.createNotificationChannel(ch);
        }

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }

        Intent stopIntent = new Intent(context, PrayerAlarmReceiver.class);
        stopIntent.setAction(ACTION_STOP_ADHAN);
        PendingIntent stopPi = PendingIntent.getBroadcast(context, 991, stopIntent, piFlags);

        Intent launchIntent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        PendingIntent openPi = launchIntent != null
            ? PendingIntent.getActivity(context, 992, launchIntent, piFlags)
            : null;

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(context, CHANNEL_ID)
            : new Notification.Builder(context);

        String title = "حان الآن وقت صلاة " + prayerNameAr;
        String body = cityName.isEmpty() ? "${escapeJavaString(appName)}" : "بتوقيت " + cityName + " • ${escapeJavaString(appName)}";

        builder.setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText(body)
            .setAutoCancel(true);

        if (openPi != null) builder.setContentIntent(openPi);
        if ("adhan".equals(soundMode) && adhanAllowed) {
          builder.addAction(android.R.drawable.ic_media_pause, "إيقاف الأذان", stopPi);
        }

        int notifOffset = 0;
        if ("dhuhr".equals(prayerKey)) notifOffset = 1;
        else if ("asr".equals(prayerKey)) notifOffset = 2;
        else if ("maghrib".equals(prayerKey)) notifOffset = 3;
        else if ("isha".equals(prayerKey)) notifOffset = 4;

        try {
          nm.notify(NOTIF_ID_BASE + notifOffset, builder.build());
        } catch (SecurityException ignored) {}
      }
    }

    if (consent && !"silent".equals(soundMode)) {
      if ("adhan".equals(soundMode) && adhanAllowed) {
        SmartAudioPlayer.play(context, soundRaw, true);
      } else if ("notification".equals(soundMode) && notifAllowed) {
        SmartAudioPlayer.play(context, "ab_notif_tone", false);
      }
    }

    // Automatically reschedule upcoming prayers for today/tomorrow
    AppBuilderSmartServices.scheduleAllPrayers(context);
  }
}
`;
}

function buildSmartAlertReceiverJava(packageName: string, appName: string): string {
  return `package ${packageName};

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

public class SmartAlertReceiver extends BroadcastReceiver {
  public static final String CHANNEL_ID = "ab_smart_alerts_v1";

  @Override
  public void onReceive(Context context, Intent intent) {
    if (intent == null) return;
    int id = intent.getIntExtra("alertId", 9100);
    String title = intent.getStringExtra("title");
    String body = intent.getStringExtra("body");
    boolean repeatDaily = intent.getBooleanExtra("repeatDaily", false);
    int hour = intent.getIntExtra("hour", -1);
    int minute = intent.getIntExtra("minute", -1);
    if (title == null || title.isEmpty()) title = "${escapeJavaString(appName)}";
    if (body == null) body = "";

    NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    if (nm != null) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        NotificationChannel ch = new NotificationChannel(
            CHANNEL_ID,
            "التذكيرات والتنبيهات الذكية",
            NotificationManager.IMPORTANCE_HIGH
        );
        nm.createNotificationChannel(ch);
      }
      int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) piFlags |= PendingIntent.FLAG_IMMUTABLE;
      Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
      PendingIntent openPi = launch != null ? PendingIntent.getActivity(context, id, launch, piFlags) : null;

      Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
          ? new Notification.Builder(context, CHANNEL_ID)
          : new Notification.Builder(context);
      b.setSmallIcon(android.R.drawable.ic_dialog_info)
          .setContentTitle(title)
          .setContentText(body)
          .setAutoCancel(true);
      if (openPi != null) b.setContentIntent(openPi);
      try {
        nm.notify(9000 + Math.abs(id % 500), b.build());
      } catch (SecurityException ignored) {}
    }

    if (repeatDaily && hour >= 0 && minute >= 0) {
      AppBuilderSmartServices.scheduleDailyAlert(context, id, title, body, hour, minute);
    }
  }
}
`;
}

function buildSmartBackgroundReceiverJava(packageName: string): string {
  return `package ${packageName};

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class SmartBackgroundReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context context, Intent intent) {
    // Battery-friendly Doze-aware periodic hook
    AppBuilderSmartServices.runBackgroundTick(context);
  }
}
`;
}

function buildSmartBootReceiverJava(packageName: string, cfg: SmartServicesConfig): string {
  const calls: string[] = [];
  if (cfg.prayerTimes.enabled) {
    calls.push('    AppBuilderSmartServices.scheduleAllPrayers(context);');
  }
  if (cfg.scheduledNotifications.enabled || cfg.reminders.enabled) {
    calls.push('    AppBuilderSmartServices.scheduleConfiguredAlerts(context);');
  }
  if (cfg.backgroundWorker.enabled) {
    calls.push('    AppBuilderSmartServices.scheduleBackgroundWorker(context);');
  }
  return `package ${packageName};

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class SmartBootReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context context, Intent intent) {
    if (intent == null) return;
${calls.join('\n')}
  }
}
`;
}

function buildSmartServicesBridgeJava(packageName: string): string {
  return `package ${packageName};

import android.app.Activity;
import android.webkit.JavascriptInterface;

public class SmartServicesBridge {
  private final Activity activity;

  public SmartServicesBridge(Activity activity) {
    this.activity = activity;
  }

  @JavascriptInterface
  public void openPrayerTimes() {
    AppBuilderSmartServices.showPrayerTimesDialog(activity);
  }

  @JavascriptInterface
  public void openSettings() {
    AppBuilderSmartServices.showSettingsDialog(activity);
  }

  @JavascriptInterface
  public String getPrayerTimesJson() {
    return AppBuilderSmartServices.getTodayPrayerTimesJson(activity);
  }

  @JavascriptInterface
  public void stopAdhan() {
    AppBuilderSmartServices.stopAdhan(activity);
  }

  @JavascriptInterface
  public void setCity(String nameAr, double lat, double lng, int tzMinutes) {
    AppBuilderSmartServices.setCity(activity, nameAr, lat, lng, tzMinutes);
  }

  @JavascriptInterface
  public void requestDeviceLocation() {
    AppBuilderSmartServices.requestDeviceLocation(activity);
  }

  @JavascriptInterface
  public void setPrayerAdhanEnabled(String prayerKey, boolean enabled) {
    AppBuilderSmartServices.setPrayerAdhanEnabled(activity, prayerKey, enabled);
  }

  @JavascriptInterface
  public void setPrayerNotifEnabled(String prayerKey, boolean enabled) {
    AppBuilderSmartServices.setPrayerNotifEnabled(activity, prayerKey, enabled);
  }

  @JavascriptInterface
  public void setSoundSettings(String soundMode, String soundId) {
    AppBuilderSmartServices.setSoundSettings(activity, soundMode, soundId);
  }

  @JavascriptInterface
  public void setUserConsent(boolean granted) {
    AppBuilderSmartServices.setUserConsent(activity, granted);
  }

  @JavascriptInterface
  public void scheduleAlert(int id, String title, String body, long triggerAtMillis, boolean exact) {
    AppBuilderSmartServices.scheduleOneTimeAlert(activity, id, title, body, triggerAtMillis, exact);
  }

  @JavascriptInterface
  public void cancelAlert(int id) {
    AppBuilderSmartServices.cancelAlert(activity, id);
  }
}
`;
}

function buildAppBuilderSmartServicesJava(
  packageName: string,
  appName: string,
  cfg: SmartServicesConfig,
): string {
  const prayerEnabled = cfg.prayerTimes.enabled;
  const alertsEnabled =
    cfg.scheduledNotifications.enabled || cfg.reminders.enabled || cfg.exactAlarms.enabled;
  const bgEnabled = cfg.backgroundWorker.enabled;

  const citiesJson = escapeJavaString(
    JSON.stringify(
      SMART_SERVICE_CITIES.map((c) => ({
        id: c.id,
        nameAr: c.nameAr,
        lat: c.latitude,
        lng: c.longitude,
        tz: c.timezoneOffsetMinutes,
      })),
    ),
  );
  const defaultSchedJson = escapeJavaString(JSON.stringify(cfg.scheduledNotifications.items || []));
  const defaultRemindersJson = escapeJavaString(JSON.stringify(cfg.reminders.items || []));

  const methodObj =
    PRAYER_CALC_METHODS.find((m) => m.id === cfg.prayerTimes.calcMethod) || PRAYER_CALC_METHODS[0];

  return `package ${packageName};

import android.app.Activity;
import android.app.AlarmManager;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.CheckBox;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.util.Calendar;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * App Builder Smart Services — Unified Native Android Runtime.
 * Only generated and injected when at least one smart service is explicitly enabled.
 */
public final class AppBuilderSmartServices {
  private static final String PREFS = "ab_smart_services_prefs";
  private static final Handler MAIN = new Handler(Looper.getMainLooper());
  private static final boolean PRAYER_ENABLED = ${prayerEnabled ? 'true' : 'false'};
  private static final boolean ALERTS_ENABLED = ${alertsEnabled ? 'true' : 'false'};
  private static final boolean BG_ENABLED = ${bgEnabled ? 'true' : 'false'};
  private static final boolean DEFAULT_CONSENT = ${cfg.prayerTimes.requireUserConsent ? 'false' : 'true'};
  private static final String DEFAULT_CITY_AR = "${escapeJavaString(cfg.prayerTimes.cityNameAr)}";
  private static final double DEFAULT_LAT = ${cfg.prayerTimes.latitude};
  private static final double DEFAULT_LNG = ${cfg.prayerTimes.longitude};
  private static final int DEFAULT_TZ_MIN = ${cfg.prayerTimes.timezoneOffsetMinutes};
  private static final String DEFAULT_METHOD = "${escapeJavaString(methodObj.id)}";
  private static final String DEFAULT_SCHOOL = "${escapeJavaString(cfg.prayerTimes.asrSchool)}";
  private static final String DEFAULT_SOUND_MODE = "${escapeJavaString(cfg.prayerTimes.soundMode)}";
  private static final String DEFAULT_SOUND_ID = "${escapeJavaString(cfg.prayerTimes.soundId)}";
  private static final int BG_INTERVAL_MIN = ${Math.max(15, Math.round(cfg.backgroundWorker.intervalMinutes))};
  private static final String CITIES_JSON = "${citiesJson}";
  private static final String DEFAULT_SCHED_JSON = "${defaultSchedJson}";
  private static final String DEFAULT_REMINDERS_JSON = "${defaultRemindersJson}";
  private static boolean initialized = false;

  private AppBuilderSmartServices() {}

  private static SharedPreferences prefs(Context ctx) {
    return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
  }

  public static void init(final Activity activity) {
    if (activity == null) return;
    if (initialized) return;
    initialized = true;

    MAIN.post(() -> {
      if (PRAYER_ENABLED && !prefs(activity).contains("consent_answered") && ${cfg.prayerTimes.requireUserConsent ? 'true' : 'false'}) {
        showConsentPrompt(activity);
      } else {
        if (PRAYER_ENABLED) scheduleAllPrayers(activity);
      }
      if (ALERTS_ENABLED) scheduleConfiguredAlerts(activity);
      if (BG_ENABLED) scheduleBackgroundWorker(activity);
    });
  }

  private static void showConsentPrompt(final Activity activity) {
    try {
      new AlertDialog.Builder(activity)
          .setTitle("تفعيل إشعارات مواقيت الصلاة والأذان")
          .setMessage("هل ترغب في تفعيل إشعارات دخول وقت الصلاة وتشغيل صوت الأذان على جهازك؟ يمكنك تعديل أو إيقاف أي صلاة في أي وقت.")
          .setCancelable(true)
          .setPositiveButton("نعم، تفعيل", (d, w) -> {
            prefs(activity).edit()
                .putBoolean("consent_answered", true)
                .putBoolean("user_consent", true)
                .apply();
            scheduleAllPrayers(activity);
            Toast.makeText(activity, "تم تفعيل إشعارات مواقيت الصلاة", Toast.LENGTH_SHORT).show();
          })
          .setNegativeButton("لاحقاً", (d, w) -> {
            prefs(activity).edit()
                .putBoolean("consent_answered", true)
                .putBoolean("user_consent", false)
                .apply();
          })
          .show();
    } catch (Throwable ignored) {}
  }

  public static boolean isUserConsentGranted(Context ctx) {
    return prefs(ctx).getBoolean("user_consent", DEFAULT_CONSENT);
  }

  public static void setUserConsent(Context ctx, boolean granted) {
    prefs(ctx).edit().putBoolean("consent_answered", true).putBoolean("user_consent", granted).apply();
    if (granted && PRAYER_ENABLED) {
      scheduleAllPrayers(ctx);
    } else if (!granted) {
      stopAdhan(ctx);
    }
  }

  public static String getCityNameAr(Context ctx) {
    return prefs(ctx).getString("city_name_ar", DEFAULT_CITY_AR);
  }
  public static double getLat(Context ctx) {
    return Double.longBitsToDouble(prefs(ctx).getLong("lat_bits", Double.doubleToLongBits(DEFAULT_LAT)));
  }
  public static double getLng(Context ctx) {
    return Double.longBitsToDouble(prefs(ctx).getLong("lng_bits", Double.doubleToLongBits(DEFAULT_LNG)));
  }
  public static int getTzMinutes(Context ctx) {
    return prefs(ctx).getInt("tz_min", DEFAULT_TZ_MIN);
  }
  public static String getCalcMethod(Context ctx) {
    return prefs(ctx).getString("calc_method", DEFAULT_METHOD);
  }
  public static String getAsrSchool(Context ctx) {
    return prefs(ctx).getString("asr_school", DEFAULT_SCHOOL);
  }
  public static String getSoundMode(Context ctx) {
    return prefs(ctx).getString("sound_mode", DEFAULT_SOUND_MODE);
  }
  public static String getSoundId(Context ctx) {
    return prefs(ctx).getString("sound_id", DEFAULT_SOUND_ID);
  }
  public static String getSoundRawName(Context ctx) {
    String id = getSoundId(ctx);
    if ("adhan_makkah".equals(id)) return "ab_adhan_makkah";
    if ("adhan_madinah".equals(id)) return "ab_adhan_madinah";
    if ("adhan_soft".equals(id)) return "ab_adhan_soft";
    if ("notif_tone".equals(id)) return "ab_notif_tone";
    return "default";
  }

  public static boolean isPrayerAdhanEnabled(Context ctx, String key) {
    boolean defVal = getDefaultAdhanForKey(key);
    return prefs(ctx).getBoolean("adhan_" + key, defVal);
  }

  public static boolean isPrayerNotifEnabled(Context ctx, String key) {
    boolean defVal = getDefaultNotifForKey(key);
    return prefs(ctx).getBoolean("notif_" + key, defVal);
  }

  private static boolean getDefaultAdhanForKey(String key) {
    if ("fajr".equals(key)) return ${cfg.prayerTimes.adhanEnabledByPrayer.fajr ? 'true' : 'false'};
    if ("dhuhr".equals(key)) return ${cfg.prayerTimes.adhanEnabledByPrayer.dhuhr ? 'true' : 'false'};
    if ("asr".equals(key)) return ${cfg.prayerTimes.adhanEnabledByPrayer.asr ? 'true' : 'false'};
    if ("maghrib".equals(key)) return ${cfg.prayerTimes.adhanEnabledByPrayer.maghrib ? 'true' : 'false'};
    if ("isha".equals(key)) return ${cfg.prayerTimes.adhanEnabledByPrayer.isha ? 'true' : 'false'};
    return true;
  }

  private static boolean getDefaultNotifForKey(String key) {
    if ("fajr".equals(key)) return ${cfg.prayerTimes.notificationsEnabledByPrayer.fajr ? 'true' : 'false'};
    if ("dhuhr".equals(key)) return ${cfg.prayerTimes.notificationsEnabledByPrayer.dhuhr ? 'true' : 'false'};
    if ("asr".equals(key)) return ${cfg.prayerTimes.notificationsEnabledByPrayer.asr ? 'true' : 'false'};
    if ("maghrib".equals(key)) return ${cfg.prayerTimes.notificationsEnabledByPrayer.maghrib ? 'true' : 'false'};
    if ("isha".equals(key)) return ${cfg.prayerTimes.notificationsEnabledByPrayer.isha ? 'true' : 'false'};
    return true;
  }

  public static void setCity(Context ctx, String nameAr, double lat, double lng, int tzMinutes) {
    prefs(ctx).edit()
        .putString("city_name_ar", nameAr)
        .putLong("lat_bits", Double.doubleToLongBits(lat))
        .putLong("lng_bits", Double.doubleToLongBits(lng))
        .putInt("tz_min", tzMinutes)
        .apply();
    if (PRAYER_ENABLED) scheduleAllPrayers(ctx);
  }

  public static void setPrayerAdhanEnabled(Context ctx, String key, boolean enabled) {
    prefs(ctx).edit().putBoolean("adhan_" + key, enabled).apply();
  }

  public static void setPrayerNotifEnabled(Context ctx, String key, boolean enabled) {
    prefs(ctx).edit().putBoolean("notif_" + key, enabled).apply();
  }

  public static void setSoundSettings(Context ctx, String soundMode, String soundId) {
    prefs(ctx).edit()
        .putString("sound_mode", soundMode)
        .putString("sound_id", soundId)
        .apply();
  }

  public static void stopAdhan(Context ctx) {
    ${prayerEnabled ? 'SmartAudioPlayer.stop();' : ''}
  }

  public static void requestDeviceLocation(final Activity activity) {
    if (activity == null) return;
    MAIN.post(() -> {
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          boolean hasFine = activity.checkSelfPermission("android.permission.ACCESS_FINE_LOCATION") == PackageManager.PERMISSION_GRANTED;
          boolean hasCoarse = activity.checkSelfPermission("android.permission.ACCESS_COARSE_LOCATION") == PackageManager.PERMISSION_GRANTED;
          if (!hasFine && !hasCoarse) {
            activity.requestPermissions(new String[]{"android.permission.ACCESS_COARSE_LOCATION", "android.permission.ACCESS_FINE_LOCATION"}, 4209);
            return;
          }
        }
        LocationManager lm = (LocationManager) activity.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return;
        Location loc = lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
        if (loc == null) loc = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER);
        if (loc != null) {
          int tzMin = java.util.TimeZone.getDefault().getOffset(System.currentTimeMillis()) / 60000;
          setCity(activity, "موقعي الحالي", loc.getLatitude(), loc.getLongitude(), tzMin);
          Toast.makeText(activity, "تم تحديث مواقيت الصلاة حسب موقعك", Toast.LENGTH_SHORT).show();
        } else {
          Toast.makeText(activity, "تعذر جلب الموقع حالياً. اختر مدينتك يدوياً.", Toast.LENGTH_SHORT).show();
        }
      } catch (Throwable ignored) {}
    });
  }

  public static String getTodayPrayerTimesJson(Context ctx) {
    ${
      prayerEnabled
        ? `try {
      Calendar cal = Calendar.getInstance();
      PrayerTimesCalculator.DayTimes dt = PrayerTimesCalculator.calculate(
          cal, getLat(ctx), getLng(ctx), getTzMinutes(ctx), getCalcMethod(ctx), getAsrSchool(ctx));
      JSONObject obj = dt.toJson();
      obj.put("city", getCityNameAr(ctx));
      obj.put("method", getCalcMethod(ctx));
      obj.put("asrSchool", getAsrSchool(ctx));
      obj.put("soundMode", getSoundMode(ctx));
      obj.put("soundId", getSoundId(ctx));
      obj.put("consentGranted", isUserConsentGranted(ctx));
      return obj.toString();
    } catch (Throwable e) { return "{}"; }`
        : `return "{}";`
    }
  }

  public static void scheduleAllPrayers(Context ctx) {
    ${
      prayerEnabled
        ? `try {
      if (!isUserConsentGranted(ctx)) return;
      AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
      if (am == null) return;
      Calendar now = Calendar.getInstance();
      int nowMin = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
      PrayerTimesCalculator.DayTimes today = PrayerTimesCalculator.calculate(
          now, getLat(ctx), getLng(ctx), getTzMinutes(ctx), getCalcMethod(ctx), getAsrSchool(ctx));
      Calendar tomorrowCal = (Calendar) now.clone();
      tomorrowCal.add(Calendar.DAY_OF_MONTH, 1);
      PrayerTimesCalculator.DayTimes tomorrow = PrayerTimesCalculator.calculate(
          tomorrowCal, getLat(ctx), getLng(ctx), getTzMinutes(ctx), getCalcMethod(ctx), getAsrSchool(ctx));

      String[] keys = new String[]{"fajr", "dhuhr", "asr", "maghrib", "isha"};
      String[] namesAr = new String[]{"الفجر", "الظهر", "العصر", "المغرب", "العشاء"};
      String cityName = getCityNameAr(ctx);

      for (int i = 0; i < keys.length; i++) {
        String key = keys[i];
        int pMin = today.getByKey(key);
        Calendar target = (Calendar) now.clone();
        if (pMin <= nowMin) {
          target.add(Calendar.DAY_OF_MONTH, 1);
          pMin = tomorrow.getByKey(key);
        }
        target.set(Calendar.HOUR_OF_DAY, pMin / 60);
        target.set(Calendar.MINUTE, pMin % 60);
        target.set(Calendar.SECOND, 0);
        target.set(Calendar.MILLISECOND, 0);

        Intent intent = new Intent(ctx, PrayerAlarmReceiver.class);
        intent.putExtra("prayerKey", key);
        intent.putExtra("prayerNameAr", namesAr[i]);
        intent.putExtra("cityName", cityName);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getBroadcast(ctx, 8400 + i, intent, flags);
        scheduleCompatAlarm(am, target.getTimeInMillis(), pi, true);
      }
    } catch (Throwable ignored) {}`
        : ``
    }
  }

  public static void scheduleConfiguredAlerts(Context ctx) {
    ${
      alertsEnabled
        ? `try {
      JSONArray sched = new JSONArray(DEFAULT_SCHED_JSON);
      for (int i = 0; i < sched.length(); i++) {
        JSONObject item = sched.optJSONObject(i);
        if (item == null || !item.optBoolean("enabled", true)) continue;
        String[] hm = item.optString("timeHHMM", "09:00").split(":");
        int h = Integer.parseInt(hm[0]);
        int m = Integer.parseInt(hm[1]);
        scheduleDailyAlert(ctx, 100 + i, item.optString("title", "${escapeJavaString(appName)}"), item.optString("body", ""), h, m);
      }
      JSONArray rems = new JSONArray(DEFAULT_REMINDERS_JSON);
      for (int i = 0; i < rems.length(); i++) {
        JSONObject item = rems.optJSONObject(i);
        if (item == null || !item.optBoolean("enabled", true)) continue;
        String[] hm = item.optString("timeHHMM", "08:00").split(":");
        int h = Integer.parseInt(hm[0]);
        int m = Integer.parseInt(hm[1]);
        scheduleDailyAlert(ctx, 300 + i, item.optString("title", "تذكير"), item.optString("body", ""), h, m);
      }
    } catch (Throwable ignored) {}`
        : ``
    }
  }

  public static void scheduleDailyAlert(Context ctx, int id, String title, String body, int hour, int minute) {
    ${
      alertsEnabled
        ? `try {
      Calendar target = Calendar.getInstance();
      target.set(Calendar.HOUR_OF_DAY, hour);
      target.set(Calendar.MINUTE, minute);
      target.set(Calendar.SECOND, 0);
      if (target.getTimeInMillis() <= System.currentTimeMillis()) {
        target.add(Calendar.DAY_OF_MONTH, 1);
      }
      scheduleOneTimeAlertInternal(ctx, id, title, body, target.getTimeInMillis(), ${cfg.exactAlarms.enabled ? 'true' : 'false'}, true, hour, minute);
    } catch (Throwable ignored) {}`
        : ``
    }
  }

  public static void scheduleOneTimeAlert(Context ctx, int id, String title, String body, long triggerAtMillis, boolean exact) {
    ${
      alertsEnabled
        ? `scheduleOneTimeAlertInternal(ctx, id, title, body, triggerAtMillis, exact, false, -1, -1);`
        : ``
    }
  }

  ${
    alertsEnabled
      ? `private static void scheduleOneTimeAlertInternal(
      Context ctx, int id, String title, String body, long triggerAtMillis, boolean exact, boolean repeatDaily, int hour, int minute) {
    try {
      AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
      if (am == null) return;
      Intent intent = new Intent(ctx, SmartAlertReceiver.class);
      intent.putExtra("alertId", id);
      intent.putExtra("title", title);
      intent.putExtra("body", body);
      intent.putExtra("repeatDaily", repeatDaily);
      intent.putExtra("hour", hour);
      intent.putExtra("minute", minute);
      int flags = PendingIntent.FLAG_UPDATE_CURRENT;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
      PendingIntent pi = PendingIntent.getBroadcast(ctx, 9000 + id, intent, flags);
      scheduleCompatAlarm(am, triggerAtMillis, pi, exact);
    } catch (Throwable ignored) {}
  }`
      : ''
  }

  public static void cancelAlert(Context ctx, int id) {
    ${
      alertsEnabled
        ? `try {
      AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
      if (am == null) return;
      Intent intent = new Intent(ctx, SmartAlertReceiver.class);
      int flags = PendingIntent.FLAG_UPDATE_CURRENT;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
      PendingIntent pi = PendingIntent.getBroadcast(ctx, 9000 + id, intent, flags);
      am.cancel(pi);
    } catch (Throwable ignored) {}`
        : ``
    }
  }

  public static void scheduleBackgroundWorker(Context ctx) {
    ${
      bgEnabled
        ? `try {
      AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
      if (am == null) return;
      Intent intent = new Intent(ctx, SmartBackgroundReceiver.class);
      int flags = PendingIntent.FLAG_UPDATE_CURRENT;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
      PendingIntent pi = PendingIntent.getBroadcast(ctx, 9600, intent, flags);
      long intervalMs = Math.max(15L, (long) BG_INTERVAL_MIN) * 60_000L;
      long triggerAt = System.currentTimeMillis() + intervalMs;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
      } else {
        am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi);
      }
    } catch (Throwable ignored) {}`
        : ``
    }
  }

  public static void runBackgroundTick(Context ctx) {
    if (PRAYER_ENABLED) scheduleAllPrayers(ctx);
    if (BG_ENABLED) scheduleBackgroundWorker(ctx);
  }

  private static void scheduleCompatAlarm(AlarmManager am, long triggerAtMs, PendingIntent pi, boolean exact) {
    try {
      if (exact && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        if (am.canScheduleExactAlarms()) {
          am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
        } else {
          am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
        }
      } else if (exact && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
      } else {
        am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
      }
    } catch (SecurityException se) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
      } else {
        am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
      }
    }
  }

  public static void showPrayerTimesDialog(final Activity activity) {
    if (activity == null) return;
    MAIN.post(() -> {
      ${
        prayerEnabled
          ? `try {
        Calendar cal = Calendar.getInstance();
        PrayerTimesCalculator.DayTimes dt = PrayerTimesCalculator.calculate(
            cal, getLat(activity), getLng(activity), getTzMinutes(activity), getCalcMethod(activity), getAsrSchool(activity));
        LinearLayout root = new LinearLayout(activity);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(42, 32, 42, 24);
        root.setBackgroundColor(Color.parseColor("#111723"));

        TextView subtitle = new TextView(activity);
        subtitle.setText("المدينة: " + getCityNameAr(activity) + "  •  " + dt.dateISO);
        subtitle.setTextColor(Color.parseColor("#94A3B8"));
        subtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        subtitle.setGravity(Gravity.CENTER);
        subtitle.setPadding(0, 0, 0, 20);
        root.addView(subtitle);

        String[] labels = new String[]{"الفجر", "الشروق", "الظهر", "العصر", "المغرب", "العشاء"};
        int[] mins = new int[]{dt.fajrMin, dt.sunriseMin, dt.dhuhrMin, dt.asrMin, dt.maghribMin, dt.ishaMin};
        for (int i = 0; i < labels.length; i++) {
          LinearLayout row = new LinearLayout(activity);
          row.setOrientation(LinearLayout.HORIZONTAL);
          row.setPadding(24, 18, 24, 18);
          row.setBackgroundColor(i % 2 == 0 ? Color.parseColor("#1E293B") : Color.parseColor("#0F172A"));

          TextView name = new TextView(activity);
          name.setText(labels[i]);
          name.setTextColor(Color.WHITE);
          name.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
          name.setTypeface(null, Typeface.BOLD);
          LinearLayout.LayoutParams lp1 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
          name.setLayoutParams(lp1);

          TextView time = new TextView(activity);
          time.setText(PrayerTimesCalculator.formatMinutes(mins[i]));
          time.setTextColor(Color.parseColor("#10B981"));
          time.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
          time.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);

          row.addView(time);
          row.addView(name);
          root.addView(row);
        }

        new AlertDialog.Builder(activity)
            .setTitle("مواقيت الصلاة اليوم")
            .setView(root)
            .setPositiveButton("الإعدادات والصوت", (d, w) -> showSettingsDialog(activity))
            .setNegativeButton("إغلاق", null)
            .show();
      } catch (Throwable ignored) {}`
          : `Toast.makeText(activity, "خدمة مواقيت الصلاة غير مفعلة في هذا التطبيق.", Toast.LENGTH_SHORT).show();`
      }
    });
  }

  public static void showSettingsDialog(final Activity activity) {
    if (activity == null) return;
    MAIN.post(() -> {
      ${
        prayerEnabled
          ? `try {
        ScrollView sv = new ScrollView(activity);
        LinearLayout root = new LinearLayout(activity);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(36, 24, 36, 16);
        sv.addView(root);

        final CheckBox consentBox = new CheckBox(activity);
        consentBox.setText("تفعيل الإشعارات وتشغيل الأذان تلقائياً");
        consentBox.setChecked(isUserConsentGranted(activity));
        root.addView(consentBox);

        final String[] keys = new String[]{"fajr", "dhuhr", "asr", "maghrib", "isha"};
        final String[] names = new String[]{"أذان الفجر", "أذان الظهر", "أذان العصر", "أذان المغرب", "أذان العشاء"};
        final CheckBox[] boxes = new CheckBox[keys.length];
        for (int i = 0; i < keys.length; i++) {
          CheckBox cb = new CheckBox(activity);
          cb.setText(names[i]);
          cb.setChecked(isPrayerAdhanEnabled(activity, keys[i]));
          boxes[i] = cb;
          root.addView(cb);
        }

        new AlertDialog.Builder(activity)
            .setTitle("إعدادات الصلاة والأذان")
            .setView(sv)
            .setPositiveButton("حفظ", (d, w) -> {
              setUserConsent(activity, consentBox.isChecked());
              for (int i = 0; i < keys.length; i++) {
                setPrayerAdhanEnabled(activity, keys[i], boxes[i].isChecked());
              }
              scheduleAllPrayers(activity);
              Toast.makeText(activity, "تم حفظ الإعدادات", Toast.LENGTH_SHORT).show();
            })
            .setNeutralButton("تغيير المدينة", (d, w) -> showCityPickerDialog(activity))
            .setNegativeButton("إيقاف الأذان", (d, w) -> stopAdhan(activity))
            .show();
      } catch (Throwable ignored) {}`
          : `Toast.makeText(activity, "لا توجد إعدادات نشطة حالياً.", Toast.LENGTH_SHORT).show();`
      }
    });
  }

  public static void showCityPickerDialog(final Activity activity) {
    if (activity == null) return;
    MAIN.post(() -> {
      try {
        final JSONArray arr = new JSONArray(CITIES_JSON);
        final String[] items = new String[arr.length()];
        for (int i = 0; i < arr.length(); i++) {
          items[i] = arr.getJSONObject(i).getString("nameAr");
        }
        new AlertDialog.Builder(activity)
            .setTitle("اختر المدينة")
            .setItems(items, (d, which) -> {
              try {
                JSONObject c = arr.getJSONObject(which);
                setCity(activity, c.getString("nameAr"), c.getDouble("lat"), c.getDouble("lng"), c.getInt("tz"));
                Toast.makeText(activity, "تم تحديث المدينة: " + c.getString("nameAr"), Toast.LENGTH_SHORT).show();
              } catch (Throwable ignored) {}
            })
            .setNegativeButton("إلغاء", null)
            .show();
      } catch (Throwable ignored) {}
    });
  }
}
`;
}

export function writeSmartServicesAndroidFiles(params: {
  androidRoot: string;
  packageName: string;
  appName: string;
  config?: SmartServicesConfig | null;
}): { injected: boolean; audioInjected: boolean; writtenFiles: string[] } {
  const { androidRoot, packageName, appName, config } = params;
  if (!config || !hasAnySmartServiceEnabled(config)) {
    return { injected: false, audioInjected: false, writtenFiles: [] };
  }

  const pkgDir = path.join(androidRoot, 'app', 'src', 'main', 'java', ...packageName.split('.'));
  const resDir = path.join(androidRoot, 'app', 'src', 'main', 'res');
  fs.mkdirSync(pkgDir, { recursive: true });
  const writtenFiles: string[] = [];

  // Always write unified facade & JS bridge when any smart service is enabled
  fs.writeFileSync(
    path.join(pkgDir, 'AppBuilderSmartServices.java'),
    buildAppBuilderSmartServicesJava(packageName, appName, config),
    'utf8',
  );
  writtenFiles.push('AppBuilderSmartServices.java');

  fs.writeFileSync(
    path.join(pkgDir, 'SmartServicesBridge.java'),
    buildSmartServicesBridgeJava(packageName),
    'utf8',
  );
  writtenFiles.push('SmartServicesBridge.java');

  let audioInjected = false;
  if (config.prayerTimes.enabled) {
    fs.writeFileSync(
      path.join(pkgDir, 'PrayerTimesCalculator.java'),
      buildPrayerTimesCalculatorJava(packageName),
      'utf8',
    );
    writtenFiles.push('PrayerTimesCalculator.java');

    fs.writeFileSync(
      path.join(pkgDir, 'SmartAudioPlayer.java'),
      buildSmartAudioPlayerJava(packageName),
      'utf8',
    );
    writtenFiles.push('SmartAudioPlayer.java');

    fs.writeFileSync(
      path.join(pkgDir, 'PrayerAlarmReceiver.java'),
      buildPrayerAlarmReceiverJava(packageName, appName),
      'utf8',
    );
    writtenFiles.push('PrayerAlarmReceiver.java');

    writePrayerAudioRawAssets(resDir);
    audioInjected = true;
    writtenFiles.push(
      'res/raw/ab_adhan_makkah.wav',
      'res/raw/ab_adhan_madinah.wav',
      'res/raw/ab_adhan_soft.wav',
      'res/raw/ab_notif_tone.wav',
    );
  }

  const needsAlerts =
    config.scheduledNotifications.enabled || config.reminders.enabled || config.exactAlarms.enabled;
  if (needsAlerts) {
    fs.writeFileSync(
      path.join(pkgDir, 'SmartAlertReceiver.java'),
      buildSmartAlertReceiverJava(packageName, appName),
      'utf8',
    );
    writtenFiles.push('SmartAlertReceiver.java');
  }

  if (config.backgroundWorker.enabled) {
    fs.writeFileSync(
      path.join(pkgDir, 'SmartBackgroundReceiver.java'),
      buildSmartBackgroundReceiverJava(packageName),
      'utf8',
    );
    writtenFiles.push('SmartBackgroundReceiver.java');
  }

  const requiredPerms = getRequiredSmartServicePermissions(config);
  if (
    (config.prayerTimes.enabled || needsAlerts || config.backgroundWorker.enabled) &&
    requiredPerms.includes('android.permission.RECEIVE_BOOT_COMPLETED')
  ) {
    fs.writeFileSync(
      path.join(pkgDir, 'SmartBootReceiver.java'),
      buildSmartBootReceiverJava(packageName, config),
      'utf8',
    );
    writtenFiles.push('SmartBootReceiver.java');
  }

  return { injected: true, audioInjected, writtenFiles };
}

export function injectFlutterSmartServicesChannel(
  androidRoot: string,
  packageName: string,
): boolean {
  const pkgPath = packageName.replace(/\./g, path.sep);
  const ktPath = path.join(androidRoot, 'app', 'src', 'main', 'kotlin', pkgPath, 'MainActivity.kt');
  if (!fs.existsSync(ktPath)) return false;

  const current = fs.readFileSync(ktPath, 'utf8');
  if (current.includes('com.appbuilder/smart_services')) return true;

  const replacement = `package ${packageName}

import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
  private val CHANNEL = "com.appbuilder/smart_services"

  override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
    super.configureFlutterEngine(flutterEngine)
    MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL).setMethodCallHandler { call, result ->
      when (call.method) {
        "init" -> { AppBuilderSmartServices.init(this); result.success(true) }
        "openPrayerTimes" -> { AppBuilderSmartServices.showPrayerTimesDialog(this); result.success(true) }
        "openSettings" -> { AppBuilderSmartServices.showSettingsDialog(this); result.success(true) }
        "getPrayerTimesJson" -> result.success(AppBuilderSmartServices.getTodayPrayerTimesJson(this))
        "stopAdhan" -> { AppBuilderSmartServices.stopAdhan(this); result.success(true) }
        "setCity" -> {
          val name = call.argument<String>("nameAr") ?: ""
          val lat = call.argument<Double>("latitude") ?: 0.0
          val lng = call.argument<Double>("longitude") ?: 0.0
          val tz = call.argument<Int>("timezoneOffsetMinutes") ?: 0
          AppBuilderSmartServices.setCity(this, name, lat, lng, tz)
          result.success(true)
        }
        "requestDeviceLocation" -> { AppBuilderSmartServices.requestDeviceLocation(this); result.success(true) }
        "setPrayerAdhanEnabled" -> {
          val key = call.argument<String>("prayerKey") ?: "fajr"
          val en = call.argument<Boolean>("enabled") ?: true
          AppBuilderSmartServices.setPrayerAdhanEnabled(this, key, en)
          result.success(true)
        }
        "setUserConsent" -> {
          val granted = call.argument<Boolean>("granted") ?: false
          AppBuilderSmartServices.setUserConsent(this, granted)
          result.success(true)
        }
        "scheduleAlert" -> {
          val id = call.argument<Int>("id") ?: 1
          val title = call.argument<String>("title") ?: ""
          val body = call.argument<String>("body") ?: ""
          val ts = call.argument<Number>("triggerAtMillis")?.toLong() ?: System.currentTimeMillis()
          val exact = call.argument<Boolean>("exact") ?: false
          AppBuilderSmartServices.scheduleOneTimeAlert(this, id, title, body, ts, exact)
          result.success(true)
        }
        "cancelAlert" -> {
          val id = call.argument<Int>("id") ?: 1
          AppBuilderSmartServices.cancelAlert(this, id)
          result.success(true)
        }
        else -> result.notImplemented()
      }
    }
  }
}
`;
  fs.writeFileSync(ktPath, replacement, 'utf8');
  return true;
}
