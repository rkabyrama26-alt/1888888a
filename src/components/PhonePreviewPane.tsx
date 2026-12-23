import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Camera,
  Download,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  Layers,
  MapPin,
  Maximize2,
  Mic,
  Minimize2,
  Music,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Settings,
  SkipBack,
  SkipForward,
  Smartphone,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  LanguageCode,
  OrientationMode,
  PreviewDeviceModel,
  ProjectFile,
  ProjectStack,
  SplashFrequency,
  StatusBarMode,
} from '../types/app-builder.ts';

interface PhonePreviewPaneProps {
  stack: ProjectStack;
  appName: string;
  packageName: string;
  versionName: string;
  files: ProjectFile[];
  lang: LanguageCode;
  activeFilePath?: string;
  appIcon?: string;
  fullscreen?: boolean;
  statusBarMode?: StatusBarMode;
  orientationMode?: OrientationMode;
  autoRotateOnVideo?: boolean;
  notificationPromptEnabled?: boolean;
  hideScrollbar?: boolean;
  offlineModeEnabled?: boolean;
  splashEnabled?: boolean;
  splashFrequency?: SplashFrequency;
  splashMediaUrl?: string;
  splashMediaType?: 'image' | 'video';
  splashDurationSec?: number;
  mediaControlsEnabled?: boolean;
  permissions?: string[];
  splashTriggerNonce?: number;
  permissionTestRequest?: { permission: string; nonce: number } | null;
  identityVersion?: number;
  otaVersion?: number;
  otaChangelog?: string;
  otaForceUpdate?: boolean;
  onUpdateStatusBarMode?: (mode: StatusBarMode) => void;
  onToggleFullscreen?: () => void;
  onApkUpdateClick?: () => void;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
}

interface ParsedWidgetItem {
  kind: 'heading' | 'text' | 'button' | 'input';
  text: string;
  bgColor?: string;
  textColor?: string;
}

interface ParsedNativeUi {
  appBarTitle: string;
  bgColor: string;
  widgets: ParsedWidgetItem[];
}

interface PushBannerPayload {
  id: number;
  title: string;
  body: string;
  imageUrl?: string | null;
}

function formatAudioTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const RUNTIME_PERMISSION_INFO: Record<
  string,
  {
    titleAr: string;
    titleEn: string;
    descAr: string;
    descEn: string;
  }
> = {
  'android.permission.POST_NOTIFICATIONS': {
    titleAr: 'السماح بالإشعارات الفورية',
    titleEn: 'Allow Push Notifications',
    descAr: 'يسمح للتطبيق بإرسال التنبيهات الفورية وتحديثات النسخة الجديدة.',
    descEn: 'Allows the app to deliver instant push alerts and update notices.',
  },
  'android.permission.CAMERA': {
    titleAr: 'السماح بالوصول إلى الكاميرا',
    titleEn: 'Allow Camera Access',
    descAr: 'يحتاج التطبيق لصلاحية الكاميرا لالتقاط الصور أو مسح الرموز.',
    descEn: 'Needed to capture photos or scan codes inside the app.',
  },
  'android.permission.RECORD_AUDIO': {
    titleAr: 'السماح باستخدام الميكروفون',
    titleEn: 'Allow Microphone Access',
    descAr: 'يحتاج التطبيق لصلاحية الميكروفون للتسجيل أو الأوامر الصوتية.',
    descEn: 'Needed for voice recording or audio input features.',
  },
  'android.permission.ACCESS_FINE_LOCATION': {
    titleAr: 'السماح بتحديد الموقع الجغرافي',
    titleEn: 'Allow Location Access',
    descAr: 'يحتاج التطبيق لصلاحية الموقع لتقديم الخدمات القريبة منك.',
    descEn: 'Needed to provide accurate location-based features.',
  },
  'android.permission.READ_MEDIA_IMAGES': {
    titleAr: 'السماح بالوصول إلى الصور والملفات',
    titleEn: 'Allow Photos & Media Access',
    descAr: 'يحتاج التطبيق لقراءة وحفظ الصور والملفات من جهازك.',
    descEn: 'Needed to read and save photos and media files on your device.',
  },
};

const SAMPLE_AUDIO_TRACKS_AR = [
  'سورة الفاتحة — تلاوة خاشعة',
  'سورة البقرة — البث المباشر',
  'سورة الكهف — صوت نقي',
];
const SAMPLE_AUDIO_TRACKS_EN = [
  'Surah Al-Fatihah — Audio Stream',
  'Surah Al-Baqarah — Live Audio',
  'Surah Al-Kahf — Crystal Audio',
];

function parseHexColor(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{8}$/.test(trimmed)) {
    return `#${trimmed.slice(3)}`;
  }
  const dartMatch = trimmed.match(/0x[0-9a-fA-F]{2}([0-9a-fA-F]{6})/);
  if (dartMatch) return `#${dartMatch[1]}`;
  return undefined;
}

function parseStringsXml(files: ProjectFile[]): Record<string, string> {
  const map: Record<string, string> = {};
  const stringsFile = files.find((f) => f.path.endsWith('res/values/strings.xml'));
  if (!stringsFile) return map;
  const regex = /<string\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/string>/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(stringsFile.content)) !== null) {
    map[m[1]] = m[2].replace(/\\'/g, "'").trim();
  }
  return map;
}

function resolveAndroidText(raw: string | undefined, stringsMap: Record<string, string>): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (trimmed.startsWith('@string/')) {
    const key = trimmed.slice('@string/'.length);
    return stringsMap[key] || key;
  }
  return trimmed;
}

