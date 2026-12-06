export interface ImageCompressionOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  preserveTransparency?: boolean;
  maxInputBytes?: number;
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

function readFileAsDataUrl(file: File): Promise<string> {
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

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Format gambar tidak dapat diproses browser.'));
    img.src = src;
  });
}

/**
 * Validates and compresses an uploaded image file to a lightweight data URL suitable for
 * fast Supabase database updates and localStorage caching.
 */
export async function compressImageFileToDataUrl(
  file: File,
  options: ImageCompressionOptions = {}
): Promise<string> {
  const {
    maxWidth = 640,
    maxHeight = 640,
    quality = 0.82,
    preserveTransparency = false,
    maxInputBytes = 10 * 1024 * 1024,
  } = options;

  if (!file.type.startsWith('image/')) {
    throw new Error('File yang diunggah harus berupa gambar (JPG, PNG, WEBP).');
  }
  if (file.size > maxInputBytes) {
    const maxMb = Math.round(maxInputBytes / (1024 * 1024));
    throw new Error(`Ukuran gambar maksimal ${maxMb} MB.`);
  }

  const rawDataUrl = await readFileAsDataUrl(file);

  // Keep SVG as-is without rasterizing
  if (file.type === 'image/svg+xml' || typeof document === 'undefined') {
    return rawDataUrl;
  }

  try {
    const img = await loadImageElement(rawDataUrl);
    const { width, height } = computeConstrainedDimensions(
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      maxWidth,
      maxHeight
    );

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawDataUrl;

    if (!preserveTransparency) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(img, 0, 0, width, height);

    const outputMime = preserveTransparency ? 'image/png' : 'image/jpeg';
    const compressed = canvas.toDataURL(outputMime, quality);
    // Use whichever is smaller so tiny icons aren't inflated
    return compressed.length > 0 && compressed.length < rawDataUrl.length
      ? compressed
      : rawDataUrl;
  } catch {
    return rawDataUrl;
  }
}
