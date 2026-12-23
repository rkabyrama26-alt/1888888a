import fs from 'node:fs';
import path from 'node:path';

function escapeJavaString(value: string): string {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '')
    .replace(/\n/g, '\\n');
}

export function writeMediaControlResources(resDir: string): void {
  const drawableDir = path.join(resDir, 'drawable');
  const layoutDir = path.join(resDir, 'layout');
  const valuesDir = path.join(resDir, 'values');
  const valuesNightDir = path.join(resDir, 'values-night');

  fs.mkdirSync(drawableDir, { recursive: true });
  fs.mkdirSync(layoutDir, { recursive: true });
  fs.mkdirSync(valuesDir, { recursive: true });
  fs.mkdirSync(valuesNightDir, { recursive: true });

  // Light theme colors
  fs.writeFileSync(
    path.join(valuesDir, 'ab_media_colors.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <color name="ab_media_surface">#F8FAFC</color>
  <color name="ab_media_stroke">#E2E8F0</color>
  <color name="ab_media_title">#0F172A</color>
  <color name="ab_media_subtitle">#475569</color>
  <color name="ab_media_time">#64748B</color>
  <color name="ab_media_icon">#1E293B</color>
  <color name="ab_media_accent">#059669</color>
  <color name="ab_media_on_accent">#FFFFFF</color>
  <color name="ab_media_track">#CBD5E1</color>
  <color name="ab_media_close_bg">#E2E8F0</color>
  <color name="ab_media_close_icon">#334155</color>
  <color name="ab_media_thumb_bg">#E2E8F0</color>
  <color name="ab_media_badge_bg">#E6F7F1</color>
  <color name="ab_media_badge_text">#047857</color>
</resources>
`,
    'utf8',
  );

  // Dark theme colors (automatic via Android system UI night mode)
  fs.writeFileSync(
    path.join(valuesNightDir, 'ab_media_colors.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <color name="ab_media_surface">#101826</color>
  <color name="ab_media_stroke">#243247</color>
  <color name="ab_media_title">#F8FAFC</color>
  <color name="ab_media_subtitle">#94A3B8</color>
  <color name="ab_media_time">#CBD5E1</color>
  <color name="ab_media_icon">#E2E8F0</color>
  <color name="ab_media_accent">#10B981</color>
  <color name="ab_media_on_accent">#062018</color>
  <color name="ab_media_track">#293548</color>
  <color name="ab_media_close_bg">#1F2B3E</color>
  <color name="ab_media_close_icon">#F1F5F9</color>
  <color name="ab_media_thumb_bg">#1E293B</color>
  <color name="ab_media_badge_bg">#103329</color>
  <color name="ab_media_badge_text">#6EE7B7</color>
</resources>
`,
    'utf8',
  );

  // Vector icons (pure #FFFFFF so SystemUI MediaStyle tints automatically on API 28-34
  // and RemoteViews tints explicitly with theme colors on API 24-29)
  const vectors: Record<string, string> = {
    'ic_ab_media_close.xml': `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#FFFFFF"
      android:pathData="M19,6.41L17.59,5 12,10.59 6.41,5 5,6.41 10.59,12 5,17.59 6.41,19 12,13.41 17.59,19 19,17.59 13.41,12z" />
</vector>
`,
    'ic_ab_media_play.xml': `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#FFFFFF"
      android:pathData="M8,5.14v13.72c0,0.79 0.87,1.27 1.54,0.84l10.67,-6.86c0.61,-0.39 0.61,-1.29 0,-1.68L9.54,4.3C8.87,3.87 8,4.35 8,5.14z" />
</vector>
`,
    'ic_ab_media_pause.xml': `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#FFFFFF"
      android:pathData="M7,5h3.5c0.55,0 1,0.45 1,1v12c0,0.55 -0.45,1 -1,1H7c-0.55,0 -1,-0.45 -1,-1V6c0,-0.55 0.45,-1 1,-1zM13.5,5H17c0.55,0 1,0.45 1,1v12c0,0.55 -0.45,1 -1,1h-3.5c-0.55,0 -1,-0.45 -1,-1V6c0,-0.55 0.45,-1 1,-1z" />
</vector>
`,
    'ic_ab_media_rewind.xml': `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#FFFFFF"
      android:pathData="M11.99,5V1l-5,5 5,5V7c3.31,0 6,2.69 6,6s-2.69,6 -6,6 -6,-2.69 -6,-6h-2c0,4.42 3.58,8 8,8s8,-3.58 8,-8 -3.58,-8 -8,-8zM10.89,16h-0.85v-3.26l-1.01,0.31v-0.69l1.77,-0.63h0.09V16zM15.17,14.24c0,0.32 -0.03,0.6 -0.1,0.82s-0.17,0.42 -0.29,0.57 -0.28,0.26 -0.45,0.33 -0.37,0.1 -0.59,0.1 -0.41,-0.03 -0.59,-0.1 -0.33,-0.18 -0.46,-0.33 -0.23,-0.34 -0.3,-0.57 -0.11,-0.5 -0.11,-0.82V13.5c0,-0.32 0.03,-0.6 0.1,-0.82s0.17,-0.42 0.29,-0.57 0.28,-0.26 0.45,-0.33 0.37,-0.1 0.59,-0.1 0.41,0.03 0.59,0.1 0.33,0.18 0.46,0.33 0.23,0.34 0.3,0.57 0.11,0.5 0.11,0.82V14.24zM14.32,13.38c0,-0.19 -0.01,-0.35 -0.04,-0.48s-0.07,-0.23 -0.12,-0.31 -0.11,-0.14 -0.19,-0.17 -0.16,-0.05 -0.25,-0.05 -0.18,0.02 -0.25,0.05 -0.14,0.09 -0.19,0.17 -0.09,0.18 -0.12,0.31 -0.04,0.29 -0.04,0.48v0.97c0,0.19 0.01,0.35 0.04,0.48s0.07,0.24 0.12,0.32 0.11,0.14 0.19,0.17 0.16,0.05 0.25,0.05 0.18,-0.02 0.25,-0.05 0.14,-0.09 0.19,-0.17 0.09,-0.19 0.11,-0.32 0.04,-0.29 0.04,-0.48V13.38z" />
</vector>
`,
    'ic_ab_media_forward.xml': `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#FFFFFF"
      android:pathData="M18,13c0,3.31 -2.69,6 -6,6s-6,-2.69 -6,-6 2.69,-6 6,-6v4l5,-5 -5,-5v4c-4.42,0 -8,3.58 -8,8s3.58,8 8,8 8,-3.58 8,-8h-2zM10.89,16h-0.85v-3.26l-1.01,0.31v-0.69l1.77,-0.63h0.09V16zM15.17,14.24c0,0.32 -0.03,0.6 -0.1,0.82s-0.17,0.42 -0.29,0.57 -0.28,0.26 -0.45,0.33 -0.37,0.1 -0.59,0.1 -0.41,-0.03 -0.59,-0.1 -0.33,-0.18 -0.46,-0.33 -0.23,-0.34 -0.3,-0.57 -0.11,-0.5 -0.11,-0.82V13.5c0,-0.32 0.03,-0.6 0.1,-0.82s0.17,-0.42 0.29,-0.57 0.28,-0.26 0.45,-0.33 0.37,-0.1 0.59,-0.1 0.41,0.03 0.59,0.1 0.33,0.18 0.46,0.33 0.23,0.34 0.3,0.57 0.11,0.5 0.11,0.82V14.24zM14.32,13.38c0,-0.19 -0.01,-0.35 -0.04,-0.48s-0.07,-0.23 -0.12,-0.31 -0.11,-0.14 -0.19,-0.17 -0.16,-0.05 -0.25,-0.05 -0.18,0.02 -0.25,0.05 -0.14,0.09 -0.19,0.17 -0.09,0.18 -0.12,0.31 -0.04,0.29 -0.04,0.48v0.97c0,0.19 0.01,0.35 0.04,0.48s0.07,0.24 0.12,0.32 0.11,0.14 0.19,0.17 0.16,0.05 0.25,0.05 0.18,-0.02 0.25,-0.05 0.14,-0.09 0.19,-0.17 0.09,-0.19 0.11,-0.32 0.04,-0.29 0.04,-0.48V13.38z" />
</vector>
`,
    'ic_ab_media_prev.xml': `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#FFFFFF"
      android:pathData="M6,6h2v12H6zM9.5,12l8.5,6V6z" />
</vector>
`,
    'ic_ab_media_next.xml': `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#FFFFFF"
      android:pathData="M6,18l8.5,-6L6,6v12zM16,6v12h2V6h-2z" />
</vector>
`,
    'ab_media_card_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android"
    android:shape="rectangle">
  <solid android:color="@color/ab_media_surface" />
  <corners android:radius="18dp" />
  <stroke android:width="1dp" android:color="@color/ab_media_stroke" />
</shape>
`,
    'ab_media_play_btn_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android"
    android:shape="oval">
  <solid android:color="@color/ab_media_accent" />
</shape>
`,
    'ab_media_close_btn_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android"
    android:shape="oval">
  <solid android:color="@color/ab_media_close_bg" />
</shape>
`,
    'ab_media_icon_btn_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android"
    android:shape="oval">
  <solid android:color="@color/ab_media_thumb_bg" />
</shape>
`,
    'ab_media_thumb_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android"
    android:shape="rectangle">
  <solid android:color="@color/ab_media_thumb_bg" />
  <corners android:radius="12dp" />
</shape>
`,
    'ab_media_progress_drawable.xml': `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
  <item android:id="@android:id/background">
    <shape android:shape="rectangle">
      <corners android:radius="4dp" />
      <solid android:color="@color/ab_media_track" />
    </shape>
  </item>
  <item android:id="@android:id/progress">
    <clip>
      <shape android:shape="rectangle">
        <corners android:radius="4dp" />
        <solid android:color="@color/ab_media_accent" />
      </shape>
    </clip>
  </item>
</layer-list>
`,
  };

  for (const [name, xml] of Object.entries(vectors)) {
    fs.writeFileSync(path.join(drawableDir, name), xml, 'utf8');
  }

  // Compact notification layout (used on Android 7-10 where system lacks the Android 11+ carousel)
  fs.writeFileSync(
    path.join(layoutDir, 'ab_media_notification_compact.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/ab_media_compact_root"
    android:layout_width="match_parent"
    android:layout_height="wrap_content"
    android:background="@drawable/ab_media_card_bg"
    android:gravity="center_vertical"
    android:orientation="horizontal"
    android:paddingStart="10dp"
    android:paddingTop="8dp"
    android:paddingEnd="8dp"
    android:paddingBottom="8dp">

  <ImageView
      android:id="@+id/ab_media_art"
      android:layout_width="48dp"
      android:layout_height="48dp"
      android:background="@drawable/ab_media_thumb_bg"
      android:contentDescription="@null"
      android:scaleType="centerCrop" />

  <LinearLayout
      android:layout_width="0dp"
      android:layout_height="wrap_content"
      android:layout_marginStart="10dp"
      android:layout_marginEnd="6dp"
      android:layout_weight="1"
      android:orientation="vertical">

    <TextView
        android:id="@+id/ab_media_title"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:ellipsize="end"
        android:maxLines="1"
        android:textColor="@color/ab_media_title"
        android:textSize="14sp"
        android:textStyle="bold" />

    <TextView
        android:id="@+id/ab_media_subtitle"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="2dp"
        android:ellipsize="end"
        android:maxLines="1"
        android:textColor="@color/ab_media_subtitle"
        android:textSize="12sp" />
  </LinearLayout>

  <ImageButton
      android:id="@+id/ab_media_btn_rewind"
      android:layout_width="38dp"
      android:layout_height="38dp"
      android:background="@android:color/transparent"
      android:contentDescription="ترجيع"
      android:padding="7dp"
      android:scaleType="fitCenter"
      android:src="@drawable/ic_ab_media_rewind" />

  <ImageButton
      android:id="@+id/ab_media_btn_play_pause"
      android:layout_width="42dp"
      android:layout_height="42dp"
      android:layout_marginStart="4dp"
      android:layout_marginEnd="4dp"
      android:background="@drawable/ab_media_play_btn_bg"
      android:contentDescription="تشغيل أو إيقاف مؤقت"
      android:padding="10dp"
      android:scaleType="fitCenter"
      android:src="@drawable/ic_ab_media_play" />

  <ImageButton
      android:id="@+id/ab_media_btn_close"
      android:layout_width="36dp"
      android:layout_height="36dp"
      android:background="@drawable/ab_media_close_btn_bg"
      android:contentDescription="إغلاق مشغل الوسائط"
      android:padding="9dp"
      android:scaleType="fitCenter"
      android:src="@drawable/ic_ab_media_close" />
</LinearLayout>
`,
    'utf8',
  );

  // Expanded notification layout (Android 7-10 full lock-screen/shade media card)
  fs.writeFileSync(
    path.join(layoutDir, 'ab_media_notification_expanded.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/ab_media_expanded_root"
    android:layout_width="match_parent"
    android:layout_height="wrap_content"
    android:background="@drawable/ab_media_card_bg"
    android:orientation="vertical"
    android:padding="14dp">

  <!-- Header: Artwork + Content Title + App Name + X Close Button -->
  <LinearLayout
      android:layout_width="match_parent"
      android:layout_height="wrap_content"
      android:gravity="center_vertical"
      android:orientation="horizontal">

    <ImageView
        android:id="@+id/ab_media_art"
        android:layout_width="60dp"
        android:layout_height="60dp"
        android:background="@drawable/ab_media_thumb_bg"
        android:contentDescription="@null"
        android:scaleType="centerCrop" />

    <LinearLayout
        android:layout_width="0dp"
        android:layout_height="wrap_content"
        android:layout_marginStart="12dp"
        android:layout_marginEnd="8dp"
        android:layout_weight="1"
        android:orientation="vertical">

      <TextView
          android:id="@+id/ab_media_app_name"
          android:layout_width="wrap_content"
          android:layout_height="wrap_content"
          android:ellipsize="end"
          android:maxLines="1"
          android:textColor="@color/ab_media_accent"
          android:textSize="11sp"
          android:textStyle="bold" />

      <TextView
          android:id="@+id/ab_media_title"
          android:layout_width="match_parent"
          android:layout_height="wrap_content"
          android:layout_marginTop="2dp"
          android:ellipsize="end"
          android:maxLines="1"
          android:textColor="@color/ab_media_title"
          android:textSize="15sp"
          android:textStyle="bold" />

      <TextView
          android:id="@+id/ab_media_subtitle"
          android:layout_width="match_parent"
          android:layout_height="wrap_content"
          android:layout_marginTop="2dp"
          android:ellipsize="end"
          android:maxLines="1"
          android:textColor="@color/ab_media_subtitle"
          android:textSize="12sp" />
    </LinearLayout>

    <ImageButton
        android:id="@+id/ab_media_btn_close"
        android:layout_width="38dp"
        android:layout_height="38dp"
        android:layout_gravity="top"
        android:background="@drawable/ab_media_close_btn_bg"
        android:contentDescription="إغلاق مشغل الوسائط"
        android:padding="10dp"
        android:scaleType="fitCenter"
        android:src="@drawable/ic_ab_media_close" />
  </LinearLayout>

  <!-- Progress Bar + Current Time / Total Duration -->
  <LinearLayout
      android:id="@+id/ab_media_progress_group"
      android:layout_width="match_parent"
      android:layout_height="wrap_content"
      android:layout_marginTop="12dp"
      android:orientation="vertical">

    <ProgressBar
        android:id="@+id/ab_media_progress"
        style="?android:attr/progressBarStyleHorizontal"
        android:layout_width="match_parent"
        android:layout_height="5dp"
        android:indeterminate="false"
        android:max="1000"
        android:progress="0"
        android:progressDrawable="@drawable/ab_media_progress_drawable" />

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="4dp"
        android:layoutDirection="ltr"
        android:orientation="horizontal">

      <TextView
          android:id="@+id/ab_media_time_elapsed"
          android:layout_width="0dp"
          android:layout_height="wrap_content"
          android:layout_weight="1"
          android:gravity="start"
          android:text="0:00"
          android:textColor="@color/ab_media_time"
          android:textSize="11sp" />

      <TextView
          android:id="@+id/ab_media_time_duration"
          android:layout_width="wrap_content"
          android:layout_height="wrap_content"
          android:gravity="end"
          android:text="--:--"
          android:textColor="@color/ab_media_time"
          android:textSize="11sp" />
    </LinearLayout>
  </LinearLayout>

  <!-- Balanced Touch-Friendly Transport Controls -->
  <LinearLayout
      android:layout_width="match_parent"
      android:layout_height="wrap_content"
      android:layout_marginTop="10dp"
      android:gravity="center"
      android:layoutDirection="ltr"
      android:orientation="horizontal">

    <ImageButton
        android:id="@+id/ab_media_btn_prev"
        android:layout_width="44dp"
        android:layout_height="44dp"
        android:background="@drawable/ab_media_icon_btn_bg"
        android:contentDescription="السابق"
        android:padding="11dp"
        android:scaleType="fitCenter"
        android:src="@drawable/ic_ab_media_prev" />

    <ImageButton
        android:id="@+id/ab_media_btn_rewind"
        android:layout_width="44dp"
        android:layout_height="44dp"
        android:layout_marginStart="12dp"
        android:background="@drawable/ab_media_icon_btn_bg"
        android:contentDescription="ترجيع 10 ثوانٍ"
        android:padding="10dp"
        android:scaleType="fitCenter"
        android:src="@drawable/ic_ab_media_rewind" />

    <ImageButton
        android:id="@+id/ab_media_btn_play_pause"
        android:layout_width="52dp"
        android:layout_height="52dp"
        android:layout_marginStart="14dp"
        android:layout_marginEnd="14dp"
        android:background="@drawable/ab_media_play_btn_bg"
        android:contentDescription="تشغيل أو إيقاف مؤقت"
        android:padding="13dp"
        android:scaleType="fitCenter"
        android:src="@drawable/ic_ab_media_play" />

    <ImageButton
        android:id="@+id/ab_media_btn_forward"
        android:layout_width="44dp"
        android:layout_height="44dp"
        android:layout_marginEnd="12dp"
        android:background="@drawable/ab_media_icon_btn_bg"
        android:contentDescription="تقديم 10 ثوانٍ"
        android:padding="10dp"
        android:scaleType="fitCenter"
        android:src="@drawable/ic_ab_media_forward" />

    <ImageButton
        android:id="@+id/ab_media_btn_next"
        android:layout_width="44dp"
        android:layout_height="44dp"
        android:background="@drawable/ab_media_icon_btn_bg"
        android:contentDescription="التالي"
        android:padding="11dp"
        android:scaleType="fitCenter"
        android:src="@drawable/ic_ab_media_next" />
  </LinearLayout>
</LinearLayout>
`,
    'utf8',
  );
}

export function buildMediaServiceJavaSource(opts: { packageName: string; appName: string }): string {
  const pkg = opts.packageName;
  const appName = escapeJavaString(opts.appName);

  return `package ${pkg};

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Base64;
import android.view.View;
import android.widget.RemoteViews;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class AppBuilderMediaService extends Service {
  public static final String ACTION_UPDATE = "${pkg}.MEDIA_UPDATE";
  public static final String ACTION_PLAY = "${pkg}.MEDIA_PLAY";
  public static final String ACTION_PAUSE = "${pkg}.MEDIA_PAUSE";
  public static final String ACTION_REWIND = "${pkg}.MEDIA_REWIND";
  public static final String ACTION_FORWARD = "${pkg}.MEDIA_FORWARD";
  public static final String ACTION_NEXT = "${pkg}.MEDIA_NEXT";
  public static final String ACTION_PREV = "${pkg}.MEDIA_PREV";
  public static final String ACTION_STOP = "${pkg}.MEDIA_STOP";
  public static final String ACTION_CLOSE = "${pkg}.MEDIA_CLOSE";
  private static final String CUSTOM_ACTION_CLOSE = "AB_MEDIA_CLOSE_SESSION";

  public static final String EXTRA_PLAYING = "playing";
  public static final String EXTRA_TITLE = "title";
  public static final String EXTRA_ARTIST = "artist";
  public static final String EXTRA_ARTWORK_URL = "artworkUrl";
  public static final String EXTRA_POSITION_MS = "positionMs";
  public static final String EXTRA_DURATION_MS = "durationMs";

  private static final String CHANNEL_ID = "appbuilder_media_channel";
  private static final int NOTIF_ID = 44091;
  private static final long SEEK_STEP_MS = 10_000L;
  private static final int MAX_ARTWORK_PX = 512;
  private static final String DEFAULT_APP_NAME = "${appName}";

  private final Handler mainHandler = new Handler(Looper.getMainLooper());
  private final ExecutorService artworkExecutor = Executors.newSingleThreadExecutor();

  private MediaSession mediaSession;
  private PowerManager.WakeLock wakeLock;
  private boolean sessionActive = false;
  private boolean currentPlaying = false;
  private String currentTitle = DEFAULT_APP_NAME;
  private String currentArtist = DEFAULT_APP_NAME;
  private long currentPositionMs = 0L;
  private long currentDurationMs = 0L;
  private String currentArtworkUrl = "";
  private String loadedArtworkUrl = "";
  private Bitmap cachedArtwork = null;
  private long lastPositionSyncMs = 0L;

  private final Runnable tickerRunnable = new Runnable() {
    @Override
    public void run() {
      if (!sessionActive || !currentPlaying) return;
      long now = System.currentTimeMillis();
      if (lastPositionSyncMs > 0L) {
        long delta = Math.max(0L, now - lastPositionSyncMs);
        currentPositionMs += delta;
        if (currentDurationMs > 0L && currentPositionMs > currentDurationMs) {
          currentPositionMs = currentDurationMs;
        }
      }
      lastPositionSyncMs = now;
      if (Build.VERSION.SDK_INT < 30) {
        updateNotificationOnly();
      }
      mainHandler.postDelayed(this, 1000L);
    }
  };

  @Override
  public void onCreate() {
    super.onCreate();
    createChannel();
    mediaSession = new MediaSession(this, "AppBuilderMediaSession");
    mediaSession.setCallback(new MediaSession.Callback() {
      @Override public void onPlay() { handleCommand("play"); }
      @Override public void onPause() { handleCommand("pause"); }
      @Override public void onRewind() { handleCommand("rewind"); }
      @Override public void onFastForward() { handleCommand("forward"); }
      @Override public void onSkipToNext() { handleCommand("next"); }
      @Override public void onSkipToPrevious() { handleCommand("prev"); }
      @Override public void onStop() { fullCloseSession(); }
      @Override public void onSeekTo(long pos) { handleSeekTo(pos); }
      @Override public void onCustomAction(String action, Bundle extras) {
        if (CUSTOM_ACTION_CLOSE.equals(action)) {
          fullCloseSession();
        }
      }
    });
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    if (intent == null) {
      if (!sessionActive) {
        stopSelf();
      }
      return START_NOT_STICKY;
    }

    String action = intent.getAction();
    if (ACTION_CLOSE.equals(action) || ACTION_STOP.equals(action)) {
      fullCloseSession();
      return START_NOT_STICKY;
    }

    if (ACTION_PLAY.equals(action)) {
      if (!sessionActive) {
        stopSelf();
        return START_NOT_STICKY;
      }
      currentPlaying = true;
      lastPositionSyncMs = System.currentTimeMillis();
      acquireWakeLock();
      AppBuilderRuntime.dispatchMediaCommand("play");
      updateNotificationAndSession();
      scheduleTicker();
      return START_STICKY;
    }

    if (ACTION_PAUSE.equals(action)) {
      if (!sessionActive) {
        stopSelf();
        return START_NOT_STICKY;
      }
      syncElapsedPosition();
      currentPlaying = false;
      stopTicker();
      releaseWakeLock();
      AppBuilderRuntime.dispatchMediaCommand("pause");
      updateNotificationAndSession();
      return START_NOT_STICKY;
    }

    if (ACTION_REWIND.equals(action)) {
      if (!sessionActive) return START_NOT_STICKY;
      handleCommand("rewind");
      return currentPlaying ? START_STICKY : START_NOT_STICKY;
    }

    if (ACTION_FORWARD.equals(action)) {
      if (!sessionActive) return START_NOT_STICKY;
      handleCommand("forward");
      return currentPlaying ? START_STICKY : START_NOT_STICKY;
    }

    if (ACTION_NEXT.equals(action)) {
      if (!sessionActive) return START_NOT_STICKY;
      AppBuilderRuntime.dispatchMediaCommand("next");
      return currentPlaying ? START_STICKY : START_NOT_STICKY;
    }

    if (ACTION_PREV.equals(action)) {
      if (!sessionActive) return START_NOT_STICKY;
      AppBuilderRuntime.dispatchMediaCommand("prev");
      return currentPlaying ? START_STICKY : START_NOT_STICKY;
    }

    // ACTION_UPDATE
    boolean playing = intent.getBooleanExtra(EXTRA_PLAYING, false);
    if (!playing && !sessionActive) {
      // Never create an idle notification or show Close X when no active playback session exists.
      stopSelf();
      return START_NOT_STICKY;
    }

    sessionActive = true;
    currentPlaying = playing;
    String title = intent.getStringExtra(EXTRA_TITLE);
    String artist = intent.getStringExtra(EXTRA_ARTIST);
    String artworkUrl = intent.getStringExtra(EXTRA_ARTWORK_URL);

    if (title != null && !title.trim().isEmpty()) {
      currentTitle = title.trim();
    } else if (currentTitle == null || currentTitle.isEmpty()) {
      currentTitle = DEFAULT_APP_NAME;
    }
    if (artist != null && !artist.trim().isEmpty()) {
      currentArtist = artist.trim();
    } else {
      currentArtist = DEFAULT_APP_NAME;
    }

    if (intent.hasExtra(EXTRA_POSITION_MS)) {
      currentPositionMs = Math.max(0L, intent.getLongExtra(EXTRA_POSITION_MS, currentPositionMs));
      lastPositionSyncMs = System.currentTimeMillis();
    }
    if (intent.hasExtra(EXTRA_DURATION_MS)) {
      long dur = intent.getLongExtra(EXTRA_DURATION_MS, -1L);
      if (dur >= 0L) currentDurationMs = dur;
    }
    if (currentDurationMs > 0L && currentPositionMs > currentDurationMs) {
      currentPositionMs = currentDurationMs;
    }

    String nextArt = artworkUrl == null ? "" : artworkUrl.trim();
    if (!nextArt.equals(currentArtworkUrl)) {
      currentArtworkUrl = nextArt;
      if (currentArtworkUrl.isEmpty()) {
        loadedArtworkUrl = "";
        cachedArtwork = null;
      } else {
        fetchArtworkAsync(currentArtworkUrl);
      }
    }

    if (mediaSession != null && !mediaSession.isActive()) {
      mediaSession.setActive(true);
    }

    if (currentPlaying) {
      acquireWakeLock();
      scheduleTicker();
    } else {
      releaseWakeLock();
      stopTicker();
    }

    updateNotificationAndSession();
    return currentPlaying ? START_STICKY : START_NOT_STICKY;
  }

  private void syncElapsedPosition() {
    if (currentPlaying && lastPositionSyncMs > 0L) {
      long now = System.currentTimeMillis();
      currentPositionMs += Math.max(0L, now - lastPositionSyncMs);
      if (currentDurationMs > 0L && currentPositionMs > currentDurationMs) {
        currentPositionMs = currentDurationMs;
      }
      lastPositionSyncMs = now;
    }
  }

  private void handleSeekTo(long posMs) {
    if (!sessionActive) return;
    long clamped = Math.max(0L, posMs);
    if (currentDurationMs > 0L) clamped = Math.min(currentDurationMs, clamped);
    currentPositionMs = clamped;
    lastPositionSyncMs = System.currentTimeMillis();
    AppBuilderRuntime.dispatchMediaCommand("seek:" + clamped);
    updateNotificationAndSession();
  }

  private void handleCommand(String cmd) {
    if (!sessionActive && !"close".equals(cmd) && !"stop".equals(cmd)) return;
    if ("play".equals(cmd)) {
      currentPlaying = true;
      lastPositionSyncMs = System.currentTimeMillis();
      acquireWakeLock();
      scheduleTicker();
      AppBuilderRuntime.dispatchMediaCommand("play");
    } else if ("pause".equals(cmd)) {
      syncElapsedPosition();
      currentPlaying = false;
      stopTicker();
      releaseWakeLock();
      AppBuilderRuntime.dispatchMediaCommand("pause");
    } else if ("rewind".equals(cmd)) {
      syncElapsedPosition();
      currentPositionMs = Math.max(0L, currentPositionMs - SEEK_STEP_MS);
      lastPositionSyncMs = System.currentTimeMillis();
      AppBuilderRuntime.dispatchMediaCommand("rewind");
    } else if ("forward".equals(cmd)) {
      syncElapsedPosition();
      long nextPos = currentPositionMs + SEEK_STEP_MS;
      currentPositionMs = currentDurationMs > 0L ? Math.min(currentDurationMs, nextPos) : nextPos;
      lastPositionSyncMs = System.currentTimeMillis();
      AppBuilderRuntime.dispatchMediaCommand("forward");
    } else if ("next".equals(cmd) || "prev".equals(cmd)) {
      AppBuilderRuntime.dispatchMediaCommand(cmd);
    } else if ("stop".equals(cmd) || "close".equals(cmd)) {
      fullCloseSession();
      return;
    }
    updateNotificationAndSession();
  }

  private void fullCloseSession() {
    sessionActive = false;
    currentPlaying = false;
    currentPositionMs = 0L;
    currentDurationMs = 0L;
    lastPositionSyncMs = 0L;
    stopTicker();
    releaseWakeLock();

    AppBuilderRuntime.dispatchMediaCommand("close");

    try {
      if (mediaSession != null) {
        mediaSession.setPlaybackState(
          new PlaybackState.Builder()
            .setActions(0L)
            .setState(PlaybackState.STATE_NONE, 0L, 0.0f)
            .build()
        );
        mediaSession.setMetadata(null);
        mediaSession.setActive(false);
      }
    } catch (Throwable ignored) {}

    try {
      NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) nm.cancel(NOTIF_ID);
    } catch (Throwable ignored) {}

    try {
      if (Build.VERSION.SDK_INT >= 24) {
        stopForeground(Service.STOP_FOREGROUND_REMOVE);
      } else {
        stopForeground(true);
      }
    } catch (Throwable ignored) {}

    stopSelf();
  }

  private void scheduleTicker() {
    mainHandler.removeCallbacks(tickerRunnable);
    if (sessionActive && currentPlaying) {
      mainHandler.postDelayed(tickerRunnable, 1000L);
    }
  }

  private void stopTicker() {
    mainHandler.removeCallbacks(tickerRunnable);
  }

  private void createChannel() {
    if (Build.VERSION.SDK_INT >= 26) {
      NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) {
        NotificationChannel ch = new NotificationChannel(
          CHANNEL_ID,
          "التحكم بالوسائط",
          NotificationManager.IMPORTANCE_LOW
        );
        ch.setDescription("أدوات التحكم بالفيديو والصوت من شاشة القفل وشريط الإشعارات");
        ch.setShowBadge(false);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
      }
    }
  }

  private void fetchArtworkAsync(final String urlStr) {
    if (urlStr == null || urlStr.isEmpty() || urlStr.equals(loadedArtworkUrl)) return;
    artworkExecutor.execute(() -> {
      Bitmap decoded = decodeArtworkFromUrl(urlStr);
      if (decoded != null) {
        mainHandler.post(() -> {
          if (!sessionActive || !urlStr.equals(currentArtworkUrl)) return;
          loadedArtworkUrl = urlStr;
          cachedArtwork = decoded;
          updateNotificationAndSession();
        });
      }
    });
  }

  private Bitmap decodeArtworkFromUrl(String rawUrl) {
    try {
      if (rawUrl.startsWith("data:image/")) {
        int comma = rawUrl.indexOf(',');
        if (comma > 0) {
          byte[] bytes = Base64.decode(rawUrl.substring(comma + 1), Base64.DEFAULT);
          return decodeSampledBytes(bytes, MAX_ARTWORK_PX);
        }
        return null;
      }
      String lower = rawUrl.toLowerCase(Locale.US);
      if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
        return null;
      }
      HttpURLConnection conn = (HttpURLConnection) new URL(rawUrl).openConnection();
      conn.setConnectTimeout(6000);
      conn.setReadTimeout(8000);
      conn.setInstanceFollowRedirects(true);
      conn.connect();
      int code = conn.getResponseCode();
      if (code < 200 || code >= 300) {
        conn.disconnect();
        return null;
      }
      try (InputStream in = conn.getInputStream();
           ByteArrayOutputStream out = new ByteArrayOutputStream()) {
        byte[] buf = new byte[8192];
        int n;
        int total = 0;
        while ((n = in.read(buf)) > 0) {
          total += n;
          if (total > 4 * 1024 * 1024) break;
          out.write(buf, 0, n);
        }
        conn.disconnect();
        return decodeSampledBytes(out.toByteArray(), MAX_ARTWORK_PX);
      }
    } catch (Throwable ignored) {
      return null;
    }
  }

  private static Bitmap decodeSampledBytes(byte[] bytes, int maxPx) {
    if (bytes == null || bytes.length == 0) return null;
    BitmapFactory.Options bounds = new BitmapFactory.Options();
    bounds.inJustDecodeBounds = true;
    BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
    int sample = 1;
    int maxDim = Math.max(bounds.outWidth, bounds.outHeight);
    while (maxDim / sample > maxPx * 2) sample *= 2;
    BitmapFactory.Options opts = new BitmapFactory.Options();
    opts.inSampleSize = sample;
    opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
    Bitmap bm = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
    if (bm == null) return null;
    int w = bm.getWidth();
    int h = bm.getHeight();
    int largest = Math.max(w, h);
    if (largest > maxPx) {
      float scale = (float) maxPx / (float) largest;
      bm = Bitmap.createScaledBitmap(bm, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), true);
    }
    return bm;
  }

  private Bitmap resolveArtworkBitmap() {
    if (cachedArtwork != null && !cachedArtwork.isRecycled()) {
      return cachedArtwork;
    }
    try {
      java.io.File remoteFile = new java.io.File(getFilesDir(), "ab_remote_icon.png");
      if (remoteFile.exists() && remoteFile.length() > 0L) {
        Bitmap remoteBm = BitmapFactory.decodeFile(remoteFile.getAbsolutePath());
        if (remoteBm != null) return remoteBm;
      }
    } catch (Throwable ignored) {}
    try {
      int iconRes = getApplicationInfo().icon;
      if (iconRes != 0) {
        Bitmap bm = BitmapFactory.decodeResource(getResources(), iconRes);
        if (bm != null) return bm;
        Drawable d = getDrawable(iconRes);
        if (d instanceof BitmapDrawable && ((BitmapDrawable) d).getBitmap() != null) {
          return ((BitmapDrawable) d).getBitmap();
        }
        if (d != null) {
          int w = Math.max(192, d.getIntrinsicWidth());
          int h = Math.max(192, d.getIntrinsicHeight());
          Bitmap canvasBm = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
          Canvas c = new Canvas(canvasBm);
          d.setBounds(0, 0, c.getWidth(), c.getHeight());
          d.draw(c);
          return canvasBm;
        }
      }
    } catch (Throwable ignored) {}
    return null;
  }

  private PendingIntent serviceActionPi(String action, int reqCode) {
    Intent i = new Intent(this, AppBuilderMediaService.class);
    i.setAction(action);
    return PendingIntent.getService(
      this,
      reqCode,
      i,
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
    );
  }

  private boolean isDarkMode() {
    int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
    return mode == Configuration.UI_MODE_NIGHT_YES;
  }

  private static String formatTimeMs(long ms) {
    if (ms < 0L) ms = 0L;
    long totalSec = ms / 1000L;
    long h = totalSec / 3600L;
    long m = (totalSec % 3600L) / 60L;
    long s = totalSec % 60L;
    if (h > 0L) {
      return String.format(Locale.US, "%d:%02d:%02d", h, m, s);
    }
    return String.format(Locale.US, "%d:%02d", m, s);
  }

  private void updateSessionMetadataAndState(Bitmap art) {
    if (mediaSession == null || !sessionActive) return;

    String subtitle = (currentArtist != null && !currentArtist.isEmpty() && !currentArtist.equals(DEFAULT_APP_NAME))
      ? currentArtist
      : DEFAULT_APP_NAME;

    MediaMetadata.Builder metaBuilder = new MediaMetadata.Builder()
      .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
      .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, currentTitle)
      .putString(MediaMetadata.METADATA_KEY_ARTIST, subtitle)
      .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, subtitle)
      .putString(MediaMetadata.METADATA_KEY_ALBUM, DEFAULT_APP_NAME);

    if (currentDurationMs > 0L) {
      metaBuilder.putLong(MediaMetadata.METADATA_KEY_DURATION, currentDurationMs);
    }
    if (art != null) {
      metaBuilder.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
      metaBuilder.putBitmap(MediaMetadata.METADATA_KEY_ART, art);
      metaBuilder.putBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON, art);
    }
    mediaSession.setMetadata(metaBuilder.build());

    long allowedActions = PlaybackState.ACTION_PLAY
      | PlaybackState.ACTION_PAUSE
      | PlaybackState.ACTION_PLAY_PAUSE
      | PlaybackState.ACTION_REWIND
      | PlaybackState.ACTION_FAST_FORWARD
      | PlaybackState.ACTION_SKIP_TO_NEXT
      | PlaybackState.ACTION_SKIP_TO_PREVIOUS
      | PlaybackState.ACTION_STOP;
    if (currentDurationMs > 0L) {
      allowedActions |= PlaybackState.ACTION_SEEK_TO;
    }

    PlaybackState.Builder stateBuilder = new PlaybackState.Builder()
      .setActions(allowedActions)
      .setState(
        currentPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
        currentDurationMs > 0L ? currentPositionMs : PlaybackState.PLAYBACK_POSITION_UNKNOWN,
        currentPlaying ? 1.0f : 0.0f
      );

    // Expose a crisp native X Close button in Android 13/14 lock-screen media controls
    if (sessionActive) {
      stateBuilder.addCustomAction(
        new PlaybackState.CustomAction.Builder(
          CUSTOM_ACTION_CLOSE,
          "إغلاق",
          R.drawable.ic_ab_media_close
        ).build()
      );
    }

    mediaSession.setPlaybackState(stateBuilder.build());
    mediaSession.setActive(true);
  }

  private Notification buildNotification(Bitmap art) {
    Intent launchIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
    PendingIntent contentPi = PendingIntent.getActivity(
      this,
      10,
      launchIntent != null ? launchIntent : new Intent(),
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
    );

    int smallIconRes = getApplicationInfo().icon != 0
      ? getApplicationInfo().icon
      : R.drawable.ic_ab_media_play;

    String subtitle = (currentArtist != null && !currentArtist.isEmpty())
      ? currentArtist
      : DEFAULT_APP_NAME;

    Notification.Builder builder = Build.VERSION.SDK_INT >= 26
      ? new Notification.Builder(this, CHANNEL_ID)
      : new Notification.Builder(this);

    builder
      .setSmallIcon(smallIconRes)
      .setContentTitle(currentTitle)
      .setContentText(subtitle)
      .setSubText(DEFAULT_APP_NAME)
      .setContentIntent(contentPi)
      .setDeleteIntent(serviceActionPi(ACTION_CLOSE, 209))
      .setOngoing(currentPlaying)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setVisibility(Notification.VISIBILITY_PUBLIC);

    if (art != null) {
      builder.setLargeIcon(art);
    }

    if (Build.VERSION.SDK_INT >= 30) {
      // Native Android 11-15 Lock Screen & Quick Settings Media Player with live scrub bar,
      // timestamps, artwork, Rewind/Play-Pause/Forward, and full-shutdown Close (X) action.
      Notification.Action rewindAction = new Notification.Action.Builder(
        Icon.createWithResource(this, R.drawable.ic_ab_media_rewind),
        "ترجيع",
        serviceActionPi(ACTION_REWIND, 201)
      ).build();

      Notification.Action playPauseAction = new Notification.Action.Builder(
        Icon.createWithResource(
          this,
          currentPlaying ? R.drawable.ic_ab_media_pause : R.drawable.ic_ab_media_play
        ),
        currentPlaying ? "إيقاف مؤقت" : "تشغيل",
        serviceActionPi(currentPlaying ? ACTION_PAUSE : ACTION_PLAY, 202)
      ).build();

      Notification.Action forwardAction = new Notification.Action.Builder(
        Icon.createWithResource(this, R.drawable.ic_ab_media_forward),
        "تقديم",
        serviceActionPi(ACTION_FORWARD, 203)
      ).build();

      builder
        .addAction(rewindAction)
        .addAction(playPauseAction)
        .addAction(forwardAction);

      Notification.MediaStyle mediaStyle = new Notification.MediaStyle()
        .setMediaSession(mediaSession.getSessionToken());

      if (sessionActive) {
        Notification.Action closeAction = new Notification.Action.Builder(
          Icon.createWithResource(this, R.drawable.ic_ab_media_close),
          "إغلاق",
          serviceActionPi(ACTION_CLOSE, 204)
        ).build();
        builder.addAction(closeAction);
        mediaStyle.setShowActionsInCompactView(0, 1, 3);
      } else {
        mediaStyle.setShowActionsInCompactView(0, 1, 2);
      }

      builder.setStyle(mediaStyle);
    } else {
      // Android 7-10: Rich custom RemoteViews card (supports Dark & Light mode, progress bar, timestamps, and X button)
      RemoteViews compact = buildCompactRemoteViews(art, subtitle);
      RemoteViews expanded = buildExpandedRemoteViews(art, subtitle);
      builder
        .setCustomContentView(compact)
        .setCustomBigContentView(expanded)
        .setStyle(new Notification.DecoratedMediaCustomViewStyle()
          .setMediaSession(mediaSession.getSessionToken()));
    }

    return builder.build();
  }

  private void applyThemeTint(RemoteViews rv, int iconColor, int onAccentColor, int closeIconColor) {
    rv.setInt(R.id.ab_media_btn_rewind, "setColorFilter", iconColor);
    rv.setInt(R.id.ab_media_btn_play_pause, "setColorFilter", onAccentColor);
    rv.setInt(R.id.ab_media_btn_close, "setColorFilter", closeIconColor);
  }

  private RemoteViews buildCompactRemoteViews(Bitmap art, String subtitle) {
    RemoteViews rv = new RemoteViews(getPackageName(), R.layout.ab_media_notification_compact);
    boolean dark = isDarkMode();
    int iconColor = dark ? 0xFFE2E8F0 : 0xFF1E293B;
    int onAccent = dark ? 0xFF062018 : 0xFFFFFFFF;
    int closeIconColor = dark ? 0xFFF1F5F9 : 0xFF334155;

    rv.setTextViewText(R.id.ab_media_title, currentTitle);
    rv.setTextViewText(R.id.ab_media_subtitle, subtitle);
    if (art != null) {
      rv.setImageViewBitmap(R.id.ab_media_art, art);
    } else {
      rv.setImageViewResource(R.id.ab_media_art, R.drawable.ic_ab_media_play);
    }
    rv.setImageViewResource(
      R.id.ab_media_btn_play_pause,
      currentPlaying ? R.drawable.ic_ab_media_pause : R.drawable.ic_ab_media_play
    );
    rv.setViewVisibility(R.id.ab_media_btn_close, sessionActive ? View.VISIBLE : View.GONE);
    applyThemeTint(rv, iconColor, onAccent, closeIconColor);

    rv.setOnClickPendingIntent(R.id.ab_media_btn_rewind, serviceActionPi(ACTION_REWIND, 301));
    rv.setOnClickPendingIntent(R.id.ab_media_btn_play_pause, serviceActionPi(currentPlaying ? ACTION_PAUSE : ACTION_PLAY, 302));
    rv.setOnClickPendingIntent(R.id.ab_media_btn_close, serviceActionPi(ACTION_CLOSE, 304));
    return rv;
  }

  private RemoteViews buildExpandedRemoteViews(Bitmap art, String subtitle) {
    RemoteViews rv = new RemoteViews(getPackageName(), R.layout.ab_media_notification_expanded);
    boolean dark = isDarkMode();
    int iconColor = dark ? 0xFFE2E8F0 : 0xFF1E293B;
    int onAccent = dark ? 0xFF062018 : 0xFFFFFFFF;
    int closeIconColor = dark ? 0xFFF1F5F9 : 0xFF334155;

    rv.setTextViewText(R.id.ab_media_app_name, DEFAULT_APP_NAME);
    rv.setTextViewText(R.id.ab_media_title, currentTitle);
    rv.setTextViewText(R.id.ab_media_subtitle, subtitle);
    if (art != null) {
      rv.setImageViewBitmap(R.id.ab_media_art, art);
    } else {
      rv.setImageViewResource(R.id.ab_media_art, R.drawable.ic_ab_media_play);
    }

    rv.setImageViewResource(
      R.id.ab_media_btn_play_pause,
      currentPlaying ? R.drawable.ic_ab_media_pause : R.drawable.ic_ab_media_play
    );
    rv.setViewVisibility(R.id.ab_media_btn_close, sessionActive ? View.VISIBLE : View.GONE);

    if (currentDurationMs > 0L) {
      int progress = (int) Math.min(1000L, (currentPositionMs * 1000L) / currentDurationMs);
      rv.setProgressBar(R.id.ab_media_progress, 1000, progress, false);
      rv.setTextViewText(R.id.ab_media_time_elapsed, formatTimeMs(currentPositionMs));
      rv.setTextViewText(R.id.ab_media_time_duration, formatTimeMs(currentDurationMs));
    } else {
      rv.setProgressBar(R.id.ab_media_progress, 1000, 0, false);
      rv.setTextViewText(R.id.ab_media_time_elapsed, formatTimeMs(currentPositionMs));
      rv.setTextViewText(R.id.ab_media_time_duration, "--:--");
    }

    applyThemeTint(rv, iconColor, onAccent, closeIconColor);
    rv.setInt(R.id.ab_media_btn_prev, "setColorFilter", iconColor);
    rv.setInt(R.id.ab_media_btn_forward, "setColorFilter", iconColor);
    rv.setInt(R.id.ab_media_btn_next, "setColorFilter", iconColor);

    rv.setOnClickPendingIntent(R.id.ab_media_btn_prev, serviceActionPi(ACTION_PREV, 401));
    rv.setOnClickPendingIntent(R.id.ab_media_btn_rewind, serviceActionPi(ACTION_REWIND, 402));
    rv.setOnClickPendingIntent(R.id.ab_media_btn_play_pause, serviceActionPi(currentPlaying ? ACTION_PAUSE : ACTION_PLAY, 403));
    rv.setOnClickPendingIntent(R.id.ab_media_btn_forward, serviceActionPi(ACTION_FORWARD, 404));
    rv.setOnClickPendingIntent(R.id.ab_media_btn_next, serviceActionPi(ACTION_NEXT, 405));
    rv.setOnClickPendingIntent(R.id.ab_media_btn_close, serviceActionPi(ACTION_CLOSE, 406));
    return rv;
  }

  private void updateNotificationOnly() {
    if (!sessionActive) return;
    try {
      Bitmap art = resolveArtworkBitmap();
      NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) {
        nm.notify(NOTIF_ID, buildNotification(art));
      }
    } catch (Throwable ignored) {}
  }

  private void updateNotificationAndSession() {
    if (!sessionActive) return;
    Bitmap art = resolveArtworkBitmap();
    updateSessionMetadataAndState(art);
    Notification notif = buildNotification(art);
    try {
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
      } else {
        startForeground(NOTIF_ID, notif);
      }
    } catch (Throwable ignored) {
      try {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIF_ID, notif);
      } catch (Throwable ignored2) {}
    }
  }

  @Override
  public void onTaskRemoved(Intent rootIntent) {
    if (!currentPlaying) {
      fullCloseSession();
    }
    super.onTaskRemoved(rootIntent);
  }

  private void acquireWakeLock() {
    try {
      if (wakeLock == null) {
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
          wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, getPackageName() + ":MediaWakeLock");
          wakeLock.setReferenceCounted(false);
        }
      }
      if (wakeLock != null && !wakeLock.isHeld()) {
        wakeLock.acquire(30 * 60 * 1000L);
      }
    } catch (Throwable ignored) {}
  }

  private void releaseWakeLock() {
    try {
      if (wakeLock != null && wakeLock.isHeld()) {
        wakeLock.release();
      }
    } catch (Throwable ignored) {}
  }

  @Override
  public void onDestroy() {
    sessionActive = false;
    currentPlaying = false;
    stopTicker();
    releaseWakeLock();
    try {
      artworkExecutor.shutdownNow();
    } catch (Throwable ignored) {}
    try {
      if (mediaSession != null) {
        mediaSession.setActive(false);
        mediaSession.release();
        mediaSession = null;
      }
    } catch (Throwable ignored) {}
    try {
      NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) nm.cancel(NOTIF_ID);
    } catch (Throwable ignored) {}
    super.onDestroy();
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }
}
`;
}
