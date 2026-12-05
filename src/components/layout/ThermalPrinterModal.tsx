import React, { useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  ExternalLink,
  Info,
  Monitor,
  Printer,
  Smartphone,
  Usb,
  Wifi,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import {
  BLUEFY_APPSTORE_URL,
  RAWBT_PLAYSTORE_URL,
  connectBluetoothThermalPrinter,
  connectSerialThermalPrinter,
  detectMobilePlatform,
  disconnectBluetoothThermalPrinter,
  getActiveHardwareStatus,
  isRunningInIframe,
  isWebBluetoothSupported,
  isWebSerialSupported,
  printOrderReceipt,
} from '../../services/thermalPrinterService';
import type { OrderRecord, StoreSettings, ThermalPrinterConnectionType } from '../../types';
import { PrintableReceipt } from '../common/PrintableReceipt';
import { ModalPortal } from '../common/ModalPortal';
import { SearchableSelect } from '../common/SearchableSelect';

interface ThermalPrinterModalProps {
  onClose: () => void;
}

export function ThermalPrinterModal({ onClose }: ThermalPrinterModalProps) {
  const { user, authMode } = useAuth();
  const { settings, updateSettings } = useStore();
  const mobilePlatform = detectMobilePlatform();

  const [printerConnectionType, setPrinterConnectionType] =
    useState<ThermalPrinterConnectionType>(settings.printerConnectionType ?? 'browser');
  const [printerDeviceName, setPrinterDeviceName] = useState(settings.printerDeviceName ?? '');
  const [printerNetworkIp, setPrinterNetworkIp] = useState(
    settings.printerNetworkIp ?? '192.168.1.100'
  );
  const [printerNetworkPort, setPrinterNetworkPort] = useState(
    String(settings.printerNetworkPort ?? 9100)
  );
  const [printerNetworkBridgeUrl, setPrinterNetworkBridgeUrl] = useState(
    settings.printerNetworkBridgeUrl ?? 'http://localhost:8765/print'
  );
  const [printerBaudRate, setPrinterBaudRate] = useState(String(settings.printerBaudRate ?? 9600));
  const [receiptPaperWidth, setReceiptPaperWidth] = useState<'58mm' | '80mm'>(
    settings.receiptPaperWidth ?? '58mm'
  );
  const [printerAutoCut, setPrinterAutoCut] = useState(Boolean(settings.printerAutoCut));
  const [printerOpenCashDrawer, setPrinterOpenCashDrawer] = useState(
    Boolean(settings.printerOpenCashDrawer)
  );
  const [printerAutoPrintAfterPayment, setPrinterAutoPrintAfterPayment] = useState(
    Boolean(settings.printerAutoPrintAfterPayment)
  );
  const [printerCopies, setPrinterCopies] = useState(String(settings.printerCopies ?? 1));
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingPrint, setTestingPrint] = useState(false);
  const [hwTick, setHwTick] = useState(0);

  void hwTick;
  const hwStatus = getActiveHardwareStatus();
  const parsedPort = Math.max(1, Math.min(65535, Number(printerNetworkPort) || 9100));
  const parsedBaud = Number(printerBaudRate) || 9600;
  const parsedCopies = Math.max(1, Math.min(3, Number(printerCopies) || 1));

  const draftSettings: StoreSettings = {
    ...settings,
    receiptPaperWidth,
    printerConnectionType,
    printerDeviceName: printerDeviceName.trim(),
    printerNetworkIp: printerNetworkIp.trim() || '192.168.1.100',
    printerNetworkPort: parsedPort,
    printerNetworkBridgeUrl: printerNetworkBridgeUrl.trim(),
    printerBaudRate: parsedBaud,
    printerAutoCut,
    printerOpenCashDrawer,
    printerAutoPrintAfterPayment,
    printerCopies: parsedCopies,
  };

  const sampleSubtotal = 56000;
  const sampleTax = settings.taxEnabled
    ? Math.round(sampleSubtotal * ((settings.taxPercent || 0) / 100))
    : 0;
  const sampleTotal = sampleSubtotal + sampleTax;

  const sampleTestOrder: OrderRecord = {
    id: 'printer-test-order',
    order_number: 'TEST-PRINTER-001',
    cashier_id: user?.id ?? 'cashier',
    cashier_name: user?.full_name ?? 'Kasir BrewFlow',
    customer_id: null,
    customer_name: null,
    order_type: 'takeaway',
    table_number: 'Takeaway',
    subtotal: sampleSubtotal,
    discount_amount: 0,
    tax_amount: sampleTax,
    total_amount: sampleTotal,
    payment_method: 'cash',
    status: 'completed',
    notes: 'Test koneksi printer thermal',
    items: [
      {
        id: 'test-item-1',
        menu_id: 'menu-1',
        menu_name: 'Es Kopi Susu Gula Aren',
        quantity: 2,
        unit_price: 28000,
        subtotal: 56000,
      },
    ],
    created_at: new Date().toISOString(),
  };

  const handleConnectBluetooth = async () => {
    const res = await connectBluetoothThermalPrinter();
    if (res.ok && res.deviceName) {
      setPrinterDeviceName(res.deviceName);
    }
    setStatusMsg({ ok: res.ok, text: res.message });
    setHwTick((t) => t + 1);
  };

  const handleDisconnectBluetooth = () => {
    disconnectBluetoothThermalPrinter();
    setStatusMsg({ ok: true, text: 'Koneksi Bluetooth printer thermal diputus.' });
    setHwTick((t) => t + 1);
  };

  const handleConnectSerial = async () => {
    const res = await connectSerialThermalPrinter(parsedBaud);
    if (res.ok && res.deviceName) {
      setPrinterDeviceName(res.deviceName);
    }
    setStatusMsg({ ok: res.ok, text: res.message });
    setHwTick((t) => t + 1);
  };

  const handleTestPrint = async () => {
    setTestingPrint(true);
    const res = await printOrderReceipt(draftSettings, sampleTestOrder, {
      cashReceived: 100000,
      cashChange: Math.max(0, 100000 - sampleTotal),
    });
    setTestingPrint(false);
    setStatusMsg({ ok: res.ok, text: res.message });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const shouldSyncSupabase = user?.role === 'owner' && authMode === 'supabase';
    await updateSettings(
      {
        receiptPaperWidth,
        printerConnectionType,
        printerDeviceName: printerDeviceName.trim(),
        printerNetworkIp: printerNetworkIp.trim() || '192.168.1.100',
        printerNetworkPort: parsedPort,
        printerNetworkBridgeUrl: printerNetworkBridgeUrl.trim(),
        printerBaudRate: parsedBaud,
        printerAutoCut,
        printerOpenCashDrawer,
        printerAutoPrintAfterPayment,
        printerCopies: parsedCopies,
      },
      shouldSyncSupabase
    );
    setStatusMsg({
      ok: true,
      text: 'Konfigurasi printer thermal berhasil disimpan untuk perangkat kasir ini.',
    });
  };

  const connectionOptions: Array<{
    id: ThermalPrinterConnectionType;
    title: string;
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
  }> = [
    {
      id: 'rawbt',
      title: 'Bluetooth Android (RawBT)',
      desc: 'Direkomendasikan di HP Android untuk printer Classic & BLE (Iware X58BT / RPP02N).',
      icon: Smartphone,
      badge: mobilePlatform === 'android' ? 'Disarankan' : undefined,
    },
    {
      id: 'bluetooth',
      title: 'Bluetooth Langsung (BLE)',
      desc: 'Pairing BLE via Chrome Android atau browser Bluefy di iPhone/iPad.',
      icon: Bluetooth,
      badge: mobilePlatform === 'ios' ? 'iPhone (Bluefy)' : undefined,
    },
    {
      id: 'browser',
      title: 'Browser / Driver OS',
      desc: 'Printer thermal via driver Windows, macOS, AirPrint iOS, atau Android.',
      icon: Monitor,
    },
    {
      id: 'usb_serial',
      title: 'USB / Serial',
      desc: 'Kabel USB langsung via Web Serial (Chrome/Edge Desktop).',
      icon: Usb,
    },
    {
      id: 'network',
      title: 'WiFi / LAN (IP)',
      desc: 'Cetak via IP Address & Port 9100 (Print Bridge).',
      icon: Wifi,
    },
  ];

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="thermal-printer-modal-title"
        data-testid="thermal-printer-modal"
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-3 backdrop-blur-xs sm:p-4"
      >
        <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
                <Printer className="h-4.5 w-4.5" />
              </div>
              <div>
                <h2
                  id="thermal-printer-modal-title"
                  className="text-base font-semibold text-[#1A2E26]"
                >
                  Hubungkan Printer Thermal
                </h2>
                <p className="text-[11px] text-[#6B7280]">
                  Mendukung ESC/POS 58mm &amp; 80mm · Desktop, Android &amp; iPhone
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pengaturan printer thermal"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Body */}
          <form onSubmit={handleSave} className="flex-1 space-y-4 overflow-y-auto p-5">
            {/* Mobile Platform Helper Banner */}
            {mobilePlatform === 'ios' && (
              <div className="flex items-start gap-2.5 rounded-xl border border-[#3B82F6]/30 bg-[#EFF6FF] p-3 text-xs text-[#1E3A8A]">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB]" />
                <div className="space-y-1 leading-relaxed">
                  <p className="font-semibold">Panduan Koneksi Printer di iPhone / iPad (iOS)</p>
                  <p>
                    Safari dan Chrome di iPhone memblokir akses Bluetooth web secara bawaan. Untuk
                    menghubungkan printer BLE (seperti <strong>Iware X58BT II / RPP02N</strong>),
                    buka URL aplikasi ini menggunakan aplikasi{' '}
                    <strong>Bluefy – Web BLE Browser</strong> lalu pilih mode{' '}
                    <strong>Bluetooth Langsung (BLE)</strong>.
                  </p>
                  {!isWebBluetoothSupported() && (
                    <a
                      href={BLUEFY_APPSTORE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#1D4ED8] underline"
                    >
                      <span>Buka Bluefy di App Store</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            )}

            {mobilePlatform === 'android' && (
              <div className="flex items-start gap-2.5 rounded-xl border border-[#109A58]/30 bg-[#E6F5EE]/70 p-3 text-xs text-[#1A2E26]">
                <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-[#109A58]" />
                <p className="leading-relaxed">
                  <strong>Tip HP Android:</strong> Untuk printer <strong>Iware X58BT (RPP02N)</strong>,
                  pilih mode <strong>Bluetooth Android (RawBT)</strong> agar langsung terhubung via
                  Bluetooth Classic maupun BLE tanpa kendala daftar perangkat kosong.
                </p>
              </div>
            )}

            {/* Connection Mode Selector */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {connectionOptions.map((opt) => {
                const Icon = opt.icon;
                const active = printerConnectionType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`topbar-printer-mode-${opt.id}`}
                    onClick={() => {
                      setPrinterConnectionType(opt.id);
                      setStatusMsg(null);
                    }}
                    className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                      active
                        ? 'border-[#109A58] bg-[#E6F5EE]/70'
                        : 'border-[#E5E7EB] bg-white hover:border-[#109A58]/40'
                    }`}
                  >
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        active ? 'bg-[#109A58] text-white' : 'bg-[#F4F6F5] text-[#6B7280]'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-xs font-semibold text-[#1A2E26]">{opt.title}</p>
                        {opt.badge && (
                          <span className="rounded-full bg-[#109A58]/15 px-2 py-0.5 text-[10px] font-semibold text-[#109A58]">
                            {opt.badge}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-[#6B7280]">{opt.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Iframe warning if BLE/Serial chosen inside iframe */}
            {isRunningInIframe() &&
              (printerConnectionType === 'bluetooth' || printerConnectionType === 'usb_serial') && (
                <div className="flex items-start gap-2.5 rounded-xl border border-[#F59E0B]/40 bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                  <p className="leading-relaxed">
                    Mode preview iframe membatasi Web Bluetooth/USB. Buka aplikasi di tab penuh
                    HTTPS untuk pairing langsung, atau pilih <strong>Bluetooth Android (RawBT)</strong>{' '}
                    / <strong>Browser / Driver OS</strong>.
                  </p>
                </div>
              )}

            {/* Mode-Specific Controls: RawBT Android */}
            {printerConnectionType === 'rawbt' && (
              <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#F4F6F5]/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-[#1A2E26]">
                      Setup Bluetooth Android (RawBT Print Service)
                    </p>
                    <p className="text-[11px] text-[#6B7280]">
                      Kompatibel dengan Bluetooth Classic (SPP) &amp; BLE pada Iware X58BT (RPP02N)
                    </p>
                  </div>
                  <a
                    href={RAWBT_PLAYSTORE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-[#109A58]/40 bg-white px-3 text-[11px] font-semibold text-[#109A58] hover:bg-[#E6F5EE]"
                  >
                    <span>Instal RawBT</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-relaxed text-[#4B5563]">
                  <li>
                    Nyalakan printer, lalu pasangkan (<em>pair</em>) <strong>RPP02N</strong> di{' '}
                    <strong>Setelan &gt; Bluetooth</strong> HP Android (PIN standar:{' '}
                    <code>0000</code> atau <code>1234</code>).
                  </li>
                  <li>
                    Buka aplikasi <strong>RawBT</strong>, masuk ke <strong>Settings</strong>, pilih{' '}
                    <strong>Bluetooth</strong>, lalu pilih <strong>RPP02N</strong>.
                  </li>
                  <li>
                    Tekan <strong>Test Cetak</strong> di bawah dan klik <strong>Simpan Koneksi</strong>.
                  </li>
                </ol>
                <div>
                  <label
                    htmlFor="modal-rawbt-printer-name"
                    className="block text-[11px] font-semibold text-[#1A2E26]"
                  >
                    Label Nama Printer (Opsional)
                  </label>
                  <input
                    id="modal-rawbt-printer-name"
                    type="text"
                    value={printerDeviceName}
                    onChange={(e) => setPrinterDeviceName(e.target.value)}
                    placeholder="Misal: Iware X58BT (RPP02N)"
                    className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* Mode-Specific Controls: Web Bluetooth BLE */}
            {printerConnectionType === 'bluetooth' && (
              <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#F4F6F5]/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-[#1A2E26]">Pairing Bluetooth Thermal (BLE)</p>
                    <p className="text-[11px] text-[#6B7280]">
                      {isWebBluetoothSupported()
                        ? 'Pastikan printer aktif & tidak terhubung ke perangkat lain, lalu tekan Pindai.'
                        : mobilePlatform === 'ios'
                          ? 'Gunakan aplikasi browser Bluefy di iPhone untuk pairing BLE langsung.'
                          : 'Web Bluetooth tidak didukung di browser ini. Gunakan Chrome atau mode RawBT.'}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      hwStatus.bluetoothConnected
                        ? 'bg-[#E6F5EE] text-[#109A58]'
                        : 'bg-white text-[#6B7280]'
                    }`}
                  >
                    {hwStatus.bluetoothConnected
                      ? `Terhubung: ${hwStatus.bluetoothName || 'Printer BLE'}`
                      : 'Belum Terhubung'}
                  </span>
                </div>

                {mobilePlatform === 'android' && (
                  <p className="rounded-lg bg-white px-3 py-2 text-[11px] leading-relaxed text-[#4B5563]">
                    Jika daftar perangkat kosong di Chrome Android: aktifkan izin{' '}
                    <strong>Perangkat di sekitar (Nearby devices)</strong> &amp;{' '}
                    <strong>Lokasi</strong> untuk Chrome, atau beralih ke mode{' '}
                    <strong>Bluetooth Android (RawBT)</strong> jika printer Anda versi Bluetooth
                    Classic.
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleConnectBluetooth()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#109A58] px-4 text-xs font-semibold text-white hover:bg-[#0D8A4E]"
                  >
                    <Bluetooth className="h-3.5 w-3.5" />
                    <span>Pindai &amp; Hubungkan Bluetooth</span>
                  </button>
                  {hwStatus.bluetoothConnected && (
                    <button
                      type="button"
                      onClick={handleDisconnectBluetooth}
                      className="h-9 rounded-full border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#EF4444] hover:bg-[#FEF2F2]"
                    >
                      Putuskan
                    </button>
                  )}
                </div>
                <div>
                  <label
                    htmlFor="modal-printer-name"
                    className="block text-[11px] font-semibold text-[#1A2E26]"
                  >
                    Nama Perangkat Printer
                  </label>
                  <input
                    id="modal-printer-name"
                    type="text"
                    value={printerDeviceName}
                    onChange={(e) => setPrinterDeviceName(e.target.value)}
                    placeholder="Misal: RPP02N / Iware-X58BT"
                    className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* Mode-Specific Controls: USB / Serial */}
            {printerConnectionType === 'usb_serial' && (
              <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#F4F6F5]/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-[#1A2E26]">Koneksi USB / Serial</p>
                    <p className="text-[11px] text-[#6B7280]">
                      {isWebSerialSupported()
                        ? 'Pilih port COM / USB printer thermal pada browser.'
                        : 'Web Serial tidak tersedia di HP. Gunakan Chrome/Edge Desktop atau mode Bluetooth/RawBT.'}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      hwStatus.serialConnected
                        ? 'bg-[#E6F5EE] text-[#109A58]'
                        : 'bg-white text-[#6B7280]'
                    }`}
                  >
                    {hwStatus.serialConnected ? 'Port USB Aktif' : 'Belum Terhubung'}
                  </span>
                </div>
                <div className="flex flex-wrap items-end gap-3">
                  <div className="w-36">
                    <label
                      htmlFor="modal-baud-rate"
                      className="block text-[11px] font-semibold text-[#1A2E26]"
                    >
                      Baud Rate
                    </label>
                    <SearchableSelect
                      id="modal-baud-rate"
                      value={printerBaudRate}
                      onChange={(e) => setPrinterBaudRate(e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                    >
                      <option value="9600">9600 bps</option>
                      <option value="19200">19200 bps</option>
                      <option value="38400">38400 bps</option>
                      <option value="115200">115200 bps</option>
                    </SearchableSelect>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleConnectSerial()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#109A58] px-4 text-xs font-semibold text-white hover:bg-[#0D8A4E]"
                  >
                    <Usb className="h-3.5 w-3.5" />
                    <span>Pilih Port USB</span>
                  </button>
                </div>
              </div>
            )}

            {/* Mode-Specific Controls: Network */}
            {printerConnectionType === 'network' && (
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E5E7EB] bg-[#F4F6F5]/70 p-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="modal-printer-ip"
                    className="block text-[11px] font-semibold text-[#1A2E26]"
                  >
                    IP Address Printer LAN
                  </label>
                  <input
                    id="modal-printer-ip"
                    type="text"
                    value={printerNetworkIp}
                    onChange={(e) => setPrinterNetworkIp(e.target.value)}
                    placeholder="192.168.1.100"
                    className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 font-mono text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="modal-printer-port"
                    className="block text-[11px] font-semibold text-[#1A2E26]"
                  >
                    Port
                  </label>
                  <input
                    id="modal-printer-port"
                    type="number"
                    value={printerNetworkPort}
                    onChange={(e) => setPrinterNetworkPort(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 font-mono text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label
                    htmlFor="modal-bridge-url"
                    className="block text-[11px] font-semibold text-[#1A2E26]"
                  >
                    URL Print Bridge Lokal
                  </label>
                  <input
                    id="modal-bridge-url"
                    type="url"
                    value={printerNetworkBridgeUrl}
                    onChange={(e) => setPrinterNetworkBridgeUrl(e.target.value)}
                    placeholder="http://localhost:8765/print"
                    className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 font-mono text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* Quick Paper & Print Options */}
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E5E7EB] p-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="modal-paper-width"
                  className="block text-[11px] font-semibold text-[#1A2E26]"
                >
                  Ukuran Kertas Thermal
                </label>
                <SearchableSelect
                  id="modal-paper-width"
                  value={receiptPaperWidth}
                  onChange={(e) => setReceiptPaperWidth(e.target.value as '58mm' | '80mm')}
                  className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                >
                  <option value="58mm">58 mm (Mini Thermal)</option>
                  <option value="80mm">80 mm (Kasir Standar)</option>
                </SearchableSelect>
              </div>
              <div>
                <label
                  htmlFor="modal-copies"
                  className="block text-[11px] font-semibold text-[#1A2E26]"
                >
                  Jumlah Salinan Cetak
                </label>
                <SearchableSelect
                  id="modal-copies"
                  value={printerCopies}
                  onChange={(e) => setPrinterCopies(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                >
                  <option value="1">1x Struk (Pelanggan)</option>
                  <option value="2">2x Struk (Pelanggan + Dapur)</option>
                  <option value="3">3x Struk</option>
                </SearchableSelect>
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-2 pt-1 text-xs text-[#1A2E26] sm:col-span-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={printerAutoPrintAfterPayment}
                    onChange={(e) => setPrinterAutoPrintAfterPayment(e.target.checked)}
                    className="h-4 w-4 accent-[#109A58]"
                  />
                  <span>Auto-Print setelah bayar</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={printerAutoCut}
                    onChange={(e) => setPrinterAutoCut(e.target.checked)}
                    className="h-4 w-4 accent-[#109A58]"
                  />
                  <span>Auto-Cut kertas</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={printerOpenCashDrawer}
                    onChange={(e) => setPrinterOpenCashDrawer(e.target.checked)}
                    className="h-4 w-4 accent-[#109A58]"
                  />
                  <span>Buka Cash Drawer otomatis</span>
                </label>
              </div>
            </div>

            {statusMsg && (
              <div
                role="status"
                data-testid="topbar-printer-status"
                className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                  statusMsg.ok
                    ? 'border-[#109A58]/30 bg-[#E6F5EE] text-[#109A58]'
                    : 'border-[#F59E0B]/40 bg-[#FFFBEB] text-[#B45309]'
                }`}
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{statusMsg.text}</span>
              </div>
            )}

            {/* Hidden print target for browser test print */}
            <div className="sr-only print:not-sr-only">
              <PrintableReceipt
                settings={draftSettings}
                order={sampleTestOrder}
                cashReceived={100000}
                cashChange={Math.max(0, 100000 - sampleTotal)}
                isPrintTarget
              />
            </div>

            {/* Footer Buttons */}
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E5E7EB] pt-4">
              <button
                type="button"
                disabled={testingPrint}
                onClick={() => void handleTestPrint()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#E6F5EE] px-4 text-xs font-semibold text-[#109A58] hover:bg-[#D5EFE2] disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>{testingPrint ? 'Mencetak...' : 'Test Cetak'}</span>
              </button>
              <button
                type="submit"
                data-testid="topbar-printer-save"
                className="h-9 rounded-full bg-[#109A58] px-5 text-xs font-semibold text-white hover:bg-[#0D8A4E]"
              >
                Simpan Koneksi
              </button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}
