'use strict';

const log4js = require('log4js');
const Redis = require('ioredis');

const logger = log4js.getLogger('system');
const configService = appRequire('services/config');
const redisConfig = typeof configService.get === 'function' ? configService.get('redis') : undefined;

const globToRegExp = pattern => {
  const escaped = String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const regexStr = '^' + escaped.replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
  return new RegExp(regexStr);
};

const createMemoryRedis = () => {
  const entries = new Map();

  const getAliveEntry = key => {
    const k = String(key);
    const entry = entries.get(k);
    if (!entry) {
      return null;
    }
    if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
      entries.delete(k);
      return null;
    }
    return entry;
  };

  const flattenKeys = args => {
    const out = [];
    for (const arg of args) {
      if (Array.isArray(arg)) {
        for (const item of arg) {
          out.push(String(item));
        }
      } else if (arg !== undefined && arg !== null) {
        out.push(String(arg));
      }
    }
    return out;
  };

  return {
    async get(key) {
      const entry = getAliveEntry(key);
      if (!entry || entry.type !== 'string') {
        return null;
      }
      return entry.value;
    },

    async set(key, value, ...args) {
      const k = String(key);
      const val = String(value);
      let ttlMs = null;
      let mode = null;

      for (let i = 0; i < args.length; i += 1) {
        const opt = String(args[i]).toUpperCase();
        if (opt === 'EX' && i + 1 < args.length) {
          ttlMs = Number(args[i + 1]) * 1000;
          i += 1;
        } else if (opt === 'PX' && i + 1 < args.length) {
          ttlMs = Number(args[i + 1]);
          i += 1;
        } else if (opt === 'NX' || opt === 'XX') {
          mode = opt;
        }
      }

      const existing = getAliveEntry(k);
      if (mode === 'NX' && existing) {
        return null;
      }
      if (mode === 'XX' && !existing) {
        return null;
      }
      if (ttlMs !== null && ttlMs <= 0) {
        entries.delete(k);
        return 'OK';
      }
      entries.set(k, {
        type: 'string',
        value: val,
        expiresAt: ttlMs !== null && Number.isFinite(ttlMs) ? Date.now() + ttlMs : null,
      });
      return 'OK';
    },

    async setnx(key, value) {
      const k = String(key);
      if (getAliveEntry(k)) {
        return 0;
      }
      entries.set(k, {
        type: 'string',
        value: String(value),
        expiresAt: null,
      });
      return 1;
    },

    async expire(key, seconds) {
      const k = String(key);
      const entry = getAliveEntry(k);
      if (!entry) {
        return 0;
      }
      const sec = Number(seconds);
      if (!Number.isFinite(sec) || sec <= 0) {
        entries.delete(k);
        return 1;
      }
      entry.expiresAt = Date.now() + sec * 1000;
      return 1;
    },

    async ttl(key) {
      const entry = getAliveEntry(key);
      if (!entry) {
        return -2;
      }
      if (entry.expiresAt === null) {
        return -1;
      }
      return Math.max(0, Math.ceil((entry.expiresAt - Date.now()) / 1000));
    },

    async del(...args) {
      let deleted = 0;
      for (const k of flattenKeys(args)) {
        if (entries.delete(k)) {
          deleted += 1;
        }
      }
      return deleted;
    },

    async incr(key) {
      const k = String(key);
      const entry = getAliveEntry(k);
      const current = entry && entry.type === 'string' ? Number.parseInt(entry.value, 10) : 0;
      const next = (Number.isNaN(current) ? 0 : current) + 1;
      entries.set(k, {
        type: 'string',
        value: String(next),
        expiresAt: entry ? entry.expiresAt : null,
      });
      return next;
    },

    async keys(pattern = '*') {
      const regex = globToRegExp(pattern);
      const matched = [];
      for (const k of Array.from(entries.keys())) {
        if (getAliveEntry(k) && regex.test(k)) {
          matched.push(k);
        }
      }
      return matched;
    },

    async mget(...args) {
      const out = [];
      for (const k of flattenKeys(args)) {
        const entry = getAliveEntry(k);
        out.push(entry && entry.type === 'string' ? entry.value : null);
      }
      return out;
    },

    async sadd(key, ...args) {
      const k = String(key);
      let entry = getAliveEntry(k);
      if (!entry || entry.type !== 'set') {
        entry = { type: 'set', value: new Set(), expiresAt: entry ? entry.expiresAt : null };
        entries.set(k, entry);
      }
      let added = 0;
      for (const item of flattenKeys(args)) {
        if (!entry.value.has(item)) {
          entry.value.add(item);
          added += 1;
        }
      }
      return added;
    },

    async scard(key) {
      const entry = getAliveEntry(key);
      if (!entry || entry.type !== 'set') {
        return 0;
      }
      return entry.value.size;
    },

    async lpush(key, ...args) {
      const k = String(key);
      let entry = getAliveEntry(k);
      if (!entry || entry.type !== 'list') {
        entry = { type: 'list', value: [], expiresAt: entry ? entry.expiresAt : null };
        entries.set(k, entry);
      }
      for (const item of flattenKeys(args)) {
        entry.value.unshift(item);
      }
      return entry.value.length;
    },

    async lpop(key) {
      const entry = getAliveEntry(key);
      if (!entry || entry.type !== 'list' || entry.value.length === 0) {
        return null;
      }
      return entry.value.shift();
    },

    async rpop(key) {
      const entry = getAliveEntry(key);
      if (!entry || entry.type !== 'list' || entry.value.length === 0) {
        return null;
      }
      return entry.value.pop();
    },

    async llen(key) {
      const entry = getAliveEntry(key);
      if (!entry || entry.type !== 'list') {
        return 0;
      }
      return entry.value.length;
    },

    async quit() {
      entries.clear();
      return 'OK';
    },

    disconnect() {
      entries.clear();
    },
  };
};

