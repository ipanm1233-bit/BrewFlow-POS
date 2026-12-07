export interface ImageCompressionOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  preserveTransparency?: boolean;
  maxInputBytes?: number;
  /** Target upper bound for the produced blob (bytes). Quality/dimensions are reduced until it fits. */
  maxOutputBytes?: number;
}

export interface CompressedImageResult {
  blob: Blob;
  width: number;
  height: number;
  mimeType: string;
  /** True when the original file was returned untouched (e.g. SVG). */
  passthrough: boolean;
}

export function computeConstrainedDimensions(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(Number(width) || 1));
  const safeH = Math.max(1, Math.round(Number(height) || 1));
  const maxW = Math.max(1, Math.round(Number(maxWidth) || safeW));
  const maxH = Math.max(1, Math.round(Number(maxHeight) || safeH));

  if (safeW <= maxW && safeH <= maxH) {
    return { width: safeW, height: safeH };
  }

  const ratio = Math.min(maxW / safeW, maxH / safeH);
  return {
    width: Math.max(1, Math.round(safeW * ratio)),
    height: Math.max(1, Math.round(safeH * ratio)),
  };
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca file gambar.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return readFileAsDataUrl(blob);
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Format gambar tidak dapat diproses browser.'));
    img.src = src;
  });
}

interface DrawableSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

/**
 * Decodes an image file into a drawable source. Prefers `createImageBitmap(file)`
 * (faster, no base64 round-trip) and falls back to an object URL + <img>.
 */
async function loadDrawableSource(file: File): Promise<DrawableSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close?.(),
      };
    } catch {
      // Fall through to <img> decoding
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Gagal mengompres gambar.'));
      },
      mimeType,
      quality
    );
  });
}

function validateImageFile(file: File, maxInputBytes: number): void {
  if (!file.type.startsWith('image/')) {
    throw new Error('File yang diunggah harus berupa gambar (JPG, PNG, WEBP).');
  }
  if (file.size > maxInputBytes) {
    const maxMb = Math.round(maxInputBytes / (1024 * 1024));
    throw new Error(`Ukuran gambar maksimal ${maxMb} MB.`);
  }
}

/**
 * Validates and compresses an uploaded image into a compact Blob ready for
 * Supabase Storage upload. Uses `createImageBitmap` + `canvas.toBlob` (no large
 * base64 intermediate) so multi-megabyte phone photos process quickly.
 *
 * The resulting blob is progressively re-encoded (lower quality, then smaller
 * dimensions) until it fits `maxOutputBytes`.
 */
export async function compressImageFileToBlob(
  file: File,
  options: ImageCompressionOptions = {}
): Promise<CompressedImageResult> {
  const {
    maxWidth = 800,
    maxHeight = 800,
    quality = 0.82,
    preserveTransparency = false,
    maxInputBytes = 12 * 1024 * 1024,
    maxOutputBytes = 400 * 1024,
  } = options;

  validateImageFile(file, maxInputBytes);

  const fallbackMime = file.type || 'image/jpeg';
  if (file.type === 'image/svg+xml' || typeof document === 'undefined') {
    return {
      blob: file,
      width: 0,
      height: 0,
      mimeType: fallbackMime,
      passthrough: true,
    };
  }

  const { source, width: sourceWidth, height: sourceHeight, cleanup } =
    await loadDrawableSource(file);
  try {
    const outputMime = preserveTransparency ? 'image/png' : 'image/jpeg';
    let { width, height } = computeConstrainedDimensions(
      sourceWidth,
      sourceHeight,
      maxWidth,
      maxHeight
    );
    let currentQuality = quality;
    let bestBlob: Blob | null = null;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return {
          blob: file,
          width: sourceWidth,
          height: sourceHeight,
          mimeType: fallbackMime,
          passthrough: true,
        };
      }

      if (!preserveTransparency) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
      }
      ctx.drawImage(source, 0, 0, width, height);

      const blob = await canvasToBlob(canvas, outputMime, currentQuality);
      bestBlob = blob;
      if (blob.size <= maxOutputBytes) {
        return { blob, width, height, mimeType: outputMime, passthrough: false };
      }

      if (currentQuality > 0.5) {
        currentQuality = Math.max(0.5, currentQuality - 0.12);
      } else {
        width = Math.max(1, Math.round(width * 0.82));
        height = Math.max(1, Math.round(height * 0.82));
        currentQuality = 0.7;
      }
    }

    if (!bestBlob) throw new Error('Gagal mengompres gambar.');
    return {
      blob: bestBlob,
      width,
      height,
      mimeType: outputMime,
      passthrough: false,
    };
  } finally {
    cleanup();
  }
}

/**
 * Legacy helper kept for callers that need a data URL (small logos in settings).
 * New menu-photo uploads should use `compressImageFileToBlob` + Supabase Storage.
 */
export async function compressImageFileToDataUrl(
  file: File,
  options: ImageCompressionOptions = {}
): Promise<string> {
  const result = await compressImageFileToBlob(file, options);
  return blobToDataUrl(result.blob);
}