function parseAndroidUi(
  stack: 'java' | 'kotlin',
  appName: string,
  files: ProjectFile[],
): ParsedNativeUi {
  const stringsMap = parseStringsXml(files);
  const layoutFile =
    files.find((f) => f.path.endsWith('res/layout/activity_main.xml')) ||
    files.find((f) => f.path.includes('res/layout/') && f.path.endsWith('.xml'));
  const mainCodeFile =
    files.find((f) =>
      stack === 'kotlin' ? f.path.endsWith('MainActivity.kt') : f.path.endsWith('MainActivity.java'),
    ) || files.find((f) => f.path.endsWith(stack === 'kotlin' ? '.kt' : '.java'));

  const widgets: ParsedWidgetItem[] = [];
  let bgColor = '#0F172A';

  if (layoutFile) {
    const xml = layoutFile.content;
    const rootBg = xml.match(/<(?:LinearLayout|RelativeLayout|ConstraintLayout|ScrollView|FrameLayout)[^>]*android:background=["']([^"']+)["']/i);
    const parsedRootBg = parseHexColor(rootBg?.[1]);
    if (parsedRootBg) bgColor = parsedRootBg;

    const tagRegex = /<(TextView|Button|MaterialButton|EditText)\b([\s\S]*?)\/?>/gi;
    let m: RegExpExecArray | null;
    while ((m = tagRegex.exec(xml)) !== null) {
      const tag = m[1];
      const attrs = m[2];
      const textAttr = attrs.match(/android:text=["']([^"']+)["']/i)?.[1];
      const hintAttr = attrs.match(/android:hint=["']([^"']+)["']/i)?.[1];
      const colorAttr = parseHexColor(attrs.match(/android:textColor=["']([^"']+)["']/i)?.[1]);
      const itemBg =
        parseHexColor(attrs.match(/android:backgroundTint=["']([^"']+)["']/i)?.[1]) ||
        parseHexColor(attrs.match(/android:background=["']([^"']+)["']/i)?.[1]);
      const sizeAttr = Number(attrs.match(/android:textSize=["'](\d+)/i)?.[1] || 0);

      const resolvedText = resolveAndroidText(textAttr || hintAttr, stringsMap);
      if (!resolvedText) continue;

      if (tag === 'Button' || tag === 'MaterialButton') {
        widgets.push({
          kind: 'button',
          text: resolvedText,
          bgColor: itemBg || '#10B981',
          textColor: colorAttr || '#FFFFFF',
        });
      } else if (tag === 'EditText') {
        widgets.push({
          kind: 'input',
          text: resolvedText,
          textColor: colorAttr,
        });
      } else {
        widgets.push({
          kind: sizeAttr >= 20 ? 'heading' : 'text',
          text: resolvedText,
          textColor: colorAttr,
        });
      }
    }
  }

  if (mainCodeFile) {
    const code = mainCodeFile.content;
    const codeBg = code.match(/Color\.parseColor\(\s*["'](#[0-9a-fA-F]{6,8})["']\s*\)/);
    if (codeBg) {
      const parsed = parseHexColor(codeBg[1]);
      if (parsed) bgColor = parsed;
    }

    const textAssignRegex = /\.text\s*=\s*["']([^"'\n]{2,120})["']|setText\(\s*["']([^"'\n]{2,120})["']\s*\)/g;
    let tm: RegExpExecArray | null;
    while ((tm = textAssignRegex.exec(code)) !== null) {
      const txt = (tm[1] || tm[2] || '').trim();
      if (!txt || txt.includes('$') || widgets.some((w) => w.text === txt)) continue;
      if (widgets.length === 0) {
        widgets.push({ kind: 'heading', text: appName });
      }
      widgets.push({ kind: 'text', text: txt });
    }
  }

  if (widgets.length === 0) {
    widgets.push(
      { kind: 'heading', text: stringsMap['app_name'] || appName },
      { kind: 'text', text: stack === 'kotlin' ? 'Kotlin Native Activity Ready' : 'Java Native Activity Ready' },
      { kind: 'button', text: 'Continue', bgColor: '#10B981', textColor: '#FFFFFF' },
    );
  }

  return {
    appBarTitle: stringsMap['app_name'] || appName,
    bgColor,
    widgets: widgets.slice(0, 12),
  };
}

function parseFlutterUi(appName: string, files: ProjectFile[]): ParsedNativeUi {
  const dartFile =
    files.find((f) => f.path === 'lib/main.dart') ||
    files.find((f) => f.path.endsWith('.dart'));
  const widgets: ParsedWidgetItem[] = [];
  let appBarTitle = appName;
  let bgColor = '#0F172A';

  if (dartFile) {
    const code = dartFile.content;
    const scaffoldBg = code.match(/backgroundColor:\s*(?:const\s+)?Color\((0x[0-9a-fA-F]{8})\)/);
    if (scaffoldBg) {
      bgColor = parseHexColor(scaffoldBg[1]) || bgColor;
    }

    const appBarMatch = code.match(/AppBar\([\s\S]*?title:\s*(?:const\s+)?Text\(\s*['"]([^'"]+)['"]/);
    if (appBarMatch?.[1]) {
      appBarTitle = appBarMatch[1];
    }

    const btnRegex = /(?:ElevatedButton|FilledButton|OutlinedButton|TextButton)(?:\.icon)?\([\s\S]{0,220}?Text\(\s*['"]([^'"]+)['"]/g;
    const btnTexts = new Set<string>();
    let bm: RegExpExecArray | null;
    while ((bm = btnRegex.exec(code)) !== null) {
      if (bm[1] && !bm[1].includes('$')) {
        btnTexts.add(bm[1]);
      }
    }

    const fieldRegex = /hintText:\s*['"]([^'"]+)['"]|labelText:\s*['"]([^'"]+)['"]/g;
    let fm: RegExpExecArray | null;
    while ((fm = fieldRegex.exec(code)) !== null) {
      const label = fm[1] || fm[2];
      if (label) widgets.push({ kind: 'input', text: label });
    }

    const textRegex = /Text\(\s*['"]([^'"]{2,120})['"]/g;
    let tm: RegExpExecArray | null;
    while ((tm = textRegex.exec(code)) !== null) {
      const txt = tm[1].trim();
      if (!txt || txt === appBarTitle || txt.includes('$') || btnTexts.has(txt)) continue;
      widgets.push({
        kind: widgets.length === 0 ? 'heading' : 'text',
        text: txt,
      });
    }

    for (const bTxt of btnTexts) {
      widgets.push({
        kind: 'button',
        text: bTxt,
        bgColor: '#0284C7',
        textColor: '#FFFFFF',
      });
    }
  }

  if (widgets.length === 0) {
    widgets.push(
      { kind: 'heading', text: appBarTitle },
      { kind: 'text', text: 'Flutter Material 3 Live Preview' },
      { kind: 'button', text: 'Get Started', bgColor: '#0284C7', textColor: '#FFFFFF' },
    );
  }

  return {
    appBarTitle,
    bgColor,
    widgets: widgets.slice(0, 12),
  };
}

function getPreviewDeviceId(): string {
  try {
    const key = 'appbuilder_preview_device_id';
    let id = localStorage.getItem(key);
    if (!id) {
      id = `preview_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return 'preview_web';
  }
}

export function PhonePreviewPane({
  stack,
  appName,
  packageName,
  versionName,
  files,
  lang,
  appIcon,
  fullscreen = false,
  statusBarMode,
  orientationMode = 'portrait',
  autoRotateOnVideo = true,
  notificationPromptEnabled = true,
  hideScrollbar = true,
  offlineModeEnabled = false,
  splashEnabled = false,
  splashFrequency = 'always',
  splashMediaUrl,
  splashMediaType,
  splashDurationSec = 3,
  mediaControlsEnabled = true,
  permissions = [],
  splashTriggerNonce = 0,
  permissionTestRequest = null,
  identityVersion = 1,
  otaVersion = 1,
  otaChangelog,
  otaForceUpdate = false,
  onUpdateStatusBarMode,
  onToggleFullscreen,
  onApkUpdateClick,
  isExpanded = false,
  onToggleExpand,
}: PhonePreviewPaneProps) {
  const isAr = lang === 'ar';
  const [deviceModel, setDeviceModel] = useState<PreviewDeviceModel>('iphone');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [debouncedFiles, setDebouncedFiles] = useState<ProjectFile[]>(files);
  const [liveOtaVersion, setLiveOtaVersion] = useState(otaVersion);
  const [liveOtaTimestampMs, setLiveOtaTimestampMs] = useState(() => Date.now());
  const [toastText, setToastText] = useState<string | null>(null);
  const [nativeInputs, setNativeInputs] = useState<Record<number, string>>({});
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    setLiveOtaVersion(otaVersion);
    setLiveOtaTimestampMs(Date.now());
  }, [otaVersion]);

  // Runtime interactive simulations (real SSE-connected)
  const [simVideoPlaying, setSimVideoPlaying] = useState(false);
  const [notifPermission, setNotifPermission] = useState<'prompt' | 'granted' | 'denied'>('prompt');
  const [pushBanner, setPushBanner] = useState<PushBannerPayload | null>(null);
  const [newVersionPrompt, setNewVersionPrompt] = useState<{
    appName: string;
    downloadUrl?: string;
    changelog?: string;
    forceUpdate?: boolean;
  } | null>(null);
  const prevIdentityRef = useRef(identityVersion);
  const isS25 = deviceModel === 'galaxy-s25';

  // Splash Screen interactive overlay
  const [splashVisible, setSplashVisible] = useState(false);
  const [splashCountdown, setSplashCountdown] = useState(splashDurationSec);

  // Media Notification Shade state
  const [mediaShadeOpen, setMediaShadeOpen] = useState(false);
  const [mediaPlaying, setMediaPlaying] = useState(false);
  const [mediaTrackIndex, setMediaTrackIndex] = useState(0);
  const [mediaTitle, setMediaTitle] = useState<string | null>(null);
  const [mediaArtist, setMediaArtist] = useState<string | null>(null);
  const [mediaElapsedSec, setMediaElapsedSec] = useState(0);
  const [mediaDurationSec, setMediaDurationSec] = useState(210);

  // Service-linked Runtime Permissions simulator
  const [activePermDialog, setActivePermDialog] = useState<string | null>(null);
  const [deniedPermCounts, setDeniedPermCounts] = useState<Record<string, number>>({});
  const [grantedPerms, setGrantedPerms] = useState<Record<string, boolean>>({});
  const [settingsGuidePerm, setSettingsGuidePerm] = useState<string | null>(null);

  const effectiveStatusBarMode: StatusBarMode =
    statusBarMode || (fullscreen ? 'hidden' : 'default');
  const isLandscapePreview =
    orientationMode === 'landscape' || (simVideoPlaying && autoRotateOnVideo);

  const postPreviewEvent = (eventType: string, meta?: Record<string, unknown>) => {
    if (!packageName) return;
    fetch(`/api/app-runtime/${encodeURIComponent(packageName)}/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: getPreviewDeviceId(),
        platform: 'web_preview',
        isPreview: true,
        eventType,
        meta,
      }),
    }).catch(() => {});
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedFiles(files);
    }, 180);
    return () => clearTimeout(timer);
  }, [files]);

  // Register preview session + live SSE connection for OTA, Push, and New Version dialog
  useEffect(() => {
    if (!packageName || !packageName.includes('.')) return;
    const deviceId = getPreviewDeviceId();

    fetch(`/api/app-runtime/${encodeURIComponent(packageName)}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId,
        platform: 'web_preview',
        isPreview: true,
        notificationsEnabled: notifPermission === 'granted',
        installedIdentityVersion: identityVersion,
        otaVersion,
        recordOpen: true,
      }),
    }).catch(() => {});

    const es = new EventSource(`/api/app-runtime/${encodeURIComponent(packageName)}/stream?t=${Date.now()}`);

    es.addEventListener('push_notification', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          id?: number;
          title?: string;
          body?: string;
          absoluteImageUrl?: string | null;
          imageUrl?: string | null;
        };
        if (data.title && data.body) {
          setPushBanner({
            id: data.id || Date.now(),
            title: data.title,
            body: data.body,
            imageUrl: data.absoluteImageUrl || data.imageUrl || null,
          });
          if (notifPermission === 'granted') {
            postPreviewEvent('notification_received', { notificationId: data.id });
          }
        }
      } catch {
        // ignore parse failure
      }
    });

    es.addEventListener('ota_update', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          otaVersion?: number;
          otaTimestampMs?: number;
          wwwFiles?: ProjectFile[];
        };
        const nextVer = Number(data.otaVersion) || liveOtaVersion;
        const nextTs = Number(data.otaTimestampMs) || Date.now();
        setLiveOtaVersion(nextVer);
        setLiveOtaTimestampMs(nextTs);
        if (Array.isArray(data.wwwFiles) && data.wwwFiles.length > 0) {
          setDebouncedFiles((prev) => {
            const incomingPaths = new Set(data.wwwFiles!.map((f) => f.path));
            const kept = prev.filter((f) => !incomingPaths.has(f.path));
            return [...data.wwwFiles!, ...kept];
          });
          setReloadNonce((n) => n + 1);
        }
        setToastText(
          isAr
            ? `تم تطبيق التحديث المباشر OTA v${data.otaVersion || ''}`
            : `Live OTA v${data.otaVersion || ''} applied`,
        );
        postPreviewEvent('ota_applied', { otaVersion: data.otaVersion });
      } catch {
        // ignore
      }
    });

    es.addEventListener('identity_update', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          appName?: string;
          downloadUrl?: string;
          changelog?: string | null;
          forceUpdate?: boolean;
        };
        setNewVersionPrompt({
          appName: data.appName || appName,
          downloadUrl: data.downloadUrl,
          changelog: data.changelog || undefined,
          forceUpdate: Boolean(data.forceUpdate),
        });
        postPreviewEvent('version_update_prompted', { source: 'sse' });
      } catch {
        // ignore
      }
    });

    return () => {
      es.close();
    };
  }, [packageName]);

  // Trigger "Install New Version" preview when saved identityVersion increments
  useEffect(() => {
    if (identityVersion > prevIdentityRef.current) {
      prevIdentityRef.current = identityVersion;
      setNewVersionPrompt({
        appName,
        downloadUrl: `/api/app-runtime/${encodeURIComponent(packageName)}/apk`,
      });
    } else {
      prevIdentityRef.current = identityVersion;
    }
  }, [identityVersion, appName, packageName]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'appbuilder-toast' && typeof event.data.message === 'string') {
        setToastText(event.data.message);
      }
      if (event.data && event.data.type === 'appbuilder-video-state') {
        const playing = Boolean(event.data.playing);
        setSimVideoPlaying(playing);
        if (playing) {
          postPreviewEvent('video_landscape_enter', { source: 'webview_video' });
        }
      }
      if (event.data && event.data.type === 'appbuilder-media-state') {
        const playing = Boolean(event.data.playing);
        setMediaPlaying(playing);
        if (typeof event.data.title === 'string' && event.data.title.trim()) {
          setMediaTitle(event.data.title.trim());
        }
        if (typeof event.data.artist === 'string' && event.data.artist.trim()) {
          setMediaArtist(event.data.artist.trim());
        }
        if (typeof event.data.duration === 'number' && Number.isFinite(event.data.duration) && event.data.duration > 0) {
          setMediaDurationSec(Math.round(event.data.duration));
        }
        if (typeof event.data.currentTime === 'number' && Number.isFinite(event.data.currentTime) && event.data.currentTime >= 0) {
          setMediaElapsedSec(Math.round(event.data.currentTime));
        }
        if (playing && mediaControlsEnabled) {
          setMediaShadeOpen(true);
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [packageName, mediaControlsEnabled]);

  useEffect(() => {
    if (!mediaPlaying) return;
    const timer = setInterval(() => {
      setMediaElapsedSec((prev) => (prev + 1 >= mediaDurationSec ? 0 : prev + 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [mediaPlaying, mediaDurationSec]);

  // Splash Screen countdown & auto-dismiss
  useEffect(() => {
    if (!splashEnabled || !splashMediaUrl) {
      setSplashVisible(false);
      return;
    }
    const totalSec = Math.min(30, Math.max(1, Number(splashDurationSec) || 3));
    setSplashCountdown(totalSec);
    setSplashVisible(true);

    const interval = setInterval(() => {
      setSplashCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    const timer = setTimeout(() => {
      setSplashVisible(false);
    }, totalSec * 1000);

    return () => {
      clearInterval(interval);
      clearTimeout(timer);
    };
  }, [splashEnabled, splashMediaUrl, splashDurationSec, reloadNonce, splashTriggerNonce]);

  // Respond to explicit service-linked permission triggers from Studio
  useEffect(() => {
    if (!permissionTestRequest?.permission) return;
    if (permissionTestRequest.permission === 'android.permission.POST_NOTIFICATIONS') {
      setNotifPermission('prompt');
      return;
    }
    setSettingsGuidePerm(null);
    setActivePermDialog(permissionTestRequest.permission);
  }, [permissionTestRequest]);

  useEffect(() => {
    if (!toastText) return;
    const t = setTimeout(() => setToastText(null), 2600);
    return () => clearTimeout(t);
  }, [toastText]);

  useEffect(() => {
    if (!pushBanner) return;
    const t = setTimeout(() => setPushBanner(null), 6500);
    return () => clearTimeout(t);
  }, [pushBanner]);

  const sendMediaCommand = (command: 'toggle' | 'next' | 'prev' | 'rewind' | 'forward' | 'close') => {
    const tracks = isAr ? SAMPLE_AUDIO_TRACKS_AR : SAMPLE_AUDIO_TRACKS_EN;
    if (command === 'close') {
      setMediaPlaying(false);
      setMediaElapsedSec(0);
      setMediaShadeOpen(false);
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'appbuilder-media-cmd', command: 'close' },
        '*',
      );
      return;
    }
    if (command === 'rewind') {
      const nextSec = Math.max(0, mediaElapsedSec - 10);
      setMediaElapsedSec(nextSec);
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'appbuilder-media-cmd', command: 'seek', time: nextSec },
        '*',
      );
      return;
    }
    if (command === 'forward') {
      const nextSec = Math.min(mediaDurationSec, mediaElapsedSec + 10);
      setMediaElapsedSec(nextSec);
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'appbuilder-media-cmd', command: 'seek', time: nextSec },
        '*',
      );
      return;
    }
    if (command === 'toggle') {
      const nextPlaying = !mediaPlaying;
      setMediaPlaying(nextPlaying);
      if (!mediaTitle) {
        setMediaTitle(tracks[mediaTrackIndex % tracks.length]);
      }
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'appbuilder-media-cmd', command: nextPlaying ? 'play' : 'pause' },
        '*',
      );
    } else if (command === 'next') {
      const nextIdx = (mediaTrackIndex + 1) % tracks.length;
      setMediaTrackIndex(nextIdx);
      setMediaTitle(tracks[nextIdx]);
      setMediaElapsedSec(0);
      setMediaPlaying(true);
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'appbuilder-media-cmd', command: 'next' },
        '*',
      );
    } else if (command === 'prev') {
      const nextIdx = (mediaTrackIndex - 1 + tracks.length) % tracks.length;
      setMediaTrackIndex(nextIdx);
      setMediaTitle(tracks[nextIdx]);
      setMediaElapsedSec(0);
      setMediaPlaying(true);
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'appbuilder-media-cmd', command: 'prev' },
        '*',
      );
    }
  };

  const handleMediaSeek = (nextSec: number) => {
    const clamped = Math.max(0, Math.min(mediaDurationSec, Math.round(nextSec)));
    setMediaElapsedSec(clamped);
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'appbuilder-media-cmd', command: 'seek', time: clamped },
      '*',
    );
  };

  const handleRuntimePermDecision = (perm: string, allow: boolean) => {
    setActivePermDialog(null);
    if (allow) {
      setGrantedPerms((prev) => ({ ...prev, [perm]: true }));
      setDeniedPermCounts((prev) => ({ ...prev, [perm]: 0 }));
      setSettingsGuidePerm(null);
      const info = RUNTIME_PERMISSION_INFO[perm];
      setToastText(
        isAr
          ? `تم منح صلاحية ${info?.titleAr || perm} ✓`
          : `Permission granted ✓`,
      );
      postPreviewEvent('interaction', { permissionGranted: perm });
    } else {
      const nextCount = (deniedPermCounts[perm] || 0) + 1;
      setDeniedPermCounts((prev) => ({ ...prev, [perm]: nextCount }));
      setSettingsGuidePerm(perm);
    }
  };

  const cycleStatusBarMode = () => {
    if (onUpdateStatusBarMode) {
      const next: StatusBarMode =
        effectiveStatusBarMode === 'default'
          ? 'transparent'
          : effectiveStatusBarMode === 'transparent'
            ? 'hidden'
            : 'default';
      onUpdateStatusBarMode(next);
    } else if (onToggleFullscreen) {
      onToggleFullscreen();
    }
  };

  const handleNotificationDecision = (grant: boolean) => {
    const next = grant ? 'granted' : 'denied';
    setNotifPermission(next);
    fetch(`/api/app-runtime/${encodeURIComponent(packageName)}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: getPreviewDeviceId(),
        platform: 'web_preview',
        notificationsEnabled: grant,
        installedIdentityVersion: identityVersion,
        otaVersion,
      }),
    }).catch(() => {});
    postPreviewEvent(grant ? 'notification_permission_granted' : 'notification_permission_denied');
    if (grant) {
      setToastText(isAr ? 'تم تفعيل الإشعارات الفورية ✓' : 'Push notifications enabled ✓');
    }
  };

  const toggleVideoSimulation = () => {
    const next = !simVideoPlaying;
    setSimVideoPlaying(next);
    if (next) {
      postPreviewEvent('video_landscape_enter', { simulated: true });
    }
  };

  const webSrcDoc = useMemo(() => {
    if (stack !== 'web') return '';
    const htmlFile =
      debouncedFiles.find((f) => f.path === 'www/index.html') ||
      debouncedFiles.find((f) => f.path.endsWith('.html'));
    const cssFiles = debouncedFiles.filter((f) => f.path.endsWith('.css'));
    const jsFiles = debouncedFiles.filter((f) => f.path.endsWith('.js'));

    let rawHtml =
      htmlFile?.content ||
      '<!doctype html><html><body style="font-family:sans-serif;padding:24px;background:#0f172a;color:#fff"><h3>www/index.html</h3></body></html>';

    const hideScrollbarCss = hideScrollbar
      ? `<style id="ab-hide-scrollbar">html,body,*{scrollbar-width:none!important;-ms-overflow-style:none!important;}::-webkit-scrollbar{display:none!important;width:0!important;height:0!important;}</style>`
      : '';
    const cssBlock = hideScrollbarCss + cssFiles.map((c) => `<style>${c.content}</style>`).join('\n');
    const viewportMeta = rawHtml.includes('viewport')
      ? ''
      : '<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0" />';

    const bridgeShim = `<script>
      window.AppBuilderNative = {
        getAppInfo: function() {
          return JSON.stringify({
            appName: ${JSON.stringify(appName)},
            packageName: ${JSON.stringify(packageName)},
            versionName: ${JSON.stringify(versionName)},
            otaVersion: ${JSON.stringify(liveOtaVersion)},
            otaTimestampMs: ${JSON.stringify(liveOtaTimestampMs)}
          });
        },
        showToast: function(msg) {
          try {
            window.parent.postMessage({ type: 'appbuilder-toast', message: String(msg || '') }, '*');
          } catch (e) {}
        },
        setVideoPlaying: function(playing) {
          try {
            window.parent.postMessage({ type: 'appbuilder-video-state', playing: Boolean(playing) }, '*');
          } catch (e) {}
        },
        setMediaPlayback: function(playing, title, artist) {
          try {
            window.parent.postMessage({
              type: 'appbuilder-media-state',
              playing: Boolean(playing),
              title: title ? String(title) : '',
              artist: artist ? String(artist) : ''
            }, '*');
          } catch (e) {}
        }
      };
      document.addEventListener('play', function(e) {
        if (e.target && e.target.tagName === 'VIDEO') {
          window.AppBuilderNative.setVideoPlaying(true);
        }
        if (e.target && e.target.tagName === 'AUDIO') {
          var t = e.target.getAttribute('title') || e.target.getAttribute('data-title') || document.title || '';
          window.AppBuilderNative.setMediaPlayback(true, t, ${JSON.stringify(appName)});
        }
      }, true);
      document.addEventListener('pause', function(e) {
        if (e.target && e.target.tagName === 'VIDEO') {
          window.AppBuilderNative.setVideoPlaying(false);
        }
        if (e.target && e.target.tagName === 'AUDIO') {
          window.AppBuilderNative.setMediaPlayback(false, '', ${JSON.stringify(appName)});
        }
      }, true);
      document.addEventListener('ended', function(e) {
        if (e.target && e.target.tagName === 'VIDEO') {
          window.AppBuilderNative.setVideoPlaying(false);
        }
        if (e.target && e.target.tagName === 'AUDIO') {
          window.AppBuilderNative.setMediaPlayback(false, '', ${JSON.stringify(appName)});
        }
      }, true);
      window.addEventListener('message', function(ev) {
        if (!ev.data || ev.data.type !== 'appbuilder-media-cmd') return;
        var mediaList = document.querySelectorAll('audio,video');
        if (!mediaList || !mediaList.length) return;
        var primary = mediaList[0];
        if (ev.data.command === 'play') { primary.play && primary.play().catch(function(){}); }
        else if (ev.data.command === 'pause') { primary.pause && primary.pause(); }
        else if (ev.data.command === 'seek' && typeof ev.data.time === 'number') {
          try { primary.currentTime = Math.max(0, ev.data.time); } catch(e){}
        }
        else if (ev.data.command === 'close' || ev.data.command === 'stop') {
          mediaList.forEach(function(m) {
            try { m.pause && m.pause(); m.currentTime = 0; } catch(e){}
          });
        }
        else if (ev.data.command === 'next' || ev.data.command === 'prev') {
          try { primary.currentTime = 0; primary.play && primary.play().catch(function(){}); } catch(e){}
        }
      });
    </script>`;

    const jsBlock = jsFiles.map((j) => `<script>${j.content}</script>`).join('\n');

    const bustAssetUrl = (url: string): string => {
      if (!url || /^(data:|blob:|javascript:|#|mailto:|tel:)/i.test(url)) return url;
      const hashIdx = url.indexOf('#');
      const hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
      const noHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
      const qIdx = noHash.indexOf('?');
      const base = qIdx >= 0 ? noHash.slice(0, qIdx) : noHash;
      const params = new URLSearchParams(qIdx >= 0 ? noHash.slice(qIdx + 1) : '');
      params.set('v', String(liveOtaVersion));
      params.set('t', String(liveOtaTimestampMs));
      return `${base}?${params.toString()}${hash}`;
    };

    rawHtml = rawHtml.replace(/<link[^>]*href=["'](?:\.\/)?(?:www\/)?[^"']+\.css["'][^>]*>/gi, '');
    rawHtml = rawHtml.replace(/<script[^>]*src=["'](?:\.\/)?(?:www\/)?[^"']+\.js["'][^>]*>\s*<\/script>/gi, '');
    rawHtml = rawHtml.replace(
      /(src|href)=(["'])([^"']*(?:\/uploads\/|\/api\/uploads\/|\.(?:png|jpg|jpeg|webp|gif|svg|ico|json))(?:[?#][^"']*)?)\2/gi,
      (_full, attr: string, quote: string, url: string) => `${attr}=${quote}${bustAssetUrl(url)}${quote}`,
    );

    if (rawHtml.includes('</head>')) {
      const withHead = rawHtml.replace('</head>', `${viewportMeta}${cssBlock}${bridgeShim}</head>`);
      return withHead.includes('</body>') ? withHead.replace('</body>', `${jsBlock}</body>`) : `${withHead}${jsBlock}`;
    }

    return `<!doctype html><html><head><meta charset="utf-8">${viewportMeta}${cssBlock}${bridgeShim}</head><body>${rawHtml}${jsBlock}</body></html>`;
  }, [stack, debouncedFiles, appName, packageName, versionName, liveOtaVersion, liveOtaTimestampMs, reloadNonce, hideScrollbar]);

  const nativeUi = useMemo<ParsedNativeUi | null>(() => {
    if (stack === 'web') return null;
    if (stack === 'flutter') return parseFlutterUi(appName, debouncedFiles);
    return parseAndroidUi(stack, appName, debouncedFiles);
  }, [stack, appName, debouncedFiles]);

  const statusBarLabel =
    effectiveStatusBarMode === 'transparent'
      ? isAr ? 'شريط شفاف' : 'Transparent Bar'
      : effectiveStatusBarMode === 'hidden'
        ? isAr ? 'شريط مخفي' : 'Bar Hidden'
        : isAr ? 'شريط افتراضي' : 'Default Bar';

  return (
    <div className="h-full w-full flex flex-col min-h-0 bg-slate-100/90 dark:bg-[#080C12] select-none">
      {/* Clean Unclipped Phone Preview Toolbar */}
      <div className="px-2.5 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#111723] flex flex-wrap items-center justify-between gap-x-2 gap-y-1 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {appIcon ? (
            <img
              src={appIcon}
              alt={appName}
              className="w-4 h-4 rounded object-cover border border-slate-300 dark:border-slate-700 shrink-0"
            />
          ) : (
            <Smartphone className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          )}

          {/* Device Switcher: iPhone vs Samsung Galaxy S25 */}
          <div
            className="inline-flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 shrink-0"
            role="group"
            aria-label={isAr ? 'تبديل جهاز المعاينة' : 'Preview Device Switcher'}
          >
            <button
              type="button"
              onClick={() => setDeviceModel('iphone')}
              data-testid="device-switch-iphone"
              className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors whitespace-nowrap ${
                !isS25
                  ? 'bg-white dark:bg-[#1E293B] text-emerald-600 dark:text-emerald-400 shadow-sm'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              iPhone
            </button>
            <button
              type="button"
              onClick={() => setDeviceModel('galaxy-s25')}
              data-testid="device-switch-s25"
              className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors whitespace-nowrap ${
                isS25
                  ? 'bg-white dark:bg-[#1E293B] text-emerald-600 dark:text-emerald-400 shadow-sm'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Galaxy S25
            </button>
          </div>

          <span dir="ltr" className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 shrink-0 tabular-nums whitespace-nowrap">
            OTA v{otaVersion}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {mediaControlsEnabled && (
            <button
              type="button"
              onClick={() => setMediaShadeOpen((v) => !v)}
              data-testid="preview-media-shade-btn"
              title={isAr ? 'مشغل الوسائط في شريط الإشعارات' : 'Media Notification Controls'}
              className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                mediaShadeOpen || mediaPlaying
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                  : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Music className="w-3 h-3" />
              <span>{isAr ? 'صوتيات' : 'Media'}</span>
            </button>
          )}

          {splashEnabled && splashMediaUrl && (
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              data-testid="preview-replay-splash-btn"
              title={isAr ? 'معاينة الشاشة الدخولية' : 'Replay Splash Screen'}
              className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-emerald-600 dark:text-emerald-400 transition-colors shrink-0"
            >
              <Film className="w-3 h-3" />
            </button>
          )}

          <button
            type="button"
            onClick={toggleVideoSimulation}
            data-testid="preview-video-rotate-btn"
            title={isAr ? 'محاكاة تشغيل فيديو/بث للتدوير التلقائي' : 'Test Video Auto-Landscape'}
            className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
              simVideoPlaying
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <RotateCw className="w-3 h-3" />
            <span>
              {simVideoPlaying ? (isAr ? 'إيقاف الفيديو' : 'Stop Video') : isAr ? 'فيديو' : 'Video'}
            </span>
          </button>

          {(onUpdateStatusBarMode || onToggleFullscreen) && (
            <button
              type="button"
              onClick={cycleStatusBarMode}
              data-testid="toggle-fullscreen-btn"
              title={isAr ? 'تبديل وضع شريط الإشعارات (افتراضي / شفاف / مخفي)' : 'Cycle Status Bar Mode'}
              className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                effectiveStatusBarMode !== 'default'
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                  : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {effectiveStatusBarMode === 'hidden' ? (
                <EyeOff className="w-3 h-3" />
              ) : effectiveStatusBarMode === 'transparent' ? (
                <Layers className="w-3 h-3" />
              ) : (
                <Eye className="w-3 h-3" />
              )}
              <span>{statusBarLabel}</span>
            </button>
          )}

          {onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              data-testid="toggle-expand-phone-btn"
              title={isAr ? (isExpanded ? 'تصغير المعاينة' : 'تكبير المعاينة') : isExpanded ? 'Restore Split' : 'Expand Preview'}
              className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors shrink-0"
            >
              {isExpanded ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
            </button>
          )}

          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            title={isAr ? 'تحديث المعاينة' : 'Reload Preview'}
            className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Centered Responsive Device Frame Stage (iPhone / Samsung Galaxy S25) */}
      <div className="flex-1 min-h-0 p-2 sm:p-4 flex items-start lg:items-center justify-center overflow-y-auto no-scrollbar">
        <div
          className={`relative p-[6px] sm:p-[8px] shadow-[0_20px_50px_-15px_rgba(0,0,0,0.65)] flex flex-col transition-all duration-200 shrink-0 ${
            isS25
              ? 'rounded-[18px] sm:rounded-[22px] bg-[#1D2229] border-2 border-slate-600/80'
              : 'rounded-[34px] sm:rounded-[42px] bg-[#161B22] border border-slate-700/80'
          } ${
            isLandscapePreview
              ? 'w-full max-w-[520px] h-auto aspect-[16/9]'
              : 'w-[248px] sm:w-[270px] lg:w-auto lg:h-full max-h-[670px] max-w-full aspect-[9/19]'
          }`}
          data-testid="iphone-preview-frame"
          data-device-model={deviceModel}
          data-orientation={isLandscapePreview ? 'landscape' : 'portrait'}
          data-statusbar-mode={effectiveStatusBarMode}
        >
          {/* Inner OLED Screen */}
          <div
            className={`relative flex-1 w-full min-h-0 bg-[#0B0F17] overflow-hidden flex flex-col border border-black ${
              isS25 ? 'rounded-[13px] sm:rounded-[16px]' : 'rounded-[28px] sm:rounded-[34px]'
            }`}
          >
            {/* Status Bar: Hidden when 'hidden', translucent overlay when 'transparent', solid when 'default' */}
            {effectiveStatusBarMode !== 'hidden' && (
              <div
                dir="ltr"
                data-testid="iphone-status-bar"
                className={`h-7 sm:h-8 px-4 flex items-center justify-between text-[10px] font-semibold text-white shrink-0 z-20 ${
                  effectiveStatusBarMode === 'transparent'
                    ? 'absolute top-0 inset-x-0 bg-gradient-to-b from-black/55 via-black/25 to-transparent pointer-events-none'
                    : 'relative bg-black/90'
                }`}
              >
                <span className="tabular-nums tracking-tight">{isS25 ? '12:30' : '9:41'}</span>
                {isS25 ? (
                  <div
                    data-testid="s25-punch-hole"
                    className="absolute left-1/2 -translate-x-1/2 top-2 w-2.5 h-2.5 rounded-full bg-black ring-1 ring-slate-700/80"
                  />
                ) : (
                  <div
                    data-testid="iphone-dynamic-island"
                    className="absolute left-1/2 -translate-x-1/2 top-1.5 w-[66px] sm:w-[80px] h-[16px] sm:h-[18px] rounded-full bg-black border border-slate-800/80 flex items-center justify-end px-2"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-800" />
                  </div>
                )}
                <div className="flex items-center gap-1 text-white/90">
                  <Wifi className="w-3 h-3" />
                  <div className={`w-4 h-2 border border-white/80 p-[1px] flex items-center ${isS25 ? 'rounded-[1px]' : 'rounded-[2px]'}`}>
                    <div className="w-full h-full bg-emerald-400 rounded-[1px]" />
                  </div>
                </div>
              </div>
            )}

            {/* App Content Viewport */}
            <div className="relative flex-1 min-h-0 w-full overflow-hidden bg-white dark:bg-[#0F172A]">
              {/* Offline Mode Notice Chip */}
              {offlineModeEnabled && !simVideoPlaying && (
                <div
                  data-testid="preview-offline-chip"
                  className={`absolute inset-x-2 z-20 px-2 py-1 rounded-md bg-slate-900/90 border border-amber-500/40 text-amber-200 text-[9.5px] font-semibold flex items-center gap-1.5 ${
                    effectiveStatusBarMode === 'transparent' ? 'top-8' : 'top-1.5'
                  }`}
                >
                  <WifiOff className="w-3 h-3 text-amber-400 shrink-0" />
                  <span className="truncate">
                    {isAr ? 'وضع العمل بدون نت مفعّل (البث المباشر يحتاج إنترنت)' : 'Offline cache enabled (live stream needs internet)'}
                  </span>
                </div>
              )}
              {/* Simulated Video Playback Banner when testing auto-rotate */}
              {simVideoPlaying && (
                <div className="absolute inset-x-0 bottom-0 top-0 z-10 bg-slate-950/95 text-white flex flex-col items-center justify-center p-4 text-center space-y-2">
                  <Film className="w-8 h-8 text-emerald-400" />
                  <p className="text-xs font-bold">
                    {isAr ? 'وضع تشغيل الفيديو والبث المباشر' : 'Live Video / Stream Playback'}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {autoRotateOnVideo
                      ? isAr
                        ? 'تم التدوير للوضع الأفقي تلقائياً؛ سيعود عامودياً عند الإيقاف.'
                        : 'Auto-rotated to landscape; restores portrait when paused.'
                      : isAr
                        ? 'التدوير التلقائي للفيديو معطّل في الإعدادات.'
                        : 'Auto-rotate on video is disabled in settings.'}
                  </p>
                  <button
                    type="button"
                    onClick={toggleVideoSimulation}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                  >
                    {isAr ? 'إيقاف والعودة للعامودي' : 'Pause & Restore Portrait'}
                  </button>
                </div>
              )}

              {/* Disabled Notification Reminder Chip */}
              {notificationPromptEnabled && notifPermission === 'denied' && (
                <button
                  type="button"
                  onClick={() => handleNotificationDecision(true)}
                  data-testid="preview-notif-reminder-chip"
                  className={`absolute inset-x-2 z-20 px-2.5 py-1.5 rounded-lg bg-amber-500/95 text-slate-950 text-[10px] font-bold flex items-center justify-between gap-2 shadow-md ${
                    effectiveStatusBarMode === 'transparent' ? 'top-8' : 'top-2'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <BellOff className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      {isAr ? 'الإشعارات معطلة — اضغط للتفعيل' : 'Notifications disabled — Tap to enable'}
                    </span>
                  </span>
                  <span className="underline shrink-0">{isAr ? 'تفعيل' : 'Enable'}</span>
                </button>
              )}

              {/* Live Push Notification Banner (with Image) */}
              {pushBanner && (
                <div
                  data-testid="preview-push-banner"
                  className={`absolute inset-x-2.5 z-30 rounded-xl bg-slate-900/95 text-white border border-slate-700 p-2.5 shadow-xl space-y-2 ${
                    effectiveStatusBarMode === 'transparent' ? 'top-8' : 'top-2.5'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {appIcon ? (
                        <img src={appIcon} alt={appName} className="w-5 h-5 rounded object-cover shrink-0" />
                      ) : (
                        <Bell className="w-4 h-4 text-emerald-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold truncate">{pushBanner.title}</p>
                        <p className="text-[10px] text-slate-300 line-clamp-2">{pushBanner.body}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPushBanner(null)}
                      className="text-slate-400 hover:text-white shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {pushBanner.imageUrl && (
                    <img
                      src={pushBanner.imageUrl}
                      alt={pushBanner.title}
                      className="w-full h-24 rounded-lg object-cover border border-slate-800"
                    />
                  )}
                </div>
              )}

              {/* Modern Media Player Bar / Notification Shade (MediaSession / Audio Foreground Service) */}
              {mediaControlsEnabled && mediaShadeOpen && (() => {
                const progressPct = mediaDurationSec > 0 ? Math.min(100, (mediaElapsedSec / mediaDurationSec) * 100) : 0;
                const activeTitle =
                  mediaTitle ||
                  (isAr
                    ? SAMPLE_AUDIO_TRACKS_AR[mediaTrackIndex % SAMPLE_AUDIO_TRACKS_AR.length]
                    : SAMPLE_AUDIO_TRACKS_EN[mediaTrackIndex % SAMPLE_AUDIO_TRACKS_EN.length]);
                const activeArtist = mediaArtist || appName;
                return (
                  <div
                    data-testid="preview-media-notification-card"
                    className={`absolute inset-x-2.5 z-30 rounded-2xl bg-[#0B1218]/95 backdrop-blur-xl text-white border border-emerald-500/35 p-3 shadow-[0_18px_40px_-10px_rgba(0,0,0,0.85)] space-y-2.5 ${
                      effectiveStatusBarMode === 'transparent' ? 'top-8' : 'top-2.5'
                    }`}
                  >
                    {/* Header: track info + close */}
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div className="relative shrink-0">
                          {appIcon ? (
                            <img
                              src={appIcon}
                              alt={appName}
                              className="w-10 h-10 rounded-xl object-cover border border-emerald-400/30 shadow-sm"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500/30 to-teal-600/20 border border-emerald-500/30 text-emerald-300 flex items-center justify-center">
                              <Music className="w-4 h-4" />
                            </div>
                          )}
                          {mediaPlaying && (
                            <span
                              aria-hidden="true"
                              className="absolute -bottom-0.5 -end-0.5 flex h-2.5 w-2.5"
                            >
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400 border border-[#0B1218]" />
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[12px] font-extrabold text-white truncate leading-tight">
                            {activeTitle}
                          </p>
                          <p className="text-[10.5px] text-emerald-300/85 truncate mt-0.5">
                            {activeArtist} ·{' '}
                            {mediaPlaying
                              ? isAr
                                ? 'يعمل بالخلفية'
                                : 'Playing'
                              : isAr
                                ? 'متوقف مؤقتاً'
                                : 'Paused'}
                          </p>
                        </div>
                      </div>
                      {(mediaPlaying || mediaElapsedSec > 0) && (
                        <button
                          type="button"
                          onClick={() => sendMediaCommand('close')}
                          data-testid="media-notif-close"
                          aria-label={isAr ? 'إغلاق مشغل الوسائط وإيقاف التشغيل' : 'Close media player and stop'}
                          className="w-7 h-7 rounded-full bg-white/10 hover:bg-rose-500/80 text-slate-200 hover:text-white flex items-center justify-center transition-colors shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Smooth Interactive Progress Bar + Timestamps */}
                    <div className="space-y-1 px-0.5" dir="ltr">
                      <div className="relative flex items-center h-4">
                        <div className="w-full h-1.5 rounded-full bg-white/12 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-[width] duration-300 ease-linear"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                        <div
                          aria-hidden="true"
                          className="absolute w-3 h-3 rounded-full bg-emerald-300 shadow-[0_0_8px_rgba(52,211,153,0.7)] border border-[#0B1218] pointer-events-none transition-[left] duration-300 ease-linear -translate-x-1/2"
                          style={{ left: `${progressPct}%` }}
                        />
                        <input
                          type="range"
                          min={0}
                          max={mediaDurationSec}
                          value={mediaElapsedSec}
                          onChange={(e) => handleMediaSeek(Number(e.target.value))}
                          data-testid="media-notif-seek"
                          aria-label={isAr ? 'شريط التقدم الصوتي' : 'Audio progress'}
                          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-medium text-slate-400 tabular-nums">
                        <span data-testid="media-notif-elapsed">{formatAudioTime(mediaElapsedSec)}</span>
                        <span data-testid="media-notif-duration">{formatAudioTime(mediaDurationSec)}</span>
                      </div>
                    </div>

                    {/* Transport Controls */}
                    <div className="flex items-center justify-center gap-3 pt-0.5" dir="ltr">
                      <button
                        type="button"
                        onClick={() => sendMediaCommand('prev')}
                        data-testid="media-notif-prev"
                        aria-label={isAr ? 'السابق' : 'Previous'}
                        className="w-8 h-8 rounded-full hover:bg-white/10 text-slate-200 flex items-center justify-center transition-colors"
                      >
                        <SkipBack className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => sendMediaCommand('rewind')}
                        data-testid="media-notif-rewind"
                        aria-label={isAr ? 'ترجيع 10 ثوانٍ' : 'Rewind 10s'}
                        className="w-8 h-8 rounded-full bg-white/8 hover:bg-white/15 text-slate-100 text-[9.5px] font-bold flex items-center justify-center transition-colors"
                      >
                        -10
                      </button>
                      <button
                        type="button"
                        onClick={() => sendMediaCommand('toggle')}
                        data-testid="media-notif-toggle"
                        aria-label={mediaPlaying ? (isAr ? 'إيقاف مؤقت' : 'Pause') : isAr ? 'تشغيل' : 'Play'}
                        className="w-11 h-11 rounded-full bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 flex items-center justify-center shadow-[0_6px_18px_-2px_rgba(16,185,129,0.55)] transition-all"
                      >
                        {mediaPlaying ? (
                          <Pause className="w-4 h-4 fill-current" />
                        ) : (
                          <Play className="w-4 h-4 fill-current translate-x-[1px]" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => sendMediaCommand('forward')}
                        data-testid="media-notif-forward"
                        aria-label={isAr ? 'تقديم 10 ثوانٍ' : 'Forward 10s'}
                        className="w-8 h-8 rounded-full bg-white/8 hover:bg-white/15 text-slate-100 text-[9.5px] font-bold flex items-center justify-center transition-colors"
                      >
                        +10
                      </button>
                      <button
                        type="button"
                        onClick={() => sendMediaCommand('next')}
                        data-testid="media-notif-next"
                        aria-label={isAr ? 'التالي' : 'Next'}
                        className="w-8 h-8 rounded-full hover:bg-white/10 text-slate-200 flex items-center justify-center transition-colors"
                      >
                        <SkipForward className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Denied Service Permission Guidance + Settings Redirect Banner */}
              {settingsGuidePerm && (
                <div
                  data-testid="preview-perm-settings-banner"
                  className={`absolute inset-x-2.5 z-30 rounded-xl bg-amber-500/95 text-slate-950 p-2.5 shadow-xl flex items-center justify-between gap-2 ${
                    effectiveStatusBarMode === 'transparent' ? 'top-8' : 'top-2.5'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-extrabold truncate">
                      {isAr ? 'الإذن مرفوض — يلزم تفعيله من الإعدادات' : 'Permission denied — enable in Settings'}
                    </p>
                    <p className="text-[10px] opacity-85 truncate">
                      {isAr
                        ? RUNTIME_PERMISSION_INFO[settingsGuidePerm]?.titleAr || settingsGuidePerm
                        : RUNTIME_PERMISSION_INFO[settingsGuidePerm]?.titleEn || settingsGuidePerm}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleRuntimePermDecision(settingsGuidePerm, true)}
                      data-testid="preview-open-settings-btn"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-950 text-white text-[10px] font-bold"
                    >
                      <Settings className="w-3 h-3" />
                      <span>{isAr ? 'الإعدادات' : 'Settings'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSettingsGuidePerm(null)}
                      aria-label="Close settings notice"
                      className="p-1 text-slate-900"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Service-Linked Runtime Permission Prompt Dialog */}
              {activePermDialog && (
                <div
                  data-testid="preview-service-permission-dialog"
                  className="absolute inset-0 z-30 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
                >
                  <div className="w-full max-w-[264px] rounded-2xl bg-[#111723] border border-slate-700 p-4 text-white space-y-3 shadow-2xl text-center">
                    <div className="w-11 h-11 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center mx-auto">
                      {activePermDialog.includes('CAMERA') ? (
                        <Camera className="w-5 h-5" />
                      ) : activePermDialog.includes('AUDIO') ? (
                        <Mic className="w-5 h-5" />
                      ) : activePermDialog.includes('LOCATION') ? (
                        <MapPin className="w-5 h-5" />
                      ) : activePermDialog.includes('IMAGES') ? (
                        <ImageIcon className="w-5 h-5" />
                      ) : (
                        <Bell className="w-5 h-5" />
                      )}
                    </div>
                    <div className="space-y-1">
                      <p className="text-xs font-extrabold">
                        {isAr
                          ? RUNTIME_PERMISSION_INFO[activePermDialog]?.titleAr || 'طلب صلاحية الخدمة'
                          : RUNTIME_PERMISSION_INFO[activePermDialog]?.titleEn || 'Service Permission'}
                      </p>
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        {isAr
                          ? RUNTIME_PERMISSION_INFO[activePermDialog]?.descAr || ''
                          : RUNTIME_PERMISSION_INFO[activePermDialog]?.descEn || ''}
                      </p>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleRuntimePermDecision(activePermDialog, true)}
                        data-testid="preview-service-perm-allow"
                        className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                      >
                        {isAr ? 'السماح عند استخدام التطبيق' : 'Allow While Using App'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRuntimePermDecision(activePermDialog, false)}
                        data-testid="preview-service-perm-deny"
                        className="w-full py-1.5 rounded-lg text-slate-400 hover:text-white text-[11px]"
                      >
                        {isAr ? 'رفض' : 'Deny'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* First-Open Notification Permission Onboarding */}
              {notificationPromptEnabled && notifPermission === 'prompt' && !splashVisible && (
                <div
                  data-testid="preview-notif-permission-dialog"
                  className="absolute inset-0 z-30 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
                >
                  <div className="w-full max-w-[260px] rounded-2xl bg-[#111723] border border-slate-700 p-4 text-white space-y-3 shadow-2xl text-center">
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center mx-auto">
                      <Bell className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-xs font-extrabold">
                        {isAr ? `تفعيل إشعارات ${appName}` : `Enable ${appName} Notifications`}
                      </p>
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        {isAr
                          ? 'اسمح بوصول التنبيهات الفورية والتحديثات المباشرة فور نشرها.'
                          : 'Allow instant push alerts and live updates as soon as they arrive.'}
                      </p>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleNotificationDecision(true)}
                        data-testid="preview-notif-allow-btn"
                        className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                      >
                        {isAr ? 'السماح بالإشعارات' : 'Allow Notifications'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleNotificationDecision(false)}
                        data-testid="preview-notif-deny-btn"
                        className="w-full py-1.5 rounded-lg text-slate-400 hover:text-white text-[11px]"
                      >
                        {isAr ? 'لاحقاً' : 'Not Now'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Splash Screen Overlay (Custom Image or Short Video with Configurable Seconds) */}
              {splashVisible && splashMediaUrl && (
                <div
                  data-testid="preview-splash-overlay"
                  className="absolute inset-0 z-30 bg-black flex items-center justify-center"
                >
                  {splashMediaType === 'video' ? (
                    <video
                      src={splashMediaUrl}
                      autoPlay
                      muted
                      loop
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <img
                      src={splashMediaUrl}
                      alt={appName}
                      className="w-full h-full object-cover"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setSplashVisible(false)}
                    data-testid="preview-splash-countdown"
                    className="absolute bottom-4 end-3 px-2.5 py-1 rounded-full bg-black/70 border border-white/20 text-white text-[10px] font-mono tabular-nums backdrop-blur-sm"
                  >
                    {splashCountdown}s · {isAr ? 'تخطي' : 'Skip'}
                  </button>
                </div>
              )}

              {/* Redesigned Modern Floating Update Card ("تتوفّر نسخة جديدة") */}
              {newVersionPrompt && (
                <div
                  data-testid="preview-new-version-dialog"
                  className="absolute inset-0 z-40 bg-black/70 backdrop-blur-[3px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto no-scrollbar"
                >
                  <div className="w-full max-w-[276px] rounded-3xl bg-[#0D1518]/95 border border-emerald-500/40 p-4 sm:p-5 text-white space-y-3 shadow-[0_24px_60px_rgba(0,0,0,0.75)] my-auto">
                    <div className="flex flex-col items-center text-center space-y-2.5">
                      <div className="w-14 h-14 rounded-full bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center overflow-hidden shadow-inner">
                        {appIcon ? (
                          <img src={appIcon} alt={appName} className="w-full h-full object-cover" />
                        ) : (
                          <Download className="w-6 h-6 text-emerald-400" />
                        )}
                      </div>

                      <span dir="ltr" className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono font-semibold text-emerald-300">
                        v{versionName} · {isAr ? 'تحديث جديد' : 'Update Ready'}
                      </span>

                      <h4 className="text-sm font-extrabold tracking-tight text-white">
                        {isAr ? 'تتوفّر نسخة جديدة' : 'New Version Available'}
                      </h4>

                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        {isAr
                          ? `تم تحديث "${newVersionPrompt.appName}" بتحسينات جديدة. ثبّت التحديث الآن للاستمرار بأفضل أداء.`
                          : `"${newVersionPrompt.appName}" has a new release ready to install.`}
                      </p>
                    </div>

                    <ul className="rounded-2xl bg-white/[0.04] border border-white/10 px-3 py-2.5 space-y-1 text-[10.5px] text-slate-200">
                      {(newVersionPrompt.changelog || otaChangelog) && (
                        <li>• {newVersionPrompt.changelog || otaChangelog}</li>
                      )}
                      <li>• {isAr ? 'تحديث الأيقونة والاسم مع حفظ البيانات' : 'Updated icon & identity (data preserved)'}</li>
                      <li>• {isAr ? 'إصلاحات عامة وسرعة أعلى' : 'General fixes & higher speed'}</li>
                    </ul>

                    <div className="flex flex-col gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (!(newVersionPrompt.forceUpdate || otaForceUpdate)) {
                            setNewVersionPrompt(null);
                          }
                          if (onApkUpdateClick) {
                            onApkUpdateClick();
                          } else {
                            setToastText(isAr ? 'جاري تنزيل النسخة المحدثة...' : 'Downloading updated APK...');
                          }
                        }}
                        data-testid="preview-update-now-btn"
                        className={`w-full py-2.5 rounded-xl text-slate-950 text-xs font-extrabold shadow-md transition-colors ${
                          newVersionPrompt.forceUpdate || otaForceUpdate
                            ? 'bg-amber-500 hover:bg-amber-400'
                            : 'bg-emerald-500 hover:bg-emerald-400'
                        }`}
                      >
                        {isAr ? 'تحديث الآن' : 'Update Now'}
                      </button>
                      {!(newVersionPrompt.forceUpdate || otaForceUpdate) && (
                        <button
                          type="button"
                          onClick={() => setNewVersionPrompt(null)}
                          data-testid="preview-update-later-btn"
                          className="w-full py-1.5 rounded-xl text-slate-400 hover:text-white text-[11px] font-medium transition-colors"
                        >
                          {isAr ? 'لاحقاً' : 'Later'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {stack === 'web' ? (
                <iframe
                  ref={iframeRef}
                  key={reloadNonce}
                  title="iPhone Live WebView"
                  sandbox="allow-scripts"
                  srcDoc={webSrcDoc}
                  className={`w-full h-full border-0 bg-white ${hideScrollbar ? 'no-scrollbar' : ''}`}
                />
              ) : (
                <div
                  className={`w-full h-full flex flex-col overflow-y-auto text-slate-100 ${
                    hideScrollbar ? 'no-scrollbar' : ''
                  } ${effectiveStatusBarMode === 'transparent' ? 'pt-7' : ''}`}
                  style={{ backgroundColor: nativeUi?.bgColor || '#0F172A' }}
                >
                  <div className="px-3.5 py-2.5 bg-black/30 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                      {appIcon && (
                        <img
                          src={appIcon}
                          alt={appName}
                          className="w-5 h-5 rounded-md object-cover border border-white/20 shrink-0"
                        />
                      )}
                      <span className="text-xs font-bold truncate">{nativeUi?.appBarTitle || appName}</span>
                    </div>
                    <span dir="ltr" className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-white/10 text-white/80 shrink-0">
                      {stack}
                    </span>
                  </div>

                  <div className={`flex-1 p-3.5 space-y-2.5 overflow-y-auto ${hideScrollbar ? 'no-scrollbar' : ''}`}>
                    {nativeUi?.widgets.map((widget, idx) => {
                      if (widget.kind === 'heading') {
                        return (
                          <h3
                            key={idx}
                            className="text-sm sm:text-base font-bold leading-snug"
                            style={{ color: widget.textColor || '#F8FAFC' }}
                          >
                            {widget.text}
                          </h3>
                        );
                      }
                      if (widget.kind === 'input') {
                        return (
                          <input
                            key={idx}
                            type="text"
                            value={nativeInputs[idx] ?? ''}
                            onChange={(e) =>
                              setNativeInputs((prev) => ({ ...prev, [idx]: e.target.value }))
                            }
                            placeholder={widget.text}
                            className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/15 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-400"
                          />
                        );
                      }
                      if (widget.kind === 'button') {
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              setToastText(`${widget.text} ✓`);
                              postPreviewEvent('interaction', { button: widget.text });
                            }}
                            className="w-full py-2.5 px-3 rounded-xl text-xs font-bold shadow-sm active:scale-[0.98] transition-transform"
                            style={{
                              backgroundColor: widget.bgColor || '#10B981',
                              color: widget.textColor || '#FFFFFF',
                            }}
                          >
                            {widget.text}
                          </button>
                        );
                      }
                      return (
                        <p
                          key={idx}
                          className="text-xs leading-relaxed opacity-90"
                          style={{ color: widget.textColor || '#CBD5E1' }}
                        >
                          {widget.text}
                        </p>
                      );
                    })}
                  </div>
                </div>
              )}

              {toastText && (
                <div className="absolute bottom-6 left-1/2 -translate-x-1/2 max-w-[88%] px-3 py-1.5 rounded-full bg-slate-900/95 text-white text-[11px] font-medium shadow-lg border border-white/15 truncate z-30">
                  {toastText}
                </div>
              )}
            </div>

            {/* Home / Navigation Bar (iOS pill vs Galaxy S25 sleek gesture bar) */}
            <div className="h-4 bg-black/90 flex items-center justify-center shrink-0">
              {isS25 ? (
                <div className="flex items-center gap-6 text-white/40 text-[9px] font-mono">
                  <span>‹</span>
                  <span className="w-10 h-1 rounded-full bg-white/45" />
                  <span>▢</span>
                </div>
              ) : (
                <div className="w-20 sm:w-24 h-1 rounded-full bg-white/35" />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
