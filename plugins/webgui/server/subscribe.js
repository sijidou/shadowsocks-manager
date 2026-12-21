'use strict';

const crypto = require('crypto');
const jsYaml = require('js-yaml');
const moment = require('moment');
const knex = appRequire('init/knex').knex;
const macAccount = appRequire('plugins/macAccount/index');
const account = appRequire('plugins/account/index');
const netUtils = appRequire('init/netUtils');
const ciphers = appRequire('init/ciphers');
const flowPlugin = appRequire('plugins/flowSaver/flow');
const flowPack = appRequire('plugins/webgui_order/flowPack');
const clashConfig = appRequire('plugins/webgui/server/clash');
const singboxConfig = appRequire('plugins/webgui/server/singbox');
const shadowrocketConf = appRequire('plugins/webgui/server/shadowrocketConf');

const TIME_UNIT = {
  2: 7 * 24 * 3600000,
  3: 30 * 24 * 3600000,
  4: 24 * 3600000,
  5: 3600000,
};

const ANDROID_ROUTES = [
  'all',
  'bypass-lan',
  'bypass-china',
  'bypass-lan-china',
  'gfwlist',
  'china-list',
  'custom-rules',
];

const TYPE_ALIASES = {
  shadowrocket: 'shadowrocket',
  sr: 'shadowrocket',
  'shadowrocket-conf': 'shadowrocket-conf',
  srconf: 'shadowrocket-conf',
  conf: 'shadowrocket-conf',
  clash: 'clash',
  mihomo: 'clash',
  stash: 'clash',
  'sing-box': 'sing-box',
  singbox: 'sing-box',
  sb: 'sing-box',
  android: 'android',
  sip008: 'android',
  'shadowsocks-android': 'android',
  sip002: 'sip002',
  ss: 'sip002',
  ssd: 'ssd',
  ssr: 'ssr',
  mellow: 'mellow',
  potatso: 'potatso',
};

const isMacAddress = str => {
  return /^([A-Fa-f0-9]{2}[:-]?){5}[A-Fa-f0-9]{2}$/.test(String(str || ''));
};

const formatFlowBytes = input => {
  const bytes = Math.max(0, Number(input) || 0);
  const K = 1000;
  const M = 1000 * 1000;
  const G = 1000 * 1000 * 1000;
  const T = 1000 * 1000 * 1000 * 1000;
  const P = 1000 * 1000 * 1000 * 1000 * 1000;
  if (bytes < K) {
    return `${bytes}B`;
  }
  if (bytes < M) {
    return `${(bytes / K).toFixed(1)}KB`;
  }
  if (bytes < G) {
    return `${(bytes / M).toFixed(1)}MB`;
  }
  if (bytes < T) {
    return `${(bytes / G).toFixed(2)}GB`;
  }
  if (bytes < P) {
    return `${(bytes / T).toFixed(3)}TB`;
  }
  return `${(bytes / P).toFixed(3)}PB`;
};

const normalizePluginName = name => {
  const clean = String(name || '').trim();
  if (clean === 'simple-obfs') {
    return 'obfs-local';
  }
  return clean;
};

const clashPluginToSip003 = clashObj => {
  if (!clashObj || typeof clashObj !== 'object' || !clashObj.plugin) {
    return { plugin: '', opts: '' };
  }
  const pluginName = String(clashObj.plugin).trim();
  const pluginOpts = clashObj['plugin-opts'] && typeof clashObj['plugin-opts'] === 'object'
    ? clashObj['plugin-opts']
    : {};
  const parts = [];
  if (pluginName === 'obfs') {
    if (pluginOpts.mode) {
      parts.push(`obfs=${pluginOpts.mode}`);
    }
    if (pluginOpts.host) {
      parts.push(`obfs-host=${pluginOpts.host}`);
    }
    for (const [k, v] of Object.entries(pluginOpts)) {
      if (k !== 'mode' && k !== 'host' && v !== undefined && v !== null) {
        parts.push(v === true ? k : `${k}=${v}`);
      }
    }
    return { plugin: 'obfs-local', opts: parts.join(';') };
  }
  for (const [k, v] of Object.entries(pluginOpts)) {
    if (v === undefined || v === null) {
      continue;
    }
    if (k === 'mux') {
      parts.push(`mux=${v ? 1 : 0}`);
    } else if (v === true) {
      parts.push(k);
    } else if (v === false) {
      parts.push(`${k}=false`);
    } else {
      parts.push(`${k}=${v}`);
    }
  }
  return { plugin: pluginName, opts: parts.join(';') };
};

