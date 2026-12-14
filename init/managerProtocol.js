'use strict';

const crypto = require('crypto');

const MAGIC = Buffer.from('SSM2');
const PROTOCOL_VERSION = 0x02;
const CLIENT_HELLO_LEN = 53; // MAGIC(4) + VER(1) + cNonce(16) + cPub(32)
const SERVER_HELLO_LEN = 93; // MAGIC(4) + VER(1) + sNonce(16) + sPub(32) + sTime(8) + serverMac(32)
const CLIENT_AUTH_HEADER_LEN = 36; // clientMac(32) + frameLen(4)
const MAX_REQUEST_BYTES = 4 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const DEFAULT_CLOCK_SKEW_MS = 5 * 60 * 1000;

const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const SCRYPT_SALT = 'ssmgr-manager-psk-v2';
const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const PSK_CACHE_MAX = 256;
const pskCache = new Map();

const COMMON_WEAK_PASSWORDS = new Set([
  '123456',
  '1234567',
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password123',
  'admin',
  'admin123',
  'root',
  'ssmgr',
  'shadowsocks',
  'qwerty',
  'qwerty123',
  '000000',
  '111111',
  '666666',
  '888888',
  'abcdef',
  'abc123',
  'test',
  'changeme',
]);

const generateStrongPassword = (bytes = 24) => {
  return crypto.randomBytes(bytes).toString('base64url');
};

const assessPasswordStrength = password => {
  const raw = password === undefined || password === null ? '' : String(password);
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      level: 'weak',
      score: 1,
      minRecommendedLength: 16,
      reason: '密码不能为空',
    };
  }
  const uniqueChars = new Set(trimmed).size;
  if (COMMON_WEAK_PASSWORDS.has(trimmed.toLowerCase())) {
    return {
      level: 'weak',
      score: 1,
      minRecommendedLength: 16,
      reason: '不能使用常见弱口令',
    };
  }
  if (trimmed.length < 8) {
    return {
      level: 'weak',
      score: 1,
      minRecommendedLength: 16,
      reason: '密码长度过短（至少 8 位，建议 16 位以上随机密钥）',
    };
  }
  if (uniqueChars <= 3) {
    return {
      level: 'weak',
      score: 1,
      minRecommendedLength: 16,
      reason: '密码字符单一、熵值过低',
    };
  }

  let classes = 0;
  if (/[a-z]/.test(trimmed)) { classes += 1; }
  if (/[A-Z]/.test(trimmed)) { classes += 1; }
  if (/[0-9]/.test(trimmed)) { classes += 1; }
  if (/[^a-zA-Z0-9]/.test(trimmed)) { classes += 1; }

  if ((trimmed.length >= 16 && uniqueChars >= 8 && classes >= 3) ||
      (trimmed.length >= 24 && uniqueChars >= 10)) {
    return {
      level: 'strong',
      score: 3,
      minRecommendedLength: 16,
      reason: '高强度随机密钥',
    };
  }

  return {
    level: 'medium',
    score: 2,
    minRecommendedLength: 16,
    reason: '建议使用 16 位以上包含大小写、数字及符号的随机密钥',
  };
};

const derivePsk = password => {
  const pwd = String(password || '');
  const cacheKey = crypto.createHash('sha256').update('psk-cache:').update(pwd).digest('hex');
  const cached = pskCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const promise = new Promise((resolve, reject) => {
    crypto.scrypt(pwd, SCRYPT_SALT, 32, SCRYPT_OPTIONS, (err, derivedKey) => {
      if (err) {
        pskCache.delete(cacheKey);
        return reject(err);
      }
      resolve(Buffer.from(derivedKey));
    });
  });
  if (pskCache.size >= PSK_CACHE_MAX) {
    const oldestKey = pskCache.keys().next().value;
    if (oldestKey !== undefined) {
      pskCache.delete(oldestKey);
    }
  }
  pskCache.set(cacheKey, promise);
  return promise;
};

const generateEphemeralKeyPair = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const publicKeyRaw = Buffer.from(spki.subarray(-32));
  return { privateKey, publicKeyRaw };
};

