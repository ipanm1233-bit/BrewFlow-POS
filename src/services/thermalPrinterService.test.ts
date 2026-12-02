import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { CashierShiftRecord, OrderRecord, StoreSettings } from '../types';
import {
  buildEscPosRasterBitmapBytes,
  buildEscPosReceiptBytes,
  buildEscPosShiftReportBytes,
} from './thermalPrinterService';
import { normalizeWhatsAppPhone } from './whatsappService';

const SAMPLE_SETTINGS: StoreSettings = {
  shopName: 'BrewFlow Coffee & Roastery',
  address: 'Jl. Kemang Raya No. 42',
  phone: '021-7192-4410',
  customerServiceContact: 'WA 0812-8800-1101',
  shopLogoUrl: null,
  taxEnabled: true,
  taxPercent: 10,
  taxLabel: 'PB1',
  receiptPaperWidth: '58mm',
  receiptHeaderText: 'Specialty Coffee',
  receiptFooterText: 'Terima kasih!',
  receiptShowLogo: true,
  receiptShowCashierAndTable: true,
  receiptShowMemberInfo: true,
  receiptShowCustomerService: true,
  printerConnectionType: 'bluetooth',
  printerDeviceName: 'Xprinter-58BT',
  printerNetworkIp: '192.168.1.100',
  printerNetworkPort: 9100,
  printerNetworkBridgeUrl: 'http://localhost:8765/print',
  printerBaudRate: 9600,
  printerAutoCut: true,
  printerOpenCashDrawer: true,
  printerAutoPrintAfterPayment: false,
  printerCopies: 1,
  whatsappGatewayProvider: 'fonnte',
  whatsappGatewayUrl: 'https://api.fonnte.com/send',
  whatsappOwnerPhone: '0812-8800-1101',
  whatsappManagerPhone: '0813-7721-4402',
  whatsappAutoReceipt: true,
  whatsappAutoOpnameReminder: true,
  whatsappAutoLowStock: true,
  whatsappAutoShiftAlert: true,
  whatsappAutoRestockRequest: true,
  whatsappAutoPeriodicRecap: true,
  whatsappPeriodicRecapHours: 5,
  ownerLoginAlertEmail: 'parisramaproject@gmail.com',
};

const SAMPLE_ORDER: OrderRecord = {
  id: 'ord-1',
  order_number: 'BF-261125-010',
  cashier_id: 'u-1',
  cashier_name: 'Nadia Putri',
  customer_id: 'c-1',
  customer_name: 'Raka Pratama',
  order_type: 'dine_in',
  table_number: 'Meja 03',
  subtotal: 56000,
  discount_amount: 0,
  tax_amount: 5600,
  total_amount: 61600,
  payment_method: 'cash',
  status: 'completed',
  notes: '',
  items: [
    {
      id: 'oi-1',
      menu_id: 'm-1',
      menu_name: 'Es Kopi Susu Gula Aren',
      quantity: 2,
      unit_price: 28000,
      subtotal: 56000,
    },
  ],
  created_at: '2026-11-25T10:00:00.000Z',
};

