'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const ciphers = require('../init/ciphers');

describe('init/ciphers AEAD-2022 & smooth migration', () => {
  it('identifies AEAD-2022 and legacy stream ciphers and required key lengths', () => {
    assert.deepEqual(ciphers.AEAD_2022_METHODS, [
      '2022-blake3-aes-256-gcm',
      '2022-blake3-aes-128-gcm',
      '2022-blake3-chacha20-poly1305',
      '2022-blake3-chacha8-poly1305',
    ]);
    assert.equal(ciphers.isAead2022('2022-blake3-aes-256-gcm'), true);
    assert.equal(ciphers.isAead2022('2022-blake3-aes-128-gcm'), true);
    assert.equal(ciphers.isAead2022('aes-256-gcm'), false);
    assert.equal(ciphers.isLegacyStreamCipher('aes-256-cfb'), true);
    assert.equal(ciphers.isLegacyStreamCipher('2022-blake3-aes-256-gcm'), false);

    assert.equal(ciphers.getRequiredKeyBytes('2022-blake3-aes-256-gcm'), 32);
    assert.equal(ciphers.getRequiredKeyBytes('2022-blake3-chacha20-poly1305'), 32);
    assert.equal(ciphers.getRequiredKeyBytes('2022-blake3-chacha8-poly1305'), 32);
    assert.equal(ciphers.getRequiredKeyBytes('2022-blake3-aes-128-gcm'), 16);
    assert.equal(ciphers.getRequiredKeyBytes('aes-256-gcm'), null);
  });

  it('generates and validates canonical Base64 keys strictly', () => {
    const key16 = ciphers.generateAead2022Key('2022-blake3-aes-128-gcm');
    const key32 = ciphers.generateAead2022Key('2022-blake3-aes-256-gcm');

    assert.equal(Buffer.from(key16, 'base64').length, 16);
    assert.equal(Buffer.from(key32, 'base64').length, 32);
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-128-gcm', key16), true);
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-256-gcm', key32), true);
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-chacha20-poly1305', key32), true);

    // Cross-length mismatch
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-256-gcm', key16), false);
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-128-gcm', key32), false);

    // Short passwords, missing padding, URL-safe base64, and non-strings
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-256-gcm', '123456'), false);
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-256-gcm', key32.replace(/=+$/, '')), false);
    const nonCanonicalPadding = key32.slice(0, -2) + 'B=';
    if (nonCanonicalPadding !== key32) {
      assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-256-gcm', nonCanonicalPadding), false);
    }
    const urlSafe = Buffer.alloc(32, 0xfb).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-256-gcm', urlSafe), false);
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-256-gcm', null), false);
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-256-gcm', 123456), false);
    assert.equal(ciphers.isValidAead2022Key('aes-256-gcm', key32), false);
  });

  it('derives deterministic valid AEAD-2022 keys from legacy passwords', () => {
    const k1 = ciphers.deriveAead2022KeyFromPassword('legacyPass', '2022-blake3-aes-256-gcm');
    const k2 = ciphers.deriveAead2022KeyFromPassword('legacyPass', '2022-blake3-aes-256-gcm');
    const k3 = ciphers.deriveAead2022KeyFromPassword('otherPass', '2022-blake3-aes-256-gcm');
    const k128 = ciphers.deriveAead2022KeyFromPassword('legacyPass', '2022-blake3-aes-128-gcm');

    assert.equal(k1, k2);
    assert.notEqual(k1, k3);
    assert.notEqual(k1, k128);
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-256-gcm', k1), true);
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-128-gcm', k128), true);
  });

  it('resolves smooth fallback and upgraded methods accurately', () => {
    const key32 = ciphers.generateAead2022Key('2022-blake3-aes-256-gcm');
    const key16 = ciphers.generateAead2022Key('2022-blake3-aes-128-gcm');

    // Legacy short-password account on an AEAD-2022 server -> smooth fallback to aes-256-gcm
    assert.deepEqual(
      ciphers.resolveEffectiveMethod(
        { password: 'short-legacy-password', method: null },
        { method: '2022-blake3-aes-256-gcm' }
      ),
      {
        method: 'aes-256-gcm',
        targetMethod: '2022-blake3-aes-256-gcm',
        isFallback: true,
        needsUpgrade: true,
      }
    );

    // Inheriting AEAD-2022 server method with valid 32B key
    assert.deepEqual(
      ciphers.resolveEffectiveMethod(
        { password: key32, method: 'inherit' },
        { method: '2022-blake3-aes-256-gcm' }
      ),
      {
        method: '2022-blake3-aes-256-gcm',
        targetMethod: '2022-blake3-aes-256-gcm',
        isFallback: false,
        needsUpgrade: false,
      }
    );

    // Per-account AEAD-2022 override on legacy aes-256-gcm server
    assert.deepEqual(
      ciphers.resolveEffectiveMethod(
        { password: key16, method: '2022-blake3-aes-128-gcm' },
        { method: 'aes-256-gcm' }
      ),
      {
        method: '2022-blake3-aes-128-gcm',
        targetMethod: '2022-blake3-aes-128-gcm',
        isFallback: false,
        needsUpgrade: false,
      }
    );

    // Legacy account on legacy aes-256-gcm server
    assert.deepEqual(
      ciphers.resolveEffectiveMethod(
        { password: 'short-legacy-password', method: null },
        { method: 'aes-256-gcm' }
      ),
      {
        method: 'aes-256-gcm',
        targetMethod: '2022-blake3-aes-256-gcm',
        isFallback: false,
        needsUpgrade: true,
      }
    );
  });

  it('enforces one-way AEAD-2022 transitions and blocks downgrades or legacy switching', () => {
    // Legacy accounts/servers can keep their exact current method
    assert.equal(ciphers.validateMethodTransition('inherit', 'inherit').ok, true);
    assert.equal(ciphers.validateMethodTransition(null, 'inherit').ok, true);
    assert.equal(ciphers.validateMethodTransition('aes-256-gcm', 'aes-256-gcm').ok, true);
    assert.equal(ciphers.validateMethodTransition('aes-256-cfb', 'aes-256-cfb').ok, true);

    // Legacy accounts/servers can upgrade one-way to any AEAD-2022 method
    for (const target of ciphers.AEAD_2022_METHODS) {
      assert.equal(ciphers.validateMethodTransition('inherit', target).ok, true);
      assert.equal(ciphers.validateMethodTransition(null, target).ok, true);
      assert.equal(ciphers.validateMethodTransition('aes-256-gcm', target).ok, true);
      assert.equal(ciphers.validateMethodTransition('aes-256-cfb', target).ok, true);
    }

    // Legacy accounts/servers cannot switch to a different insecure/legacy method
    for (const [curr, next] of [
      ['inherit', 'aes-256-gcm'],
      ['aes-256-gcm', 'chacha20-ietf-poly1305'],
      ['aes-256-cfb', 'aes-256-gcm'],
      ['aes-256-gcm', 'inherit'],
    ]) {
      const res = ciphers.validateMethodTransition(curr, next);
      assert.equal(res.ok, false);
      assert.equal(res.code, 'NON_AEAD2022_FORBIDDEN');
    }

    // AEAD-2022 accounts/servers can switch among all AEAD-2022 ciphers freely
    for (const curr of ciphers.AEAD_2022_METHODS) {
      for (const next of ciphers.AEAD_2022_METHODS) {
        assert.equal(ciphers.validateMethodTransition(curr, next).ok, true);
      }
    }

    // AEAD-2022 accounts/servers can never downgrade back to legacy ciphers or inherit
    for (const curr of ciphers.AEAD_2022_METHODS) {
      for (const downgraded of ['aes-256-gcm', 'aes-128-gcm', 'chacha20-ietf-poly1305', 'aes-256-cfb', 'inherit', '']) {
        const res = ciphers.validateMethodTransition(curr, downgraded);
        assert.equal(res.ok, false);
        assert.equal(res.code, 'DOWNGRADE_FORBIDDEN');
      }
    }
  });
});
