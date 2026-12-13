import test from 'node:test';
import assert from 'node:assert/strict';
import { createCryptoService, generateSessionToken, hashSessionToken } from './crypto.ts';

test('AES-256-GCM encrypt/decrypt roundtrip with hex key', () => {
  const hexKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const svc = createCryptoService(hexKey);
  assert.equal(svc.isKeyConfigured, true);
  assert.equal(svc.warning, null);

  const secret = 'sk_live_51N9xYzSecretKey9988';
  const enc1 = svc.encrypt(secret);
  const enc2 = svc.encrypt(secret);

  assert.notEqual(enc1, enc2, 'Each encryption must use a unique random IV');
  assert.equal(svc.decrypt(enc1), secret);
  assert.equal(svc.decrypt(enc2), secret);
  assert.equal(svc.maskTail(enc1), '••••9988');
});

test('AES-256-GCM detects tampered ciphertext via auth tag', () => {
  const svc = createCryptoService('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
  const enc = svc.encrypt('whsec_super_secret');
  const parts = enc.split(':');
  // Tamper with ciphertext character
  const lastChar = parts[3].slice(-1) === 'A' ? 'B' : 'A';
  parts[3] = parts[3].slice(0, -1) + lastChar;
  const tampered = parts.join(':');

  assert.equal(svc.decrypt(tampered), null);
});

test('Fallback key emits warning instead of crashing when env key is absent', () => {
  const svc = createCryptoService(undefined);
  assert.equal(svc.isKeyConfigured, false);
  assert.ok(svc.warning && svc.warning.includes('MASTER_ENCRYPTION_KEY'));

  const enc = svc.encrypt('smtp-password-1234');
  assert.equal(svc.decrypt(enc), 'smtp-password-1234');
});

test('Session token generation and SHA-256 hashing', () => {
  const token = generateSessionToken();
  assert.ok(token.length >= 32);
  const h1 = hashSessionToken(token);
  const h2 = hashSessionToken(token);
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);
});
