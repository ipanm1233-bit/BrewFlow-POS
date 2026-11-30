import type {
  AppNotification,
  MembershipProgramConfig,
  RestockRequestRecord,
  StoreSettings,
  StoreVideoItem,
  UserProfile,
  VendorRecord,
  VoucherRecord,
} from '../types';

export const LEGACY_DUMMY_EMPLOYEE_IDS = new Set(['emp-02', 'emp-03', 'emp-04', 'emp-05']);
export const LEGACY_DUMMY_EMPLOYEE_EMAILS = new Set([
  'manager@brewflow.id',
  'kasir@brewflow.id',
  'nadia@brewflow.id',
  'farhan@brewflow.id',
]);
export const LEGACY_DUMMY_VOUCHER_IDS = new Set([
  'vch-rush-pagi',
  'vch-siang-18k',
  'vch-bogo-sore',
  'vch-bundle-allday',
]);
export const LEGACY_DUMMY_VENDOR_IDS = new Set([
  'vnd-kopi-nusantara',
  'vnd-dairy-fresh',
  'vnd-pack-indo',
  'vnd-mesin-kopi',
]);
export const LEGACY_DUMMY_RESTOCK_IDS = new Set(['req-init-matcha']);
export const LEGACY_DUMMY_NOTIFICATION_IDS = new Set(['notif-seed-restock-matcha']);
export const LEGACY_DUMMY_VIDEO_IDS = new Set(['vid-coffee-espresso', 'vid-artisan-ambience']);
export const LEGACY_DUMMY_REWARD_IDS = new Set(['rew-americano', 'rew-aren-latte', 'rew-croissant']);
export const LEGACY_DUMMY_PROMO_IDS = new Set(['promo-welcome-q4', 'promo-gold-pastry']);

const LEGACY_DUMMY_PHONES = new Set(['0812-8800-1101', '0813-7721-4402', '021-7192-4410']);

export function stripLegacyDummyEmployees(list: UserProfile[]): UserProfile[] {
  return list
    .filter(
      (emp) =>
        !LEGACY_DUMMY_EMPLOYEE_IDS.has(emp.id) &&
        !LEGACY_DUMMY_EMPLOYEE_EMAILS.has((emp.email || '').trim().toLowerCase())
    )
    .map((emp) => {
      if (emp.id !== 'emp-01') return emp;
      return {
        ...emp,
        phone_number: LEGACY_DUMMY_PHONES.has(emp.phone_number) ? '' : emp.phone_number,
        emergency_contact:
          emp.emergency_contact === 'Sari Santoso · 0812-8800-9910' ? '' : emp.emergency_contact,
      };
    });
}

export function stripLegacyDummyVouchers(list: VoucherRecord[]): VoucherRecord[] {
  return list.filter((v) => !LEGACY_DUMMY_VOUCHER_IDS.has(v.id));
}

export function stripLegacyDummyVendors(list: VendorRecord[]): VendorRecord[] {
  return list.filter((v) => !LEGACY_DUMMY_VENDOR_IDS.has(v.id));
}

export function stripLegacyDummyRestockRequests(
  list: RestockRequestRecord[]
): RestockRequestRecord[] {
  return list.filter((r) => !LEGACY_DUMMY_RESTOCK_IDS.has(r.id));
}

export function stripLegacyDummyNotifications(list: AppNotification[]): AppNotification[] {
  return list.filter((n) => !LEGACY_DUMMY_NOTIFICATION_IDS.has(n.id));
}

export function stripLegacyDummyVideos(list: StoreVideoItem[]): StoreVideoItem[] {
  return list.filter((v) => !LEGACY_DUMMY_VIDEO_IDS.has(v.id));
}

export function stripLegacyDummyMembership(
  config: MembershipProgramConfig
): MembershipProgramConfig {
  const isLegacyWelcome =
    config.limits.new_member_promo_title ===
      'Welcome Drink Member Baru (Gratis Americano + 20 Poin)' &&
    config.limits.new_member_claimed_count === 14;

  return {
    ...config,
    limits: isLegacyWelcome
      ? {
          ...config.limits,
          new_member_promo_enabled: false,
          new_member_promo_title: '',
          new_member_claimed_count: 0,
          new_member_free_menu_id: null,
        }
      : config.limits,
    rewards: config.rewards.filter((r) => !LEGACY_DUMMY_REWARD_IDS.has(r.id)),
    promos: config.promos.filter((p) => !LEGACY_DUMMY_PROMO_IDS.has(p.id)),
  };
}

export function stripLegacyDummySettings(settings: StoreSettings): StoreSettings {
  return {
    ...settings,
    address:
      settings.address === 'Jl. Kemang Raya No. 42, Jakarta Selatan' ? '' : settings.address,
    phone: LEGACY_DUMMY_PHONES.has(settings.phone) ? '' : settings.phone,
    customerServiceContact:
      settings.customerServiceContact === 'WA 0812-8800-1101 · @brewflow.coffee'
        ? ''
        : settings.customerServiceContact,
    whatsappOwnerPhone: LEGACY_DUMMY_PHONES.has(settings.whatsappOwnerPhone)
      ? ''
      : settings.whatsappOwnerPhone,
    whatsappManagerPhone: LEGACY_DUMMY_PHONES.has(settings.whatsappManagerPhone)
      ? ''
      : settings.whatsappManagerPhone,
  };
}
