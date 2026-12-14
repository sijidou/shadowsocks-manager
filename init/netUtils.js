'use strict';

const net = require('net');
const dns = require('dns');
const crypto = require('crypto');

const VALID_HOST_MODES = ['auto', 'ipv6', 'domain'];

const stripBrackets = host => {
  const s = String(host || '').trim();
  if (s.startsWith('[') && s.endsWith(']')) {
    return s.slice(1, -1);
  }
  return s;
};

const isIP = host => net.isIP(stripBrackets(host));
const isIPv4 = host => isIP(host) === 4;
const isIPv6 = host => isIP(host) === 6;

const normalizeHostMode = hostMode => {
  return VALID_HOST_MODES.includes(hostMode) ? hostMode : 'auto';
};

const formatHostForUrl = host => {
  const s = stripBrackets(host);
  if (!s) { return ''; }
  if (net.isIP(s) === 6) {
    return `[${s}]`;
  }
  return s;
};

const parseHostPort = (address, defaultPort = null) => {
  const raw = String(address || '').trim();
  if (!raw) {
    return { host: '', port: defaultPort };
  }
  if (raw.startsWith('[')) {
    const endBracket = raw.indexOf(']');
    if (endBracket > 0) {
      const host = raw.slice(1, endBracket);
      const rest = raw.slice(endBracket + 1);
      if (rest.startsWith(':') && /^\d+$/.test(rest.slice(1))) {
        return { host, port: Number(rest.slice(1)) };
      }
      return { host, port: defaultPort };
    }
  }
  if (net.isIP(raw) === 6) {
    return { host: raw, port: defaultPort };
  }
  const firstColon = raw.indexOf(':');
  const lastColon = raw.lastIndexOf(':');
  if (firstColon !== -1 && firstColon === lastColon) {
    const hostPart = raw.slice(0, lastColon) || '0.0.0.0';
    const portPart = raw.slice(lastColon + 1);
    if (/^\d+$/.test(portPart)) {
      return { host: hostPart, port: Number(portPart) };
    }
  } else if (lastColon > 0) {
    const prefix = raw.slice(0, lastColon);
    const portPart = raw.slice(lastColon + 1);
    if (/^\d+$/.test(portPart) && net.isIP(stripBrackets(prefix)) === 6) {
      return { host: stripBrackets(prefix), port: Number(portPart) };
    }
  }
  return { host: stripBrackets(raw), port: defaultPort };
};

const pickClientHost = (serverOrHost, hostModeArg, clientHostArg) => {
  let raw = '';
  let hostMode = normalizeHostMode(hostModeArg);
  if (serverOrHost && typeof serverOrHost === 'object') {
    raw = String(serverOrHost.clientHost || serverOrHost.host || '').trim();
    hostMode = normalizeHostMode(serverOrHost.hostMode || hostModeArg);
  } else {
    raw = String(clientHostArg || serverOrHost || '').trim();
  }
  if (!raw) { return ''; }

  const stripped = stripBrackets(raw);
  if (hostMode === 'ipv6' || isIPv6(stripped) || raw.startsWith('[')) {
    return stripped;
  }
  if (hostMode === 'domain') {
    return stripped;
  }
  if (stripped.includes(':') && !isIPv6(stripped)) {
    const hosts = stripped.split(':').filter(Boolean);
    if (hosts.length > 0) {
      return hosts[crypto.randomInt(0, hosts.length)];
    }
  }
  return stripped;
};

const resolveClientAddress = async (server, resolveIp = false) => {
  const picked = pickClientHost(server);
  if (!picked || !resolveIp || isIP(picked)) {
    return picked;
  }
  const hostMode = normalizeHostMode(server && server.hostMode);
  try {
    const options = hostMode === 'ipv6' ? { family: 6 } : { all: false };
    const result = await dns.promises.lookup(picked, options);
    return result && result.address ? result.address : picked;
  } catch {
    return picked;
  }
};

const urlsafeBase64 = str => {
  return Buffer.from(str, 'utf8')
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
};

const buildSsUrl = (method, password, host, port, tag = '', pluginStr = '') => {
  const userinfo = urlsafeBase64(`${method}:${password}`);
  const formattedHost = formatHostForUrl(host);
  let url = `ss://${userinfo}@${formattedHost}:${port}`;
  if (pluginStr) {
    url += `/?plugin=${encodeURIComponent(pluginStr)}`;
  }
  if (tag) {
    url += `#${encodeURIComponent(tag)}`;
  }
  return url;
};

module.exports = {
  VALID_HOST_MODES,
  stripBrackets,
  isIP,
  isIPv4,
  isIPv6,
  normalizeHostMode,
  formatHostForUrl,
  parseHostPort,
  pickClientHost,
  resolveClientAddress,
  urlsafeBase64,
  buildSsUrl,
};
