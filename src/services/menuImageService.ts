import { getSupabaseClientConfig, supabase, withAppSessionHeader } from '../lib/supabase';
import { blobToDataUrl, compressImageFileToBlob } from '../utils/imageCompression';

export const MENU_IMAGE_BUCKET = 'menu-images';
export const MENU_IMAGE_MAX_INPUT_BYTES = 12 * 1024 * 1024;
const MENU_IMAGE_MAX_OUTPUT_BYTES = 380 * 1024;
const MENU_IMAGE_INLINE_MAX_OUTPUT_BYTES = 180 * 1024;
const UPLOAD_TIMEOUT_MS = 90_000;

export type MenuImageUploadStage =
  | 'validating'
  | 'compressing'
  | 'uploading'
  | 'finalizing'
  | 'done';

export interface MenuImageUploadProgress {
  stage: MenuImageUploadStage;
  percent: number;
  message: string;
}

export interface UploadMenuImageOptions {
  menuId?: string | null;
  onProgress?: (progress: MenuImageUploadProgress) => void;
  maxWidth?: number;
  maxHeight?: number;
}

export interface UploadMenuImageResult {
  /** Public Storage URL, or a compact data URL when Storage is unavailable. */
  url: string;
  storage: 'supabase' | 'inline';
  bytes: number;
  /** Non-fatal note shown to the user (e.g. bucket belum dibuat). */
  warning?: string;
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/**
 * Builds a collision-free object path inside the `menu-images` bucket.
 * Paths are namespaced per menu so future cleanup can target a single menu.
 */
export function buildMenuImageObjectPath(menuId?: string | null): string {
  const safeMenuId =
    String(menuId ?? 'new')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 40) || 'new';
  const unique =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${safeMenuId}/${unique}.jpg`;
}

export function buildPublicMenuImageUrl(baseUrl: string, objectPath: string): string {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  const cleanPath = objectPath.replace(/^\/+/, '');
  return `${cleanBase}/storage/v1/object/public/${MENU_IMAGE_BUCKET}/${cleanPath}`;
}

export function isMenuImageStorageUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  return url.includes(`/storage/v1/object/public/${MENU_IMAGE_BUCKET}/`);
}

function parseStorageError(xhr: XMLHttpRequest): string {
  let detail = '';
  try {
    const parsed = JSON.parse(xhr.responseText) as Record<string, unknown>;
    detail = String(parsed.message ?? parsed.error ?? '').trim();
  } catch {
    detail = (xhr.responseText || '').trim().slice(0, 200);
  }
  if (xhr.status === 404) {
    return 'Bucket foto menu belum tersedia di Supabase Storage.';
  }
  if (xhr.status === 401 || xhr.status === 403) {
    return detail || 'Sesi tidak berhak mengunggah foto (periksa kebijakan Storage).';
  }
  if (xhr.status === 413) {
    return 'Ukuran foto melebihi batas bucket.';
  }
  return detail || `Unggah foto gagal (HTTP ${xhr.status}).`;
}

function uploadBlobWithProgress(
  blob: Blob,
  objectPath: string,
  config: { url: string; anonKey: string },
  accessToken: string | null,
  onPercent: (percent: number) => void
): Promise<void> {
  const endpoint = `${config.url}/storage/v1/object/${MENU_IMAGE_BUCKET}/${objectPath}`;
  const headers = withAppSessionHeader({
    apikey: config.anonKey,
    authorization: `Bearer ${accessToken || config.anonKey}`,
    'content-type': blob.type || 'image/jpeg',
    'cache-control': 'public, max-age=31536000, immutable',
    'x-upsert': 'true',
  });

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint, true);
    headers.forEach((value, key) => xhr.setRequestHeader(key, value));
    xhr.timeout = UPLOAD_TIMEOUT_MS;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onPercent(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(parseStorageError(xhr)));
      }
    };
    xhr.onerror = () => reject(new Error('Koneksi ke penyimpanan foto terputus.'));
    xhr.ontimeout = () => reject(new Error('Unggah foto melebihi batas waktu.'));
    xhr.send(blob);
  });
}

function buildInlineWarning(reason: string): string {
  return `Foto disimpan sebagai data lokal (${reason}). Agar foto tampil di perangkat lain dan permanen, jalankan file supabase/menu_images_storage.sql di Supabase SQL Editor.`;
}

/**
 * Compresses a menu photo and uploads it to Supabase Storage, returning a short
 * public URL that can be stored in `menus.image_url` and synced to every device.
 *
 * When Storage is not configured/reachable, the photo falls back to a compact
 * inline data URL so the app keeps working (with a visible warning).
 */
export async function uploadMenuImage(
  file: File,
  options: UploadMenuImageOptions = {}
): Promise<UploadMenuImageResult> {
  const report = (stage: MenuImageUploadStage, percent: number, message: string) => {
    options.onProgress?.({ stage, percent: clampPercent(percent), message });
  };

  report('validating', 3, 'Memeriksa file foto…');
  if (!file.type.startsWith('image/')) {
    throw new Error('File yang diunggah harus berupa gambar (JPG, PNG, WEBP).');
  }
  if (file.size > MENU_IMAGE_MAX_INPUT_BYTES) {
    const maxMb = Math.round(MENU_IMAGE_MAX_INPUT_BYTES / (1024 * 1024));
    throw new Error(`Ukuran gambar maksimal ${maxMb} MB.`);
  }

  report('compressing', 8, 'Mengompres foto…');
  const compressed = await compressImageFileToBlob(file, {
    maxWidth: options.maxWidth ?? 800,
    maxHeight: options.maxHeight ?? 800,
    quality: 0.82,
    maxOutputBytes: MENU_IMAGE_MAX_OUTPUT_BYTES,
  });
  report('compressing', 35, 'Foto siap diunggah.');

  const config = getSupabaseClientConfig();
  const storageMimeAllowed = ['image/jpeg', 'image/png', 'image/webp'].includes(
    compressed.mimeType
  );

  if (config && supabase && storageMimeAllowed) {
    let accessToken: string | null = null;
    try {
      const { data } = await supabase.auth.getSession();
      accessToken = data.session?.access_token ?? null;
    } catch {
      accessToken = null;
    }

    const objectPath = buildMenuImageObjectPath(options.menuId);
    report('uploading', 38, 'Mengunggah foto ke cloud… 0%');

    try {
      await uploadBlobWithProgress(
        compressed.blob,
        objectPath,
        config,
        accessToken,
        (percent) => {
          report(
            'uploading',
            38 + Math.round(percent * 0.57),
            `Mengunggah foto ke cloud… ${percent}%`
          );
        }
      );
      report('finalizing', 98, 'Menyiapkan tautan foto…');
      const url = buildPublicMenuImageUrl(config.url, objectPath);
      report('done', 100, 'Foto berhasil diunggah.');
      return { url, storage: 'supabase', bytes: compressed.blob.size };
    } catch (uploadError) {
      const reason =
        uploadError instanceof Error ? uploadError.message : 'penyimpanan cloud tidak tersedia';
      report('compressing', 70, 'Cloud tidak tersedia, menyiapkan foto lokal…');

      const inline = await compressImageFileToBlob(
        new File([compressed.blob], 'menu-photo.jpg', { type: compressed.mimeType }),
        {
          maxWidth: 640,
          maxHeight: 640,
          quality: 0.7,
          maxOutputBytes: MENU_IMAGE_INLINE_MAX_OUTPUT_BYTES,
        }
      );
      const dataUrl = await blobToDataUrl(inline.blob);
      report('done', 100, 'Foto disimpan lokal.');
      return {
        url: dataUrl,
        storage: 'inline',
        bytes: inline.blob.size,
        warning: buildInlineWarning(reason),
      };
    }
  }

  const inline = await compressImageFileToBlob(
    new File([compressed.blob], 'menu-photo.jpg', { type: compressed.mimeType }),
    {
      maxWidth: 640,
      maxHeight: 640,
      quality: 0.7,
      maxOutputBytes: MENU_IMAGE_INLINE_MAX_OUTPUT_BYTES,
    }
  );
  const dataUrl = await blobToDataUrl(inline.blob);
  report('done', 100, 'Foto disimpan lokal.');
  const inlineReason = !config
    ? 'Supabase belum dikonfigurasi'
    : !supabase
      ? 'klien Supabase tidak tersedia'
      : 'format gambar ini belum didukung cloud (gunakan JPG/PNG/WEBP)';
  return {
    url: dataUrl,
    storage: 'inline',
    bytes: inline.blob.size,
    warning: buildInlineWarning(inlineReason),
  };
}
