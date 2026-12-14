'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const managerProtocol = require('../init/managerProtocol');

describe('init/managerProtocol SSM2 cryptography & rate limiting', () => {
  it('generates high-entropy secrets and assesses password strength accurately', () => {
    const generated = managerProtocol.generateStrongPassword(24);
    assert.equal(generated.length, 32);
    assert.equal(/^[A-Za-z0-9_-]{32}$/.test(generated), true);

    const strong = managerProtocol.assessPasswordStrength(generated);
    assert.equal(strong.level, 'strong');
    assert.equal(strong.score, 3);

    assert.equal(managerProtocol.assessPasswordStrength('123456').level, 'weak');
    assert.equal(managerProtocol.assessPasswordStrength('password').level, 'weak');
    assert.equal(managerProtocol.assessPasswordStrength('abc').level, 'weak');
    assert.equal(managerProtocol.assessPasswordStrength('aaaaaaaaaaaa').level, 'weak');
    assert.equal(managerProtocol.assessPasswordStrength('Abcd1234!@').level, 'medium');
  });

  it('derives deterministic scrypt PSKs with memoized Promise caching', async () => {
    const pwd = 'TestManagerSecret!2026';
    const [k1, k2, k3] = await Promise.all([
      managerProtocol.derivePsk(pwd),
      managerProtocol.derivePsk(pwd),
      managerProtocol.derivePsk('DifferentSecret!2026'),
    ]);
    assert.equal(Buffer.isBuffer(k1), true);
    assert.equal(k1.length, 32);
    assert.equal(k1.equals(k2), true);
    assert.equal(k1.equals(k3), false);
    assert.strictEqual(managerProtocol.derivePsk(pwd), managerProtocol.derivePsk(pwd));
  });

  it('completes X25519 handshake, derives mutual MACs, and rejects tampered ciphertext or AAD', async () => {
    const psk = await managerProtocol.derivePsk('StrongSharedSecret#2026');
    const clientHello = managerProtocol.buildClientHello();
    assert.equal(clientHello.packet.length, managerProtocol.CLIENT_HELLO_LEN);
    const parsedClientHello = managerProtocol.parseClientHello(clientHello.packet);
    assert.equal(parsedClientHello.cNonce.equals(clientHello.cNonce), true);
    assert.equal(parsedClientHello.cPub.equals(clientHello.cPub), true);

    const srvKeys = managerProtocol.generateEphemeralKeyPair();
    const sNonce = crypto.randomBytes(16);
    const sTimeBuf = Buffer.alloc(8);
    sTimeBuf.writeBigUInt64BE(BigInt(Date.now()), 0);

    const srvShared = managerProtocol.computeSharedSecret(srvKeys.privateKey, parsedClientHello.cPub);
    const cliShared = managerProtocol.computeSharedSecret(clientHello.cPriv, srvKeys.publicKeyRaw);
    assert.equal(srvShared.equals(cliShared), true);

    const srvSession = managerProtocol.deriveSessionKeys({
      psk,
      sharedSecret: srvShared,
      cNonce: parsedClientHello.cNonce,
      cPub: parsedClientHello.cPub,
      sNonce,
      sPub: srvKeys.publicKeyRaw,
      sTimeBuf,
    });

    const serverHello = managerProtocol.buildServerHello({
      sNonce,
      sPub: srvKeys.publicKeyRaw,
      sTimeBuf,
      serverMac: srvSession.serverMac,
    });
    assert.equal(serverHello.length, managerProtocol.SERVER_HELLO_LEN);
    const parsedSh = managerProtocol.parseServerHello(serverHello);

    const cliSession = managerProtocol.deriveSessionKeys({
      psk,
      sharedSecret: cliShared,
      cNonce: clientHello.cNonce,
      cPub: clientHello.cPub,
      sNonce: parsedSh.sNonce,
      sPub: parsedSh.sPub,
      sTimeBuf: parsedSh.sTimeBuf,
    });

    assert.equal(cliSession.serverMac.equals(parsedSh.serverMac), true);
    assert.equal(cliSession.clientMac.equals(srvSession.clientMac), true);
    assert.equal(cliSession.kC2S.equals(srvSession.kC2S), true);
    assert.equal(cliSession.kS2C.equals(srvSession.kS2C), true);

    // Reject zero/low-order X25519 keys
    assert.throws(
      () => managerProtocol.computeSharedSecret(clientHello.cPriv, Buffer.alloc(32, 0)),
      /Invalid X25519|failed during derivation/
    );

    const aad = Buffer.concat([Buffer.from('c2s:'), cliSession.transcriptHash]);
    const payload = { ts: Date.now(), id: 'req-123', body: { command: 'add', port: 10088, password: 'secret' } };
    const framed = managerProtocol.encryptFrame(cliSession.kC2S, payload, aad);
    const bodyLen = framed.readUInt32BE(0);
    const body = framed.subarray(4);
    assert.equal(body.length, bodyLen);

    const decrypted = managerProtocol.decryptFrame(srvSession.kC2S, body, aad);
    assert.deepEqual(decrypted, payload);

    // Tampered ciphertext byte must fail GCM tag verification
    const tampered = Buffer.from(body);
    tampered[15] ^= 0xff;
    assert.throws(() => managerProtocol.decryptFrame(srvSession.kC2S, tampered, aad));

    // Wrong AAD must fail GCM tag verification
    assert.throws(() => managerProtocol.decryptFrame(srvSession.kC2S, body, Buffer.from('wrong-aad')));
  });

  it('tracks per-IP auth failures, normalizes IPv4-mapped IPv6, and blocks past threshold', () => {
    const limiter = managerProtocol.createAuthFailureLimiter({
      maxFailures: 3,
      windowMs: 60000,
      banMs: 60000,
    });

    assert.equal(limiter.isBlocked('::ffff:192.0.2.10'), false);
    assert.equal(limiter.recordFailure('::ffff:192.0.2.10').blocked, false);
    assert.equal(limiter.recordFailure('192.0.2.10').blocked, false);
    assert.equal(limiter.recordFailure('192.0.2.10').blocked, true);
    assert.equal(limiter.isBlocked('::ffff:192.0.2.10'), true);
    assert.equal(limiter.isBlocked('192.0.2.11'), false);

    limiter.recordSuccess('192.0.2.10');
    assert.equal(limiter.isBlocked('192.0.2.10'), false);
  });
});
