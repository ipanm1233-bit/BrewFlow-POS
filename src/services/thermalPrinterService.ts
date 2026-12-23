import type { CashierShiftRecord, OrderRecord, StoreSettings } from '../types';
import { formatShiftDuration, getCashReconciliationLabel } from '../utils/cashierShift';
import { formatDateTime, formatRupiah } from '../utils/format';

export const RAWBT_PLAYSTORE_URL =
  'https://play.google.com/store/apps/details?id=ru.a402d.rawbtprinter';
export const BLUEFY_APPSTORE_URL =
  'https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055';

// Common BLE GATT Service UUIDs across thermal receipt printers
// (Iware X58BT II / RPP02N, Epson, Star, Xprinter, Panda, Blueprint, Eppos, Rongta, ZJiang)
const BLE_PRINTER_SERVICE_UUIDS = [
  '000018f0-0000-1000-8000-00805f9b34fb', // Standard BLE Printer Service (0x18F0)
  '0000ffe0-0000-1000-8000-00805f9b34fb', // Iware / RPP02N / HM-10 / JDY Serial-over-BLE
  '0000ff00-0000-1000-8000-00805f9b34fb', // Xprinter / Rongta / ZJiang BLE
  '0000fee7-0000-1000-8000-00805f9b34fb', // Dual-mode BLE thermal printer chipset
  '0000ae30-0000-1000-8000-00805f9b34fb', // JieLi (JL) thermal printer chipset
  '0000af30-0000-1000-8000-00805f9b34fb', // JieLi (JL) variant service
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Microchip / ISSC Transparent UART
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Star / Epson / Bixolon BLE
  '00001101-0000-1000-8000-00805f9b34fb', // Serial Port Profile UUID fallback
];

const BLE_PRINTER_WRITE_CHAR_UUIDS = [
  '00002af1-0000-1000-8000-00805f9b34fb',
  '0000ffe1-0000-1000-8000-00805f9b34fb', // Iware / RPP02N Write Characteristic
  '0000ff02-0000-1000-8000-00805f9b34fb',
  '0000fec7-0000-1000-8000-00805f9b34fb',
  '0000ae01-0000-1000-8000-00805f9b34fb',
  '49535343-8841-43f4-a8d4-ecbe34729bb3',
  'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
];

// Standard Bluetooth SIG non-printer services that must be skipped during fallback discovery
const IGNORED_GATT_SERVICE_UUIDS = new Set([
  '00001800-0000-1000-8000-00805f9b34fb', // Generic Access (contains Device Name 0x2a00)
  '00001801-0000-1000-8000-00805f9b34fb', // Generic Attribute
  '0000180a-0000-1000-8000-00805f9b34fb', // Device Information
  '0000180f-0000-1000-8000-00805f9b34fb', // Battery Service
]);

interface BluetoothCharacteristicLike {
  uuid?: string;
  writeValue: (data: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  properties?: { write?: boolean; writeWithoutResponse?: boolean };
}

interface BluetoothGattServerLike {
  connected: boolean;
  connect: () => Promise<BluetoothGattServerLike>;
  getPrimaryServices: () => Promise<
    Array<{
      uuid: string;
      getCharacteristics: () => Promise<BluetoothCharacteristicLike[]>;
    }>
  >;
  disconnect: () => void;
}

interface BluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: BluetoothGattServerLike;
  addEventListener?: (type: string, listener: () => void) => void;
}

interface SerialPortLike {
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  writable?: WritableStream<Uint8Array>;
}

let activeBluetoothDevice: BluetoothDeviceLike | null = null;
let activeBluetoothChar: BluetoothCharacteristicLike | null = null;
let activeSerialPort: SerialPortLike | null = null;

export type MobilePlatform = 'android' | 'ios' | 'desktop';

export interface PrinterActionResult {
  ok: boolean;
  channel: StoreSettings['printerConnectionType'];
  message: string;
  deviceName?: string;
}

export interface ReceiptPrintExtras {
  cashReceived?: number;
  cashChange?: number;
  pointsEarned?: number;
  /** Optional pre-encoded ESC/POS GS v 0 monochrome raster bitmap bytes for the store logo */
  logoRasterBytes?: Uint8Array | null;
}

export function detectMobilePlatform(): MobilePlatform {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'android';
  if (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1)
  ) {
    return 'ios';
  }
  return 'desktop';
}

/**
 * Pure function: converts an RGBA pixel buffer into an ESC/POS GS v 0 monochrome raster bitmap.
 * Dark opaque pixels (luma < 165 & alpha >= 96) render as printed thermal dots.
 */
