import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deriveEffectiveNotificationStatus,
  isIosDevice,
  urlBase64ToUint8Array,
} from './webPushService';

test('urlBase64ToUint8Array decodes URL-safe base64 VAPID keys accurately', () => {
  const bytes = urlBase64ToUint8Array('SGVsbG8tXz8');
  assert.equal(bytes.length, 8);
  assert.equal(Buffer.from(bytes).toString('utf8'), 'Hello-_?');
});

test('deriveEffectiveNotificationStatus keeps notifications active and never re-prompts after grant', () => {
  const ready = deriveEffectiveNotificationStatus({
    permission: 'granted',
    subscribed: true,
    serverConfigured: true,
    storedEnabled: true,
    promptDismissed: false,
    isIos: false,
    isStandalone: true,
  });
  assert.equal(ready.isEnabled, true);
  assert.equal(ready.backgroundPushReady, true);
  assert.equal(ready.shouldShowActivationPrompt, false);
  assert.equal(ready.label, 'Push latar belakang aktif');

  const storedSubscribedColdStart = deriveEffectiveNotificationStatus({
    permission: 'default',
    subscribed: true,
    serverConfigured: true,
    storedEnabled: true,
    promptDismissed: false,
    isIos: false,
    isStandalone: true,
  });
  assert.equal(storedSubscribedColdStart.isEnabled, true);
  assert.equal(storedSubscribedColdStart.shouldShowActivationPrompt, false);
});

test('deriveEffectiveNotificationStatus suppresses prompt if previously enabled or dismissed', () => {
  const prevEnabled = deriveEffectiveNotificationStatus({
    permission: 'default',
    subscribed: false,
    serverConfigured: false,
    storedEnabled: true,
    promptDismissed: false,
    isIos: false,
    isStandalone: true,
  });
  assert.equal(prevEnabled.shouldShowActivationPrompt, false);

  const fresh = deriveEffectiveNotificationStatus({
    permission: 'default',
    subscribed: false,
    serverConfigured: true,
    storedEnabled: false,
    promptDismissed: false,
    isIos: false,
    isStandalone: true,
  });
  assert.equal(fresh.shouldShowActivationPrompt, true);
});

test('isIosDevice detects iOS user agents accurately', () => {
  assert.equal(isIosDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)'), true);
  assert.equal(isIosDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8)'), false);
});
