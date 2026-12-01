import type {
  Category,
  Customer,
  InventoryItem,
  MenuItem,
  OrderRecord,
  PurchaseRecord,
  RestockRequestRecord,
  StockOpnameLog,
  StockOpnameSchedule,
  UserProfile,
  VendorRecord,
  VoucherRecord,
} from '../types';
import { CLIENT_80S_INVENTORY, CLIENT_80S_MENUS } from './clientCatalog80s';

/**
 * Akun Owner bootstrap agar Owner tidak pernah terkunci sebelum menambahkan
 * karyawan nyata di menu Karyawan / Supabase.
 */
export const INITIAL_EMPLOYEES: UserProfile[] = [
  {
    id: 'emp-01',
    full_name: 'Owner BrewFlow',
    email: 'parisramaproject@gmail.com',
    role: 'owner',
    phone_number: '',
    avatar_initials: 'OB',
    is_active: true,
    shift: 'Full Access',
    position: 'Owner & Founder',
    employment_status: 'Tetap',
    monthly_salary: 0,
    join_date: '',
    emergency_contact: '',
    notes: '',
    created_at: new Date().toISOString(),
  },
];

/**
 * Kategori struktural dasar untuk memudahkan input menu pertama kali.
 */
export const INITIAL_CATEGORIES: Category[] = [
  { id: 'all', name: 'Semua', icon_name: 'grid', sort_order: 0 },
  { id: 'cat-coffee', name: 'Kopi', icon_name: 'coffee', sort_order: 1 },
  { id: 'cat-non-coffee', name: 'Non-Kopi', icon_name: 'cup-soda', sort_order: 2 },
  { id: 'cat-food', name: 'Makanan', icon_name: 'utensils', sort_order: 3 },
  { id: 'cat-snack', name: 'Snack', icon_name: 'cookie', sort_order: 4 },
];

// Katalog real client 80's Coffee Shop (Acuan Harga, HPP Preparing, Kemasan, & 34 Menu beserta Resep BOM)
export const INITIAL_INVENTORY: InventoryItem[] = CLIENT_80S_INVENTORY;
export const INITIAL_MENUS: MenuItem[] = CLIENT_80S_MENUS;

// Data transaksi & operasional lain dimulai bersih siap input/import data nyata client.
export const INITIAL_CUSTOMERS: Customer[] = [];
export const INITIAL_ORDERS: OrderRecord[] = [];
export const INITIAL_PURCHASES: PurchaseRecord[] = [];
export const INITIAL_OPNAME_SCHEDULES: StockOpnameSchedule[] = [];
export const INITIAL_OPNAME_LOGS: StockOpnameLog[] = [];
export const INITIAL_VOUCHERS: VoucherRecord[] = [];
export const INITIAL_VENDORS: VendorRecord[] = [];
export const INITIAL_RESTOCK_REQUESTS: RestockRequestRecord[] = [];