export function buildEscPosRasterBitmapBytes(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Uint8Array {
  const safeWidth = Math.max(1, Math.floor(width));
  const safeHeight = Math.max(1, Math.floor(height));
  const bytesPerRow = Math.ceil(safeWidth / 8);
  const xL = bytesPerRow & 0xff;
  const xH = (bytesPerRow >> 8) & 0xff;
  const yL = safeHeight & 0xff;
  const yH = (safeHeight >> 8) & 0xff;

  const output = new Uint8Array(8 + bytesPerRow * safeHeight);
  // GS v 0 m xL xH yL yH
  output[0] = 0x1d;
  output[1] = 0x76;
  output[2] = 0x30;
  output[3] = 0x00;
  output[4] = xL;
  output[5] = xH;
  output[6] = yL;
  output[7] = yH;

  let offset = 8;
  for (let y = 0; y < safeHeight; y++) {
    for (let bx = 0; bx < bytesPerRow; bx++) {
      let byteVal = 0;
      for (let bit = 0; bit < 8; bit++) {
        const x = bx * 8 + bit;
        if (x < safeWidth) {
          const idx = (y * safeWidth + x) * 4;
          const r = rgba[idx] ?? 255;
          const g = rgba[idx + 1] ?? 255;
          const b = rgba[idx + 2] ?? 255;
          const a = rgba[idx + 3] ?? 255;
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          if (a >= 96 && luma < 165) {
            byteVal |= 1 << (7 - bit);
          }
        }
      }
      output[offset++] = byteVal;
    }
  }
  return output;
}

async function rasterizeLogoUrlForEscPos(
  logoUrl: string,
  maxWidthPx: number
): Promise<Uint8Array | null> {
  if (typeof document === 'undefined' || !logoUrl) return null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal memuat gambar logo'));
      el.src = logoUrl;
    });
    const naturalW = img.naturalWidth || 120;
    const naturalH = img.naturalHeight || 120;
    const targetW = Math.min(maxWidthPx, Math.max(64, naturalW));
    const scale = targetW / naturalW;
    const targetH = Math.max(24, Math.min(180, Math.round(naturalH * scale)));
    const alignedW = Math.ceil(targetW / 8) * 8;

    const canvas = document.createElement('canvas');
    canvas.width = alignedW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, alignedW, targetH);
    const dx = Math.floor((alignedW - targetW) / 2);
    ctx.drawImage(img, dx, 0, targetW, targetH);
    const imageData = ctx.getImageData(0, 0, alignedW, targetH);
    return buildEscPosRasterBitmapBytes(imageData.data, alignedW, targetH);
  } catch {
    return null;
  }
}

async function waitForPrintAreaImages(printArea: HTMLElement): Promise<void> {
  const imgs = Array.from(printArea.querySelectorAll('img'));
  await Promise.all(
    imgs.map(async (img) => {
      if (img.complete && img.naturalWidth > 0) {
        try {
          if (typeof img.decode === 'function') await img.decode();
        } catch {
          // ignore decode error
        }
        return;
      }
      await new Promise<void>((resolve) => {
        const timeout = window.setTimeout(resolve, 1200);
        const done = () => {
          window.clearTimeout(timeout);
          resolve();
        };
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      });
    })
  );
}

function waitForNextFrame(): Promise<void> {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

/**
 * Menunggu target cetak `#brewflow-print-area` benar-benar ter-render di DOM
 * (mis. setelah auto-print dipicu bersamaan dengan `setCompletedResult`), lalu
 * menunggu gambar selesai dimuat dan dua frame layout sebelum `window.print()`.
 *
 * Tanpa ini, auto-print setelah pembayaran bisa memanggil `window.print()`
 * sebelum React selesai commit, sehingga dialog cetak hanya menampilkan halaman
 * kosong / tanpa daftar item.
 */
export async function waitForPrintAreaReady(timeoutMs = 2500): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let printArea = document.getElementById('brewflow-print-area');
  while (!printArea && Date.now() < deadline) {
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 30);
    });
    printArea = document.getElementById('brewflow-print-area');
  }
  if (!printArea) return false;
  await waitForPrintAreaImages(printArea);
  await waitForNextFrame();
  await waitForNextFrame();
  return true;
}

function padLine(left: string, right: string, width: number): string {
  const cleanLeft = left.replace(/\s+/g, ' ').trim();
  const cleanRight = right.trim();
  const maxLeft = Math.max(4, width - cleanRight.length - 1);
  const clippedLeft =
    cleanLeft.length > maxLeft ? `${cleanLeft.slice(0, maxLeft - 1)}…` : cleanLeft;
  const spaces = Math.max(1, width - clippedLeft.length - cleanRight.length);
  return `${clippedLeft}${' '.repeat(spaces)}${cleanRight}`;
}

/**
 * Pure function: encodes a BrewFlow POS order & custom store settings into a
 * universal ESC/POS binary command buffer compatible with 58mm & 80mm thermal printers.
 */
