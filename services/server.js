const log4js = require('log4js');
const logger = log4js.getLogger('system');

const knex = appRequire('init/knex').knex;
const netUtils = appRequire('init/netUtils');
const managerProtocol = appRequire('init/managerProtocol');
const crypto = require('crypto');
const fs = require('fs');
const tls = require('tls');
const net = require('net');
const config = appRequire('services/config').all();
const password = config.manager.password;
const parsedAddress = netUtils.parseHostPort(config.manager.address);
const host = parsedAddress.host;
const port = parsedAddress.port;

const shadowsocks = appRequire('services/shadowsocks');

const MAX_FRAME_BYTES = managerProtocol.MAX_REQUEST_BYTES;
const allowLegacyV1 = Boolean(config.manager && config.manager.allowLegacyV1);
const maxClockSkewMs = ((config.manager && config.manager.maxClockSkewSec) || 300) * 1000;
const authLimiter = managerProtocol.createAuthFailureLimiter({
  maxFailures: (config.manager && config.manager.maxAuthFailures) || 8,
  windowMs: ((config.manager && config.manager.authWindowSec) || 300) * 1000,
  banMs: ((config.manager && config.manager.authBanSec) || 300) * 1000,
});

let lastPruneTime = 0;
const pruneExpiredCommands = async () => {
  const now = Date.now();
  if (now - lastPruneTime < 30 * 1000) {
    return;
  }
  lastPruneTime = now;
  const retentionMs = Math.max(maxClockSkewMs * 2, 10 * 60 * 1000);
  await knex('command').where('time', '<', now - retentionMs).del();
};

const recordReplayCode = async (codeHex, time) => {
  await pruneExpiredCommands();
  try {
    await knex('command').insert({
      code: codeHex,
      time,
    });
  } catch (err) {
    const msg = (err && (err.code || err.message)) ? `${ err.code || '' } ${ err.message || '' }` : '';
    if (/SQLITE_CONSTRAINT|UNIQUE|PRIMARY|ER_DUP_ENTRY|duplicate/i.test(msg)) {
      return Promise.reject('replay command');
    }
    throw err;
  }
};

const executeCommand = message => {
  const safeLogMsg = message && message.password
    ? Object.assign({}, message, { password: '[REDACTED]' })
    : message;
  logger.info(safeLogMsg);
  if (message.command === 'add') {
    const targetPort = +message.port;
    const targetPassword = message.password;
    const targetMethod = message.method || null;
    return shadowsocks.addAccount(targetPort, targetPassword, targetMethod);
  } else if (message.command === 'del') {
    const targetPort = +message.port;
    return shadowsocks.removeAccount(targetPort);
  } else if (message.command === 'list') {
    return shadowsocks.listAccount();
  } else if (message.command === 'pwd') {
    const targetPort = +message.port;
    const targetPassword = message.password;
    return shadowsocks.changePassword(targetPort, targetPassword, message.method);
  } else if (message.command === 'flow') {
    const options = message.options || {};
    return shadowsocks.getFlow(options);
  } else if (message.command === 'version') {
    return shadowsocks.getVersion();
  } else if (message.command === 'ip') {
    return shadowsocks.getClientIp(message.port);
  } else {
    return Promise.reject('invalid command');
  }
};

const checkCodeV1 = (data, pwd, code) => {
  if (!data || data.length < 6 || !code || code.length !== 4) {
    return false;
  }
  const time = Number.parseInt(data.subarray(0, 6).toString('hex'), 16);
  if (Math.abs(Date.now() - time) > 10 * 60 * 1000) {
    return false;
  }
  const command = data.subarray(6).toString();
  const md5 = crypto.createHash('md5').update(time + command + pwd).digest('hex');
  const expected = Buffer.from(md5.substr(0, 8), 'hex');
  if (expected.length !== code.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, code);
};

const receiveCommandV1 = async (data, code) => {
  const time = Number.parseInt(data.subarray(0, 6).toString('hex'), 16);
  const codeHex = `v1:${ code.toString('hex') }`;
  await recordReplayCode(codeHex, time);
  const message = JSON.parse(data.subarray(6).toString());
  return executeCommand(message);
};

const packV1 = data => {
  const message = JSON.stringify(data);
  const dataBuffer = Buffer.from(message);
  const length = dataBuffer.length;
  const lengthBuffer = Buffer.alloc(4);
  lengthBuffer.writeUInt32BE(length, 0);
  return Buffer.concat([lengthBuffer, dataBuffer]);
};

const markFailure = receive => {
  if (!receive.failureRecorded) {
    receive.failureRecorded = true;
    authLimiter.recordFailure(receive.remoteIp);
  }
};

