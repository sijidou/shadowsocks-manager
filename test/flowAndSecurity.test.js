'use strict';

process.env.SSMGR_MEMORY_REDIS = '1';
global.__SSMGR_TEST_NO_AUTOSTART__ = true;

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const _ = require('lodash');
const moment = require('moment');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ssmgr-unit-'));
const dbFile = path.join(tmpDir, 'unit.sqlite');

require('../init/utils');

const configPath = require.resolve('../services/config');
const mockCfg = {
  type: 'm',
  db: dbFile,
  redis: false,
  shadowsocks: { address: '127.0.0.1:6001' },
  manager: { address: '127.0.0.1:6002', password: 'test-manager-password' },
  plugins: {
    webgui: {},
    email: { type: 'smtp', host: '127.0.0.1', port: 2525, username: 'u', password: 'p' },
  },
};

require.cache[configPath] = {
  id: configPath,
  filename: configPath,
  loaded: true,
  exports: {
    all: () => mockCfg,
    get: p => _.get(mockCfg, p),
    set: (p, v) => _.set(mockCfg, p, v),
  },
};

const { knex } = appRequire('init/knex');
const ciphers = appRequire('init/ciphers');
const managerProtocol = appRequire('init/managerProtocol');
const ss = appRequire('services/shadowsocks');
const flowModule = appRequire('plugins/flowSaver/flow');
const userMod = appRequire('plugins/user/index');
const emailPlugin = appRequire('plugins/email/index');
const validatorMiddleware = appRequire('plugins/webgui/server/validator');
const manager = appRequire('services/manager');