describe('thermalPrinterService & whatsappService pure helpers', () => {
  it('encodes ESC/POS receipt with init header, store & item text, cash drawer pulse, and auto-cut', () => {
    const bytes = buildEscPosReceiptBytes(SAMPLE_SETTINGS, SAMPLE_ORDER, {
      cashReceived: 100000,
      cashChange: 38400,
      pointsEarned: 6,
    });

    // Starts with ESC @ (0x1B 0x40)
    assert.equal(bytes[0], 0x1b);
    assert.equal(bytes[1], 0x40);

    // Ends with Auto-Cut GS V 66 3 (0x1D 0x56 0x42 0x03)
    const len = bytes.length;
    assert.deepEqual(Array.from(bytes.slice(len - 4)), [0x1d, 0x56, 0x42, 0x03]);
    // Preceded by Cash Drawer Kick ESC p 0 25 250 (0x1B 0x70 0x00 0x19 0xFA)
    assert.deepEqual(Array.from(bytes.slice(len - 9, len - 4)), [0x1b, 0x70, 0x00, 0x19, 0xfa]);

    const decoded = new TextDecoder().decode(bytes);
    assert.match(decoded, /BREWFLOW COFFEE & ROASTERY/);
    assert.match(decoded, /BF-261125-010/);
    assert.match(decoded, /Es Kopi Susu Gula Aren/);
    assert.match(decoded, /WA 0812-8800-1101/);
  });

  it('uses 48-column dividers for 80mm paper and omits auto-cut when disabled', () => {
    const bytes = buildEscPosReceiptBytes(
      {
        ...SAMPLE_SETTINGS,
        receiptPaperWidth: '80mm',
        printerAutoCut: false,
        printerOpenCashDrawer: false,
      },
      SAMPLE_ORDER
    );
    const decoded = new TextDecoder().decode(bytes);
    assert.ok(decoded.includes('-'.repeat(48)));
    assert.notDeepEqual(Array.from(bytes.slice(bytes.length - 4)), [0x1d, 0x56, 0x42, 0x03]);
  });

  it('completely omits tax line when taxEnabled is false', () => {
    const bytes = buildEscPosReceiptBytes(
      {
        ...SAMPLE_SETTINGS,
        taxEnabled: false,
        taxPercent: 0,
      },
      {
        ...SAMPLE_ORDER,
        tax_amount: 0,
        total_amount: 56000,
      }
    );
    const decoded = new TextDecoder().decode(bytes);
    assert.doesNotMatch(decoded, /PB1/);
    assert.doesNotMatch(decoded, /Pajak/i);
    assert.doesNotMatch(decoded, /Nonaktif/i);
  });

  it('encodes monochrome logo pixels as ESC/POS GS v 0 raster bitmap and embeds into receipt', () => {
    // 8x2 image: first row alternating dark/light, second row solid white
    const rgba = new Uint8ClampedArray(8 * 2 * 4);
    for (let x = 0; x < 8; x++) {
      const dark = x % 2 === 0;
      const idx0 = x * 4;
      rgba[idx0] = dark ? 0 : 255;
      rgba[idx0 + 1] = dark ? 0 : 255;
      rgba[idx0 + 2] = dark ? 0 : 255;
      rgba[idx0 + 3] = 255;

      const idx1 = (8 + x) * 4;
      rgba[idx1] = 255;
      rgba[idx1 + 1] = 255;
      rgba[idx1 + 2] = 255;
      rgba[idx1 + 3] = 255;
    }

    const raster = buildEscPosRasterBitmapBytes(rgba, 8, 2);
    assert.deepEqual(Array.from(raster.slice(0, 8)), [0x1d, 0x76, 0x30, 0x00, 1, 0, 2, 0]);
    assert.equal(raster[8], 0b10101010);
    assert.equal(raster[9], 0b00000000);

    const receiptBytes = buildEscPosReceiptBytes(SAMPLE_SETTINGS, SAMPLE_ORDER, {
      logoRasterBytes: raster,
    });
    // GS v 0 command immediately follows ESC @ (2 bytes) + ESC a 1 (3 bytes)
    assert.deepEqual(Array.from(receiptBytes.slice(5, 9)), [0x1d, 0x76, 0x30, 0x00]);
  });

  it('encodes ESC/POS shift closing report with cash reconciliation and daily financial summary', () => {
    const shift: CashierShiftRecord = {
      id: 'shift-1',
      shift_number: 'SHF-20261201-01',
      cashier_id: 'u-1',
      cashier_name: 'Nadia Putri',
      cashier_role: 'cashier',
      shift_label: 'Shift Pagi',
      status: 'closed',
      started_at: '2026-12-01T08:00:00.000Z',
      ended_at: '2026-12-01T16:00:00.000Z',
      opening_cash: 200000,
      has_cash_sales: true,
      expected_cash_total: 261600,
      counted_cash_total: 256600,
      cash_discrepancy: -5000,
      cash_reconciliation_status: 'short',
      notes: 'Uang koin kurang 5rb',
      summary: {
        shiftOrderCount: 2,
        shiftItemsSold: 3,
        shiftGrossSubtotal: 100000,
        shiftTotalDiscount: 0,
        shiftTotalTax: 10000,
        shiftTotalSales: 110000,
        shiftCashSales: 61600,
        shiftCashOrderCount: 1,
        shiftQrisSales: 48400,
        shiftQrisOrderCount: 1,
        shiftDebitSales: 0,
        shiftDebitOrderCount: 0,
        shiftCancelledCount: 0,
        dailyDateKey: '2026-12-01',
        dailyOrderCount: 2,
        dailyTotalSales: 110000,
        dailyCashSales: 61600,
        dailyQrisSales: 48400,
        dailyDebitSales: 0,
        dailyNonSalesIncome: 25000,
        dailyTotalExpenses: 40000,
        dailyCashExpenses: 40000,
        dailyNetCashFlow: 95000,
      },
    };

    const bytes = buildEscPosShiftReportBytes(SAMPLE_SETTINGS, shift);
    assert.equal(bytes[0], 0x1b);
    assert.equal(bytes[1], 0x40);
    const decoded = new TextDecoder().decode(bytes);
    assert.match(decoded, /LAPORAN TUTUP SHIFT/);
    assert.match(decoded, /SHF-20261201-01/);
    assert.match(decoded, /REKONSILIASI KAS TUNAI/);
    assert.match(decoded, /LAPORAN KEUANGAN HARIAN/);
    assert.match(decoded, /ARUS KAS BERSIH/);
  });

  it('normalizes Indonesian phone numbers for WhatsApp gateway', () => {
    assert.equal(normalizeWhatsAppPhone('0812-8800-1101'), '6281288001101');
    assert.equal(normalizeWhatsAppPhone('+62 813 7721 4402'), '6281377214402');
    assert.equal(normalizeWhatsAppPhone('81299990000'), '6281299990000');
    assert.equal(normalizeWhatsAppPhone(''), '');
  });
});