export function buildEscPosReceiptBytes(
  settings: StoreSettings,
  order: OrderRecord,
  extras: ReceiptPrintExtras = {}
): Uint8Array {
  const cols = settings.receiptPaperWidth === '80mm' ? 48 : 32;
  const divider = '-'.repeat(cols);
  const encoder = new TextEncoder();
  const chunks: number[] = [];

  const pushBytes = (...bytes: number[]) => {
    for (const b of bytes) chunks.push(b);
  };
  const pushTextLine = (line: string) => {
    const encoded = encoder.encode(`${line}\n`);
    for (const b of encoded) chunks.push(b);
  };

  // ESC @ : Initialize printer
  pushBytes(0x1b, 0x40);

  // Header (Center aligned)
  pushBytes(0x1b, 0x61, 0x01); // ESC a 1 (center)
  if (settings.receiptShowLogo && extras.logoRasterBytes && extras.logoRasterBytes.length > 8) {
    for (const b of extras.logoRasterBytes) chunks.push(b);
    pushTextLine('');
  }
  pushBytes(0x1b, 0x45, 0x01); // ESC E 1 (bold on)
  pushTextLine(settings.shopName.toUpperCase());
  pushBytes(0x1b, 0x45, 0x00); // bold off
  if (settings.address) pushTextLine(settings.address);
  if (settings.phone) pushTextLine(`Telp: ${settings.phone}`);
  if (settings.receiptHeaderText.trim()) pushTextLine(settings.receiptHeaderText.trim());
  pushTextLine(divider);

  // Order metadata (Left aligned)
  pushBytes(0x1b, 0x61, 0x00); // ESC a 0 (left)
  pushTextLine(padLine('No. Order', order.order_number, cols));
  pushTextLine(padLine('Waktu', formatDateTime(order.created_at), cols));
  if (settings.receiptShowCashierAndTable) {
    pushTextLine(padLine('Kasir', order.cashier_name, cols));
    pushTextLine(padLine('Tipe', order.table_number, cols));
  }
  if (settings.receiptShowMemberInfo && order.customer_name) {
    pushTextLine(padLine('Member', order.customer_name, cols));
  }
  pushTextLine(divider);

  // Itemized list
  for (const item of order.items) {
    pushTextLine(padLine(item.menu_name, formatRupiah(item.subtotal), cols));
    pushTextLine(`  ${item.quantity} x ${formatRupiah(item.unit_price)}`);
    if (item.notes) {
      pushTextLine(`  Catatan: ${item.notes}`);
    }
  }
  if (order.notes) {
    pushTextLine(`Note: ${order.notes}`);
  }
  pushTextLine(divider);

  // Totals
  pushTextLine(padLine('Subtotal', formatRupiah(order.subtotal), cols));
  if (order.discount_amount > 0) {
    pushTextLine(padLine('Diskon Member', `-${formatRupiah(order.discount_amount)}`, cols));
  }
  if ((order.voucher_discount_amount ?? 0) > 0) {
    const voucherLabel = order.voucher_code ? `Voucher (${order.voucher_code})` : 'Voucher';
    pushTextLine(
      padLine(voucherLabel, `-${formatRupiah(order.voucher_discount_amount ?? 0)}`, cols)
    );
  }
  if (settings.taxEnabled) {
    const label = `${settings.taxLabel || 'Pajak'} (${settings.taxPercent}%)`;
    pushTextLine(padLine(label, formatRupiah(order.tax_amount), cols));
  }
  pushTextLine(divider);

  pushBytes(0x1b, 0x45, 0x01); // bold on
  pushTextLine(padLine('TOTAL', formatRupiah(order.total_amount), cols));
  pushBytes(0x1b, 0x45, 0x00); // bold off

  const payLabel =
    order.payment_method === 'qris'
      ? 'QRIS'
      : order.payment_method === 'debit'
        ? 'Debit'
        : 'Tunai';
  const received =
    order.payment_method === 'cash' && extras.cashReceived !== undefined
      ? extras.cashReceived
      : order.total_amount;
  pushTextLine(padLine(`Bayar (${payLabel})`, formatRupiah(received), cols));

  if (order.payment_method === 'cash' && extras.cashChange && extras.cashChange > 0) {
    pushTextLine(padLine('Kembalian', formatRupiah(extras.cashChange), cols));
  }
  if (settings.receiptShowMemberInfo && extras.pointsEarned && extras.pointsEarned > 0) {
    pushTextLine(padLine('Poin Member', `+${extras.pointsEarned} pts`, cols));
  }
  pushTextLine(divider);

  // Footer (Center aligned)
  pushBytes(0x1b, 0x61, 0x01);
  if (settings.receiptShowCustomerService && settings.customerServiceContact.trim()) {
    pushTextLine(`CS: ${settings.customerServiceContact.trim()}`);
  }
  if (settings.receiptFooterText.trim()) {
    pushTextLine(settings.receiptFooterText.trim());
  }
  pushTextLine('');
  pushTextLine('');

  // Optional Cash Drawer Kick Pulse: ESC p 0 25 250
  if (settings.printerOpenCashDrawer) {
    pushBytes(0x1b, 0x70, 0x00, 0x19, 0xfa);
  }

  // Optional Auto-Cut: GS V 66 3
  if (settings.printerAutoCut) {
    pushBytes(0x1d, 0x56, 0x42, 0x03);
  }

  return new Uint8Array(chunks);
}

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export function isRunningInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function formatHardwareConnectionError(
  err: unknown,
  channel: 'bluetooth' | 'usb_serial'
): string {
  const raw = err instanceof Error ? err.message : '';
  const name = err instanceof Error ? err.name : '';
  const channelLabel = channel === 'bluetooth' ? 'Web Bluetooth' : 'Web Serial (USB)';
  const platform = detectMobilePlatform();

  if (name === 'NotFoundError') {
    if (channel === 'bluetooth' && platform === 'android') {
      return 'Perangkat Bluetooth tidak dipilih atau belum muncul. Pastikan: (1) Printer seri BLE (mis. Iware X58BT II), (2) Izin "Perangkat di sekitar" & "Lokasi" aktif untuk Chrome, (3) Printer tidak sedang tersambung ke HP lain. Untuk Iware X58BT standar (Bluetooth Classic), gunakan mode "Bluetooth Android (RawBT)".';
    }
    return channel === 'bluetooth'
      ? 'Pencarian perangkat Bluetooth dibatalkan atau tidak ada printer BLE yang terdeteksi.'
      : 'Pemilihan port USB/Serial dibatalkan oleh pengguna.';
  }

  if (
    name === 'SecurityError' ||
    /permissions policy|disallowed by permissions policy|failed to execute/i.test(raw)
  ) {
    return `Akses ${channelLabel} diblokir oleh kebijakan keamanan browser (Permissions-Policy) karena aplikasi dibuka di dalam iframe. Buka URL aplikasi langsung di tab penuh HTTPS, atau gunakan mode "Bluetooth Android (RawBT)" / "Browser / Driver OS".`;
  }

  if (/bluetooth adapter not available|disabled/i.test(raw)) {
    return 'Bluetooth pada perangkat mati atau izin Bluetooth browser belum diberikan. Aktifkan Bluetooth dan izin Lokasi/Perangkat di Sekitar pada pengaturan HP.';
  }

  return raw || `Gagal menghubungkan printer melalui ${channelLabel}.`;
}