after(async () => {
  await knex.destroy();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('services/shadowsocks flow calculation and parsing', () => {
  it('handles compareWithLastFlow baseline, deltas, resets, new ports, and stale ports', async () => {
    assert.deepEqual(await ss.compareWithLastFlow({ 8388: 1000 }, null), {});

    assert.deepEqual(
      await ss.compareWithLastFlow({ 8388: 1500, 8389: 400 }, { 8388: 1000 }),
      { 8388: 500, 8389: 400 }
    );

    // Daemon restart resets port counter below previous baseline
    assert.deepEqual(
      await ss.compareWithLastFlow({ 8388: 250 }, { 8388: 1000 }),
      { 8388: 250 }
    );

    // 30 identical ticks above 5 GB trigger stale-port restart callback
    const stalePorts = [];
    const huge = 6 * 1000 * 1000 * 1000;
    for (let i = 0; i < 30; i += 1) {
      await ss.compareWithLastFlow(
        { 8390: huge },
        { 8390: huge },
        p => { stalePorts.push(p); }
      );
    }
    assert.deepEqual(stalePorts, [8390]);
  });

  it('builds add payloads with optional AEAD-2022 method and parses IP lines', () => {
    assert.equal(
      ss.buildAddPayload(8388, 'legacy'),
      'add: {"server_port":8388,"password":"legacy"}'
    );
    assert.equal(
      ss.buildAddPayload(8388, 'k32', '2022-blake3-aes-256-gcm'),
      'add: {"server_port":8388,"password":"k32","method":"2022-blake3-aes-256-gcm"}'
    );

    const sampleSs = [
      'tcp ESTAB 0 0 10.0.0.2:8388 198.51.100.2:55123',
      'tcp ESTAB 0 0 [2001:db8::1]:8388 [2001:db8::2]:54321',
      'tcp ESTAB 0 0 [::ffff:10.0.0.2]:8388 [::ffff:203.0.113.5]:44444',
      'tcp ESTAB 0 0 10.0.0.2:8389 198.51.100.9:11111',
      'tcp TIME-WAIT 0 0 10.0.0.2:8388 198.51.100.10:22222',
    ].join('\n');

    assert.deepEqual(ss.parseIpLines(sampleSs, 8388), [
      '198.51.100.2',
      '2001:db8::2',
      '203.0.113.5',
    ]);
  });
});

describe('plugins/flowSaver/flow splitTime', () => {
  it('routes covered ranges to coalesced day/hour/5min rollups and uncovered spans to origin', async () => {
    const t0 = moment().startOf('day').subtract(3, 'days').valueOf();
    const originStart = t0 - 30 * 60 * 1000;
    const dayEnd = t0 + 24 * 3600 * 1000;
    const hourEnd = dayEnd + 2 * 3600 * 1000;
    const fiveMinEnd = hourEnd + 15 * 60 * 1000;
    const end = fiveMinEnd + 3 * 60 * 1000;

    const split = await flowModule.splitTime(originStart, end, {
      day: { min: t0, max: dayEnd },
      hour: { min: t0, max: hourEnd },
      fiveMin: { min: t0, max: fiveMinEnd },
    });

    assert.deepEqual(split.day, [[t0, dayEnd]]);
    assert.deepEqual(split.hour, [[dayEnd, hourEnd]]);
    assert.deepEqual(split.fiveMin, [[hourEnd, fiveMinEnd]]);
    assert.deepEqual(split.origin, [
      [originStart, t0],
      [fiveMinEnd, end],
    ]);
  });
});

describe('plugins/user scrypt hashing & transparent MD5 migration', () => {
  it('hashes with scrypt, validates legacy MD5, and upgrades on checkPassword', async () => {
    await appRequire('plugins/user/db/user').createTable();

    const scryptHash = await userMod.createPassword('StrongPass!2026');
    assert.ok(scryptHash.startsWith('scrypt$'));
    assert.deepEqual(await userMod.verifyPasswordHash('StrongPass!2026', 'alice', scryptHash), {
      valid: true,
      needsRehash: false,
    });
    assert.deepEqual(await userMod.verifyPasswordHash('WrongPass', 'alice', scryptHash), {
      valid: false,
      needsRehash: false,
    });

    const legacyHash = userMod.md5('oldpass123' + 'legacy@example.com');
    assert.deepEqual(
      await userMod.verifyPasswordHash('oldpass123', 'legacy@example.com', legacyHash),
      { valid: true, needsRehash: true }
    );

    await knex('user').insert({
      username: 'legacy@example.com',
      email: 'legacy@example.com',
      password: legacyHash,
      type: 'normal',
      createTime: Date.now(),
      lastLogin: Date.now(),
      group: 0,
    });

    const loggedIn = await userMod.checkPassword('legacy@example.com', 'oldpass123');
    assert.equal(loggedIn.username, 'legacy@example.com');

    const upgradedRow = await knex('user').where({ username: 'legacy@example.com' }).first();
    assert.ok(upgradedRow.password.startsWith('scrypt$'));
    assert.deepEqual(
      await userMod.verifyPasswordHash('oldpass123', 'legacy@example.com', upgradedRow.password),
      { valid: true, needsRehash: false }
    );
  });
});

describe('plugins/webgui/server/validator Express 5 compatibility', () => {
  it('treats numeric 0 as non-empty and rejects invalid inputs', async () => {
    const runValidation = async (body, rulesFn) => {
      const req = { body, query: {}, params: {} };
      await new Promise(resolve => validatorMiddleware(req, {}, resolve));
      rulesFn(req);
      return req.getValidationResult();
    };

    const okResult = await runValidation({ group: 0, port: '8388' }, req => {
      req.checkBody('group', 'bad group').notEmpty();
      req.checkBody('port', 'bad port').isInt();
    });
    assert.equal(okResult.isEmpty(), true);

    const badResult = await runValidation({ group: '', port: 'not-a-port' }, req => {
      req.checkBody('group', 'bad group').notEmpty();
      req.checkBody('port', 'bad port').isInt();
    });
    assert.equal(badResult.isEmpty(), false);
    assert.equal(badResult.array().length, 2);
  });
});

describe('plugins/email single-use OTP verification', () => {
  it('accepts a valid OTP once and rejects replay', async () => {
    await appRequire('plugins/email/db/email').createTable();
    await knex('email').insert({
      to: 'otp@example.com',
      subject: 'Code',
      text: 'Your code',
      type: 'code',
      remark: '482913',
      time: Date.now(),
    });

    await emailPlugin.checkCode('otp@example.com', '482913');
    await assert.rejects(() => emailPlugin.checkCode('otp@example.com', '482913'));
  });
});

describe('E2E TCP manager <-> server SSM2 security over IPv6 [::1] and domain localhost', () => {
  const getFreePort = (host, type = 'tcp') => new Promise((resolve, reject) => {
    if (type === 'udp4') {
      const dgram = require('dgram');
      const sock = dgram.createSocket('udp4');
      sock.bind(0, host, () => {
        const port = sock.address().port;
        sock.close(() => resolve(port));
      });
      sock.on('error', reject);
      return;
    }
    const srv = net.createServer();
    srv.listen({ host, port: 0 }, () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });

  const buildLegacyV1Frame = (data, pwd) => {
    const message = JSON.stringify(data);
    const now = Date.now();
    const timeBuffer = Buffer.from(('000000000000' + now.toString(16)).slice(-12), 'hex');
    const dataBuffer = Buffer.from(message);
    const length = dataBuffer.length + 4 + 6;
    const lengthBuffer = Buffer.from(('0000' + length.toString(16)).slice(-4), 'hex');
    const code = crypto.createHash('md5').update(now + message + pwd).digest('hex').substr(0, 8);
    const codeBuffer = Buffer.from(code, 'hex');
    return Buffer.concat([lengthBuffer, timeBuffer, dataBuffer, codeBuffer]);
  };

  const createTcpProxy = (targetHost, targetPort, { tamperResponse = false } = {}) => new Promise((resolve, reject) => {
    const c2sChunks = [];
    const s2cChunks = [];
    const proxy = net.createServer(clientSock => {
      const upstream = net.connect({ host: targetHost, port: targetPort });
      let s2cBytesSeen = 0;
      let tampered = false;
      clientSock.on('data', chunk => {
        c2sChunks.push(Buffer.from(chunk));
        upstream.write(chunk);
      });
      upstream.on('data', chunk => {
        let out = Buffer.from(chunk);
        s2cChunks.push(Buffer.from(chunk));
        s2cBytesSeen += out.length;
        if (tamperResponse && !tampered && s2cBytesSeen > managerProtocol.SERVER_HELLO_LEN + 16) {
          tampered = true;
          out[out.length - 1] ^= 0xff;
        }
        clientSock.write(out);
      });
      clientSock.on('close', () => upstream.end());
      upstream.on('close', () => clientSock.end());
      clientSock.on('error', () => upstream.destroy());
      upstream.on('error', () => clientSock.destroy());
    });
    proxy.listen({ host: '::1', port: 0 }, () => {
      resolve({
        port: proxy.address().port,
        getWireBytes: () => ({
          c2s: Buffer.concat(c2sChunks),
          s2c: Buffer.concat(s2cChunks),
        }),
        close: () => new Promise(res => proxy.close(() => res())),
      });
    });
    proxy.on('error', reject);
  });

  const establishManualSsm2Session = (host, port, pwd) => new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    const hello = managerProtocol.buildClientHello();
    let buf = Buffer.alloc(0);
    let ready = false;
    let session = null;
    const waiters = [];

    const tryPopResponse = () => {
      while (ready && buf.length >= 4 && waiters.length > 0) {
        const len = buf.readUInt32BE(0);
        if (buf.length < 4 + len) { break; }
        const body = buf.subarray(4, 4 + len);
        buf = buf.subarray(4 + len);
        const { reqId, res, rej } = waiters.shift();
        try {
          const aad = Buffer.concat([Buffer.from('s2c:'), session.transcriptHash, Buffer.from(reqId, 'utf8')]);
          res(managerProtocol.decryptFrame(session.kS2C, body, aad));
        } catch (err) {
          rej(err);
        }
      }
    };

    sock.on('connect', () => sock.write(hello.packet));
    sock.on('data', async chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (!ready) {
        if (buf.length < managerProtocol.SERVER_HELLO_LEN) { return; }
        const shBuf = buf.subarray(0, managerProtocol.SERVER_HELLO_LEN);
        buf = buf.subarray(managerProtocol.SERVER_HELLO_LEN);
        try {
          const sh = managerProtocol.parseServerHello(shBuf);
          const psk = await managerProtocol.derivePsk(pwd);
          const sharedSecret = managerProtocol.computeSharedSecret(hello.cPriv, sh.sPub);
          session = managerProtocol.deriveSessionKeys({
            psk,
            sharedSecret,
            cNonce: hello.cNonce,
            cPub: hello.cPub,
            sNonce: sh.sNonce,
            sPub: sh.sPub,
            sTimeBuf: sh.sTimeBuf,
          });
          ready = true;
          resolve({
            sendWithId: (reqId, body) => new Promise((res, rej) => {
              waiters.push({ reqId, res, rej });
              const c2sAad = Buffer.concat([Buffer.from('c2s:'), session.transcriptHash]);
              const frame = managerProtocol.encryptFrame(session.kC2S, { ts: Date.now(), id: reqId, body }, c2sAad);
              sock.write(Buffer.concat([session.clientMac, frame]));
            }),
            close: () => sock.end(),
          });
        } catch (err) {
          sock.destroy();
          reject(err);
        }
      } else {
        tryPopResponse();
      }
    });
    sock.on('error', reject);
  });

  it('enforces wire confidentiality, IPv6/domain SSM2, auth, anti-tamper, anti-downgrade, replay, and IP lockout', async () => {
    const udpPort = await getFreePort('127.0.0.1', 'udp4');
    const mgrPort = await getFreePort('::1', 'tcp');
    const e2eDb = path.join(tmpDir, 'e2e.sqlite');
    const mgrPass = 'e2e-Strong-Manager-Secret#2026!';

    const childScript = `
      process.env.SSMGR_MEMORY_REDIS = '1';
      const dgram = require('dgram');
      const _ = require('lodash');
      require('./init/utils');
      const cfgPath = require.resolve('./services/config');
      const cfg = {
        type: 's',
        db: ${JSON.stringify(e2eDb)},
        redis: false,
        shadowsocks: { address: '127.0.0.1:${udpPort}' },
        manager: {
          address: '[::1]:${mgrPort}',
          password: ${JSON.stringify(mgrPass)},
          maxAuthFailures: 4,
          authWindowSec: 60,
          authBanSec: 60,
        },
      };
      require.cache[cfgPath] = {
        id: cfgPath,
        filename: cfgPath,
        loaded: true,
        exports: {
          all: () => cfg,
          get: p => _.get(cfg, p),
          set: (p, v) => _.set(cfg, p, v),
        },
      };
      const udp = dgram.createSocket('udp4');
      udp.on('message', (msg, rinfo) => {
        const text = msg.toString();
        if (text === 'ping') {
          udp.send('pong', rinfo.port, rinfo.address);
        } else if (text === 'list') {
          udp.send('[]', rinfo.port, rinfo.address);
        } else if (text.startsWith('add:') || text.startsWith('remove:')) {
          console.log('UDP_EVENT:' + text);
          udp.send('ok', rinfo.port, rinfo.address);
        }
      });
      udp.bind(${udpPort}, '127.0.0.1', async () => {
        await require('./init/loadModels').init();
        const { knex } = appRequire('init/knex');
        await knex('flow').insert({ port: 10088, flow: 4096, time: Date.now() });
        appRequire('services/shadowsocks');
        appRequire('services/server');
        setTimeout(() => console.log('SERVER_READY'), 150);
      });
    `;

    const child = spawn(process.execPath, ['-e', childScript], {
      cwd: path.resolve(__dirname, '..'),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const udpEvents = [];
    let stderr = '';
    child.stderr.on('data', d => { stderr += d.toString(); });

    try {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error(`E2E server startup timeout. stderr: ${stderr}`));
        }, 10000);
        let stdoutBuf = '';
        child.stdout.on('data', chunk => {
          stdoutBuf += chunk.toString();
          const lines = stdoutBuf.split('\n');
          stdoutBuf = lines.pop();
          for (const line of lines) {
            if (line.startsWith('UDP_EVENT:')) {
              udpEvents.push(line.slice('UDP_EVENT:'.length));
            } else if (line.trim() === 'SERVER_READY') {
              clearTimeout(timeout);
              resolve();
            }
          }
        });
        child.once('exit', code => {
          clearTimeout(timeout);
          reject(new Error(`E2E child exited prematurely with code ${code}. stderr: ${stderr}`));
        });
      });

      const key32 = ciphers.generateAead2022Key('2022-blake3-aes-256-gcm');

      // 1. Wire confidentiality + AEAD-2022 add over IPv6 [::1]
      const inspectProxy = await createTcpProxy('::1', mgrPort);
      const addResult = await manager.send(
        {
          command: 'add',
          port: 10088,
          password: key32,
          method: '2022-blake3-aes-256-gcm',
        },
        {
          host: '[::1]',
          port: inspectProxy.port,
          password: mgrPass,
          hostMode: 'ipv6',
        }
      );
      await inspectProxy.close();
      assert.deepEqual(addResult, {
        port: 10088,
        password: key32,
        method: '2022-blake3-aes-256-gcm',
      });

      const wire = inspectProxy.getWireBytes();
      assert.equal(wire.c2s.subarray(0, 4).equals(managerProtocol.MAGIC), true);
      assert.equal(wire.s2c.subarray(0, 4).equals(managerProtocol.MAGIC), true);
      for (const buf of [wire.c2s, wire.s2c]) {
        const text = buf.toString('utf8');
        assert.equal(text.includes(key32), false);
        assert.equal(text.includes('"command"'), false);
        assert.equal(text.includes('10088'), false);
      }

      await new Promise(resolve => setTimeout(resolve, 100));
      const addEvent = udpEvents.find(ev => ev.startsWith('add:'));
      assert.ok(addEvent, 'Expected mock UDP ss-manager to receive add command');
      assert.deepEqual(JSON.parse(addEvent.slice('add:'.length).trim()), {
        server_port: 10088,
        password: key32,
        method: '2022-blake3-aes-256-gcm',
      });

      // 2. Domain localhost list & flow queries over SSM2
      const listResult = await manager.send(
        { command: 'list' },
        {
          host: 'localhost',
          port: mgrPort,
          password: mgrPass,
          hostMode: 'domain',
        }
      );
      assert.equal(listResult.length, 1);
      assert.deepEqual(listResult[0], {
        port: 10088,
        password: key32,
        method: '2022-blake3-aes-256-gcm',
      });

      const flowResult = await manager.send(
        { command: 'flow', options: { startTime: 0, endTime: Date.now() + 60000 } },
        {
          host: 'localhost',
          port: mgrPort,
          password: mgrPass,
          hostMode: 'domain',
        }
      );
      assert.equal(flowResult.length, 1);
      assert.deepEqual(flowResult[0], { port: 10088, sumFlow: 4096 });

      // 3. Rogue server rejection before client sends any command/MAC
      let rogueReceivedBytes = 0;
      const rogueServer = net.createServer(sock => {
        sock.on('data', chunk => {
          rogueReceivedBytes += chunk.length;
          if (rogueReceivedBytes === managerProtocol.CLIENT_HELLO_LEN) {
            const { publicKeyRaw } = managerProtocol.generateEphemeralKeyPair();
            const sTimeBuf = Buffer.alloc(8);
            sTimeBuf.writeBigUInt64BE(BigInt(Date.now()), 0);
            const badServerHello = managerProtocol.buildServerHello({
              sNonce: crypto.randomBytes(16),
              sPub: publicKeyRaw,
              sTimeBuf,
              serverMac: crypto.randomBytes(32),
            });
            sock.write(badServerHello);
          }
        });
      });
      await new Promise(res => rogueServer.listen({ host: '::1', port: 0 }, res));
      const roguePort = rogueServer.address().port;
      await assert.rejects(() =>
        manager.send({ command: 'list' }, { host: '[::1]', port: roguePort, password: mgrPass, hostMode: 'ipv6' })
      );
      await new Promise(res => setTimeout(res, 50));
      assert.equal(rogueReceivedBytes, managerProtocol.CLIENT_HELLO_LEN);
      await new Promise(res => rogueServer.close(() => res()));

      // 4. Tampered response rejection
      const tamperProxy = await createTcpProxy('::1', mgrPort, { tamperResponse: true });
      await assert.rejects(() =>
        manager.send({ command: 'list' }, { host: '[::1]', port: tamperProxy.port, password: mgrPass, hostMode: 'ipv6' })
      );
      await tamperProxy.close();

      // 5. Legacy v1 downgrade frame rejected by default
      const legacyRejected = await new Promise(resolve => {
        const s = net.connect({ host: '::1', port: mgrPort }, () => {
          s.write(buildLegacyV1Frame({ command: 'list' }, mgrPass));
        });
        let gotData = false;
        s.on('data', () => { gotData = true; });
        s.on('close', () => resolve(!gotData));
        s.on('error', () => resolve(true));
      });
      assert.equal(legacyRejected, true);

      // 6. SSM2 replay detection for duplicate reqId within same session
      const ssm2Session = await establishManualSsm2Session('::1', mgrPort, mgrPass);
      const dupReqId = crypto.randomBytes(16).toString('hex');
      const r1 = await ssm2Session.sendWithId(dupReqId, { command: 'list' });
      assert.equal(r1.code, 0);
      const r2 = await ssm2Session.sendWithId(dupReqId, { command: 'list' });
      assert.equal(r2.code, 2);
      ssm2Session.close();

      // 7. Wrong password + per-IP brute-force lockout (threshold=4)
      for (let i = 0; i < 4; i += 1) {
        await assert.rejects(() =>
          manager.send({ command: 'list' }, { host: '[::1]', port: mgrPort, password: 'wrong-password-' + i, hostMode: 'ipv6' })
        );
      }
      await new Promise(res => setTimeout(res, 50));
      await assert.rejects(() =>
        manager.send({ command: 'list' }, { host: '[::1]', port: mgrPort, password: mgrPass, hostMode: 'ipv6' })
      );
    } finally {
      child.kill('SIGTERM');
      await new Promise(resolve => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 2000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  });
});