const sip003ToClashPlugin = (pluginName, optsStr) => {
  const cleanName = String(pluginName || '').trim();
  if (!cleanName) {
    return null;
  }
  const tokens = String(optsStr || '')
    .split(';')
    .map(t => t.trim())
    .filter(Boolean);
  const kv = {};
  for (const token of tokens) {
    const eqIdx = token.indexOf('=');
    if (eqIdx === -1) {
      kv[token] = true;
    } else {
      const k = token.slice(0, eqIdx).trim();
      const v = token.slice(eqIdx + 1).trim();
      if (k) {
        kv[k] = v;
      }
    }
  }
  if (cleanName === 'obfs-local' || cleanName === 'simple-obfs' || cleanName === 'obfs') {
    const clashOpts = {};
    if (kv.obfs) {
      clashOpts.mode = kv.obfs;
    }
    if (kv['obfs-host']) {
      clashOpts.host = kv['obfs-host'];
    }
    for (const [k, v] of Object.entries(kv)) {
      if (k !== 'obfs' && k !== 'obfs-host') {
        clashOpts[k] = v;
      }
    }
    return {
      plugin: 'obfs',
      ...(Object.keys(clashOpts).length ? { 'plugin-opts': clashOpts } : {}),
    };
  }
  if (cleanName === 'v2ray-plugin') {
    const clashOpts = {};
    for (const [k, v] of Object.entries(kv)) {
      if (k === 'mux') {
        clashOpts.mux = v !== '0' && v !== 'false' && v !== false;
      } else if (v === 'true') {
        clashOpts[k] = true;
      } else if (v === 'false') {
        clashOpts[k] = false;
      } else {
        clashOpts[k] = v;
      }
    }
    return {
      plugin: 'v2ray-plugin',
      ...(Object.keys(clashOpts).length ? { 'plugin-opts': clashOpts } : {}),
    };
  }
  return {
    plugin: cleanName,
    ...(Object.keys(kv).length ? { 'plugin-opts': kv } : {}),
  };
};

