import type { PageId, UserRole } from '../types';

export interface NavItemConfig {
  id: PageId;
  label: string;
  /** Alternate label shown to non-owner roles if applicable (e.g. "Menu" without HPP for Manager) */
  nonOwnerLabel?: string;
  allowedRoles: UserRole[];
  ownerOnlyFeatureNote?: string;
}

export const NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    allowedRoles: ['owner', 'manager', 'head_barista', 'cashier'],
  },
  {
    id: 'pos',
    label: 'Kasir / POS',
    allowedRoles: ['owner', 'manager', 'head_barista', 'cashier'],
  },
  {
    id: 'orders',
    label: 'Pesanan',
    allowedRoles: ['owner', 'manager', 'head_barista', 'cashier'],
  },
  {
    id: 'vouchers',
    label: 'Voucher & Rush Hour',
    allowedRoles: ['owner', 'manager', 'head_barista', 'cashier'],
  },
  {
    id: 'menu-hpp',
    label: 'Menu & HPP',
    nonOwnerLabel: 'Menu',
    allowedRoles: ['owner', 'manager'],
    ownerOnlyFeatureNote: 'Kalkulator HPP hanya dapat diakses oleh Owner',
  },
  {
    id: 'inventory',
    label: 'Inventori',
    allowedRoles: ['owner', 'manager'],
  },
  {
    id: 'purchasing',
    label: 'Keuangan',
    allowedRoles: ['owner', 'manager'],
  },
  {
    id: 'petty-cash',
    label: 'Petty Cash',
    allowedRoles: ['owner', 'manager', 'head_barista', 'cashier'],
  },
  {
    id: 'vendors',
    label: 'Vendor & Supplier',
    allowedRoles: ['owner', 'manager'],
  },
  {
    id: 'stock-opname',
    label: 'Stock Opname',
    allowedRoles: ['owner', 'manager', 'head_barista'],
  },
  {
    id: 'membership',
    label: 'Membership',
    allowedRoles: ['owner', 'manager', 'head_barista', 'cashier'],
  },
  {
    id: 'tv-display',
    label: 'Display TV Store',
    allowedRoles: ['owner', 'manager', 'head_barista', 'cashier'],
  },
  {
    id: 'employees',
    label: 'Karyawan',
    allowedRoles: ['owner', 'head_barista'],
  },
  {
    id: 'settings',
    label: 'Pengaturan',
    allowedRoles: ['owner', 'manager'],
    ownerOnlyFeatureNote: 'Pengaturan Jadwal Opname hanya untuk Owner',
  },
];

export function canAccessPage(role: UserRole, page: PageId): boolean {
  const item = NAV_ITEMS.find((nav) => nav.id === page);
  if (!item) return false;
  return item.allowedRoles.includes(role);
}

export function getVisibleNavItems(role: UserRole): Array<NavItemConfig & { displayLabel: string }> {
  return NAV_ITEMS.filter((item) => item.allowedRoles.includes(role)).map((item) => ({
    ...item,
    displayLabel: role === 'owner' ? item.label : item.nonOwnerLabel ?? item.label,
  }));
}

export function canViewHPP(role: UserRole): boolean {
  return role === 'owner';
}

/**
 * Can open the Employees module (Owner: full access; Head Barista: shift & allowance only).
 */
export function canManageEmployees(role: UserRole): boolean {
  return role === 'owner' || role === 'head_barista';
}

/**
 * Can add, edit, delete, or change credentials/roles/salaries of employee master records.
 */
export function canManageEmployeeAccounts(role: UserRole): boolean {
  return role === 'owner';
}

/**
 * Can manage weekly employee shift schedules (Owner & Head Barista).
 */
export function canManageEmployeeShifts(role: UserRole): boolean {
  return role === 'owner' || role === 'head_barista';
}

/**
 * Can manage employee meal & drink allowances and quotas (Owner & Head Barista).
 */
export function canManageEmployeeAllowances(role: UserRole): boolean {
  return role === 'owner' || role === 'head_barista';
}

export function canManageOpnameSchedules(role: UserRole): boolean {
  return role === 'owner';
}

export function canManageWhatsAppSettings(role: UserRole): boolean {
  return role === 'owner';
}

export function canManageMembershipProgram(role: UserRole): boolean {
  return role === 'owner';
}

export function canViewFinancialProfit(role: UserRole): boolean {
  return role === 'owner';
}

/**
 * Kirim analisa Laporan Bulanan ke email Owner. Role tertinggi di aplikasi
 * saat ini adalah `owner` (superadmin operasional toko).
 */
export function canSendOwnerReportEmail(role: UserRole): boolean {
  return role === 'owner';
}

export function canManageInventory(role: UserRole): boolean {
  return role === 'owner' || role === 'manager';
}

export function canManageVouchers(role: UserRole): boolean {
  return role === 'owner' || role === 'manager';
}

export function canManageVendors(role: UserRole): boolean {
  return role === 'owner' || role === 'manager';
}

export function canCancelOrders(role: UserRole): boolean {
  return role === 'owner' || role === 'manager';
}

export function canDeleteCancelledOrders(_role: UserRole): boolean {
  return false;
}

export function canDeleteShiftCalibrations(role: UserRole): boolean {
  return role === 'owner' || role === 'manager' || role === 'head_barista';
}

export function canEditFinanceRecords(role: UserRole): boolean {
  return role === 'owner';
}

export function canDeleteFinanceRecords(role: UserRole): boolean {
  return role === 'owner';
}

export function getRoleDisplayLabel(role: UserRole): string {
  switch (role) {
    case 'owner':
      return 'Owner';
    case 'manager':
      return 'Manager';
    case 'head_barista':
      return 'Head Barista';
    case 'cashier':
      return 'Kasir';
  }
}

export function getDefaultPageForRole(_role: UserRole): PageId {
  return 'pos';
}
