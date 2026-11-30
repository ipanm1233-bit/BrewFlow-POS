import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stripLegacyDummyEmployees,
  stripLegacyDummyNotifications,
  stripLegacyDummyRestockRequests,
  stripLegacyDummySettings,
  stripLegacyDummyVendors,
  stripLegacyDummyVideos,
  stripLegacyDummyVouchers,
} from './dummyDataCleanup';
import type { StoreSettings, UserProfile } from '../types';

test('stripLegacyDummyEmployees removes dummy demo staff while preserving Owner and real employees', () => {
  const mixed: UserProfile[] = [
    {
      id: 'emp-01',
      full_name: 'Owner BrewFlow',
      email: 'parisramaproject@gmail.com',
      role: 'owner',
      phone_number: '0812-8800-1101',
      avatar_initials: 'OB',
      is_active: true,
      emergency_contact: 'Sari Santoso · 0812-8800-9910',
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'emp-03',
      full_name: 'Dimas Pratama',
      email: 'kasir@brewflow.id',
      role: 'cashier',
      phone_number: '0857-9044-2203',
      avatar_initials: 'DP',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'emp-real-uuid',
      full_name: 'Barista Asli Client',
      email: 'barista@clientcoffee.id',
      role: 'cashier',
      phone_number: '0811-1234-5678',
      avatar_initials: 'BA',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
  ];

  const cleaned = stripLegacyDummyEmployees(mixed);
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0].email, 'parisramaproject@gmail.com');
  assert.equal(cleaned[0].phone_number, '');
  assert.equal(cleaned[0].emergency_contact, '');
  assert.equal(cleaned[1].email, 'barista@clientcoffee.id');
  assert.equal(cleaned[1].phone_number, '0811-1234-5678');
});

test('stripLegacyDummy collections filter out known dummy IDs while keeping client records', () => {
  assert.equal(
    stripLegacyDummyVouchers([
      { id: 'vch-rush-pagi' } as never,
      { id: 'vch-client-promo' } as never,
    ]).length,
    1
  );
  assert.equal(
    stripLegacyDummyVendors([
      { id: 'vnd-kopi-nusantara' } as never,
      { id: 'vnd-client-1' } as never,
    ]).length,
    1
  );
  assert.equal(
    stripLegacyDummyRestockRequests([
      { id: 'req-init-matcha' } as never,
      { id: 'req-client-1' } as never,
    ]).length,
    1
  );
  assert.equal(
    stripLegacyDummyNotifications([
      { id: 'notif-seed-restock-matcha' } as never,
      { id: 'notif-real-1' } as never,
    ]).length,
    1
  );
  assert.equal(
    stripLegacyDummyVideos([
      { id: 'vid-coffee-espresso' } as never,
      { id: 'vid-client-1' } as never,
    ]).length,
    1
  );
});

test('stripLegacyDummySettings clears legacy Kemang dummy address & phone but keeps real shop settings', () => {
  const cleanedDummy = stripLegacyDummySettings({
    shopName: 'BrewFlow Coffee',
    address: 'Jl. Kemang Raya No. 42, Jakarta Selatan',
    phone: '021-7192-4410',
    customerServiceContact: 'WA 0812-8800-1101 · @brewflow.coffee',
    whatsappOwnerPhone: '0812-8800-1101',
    whatsappManagerPhone: '0813-7721-4402',
  } as StoreSettings);
  assert.equal(cleanedDummy.address, '');
  assert.equal(cleanedDummy.phone, '');
  assert.equal(cleanedDummy.customerServiceContact, '');
  assert.equal(cleanedDummy.whatsappOwnerPhone, '');
  assert.equal(cleanedDummy.whatsappManagerPhone, '');

  const preservedReal = stripLegacyDummySettings({
    shopName: 'Kopi Client',
    address: 'Jl. Braga No. 10, Bandung',
    phone: '022-555-0199',
    customerServiceContact: 'WA 0819-9999-0000',
    whatsappOwnerPhone: '0819-9999-0000',
    whatsappManagerPhone: '0819-8888-0000',
  } as StoreSettings);
  assert.equal(preservedReal.address, 'Jl. Braga No. 10, Bandung');
  assert.equal(preservedReal.phone, '022-555-0199');
  assert.equal(preservedReal.whatsappOwnerPhone, '0819-9999-0000');
});