const parsePluginOptions = (rawPluginOptions, port) => {
  const empty = { sip003: '', sip008: null, clash: null, singbox: null };
  if (rawPluginOptions === undefined || rawPluginOptions === null) {
    return empty;
  }
  let text = typeof rawPluginOptions === 'string'
    ? rawPluginOptions
    : JSON.stringify(rawPluginOptions);
  if (port !== undefined && port !== null) {
    text = text.replace(/\$\{port\}/g, String(port));
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return empty;
  }

  let explicitClash = null;
  let explicitSip003 = '';
  let rawPlugin = '';
  let rawOpts = '';

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') {
        if (parsed.clash && typeof parsed.clash === 'object' && parsed.clash.plugin) {
          explicitClash = parsed.clash;
        }
        if (typeof parsed.sip003 === 'string' && parsed.sip003.trim()) {
          explicitSip003 = parsed.sip003.trim();
        } else if (typeof parsed.plugin === 'string' && parsed.plugin.trim()) {
          rawPlugin = parsed.plugin.trim();
          rawOpts = typeof parsed.plugin_opts === 'string'
            ? parsed.plugin_opts.trim()
            : (typeof parsed.pluginOpts === 'string' ? parsed.pluginOpts.trim() : '');
          explicitSip003 = rawOpts ? `${rawPlugin};${rawOpts}` : rawPlugin;
        } else if (explicitClash) {
          const converted = clashPluginToSip003(explicitClash);
          rawPlugin = converted.plugin;
          rawOpts = converted.opts;
          explicitSip003 = rawOpts ? `${rawPlugin};${rawOpts}` : rawPlugin;
        }
      }
    } catch (err) {
      // Fall through to plain SIP003 string parser
    }
  }

  if (!explicitSip003 && !explicitClash) {
    explicitSip003 = trimmed;
  }

  if (!rawPlugin && explicitSip003) {
    const semiIdx = explicitSip003.indexOf(';');
    if (semiIdx === -1) {
      rawPlugin = explicitSip003.trim();
      rawOpts = '';
    } else {
      rawPlugin = explicitSip003.slice(0, semiIdx).trim();
      rawOpts = explicitSip003.slice(semiIdx + 1).trim();
    }
  }

  const normalizedPlugin = normalizePluginName(rawPlugin);
  if (!normalizedPlugin && !explicitClash) {
    return empty;
  }

  const sip008 = normalizedPlugin
    ? { plugin: normalizedPlugin, ...(rawOpts ? { plugin_opts: rawOpts } : { plugin_opts: '' }) }
    : null;
  const singbox = normalizedPlugin
    ? { plugin: normalizedPlugin, ...(rawOpts ? { plugin_opts: rawOpts } : {}) }
    : null;
  const clash = explicitClash || sip003ToClashPlugin(normalizedPlugin, rawOpts);

  return {
    sip003: explicitSip003,
    sip008,
    clash,
    singbox,
  };
};