const processSocketBuffer = async receive => {
  if (receive.processing) {
    return;
  }
  receive.processing = true;
  try {
    while (!receive.closed && !receive.socket.destroyed) {
      if (receive.state === 'AWAIT_PROTOCOL') {
        if (receive.data.length < 4) {
          break;
        }
        if (receive.data.subarray(0, 4).equals(managerProtocol.MAGIC)) {
          receive.state = 'AWAIT_CLIENT_HELLO';
          continue;
        }
        if (!allowLegacyV1) {
          markFailure(receive);
          logger.warn(`Rejected legacy v1 plaintext manager frame from ${ receive.remoteIp }`);
          receive.socket.destroy();
          break;
        }
        receive.state = 'LEGACY_V1';
        continue;
      }

      if (receive.state === 'AWAIT_CLIENT_HELLO') {
        if (receive.data.length < managerProtocol.CLIENT_HELLO_LEN) {
          break;
        }
        const helloBuf = receive.data.subarray(0, managerProtocol.CLIENT_HELLO_LEN);
        receive.data = receive.data.subarray(managerProtocol.CLIENT_HELLO_LEN);
        try {
          const { cNonce, cPub } = managerProtocol.parseClientHello(helloBuf);
          const { privateKey: sPriv, publicKeyRaw: sPub } = managerProtocol.generateEphemeralKeyPair();
          const sNonce = crypto.randomBytes(16);
          const sTimeBuf = Buffer.alloc(8);
          sTimeBuf.writeBigUInt64BE(BigInt(Date.now()), 0);
          const psk = await managerProtocol.derivePsk(password);
          const sharedSecret = managerProtocol.computeSharedSecret(sPriv, cPub);
          const session = managerProtocol.deriveSessionKeys({
            psk,
            sharedSecret,
            cNonce,
            cPub,
            sNonce,
            sPub,
            sTimeBuf,
          });
          if (receive.closed || receive.socket.destroyed) {
            break;
          }
          receive.session = session;
          receive.state = 'AWAIT_CLIENT_COMMAND';
          const serverHello = managerProtocol.buildServerHello({
            sNonce,
            sPub,
            sTimeBuf,
            serverMac: session.serverMac,
          });
          receive.socket.write(serverHello);
        } catch (err) {
          markFailure(receive);
          logger.warn(`SSM2 handshake failed from ${ receive.remoteIp }: ${ err.message || err }`);
          receive.socket.destroy();
          break;
        }
        continue;
      }

      if (receive.state === 'AWAIT_CLIENT_COMMAND') {
        if (receive.data.length < managerProtocol.CLIENT_AUTH_HEADER_LEN) {
          break;
        }
        const clientMac = receive.data.subarray(0, 32);
        const encLen = receive.data.readUInt32BE(32);
        if (encLen < 28 || encLen > MAX_FRAME_BYTES) {
          markFailure(receive);
          receive.socket.destroy();
          break;
        }
        if (receive.data.length < managerProtocol.CLIENT_AUTH_HEADER_LEN + encLen) {
          break;
        }
        const encBody = receive.data.subarray(
          managerProtocol.CLIENT_AUTH_HEADER_LEN,
          managerProtocol.CLIENT_AUTH_HEADER_LEN + encLen
        );
        receive.data = receive.data.subarray(managerProtocol.CLIENT_AUTH_HEADER_LEN + encLen);

        let envelope;
        try {
          if (!crypto.timingSafeEqual(clientMac, receive.session.clientMac)) {
            throw new Error('Invalid client MAC');
          }
          const c2sAad = Buffer.concat([Buffer.from('c2s:'), receive.session.transcriptHash]);
          envelope = managerProtocol.decryptFrame(receive.session.kC2S, encBody, c2sAad);
        } catch (err) {
          markFailure(receive);
          logger.warn(`SSM2 client authentication failed from ${ receive.remoteIp }: ${ err.message || err }`);
          receive.socket.destroy();
          break;
        }

        if (
          !envelope ||
          typeof envelope !== 'object' ||
          typeof envelope.id !== 'string' ||
          envelope.id.length < 16 ||
          envelope.id.length > 128 ||
          !envelope.body ||
          typeof envelope.body !== 'object'
        ) {
          markFailure(receive);
          receive.socket.destroy();
          break;
        }

        receive.authenticated = true;
        authLimiter.recordSuccess(receive.remoteIp);
        const s2cAad = Buffer.concat([
          Buffer.from('s2c:'),
          receive.session.transcriptHash,
          Buffer.from(envelope.id, 'utf8'),
        ]);

        let respPayload;
        if (!Number.isFinite(envelope.ts) || Math.abs(Date.now() - envelope.ts) > maxClockSkewMs) {
          respPayload = {
            code: 2,
            reqId: envelope.id,
            ts: Date.now(),
          };
        } else {
          const replayKey = crypto.createHash('sha256')
            .update(receive.session.transcriptHash)
            .update(':')
            .update(envelope.id)
            .digest('hex');
          try {
            await recordReplayCode(replayKey, envelope.ts);
            const result = await executeCommand(envelope.body);
            respPayload = {
              code: 0,
              reqId: envelope.id,
              ts: Date.now(),
              data: result,
            };
          } catch (err) {
            logger.error(err);
            let errCode = -1;
            if (err === 'invalid command') { errCode = 1; }
            if (err === 'replay command') { errCode = 2; }
            respPayload = {
              code: errCode,
              reqId: envelope.id,
              ts: Date.now(),
            };
          }
        }

        if (!receive.closed && !receive.socket.destroyed) {
          const encResp = managerProtocol.encryptFrame(receive.session.kS2C, respPayload, s2cAad);
          receive.socket.write(encResp);
        }
        continue;
      }

      if (receive.state === 'LEGACY_V1') {
        const buffer = receive.data;
        if (buffer.length < 2) {
          break;
        }
        const length = buffer.readUInt16BE(0);
        const frameEnd = length + 2;
        if (length < 10 || length > MAX_FRAME_BYTES) {
          receive.socket.destroy();
          break;
        }
        if (buffer.length < frameEnd) {
          break;
        }
        const data = buffer.subarray(2, frameEnd - 4);
        const code = buffer.subarray(frameEnd - 4, frameEnd);
        receive.data = buffer.subarray(frameEnd);
        if (!checkCodeV1(data, password, code)) {
          markFailure(receive);
          receive.socket.end(packV1({ code: 2 }));
          break;
        }
        receive.authenticated = true;
        authLimiter.recordSuccess(receive.remoteIp);
        try {
          const result = await receiveCommandV1(data, code);
          if (!receive.closed && !receive.socket.destroyed) {
            receive.socket.end(packV1({ code: 0, data: result }));
          }
        } catch (err) {
          logger.error(err);
          let errCode = -1;
          if (err === 'invalid command') { errCode = 1; }
          if (err === 'replay command') { errCode = 2; }
          if (!receive.closed && !receive.socket.destroyed) {
            receive.socket.end(packV1({ code: errCode }));
          }
        }
        continue;
      }
    }
  } finally {
    receive.processing = false;
  }
};