describe('Node.js 26 LTS compatibility (better-sqlite3, session store, web-push)', () => {
  it('uses better-sqlite3 with sqlite3 dialect and idempotent dbHelper migrations', async () => {
    const dbHelper = appRequire('init/dbHelper');
    assert.equal(knex.client.config.client, 'better-sqlite3');
    assert.equal(knex.client.dialect, 'sqlite3');

    const tableName = 'compat_check_tbl';
    await knex.schema.dropTableIfExists(tableName);
    await knex.schema.createTable(tableName, table => {
      table.increments('id').primary();
      table.string('name');
    });

    await dbHelper.ensureColumn(knex, tableName, 'method', table => {
      table.string('method');
    });
    await dbHelper.ensureColumn(knex, tableName, 'method', table => {
      table.string('method');
    });
    await dbHelper.ensureIndex(knex, tableName, ['name', 'method']);
    await dbHelper.ensureIndex(knex, tableName, ['name', 'method']);

    assert.equal(await knex.schema.hasColumn(tableName, 'method'), true);
    const indexes = await knex.raw('PRAGMA index_list(??)', [tableName]);
    assert.equal(indexes.some(idx => idx.name === `idx_${tableName}_name_method`), true);
    await knex.schema.dropTableIfExists(tableName);
  });

  it('persists, reads, and destroys sessions via ConnectSessionKnexStore', async () => {
    const { ConnectSessionKnexStore } = require('connect-session-knex');
    const store = new ConnectSessionKnexStore({
      knex,
      tableName: 'sessions_test',
      createTable: true,
      cleanupInterval: 0,
    });

    const sid = 'sess-node26-' + crypto.randomBytes(8).toString('hex');
    const payload = { cookie: { maxAge: 60000 }, user: 42, type: 'admin' };
    await store.set(sid, payload);
    const loaded = await store.get(sid);
    assert.deepEqual(loaded, payload);

    await store.destroy(sid);
    assert.equal(await store.get(sid), null);
    await knex.schema.dropTableIfExists('sessions_test');
  });

  it('loads plugins/webgui/server/push and signs/verifies VAPID & JWS tokens without SlowBuffer', () => {
    const pushPlugin = appRequire('plugins/webgui/server/push');
    assert.equal(typeof pushPlugin.pushMessage, 'function');

    const webpushMod = require('web-push');
    const webpush = webpushMod.default || webpushMod;
    const vapidKeys = webpush.generateVAPIDKeys();
    const headers = webpush.getVapidHeaders(
      'https://fcm.googleapis.com/fcm/send/example',
      'mailto:admin@example.com',
      vapidKeys.publicKey,
      vapidKeys.privateKey,
      'aes128gcm'
    );
    assert.equal(typeof headers.Authorization, 'string');
    assert.equal(headers.Authorization.startsWith('vapid '), true);

    const jws = require('jws');
    const signed = jws.sign({ header: { alg: 'HS256' }, payload: 'node26-ok', secret: 'test-hmac-secret' });
    assert.equal(jws.verify(signed, 'HS256', 'test-hmac-secret'), true);
    assert.equal(jws.verify(signed, 'HS256', 'wrong-secret'), false);
  });

  it('builds webgui frontend assets cleanly via native async Gulp 5 tasks', async () => {
    const repoRoot = path.resolve(__dirname, '..');
    const gulpBin = path.join(repoRoot, 'node_modules/gulp/bin/gulp.js');
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [gulpBin], {
        cwd: repoRoot,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', d => { output += d.toString(); });
      child.stderr.on('data', d => { output += d.toString(); });
      child.on('error', reject);
      child.on('close', code => resolve({ code, output }));
    });
    assert.equal(result.code, 0, `Gulp build failed:\n${result.output}`);

    const bundleStat = fs.statSync(path.join(repoRoot, 'plugins/webgui/libs/bundle.js'));
    const libStat = fs.statSync(path.join(repoRoot, 'plugins/webgui/libs/lib.js'));
    const cssStat = fs.statSync(path.join(repoRoot, 'plugins/webgui/libs/style.css'));
    assert.ok(bundleStat.size > 50 * 1024, `Unexpected bundle.js size: ${bundleStat.size}`);
    assert.ok(libStat.size > 500 * 1024, `Unexpected lib.js size: ${libStat.size}`);
    assert.ok(cssStat.size > 1024, `Unexpected style.css size: ${cssStat.size}`);
  });
});