const deterministicUuid = seed => {
  const hash = crypto.createHash('sha256').update(String(seed)).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

const dedupeServers = servers => {
  if (!Array.isArray(servers)) {
    return [];
  }
  const used = new Set();
  return servers.map((server, idx) => {
    const baseName = (
      server.subscribeName ||
      server.displayName ||
      server.name ||
      `Node ${idx + 1}`
    ).toString().trim() || `Node ${idx + 1}`;
    let candidate = baseName;
    let suffix = 2;
    while (used.has(candidate)) {
      candidate = `${baseName} (${suffix})`;
      suffix += 1;
    }
    used.add(candidate);
    return {
      ...server,
      displayName: candidate,
    };
  });
};

const detectSubscribeType = (queryType, ssrQuery, userAgent) => {
  if (ssrQuery === '1' || ssrQuery === 1 || ssrQuery === true) {
    return 'ssr';
  }
  const explicit = String(queryType || '').trim().toLowerCase();
  if (explicit && TYPE_ALIASES[explicit]) {
    return TYPE_ALIASES[explicit];
  }
  const ua = String(userAgent || '');
  if (/sing-box|\bSFA\b|\bSFI\b|\bSFM\b|\bSFT\b|\bSFD\b/i.test(ua)) {
    return 'sing-box';
  }
  if (/clash|mihomo|stash|flclash|verge/i.test(ua)) {
    return 'clash';
  }
  if (/shadowsocks-android|com\.github\.shadowsocks|ss-android/i.test(ua)) {
    return 'android';
  }
  return 'shadowrocket';
};

const shouldUseSingBoxHttpClient = (sbverQuery, userAgent) => {
  const versionCandidate = String(sbverQuery || '').trim() ||
    (() => {
      const m = String(userAgent || '').match(/sing-box[\s/]+(\d+\.\d+)/i);
      return m ? m[1] : '';
    })();
  if (!versionCandidate) {
    return false;
  }
  const m = versionCandidate.match(/^(\d+)\.(\d+)/);
  if (!m) {
    return false;
  }
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return major > 1 || (major === 1 && minor >= 14);
};

const parseAccountData = data => {
  if (!data) {
    return {};
  }
  if (typeof data === 'object') {
    return data;
  }
  try {
    return JSON.parse(data);
  } catch (err) {
    return {};
  }
};

const computeAccountUsage = async accountInfo => {
  if (!accountInfo) {
    return {
      usedBytes: 0,
      totalBytes: null,
      remainingBytes: null,
      expireMs: null,
      expireSec: null,
      isExpired: false,
      summaryText: '',
    };
  }
  const data = parseAccountData(accountInfo.data);
  const now = Date.now();
  const type = Number(accountInfo.type) || 1;

  if (type === 1) {
    const from = Number(data.create) || 0;
    const flowResult = accountInfo.id
      ? await flowPlugin.getServerPortFlowWithScale(0, accountInfo.id, [from, now], true).catch(() => [0])
      : [0];
    const usedBytes = Math.max(0, Number(flowResult && flowResult[0]) || 0);
    return {
      usedBytes,
      totalBytes: null,
      remainingBytes: null,
      expireMs: null,
      expireSec: null,
      isExpired: false,
      summaryText: usedBytes > 0
        ? `已用 ${formatFlowBytes(usedBytes)} / 不限流量 · 长期有效`
        : '长期有效 · 不限流量',
    };
  }

  const periodMs = TIME_UNIT[type] || TIME_UNIT[3];
  const create = Number(data.create) || now;
  const limit = Number(data.limit) || 0;
  const baseFlow = Math.max(0, Number(data.flow) || 0);
  const expireMs = create + limit * periodMs;
  const expireSec = Math.floor(expireMs / 1000);
  const isExpired = expireMs <= now;

  const elapsed = Math.max(0, now - create);
  const periodsPassed = periodMs > 0 ? Math.floor(elapsed / periodMs) : 0;
  const from = create + periodsPassed * periodMs;
  const to = from + periodMs;

  const extraFlow = accountInfo.id
    ? await flowPack.getFlowPack(accountInfo.id, from, to).catch(() => 0)
    : 0;
  const totalBytes = baseFlow + Math.max(0, Number(extraFlow) || 0);
  const flowResult = accountInfo.id
    ? await flowPlugin.getServerPortFlowWithScale(0, accountInfo.id, [from, to], true).catch(() => [0])
    : [0];
  const usedBytes = Math.max(0, Number(flowResult && flowResult[0]) || 0);
  const remainingBytes = totalBytes > 0 ? Math.max(0, totalBytes - usedBytes) : 0;

  const remainMs = expireMs - now;
  const expireText = remainMs <= 0
    ? '已过期'
    : remainMs >= 48 * 3600000
      ? moment(expireMs).format('YYYY-MM-DD过期')
      : remainMs >= 3600000
        ? `${Math.floor(remainMs / 3600000)}小时后过期`
        : `${Math.max(1, Math.floor(remainMs / 60000))}分钟后过期`;

  const flowText = totalBytes > 0
    ? `${formatFlowBytes(usedBytes)} / ${formatFlowBytes(totalBytes)} (${((usedBytes * 100) / totalBytes).toFixed(1)}%)`
    : formatFlowBytes(usedBytes);

  return {
    usedBytes,
    totalBytes,
    remainingBytes,
    expireMs,
    expireSec,
    isExpired,
    summaryText: `${flowText} · ${expireText}`,
  };
};

const extractWgPrivateKey = keyStr => {
  if (!keyStr) {
    return '';
  }
  const str = String(keyStr);
  if (str.includes(':')) {
    return str.split(':')[1] || '';
  }
  return str;
};

const computeWgClientAddress = (serverNet, accountPort) => {
  const parts = String(serverNet || '10.0.0.0').split('.');
  const p0 = parts[0] || '10';
  const p1 = parts[1] || '0';
  const portNum = Number(accountPort) || 1;
  const a = portNum % 254;
  const b = (portNum - a) / 254;
  return `${p0}.${p1}.${b}.${a + 1}/32`;
};

const getSubscribeAccountForUser = async (req, res) => {
  try {
    const query = req.query || {};
    const headers = req.headers || {};
    const type = detectSubscribeType(query.type, query.ssr, headers['user-agent']);
    const resolveIp = +query.ip;
    const showFlow = +query.flow;
    const token = req.params && req.params.token;
    const ip = req.ip;

    if (!token) {
      return res.status(403).end();
    }

    let subscribeAccount = {};
    if (isMacAddress(token)) {
      subscribeAccount = await macAccount.getMacAccountForSubscribe(token, ip);
    } else {
      const accountSettingRow = await knex('webguiSetting').where({ key: 'account' }).first();
      const parsedAccountSetting = accountSettingRow ? JSON.parse(accountSettingRow.value) : { subscribe: true };
      const isSubscribeOn = parsedAccountSetting.subscribe !== undefined ? !!parsedAccountSetting.subscribe : true;
      if (!isSubscribeOn) {
        return res.status(404).end();
      }
      subscribeAccount = await account.getAccountForSubscribe(token, ip);
    }

    if (!subscribeAccount || !subscribeAccount.account) {
      return res.status(403).end();
    }

    const acc = subscribeAccount.account;
    const baseSettingRow = await knex('webguiSetting').where({ key: 'base' }).first();
    const baseSetting = baseSettingRow ? JSON.parse(baseSettingRow.value) : {};
    const siteTitle = String(baseSetting.title || 'ssmgr').replace(/[\r\n]/g, ' ').trim() || 'ssmgr';

    const usage = await computeAccountUsage(acc);

    const userInfoParts = [
      'upload=0',
      `download=${Math.round(usage.usedBytes)}`,
    ];
    if (usage.totalBytes !== null && usage.totalBytes > 0) {
      userInfoParts.push(`total=${Math.round(usage.totalBytes)}`);
    }
    if (usage.expireSec !== null) {
      userInfoParts.push(`expire=${usage.expireSec}`);
    }

    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Profile-Update-Interval', '24');
    res.set('Profile-Title', `base64:${Buffer.from(siteTitle, 'utf8').toString('base64')}`);
    res.set('Subscription-Userinfo', userInfoParts.join('; '));

    if (type === 'shadowrocket-conf') {
      res.type('text/plain; charset=utf-8');
      return res.send(shadowrocketConf.buildShadowrocketConf({ title: siteTitle }));
    }

    const rawServers = Array.isArray(subscribeAccount.server) ? subscribeAccount.server : [];
    const wgPrivateKey = extractWgPrivateKey(acc.key);

    const resolvedServers = [];
    for (const s of rawServers) {
      if (!s || !['Shadowsocks', 'Trojan', 'WireGuard'].includes(s.type)) {
        continue;
      }
      const host = await netUtils.resolveClientAddress(s, !!resolveIp);
      const isIpv6Node = netUtils.isIPv6(host) || s.hostMode === 'ipv6';
      if (s.type === 'Shadowsocks') {
        const shift = Number(s.shift) || 0;
        const nodePort = Number(acc.port) + shift;
        const effectiveMethod = ciphers.resolveEffectiveMethod(acc, s).method;
        const pluginInfo = parsePluginOptions(s.pluginOptions, nodePort);
        resolvedServers.push({
          ...s,
          host,
          isIpv6Node,
          nodePort,
          effectiveMethod,
          pluginInfo,
        });
      } else if (s.type === 'Trojan') {
        const shift = Number(s.shift) || 0;
        const tjPort = Number(s.tjPort) || (Number(acc.port) + shift);
        resolvedServers.push({
          ...s,
          host,
          isIpv6Node,
          tjPort,
        });
      } else if (s.type === 'WireGuard') {
        if (!s.wgPort || !s.key || !wgPrivateKey) {
          continue;
        }
        resolvedServers.push({
          ...s,
          host,
          isIpv6Node,
          wgPort: Number(s.wgPort),
          wgClientIp: computeWgClientAddress(s.net, acc.port),
          wgPrivateKey,
        });
      }
    }

    const nodes = dedupeServers(resolvedServers);
    const ssNodes = nodes.filter(s => s.type === 'Shadowsocks');
    const trojanNodes = nodes.filter(s => s.type === 'Trojan');
    const wgNodes = nodes.filter(s => s.type === 'WireGuard');

    if (type === 'android') {
      const requestedRoute = String(query.route || '').trim();
      const route = ANDROID_ROUTES.includes(requestedRoute) ? requestedRoute : 'bypass-lan-china';
      const requestedDns = String(query.dns || '').trim().replace(/[\r\n]/g, '');
      const remoteDns = requestedDns || 'dns.google';

      const servers = ssNodes.map(s => {
        const entry = {
          id: deterministicUuid(`${acc.id}:${s.id}:${s.displayName}`),
          remarks: s.displayName,
          server: netUtils.stripBrackets(s.host),
          server_port: s.nodePort,
          password: String(acc.password),
          method: s.effectiveMethod,
          route,
          remote_dns: remoteDns,
          ipv6: true,
          udpdns: false,
        };
        if (s.pluginInfo && s.pluginInfo.sip008 && s.pluginInfo.sip008.plugin) {
          entry.plugin = s.pluginInfo.sip008.plugin;
          if (s.pluginInfo.sip008.plugin_opts) {
            entry.plugin_opts = s.pluginInfo.sip008.plugin_opts;
          }
        }
        return entry;
      });

      const sip008 = {
        version: 1,
        remarks: siteTitle,
        bytes_used: Math.round(usage.usedBytes),
        ...(usage.remainingBytes !== null ? { bytes_remaining: Math.round(usage.remainingBytes) } : {}),
        servers,
      };
      return res.json(sip008);
    }

    if (type === 'clash') {
      const proxies = [
        ...ssNodes.map(s => ({
          name: s.displayName,
          type: 'ss',
          server: netUtils.stripBrackets(s.host),
          port: s.nodePort,
          cipher: s.effectiveMethod,
          password: String(acc.password),
          udp: true,
          ...(s.isIpv6Node ? { ipv6: true } : {}),
          ...(s.pluginInfo && s.pluginInfo.clash ? s.pluginInfo.clash : {}),
        })),
        ...trojanNodes.map(s => ({
          name: s.displayName,
          type: 'trojan',
          server: netUtils.stripBrackets(s.host),
          port: s.tjPort,
          password: `${acc.port}:${acc.password}`,
          udp: true,
          ...(s.isIpv6Node ? { ipv6: true } : {}),
        })),
        ...wgNodes.map(s => ({
          name: s.displayName,
          type: 'wireguard',
          server: netUtils.stripBrackets(s.host),
          port: s.wgPort,
          ip: s.wgClientIp.replace(/\/32$/, ''),
          'private-key': s.wgPrivateKey,
          'public-key': s.key,
          udp: true,
          mtu: 1420,
        })),
      ];
      const proxyNames = proxies.map(p => p.name);
      const hasIpv6 = nodes.some(s => s.isIpv6Node);
      const generatedClash = clashConfig.buildClashConfig({
        proxies,
        proxyNames,
        hasIpv6,
      });
      res.type('text/yaml; charset=utf-8');
      return res.send(jsYaml.dump(generatedClash, { lineWidth: -1, noRefs: true }));
    }

    if (type === 'sing-box') {
      const inboundMode = query.inbound === 'mixed' ? 'mixed' : 'tun';
      const useHttpClient = shouldUseSingBoxHttpClient(query.sbver, headers['user-agent']);
      const outbounds = [];
      const endpoints = [];
      const nodeTags = [];

      for (const s of ssNodes) {
        outbounds.push({
          type: 'shadowsocks',
          tag: s.displayName,
          server: netUtils.stripBrackets(s.host),
          server_port: s.nodePort,
          method: s.effectiveMethod,
          password: String(acc.password),
          ...(s.pluginInfo && s.pluginInfo.singbox && s.pluginInfo.singbox.plugin
            ? {
                plugin: s.pluginInfo.singbox.plugin,
                ...(s.pluginInfo.singbox.plugin_opts ? { plugin_opts: s.pluginInfo.singbox.plugin_opts } : {}),
              }
            : {}),
        });
        nodeTags.push(s.displayName);
      }

      for (const s of trojanNodes) {
        const cleanHost = netUtils.stripBrackets(s.host);
        outbounds.push({
          type: 'trojan',
          tag: s.displayName,
          server: cleanHost,
          server_port: s.tjPort,
          password: `${acc.port}:${acc.password}`,
          tls: {
            enabled: true,
            ...(netUtils.isIP(cleanHost) ? {} : { server_name: cleanHost }),
          },
        });
        nodeTags.push(s.displayName);
      }

      for (const s of wgNodes) {
        endpoints.push({
          type: 'wireguard',
          tag: s.displayName,
          address: [s.wgClientIp],
          private_key: s.wgPrivateKey,
          peers: [
            {
              address: netUtils.stripBrackets(s.host),
              port: s.wgPort,
              public_key: s.key,
              allowed_ips: ['0.0.0.0/0', '::/0'],
            },
          ],
          mtu: 1420,
        });
        nodeTags.push(s.displayName);
      }

      const hasIpv6Only = nodes.length > 0 && nodes.every(s => s.isIpv6Node);
      const generatedSingBox = singboxConfig.buildSingBoxConfig({
        outbounds,
        endpoints,
        nodeTags,
        hasIpv6Only,
        inboundMode,
        useHttpClient,
      });
      return res.json(generatedSingBox);
    }

    if (type === 'ssd') {
      const ssdInfo = {
        airport: siteTitle,
        port: acc.port,
        encryption: ssNodes[0] ? ssNodes[0].effectiveMethod : ciphers.DEFAULT_2022_METHOD,
        password: String(acc.password),
        servers: ssNodes.map(s => ({
          id: s.id,
          server: netUtils.stripBrackets(s.host),
          port: s.nodePort,
          encryption: s.effectiveMethod,
          remarks: s.displayName,
        })),
      };
      if (acc.type !== 1 && showFlow) {
        if (usage.expireMs) {
          ssdInfo.expiry = moment(usage.expireMs).format('YYYY-MM-DD HH:mm:ss');
        }
        if (usage.totalBytes !== null) {
          ssdInfo.traffic_used = usage.usedBytes / (1000 * 1000 * 1000);
          ssdInfo.traffic_total = usage.totalBytes / (1000 * 1000 * 1000);
        }
      }
      res.type('text/plain; charset=utf-8');
      return res.send('ssd://' + Buffer.from(JSON.stringify(ssdInfo)).toString('base64'));
    }

    if (type === 'mellow') {
      const serversBlock = ssNodes.map(s => {
        const fmtHost = netUtils.formatHostForUrl(s.host);
        return `${s.displayName}, ss, ss://${s.effectiveMethod}:${acc.password}@${fmtHost}:${s.nodePort}\n`;
      }).join('');
      const groupLine = `allServers, ${ssNodes.map(s => s.displayName).join(':') || 'Direct'}, latency, interval=300, timeout=6`;
      const template = [
        '[Endpoint]',
        '@{SERVERS}',
        'Direct, builtin, freedom, domainStrategy=UseIP',
        'Dns-Out, builtin, dns',
        '[EndpointGroup]',
        '@{GROUP}',
        '[RoutingRule]',
        'DOMAIN-KEYWORD, geosite:cn, Direct',
        'GEOIP, cn, Direct',
        'GEOIP, private, Direct',
        'FINAL, allServers',
        '[Dns]',
        'hijack = Dns-Out',
        '[DnsServer]',
        'localhost',
        '8.8.8.8',
      ].join('\n')
        .replace('@{SERVERS}', serversBlock)
        .replace('@{GROUP}', groupLine);
      res.type('text/plain; charset=utf-8');
      return res.send(template);
    }

    if (type === 'ssr') {
      const ssrLines = ssNodes.map(s => {
        const cleanHost = netUtils.stripBrackets(s.host);
        return 'ssr://' + netUtils.urlsafeBase64(
          `${cleanHost}:${s.nodePort}:origin:${s.effectiveMethod}:plain:${netUtils.urlsafeBase64(acc.password)}/?obfsparam=&remarks=${netUtils.urlsafeBase64(s.displayName)}&group=${netUtils.urlsafeBase64(siteTitle)}`
        );
      });
      res.type('text/plain; charset=utf-8');
      return res.send(Buffer.from(ssrLines.join('\r\n')).toString('base64'));
    }

    if (type === 'shadowrocket') {
      const lines = [`REMARKS=${siteTitle}`];
      if (showFlow && usage.summaryText) {
        lines.push(`STATUS=${usage.summaryText}`);
      }
      for (const s of ssNodes) {
        lines.push(netUtils.buildSsUrl(
          s.effectiveMethod,
          acc.password,
          s.host,
          s.nodePort,
          s.displayName,
          s.pluginInfo ? s.pluginInfo.sip003 : ''
        ));
      }
      for (const s of trojanNodes) {
        lines.push(
          `trojan://${encodeURIComponent(`${acc.port}:${acc.password}`)}@${netUtils.formatHostForUrl(s.host)}:${s.tjPort}#${encodeURIComponent(s.displayName)}`
        );
      }
      for (const s of wgNodes) {
        lines.push(
          `wg://${netUtils.formatHostForUrl(s.host)}:${s.wgPort}?publicKey=${encodeURIComponent(s.key)}&privateKey=${encodeURIComponent(s.wgPrivateKey)}&ip=${encodeURIComponent(s.wgClientIp)}&dns=1.1.1.1&mtu=1420#${encodeURIComponent(s.displayName)}`
        );
      }
      res.type('text/plain; charset=utf-8');
      return res.send(Buffer.from(lines.join('\r\n')).toString('base64'));
    }

    // Default / sip002 / potatso
    const ssLines = [
      ...ssNodes.map(s => netUtils.buildSsUrl(
        s.effectiveMethod,
        acc.password,
        s.host,
        s.nodePort,
        s.displayName,
        s.pluginInfo ? s.pluginInfo.sip003 : ''
      )),
      ...trojanNodes.map(s =>
        `trojan://${encodeURIComponent(`${acc.port}:${acc.password}`)}@${netUtils.formatHostForUrl(s.host)}:${s.tjPort}#${encodeURIComponent(s.displayName)}`
      ),
    ];
    res.type('text/plain; charset=utf-8');
    return res.send(Buffer.from(ssLines.join('\r\n')).toString('base64'));
  } catch (err) {
    console.log(err);
    return res.status(403).end();
  }
};

const normalizeSubscribeOrigin = raw => {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) { return ''; }
  let candidate = trimmed;
  if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`;
  } else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    candidate = `https://${candidate.replace(/^\/+/, '')}`;
  }
  try {
    const u = new URL(candidate);
    if (u.protocol === 'http:' && (u.port === '' || u.port === '80')) {
      u.port = '';
    }
    u.protocol = 'https:';
    if (u.port === '443') {
      u.port = '';
    }
    const basePath = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');
    return `${u.origin}${basePath}`;
  } catch {
    return candidate.replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
  }
};

module.exports = {
  parsePluginOptions,
  deterministicUuid,
  dedupeServers,
  detectSubscribeType,
  normalizeSubscribeOrigin,
  computeAccountUsage,
  getSubscribeAccountForUser,
};
