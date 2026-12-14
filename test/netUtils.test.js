'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const netUtils = require('../init/netUtils');
const wgUtils = require('../init/wgUtils');

describe('init/netUtils IPv6 & single-domain helpers', () => {
  it('parses IPv6, IPv4, and domain host:port inputs accurately', () => {
    assert.deepEqual(netUtils.parseHostPort('[2001:db8::1]:6002'), {
      host: '2001:db8::1',
      port: 6002,
    });
    assert.deepEqual(netUtils.parseHostPort('[::1]', 6002), {
      host: '::1',
      port: 6002,
    });
    assert.deepEqual(netUtils.parseHostPort('2001:db8::1', 6001), {
      host: '2001:db8::1',
      port: 6001,
    });
    assert.deepEqual(netUtils.parseHostPort('node.example.com:6002'), {
      host: 'node.example.com',
      port: 6002,
    });
    assert.deepEqual(netUtils.parseHostPort('127.0.0.1:6001'), {
      host: '127.0.0.1',
      port: 6001,
    });
    assert.deepEqual(netUtils.parseHostPort(':6002'), {
      host: '0.0.0.0',
      port: 6002,
    });
  });

  it('picks client host respecting hostMode, IPv6, domain, clientHost override, and legacy multi-IP', () => {
    assert.equal(
      netUtils.pickClientHost({ host: '2001:db8::1', hostMode: 'ipv6' }),
      '2001:db8::1'
    );
    assert.equal(
      netUtils.pickClientHost({ host: '2001:db8::1', hostMode: 'auto' }),
      '2001:db8::1'
    );
    assert.equal(
      netUtils.pickClientHost({ host: '[::1]', hostMode: 'ipv6' }),
      '::1'
    );
    assert.equal(
      netUtils.pickClientHost({ host: 'node.example.com', hostMode: 'domain' }),
      'node.example.com'
    );
    assert.equal(
      netUtils.pickClientHost({
        host: '10.0.0.1',
        clientHost: 'edge.example.com',
        hostMode: 'domain',
      }),
      'edge.example.com'
    );

    const pickedLegacy = netUtils.pickClientHost({
      host: '1.1.1.1:2.2.2.2',
      hostMode: 'auto',
    });
    assert.ok(pickedLegacy === '1.1.1.1' || pickedLegacy === '2.2.2.2');
  });

  it('formats URL hosts and builds SIP002 ss:// URLs properly', () => {
    assert.equal(netUtils.formatHostForUrl('2001:db8::1'), '[2001:db8::1]');
    assert.equal(netUtils.formatHostForUrl('[::1]'), '[::1]');
    assert.equal(netUtils.formatHostForUrl('node.example.com'), 'node.example.com');
    assert.equal(netUtils.formatHostForUrl('127.0.0.1'), '127.0.0.1');

    const v6Url = netUtils.buildSsUrl(
      'aes-256-gcm',
      'secret',
      '2001:db8::1',
      8388,
      'Tag v6'
    );
    const expectedV6UserInfo = netUtils.urlsafeBase64('aes-256-gcm:secret');
    assert.equal(v6Url, `ss://${expectedV6UserInfo}@[2001:db8::1]:8388#Tag%20v6`);

    const aead2022Key = '++//+11223344556677889900aabbccdd==';
    const ss2022Url = netUtils.buildSsUrl(
      '2022-blake3-aes-256-gcm',
      aead2022Key,
      'node.example.com',
      9000,
      'Node#1',
      'v2ray-plugin;tls;host=node.example.com'
    );
    const [prefix, fragment] = ss2022Url.split('#');
    const [baseUrl, query] = prefix.split('/?plugin=');
    const userInfo = baseUrl.slice('ss://'.length, baseUrl.indexOf('@'));
    assert.equal(userInfo.includes('+'), false);
    assert.equal(userInfo.includes('/'), false);
    assert.equal(userInfo.includes('='), false);
    assert.equal(baseUrl.endsWith('@node.example.com:9000'), true);
    assert.equal(decodeURIComponent(query), 'v2ray-plugin;tls;host=node.example.com');
    assert.equal(fragment, 'Node%231');
  });
});

describe('init/wgUtils X25519 key generation', () => {
  it('generates valid 32-byte Base64 public and private keys', () => {
    const kp = wgUtils.generateKeyPair();
    assert.equal(typeof kp.publicKey, 'string');
    assert.equal(typeof kp.privateKey, 'string');
    assert.notEqual(kp.publicKey, kp.privateKey);
    assert.equal(Buffer.from(kp.publicKey, 'base64').length, 32);
    assert.equal(Buffer.from(kp.privateKey, 'base64').length, 32);

    const combined = wgUtils.generateKeyPairString();
    const parts = combined.split(':');
    assert.equal(parts.length, 2);
    assert.equal(Buffer.from(parts[0], 'base64').length, 32);
    assert.equal(Buffer.from(parts[1], 'base64').length, 32);
  });
});