describe('AEAD-2022-only additions & one-way non-downgradable encryption policy', () => {
  let knex;
  let serverManager;
  let account;
  let initialized = false;

  const ensureSetup = async () => {
    if (initialized) { return; }
    knex = appRequire('init/knex').knex;
    await appRequire('plugins/flowSaver/db/server').createTable();
    await appRequire('plugins/account/db/account').createTable();
    await appRequire('plugins/account/db/accountFlow').createTable();
    await appRequire('plugins/webgui/db/setting').createTable();
    await appRequire('plugins/user/db/user').createTable();
    await appRequire('plugins/macAccount/db/macAccount').createTable();
    serverManager = appRequire('plugins/flowSaver/server');
    account = appRequire('plugins/account/index');
    initialized = true;
  };

  it('allows only AEAD-2022 on new servers and prevents server downgrades or insecure switches', async () => {
    await ensureSetup();
    await assert.rejects(
      () => serverManager.add({
        type: 'Shadowsocks',
        name: 'bad-legacy-srv',
        host: '127.0.0.1',
        port: 6101,
        password: 'ServerSecretPassword123',
        method: 'aes-256-gcm',
        scale: 1,
        shift: 0,
      }),
      /AEAD-2022/i
    );

    await serverManager.add({
      type: 'Shadowsocks',
      name: 'good-2022-srv',
      host: '127.0.0.1',
      port: 6102,
      password: 'ServerSecretPassword123',
      method: '2022-blake3-aes-256-gcm',
      scale: 1,
      shift: 0,
    });

    const created = await knex('server').where({ name: 'good-2022-srv' }).first();
    assert.ok(created);
    assert.equal(created.method, '2022-blake3-aes-256-gcm');

    await assert.rejects(
      () => serverManager.edit({
        id: created.id,
        type: 'Shadowsocks',
        name: created.name,
        host: created.host,
        port: created.port,
        password: created.password,
        method: 'aes-256-gcm',
        scale: 1,
        shift: 0,
      }),
      /降级|downgrade|AEAD-2022/i
    );

    await serverManager.edit({
      id: created.id,
      type: 'Shadowsocks',
      name: created.name,
      host: created.host,
      port: created.port,
      password: created.password,
      method: '2022-blake3-aes-128-gcm',
      scale: 1,
      shift: 0,
    });
    const switched = await knex('server').where({ id: created.id }).first();
    assert.equal(switched.method, '2022-blake3-aes-128-gcm');

    const [legacySrvId] = await knex('server').insert({
      type: 'Shadowsocks',
      name: 'legacy-srv',
      host: '127.0.0.1',
      port: 6103,
      password: 'LegacyServerPassword123',
      method: 'aes-256-gcm',
      scale: 1,
      shift: 0,
    });

    await assert.rejects(
      () => serverManager.edit({
        id: legacySrvId,
        type: 'Shadowsocks',
        name: 'legacy-srv',
        host: '127.0.0.1',
        port: 6103,
        password: 'LegacyServerPassword123',
        method: 'chacha20-ietf-poly1305',
        scale: 1,
        shift: 0,
      }),
      /AEAD-2022/i
    );

    await serverManager.edit({
      id: legacySrvId,
      type: 'Shadowsocks',
      name: 'legacy-srv',
      host: '127.0.0.1',
      port: 6103,
      password: 'LegacyServerPassword123',
      method: '2022-blake3-chacha20-poly1305',
      scale: 1,
      shift: 0,
    });

    await assert.rejects(
      () => serverManager.edit({
        id: legacySrvId,
        type: 'Shadowsocks',
        name: 'legacy-srv',
        host: '127.0.0.1',
        port: 6103,
        password: 'LegacyServerPassword123',
        method: 'aes-256-gcm',
        scale: 1,
        shift: 0,
      }),
      /降级|downgrade|AEAD-2022/i
    );
    await new Promise(r => setTimeout(r, 150));
  });

  it('allows only AEAD-2022 on new accounts and enforces one-way upgrades across account operations', async () => {
    await ensureSetup();
    const defaultCreds = await account.getNewAccountCredentials();
    assert.equal(ciphers.isAead2022(defaultCreds.method), true);
    assert.equal(ciphers.isValidAead2022Key(defaultCreds.method, defaultCreds.password), true);

    const specificCreds = await account.getNewAccountCredentials('2022-blake3-aes-128-gcm');
    assert.equal(specificCreds.method, '2022-blake3-aes-128-gcm');
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-128-gcm', specificCreds.password), true);

    await assert.rejects(
      () => account.getNewAccountCredentials('aes-256-gcm'),
      /AEAD-2022/i
    );

    await assert.rejects(
      () => account.addAccount(1, {
        port: 51001,
        password: 'short-password',
        method: 'aes-256-gcm',
        time: Date.now(),
        limit: 1,
        flow: 1000000,
        autoRemove: 0,
        multiServerFlow: 0,
      }),
      /AEAD-2022/i
    );

    await assert.rejects(
      () => account.addAccount(1, {
        port: 51002,
        password: 'not-base64-aead2022-key',
        method: '2022-blake3-aes-256-gcm',
        time: Date.now(),
        limit: 1,
        flow: 1000000,
        autoRemove: 0,
        multiServerFlow: 0,
      }),
      /密钥|Base64|AEAD-2022/i
    );

    const key32 = ciphers.generateAead2022Key('2022-blake3-aes-256-gcm');
    const key16 = ciphers.generateAead2022Key('2022-blake3-aes-128-gcm');
    await account.addAccount(1, {
      port: 51003,
      password: key32,
      method: '2022-blake3-aes-256-gcm',
      time: Date.now(),
      limit: 1,
      flow: 1000000,
      autoRemove: 0,
      multiServerFlow: 0,
    });
    const newAcc = await knex('account_plugin').where({ port: 51003 }).first();
    assert.ok(newAcc);
    assert.equal(newAcc.method, '2022-blake3-aes-256-gcm');

    const [legacyAccId] = await knex('account_plugin').insert({
      type: 1,
      orderId: 0,
      port: 51004,
      password: 'legacy-short-password',
      method: 'aes-256-gcm',
      data: JSON.stringify({ create: Date.now(), flow: 1000000, limit: 1 }),
      status: 0,
      autoRemove: 0,
      multiServerFlow: 0,
      active: 1,
    });

    // Legacy account may keep exact legacy method when changing password
    await account.changePassword(legacyAccId, 'legacy-short-password-2', 'aes-256-gcm');
    assert.equal((await knex('account_plugin').where({ id: legacyAccId }).first()).method, 'aes-256-gcm');

    // Legacy account cannot switch to another insecure cipher or inherit
    await assert.rejects(
      () => account.changePassword(legacyAccId, 'legacy-short-password-3', 'chacha20-ietf-poly1305'),
      /AEAD-2022/i
    );
    await assert.rejects(
      () => account.editAccount(legacyAccId, {
        type: 1,
        port: 51004,
        password: 'legacy-short-password-3',
        method: 'aes-256-cfb',
        time: Date.now(),
        limit: 1,
        flow: 1000000,
        autoRemove: 0,
        multiServerFlow: 0,
      }),
      /AEAD-2022/i
    );
    await assert.rejects(
      () => account.upgradeAccountEncryption(legacyAccId, 'aes-256-gcm'),
      /AEAD-2022/i
    );
    await assert.rejects(
      () => account.upgradeAccountEncryption(legacyAccId, { method: 'aes-256-gcm' }),
      /AEAD-2022/i
    );

    // Legacy account upgrades one-way to AEAD-2022
    const upgradeRes = await account.upgradeAccountEncryption(legacyAccId, { method: '2022-blake3-aes-256-gcm' });
    assert.equal(upgradeRes.method, '2022-blake3-aes-256-gcm');
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-256-gcm', upgradeRes.password), true);

    // Once on AEAD-2022, user/admin can switch freely among AEAD-2022 ciphers (32B <-> 16B)
    await account.changePassword(legacyAccId, key16, '2022-blake3-aes-128-gcm');
    assert.equal((await knex('account_plugin').where({ id: legacyAccId }).first()).method, '2022-blake3-aes-128-gcm');

    await account.editAccount(legacyAccId, {
      type: 1,
      port: 51004,
      password: key32,
      method: '2022-blake3-chacha20-poly1305',
      time: Date.now(),
      limit: 1,
      flow: 1000000,
      autoRemove: 0,
      multiServerFlow: 0,
    });
    assert.equal((await knex('account_plugin').where({ id: legacyAccId }).first()).method, '2022-blake3-chacha20-poly1305');

    // Once on AEAD-2022, downgrades are forbidden everywhere
    await assert.rejects(
      () => account.changePassword(legacyAccId, 'short-pw', 'aes-256-gcm'),
      /降级|downgrade|AEAD-2022/i
    );
    await assert.rejects(
      () => account.changePassword(legacyAccId, key32, 'inherit'),
      /降级|downgrade|AEAD-2022/i
    );
    await assert.rejects(
      () => account.editAccount(legacyAccId, {
        type: 1,
        port: 51004,
        password: 'short-pw',
        method: 'aes-256-gcm',
        time: Date.now(),
        limit: 1,
        flow: 1000000,
        autoRemove: 0,
        multiServerFlow: 0,
      }),
      /降级|downgrade|AEAD-2022/i
    );
    await assert.rejects(
      () => account.editAccount(legacyAccId, {
        type: 1,
        port: 51004,
        password: key32,
        method: 'inherit',
        time: Date.now(),
        limit: 1,
        flow: 1000000,
        autoRemove: 0,
        multiServerFlow: 0,
      }),
      /降级|downgrade|AEAD-2022/i
    );
    await new Promise(r => setTimeout(r, 150));
  });

  it('initializes mysql2 without invalid ConnectionConfig warnings (no collate option)', async () => {
    const knexPath = require.resolve('../init/knex');
    const origKnexEntry = require.cache[knexPath];
    const origDb = mockCfg.db;
    const errors = [];
    const origError = console.error;
    let mysqlKnex = null;
    try {
      delete require.cache[knexPath];
      mockCfg.db = { host: '127.0.0.1', port: 3306, user: 'u', password: 'p', database: 'd' };
      console.error = (...args) => errors.push(args.join(' '));
      mysqlKnex = require('../init/knex').knex;
      const mysql2 = require('mysql2');
      const cfg = new mysql2.ConnectionConfig(mysqlKnex.client.connectionSettings);
      assert.equal(cfg.charsetNumber, mysql2.Charsets.UTF8MB4_GENERAL_CI);
      assert.equal(errors.length, 0);
    } finally {
      console.error = origError;
      mockCfg.db = origDb;
      if (mysqlKnex) {
        await mysqlKnex.destroy();
      }
      require.cache[knexPath] = origKnexEntry;
    }
  });
});

