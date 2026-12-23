import { apiRequest } from './api.ts';

const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const CLIENT_OPTIMIZE_THRESHOLD_BYTES = 1.2 * 1024 * 1024;
const CLIENT_DECODE_TIMEOUT_MS = 8_000;

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('تعذر قراءة الملف.'));
      }
    };
    reader.onerror = () => reject(new Error('تعذر قراءة الملف المختار.'));
    reader.readAsDataURL(file);
  });
}

export function validateSplashFile(file: File): 'image' | 'video' {
  const mime = (file.type || '').toLowerCase();
  const isVideo = mime.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name || '');

  if (isVideo) {
    if (file.size > MAX_VIDEO_BYTES) {
      throw new Error('حجم الفيديو يتجاوز الحد المسموح (20 ميجابايت).');
    }
    return 'video';
  }
  return 'image';
}

function shouldSkipClientCanvas(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  const isVideo = mime.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/.test(name);
  return (
    isVideo ||
    file.size <= CLIENT_OPTIMIZE_THRESHOLD_BYTES ||
    mime === 'image/svg+xml' ||
    mime === 'image/gif' ||
    mime === 'image/heic' ||
    mime === 'image/heif' ||
    mime === 'image/tiff' ||
    mime === 'image/bmp' ||
    /\.(svg|gif|heic|heif|tiff|tif|bmp|ico|jfif)$/.test(name)
  );
}

/**
 * Downscales large browser-decodable phone camera photos into a compact Blob
 * (preserving alpha for PNG/WebP) to keep mobile uploads fast and avoid OOM crashes.
 * For HEIC/HEIF/TIFF/BMP/SVG/GIF or undecodable files, returns the original File untouched
 * so the server's ImageMagick/ffmpeg pipeline converts it accurately.
 */
async function optimizeFileToBlobForUpload(file: File, maxDimension: number): Promise<Blob> {
  if (shouldSkipClientCanvas(file) || typeof document === 'undefined' || typeof URL === 'undefined') {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const timer = setTimeout(() => reject(new Error('decode_timeout')), CLIENT_DECODE_TIMEOUT_MS);
      el.onload = () => {
        clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        clearTimeout(timer);
        reject(new Error('decode_failed'));
      };
      el.src = objectUrl;
    });
    const natW = img.naturalWidth || 0;
    const natH = img.naturalHeight || 0;
    if (natW <= 0 || natH <= 0) {
      return file;
    }
    const scale = Math.min(1, maxDimension / Math.max(natW, natH));
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return file;
    }
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const mime = (file.type || '').toLowerCase();
    const name = (file.name || '').toLowerCase();
    const keepAlpha = mime === 'image/png' || mime === 'image/webp' || /\.(png|webp)$/.test(name);
    const outMime = keepAlpha ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), outMime, keepAlpha ? undefined : 0.9);
    });
    return blob && blob.size > 0 && blob.size < file.size ? blob : file;
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * For app icons, converts ANY browser-decodable image (including BMP/ICO/GIF/AVIF/SVG
 * and HEIC on Safari/iOS) to a clean RGBA PNG up to 1024px preserving aspect ratio & alpha.
 * Falls back to the original File untouched if the browser cannot decode it (e.g., HEIC on Android Chrome),
 * letting the server's sharp/jimp/CLI pipeline handle it.
 */
async function optimizeIconFileToPngBlob(file: File, maxDimension = 1024): Promise<Blob> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return file;
  }
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  const isAlreadyCompactNative =
    file.size <= 800 * 1024 &&
    (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp' || /\.(png|jpe?g|webp)$/.test(name));
  if (isAlreadyCompactNative) {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const timer = setTimeout(() => reject(new Error('decode_timeout')), CLIENT_DECODE_TIMEOUT_MS);
      el.onload = () => {
        clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        clearTimeout(timer);
        reject(new Error('decode_failed'));
      };
      el.src = objectUrl;
    });
    const natW = img.naturalWidth || 0;
    const natH = img.naturalHeight || 0;
    if (natW <= 0 || natH <= 0) {
      return file;
    }
    const scale = Math.min(1, maxDimension / Math.max(natW, natH));
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/png');
    });
    return blob && blob.size > 0 ? blob : file;
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function postBinaryUpload<T>(
  endpoint: string,
  payload: Blob,
  meta: { filename?: string; mimeType?: string; projectId?: number },
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/octet-stream',
  };
  if (meta.filename) headers['X-Upload-Filename'] = encodeURIComponent(meta.filename);
  if (meta.mimeType) headers['X-Upload-Mime'] = meta.mimeType;
  if (meta.projectId && Number.isFinite(meta.projectId)) {
    headers['X-Project-Id'] = String(meta.projectId);
  }

  return apiRequest<T>(endpoint, {
    method: 'POST',
    requireAuth: true,
    headers,
    body: payload,
  });
}

export async function uploadSplashDataUrl(
  dataUrl: string,
  filename?: string,
  projectId?: number,
): Promise<{
  url: string;
  mediaType: 'image' | 'video';
}> {
  const res = await apiRequest<{ url: string; mediaType: 'image' | 'video' }>('/api/uploads/media', {
    method: 'POST',
    requireAuth: true,
    body: JSON.stringify({ dataUrl, filename, projectId }),
  });
  return { url: res.url, mediaType: res.mediaType };
}

export async function uploadSplashMediaFile(
  file: File,
  projectId?: number,
): Promise<{
  url: string;
  mediaType: 'image' | 'video';
}> {
  const kind = validateSplashFile(file);
  const blob = kind === 'image' ? await optimizeFileToBlobForUpload(file, 1600) : file;
  try {
    const res = await postBinaryUpload<{ url: string; mediaType: 'image' | 'video' }>(
      '/api/uploads/media',
      blob,
      {
        filename: file.name,
        mimeType: blob.type || file.type || undefined,
        projectId,
      },
    );
    return { url: res.url, mediaType: res.mediaType };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/تسجيل الدخول|unauth|401|expired|token/i.test(msg)) {
      throw err;
    }
    const dataUrl = await readFileAsDataUrl(file);
    return uploadSplashDataUrl(dataUrl, file.name, projectId);
  }
}

export async function uploadAppIconFile(
  file: File,
  projectId?: number,
): Promise<{
  url: string;
  thumbUrl: string;
  webpUrl?: string;
}> {
  const blob = await optimizeIconFileToPngBlob(file, 1024);
  try {
    return await postBinaryUpload<{ url: string; thumbUrl: string; webpUrl?: string }>(
      '/api/uploads/icon',
      blob,
      {
        filename: blob.type === 'image/png' ? file.name.replace(/\.[^.]+$/, '') + '.png' : file.name,
        mimeType: blob.type || file.type || undefined,
        projectId,
      },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/تسجيل الدخول|unauth|401|expired|token/i.test(msg)) {
      throw err;
    }
    const dataUrl = await readFileAsDataUrl(file);
    return apiRequest<{ url: string; thumbUrl: string; webpUrl?: string }>('/api/uploads/icon', {
      method: 'POST',
      requireAuth: true,
      body: JSON.stringify({
        dataUrl,
        filename: file.name,
        mimeType: file.type || undefined,
        projectId,
      }),
    });
  }
}
