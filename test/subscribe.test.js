'use strict';

process.env.SSMGR_MEMORY_REDIS = '1';
global.__SSMGR_TEST_NO_AUTOSTART__ = true;

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const _ = require('lodash');
const jsYaml = require('js-yaml');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ssmgr-sub-'));
const dbFile = path.join(tmpDir, 'sub.sqlite');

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
const wgUtils = appRequire('init/wgUtils');
let subscribe;

after(async () => {
  await knex.destroy();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const createMockRes = () => {
  const response = {
    statusCode: 200,
    headers: {},
    contentType: null,
    body: null,
    jsonData: null,
    ended: false,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set(key, val) {
      this.headers[String(key).toLowerCase()] = String(val);
      return this;
    },
    type(val) {
      this.contentType = String(val);
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    },
    json(obj) {
      this.contentType = 'application/json';
      this.jsonData = obj;
      this.body = JSON.stringify(obj);
      return this;
    },
    end() {
      this.ended = true;
      return this;
    },
  };
  return response;
};

describe('plugins/webgui/server/subscribe', () => {
  let serverWgPubKey = '';

  before(async () => {
    await appRequire('plugins/flowSaver/db/server').createTable();
    await knex('server').where({ name: 'default' }).del();
    await appRequire('plugins/flowSaver/db/saveFlow').createTable();
    await appRequire('plugins/flowSaver/db/saveFlow5min').createTable();
    await appRequire('plugins/flowSaver/db/saveFlowHour').createTable();
    await appRequire('plugins/flowSaver/db/saveFlowDay').createTable();
    await appRequire('plugins/account/db/account').createTable();
    await appRequire('plugins/account/db/accountFlow').createTable();
    await appRequire('plugins/webgui/db/setting').createTable();
    await appRequire('plugins/user/db/user').createTable();
    await appRequire('plugins/macAccount/db/macAccount').createTable();
    await appRequire('plugins/webgui_tag/db/tag').createTable();
    await appRequire('plugins/webgui_order/db/webgui_flow_pack').createTable();

    subscribe = appRequire('plugins/webgui/server/subscribe');

    await knex('webguiSetting').insert([
      {
        key: 'base',
        value: JSON.stringify({ title: 'TestSub' }),
      },
      {
        key: 'account',
        value: JSON.stringify({
          subscribe: true,
          multiServerFlow: true,
          defaultMethod: '2022-blake3-aes-256-gcm',
        }),
      },
    ]);

    // 32-byte key containing '+' and '/' and trailing '=' to verify URL-safe Base64 SIP002 encoding
    const specialKey32 = Buffer.alloc(32, 0xfb).toString('base64');
    assert.equal(ciphers.isValidAead2022Key('2022-blake3-aes-256-gcm', specialKey32), true);

    const clientWgKeyPair = wgUtils.generateKeyPairString();
    serverWgPubKey = wgUtils.generateKeyPair().publicKey;
    const now = Date.now();

    const [ss1Id] = await knex('server').insert({
      type: 'Shadowsocks',
      name: 'HK-01',
      host: 'hk1.example.com',
      hostMode: 'domain',
      clientHost: 'edge-hk1.example.com',
      port: 6101,
      password: 'ServerStrongPassword_1',
      method: '2022-blake3-aes-256-gcm',
      scale: 1,
      shift: 0,
      pluginOptions: 'v2ray-plugin;tls;host=cdn.example.com',
    });

    await knex('server').insert([
      {
        type: 'Shadowsocks',
        name: 'JP-v6',
        host: '2001:db8::88',
        hostMode: 'ipv6',
        clientHost: '',
        port: 6102,
        password: 'ServerStrongPassword_2',
        method: '2022-blake3-chacha20-poly1305',
        scale: 1,
        shift: 100,
      },
      {
        type: 'Shadowsocks',
        name: 'HK-01',
        host: 'hk1b.example.com',
        hostMode: 'domain',
        clientHost: '',
        port: 6103,
        password: 'ServerStrongPassword_3',
        method: '2022-blake3-aes-256-gcm',
        scale: 1,
        shift: 0,
      },
      {
        type: 'Trojan',
        name: 'HK-01',
        host: 'tj.example.com',
        hostMode: 'domain',
        clientHost: '',
        port: 6104,
        password: 'ServerStrongPassword_4',
        method: 'aes-256-gcm',
        scale: 1,
        shift: 0,
        tjPort: 443,
      },
      {
        type: 'WireGuard',
        name: 'WG-01',
        host: 'wg.example.com',
        hostMode: 'domain',
        clientHost: '',
        port: 6105,
        password: 'ServerStrongPassword_5',
        method: 'aes-256-gcm',
        scale: 1,
        shift: 0,
        wgPort: 51820,
        net: '10.20.0.0',
        key: serverWgPubKey,
      },
    ]);

    const [hiddenId] = await knex('server').insert({
      type: 'Shadowsocks',
      name: 'Hidden-Node',
      host: 'hidden.example.com',
      hostMode: 'domain',
      clientHost: '',
      port: 6106,
      password: 'ServerStrongPassword_6',
      method: '2022-blake3-aes-256-gcm',
      scale: 1,
      shift: 0,
    });
    await knex('tag').insert({
      type: 'server',
      key: hiddenId,
      name: '#hide',
    });

    const [accId] = await knex('account_plugin').insert({
      type: 3,
      orderId: 3,
      userId: 1,
      server: null,
      port: 50001,
      password: specialKey32,
      method: '2022-blake3-aes-256-gcm',
      key: clientWgKeyPair,
      data: JSON.stringify({
        create: now - 3600000,
        limit: 1,
        flow: 100 * 1000 * 1000 * 1000,
      }),
      subscribe: 'subtoken123',
      status: 0,
      multiServerFlow: 1,
      active: 1,
    });

    await knex('saveFlow').insert({
      id: ss1Id,
      accountId: accId,
      port: 50001,
      flow: 5 * 1000 * 1000 * 1000,
      time: now - 60000,
    });

    await knex('account_plugin').insert({
      type: 3,
      orderId: 3,
      userId: 2,
      server: null,
      port: 50002,
      password: 'short-legacy-password',
      method: 'inherit',
      key: clientWgKeyPair,
      data: JSON.stringify({
        create: now - 3600000,
        limit: 1,
        flow: 50 * 1000 * 1000 * 1000,
      }),
      subscribe: 'legacytoken',
      status: 0,
      multiServerFlow: 1,
      active: 1,
    });
  });

  it('parses SIP003 and JSON plugin options and normalizes simple-obfs', () => {
    const fromClashJson = subscribe.parsePluginOptions(
      JSON.stringify({ clash: { plugin: 'obfs', 'plugin-opts': { mode: 'tls', host: 'example.com' } } }),
      8388
    );
    assert.equal(fromClashJson.sip003, 'obfs-local;obfs=tls;obfs-host=example.com');
    assert.deepEqual(fromClashJson.sip008, { plugin: 'obfs-local', plugin_opts: 'obfs=tls;obfs-host=example.com' });
    assert.deepEqual(fromClashJson.clash, { plugin: 'obfs', 'plugin-opts': { mode: 'tls', host: 'example.com' } });
    assert.deepEqual(fromClashJson.singbox, { plugin: 'obfs-local', plugin_opts: 'obfs=tls;obfs-host=example.com' });

    const fromV2rayJson = subscribe.parsePluginOptions(
      JSON.stringify({ plugin: 'v2ray-plugin', plugin_opts: 'tls;host=cdn.example.com;port=${port}' }),
      50101
    );
    assert.equal(fromV2rayJson.sip003, 'v2ray-plugin;tls;host=cdn.example.com;port=50101');
    assert.deepEqual(fromV2rayJson.clash, {
      plugin: 'v2ray-plugin',
      'plugin-opts': { tls: true, host: 'cdn.example.com', port: '50101' },
    });

    const fromSimpleObfs = subscribe.parsePluginOptions('simple-obfs;obfs=http;obfs-host=a.com', 8388);
    assert.equal(fromSimpleObfs.sip003, 'simple-obfs;obfs=http;obfs-host=a.com');
    assert.deepEqual(fromSimpleObfs.sip008, { plugin: 'obfs-local', plugin_opts: 'obfs=http;obfs-host=a.com' });
    assert.deepEqual(fromSimpleObfs.singbox, { plugin: 'obfs-local', plugin_opts: 'obfs=http;obfs-host=a.com' });
    assert.deepEqual(fromSimpleObfs.clash, { plugin: 'obfs', 'plugin-opts': { mode: 'http', host: 'a.com' } });
  });

  it('detects subscription type via aliases, ssr flag, and User-Agent', () => {
    assert.equal(subscribe.detectSubscribeType('clash', '1', ''), 'ssr');
    assert.equal(subscribe.detectSubscribeType('singbox', undefined, ''), 'sing-box');
    assert.equal(subscribe.detectSubscribeType('sip008', undefined, ''), 'android');
    assert.equal(subscribe.detectSubscribeType('ss', undefined, ''), 'sip002');
    assert.equal(subscribe.detectSubscribeType('shadowrocket-conf', undefined, ''), 'shadowrocket-conf');

    assert.equal(subscribe.detectSubscribeType('', undefined, 'SFA/1.12.0 (sing-box)'), 'sing-box');
    assert.equal(subscribe.detectSubscribeType('', undefined, 'sing-box 1.14.1'), 'sing-box');
    assert.equal(subscribe.detectSubscribeType('', undefined, 'Clash.Meta/v1.18.0'), 'clash');
    assert.equal(subscribe.detectSubscribeType('', undefined, 'Mihomo/1.19.0'), 'clash');
    assert.equal(subscribe.detectSubscribeType('', undefined, 'shadowsocks-android/5.3.4'), 'android');
    assert.equal(subscribe.detectSubscribeType('', undefined, 'Shadowrocket/2.2.50'), 'shadowrocket');
    assert.equal(subscribe.detectSubscribeType('', undefined, 'CustomClient/1.0'), 'shadowrocket');
  });

  it('generates RFC 4122 deterministic UUID v5 and deduplicates server names', () => {
    const u1 = subscribe.deterministicUuid('acc:1:node');
    const u2 = subscribe.deterministicUuid('acc:1:node');
    const u3 = subscribe.deterministicUuid('acc:2:node');
    assert.equal(u1, u2);
    assert.notEqual(u1, u3);
    assert.match(u1, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const deduped = subscribe.dedupeServers([
      { id: 1, name: 'HK' },
      { id: 2, name: 'HK' },
      { id: 3, name: 'HK (2)' },
    ]);
    assert.deepEqual(deduped.map(d => d.displayName), ['HK', 'HK (2)', 'HK (2) (2)']);
  });

  it('renders clean SIP008 JSON for shadowsocks-android with flow stats and UUIDs', async () => {
    const res = createMockRes();
    await subscribe.getSubscribeAccountForUser({
      params: { token: 'subtoken123' },
      query: { type: 'android', flow: '1', route: 'gfwlist', dns: '1.1.1.1' },
      headers: {},
      ip: '127.0.0.1',
    }, res);

    assert.equal(res.statusCode, 200);
    assert.ok(res.headers['subscription-userinfo'].includes('download=5000000000'));
    assert.ok(res.headers['subscription-userinfo'].includes('total=100000000000'));
    assert.equal(res.headers['profile-update-interval'], '24');
    assert.ok(res.headers['profile-title'].startsWith('base64:'));
    assert.ok(res.headers['cache-control'].includes('no-store'));

    const sip008 = res.jsonData;
    assert.equal(sip008.version, 1);
    assert.equal(sip008.remarks, 'TestSub');
    assert.equal(sip008.bytes_used, 5000000000);
    assert.equal(sip008.bytes_remaining, 95000000000);
    assert.equal(sip008.servers.length, 3);
    assert.ok(sip008.servers.every(s => s.server !== 'localhost'));
    for (const s of sip008.servers) {
      assert.match(s.id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.equal(s.route, 'gfwlist');
      assert.equal(s.remote_dns, '1.1.1.1');
      assert.equal(s.ipv6, true);
      assert.equal(s.udpdns, false);
    }
    const hkEdge = sip008.servers.find(s => s.server === 'edge-hk1.example.com');
    const jpV6 = sip008.servers.find(s => s.server === '2001:db8::88');
    assert.ok(hkEdge);
    assert.equal(hkEdge.plugin, 'v2ray-plugin');
    assert.equal(hkEdge.plugin_opts, 'tls;host=cdn.example.com');
    assert.ok(jpV6);
    assert.equal(jpV6.server_port, 50101);
    assert.equal(new Set(sip008.servers.map(s => s.remarks)).size, 3);

    // Invalid route parameter falls back safely to bypass-lan-china
    const resFallback = createMockRes();
    await subscribe.getSubscribeAccountForUser({
      params: { token: 'subtoken123' },
      query: { type: 'sip008', route: 'invalid-mode' },
      headers: {},
      ip: '127.0.0.1',
    }, resFallback);
    assert.equal(resFallback.jsonData.servers[0].route, 'bypass-lan-china');
  });

  it('renders Shadowrocket URIs (SS + Trojan + WG + REMARKS/STATUS) and .conf rule profile', async () => {
    const res = createMockRes();
    await subscribe.getSubscribeAccountForUser({
      params: { token: 'subtoken123' },
      query: { type: 'shadowrocket', flow: '1' },
      headers: {},
      ip: '127.0.0.1',
    }, res);

    assert.equal(res.statusCode, 200);
    const decoded = Buffer.from(res.body, 'base64').toString('utf8');
    const lines = decoded.split(/\r?\n/);
    assert.equal(lines[0], 'REMARKS=TestSub');
    assert.ok(lines[1].startsWith('STATUS=5.00GB / 100.00GB'));
    assert.ok(lines.some(l => l.startsWith('ss://') && l.includes('edge-hk1.example.com:50001/?plugin=')));
    assert.ok(lines.some(l => l.startsWith('ss://') && l.includes('[2001:db8::88]:50101#')));
    assert.ok(lines.some(l => l.startsWith('trojan://50001%3A') && l.includes('@tj.example.com:443#')));
    assert.ok(lines.some(l => l.startsWith('wg://wg.example.com:51820?publicKey=')));
    // URL-safe base64 userinfo must not contain raw '+' or '/' before '@'
    const ssLines = lines.filter(l => l.startsWith('ss://'));
    for (const ssUrl of ssLines) {
      const userinfo = ssUrl.slice('ss://'.length).split('@')[0];
      assert.equal(userinfo.includes('/'), false);
      assert.equal(userinfo.includes('+'), false);
    }

    const resConf = createMockRes();
    await subscribe.getSubscribeAccountForUser({
      params: { token: 'subtoken123' },
      query: { type: 'shadowrocket-conf' },
      headers: {},
      ip: '127.0.0.1',
    }, resConf);
    assert.equal(resConf.statusCode, 200);
    assert.ok(resConf.body.includes('[General]'));
    assert.ok(resConf.body.includes('[Rule]'));
    assert.ok(resConf.body.includes('[Host]'));
    assert.ok(resConf.body.includes('[URL Rewrite]'));
    assert.ok(resConf.body.includes('DOMAIN-SUFFIX,openai.com,PROXY'));
    assert.ok(resConf.body.includes('GEOIP,CN,DIRECT'));
    assert.ok(resConf.body.includes('FINAL,PROXY'));
  });

  it('renders modernized Clash / Mihomo YAML with 13 groups, Fake-IP, sniffer, and WireGuard', async () => {
    const res = createMockRes();
    await subscribe.getSubscribeAccountForUser({
      params: { token: 'subtoken123' },
      query: { type: 'clash', flow: '1' },
      headers: {},
      ip: '127.0.0.1',
    }, res);

    assert.equal(res.statusCode, 200);
    const doc = jsYaml.load(res.body);
    assert.equal(doc.ipv6, true);
    assert.equal(doc.sniffer.enable, true);
    assert.equal(doc.dns['enhanced-mode'], 'fake-ip');
    assert.equal(doc.proxies.length, 5);
    assert.ok(doc.proxies.every(p => p.server !== 'localhost' && p.udp === true));
    const hkProxy = doc.proxies.find(p => p.server === 'edge-hk1.example.com');
    assert.ok(hkProxy);
    assert.equal(hkProxy.plugin, 'v2ray-plugin');
    assert.equal(hkProxy['plugin-opts'].tls, true);
    const wgProxy = doc.proxies.find(p => p.type === 'wireguard');
    assert.ok(wgProxy);
    assert.equal(wgProxy['public-key'], serverWgPubKey);
    assert.equal(doc['proxy-groups'].length, 13);
    assert.equal(new Set(doc.proxies.map(p => p.name)).size, 5);

    const ghIdx = doc.rules.findIndex(r => r.startsWith('DOMAIN-SUFFIX,github.com,'));
    const msIdx = doc.rules.findIndex(r => r.startsWith('DOMAIN-SUFFIX,microsoft.com,'));
    assert.ok(ghIdx >= 0 && msIdx > ghIdx);
  });

  it('renders sing-box 1.12/1.13 and 1.14+ JSON with WireGuard endpoints and .srs rules', async () => {
    // Default (1.12/1.13 mode): download_detour present, no http_clients
    const res13 = createMockRes();
    await subscribe.getSubscribeAccountForUser({
      params: { token: 'subtoken123' },
      query: { type: 'sing-box', inbound: 'mixed' },
      headers: {},
      ip: '127.0.0.1',
    }, res13);
    const sb13 = res13.jsonData;
    assert.equal(sb13.inbounds[0].type, 'mixed');
    assert.equal(sb13.http_clients, undefined);
    assert.ok(sb13.route.rule_set.every(r => r.download_detour === '🔰 节点选择' && r.url.endsWith('.srs')));
    assert.equal(sb13.route.default_domain_resolver, 'dns-direct');
    assert.ok(sb13.dns.servers.every(s => s.type === 'https'));
    assert.ok(Array.isArray(sb13.endpoints) && sb13.endpoints.length === 1);
    assert.equal(sb13.endpoints[0].type, 'wireguard');
    assert.equal(sb13.outbounds.some(o => o.type === 'wireguard' || o.type === 'block' || o.type === 'dns'), false);
    const selector = sb13.outbounds.find(o => o.tag === '🔰 节点选择');
    assert.ok(selector.outbounds.includes('WG-01'));
    assert.ok(sb13.route.rules.some(r => r.action === 'sniff'));
    assert.ok(sb13.route.rules.some(r => r.action === 'hijack-dns'));
    assert.equal(JSON.stringify(sb13).includes('"geosite"'), false);

    // 1.14+ mode via UA: http_clients + default_http_client, no download_detour
    const res14 = createMockRes();
    await subscribe.getSubscribeAccountForUser({
      params: { token: 'subtoken123' },
      query: {},
      headers: { 'user-agent': 'sing-box/1.14.0' },
      ip: '127.0.0.1',
    }, res14);
    const sb14 = res14.jsonData;
    assert.equal(sb14.inbounds[0].type, 'tun');
    assert.ok(Array.isArray(sb14.http_clients) && sb14.http_clients[0].tag === 'rule-download');
    assert.equal(sb14.route.default_http_client, 'rule-download');
    assert.ok(sb14.route.rule_set.every(r => r.download_detour === undefined));
  });

  it('smoothly falls back legacy short-password accounts to aes-256-gcm across all clients', async () => {

    const resAndroid = createMockRes();
    await subscribe.getSubscribeAccountForUser({
      params: { token: 'legacytoken' },
      query: { type: 'android' },
      headers: {},
      ip: '127.0.0.1',
    }, resAndroid);
    assert.ok(resAndroid.jsonData.servers.every(s => s.method === 'aes-256-gcm'));

    const resClash = createMockRes();
    await subscribe.getSubscribeAccountForUser({
      params: { token: 'legacytoken' },
      query: { type: 'clash' },
      headers: {},
      ip: '127.0.0.1',
    }, resClash);
    const clashDoc = jsYaml.load(resClash.body);
    assert.ok(clashDoc.proxies.filter(p => p.type === 'ss').every(p => p.cipher === 'aes-256-gcm'));

    const resSing = createMockRes();
    await subscribe.getSubscribeAccountForUser({
      params: { token: 'legacytoken' },
      query: { type: 'sing-box' },
      headers: {},
      ip: '127.0.0.1',
    }, resSing);
    assert.ok(resSing.jsonData.outbounds.filter(o => o.type === 'shadowsocks').every(o => o.method === 'aes-256-gcm'));
  });

  it('normalizes subscription origins to forced https://', () => {
    assert.equal(subscribe.normalizeSubscribeOrigin('http://panel.example.com'), 'https://panel.example.com');
    assert.equal(subscribe.normalizeSubscribeOrigin('http://panel.example.com/'), 'https://panel.example.com');
    assert.equal(subscribe.normalizeSubscribeOrigin('http://panel.example.com:80'), 'https://panel.example.com');
    assert.equal(subscribe.normalizeSubscribeOrigin('http://panel.example.com:8443/'), 'https://panel.example.com:8443');
    assert.equal(subscribe.normalizeSubscribeOrigin('https://panel.example.com:443/'), 'https://panel.example.com');
    assert.equal(subscribe.normalizeSubscribeOrigin('panel.example.com'), 'https://panel.example.com');
    assert.equal(subscribe.normalizeSubscribeOrigin('//panel.example.com/'), 'https://panel.example.com');
    assert.equal(subscribe.normalizeSubscribeOrigin('http://[2001:db8::1]:80'), 'https://[2001:db8::1]');
  });
});