const computeSharedSecret = (privateKey, peerPublicKeyRaw) => {
  if (!Buffer.isBuffer(peerPublicKeyRaw) || peerPublicKeyRaw.length !== 32) {
    throw new Error('Invalid X25519 public key length');
  }
  const peerPublicKey = crypto.createPublicKey({
    key: Buffer.concat([X25519_SPKI_PREFIX, peerPublicKeyRaw]),
    format: 'der',
    type: 'spki',
  });
  const secret = crypto.diffieHellman({
    privateKey,
    publicKey: peerPublicKey,
  });
  if (!secret || secret.length !== 32 || crypto.timingSafeEqual(secret, Buffer.alloc(32, 0))) {
    throw new Error('Invalid X25519 shared secret');
  }
  return secret;
};

const buildClientHello = () => {
  const cNonce = crypto.randomBytes(16);
  const { privateKey: cPriv, publicKeyRaw: cPub } = generateEphemeralKeyPair();
  const packet = Buffer.concat([
    MAGIC,
    Buffer.from([PROTOCOL_VERSION]),
    cNonce,
    cPub,
  ]);
  return { cNonce, cPriv, cPub, packet };
};

const parseClientHello = buf => {
  if (!Buffer.isBuffer(buf) || buf.length < CLIENT_HELLO_LEN) {
    throw new Error('Truncated ClientHello');
  }
  if (!buf.subarray(0, 4).equals(MAGIC) || buf[4] !== PROTOCOL_VERSION) {
    throw new Error('Invalid ClientHello header or version');
  }
  const cNonce = Buffer.from(buf.subarray(5, 21));
  const cPub = Buffer.from(buf.subarray(21, 53));
  return { cNonce, cPub };
};

const buildServerHello = ({ sNonce, sPub, sTimeBuf, serverMac }) => {
  return Buffer.concat([
    MAGIC,
    Buffer.from([PROTOCOL_VERSION]),
    sNonce,
    sPub,
    sTimeBuf,
    serverMac,
  ]);
};

const parseServerHello = buf => {
  if (!Buffer.isBuffer(buf) || buf.length < SERVER_HELLO_LEN) {
    throw new Error('Truncated ServerHello');
  }
  if (!buf.subarray(0, 4).equals(MAGIC) || buf[4] !== PROTOCOL_VERSION) {
    throw new Error('Invalid ServerHello header or version');
  }
  const sNonce = Buffer.from(buf.subarray(5, 21));
  const sPub = Buffer.from(buf.subarray(21, 53));
  const sTimeBuf = Buffer.from(buf.subarray(53, 61));
  const serverMac = Buffer.from(buf.subarray(61, 93));
  return {
    sNonce,
    sPub,
    sTimeBuf,
    sTime: Number(sTimeBuf.readBigUInt64BE(0)),
    serverMac,
  };
};

const deriveSessionKeys = ({ psk, sharedSecret, cNonce, cPub, sNonce, sPub, sTimeBuf }) => {
  const transcript = Buffer.concat([
    MAGIC,
    Buffer.from([PROTOCOL_VERSION]),
    cNonce,
    cPub,
    sNonce,
    sPub,
    sTimeBuf,
  ]);
  const transcriptHash = crypto.createHash('sha256').update(transcript).digest();
  const ikm = Buffer.concat([sharedSecret, psk]);
  const okm = Buffer.from(
    crypto.hkdfSync('sha256', ikm, transcriptHash, 'ssmgr-v2-session-subkeys', 128)
  );
  const kC2S = Buffer.from(okm.subarray(0, 32));
  const kS2C = Buffer.from(okm.subarray(32, 64));
  const serverAuthKey = okm.subarray(64, 96);
  const clientAuthKey = okm.subarray(96, 128);
  const serverMac = crypto.createHmac('sha256', serverAuthKey)
    .update(Buffer.concat([Buffer.from('server-finished:'), transcriptHash]))
    .digest();
  const clientMac = crypto.createHmac('sha256', clientAuthKey)
    .update(Buffer.concat([Buffer.from('client-finished:'), transcriptHash]))
    .digest();
  return {
    transcriptHash,
    kC2S,
    kS2C,
    serverMac,
    clientMac,
  };
};

