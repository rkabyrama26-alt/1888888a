import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { Jimp } from 'jimp';
import { UPLOADS_DIR } from './storage-paths.ts';
import { persistMediaFile } from './media-store.ts';

const execFileAsync = promisify(execFile);

const MAX_IMAGE_INPUT_BYTES = 25 * 1024 * 1024; // generous safety ceiling (25 MB)

export interface DecodedUploadPayload {
  buf: Buffer;
  mimeType: string;
  extHint: string;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/x-ms-bmp': 'bmp',
  'image/tiff': 'tiff',
  'image/tif': 'tiff',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heic-sequence': 'heic',
  'image/heif': 'heif',
  'image/heif-sequence': 'heif',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/jfif': 'jpg',
  'image/pjpeg': 'jpg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
};

function sanitizeExt(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
  return cleaned || 'img';
}

export function detectImageExtFromBuffer(buf: Buffer, fallbackExt = 'img'): string {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.length >= 6 && (buf.toString('ascii', 0, 6) === 'GIF87a' || buf.toString('ascii', 0, 6) === 'GIF89a')) return 'gif';
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) return 'bmp';
  if (
    buf.length >= 4 &&
    ((buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
      (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a))
  ) {
    return 'tiff';
  }
  if (buf.length >= 4 && buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return 'ico';
  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12).toLowerCase();
    if (brand.startsWith('avif') || brand.startsWith('avis')) return 'avif';
    if (
      brand.startsWith('heic') ||
      brand.startsWith('heix') ||
      brand.startsWith('hevc') ||
      brand.startsWith('hevx') ||
      brand.startsWith('heis') ||
      brand.startsWith('hevm') ||
      brand.startsWith('hevs') ||
      brand.startsWith('mif1') ||
      brand.startsWith('msf1')
    ) {
      return 'heic';
    }
    if (brand.startsWith('heif')) return 'heif';
  }
  const headText = buf.subarray(0, Math.min(buf.length, 512)).toString('utf8').trimStart().toLowerCase();
  if (headText.startsWith('<svg') || (headText.startsWith('<?xml') && headText.includes('<svg'))) {
    return 'svg';
  }
  const normalizedFallback = sanitizeExt(fallbackExt);
  if (normalizedFallback === 'jfif' || normalizedFallback === 'jpeg' || normalizedFallback === 'pjpeg') {
    return 'jpg';
  }
  if (normalizedFallback === 'tif') return 'tiff';
  return normalizedFallback;
}

function getMagickInputSpec(tmpInput: string, detectedExt: string): string {
  const coderMap: Record<string, string> = {
    heic: 'HEIC',
    heif: 'HEIC',
    avif: 'AVIF',
    tiff: 'TIFF',
    tif: 'TIFF',
    bmp: 'BMP',
    jpg: 'JPEG',
    jpeg: 'JPEG',
    jfif: 'JPEG',
    webp: 'WEBP',
    gif: 'GIF',
    png: 'PNG',
    ico: 'ICO',
    svg: 'SVG',
  };
  const coder = coderMap[detectedExt.toLowerCase()];
  return coder ? `${coder}:${tmpInput}[0]` : `${tmpInput}[0]`;
}