export function getActiveHardwareStatus(): {
  bluetoothConnected: boolean;
  bluetoothName: string | null;
  serialConnected: boolean;
} {
  return {
    bluetoothConnected: Boolean(activeBluetoothDevice?.gatt?.connected && activeBluetoothChar),
    bluetoothName: activeBluetoothDevice?.name ?? null,
    serialConnected: Boolean(activeSerialPort),
  };
}

async function resolveWritableCharacteristic(
  server: BluetoothGattServerLike
): Promise<BluetoothCharacteristicLike | null> {
  const services = await server.getPrimaryServices();
  let preferredChar: BluetoothCharacteristicLike | null = null;
  let fallbackChar: BluetoothCharacteristicLike | null = null;

  for (const service of services) {
    const serviceUuid = (service.uuid || '').toLowerCase();
    if (IGNORED_GATT_SERVICE_UUIDS.has(serviceUuid)) continue;

    let chars: BluetoothCharacteristicLike[] = [];
    try {
      chars = await service.getCharacteristics();
    } catch {
      continue;
    }

    for (const ch of chars) {
      const charUuid = (ch.uuid || '').toLowerCase();
      const canWrite = Boolean(ch.properties?.writeWithoutResponse || ch.properties?.write);
      if (!canWrite) continue;

      if (BLE_PRINTER_WRITE_CHAR_UUIDS.includes(charUuid)) {
        preferredChar = ch;
        break;
      }
      if (!fallbackChar) {
        fallbackChar = ch;
      }
    }
    if (preferredChar) break;
  }

  return preferredChar ?? fallbackChar;
}

/**
 * Initiates Web Bluetooth discovery & GATT pairing for BLE ESC/POS thermal printers.
 */