describe('Removed plugins cleanup (telegram, alipay, webgui_ref, freeAccount)', () => {
  it('removes legacy plugin directories and skips them cleanly in loadPlugins', async () => {
    const repoRoot = path.resolve(__dirname, '..');
    const removedPlugins = ['telegram', 'webgui_telegram', 'alipay', 'webgui_ref', 'freeAccount', 'webgui_free_account'];
    for (const removed of removedPlugins) {
      assert.equal(fs.existsSync(path.join(repoRoot, 'plugins', removed)), false, `plugins/${removed} should be removed`);
    }

    const loadPluginsPath = require.resolve('../init/loadPlugins');
    const origPlugins = mockCfg.plugins;
    const warnings = [];
    const log4js = require('log4js');
    const origGetLogger = log4js.getLogger;
    try {
      delete require.cache[loadPluginsPath];
      mockCfg.plugins = {
        alipay: { use: true },
        telegram: { use: true },
        webgui_telegram: { use: true },
        webgui_ref: { use: true },
        freeAccount: { use: true },
        webgui_free_account: { use: true },
      };
      log4js.getLogger = () => ({
        info: () => {},
        warn: msg => warnings.push(String(msg)),
        error: msg => warnings.push(String(msg)),
        debug: () => {},
      });
      assert.doesNotThrow(() => require('../init/loadPlugins'));
      await new Promise(r => setImmediate(r));
      for (const removed of removedPlugins) {
        assert.ok(
          warnings.some(w => w.includes(`[ ${removed} ]`)),
          `Expected skip warning for removed plugin ${removed}, got: ${JSON.stringify(warnings)}`
        );
      }
    } finally {
      log4js.getLogger = origGetLogger;
      mockCfg.plugins = origPlugins;
      delete require.cache[loadPluginsPath];
    }
  });

  it('loads remaining order, payment, and webgui server modules without missing-module errors', async () => {
    const repoRoot = path.resolve(__dirname, '..');
    const isolatedDb = path.join(tmpDir, 'cleanup-load.sqlite');
    const childScript = `
      process.env.SSMGR_MEMORY_REDIS = '1';
      const assert = require('node:assert/strict');
      const _ = require('lodash');
      require('./init/utils');
      const cfgPath = require.resolve('./services/config');
      const cfg = {
        type: 'm',
        db: ${JSON.stringify(isolatedDb)},
        redis: false,
        shadowsocks: { address: '127.0.0.1:6001' },
        manager: { address: '127.0.0.1:6002', password: 'test-manager-password' },
        plugins: {
          webgui: {},
          email: { type: 'smtp', host: '127.0.0.1', port: 2525, username: 'u', password: 'p' },
        },
      };
      require.cache[cfgPath] = {
        id: cfgPath,
        filename: cfgPath,
        loaded: true,
        exports: {
          all: () => cfg,
          get: p => _.get(cfg, p),
          set: (p, v) => _.set(cfg, p, v),
        },
      };
      const cronPath = require.resolve('./init/cron');
      require.cache[cronPath] = {
        id: cronPath,
        filename: cronPath,
        loaded: true,
        exports: { minute: () => {}, second: () => {}, hour: () => {}, day: () => {}, loop: () => {} },
      };
      const modules = [
        'plugins/giftcard/index',
        'plugins/paypal/index',
        'plugins/webgui_order/index',
        'plugins/webgui/dependence',
        'plugins/webgui/server/admin',
        'plugins/webgui/server/adminUser',
        'plugins/webgui/server/adminSetting',
        'plugins/webgui/server/adminOrder',
        'plugins/webgui/server/home',
        'plugins/webgui/server/user',
      ];
      for (const mod of modules) {
        appRequire(mod);
      }
      assert.equal(appRequire('plugins/webgui/dependence').includes('webgui_ref'), false);
      assert.equal(typeof appRequire('plugins/email/index').checkCodeFromTelegram, 'undefined');
      const { knex } = appRequire('init/knex');
      knex.destroy().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
    `;
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', childScript], {
        cwd: repoRoot,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', d => { output += d.toString(); });
      child.stderr.on('data', d => { output += d.toString(); });
      child.on('error', reject);
      child.on('close', code => resolve({ code, output }));
    });
    assert.equal(result.code, 0, `Module load check failed:\n${result.output}`);
  });
});

describe('init/runShadowsocks buildSpawnSpec', () => {
  it('omits -m and --tcp-multipath for plain rust mode, preserves explicit rust:method, and keeps libev fallback', () => {
    const { buildSpawnSpec } = appRequire('init/runShadowsocks');

    const rustDefault = buildSpawnSpec('rust', { address: '127.0.0.1:6001' });
    assert.equal(rustDefault.type, 'rust');
    assert.equal(rustDefault.command, 'ssmanager');
    assert.deepEqual(rustDefault.args, [
      '-U',
      '-s', '::',
      '--tcp-no-delay',
      '--tcp-fast-open',
      '-n', '51200',
      '--manager-addr', '127.0.0.1:6001',
    ]);
    assert.equal(rustDefault.args.includes('-m'), false);
    assert.equal(rustDefault.args.includes('--tcp-multipath'), false);

    const rustExplicit = buildSpawnSpec('rust:aes-256-gcm', { address: '127.0.0.1:6001' });
    assert.equal(rustExplicit.command, 'ssmanager');
    assert.equal(rustExplicit.args.includes('--tcp-multipath'), false);
    assert.deepEqual(rustExplicit.args.slice(0, 2), ['-m', 'aes-256-gcm']);

    const libevSpec = buildSpawnSpec('libev', { address: '127.0.0.1:6001' });
    assert.equal(libevSpec.type, 'libev');
    assert.equal(libevSpec.command, 'ss-manager');
    assert.deepEqual(libevSpec.args.slice(0, 3), ['-v', '-m', 'aes-256-gcm']);
  });
});