const receiveData = (receive, data) => {
  receive.data = Buffer.concat([receive.data, data]);
  if (receive.data.length > MAX_FRAME_BYTES + 1024) {
    receive.socket.destroy();
    return;
  }
  processSocketBuffer(receive);
};

const handleSocket = socket => {
  const remoteIp = socket.remoteAddress || '';
  if (authLimiter.isBlocked(remoteIp)) {
    logger.warn(`Blocked manager connection from rate-limited IP ${ remoteIp }`);
    socket.destroy();
    return;
  }
  const receive = {
    state: 'AWAIT_PROTOCOL',
    data: Buffer.alloc(0),
    socket,
    remoteIp,
    session: null,
    processing: false,
    closed: false,
    authenticated: false,
    failureRecorded: false,
  };
  socket.setTimeout(15 * 1000, () => {
    receive.closed = true;
    if (receive.state === 'AWAIT_CLIENT_COMMAND' && !receive.authenticated) {
      markFailure(receive);
    }
    socket.destroy();
  });
  socket.on('data', data => {
    receiveData(receive, data);
  });
  socket.on('close', () => {
    receive.closed = true;
    if (receive.state === 'AWAIT_CLIENT_COMMAND' && !receive.authenticated) {
      markFailure(receive);
    }
  });
  socket.on('error', err => {
    receive.closed = true;
    logger.error('client socket error: ', err);
  });
};

const tlsCfg = config.manager && config.manager.tls;
const server = (tlsCfg && tlsCfg.key && tlsCfg.cert)
  ? tls.createServer({
      key: fs.existsSync(tlsCfg.key) ? fs.readFileSync(tlsCfg.key) : tlsCfg.key,
      cert: fs.existsSync(tlsCfg.cert) ? fs.readFileSync(tlsCfg.cert) : tlsCfg.cert,
      ca: tlsCfg.ca ? (fs.existsSync(tlsCfg.ca) ? fs.readFileSync(tlsCfg.ca) : tlsCfg.ca) : undefined,
      minVersion: tlsCfg.minVersion || 'TLSv1.2',
    }, handleSocket)
  : net.createServer(handleSocket);

server.on('error', err => {
  logger.error('socket error: ', err);
});

server.listen({
  port,
  host,
}, () => {
  logger.info(`server listen on ${ netUtils.formatHostForUrl(host) }:${ port }`);
});