export async function connectBluetoothThermalPrinter(): Promise<PrinterActionResult> {
  const platform = detectMobilePlatform();

  if (!isWebBluetoothSupported()) {
    if (platform === 'ios') {
      return {
        ok: false,
        channel: 'bluetooth',
        message:
          'Safari & Chrome di iPhone tidak mendukung Web Bluetooth secara bawaan. Buka URL aplikasi POS ini menggunakan aplikasi browser "Bluefy – Web BLE Browser" dari App Store (khusus printer BLE seperti Iware X58BT II), atau gunakan mode "Browser / Driver OS".',
      };
    }
    if (platform === 'android') {
      return {
        ok: false,
        channel: 'bluetooth',
        message:
          'Browser Android ini tidak mendukung Web Bluetooth. Gunakan Google Chrome terbaru (HTTPS), atau pilih mode "Bluetooth Android (RawBT)" yang mendukung penuh printer Iware X58BT (RPP02N).',
      };
    }
    return {
      ok: false,
      channel: 'bluetooth',
      message:
        'Browser ini belum mendukung Web Bluetooth API. Gunakan Chrome/Edge desktop atau Android untuk pairing langsung Bluetooth thermal printer.',
    };
  }

  try {
    const nav = navigator as Navigator & {
      bluetooth: {
        requestDevice: (opts: Record<string, unknown>) => Promise<BluetoothDeviceLike>;
      };
    };

    const device = await nav.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: BLE_PRINTER_SERVICE_UUIDS,
    });

    if (!device.gatt) {
      return {
        ok: false,
        channel: 'bluetooth',
        message: 'Perangkat tidak mengekspos GATT service untuk printer thermal BLE.',
      };
    }

    const server = await device.gatt.connect();
    const writableChar = await resolveWritableCharacteristic(server);

    if (!writableChar) {
      device.gatt.disconnect();
      return {
        ok: false,
        channel: 'bluetooth',
        message: `Perangkat "${device.name || 'Bluetooth'}" terhubung namun tidak memiliki karakteristik cetak ESC/POS BLE. Jika menggunakan Android dengan Iware X58BT, gunakan mode "Bluetooth Android (RawBT)".`,
      };
    }

    if (typeof device.addEventListener === 'function') {
      device.addEventListener('gattserverdisconnected', () => {
        activeBluetoothChar = null;
      });
    }

    activeBluetoothDevice = device;
    activeBluetoothChar = writableChar;

    return {
      ok: true,
      channel: 'bluetooth',
      deviceName: device.name || 'Bluetooth Thermal Printer',
      message: `Printer Bluetooth "${device.name || 'Thermal Printer'}" berhasil terhubung dan siap mencetak.`,
    };
  } catch (err) {
    return {
      ok: false,
      channel: 'bluetooth',
      message: formatHardwareConnectionError(err, 'bluetooth'),
    };
  }
}

export function disconnectBluetoothThermalPrinter(): void {
  if (activeBluetoothDevice?.gatt?.connected) {
    activeBluetoothDevice.gatt.disconnect();
  }
  activeBluetoothDevice = null;
  activeBluetoothChar = null;
}

/**
 * Initiates Web Serial connection for USB/Serial ESC/POS thermal printers.
 */
export async function connectSerialThermalPrinter(baudRate = 9600): Promise<PrinterActionResult> {
  if (!isWebSerialSupported()) {
    return {
      ok: false,
      channel: 'usb_serial',
      message:
        'Web Serial API tidak tersedia di browser HP/perangkat ini. Gunakan Chrome/Edge desktop atau mode mobile Bluetooth/RawBT.',
    };
  }

  try {
    const nav = navigator as Navigator & {
      serial: { requestPort: () => Promise<SerialPortLike> };
    };
    const port = await nav.serial.requestPort();
    await port.open({ baudRate });
    activeSerialPort = port;
    return {
      ok: true,
      channel: 'usb_serial',
      deviceName: `USB/Serial (${baudRate} bps)`,
      message: `Printer USB/Serial terhubung pada ${baudRate} bps.`,
    };
  } catch (err) {
    return {
      ok: false,
      channel: 'usb_serial',
      message: formatHardwareConnectionError(err, 'usb_serial'),
    };
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const sub = bytes.subarray(i, i + step);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function concatEscPosCopies(bytes: Uint8Array, copies: number): Uint8Array {
  const safeCopies = Math.max(1, Math.min(3, copies));
  if (safeCopies === 1) return bytes;
  const merged = new Uint8Array(bytes.length * safeCopies);
  for (let i = 0; i < safeCopies; i++) {
    merged.set(bytes, i * bytes.length);
  }
  return merged;
}

/**
 * Sends ESC/POS binary bytes to RawBT Print Service on Android via URI scheme.
 * Supports Bluetooth Classic (SPP) & BLE printers such as Iware X58BT (RPP02N).
 */
export function sendBytesOverRawBT(bytes: Uint8Array, copies = 1): void {
  if (typeof window === 'undefined') {
    throw new Error('RawBT hanya dapat dijalankan di browser perangkat Android.');
  }
  const mergedBytes = concatEscPosCopies(bytes, copies);
  const base64 = uint8ToBase64(mergedBytes);
  window.location.href = `rawbt:base64,${base64}`;
}

async function sendBytesOverBluetooth(bytes: Uint8Array): Promise<void> {
  // Auto-reconnect if mobile BLE printer went to sleep after initial pairing
  if (activeBluetoothDevice?.gatt && !activeBluetoothDevice.gatt.connected) {
    const server = await activeBluetoothDevice.gatt.connect();
    activeBluetoothChar = await resolveWritableCharacteristic(server);
  }

  if (!activeBluetoothChar) {
    throw new Error(
      'Printer Bluetooth belum terhubung. Hubungkan dulu lewat tombol Printer di Top Bar.'
    );
  }

  // 100-byte chunk + 15ms pause prevents RX buffer overflow on budget mobile BLE chipsets (e.g. RPP02N)
  const chunkSize = 100;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.slice(offset, offset + chunkSize);
    if (
      activeBluetoothChar.writeValueWithoutResponse &&
      activeBluetoothChar.properties?.writeWithoutResponse
    ) {
      await activeBluetoothChar.writeValueWithoutResponse(slice);
    } else {
      await activeBluetoothChar.writeValue(slice);
    }
    if (offset + chunkSize < bytes.length) {
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  }
}

async function sendBytesOverSerial(bytes: Uint8Array): Promise<void> {
  if (!activeSerialPort?.writable) {
    throw new Error('Port USB/Serial belum terhubung. Hubungkan dulu lewat tombol Printer di Top Bar.');
  }
  const writer = activeSerialPort.writable.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

async function sendBytesOverNetwork(settings: StoreSettings, bytes: Uint8Array): Promise<void> {
  const endpoint = settings.printerNetworkBridgeUrl.trim();
  if (!endpoint) {
    throw new Error(
      'URL Print Bridge / Gateway LAN belum diisi (contoh: http://192.168.1.50:8765/print).'
    );
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      host: settings.printerNetworkIp,
      port: settings.printerNetworkPort,
      paperWidth: settings.receiptPaperWidth,
      escposBase64: uint8ToBase64(bytes),
    }),
  });
  if (!res.ok) {
    throw new Error(`Print Bridge merespons HTTP ${res.status}. Periksa IP/port printer LAN.`);
  }
}