describe('plugins/email Mailgun v3 configuration & HTTP Basic Auth sender', () => {
  it('resolves US/EU/AU regions, legacy baseUrl formats, and RFC 5322 From headers', () => {
    const { resolveMailgunConfig, formatFromAddress } = emailPlugin;

    const us = resolveMailgunConfig({ domain: 'mg.example.com', apiKey: 'key-us-test' });
    assert.equal(us.messagesUrl, 'https://api.mailgun.net/v3/mg.example.com/messages');
    assert.equal(us.from, 'noreply@mg.example.com');

    const eu = resolveMailgunConfig({ domain: 'mg.eu.example.com', apiKey: 'key-eu-test', region: 'eu', name: 'SSMgr' });
    assert.equal(eu.messagesUrl, 'https://api.eu.mailgun.net/v3/mg.eu.example.com/messages');
    assert.equal(eu.from, '"SSMgr" <noreply@mg.eu.example.com>');

    const au = resolveMailgunConfig({ domain: 'mg.au.example.com', apiKey: 'key-au-test', region: 'au' });
    assert.equal(au.messagesUrl, 'https://api.au.mailgun.net/v3/mg.au.example.com/messages');

    const legacy = resolveMailgunConfig({
      baseUrl: 'https://api.mailgun.net/v3/sandbox123.mailgun.org/',
      apiKey: 'key-legacy',
    });
    assert.equal(legacy.domain, 'sandbox123.mailgun.org');
    assert.equal(legacy.messagesUrl, 'https://api.mailgun.net/v3/sandbox123.mailgun.org/messages');

    const splitLegacy = resolveMailgunConfig({
      baseUrl: 'https://api.eu.mailgun.net',
      domain: 'mg.eu.example.com',
      apiKey: 'key-split',
    });
    assert.equal(splitLegacy.messagesUrl, 'https://api.eu.mailgun.net/v3/mg.eu.example.com/messages');

    assert.equal(formatFromAddress({ email: 'noreply@mg.example.com' }), 'noreply@mg.example.com');
    assert.equal(formatFromAddress({ email: 'noreply@mg.example.com', name: 'SSMGR' }), '"SSMGR" <noreply@mg.example.com>');
  });

  it('sends multipart POST with Basic Auth header (no key in URL) and sanitizes 401 errors', async () => {
    const http = require('node:http');
    let lastReq = null;
    let respondStatus = 200;
    let respondBody = JSON.stringify({ id: '<msg@mg.example.com>', message: 'Queued. Thank you.' });

    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        lastReq = {
          method: req.method,
          url: req.url,
          auth: req.headers.authorization,
          contentType: req.headers['content-type'],
          body: Buffer.concat(chunks).toString('utf8'),
        };
        res.writeHead(respondStatus, { 'Content-Type': 'application/json' });
        res.end(respondBody);
      });
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const secretKey = 'sending-secret-key-xyz987';
    try {
      const mgTransporter = emailPlugin.createMailgunTransporter({
        baseUrl: `http://127.0.0.1:${port}`,
        domain: 'mg.example.com',
        apiKey: secretKey,
        email: 'noreply@mg.example.com',
        name: 'SSMgr Test',
        tracking: false,
        tag: 'ssmgr',
        replyTo: 'support@example.com',
      });

      const info = await new Promise((resolve, reject) => {
        mgTransporter.sendMail({
          to: 'user@example.com',
          subject: 'Verify Code',
          text: 'Code: 123456',
        }, (err, data) => err ? reject(err) : resolve(data));
      });

      assert.equal(info.message, 'Queued. Thank you.');
      assert.equal(lastReq.method, 'POST');
      assert.equal(lastReq.url, '/v3/mg.example.com/messages');
      assert.equal(lastReq.url.includes(secretKey), false);
      assert.equal(lastReq.auth, 'Basic ' + Buffer.from(`api:${secretKey}`, 'utf8').toString('base64'));
      assert.match(lastReq.contentType, /^multipart\/form-data;/);
      assert.ok(lastReq.body.includes('name="from"\r\n\r\n"SSMgr Test" <noreply@mg.example.com>'));
      assert.ok(lastReq.body.includes('name="to"\r\n\r\nuser@example.com'));
      assert.ok(lastReq.body.includes('name="subject"\r\n\r\nVerify Code'));
      assert.ok(lastReq.body.includes('name="text"\r\n\r\nCode: 123456'));
      assert.ok(lastReq.body.includes('name="o:tracking"\r\n\r\nno'));
      assert.ok(lastReq.body.includes('name="o:tag"\r\n\r\nssmgr'));
      assert.ok(lastReq.body.includes('name="h:Reply-To"\r\n\r\nsupport@example.com'));

      respondStatus = 401;
      respondBody = JSON.stringify({ message: 'Forbidden' });
      const err401 = await new Promise(resolve => {
        mgTransporter.sendMail({
          to: 'user@example.com',
          subject: 'Fail Test',
          text: 'Body',
        }, err => resolve(err));
      });
      assert.ok(err401 instanceof Error);
      assert.match(err401.message, /401/);
      assert.match(err401.message, /region/);
      assert.equal(err401.message.includes(secretKey), false);
    } finally {
      await new Promise(resolve => server.close(() => resolve()));
    }
  });
});

describe('v1.1.0 release, automatic dark mode, skins, and README', () => {
  const rootDir = path.resolve(__dirname, '..');
  const expectedSkins = [
    'default',
    'openwrt',
    'fs_openwrt',
    'fs_aurora',
    'fs_terminal',
    'bing',
    'fs_bing',
    'fs_sample',
    'fs_zelda',
    'fs_dinosaur',
  ];

  it('sets package.json version to 1.1.0', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '1.1.0');
  });

  it('enables OpenWrt-style automatic system dark mode in themingProvider, MainController, index.html, and dark-mode.css', () => {
    const theming = fs.readFileSync(path.join(rootDir, 'plugins/webgui/public/configs/themingProvider.js'), 'utf8');
    assert.match(theming, /\.theme\('dark'\).*\.dark\(\)/);

    const mainCtrl = fs.readFileSync(path.join(rootDir, 'plugins/webgui/public/controllers/main.js'), 'utf8');
    assert.match(mainCtrl, /\$scope\.config\.skin = \$scope\.config\.skin \|\| 'default';/);
    assert.match(mainCtrl, /prefers-color-scheme:\s*dark/);

    const indexHtml = fs.readFileSync(path.join(rootDir, 'plugins/webgui/views/index.html'), 'utf8');
    assert.match(indexHtml, /name="color-scheme" content="light dark"/);
    assert.match(indexHtml, /md-theme="\{\{ activeTheme \}\}"/);
    assert.ok(indexHtml.indexOf('/libs/angular-material.min.css') < indexHtml.indexOf('/libs/style.css'));

    const darkCss = fs.readFileSync(path.join(rootDir, 'plugins/webgui/public/styles/dark-mode.css'), 'utf8');
    assert.match(darkCss, /@media \(prefers-color-scheme: dark\)/);
    assert.match(darkCss, /qr img,\s*qr canvas/);

    const defaultSkin = fs.readFileSync(path.join(rootDir, 'plugins/webgui/public/views/skin/default.html'), 'utf8');
    assert.match(defaultSkin, /@media \(prefers-color-scheme: dark\)/);
  });

  it('includes all documented built-in skins with login/signup links and caches new skins in serviceworker.js', () => {
    const sw = fs.readFileSync(path.join(rootDir, 'plugins/webgui/views/serviceworker.js'), 'utf8');
    assert.match(sw, /ONLINE_CACHE_NAME = '2026-12-21-v1\.1-/);

    for (const skin of expectedSkins) {
      const filePath = path.join(rootDir, `plugins/webgui/public/views/skin/${skin}.html`);
      assert.ok(fs.existsSync(filePath), `Missing skin template: ${skin}.html`);
      const content = fs.readFileSync(filePath, 'utf8');
      if (skin !== 'fs_dinosaur') {
        assert.match(content, /login/i, `Skin ${skin} missing login link/action`);
        assert.match(content, /signup/i, `Skin ${skin} missing signup link/action`);
      }
    }

    for (const cachedSkin of ['default', 'openwrt', 'fs_openwrt', 'fs_aurora', 'fs_terminal', 'fs_sample', 'bing', 'fs_bing']) {
      assert.ok(sw.includes(`/public/views/skin/${cachedSkin}.html`), `serviceworker.js missing ${cachedSkin}.html`);
    }
  });

  it('keeps README.md concise, documents all skins, and removes the omitted -m / --tcp-multipath note', () => {
    const readme = fs.readFileSync(path.join(rootDir, 'README.md'), 'utf8');
    assert.ok(!readme.includes('说明：关于省略'), 'README should not include removed -m/--tcp-multipath note');
    assert.ok(!readme.includes('为何不再默认传入 -m'), 'README should not include removed -m explanation');
    assert.match(readme, /v1\.1\.0/);
    assert.match(readme, /prefers-color-scheme: dark/);
    for (const skin of expectedSkins) {
      assert.ok(readme.includes(`\`${skin}\``), `README missing skin documentation for ${skin}`);
    }
  });
});