const createResilientRedis = () => {
  const memoryStore = createMemoryRedis();
  if (
    redisConfig === false ||
    (redisConfig && redisConfig.mode === 'memory') ||
    process.env.SSMGR_MEMORY_REDIS === '1'
  ) {
    return memoryStore;
  }

  const client = new Redis({
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 2000,
    retryStrategy: times => (times > 3 ? null : Math.min(times * 200, 1000)),
    ...(redisConfig && typeof redisConfig === 'object' ? redisConfig : {}),
  });

  let warned = false;
  client.on('error', err => {
    if (!warned) {
      warned = true;
      logger.warn(`Redis unavailable (${ err.message || err }), using in-memory fallback store.`);
    }
  });

  const waitForInitialReady = () => {
    if (client.status === 'ready') {
      return Promise.resolve(true);
    }
    if (client.status !== 'connecting' && client.status !== 'wait') {
      return Promise.resolve(false);
    }
    return new Promise(resolve => {
      let settled = false;
      const finish = ok => {
        if (settled) { return; }
        settled = true;
        clearTimeout(timer);
        client.removeListener('ready', onReady);
        client.removeListener('error', onFail);
        client.removeListener('end', onFail);
        resolve(ok);
      };
      const onReady = () => finish(true);
      const onFail = () => finish(false);
      const timer = setTimeout(() => finish(client.status === 'ready'), 400);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }
      client.once('ready', onReady);
      client.once('error', onFail);
      client.once('end', onFail);
    });
  };

  const methods = [
    'get',
    'set',
    'setnx',
    'expire',
    'ttl',
    'del',
    'incr',
    'keys',
    'mget',
    'sadd',
    'scard',
    'lpush',
    'lpop',
    'rpop',
    'llen',
  ];

  const wrapper = {};
  for (const method of methods) {
    wrapper[method] = async (...args) => {
      const ready = client.status === 'ready' || await waitForInitialReady();
      if (ready && client.status === 'ready') {
        try {
          return await client[method](...args);
        } catch (err) {
          if (!warned) {
            warned = true;
            logger.warn(`Redis command ${ method } failed (${ err.message || err }), using in-memory fallback store.`);
          }
        }
      }
      return memoryStore[method](...args);
    };
  }

  wrapper.quit = async () => {
    await memoryStore.quit();
    try {
      if (client.status !== 'end') {
        return await client.quit();
      }
    } catch {
      client.disconnect();
    }
    return 'OK';
  };

  wrapper.disconnect = () => {
    memoryStore.disconnect();
    try {
      client.disconnect();
    } catch {
      // ignore disconnect errors during teardown
    }
  };

  return wrapper;
};

exports.redis = createResilientRedis();