const encryptFrame = (key, payloadObj, aadPrefixBuf = Buffer.alloc(0)) => {
  const iv = crypto.randomBytes(12);
  const aad = Buffer.concat([aadPrefixBuf, iv]);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(aad);
  const plaintext = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const body = Buffer.concat([iv, ciphertext, tag]);
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(body.length, 0);
  return Buffer.concat([lenBuf, body]);
};

const decryptFrame = (key, frameBodyBuf, aadPrefixBuf = Buffer.alloc(0)) => {
  if (!Buffer.isBuffer(frameBodyBuf) || frameBodyBuf.length < 28) {
    throw new Error('Encrypted frame too short');
  }
  const iv = frameBodyBuf.subarray(0, 12);
  const tag = frameBodyBuf.subarray(frameBodyBuf.length - 16);
  const ciphertext = frameBodyBuf.subarray(12, frameBodyBuf.length - 16);
  const aad = Buffer.concat([aadPrefixBuf, iv]);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  decipher.setAAD(aad);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(plaintext.toString('utf8'));
};

const normalizeIp = ip => {
  if (!ip) { return 'unknown'; }
  const str = String(ip).trim();
  return str.startsWith('::ffff:') ? str.slice(7) : str;
};

const createAuthFailureLimiter = (opts = {}) => {
  const maxFailures = Number(opts.maxFailures) > 0 ? Number(opts.maxFailures) : 8;
  const windowMs = Number(opts.windowMs) > 0 ? Number(opts.windowMs) : 5 * 60 * 1000;
  const banMs = Number(opts.banMs) > 0 ? Number(opts.banMs) : 5 * 60 * 1000;
  const maxEntries = Number(opts.maxEntries) > 0 ? Number(opts.maxEntries) : 4096;
  const records = new Map();

  const prune = now => {
    for (const [k, rec] of records.entries()) {
      const expiredBlock = rec.blockedUntil && rec.blockedUntil <= now;
      const expiredWindow = !rec.blockedUntil && (now - rec.windowStart > windowMs);
      if (expiredBlock || expiredWindow) {
        records.delete(k);
      }
    }
    while (records.size >= maxEntries) {
      const oldest = records.keys().next().value;
      if (oldest === undefined) { break; }
      records.delete(oldest);
    }
  };

  const isBlocked = ip => {
    const key = normalizeIp(ip);
    const rec = records.get(key);
    if (!rec) { return false; }
    const now = Date.now();
    if (rec.blockedUntil > now) {
      return true;
    }
    if (rec.blockedUntil && rec.blockedUntil <= now) {
      records.delete(key);
    }
    return false;
  };

  const recordFailure = ip => {
    const key = normalizeIp(ip);
    const now = Date.now();
    if (records.size >= maxEntries) {
      prune(now);
    }
    let rec = records.get(key);
    if (!rec || (!rec.blockedUntil && now - rec.windowStart > windowMs)) {
      rec = { count: 0, windowStart: now, blockedUntil: 0 };
    }
    rec.count += 1;
    if (rec.count >= maxFailures) {
      rec.blockedUntil = now + banMs;
      records.set(key, rec);
      return { blocked: true, count: rec.count };
    }
    records.set(key, rec);
    return { blocked: false, count: rec.count };
  };

  const recordSuccess = ip => {
    records.delete(normalizeIp(ip));
  };

  return {
    isBlocked,
    recordFailure,
    recordSuccess,
    normalizeIp,
  };
};

module.exports = {
  MAGIC,
  PROTOCOL_VERSION,
  CLIENT_HELLO_LEN,
  SERVER_HELLO_LEN,
  CLIENT_AUTH_HEADER_LEN,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  DEFAULT_CLOCK_SKEW_MS,
  generateStrongPassword,
  assessPasswordStrength,
  derivePsk,
  generateEphemeralKeyPair,
  computeSharedSecret,
  buildClientHello,
  parseClientHello,
  buildServerHello,
  parseServerHello,
  deriveSessionKeys,
  encryptFrame,
  decryptFrame,
  createAuthFailureLimiter,
};