describe('Google Analytics 4 (GA4) refactor & admin quick visit overview', () => {
  const rootDir = path.resolve(__dirname, '..');
  const analytics = require('../plugins/webgui/server/analytics');

  it('validates GA4 IDs, rejects legacy UA and XSS strings, and resolves baseSetting overrides', () => {
    assert.deepEqual(analytics.parseMeasurementId('g-ab12cd34ef'), {
      measurementId: 'G-AB12CD34EF',
      valid: true,
      isLegacyUa: false,
    });
    assert.deepEqual(analytics.parseMeasurementId('GT-XYZ12345'), {
      measurementId: 'GT-XYZ12345',
      valid: true,
      isLegacyUa: false,
    });
    const legacy = analytics.parseMeasurementId('UA-140334082-1');
    assert.equal(legacy.valid, false);
    assert.equal(legacy.isLegacyUa, true);
    assert.equal(legacy.measurementId, '');

    const xss = analytics.parseMeasurementId('G-12345"><script>alert(1)</script>');
    assert.equal(xss.valid, false);
    assert.equal(xss.measurementId, '');

    assert.deepEqual(analytics.parsePropertyId('properties/987654321'), {
      propertyId: '987654321',
      valid: true,
    });
    assert.equal(analytics.parsePropertyId('abc-123').valid, false);
    assert.equal(
      analytics.buildReportUrl('987654321'),
      'https://analytics.google.com/analytics/web/#/p987654321/reports/intelligenthome'
    );
    assert.equal(
      analytics.buildReportUrl(''),
      'https://analytics.google.com/analytics/web/'
    );

    const disabledCfg = analytics.resolveConfig({}, {});
    assert.equal(disabledCfg.enabled, false);
    assert.equal(disabledCfg.measurementId, '');

    const objCfg = analytics.resolveConfig(
      { googleAnalytics: { measurementId: 'G-FILE1111', propertyId: '111111' } },
      {}
    );
    assert.equal(objCfg.enabled, true);
    assert.equal(objCfg.measurementId, 'G-FILE1111');
    assert.equal(objCfg.propertyId, '111111');

    const overridden = analytics.resolveConfig(
      { googleAnalytics: 'G-FILE1111', googleAnalyticsPropertyId: '111111' },
      { googleAnalytics: 'g-ui222222', googleAnalyticsPropertyId: '222222' }
    );
    assert.equal(overridden.measurementId, 'G-UI222222');
    assert.equal(overridden.propertyId, '222222');
    assert.equal(overridden.configMeasurementId, 'G-FILE1111');
  });

  it('sanitizes SPA paths, redacts sensitive tokens, skips admin routes, and detects bots', () => {
    assert.equal(analytics.sanitizeAnalyticsPath('/home/index'), '/');
    assert.equal(analytics.sanitizeAnalyticsPath('/home/login?next=/user/account#top'), '/home/login');
    assert.equal(analytics.sanitizeAnalyticsPath('/home/password/reset/secret-token-123'), '/home/password/reset/[redacted]');
    assert.equal(analytics.sanitizeAnalyticsPath('/home/mac/aa-bb-cc-dd-ee-ff'), '/home/mac/[redacted]');
    assert.equal(analytics.sanitizeAnalyticsPath('/admin/server'), null);
    assert.equal(analytics.sanitizeAnalyticsPath('/api/user/account'), null);
    assert.equal(analytics.sanitizeAnalyticsPath('/bad<script>path'), null);
    assert.equal(analytics.isBotUserAgent('Googlebot/2.1'), true);
    assert.equal(analytics.isBotUserAgent('Mozilla/5.0 Chrome/130.0'), false);
  });

  it('aggregates PV/UV with deduplication, 30m online count, and top pages in webguiVisitDaily', async () => {
    const dbFile = path.join(os.tmpdir(), `ssmgr-ga4-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`);
    const knexLib = require('knex');
    const testKnex = knexLib({
      client: 'better-sqlite3',
      connection: { filename: dbFile },
      useNullAsDefault: true,
    });
    try {
      analytics.resetRuntimeStateForTest();
      await testKnex.schema.createTable('webguiVisitDaily', table => {
        table.increments('id').primary();
        table.string('date', 16).notNullable();
        table.string('path', 128).notNullable();
        table.integer('pv').notNullable().defaultTo(0);
        table.integer('uv').notNullable().defaultTo(0);
        table.unique(['date', 'path'], 'uniq_webgui_visit_date_path');
        table.index(['date'], 'idx_webgui_visit_date');
      });

      const baseTime = Date.now();
      const ua = 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0';
      assert.equal(await analytics.recordVisit({ knexInstance: testKnex, ip: '203.0.113.10', userAgent: ua, path: '/home/index', now: baseTime }), true);
      // Duplicate hit within 3s should be deduplicated
      assert.equal(await analytics.recordVisit({ knexInstance: testKnex, ip: '203.0.113.10', userAgent: ua, path: '/', now: baseTime + 1000 }), false);
      // Same visitor navigates to login page -> total PV +1 (UV unchanged), /home/login PV+1 UV+1
      assert.equal(await analytics.recordVisit({ knexInstance: testKnex, ip: '203.0.113.10', userAgent: ua, path: '/home/login', now: baseTime + 5000 }), true);
      // Second distinct visitor visits home
      assert.equal(await analytics.recordVisit({ knexInstance: testKnex, ip: '203.0.113.20', userAgent: ua, path: '/', now: baseTime + 6000 }), true);
      // Bot ignored
      assert.equal(await analytics.recordVisit({ knexInstance: testKnex, ip: '203.0.113.30', userAgent: 'curl/8.5.0', path: '/', now: baseTime + 7000 }), false);

      const summary = await analytics.querySummary({
        knexInstance: testKnex,
        webguiCfg: { googleAnalytics: 'G-TEST1234', googleAnalyticsPropertyId: '555666' },
        baseSetting: {},
        now: baseTime + 8000,
      });

      assert.equal(summary.enabled, true);
      assert.equal(summary.measurementId, 'G-TEST1234');
      assert.equal(summary.propertyId, '555666');
      assert.equal(summary.online30m, 2);
      assert.deepEqual(summary.today, { pv: 3, uv: 2 });
      assert.deepEqual(summary.last7Days, { pv: 3, uv: 2 });
      assert.equal(summary.topPages, undefined);

      const storedRows = await testKnex('webguiVisitDaily').select('path');
      assert.equal(storedRows.length, 1);
      assert.equal(storedRows[0].path, '__TOTAL__');
    } finally {
      analytics.resetRuntimeStateForTest();
      await testKnex.destroy();
      fs.rmSync(dbFile, { force: true });
    }
  });

  it('uses GA4 gtag.js in index.html and removes hardcoded UA-140334082-1 and top pages', () => {
    const indexHtml = fs.readFileSync(path.join(rootDir, 'plugins/webgui/views/index.html'), 'utf8');
    assert.match(indexHtml, /https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=/);
    assert.match(indexHtml, /send_page_view:\s*false/);
    assert.ok(!indexHtml.includes('google-analytics.com/analytics.js'));

    const adminIndex = fs.readFileSync(path.join(rootDir, 'plugins/webgui/public/views/admin/index.html'), 'utf8');
    assert.ok(!adminIndex.includes('topPages'));
    assert.ok(!adminIndex.includes('今日热门页面'));

    const readme = fs.readFileSync(path.join(rootDir, 'README.md'), 'utf8');
    assert.ok(!readme.includes('今日热门页面'));

    const routeJs = fs.readFileSync(path.join(rootDir, 'plugins/webgui/server/route.js'), 'utf8');
    assert.ok(!routeJs.includes('UA-140334082-1'));
    assert.match(routeJs, /\/api\/home\/visit/);
    assert.match(routeJs, /\/api\/admin\/analytics\/summary/);

    const sw = fs.readFileSync(path.join(rootDir, 'plugins/webgui/views/serviceworker.js'), 'utf8');
    assert.match(sw, /2026-12-21-v1\.1-/);
    assert.match(sw, /event\.request\.method !== 'GET'/);
  });
});

