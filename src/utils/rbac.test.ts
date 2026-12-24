import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessPage,
  canDeleteCancelledOrders,
  canDeleteShiftCalibrations,
  canManageEmployeeAccounts,
  canManageEmployeeAllowances,
  canManageEmployees,
  canManageEmployeeShifts,
  canManageInventory,
  canSendOwnerReportEmail,
  canViewHPP,
  getRoleDisplayLabel,
  getVisibleNavItems,
} from './rbac';
import { normalizeEmployeeRole } from './googleAuth';

test('Head Barista sees exactly the 9 permitted menus (including Petty Cash) and is blocked from restricted pages', () => {
  const visibleIds = getVisibleNavItems('head_barista').map((item) => item.id);
  assert.deepEqual(visibleIds, [
    'dashboard',
    'pos',
    'orders',
    'vouchers',
    'petty-cash',
    'stock-opname',
    'membership',
    'tv-display',
    'employees',
  ]);

  assert.equal(canAccessPage('head_barista', 'petty-cash'), true);
  assert.equal(canAccessPage('head_barista', 'menu-hpp'), false);
  assert.equal(canAccessPage('head_barista', 'inventory'), false);
  assert.equal(canAccessPage('head_barista', 'purchasing'), false);
  assert.equal(canAccessPage('head_barista', 'vendors'), false);
  assert.equal(canAccessPage('head_barista', 'settings'), false);
});

test('Head Barista employee permissions allow only shifts & allowances, never adding/editing accounts', () => {
  assert.equal(canManageEmployees('head_barista'), true);
  assert.equal(canManageEmployeeAccounts('head_barista'), false);
  assert.equal(canManageEmployeeShifts('head_barista'), true);
  assert.equal(canManageEmployeeAllowances('head_barista'), true);
  assert.equal(canViewHPP('head_barista'), false);
  assert.equal(canManageInventory('head_barista'), false);
  assert.equal(canDeleteShiftCalibrations('head_barista'), true);
  assert.equal(canDeleteShiftCalibrations('cashier'), false);

  // Owner retains full access
  assert.equal(canManageEmployeeAccounts('owner'), true);
  assert.equal(canManageEmployeeShifts('owner'), true);
  assert.equal(canManageEmployeeAllowances('owner'), true);

  // Manager & Cashier remain blocked from Employees module
  assert.equal(canManageEmployees('manager'), false);
  assert.equal(canManageEmployees('cashier'), false);
});

test('normalizeEmployeeRole and getRoleDisplayLabel support Head Barista', () => {
  assert.equal(normalizeEmployeeRole('head_barista'), 'head_barista');
  assert.equal(normalizeEmployeeRole('Head Barista'), 'head_barista');
  assert.equal(normalizeEmployeeRole('Kepala Barista'), 'head_barista');
  assert.equal(getRoleDisplayLabel('head_barista'), 'Head Barista');
});

test('only Owner (superadmin operasional) can send monthly report analysis email', () => {
  assert.equal(canSendOwnerReportEmail('owner'), true);
  assert.equal(canSendOwnerReportEmail('manager'), false);
  assert.equal(canSendOwnerReportEmail('head_barista'), false);
  assert.equal(canSendOwnerReportEmail('cashier'), false);
});

test('no role (including Owner) can permanently delete orders', () => {
  assert.equal(canDeleteCancelledOrders('owner'), false);
  assert.equal(canDeleteCancelledOrders('manager'), false);
  assert.equal(canDeleteCancelledOrders('head_barista'), false);
  assert.equal(canDeleteCancelledOrders('cashier'), false);
});
