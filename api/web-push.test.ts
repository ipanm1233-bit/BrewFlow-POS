import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeSubscriptionId,
  isValidPushEndpoint,
  resolveVapidConfig,
  validatePushSubscriptionPayload,
} from './web-push';

test('isValidPushEndpoint accepts valid HTTPS push endpoints and blocks HTTP/localhost/private IPs', () => {
  assert.equal(isValidPushEndpoint('https://fcm.googleapis.com/fcm/send/abc1234567890'), true);
  assert.equal(isValidPushEndpoint('https://web.push.apple.com/Q1234567890abcdef'), true);
  assert.equal(isValidPushEndpoint('http://fcm.googleapis.com/fcm/send/abc1234567890'), false);
  assert.equal(isValidPushEndpoint('https://localhost:3000/push/abc1234567890'), false);
  assert.equal(isValidPushEndpoint('https://127.0.0.1/push/abc1234567890'), false);
  assert.equal(isValidPushEndpoint('https://192.168.1.10/push/abc1234567890'), false);
  assert.equal(isValidPushEndpoint('https://169.254.169.254/latest/meta-data/'), false);
});

test('validatePushSubscriptionPayload validates endpoint and encryption keys cleanly', () => {
  const valid = validatePushSubscriptionPayload({
    endpoint: 'https://fcm.googleapis.com/fcm/send/test-device-endpoint-xyz',
    keys: {
      p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
      auth: 'tBHItJI5svbpez7KI4CCXg',
    },
  });
  assert.ok(valid);
  assert.equal(valid?.endpoint, 'https://fcm.googleapis.com/fcm/send/test-device-endpoint-xyz');

  assert.equal(validatePushSubscriptionPayload({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'short', auth: 'short' } }), null);
  assert.equal(validatePushSubscriptionPayload(null), null);
});

test('computeSubscriptionId returns deterministic prefix-scoped id', () => {
  const id1 = computeSubscriptionId('https://fcm.googleapis.com/fcm/send/device-a');
  const id2 = computeSubscriptionId('https://fcm.googleapis.com/fcm/send/device-a');
  const id3 = computeSubscriptionId('https://fcm.googleapis.com/fcm/send/device-b');
  assert.equal(id1, id2);
  assert.notEqual(id1, id3);
  assert.ok(id1.startsWith('push_'));
});

test('resolveVapidConfig detects configured VAPID keys and derives subject safely', () => {
  const unconfigured = resolveVapidConfig({});
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.publicKey, null);

  const configured = resolveVapidConfig({
    VAPID_PUBLIC_KEY: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    VAPID_PRIVATE_KEY: '1234567890abcdef1234567890abcdef1234567890ab',
    VAPID_SUBJECT: 'mailto:owner@brewflow.pos',
  });
  assert.equal(configured.configured, true);
  assert.equal(configured.subject, 'mailto:owner@brewflow.pos');
});