describe('Full-codebase security & logic audit regressions', () => {
  const rootDir = path.resolve(__dirname, '..');

  it('parses autoban time and flow units accurately including gigabytes and decimals', () => {
    const autoban = appRequire('plugins/webgui_autoban/index');
    assert.equal(autoban.convertFlowString('10g'), 10 * 1000 * 1000 * 1000);
    assert.equal(autoban.convertFlowString('1.5G'), 1.5 * 1000 * 1000 * 1000);
    assert.equal(autoban.convertFlowString('2.5m'), 2.5 * 1000 * 1000);
    assert.equal(autoban.convertFlowString('500k'), 500 * 1000);
    assert.equal(autoban.convertFlowString('10h'), undefined);
    assert.equal(autoban.convertTimeString('2h'), 2 * 60 * 60 * 1000);
    assert.equal(autoban.convertTimeString('1.5m'), 1.5 * 60 * 1000);
    assert.equal(autoban.convertTimeString('30s'), 30 * 1000);
  });

  it('enforces atomic single-redemption on giftcards and generates uniform 18-char hex codes', async () => {
    await appRequire('plugins/giftcard/db/giftcard').createTable();
    await appRequire('plugins/account/db/account').createTable();
    const accountMod = appRequire('plugins/account/index');
    const giftcard = appRequire('plugins/giftcard/index');

    const batchNumber = await giftcard.generateGiftCard(2, 1, 'audit-test');
    const rows = await knex('giftcard').where({ batchNumber }).select();
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.match(row.password, /^[0-9a-f]{18}$/);
    }

    const origSetAccountLimit = accountMod.setAccountLimit;
    let creditCount = 0;
    accountMod.setAccountLimit = async () => {
      creditCount += 1;
      await new Promise(resolve => setTimeout(resolve, 20));
    };
    try {
      const results = await Promise.all([
        giftcard.processOrder(10, 100, rows[0].password),
        giftcard.processOrder(11, 101, rows[0].password),
      ]);
      const successes = results.filter(r => r.success);
      assert.equal(successes.length, 1);
      assert.equal(creditCount, 1);
    } finally {
      accountMod.setAccountLimit = origSetAccountLimit;
    }
  });

  it('preserves untouched columns on partial account.editAccount updates', async () => {
    await appRequire('plugins/account/db/account').createTable();
    const accountMod = appRequire('plugins/account/index');
    const [accId] = await knex('account_plugin').insert({
      type: 3,
      orderId: 7,
      userId: 1,
      port: 52001,
      password: ciphers.generateAead2022Key('2022-blake3-aes-128-gcm'),
      method: '2022-blake3-aes-128-gcm',
      data: JSON.stringify({ create: Date.now(), flow: 1000000, limit: 1 }),
      status: 0,
      autoRemove: 1,
      autoRemoveDelay: 3600,
      multiServerFlow: 1,
    });
    await accountMod.editAccount(accId, { userId: 2 });
    const updated = await knex('account_plugin').where({ id: accId }).first();
    assert.equal(updated.userId, 2);
    assert.equal(updated.type, 3);
    assert.equal(updated.orderId, 7);
    assert.equal(updated.autoRemove, 1);
    assert.equal(updated.autoRemoveDelay, 3600);
    assert.equal(updated.multiServerFlow, 1);
  });

  it('keeps authorization, OAuth signup gating, secret redaction, and giftcard filter hardened', () => {
    const routeJs = fs.readFileSync(path.join(rootDir, 'plugins/webgui/server/route.js'), 'utf8');
    assert.match(routeJs, /\/api\/admin\/giftcard\/list',\s*isAdmin,\s*isSuperAdmin/);
    assert.match(routeJs, /\/api\/admin\/giftcard\/details\/:batchNumber',\s*isAdmin,\s*isSuperAdmin/);
    assert.match(routeJs, /\/api\/admin\/giftcard\/revoke',\s*isAdmin,\s*isSuperAdmin/);
    assert.match(routeJs, /\/api\/admin\/giftcard\/add',\s*isAdmin,\s*isSuperAdmin/);

    const accountJs = fs.readFileSync(path.join(rootDir, 'plugins/account/index.js'), 'utf8');
    assert.match(accountJs, /macAccount\.getAllAccount\(opt\.group\)/);
    assert.ok(!accountJs.includes('editAccountTimeForRef'));

    const adminServerJs = fs.readFileSync(path.join(rootDir, 'plugins/webgui/server/adminServer.js'), 'utf8');
    assert.match(adminServerJs, /if\(noPort \|\| !isSuperAdmin\)/);
    assert.match(adminServerJs, /result\.ports = \[\]/);

    const adminFlowJs = fs.readFileSync(path.join(rootDir, 'plugins/webgui/server/adminFlow.js'), 'utf8');
    assert.match(adminFlowJs, /ensureAccountGroupAccess/);
    assert.match(adminFlowJs, /MAX_TIME_ARRAY_LEN = 64/);

    const homeJs = fs.readFileSync(path.join(rootDir, 'plugins/webgui/server/home.js'), 'utf8');
    const signupChecks = homeJs.match(/signUp\.isEnable/g) || [];
    assert.ok(signupChecks.length >= 3, 'Expected signUp.isEnable check in createUser, signup, and sendCode');
    assert.match(homeJs, /await redis\.del\(tokenKey\)/);

    const serverJs = fs.readFileSync(path.join(rootDir, 'services/server.js'), 'utf8');
    assert.match(serverJs, /password:\s*'\[REDACTED\]'/);

    const emailJs = fs.readFileSync(path.join(rootDir, 'plugins/email/index.js'), 'utf8');
    assert.ok(!emailJs.includes('Send code: ${ code }'));
    assert.ok(!emailJs.includes('Check code: ${ code }'));

    const userJs = fs.readFileSync(path.join(rootDir, 'plugins/webgui/server/user.js'), 'utf8');
    assert.ok(!userJs.includes('console.log(req.body)'));
    assert.match(userJs, /paypal\.executeOrder\(req\.body, req\.session\.user\)/);
  });
});

describe('Classic 12 dual-color theme presets & WCAG contrast', () => {
  const rootDir = path.resolve(__dirname, '..');
  const themePresets = appRequire('plugins/webgui/themePresets');

  const hexToRgb = hex => {
    const num = parseInt(hex.replace('#', ''), 16);
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  };
  const relativeLuminance = hex => {
    const [r, g, b] = hexToRgb(hex).map(v => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrastRatio = (a, b) => {
    const l1 = relativeLuminance(a);
    const l2 = relativeLuminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const darkInkOn = fillHex => {
    const [r, g, b] = hexToRgb(fillHex).map(v => Math.round(v * 0.13));
    return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  };

  it('defines all 12 requested classic dual-color presets and maps legacy 19 Material colors cleanly', () => {
    const expectedIds = [
      'nord',
      'dracula',
      'tokyo-night',
      'gruvbox',
      'catppuccin',
      'rose-pine',
      'everforest',
      'solarized',
      'one-dark',
      'sunset',
      'emerald',
      'corporate',
    ];
    assert.equal(themePresets.THEME_PRESETS.length, 12);
    assert.deepEqual(themePresets.THEME_PRESETS.map(p => p.id), expectedIds);

    const legacyColors = [
      'red', 'pink', 'purple', 'deep-purple', 'indigo', 'blue',
      'light-blue', 'cyan', 'teal', 'green', 'light-green', 'lime',
      'yellow', 'amber', 'orange', 'deep-orange', 'brown', 'grey', 'blue-grey',
    ];
    for (const color of legacyColors) {
      const resolved = themePresets.resolvePreset(color, 'pink');
      assert.ok(expectedIds.includes(resolved.id), `Legacy color ${color} did not resolve to a valid preset`);
    }
    assert.equal(themePresets.resolvePreset('nonexistent', 'unknown').id, 'nord');
    assert.equal(themePresets.resolvePreset('TOKYO-NIGHT', 'tokyo-night-accent').id, 'tokyo-night');
    assert.equal(themePresets.resolvePreset('', 'dracula-accent').id, 'dracula');
  });

  it('builds fresh 14-hue AngularJS Material palettes passing WCAG contrast in both light and dark modes', () => {
    const requiredHues = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', 'A100', 'A200', 'A400', 'A700'];

    for (const preset of themePresets.THEME_PRESETS) {
      const lp1 = themePresets.buildLightPalette(preset.lightPrimary);
      const lp2 = themePresets.buildLightPalette(preset.lightPrimary);
      const la = themePresets.buildLightPalette(preset.lightAccent);
      const dp = themePresets.buildDarkPalette(preset.darkPrimary, preset.darkToolbar);
      const da = themePresets.buildDarkPalette(preset.darkAccent);

      assert.notEqual(lp1, lp2, 'Palette builder must return fresh objects');
      for (const palette of [lp1, la, dp, da]) {
        for (const hue of requiredHues) {
          assert.match(palette[hue], /^#[0-9A-F]{6}$/, `${preset.id} hue ${hue} must be #RRGGBB`);
        }
      }

      // Light mode: buttons/toolbars with white text & links/icons on #FFFFFF card surface
      for (const [label, hex] of [
        ['lightPrimary.500', lp1['500']],
        ['lightPrimary.600', lp1['600']],
        ['lightAccent.A200', la['A200']],
        ['lightAccent.A700', la['A700']],
      ]) {
        const ratio = contrastRatio(hex, '#FFFFFF');
        assert.ok(ratio >= 4.5, `${preset.id} ${label} (${hex}) vs #FFFFFF contrast ${ratio.toFixed(2)} < 4.5`);
      }

      // Dark mode: text/icons on #161B22 card surface & dark ink on luminous buttons/FABs
      for (const [label, hex] of [
        ['darkPrimary.500', dp['500']],
        ['darkPrimary.600', dp['600']],
        ['darkAccent.A200', da['A200']],
        ['darkAccent.A700', da['A700']],
      ]) {
        const cardRatio = contrastRatio(hex, '#161B22');
        const inkRatio = contrastRatio(hex, darkInkOn(hex));
        assert.ok(cardRatio >= 4.5, `${preset.id} ${label} (${hex}) vs #161B22 contrast ${cardRatio.toFixed(2)} < 4.5`);
        assert.ok(inkRatio >= 4.5, `${preset.id} ${label} (${hex}) vs dark ink contrast ${inkRatio.toFixed(2)} < 4.5`);
      }

      const toolbarRatio = contrastRatio(dp['800'], '#FFFFFF');
      assert.ok(toolbarRatio >= 7.0, `${preset.id} darkToolbar (${dp['800']}) vs #FFFFFF contrast ${toolbarRatio.toFixed(2)} < 7.0`);
    }
  });

  it('replaces dual 19-color md-grid-list picker with single-click dual-color preset cards', () => {
    const baseSettingHtml = fs.readFileSync(path.join(rootDir, 'plugins/webgui/public/views/admin/baseSetting.html'), 'utf8');
    assert.ok(!baseSettingHtml.includes('md-grid-list'));
    assert.ok(!baseSettingHtml.includes('setPrimaryColor'));
    assert.ok(!baseSettingHtml.includes('setAccentColor'));
    assert.match(baseSettingHtml, /selectThemePreset\(preset\)/);

    const adminSettingCtrl = fs.readFileSync(path.join(rootDir, 'plugins/webgui/public/controllers/adminSetting.js'), 'utf8');
    assert.match(adminSettingCtrl, /\$scope\.themePresets = themePresets\.THEME_PRESETS/);
    assert.match(adminSettingCtrl, /\$scope\.baseData\.themePrimary = preset\.primaryValue/);
    assert.match(adminSettingCtrl, /\$scope\.baseData\.themeAccent = preset\.accentValue/);
    assert.ok(!adminSettingCtrl.includes('setPrimaryColor'));
  });
});

