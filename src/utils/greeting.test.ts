import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCashierGreeting,
  getGreetingDisplayName,
  getTimeBasedGreeting,
} from './greeting.ts';

describe('getGreetingDisplayName', () => {
  it('returns normalized full name when provided', () => {
    assert.equal(getGreetingDisplayName('  Dimas   Pratama  ', 'dimas'), 'Dimas Pratama');
    assert.equal(getGreetingDisplayName('Owner BrewFlow', 'owner'), 'Owner BrewFlow');
  });

  it('falls back to username when full name is blank', () => {
    assert.equal(getGreetingDisplayName('   ', 'kasir.siti'), 'kasir.siti');
    assert.equal(getGreetingDisplayName(null, 'barista_andi'), 'barista_andi');
  });

  it('falls back to default label when both name and username are missing', () => {
    assert.equal(getGreetingDisplayName('', ''), 'Rekan');
    assert.equal(getGreetingDisplayName(undefined, undefined, 'Tim'), 'Tim');
  });
});

describe('getTimeBasedGreeting', () => {
  it('returns Selamat pagi between 04:00 and 10:59', () => {
    assert.equal(getTimeBasedGreeting(new Date(2026, 4, 10, 4, 0)).period, 'morning');
    assert.equal(getTimeBasedGreeting(new Date(2026, 4, 10, 8, 30)).greeting, 'Selamat pagi');
    assert.equal(getTimeBasedGreeting(new Date(2026, 4, 10, 10, 59)).period, 'morning');
  });

  it('returns Selamat siang between 11:00 and 14:59', () => {
    assert.equal(getTimeBasedGreeting(new Date(2026, 4, 10, 11, 0)).period, 'afternoon');
    assert.equal(getTimeBasedGreeting(new Date(2026, 4, 10, 13, 15)).greeting, 'Selamat siang');
    assert.equal(getTimeBasedGreeting(new Date(2026, 4, 10, 14, 59)).period, 'afternoon');
  });

  it('returns Selamat sore between 15:00 and 17:59', () => {
    assert.equal(getTimeBasedGreeting(new Date(2026, 4, 10, 15, 0)).period, 'evening');
    assert.equal(getTimeBasedGreeting(new Date(2026, 4, 10, 17, 45)).greeting, 'Selamat sore');
  });

  it('returns Selamat malam between 18:00 and 03:59', () => {
    assert.equal(getTimeBasedGreeting(new Date(2026, 4, 10, 18, 0)).period, 'night');
    assert.equal(getTimeBasedGreeting(new Date(2026, 4, 10, 22, 0)).greeting, 'Selamat malam');
    assert.equal(getTimeBasedGreeting(new Date(2026, 4, 10, 0, 15)).period, 'night');
    assert.equal(getTimeBasedGreeting(new Date(2026, 4, 10, 3, 59)).greeting, 'Selamat malam');
  });
});

describe('buildCashierGreeting', () => {
  it('combines greeting, logged-in user name, role, and shift cleanly', () => {
    const model = buildCashierGreeting({
      fullName: 'Nadia Kusuma',
      username: 'nadia',
      role: 'cashier',
      shift: 'Shift Pagi (08:00 - 16:00)',
      shopName: 'BrewFlow Coffee',
      date: new Date(2026, 4, 10, 9, 15),
    });

    assert.equal(model.period, 'morning');
    assert.equal(model.greetingPrefix, 'Selamat pagi,');
    assert.equal(model.displayName, 'Nadia Kusuma');
    assert.equal(model.fullGreeting, 'Selamat pagi, Nadia Kusuma');
    assert.equal(model.metaText, 'Kasir · Shift Pagi (08:00 - 16:00)');
    assert.equal(model.welcomeToastTitle, 'Selamat pagi, Nadia Kusuma');
  });

  it('falls back to shopName when shift is empty', () => {
    const model = buildCashierGreeting({
      fullName: 'Owner BrewFlow',
      role: 'owner',
      shift: '',
      shopName: 'BrewFlow Roastery',
      date: new Date(2026, 4, 10, 16, 0),
    });

    assert.equal(model.fullGreeting, 'Selamat sore, Owner BrewFlow');
    assert.equal(model.metaText, 'Owner · BrewFlow Roastery');
  });
});
