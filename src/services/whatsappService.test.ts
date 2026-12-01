import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateWhatsAppGatewayResponse,
  isEdgeFunctionTransportFailure,
  isWhatsAppEdgeFunctionUnavailable,
  markWhatsAppEdgeFunctionUnavailable,
  resetWhatsAppEdgeFunctionCircuit,
} from './whatsappService';

test('evaluateWhatsAppGatewayResponse detects Fonnte HTTP 200 status:false as failure', () => {
  const res = evaluateWhatsAppGatewayResponse(true, {
    status: false,
    reason: 'invalid token',
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid token');
});

test('evaluateWhatsAppGatewayResponse detects Wablas HTTP 200 status:false with message as failure', () => {
  const res = evaluateWhatsAppGatewayResponse(true, {
    status: false,
    message: 'device disconnected',
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'device disconnected');
});

test('evaluateWhatsAppGatewayResponse fails closed on empty/ambiguous HTTP 200 body', () => {
  assert.equal(evaluateWhatsAppGatewayResponse(true, {}).ok, false);
  assert.equal(evaluateWhatsAppGatewayResponse(true, null).ok, false);
});

test('evaluateWhatsAppGatewayResponse detects Edge Function partial/full failure payloads', () => {
  const res = evaluateWhatsAppGatewayResponse(true, {
    success: false,
    results: [
      { targetPhone: '6281234567890', ok: false, reason: 'device not connected' },
    ],
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'device not connected');
});

test('evaluateWhatsAppGatewayResponse handles HTTP 500 error cleanly', () => {
  const res = evaluateWhatsAppGatewayResponse(false, { error: 'Gateway timeout' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'Gateway timeout');
});

test('evaluateWhatsAppGatewayResponse succeeds only when explicitly confirmed', () => {
  assert.deepEqual(evaluateWhatsAppGatewayResponse(true, { success: true, sentCount: 1 }), {
    ok: true,
  });
  assert.deepEqual(evaluateWhatsAppGatewayResponse(true, { status: true }), {
    ok: true,
  });
});

test('WhatsApp Edge Function circuit breaker detects CORS/network failures and resets cleanly', () => {
  resetWhatsAppEdgeFunctionCircuit();
  assert.equal(isWhatsAppEdgeFunctionUnavailable(), false);
  assert.equal(
    isEdgeFunctionTransportFailure('Failed to send a request to the Edge Function'),
    true
  );
  assert.equal(isEdgeFunctionTransportFailure('blocked by CORS policy'), true);
  assert.equal(isEdgeFunctionTransportFailure('invalid phone number'), false);

  markWhatsAppEdgeFunctionUnavailable('Edge Function belum dideploy');
  assert.equal(isWhatsAppEdgeFunctionUnavailable(), true);

  resetWhatsAppEdgeFunctionCircuit();
  assert.equal(isWhatsAppEdgeFunctionUnavailable(), false);
});
