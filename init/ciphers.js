'use strict';

const crypto = require('crypto');

const AEAD_2022_CIPHERS = {
  '2022-blake3-aes-256-gcm': {
    name: '2022-blake3-aes-256-gcm',
    keyBytes: 32,
    category: 'aead-2022',
    recommended: true,
  },
  '2022-blake3-aes-128-gcm': {
    name: '2022-blake3-aes-128-gcm',
    keyBytes: 16,
    category: 'aead-2022',
    recommended: true,
  },
  '2022-blake3-chacha20-poly1305': {
    name: '2022-blake3-chacha20-poly1305',
    keyBytes: 32,
    category: 'aead-2022',
    recommended: true,
  },
};

const REMOVED_AEAD_2022_METHODS = [
  '2022-blake3-chacha8-poly1305',
  '2022-blake3-chacha12-poly1305',
];

const MODERN_AEAD_METHODS = [
  'aes-256-gcm',
  'aes-128-gcm',
  'chacha20-ietf-poly1305',
  'xchacha20-ietf-poly1305',
];

const LEGACY_STREAM_METHODS = [
  'aes-256-cfb',
  'aes-192-cfb',
  'aes-128-cfb',
  'aes-256-ctr',
  'aes-192-ctr',
  'aes-128-ctr',
  'chacha20-ietf',
  'chacha20',
  'rc4-md5',
  'bf-cfb',
  'camellia-256-cfb',
  'camellia-192-cfb',
  'camellia-128-cfb',
  'salsa20',
];

const AEAD_2022_METHODS = Object.keys(AEAD_2022_CIPHERS);
const ALL_METHODS = [
  ...AEAD_2022_METHODS,
  ...MODERN_AEAD_METHODS,
  ...LEGACY_STREAM_METHODS,
];

const DEFAULT_FALLBACK_METHOD = 'aes-256-gcm';
const DEFAULT_2022_METHOD = '2022-blake3-aes-256-gcm';

const isAead2022 = method => {
  return Boolean(method && Object.prototype.hasOwnProperty.call(AEAD_2022_CIPHERS, method));
};

const isLegacyStreamCipher = method => {
  return LEGACY_STREAM_METHODS.includes(method);
};

const getRequiredKeyBytes = method => {
  return isAead2022(method) ? AEAD_2022_CIPHERS[method].keyBytes : null;
};

const isValidAead2022Key = (method, password) => {
  const bytes = getRequiredKeyBytes(method);
  if (!bytes) { return false; }
  if (typeof password !== 'string') { return false; }
  const trimmed = password.trim();
  if (!trimmed || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    return false;
  }
  const buf = Buffer.from(trimmed, 'base64');
  return buf.length === bytes && buf.toString('base64') === trimmed;
};

const generateAead2022Key = (method = DEFAULT_2022_METHOD) => {
  const bytes = getRequiredKeyBytes(method) || 32;
  return crypto.randomBytes(bytes).toString('base64');
};

const deriveAead2022KeyFromPassword = (password, method = DEFAULT_2022_METHOD, salt = 'ssmgr-aead-2022-v1') => {
  const bytes = getRequiredKeyBytes(method) || 32;
  const derived = crypto.scryptSync(String(password || ''), salt, bytes);
  return Buffer.from(derived).toString('base64');
};

const resolveEffectiveMethod = (account, server, fallbackMethod = DEFAULT_FALLBACK_METHOD) => {
  const accountMethod = account && account.method && account.method !== 'inherit' ? account.method : null;
  const serverMethod = server && server.method ? server.method : fallbackMethod;
  const targetMethod = accountMethod || serverMethod || fallbackMethod;

  if (REMOVED_AEAD_2022_METHODS.includes(targetMethod)) {
    const mappedMethod = '2022-blake3-chacha20-poly1305';
    if (account && isValidAead2022Key(mappedMethod, account.password)) {
      return {
        method: mappedMethod,
        targetMethod: mappedMethod,
        isFallback: false,
        needsUpgrade: true,
      };
    }
    const safeFallback = (isAead2022(serverMethod) || REMOVED_AEAD_2022_METHODS.includes(serverMethod))
      ? fallbackMethod
      : (serverMethod || fallbackMethod);
    return {
      method: safeFallback,
      targetMethod: mappedMethod,
      isFallback: true,
      needsUpgrade: true,
    };
  }

  if (isAead2022(targetMethod)) {
    if (account && isValidAead2022Key(targetMethod, account.password)) {
      return {
        method: targetMethod,
        targetMethod,
        isFallback: false,
        needsUpgrade: false,
      };
    }
    const safeFallback = (isAead2022(serverMethod) || REMOVED_AEAD_2022_METHODS.includes(serverMethod))
      ? fallbackMethod
      : (serverMethod || fallbackMethod);
    return {
      method: safeFallback,
      targetMethod,
      isFallback: true,
      needsUpgrade: true,
    };
  }

  return {
    method: targetMethod,
    targetMethod: DEFAULT_2022_METHOD,
    isFallback: false,
    needsUpgrade: true,
  };
};

const validateMethodTransition = (currentMethod, nextMethod) => {
  const curr = (currentMethod && currentMethod !== 'inherit') ? currentMethod : null;
  const next = (nextMethod && nextMethod !== 'inherit') ? nextMethod : null;
  if (isAead2022(curr) || REMOVED_AEAD_2022_METHODS.includes(curr)) {
    if (!isAead2022(next)) {
      return {
        ok: false,
        code: 'DOWNGRADE_FORBIDDEN',
        reason: '已启用 AEAD-2022 加密（或原加密算法已停用），仅支持切换至标准 AEAD-2022 加密方式',
      };
    }
    return { ok: true };
  }
  if (next === curr) {
    return { ok: true };
  }
  if (!isAead2022(next)) {
    return {
      ok: false,
      code: 'NON_AEAD2022_FORBIDDEN',
      reason: '仅支持选择 AEAD-2022 加密方式，不支持切换为旧版不安全加密',
    };
  }
  return { ok: true };
};

module.exports = {
  AEAD_2022_CIPHERS,
  AEAD_2022_METHODS,
  REMOVED_AEAD_2022_METHODS,
  MODERN_AEAD_METHODS,
  LEGACY_STREAM_METHODS,
  ALL_METHODS,
  DEFAULT_FALLBACK_METHOD,
  DEFAULT_2022_METHOD,
  isAead2022,
  isLegacyStreamCipher,
  getRequiredKeyBytes,
  isValidAead2022Key,
  generateAead2022Key,
  deriveAead2022KeyFromPassword,
  resolveEffectiveMethod,
  validateMethodTransition,
};