export function isValidImageBuffer(buf: Buffer, ext: 'png' | 'webp'): boolean {
  if (!buf || buf.length < 24) return false;
  if (ext === 'png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  return (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

export function isValidImageFileSync(filePath: string, ext: 'png' | 'webp'): boolean {
  try {
    const st = fsSync.statSync(filePath);
    if (!st.isFile() || st.size < 24) return false;
    const fd = fsSync.openSync(filePath, 'r');
    try {
      const head = Buffer.alloc(16);
      const bytesRead = fsSync.readSync(fd, head, 0, 16, 0);
      if (bytesRead < 12) return false;
      if (ext === 'png') {
        return head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
      }
      return (
        head.subarray(0, 4).toString('ascii') === 'RIFF' &&
        head.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    } finally {
      fsSync.closeSync(fd);
    }
  } catch {
    return false;
  }
}

async function isNonEmptyFile(filePath: string): Promise<boolean> {
  try {
    const st = await fs.stat(filePath);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

export function sanitizeSvgBuffer(buf: Buffer): Buffer {
  let svg = buf.toString('utf8');
  svg = svg.replace(/<script\b[\s\S]*?<\/script>/gi, '');
  svg = svg.replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '');
  svg = svg.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // Block external href/xlink:href fetches inside SVG to prevent SSRF
  svg = svg.replace(/\s(xlink:)?href\s*=\s*(["'])\s*(https?:|file:|ftp:|\/\/)[^"']*\2/gi, '');
  return Buffer.from(svg, 'utf8');
}

export function decodeAnyDataUrlPayload(input: {
  dataUrl?: string;
  base64Data?: string;
  mimeType?: string;
  filename?: string;
}): DecodedUploadPayload | null {
  let mimeType = (input.mimeType || '').trim().toLowerCase();

  if (typeof input.dataUrl === 'string' && input.dataUrl.startsWith('data:')) {
    const commaIdx = input.dataUrl.indexOf(',');
    if (commaIdx <= 5) return null;
    const header = input.dataUrl.slice(5, commaIdx);
    const metaMime = header.split(';')[0]?.trim().toLowerCase() || '';
    if (metaMime) mimeType = metaMime;
    const isBase64 = /;base64/i.test(header);
    const rawPart = input.dataUrl.slice(commaIdx + 1);
    const buf = isBase64 ? Buffer.from(rawPart, 'base64') : Buffer.from(decodeURIComponent(rawPart), 'utf8');
    if (buf.length === 0 || buf.length > MAX_IMAGE_INPUT_BYTES) return null;
    const filenameExt = input.filename ? path.extname(input.filename).slice(1) : '';
    const extHint = detectImageExtFromBuffer(buf, MIME_TO_EXT[mimeType] || filenameExt || 'img');
    return { buf, mimeType: mimeType || `image/${extHint}`, extHint };
  }

  if (typeof input.base64Data === 'string' && input.base64Data.length > 0) {
    const base64Payload = input.base64Data.includes(',') ? input.base64Data.split(',')[1] : input.base64Data;
    const buf = Buffer.from(base64Payload, 'base64');
    if (buf.length === 0 || buf.length > MAX_IMAGE_INPUT_BYTES) return null;
    const filenameExt = input.filename ? path.extname(input.filename).slice(1) : '';
    const extHint = detectImageExtFromBuffer(buf, MIME_TO_EXT[mimeType] || filenameExt || 'img');
    return { buf, mimeType: mimeType || `image/${extHint}`, extHint };
  }

  return null;
}

export function decodeRawBinaryUpload(
  rawBody: unknown,
  filenameHeader?: string,
  mimeHeader?: string,
): DecodedUploadPayload | null {
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0 || rawBody.length > MAX_IMAGE_INPUT_BYTES) {
    return null;
  }
  const mimeType = (mimeHeader || '').split(';')[0]?.trim().toLowerCase() || '';
  const decodedFilename = filenameHeader ? decodeSafeHeader(filenameHeader) : '';
  const filenameExt = decodedFilename ? path.extname(decodedFilename).slice(1) : '';
  const extHint = detectImageExtFromBuffer(rawBody, MIME_TO_EXT[mimeType] || filenameExt || 'img');
  return {
    buf: rawBody,
    mimeType: mimeType && mimeType !== 'application/octet-stream' ? mimeType : `image/${extHint}`,
    extHint,
  };
}

function decodeSafeHeader(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

export type ImageEngineName = 'sharp' | 'jimp' | 'imagemagick' | 'ffmpeg' | 'native-raw';

/**
 * Normalizes ANY image buffer (PNG, JPG, JPEG, JFIF, WebP, GIF, TIFF, AVIF, SVG, BMP, ICO, HEIC/HEIF)
 * to a guaranteed valid 32-bit sRGBA PNG Buffer.
 * Uses pure-Node `sharp` (bundled libvips) -> pure-JS `jimp` FIRST so production containers
 * like Cloud Run NEVER depend on external `convert` or `ffmpeg` CLI tools being installed.
 */
export async function normalizeImageToPngBuffer(
  srcBuf: Buffer,
  extHint = 'img',
  opts?: { maxDim?: number; squareSize?: number; contain?: boolean },
): Promise<{ buffer: Buffer; engine: ImageEngineName; detectedExt: string } | null> {
  if (!srcBuf || srcBuf.length === 0) return null;
  const detectedExt = detectImageExtFromBuffer(srcBuf, extHint);
  const safeBuf = detectedExt === 'svg' ? sanitizeSvgBuffer(srcBuf) : srcBuf;
  const maxDim = opts?.maxDim ?? 1600;
  const squareSize = opts?.squareSize;
  const contain = Boolean(opts?.contain);

  // 1. Primary: sharp (bundled libvips) — handles PNG, JPG, WebP, GIF, TIFF, AVIF, SVG with ZERO CLI dependency
  try {
    const sharpInputOpts: NonNullable<Parameters<typeof sharp>[1]> = {
      limitInputPixels: false,
      animated: false,
      ...(detectedExt === 'svg' ? { density: 300 } : {}),
    };
    let pipeline = sharp(safeBuf, sharpInputOpts).rotate().toColorspace('srgb').ensureAlpha();
    if (squareSize && squareSize > 0) {
      pipeline = pipeline.resize(squareSize, squareSize, {
        fit: contain ? 'contain' : 'cover',
        position: 'center',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      });
    } else if (maxDim > 0) {
      pipeline = pipeline.resize({
        width: maxDim,
        height: maxDim,
        fit: 'inside',
        withoutEnlargement: true,
      });
    }
    const pngBuf = await pipeline.png({ compressionLevel: 6 }).toBuffer();
    if (isValidImageBuffer(pngBuf, 'png')) {
      return { buffer: pngBuf, engine: 'sharp', detectedExt };
    }
  } catch {
    // Fall through to jimp
  }

  // 2. Secondary: jimp (100% pure JS) — handles BMP, ICO, and unusual PNG/JPEG/TIFF/GIF with ZERO CLI dependency
  try {
    const img = await Jimp.read(safeBuf);
    if (squareSize && squareSize > 0) {
      if (contain) {
        img.contain({ w: squareSize, h: squareSize });
      } else {
        img.cover({ w: squareSize, h: squareSize });
      }
    } else if (maxDim > 0 && (img.width > maxDim || img.height > maxDim)) {
      img.scaleToFit({ w: maxDim, h: maxDim });
    }
    const pngBuf = await img.getBuffer('image/png');
    if (isValidImageBuffer(pngBuf, 'png')) {
      return { buffer: pngBuf, engine: 'jimp', detectedExt };
    }
  } catch {
    // Fall through to optional CLI fallbacks (for HEIC/exotic camera formats when installed)
  }

  // 3. Optional CLI fallback: ImageMagick `convert` (only if present on host, e.g., HEIC/HEIF)
  const tmpInput = path.join(os.tmpdir(), `ab_norm_in_${crypto.randomUUID()}.${detectedExt}`);
  const tmpOut = path.join(os.tmpdir(), `ab_norm_out_${crypto.randomUUID()}.png`);
  try {
    await fs.writeFile(tmpInput, safeBuf);
    const magickResize =
      squareSize && squareSize > 0
        ? contain
          ? ['-thumbnail', `${squareSize}x${squareSize}`, '-gravity', 'center', '-extent', `${squareSize}x${squareSize}`]
          : ['-thumbnail', `${squareSize}x${squareSize}^`, '-gravity', 'center', '-extent', `${squareSize}x${squareSize}`]
        : ['-thumbnail', `${maxDim}x${maxDim}>`];

    for (const srcArg of [`${tmpInput}[0]`, getMagickInputSpec(tmpInput, detectedExt)]) {
      try {
        await execFileAsync(
          'convert',
          ['-background', 'none', srcArg, '-auto-orient', '-colorspace', 'sRGB', '-alpha', 'on', ...magickResize, '-strip', `PNG32:${tmpOut}`],
          { timeout: 25_000 },
        );
        if (await isNonEmptyFile(tmpOut)) {
          const outBuf = await fs.readFile(tmpOut);
          if (isValidImageBuffer(outBuf, 'png')) {
            return { buffer: outBuf, engine: 'imagemagick', detectedExt };
          }
        }
      } catch {
        // try next spec or ffmpeg
      }
    }

    // 4. Optional CLI fallback: ffmpeg
    const ffFilter =
      squareSize && squareSize > 0
        ? contain
          ? `scale=${squareSize}:${squareSize}:force_original_aspect_ratio=decrease,pad=${squareSize}:${squareSize}:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=rgba`
          : `scale=${squareSize}:${squareSize}:force_original_aspect_ratio=increase,crop=${squareSize}:${squareSize},format=rgba`
        : `scale='min(${maxDim},iw)':'min(${maxDim},ih)':force_original_aspect_ratio=decrease,format=rgba`;
    try {
      await execFileAsync(
        'ffmpeg',
        ['-y', '-loglevel', 'error', '-i', tmpInput, '-frames:v', '1', '-vf', ffFilter, tmpOut],
        { timeout: 25_000 },
      );
      if (await isNonEmptyFile(tmpOut)) {
        const outBuf = await fs.readFile(tmpOut);
        if (isValidImageBuffer(outBuf, 'png')) {
          return { buffer: outBuf, engine: 'ffmpeg', detectedExt };
        }
      }
    } catch {
      // ignore if ffmpeg unavailable
    }
  } catch {
    // ignore temp IO errors
  } finally {
    await Promise.all([
      fs.unlink(tmpInput).catch(() => {}),
      fs.unlink(tmpOut).catch(() => {}),
    ]);
  }

  return null;
}

/**
 * Inspects a normalized sRGBA PNG buffer to detect transparency and compute the best
 * adaptive icon background hex color (#0F172A for bright/white transparent logos so they
 * never disappear white-on-white; #FFFFFF for dark/colored transparent logos; average color for opaque images).
 */
async function analyzePngForAdaptiveIcon(pngBuf: Buffer): Promise<{
  hasTransparency: boolean;
  bgHex: string;
}> {
  try {
    const sample = await sharp(pngBuf)
      .resize({ width: 64, height: 64, fit: 'inside' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const data = sample.data;
    const channels = sample.info.channels;
    let transparentPixels = 0;
    const totalPixels = Math.max(1, sample.info.width * sample.info.height);
    let weightedLum = 0;
    let totalAlpha = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;

    for (let i = 0; i < data.length; i += channels) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = channels >= 4 ? data[i + 3] : 255;
      sumR += r;
      sumG += g;
      sumB += b;
      if (a < 245) transparentPixels++;
      if (a >= 38) {
        const af = a / 255;
        const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        weightedLum += lum * af;
        totalAlpha += af;
      }
    }

    const hasTransparency = transparentPixels / totalPixels > 0.02;
    if (hasTransparency) {
      if (totalAlpha > 0) {
        const avgLum = weightedLum / totalAlpha;
        return { hasTransparency: true, bgHex: avgLum > 0.7 ? '#0F172A' : '#FFFFFF' };
      }
      return { hasTransparency: true, bgHex: '#FFFFFF' };
    }

    const rHex = Math.round(sumR / totalPixels).toString(16).padStart(2, '0');
    const gHex = Math.round(sumG / totalPixels).toString(16).padStart(2, '0');
    const bHex = Math.round(sumB / totalPixels).toString(16).padStart(2, '0');
    return { hasTransparency: false, bgHex: `#${rHex}${gHex}${bHex}`.toUpperCase() };
  } catch {
    return { hasTransparency: false, bgHex: '#0F172A' };
  }
}

async function resizePngBuffer(
  masterPng: Buffer,
  size: number,
  opts: { contain: boolean; innerSize?: number },
): Promise<Buffer> {
  if (opts.contain && opts.innerSize && opts.innerSize < size) {
    const fgInner = await sharp(masterPng)
      .resize(opts.innerSize, opts.innerSize, {
        fit: 'inside',
        withoutEnlargement: false,
      })
      .ensureAlpha()
      .png()
      .toBuffer();
    return sharp({
      create: {
        width: size,
        height: size,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite([{ input: fgInner, gravity: 'center' }])
      .png({ compressionLevel: 6 })
      .toBuffer();
  }

  return sharp(masterPng)
    .resize(size, size, {
      fit: opts.contain ? 'contain' : 'cover',
      position: 'center',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .ensureAlpha()
    .png({ compressionLevel: 6 })
    .toBuffer();
}

export async function processAndSaveAppIcon(
  userId: number,
  buf: Buffer,
  extHint: string,
  projectId?: number | null,
): Promise<{ url: string; thumbUrl: string; webpUrl: string }> {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  const detectedExt = detectImageExtFromBuffer(buf, extHint);
  const safeInputBuf = detectedExt === 'svg' ? sanitizeSvgBuffer(buf) : buf;
  const baseId = `icon_${userId}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const name512Png = `${baseId}_512.png`;
  const name256Png = `${baseId}_256.png`;
  const name256Webp = `${baseId}_256.webp`;

  try {
    const master = await normalizeImageToPngBuffer(safeInputBuf, detectedExt, { maxDim: 1024 });
    if (!master) {
      throw new Error('unable_to_decode_icon');
    }

    const analysis = await analyzePngForAdaptiveIcon(master.buffer);
    const buf512 = await resizePngBuffer(master.buffer, 512, { contain: analysis.hasTransparency });
    const buf256Png = await resizePngBuffer(master.buffer, 256, { contain: analysis.hasTransparency });
    let buf256Webp: Buffer | null = null;
    try {
      const candidate = await sharp(buf256Png).webp({ quality: 86 }).toBuffer();
      if (isValidImageBuffer(candidate, 'webp')) {
        buf256Webp = candidate;
      }
    } catch {
      buf256Webp = null;
    }

    if (!isValidImageBuffer(buf512, 'png')) {
      throw new Error('invalid_converted_png_icon');
    }

    const persistTasks = [
      persistMediaFile({
        fileName: name512Png,
        buffer: buf512,
        mimeType: 'image/png',
        ownerUserId: userId,
        projectId: projectId ?? null,
        purpose: 'icon',
      }),
      persistMediaFile({
        fileName: name256Png,
        buffer: isValidImageBuffer(buf256Png, 'png') ? buf256Png : buf512,
        mimeType: 'image/png',
        ownerUserId: userId,
        projectId: projectId ?? null,
        purpose: 'icon_thumb',
      }),
    ];

    if (buf256Webp) {
      persistTasks.push(
        persistMediaFile({
          fileName: name256Webp,
          buffer: buf256Webp,
          mimeType: 'image/webp',
          ownerUserId: userId,
          projectId: projectId ?? null,
          purpose: 'icon_thumb',
        }),
      );
    }

    await Promise.all(persistTasks);

    return {
      url: `/uploads/${name512Png}`,
      thumbUrl: `/uploads/${name256Png}`,
      webpUrl: buf256Webp ? `/uploads/${name256Webp}` : `/uploads/${name256Png}`,
    };
  } catch (err) {
    // Only fall back to raw save if it's already an Android/WebView-native image format
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(detectedExt)) {
      console.warn('[ImageProcessor] Falling back to validated native icon save:', err);
      const fallbackExt = detectedExt === 'jpeg' ? 'jpg' : detectedExt;
      const fallbackName = `${baseId}.${fallbackExt}`;
      const mimeMap: Record<string, string> = {
        png: 'image/png',
        jpg: 'image/jpeg',
        webp: 'image/webp',
        gif: 'image/gif',
        svg: 'image/svg+xml',
      };
      await persistMediaFile({
        fileName: fallbackName,
        buffer: safeInputBuf,
        mimeType: mimeMap[fallbackExt] || 'image/png',
        ownerUserId: userId,
        projectId: projectId ?? null,
        purpose: 'icon',
      });
      return {
        url: `/uploads/${fallbackName}`,
        thumbUrl: `/uploads/${fallbackName}`,
        webpUrl: `/uploads/${fallbackName}`,
      };
    }
    throw new Error('تعذر تحويل صيغة الصورة المختارة. يرجى التأكد من أن الملف صورة صالحة وغير تالفة.');
  }
}

export async function processAndSaveGeneralImage(
  prefix: string,
  buf: Buffer,
  extHint: string,
  maxDimension = 1600,
  meta?: { ownerUserId?: number | null; projectId?: number | null; purpose?: 'splash' | 'asset' | 'notification' | 'other' },
): Promise<{ fileName: string; url: string }> {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  const detectedExt = detectImageExtFromBuffer(buf, extHint);
  const safeInputBuf = detectedExt === 'svg' ? sanitizeSvgBuffer(buf) : buf;
  const fileName = `${prefix}_${crypto.randomUUID()}.png`;

  try {
    const normalized = await normalizeImageToPngBuffer(safeInputBuf, detectedExt, { maxDim: maxDimension });
    if (!normalized || !isValidImageBuffer(normalized.buffer, 'png')) {
      throw new Error('empty_converted_image');
    }

    await persistMediaFile({
      fileName,
      buffer: normalized.buffer,
      mimeType: 'image/png',
      ownerUserId: meta?.ownerUserId ?? null,
      projectId: meta?.projectId ?? null,
      purpose: meta?.purpose || (prefix.startsWith('media_') ? 'splash' : 'asset'),
    });
    return { fileName, url: `/uploads/${fileName}` };
  } catch (err) {
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(detectedExt)) {
      console.warn('[ImageProcessor] Falling back to validated native image save:', err);
      const rawExt = detectedExt === 'jpeg' ? 'jpg' : detectedExt;
      const rawName = `${prefix}_${crypto.randomUUID()}.${rawExt}`;
      const mimeMap: Record<string, string> = {
        png: 'image/png',
        jpg: 'image/jpeg',
        webp: 'image/webp',
        gif: 'image/gif',
        svg: 'image/svg+xml',
      };
      await persistMediaFile({
        fileName: rawName,
        buffer: safeInputBuf,
        mimeType: mimeMap[rawExt] || 'image/png',
        ownerUserId: meta?.ownerUserId ?? null,
        projectId: meta?.projectId ?? null,
        purpose: meta?.purpose || (prefix.startsWith('media_') ? 'splash' : 'asset'),
      });
      return { fileName: rawName, url: `/uploads/${rawName}` };
    }
    throw new Error('تعذر تحويل صيغة الصورة المختارة. يرجى التأكد من أن الملف صورة صالحة وغير تالفة.');
  }
}

function purgeStaleLauncherIconResources(resDir: string): void {
  if (!fsSync.existsSync(resDir)) return;
  let entries: fsSync.Dirent[] = [];
  try {
    entries = fsSync.readdirSync(resDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dirName = entry.name;
    const fullDir = path.join(resDir, dirName);
    let files: string[] = [];
    try {
      files = fsSync.readdirSync(fullDir);
    } catch {
      continue;
    }

    for (const file of files) {
      const lower = file.toLowerCase();
      const shouldRemove =
        (dirName.startsWith('mipmap-') && /^ic_launcher(?:_round|_foreground|_background)?\.(png|webp|xml)$/i.test(lower)) ||
        (dirName.startsWith('drawable') && /^ic_launcher_(?:foreground|background)\.(png|webp|xml)$/i.test(lower)) ||
        (dirName.startsWith('values') && lower === 'ic_launcher_background.xml');
      if (shouldRemove) {
        try {
          fsSync.unlinkSync(path.join(fullDir, file));
        } catch {
          // ignore unlink errors
        }
      }
    }
  }
}

function removeFileIfExistsSync(filePath: string): void {
  try {
    if (fsSync.existsSync(filePath)) fsSync.unlinkSync(filePath);
  } catch {
    // ignore cleanup error
  }
}

/**
 * Pure-Node Android launcher icon generator used during APK/AAB packaging.
 * Works on Cloud Run and any minimal Linux container WITHOUT requiring ImageMagick or ffmpeg.
 * Converts ANY image format (PNG/JPG/JPEG/JFIF/WebP/GIF/BMP/TIFF/AVIF/ICO/SVG/HEIC)
 * to crisp square RGBA PNGs at all 5 legacy mipmap densities PLUS full Android Adaptive Icons (API 26+).
 */
export async function writeAndroidLauncherIcons(
  androidRoot: string,
  srcBuffer: Buffer,
  extHint = 'img',
): Promise<{ ok: boolean; engine?: ImageEngineName; reason?: string }> {
  if (!srcBuffer || srcBuffer.length === 0) {
    return { ok: false, reason: 'ملف الأيقونة فارغ.' };
  }

  const detectedExt = detectImageExtFromBuffer(srcBuffer, extHint);
  const resDir = path.join(androidRoot, 'app', 'src', 'main', 'res');
  const densities: Array<{ bucket: string; size: number }> = [
    { bucket: 'mipmap-mdpi', size: 48 },
    { bucket: 'mipmap-hdpi', size: 72 },
    { bucket: 'mipmap-xhdpi', size: 96 },
    { bucket: 'mipmap-xxhdpi', size: 144 },
    { bucket: 'mipmap-xxxhdpi', size: 192 },
  ];

  try {
    // 1. Decode ANY image format into a crisp master RGBA PNG using sharp -> jimp -> (optional CLI)
    const master = await normalizeImageToPngBuffer(srcBuffer, detectedExt, { maxDim: 1024 });

    let masterPng: Buffer | null = master?.buffer ?? null;
    let engineUsed: ImageEngineName | undefined = master?.engine;

    if (!masterPng) {
      // Absolute last resort: raw validated PNG/WebP copy if decoding somehow failed
      if ((detectedExt === 'png' || detectedExt === 'webp') && isValidImageBuffer(srcBuffer, detectedExt)) {
        purgeStaleLauncherIconResources(resDir);
        let copiedAny = false;
        for (const { bucket } of densities) {
          const dir = path.join(resDir, bucket);
          fsSync.mkdirSync(dir, { recursive: true });
          const rawLauncher = path.join(dir, `ic_launcher.${detectedExt}`);
          const rawRound = path.join(dir, `ic_launcher_round.${detectedExt}`);
          fsSync.writeFileSync(rawLauncher, srcBuffer);
          fsSync.writeFileSync(rawRound, srcBuffer);
          if (isValidImageFileSync(rawLauncher, detectedExt) && isValidImageFileSync(rawRound, detectedExt)) {
            copiedAny = true;
          } else {
            removeFileIfExistsSync(rawLauncher);
            removeFileIfExistsSync(rawRound);
          }
        }
        return copiedAny
          ? { ok: true, engine: 'native-raw' }
          : { ok: false, reason: `تعذر نسخ ملف الأيقونة (${detectedExt}).` };
      }
      return {
        ok: false,
        reason: `تعذر قراءة أو تحويل صيغة الأيقونة (${detectedExt.toUpperCase()}). تأكد من أن الملف صورة صالحة.`,
      };
    }

    // 2. Purge ALL stale launcher icons (including default robots & old XMLs)
    purgeStaleLauncherIconResources(resDir);

    // 3. Analyze transparency & foreground luminance purely in Node via sharp
    const { hasTransparency, bgHex } = await analyzePngForAdaptiveIcon(masterPng);

    // 4. Write all 5 legacy mipmap densities (square + round)
    let convertedAny = false;
    for (const { bucket, size } of densities) {
      const dir = path.join(resDir, bucket);
      fsSync.mkdirSync(dir, { recursive: true });
      const outLauncher = path.join(dir, 'ic_launcher.png');
      const outRound = path.join(dir, 'ic_launcher_round.png');

      const resized = await resizePngBuffer(masterPng, size, { contain: hasTransparency });
      fsSync.writeFileSync(outLauncher, resized);
      fsSync.writeFileSync(outRound, resized);
      if (isValidImageFileSync(outLauncher, 'png') && isValidImageFileSync(outRound, 'png')) {
        convertedAny = true;
      } else {
        removeFileIfExistsSync(outLauncher);
        removeFileIfExistsSync(outRound);
      }
    }

    if (!convertedAny) {
      return { ok: false, engine: engineUsed, reason: 'فشل إنشاء ملفات mipmap-*/ic_launcher.png.' };
    }

    // 5. Generate full Android Adaptive Icon (API 26+) so Android 8..15 launchers always show it sharply
    const drawableDir = path.join(resDir, 'drawable-nodpi');
    const valuesDir = path.join(resDir, 'values');
    const anydpiDir = path.join(resDir, 'mipmap-anydpi-v26');
    fsSync.mkdirSync(drawableDir, { recursive: true });
    fsSync.mkdirSync(valuesDir, { recursive: true });
    fsSync.mkdirSync(anydpiDir, { recursive: true });

    const fgPath = path.join(drawableDir, 'ic_launcher_foreground.png');
    const fgBuf = await resizePngBuffer(masterPng, 432, {
      contain: hasTransparency,
      innerSize: hasTransparency ? 288 : undefined,
    });
    fsSync.writeFileSync(fgPath, fgBuf);

    if (isValidImageFileSync(fgPath, 'png')) {
      fsSync.writeFileSync(
        path.join(valuesDir, 'ic_launcher_background.xml'),
        `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${bgHex}</color>\n</resources>\n`,
        'utf8',
      );
      const adaptiveXml =
        `<?xml version="1.0" encoding="utf-8"?>\n` +
        `<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n` +
        `    <background android:drawable="@color/ic_launcher_background" />\n` +
        `    <foreground android:drawable="@drawable/ic_launcher_foreground" />\n` +
        `</adaptive-icon>\n`;
      fsSync.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveXml, 'utf8');
      fsSync.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveXml, 'utf8');
    } else {
      removeFileIfExistsSync(fgPath);
      removeFileIfExistsSync(path.join(anydpiDir, 'ic_launcher.xml'));
      removeFileIfExistsSync(path.join(anydpiDir, 'ic_launcher_round.xml'));
    }

    return { ok: true, engine: engineUsed };
  } catch (err) {
    console.warn('[ImageProcessor] Android mipmap icon write error:', err);
    return {
      ok: false,
      reason: `خطأ أثناء توليد موارد الأيقونة (${detectedExt.toUpperCase()}): ${err instanceof Error ? err.message : 'unknown'}`,
    };
  }
}