/**
 * Unified receipt printing entry point used across POS PaymentModal, OrdersPage, and SettingsPage.
 * Routes automatically to Bluetooth BLE, Android RawBT, WiFi/LAN Network Bridge, USB Serial, or OS Browser Print.
 */
export async function printOrderReceipt(
  settings: StoreSettings,
  order: OrderRecord,
  extras: ReceiptPrintExtras = {}
): Promise<PrinterActionResult> {
  const copies = Math.max(1, Math.min(3, settings.printerCopies || 1));

  if (settings.printerConnectionType === 'browser') {
    const ready = await waitForPrintAreaReady();
    if (!ready) {
      return {
        ok: false,
        channel: 'browser',
        message:
          'Area cetak struk belum siap di layar. Tutup lalu buka lagi pratinjau struk, kemudian tekan Cetak Struk.',
      };
    }
    window.print();
    return {
      ok: true,
      channel: 'browser',
      message: 'Dialog cetak browser / driver thermal OS dibuka.',
    };
  }

  let logoRasterBytes = extras.logoRasterBytes ?? null;
  if (!logoRasterBytes && settings.receiptShowLogo && settings.shopLogoUrl) {
    const maxPx = settings.receiptPaperWidth === '80mm' ? 240 : 168;
    logoRasterBytes = await rasterizeLogoUrlForEscPos(settings.shopLogoUrl, maxPx);
  }

  const escposBytes = buildEscPosReceiptBytes(settings, order, {
    ...extras,
    logoRasterBytes,
  });

  try {
    if (settings.printerConnectionType === 'rawbt') {
      sendBytesOverRawBT(escposBytes, copies);
      return {
        ok: true,
        channel: 'rawbt',
        message: `Struk ${order.order_number} (${copies}x, ${escposBytes.length} byte ESC/POS) dikirim ke aplikasi RawBT Android.`,
      };
    }

    for (let c = 0; c < copies; c++) {
      if (settings.printerConnectionType === 'bluetooth') {
        await sendBytesOverBluetooth(escposBytes);
      } else if (settings.printerConnectionType === 'usb_serial') {
        await sendBytesOverSerial(escposBytes);
      } else if (settings.printerConnectionType === 'network') {
        await sendBytesOverNetwork(settings, escposBytes);
      }
    }

    return {
      ok: true,
      channel: settings.printerConnectionType,
      message: `Struk ${order.order_number} berhasil dikirim (${copies}x, ${escposBytes.length} byte ESC/POS) melalui ${
        settings.printerConnectionType === 'bluetooth'
          ? `Bluetooth (${settings.printerDeviceName || 'Thermal Printer'})`
          : settings.printerConnectionType === 'network'
            ? `Jaringan LAN/WiFi (${settings.printerNetworkIp}:${settings.printerNetworkPort})`
            : `USB/Serial (${settings.printerBaudRate} bps)`
      }.`,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Gagal mengirim data ke printer thermal.';
    return {
      ok: false,
      channel: settings.printerConnectionType,
      message: `${detail} Anda tetap dapat menggunakan Cetak Driver Browser sebagai cadangan.`,
    };
  }
}

/**
 * Pure function: encodes a closed CashierShiftRecord (with daily financial summary & Tunai
 * cash reconciliation) into universal ESC/POS binary commands for 58mm & 80mm thermal printers.
 */
export function buildEscPosShiftReportBytes(
  settings: StoreSettings,
  shift: CashierShiftRecord,
  logoRasterBytes?: Uint8Array | null
): Uint8Array {
  const cols = settings.receiptPaperWidth === '80mm' ? 48 : 32;
  const divider = '-'.repeat(cols);
  const doubleDivider = '='.repeat(cols);
  const encoder = new TextEncoder();
  const chunks: number[] = [];

  const pushBytes = (...bytes: number[]) => {
    for (const b of bytes) chunks.push(b);
  };
  const pushTextLine = (line: string) => {
    const encoded = encoder.encode(`${line}\n`);
    for (const b of encoded) chunks.push(b);
  };

  const snap = shift.summary;

  // Initialize printer
  pushBytes(0x1b, 0x40);
  // Header centered
  pushBytes(0x1b, 0x61, 0x01);
  if (settings.receiptShowLogo && logoRasterBytes && logoRasterBytes.length > 8) {
    for (const b of logoRasterBytes) chunks.push(b);
    pushTextLine('');
  }
  pushBytes(0x1b, 0x45, 0x01);
  pushTextLine(settings.shopName.toUpperCase());
  pushTextLine('LAPORAN TUTUP SHIFT');
  pushBytes(0x1b, 0x45, 0x00);
  if (settings.address) pushTextLine(settings.address);
  pushTextLine(doubleDivider);

  // Shift Metadata (Left aligned)
  pushBytes(0x1b, 0x61, 0x00);
  pushTextLine(padLine('No. Shift', shift.shift_number, cols));
  pushTextLine(padLine('Kasir', shift.cashier_name, cols));
  pushTextLine(padLine('Label', shift.shift_label, cols));
  pushTextLine(padLine('Mulai', formatDateTime(shift.started_at), cols));
  pushTextLine(padLine('Selesai', formatDateTime(shift.ended_at ?? new Date().toISOString()), cols));
  pushTextLine(padLine('Durasi', formatShiftDuration(shift.started_at, shift.ended_at), cols));
  pushTextLine(divider);

  // Shift Sales Breakdown
  pushBytes(0x1b, 0x45, 0x01);
  pushTextLine('PENJUALAN SHIFT INI');
  pushBytes(0x1b, 0x45, 0x00);
  pushTextLine(padLine('Total Order', `${snap?.shiftOrderCount ?? 0} trx`, cols));
  pushTextLine(padLine('Item Terjual', `${snap?.shiftItemsSold ?? 0} item`, cols));
  if ((snap?.shiftCancelledCount ?? 0) > 0) {
    pushTextLine(padLine('Order Dibatalkan', `${snap?.shiftCancelledCount ?? 0} trx`, cols));
  }
  pushTextLine(padLine('Subtotal Kotor', formatRupiah(snap?.shiftGrossSubtotal ?? 0), cols));
  if ((snap?.shiftTotalDiscount ?? 0) > 0) {
    pushTextLine(padLine('Total Diskon', `-${formatRupiah(snap?.shiftTotalDiscount ?? 0)}`, cols));
  }
  if ((snap?.shiftTotalTax ?? 0) > 0) {
    pushTextLine(padLine('Total Pajak', formatRupiah(snap?.shiftTotalTax ?? 0), cols));
  }
  pushBytes(0x1b, 0x45, 0x01);
  pushTextLine(padLine('TOTAL SHIFT', formatRupiah(snap?.shiftTotalSales ?? 0), cols));
  pushBytes(0x1b, 0x45, 0x00);
  pushTextLine(divider);

  // Payment method breakdown
  pushBytes(0x1b, 0x45, 0x01);
  pushTextLine('METODE PEMBAYARAN SHIFT');
  pushBytes(0x1b, 0x45, 0x00);
  pushTextLine(
    padLine(`Tunai (${snap?.shiftCashOrderCount ?? 0})`, formatRupiah(snap?.shiftCashSales ?? 0), cols)
  );
  pushTextLine(
    padLine(`QRIS (${snap?.shiftQrisOrderCount ?? 0})`, formatRupiah(snap?.shiftQrisSales ?? 0), cols)
  );
  pushTextLine(
    padLine(`Debit (${snap?.shiftDebitOrderCount ?? 0})`, formatRupiah(snap?.shiftDebitSales ?? 0), cols)
  );
  pushTextLine(divider);

  // Cash Reconciliation
  pushBytes(0x1b, 0x45, 0x01);
  pushTextLine('REKONSILIASI KAS TUNAI');
  pushBytes(0x1b, 0x45, 0x00);
  pushTextLine(padLine('Modal Kas Awal', formatRupiah(shift.opening_cash), cols));
  pushTextLine(padLine('Tunai Sistem', formatRupiah(snap?.shiftCashSales ?? 0), cols));
  if ((snap?.shiftCashNonSalesIncome ?? 0) > 0) {
    pushTextLine(
      padLine('Pemasukan Tunai', `+${formatRupiah(snap?.shiftCashNonSalesIncome ?? 0)}`, cols)
    );
  }
  if ((snap?.shiftCashExpenses ?? 0) > 0) {
    pushTextLine(
      padLine('Pengeluaran Tunai', `-${formatRupiah(snap?.shiftCashExpenses ?? 0)}`, cols)
    );
  }
  pushTextLine(padLine('Seharusnya', formatRupiah(shift.expected_cash_total), cols));
  if (shift.counted_cash_total !== undefined) {
    pushTextLine(padLine('Hitung Fisik', formatRupiah(shift.counted_cash_total), cols));
  }
  pushBytes(0x1b, 0x45, 0x01);
  pushTextLine(
    padLine(
      'Selisih Kas',
      getCashReconciliationLabel(shift.cash_reconciliation_status, shift.cash_discrepancy),
      cols
    )
  );
  pushBytes(0x1b, 0x45, 0x00);
  pushTextLine(divider);

  // Daily Financial Report
  pushBytes(0x1b, 0x45, 0x01);
  pushTextLine(`LAPORAN KEUANGAN HARIAN`);
  pushBytes(0x1b, 0x45, 0x00);
  if (snap?.dailyDateKey) {
    pushTextLine(padLine('Tanggal', snap.dailyDateKey, cols));
  }
  pushTextLine(
    padLine(`Penjualan (${snap?.dailyOrderCount ?? 0})`, formatRupiah(snap?.dailyTotalSales ?? 0), cols)
  );
  pushTextLine(padLine('  - Tunai Hari Ini', formatRupiah(snap?.dailyCashSales ?? 0), cols));
  pushTextLine(padLine('  - QRIS Hari Ini', formatRupiah(snap?.dailyQrisSales ?? 0), cols));
  pushTextLine(padLine('  - Debit Hari Ini', formatRupiah(snap?.dailyDebitSales ?? 0), cols));
  pushTextLine(padLine('Pemasukan Lain', formatRupiah(snap?.dailyNonSalesIncome ?? 0), cols));
  pushTextLine(padLine('Pengeluaran Hari Ini', `-${formatRupiah(snap?.dailyTotalExpenses ?? 0)}`, cols));
  pushBytes(0x1b, 0x45, 0x01);
  pushTextLine(padLine('ARUS KAS BERSIH', formatRupiah(snap?.dailyNetCashFlow ?? 0), cols));
  pushBytes(0x1b, 0x45, 0x00);

  if (shift.notes?.trim()) {
    pushTextLine(divider);
    pushTextLine(`Catatan: ${shift.notes.trim()}`);
  }

  pushTextLine(doubleDivider);
  pushBytes(0x1b, 0x61, 0x01);
  pushTextLine('Dicetak otomatis oleh sistem');
  pushTextLine('');
  pushTextLine('Kasir          Owner/Manager');
  pushTextLine('');
  pushTextLine('(_________)    (_________)');
  pushTextLine('');
  pushTextLine('');
  pushTextLine('');

  if (settings.printerAutoCut) {
    pushBytes(0x1d, 0x56, 0x41, 0x10);
  }

  return new Uint8Array(chunks);
}

/**
 * Unified shift report receipt printing entry point.
 * Routes automatically to Bluetooth BLE, Android RawBT, WiFi/LAN Network Bridge, USB Serial, or OS Browser Print.
 */
export async function printShiftReportReceipt(
  settings: StoreSettings,
  shift: CashierShiftRecord
): Promise<PrinterActionResult> {
  if (settings.printerConnectionType === 'browser') {
    const ready = await waitForPrintAreaReady();
    if (!ready) {
      return {
        ok: false,
        channel: 'browser',
        message:
          'Area cetak laporan shift belum siap di layar. Tutup lalu buka lagi laporan shift, kemudian tekan Cetak.',
      };
    }
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
    return {
      ok: true,
      channel: 'browser',
      message: `Struk laporan shift ${shift.shift_number} dikirim ke dialog cetak browser / driver thermal OS.`,
    };
  }

  let logoRasterBytes: Uint8Array | null = null;
  if (settings.receiptShowLogo && settings.shopLogoUrl) {
    const maxPx = settings.receiptPaperWidth === '80mm' ? 240 : 168;
    logoRasterBytes = await rasterizeLogoUrlForEscPos(settings.shopLogoUrl, maxPx);
  }

  const escposBytes = buildEscPosShiftReportBytes(settings, shift, logoRasterBytes);

  try {
    if (settings.printerConnectionType === 'rawbt') {
      sendBytesOverRawBT(escposBytes, 1);
      return {
        ok: true,
        channel: 'rawbt',
        message: `Struk laporan shift ${shift.shift_number} (${escposBytes.length} byte ESC/POS) dikirim ke RawBT Android.`,
      };
    }

    if (settings.printerConnectionType === 'bluetooth') {
      await sendBytesOverBluetooth(escposBytes);
    } else if (settings.printerConnectionType === 'usb_serial') {
      await sendBytesOverSerial(escposBytes);
    } else if (settings.printerConnectionType === 'network') {
      await sendBytesOverNetwork(settings, escposBytes);
    }

    return {
      ok: true,
      channel: settings.printerConnectionType,
      message: `Struk laporan shift ${shift.shift_number} berhasil dicetak (${escposBytes.length} byte ESC/POS).`,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Gagal mengirim laporan shift ke printer thermal.';
    return {
      ok: false,
      channel: settings.printerConnectionType,
      message: `${detail} Gunakan tombol Cetak Driver Browser di bawah sebagai cadangan.`,
    };
  }
}