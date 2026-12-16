'use strict';

const TELEGRAM_CIDRS = [
  '91.105.192.0/23',
  '91.108.4.0/22',
  '91.108.8.0/21',
  '91.108.16.0/22',
  '91.108.56.0/22',
  '95.161.64.0/20',
  '149.154.160.0/20',
  '185.76.151.0/24',
  '2001:b28:f23c::/48',
  '2001:b28:f23d::/48',
  '2001:b28:f23f::/48',
  '2001:67c:4e8::/48',
  '2a0a:f280::/32',
];

const NETFLIX_CIDRS = [
  '23.246.0.0/18',
  '37.77.184.0/21',
  '45.57.0.0/17',
  '64.120.128.0/17',
  '66.197.128.0/17',
  '108.175.32.0/20',
  '185.2.220.0/22',
  '185.9.188.0/22',
  '192.173.64.0/18',
  '198.38.96.0/19',
  '198.45.48.0/20',
  '207.45.72.0/22',
  '208.75.76.0/22',
];

const GEOSITE_RULE_TAGS = [
  'geosite-private',
  'geosite-category-ads-all',
  'geosite-openai',
  'geosite-anthropic',
  'geosite-google-gemini',
  'geosite-telegram',
  'geosite-youtube',
  'geosite-netflix',
  'geosite-disney',
  'geosite-tiktok',
  'geosite-spotify',
  'geosite-apple',
  'geosite-github',
  'geosite-google',
  'geosite-geolocation-!cn',
  'geosite-cn',
];

const buildRuleSetEntries = (useHttpClient, detourTag) => {
  const buildItem = (tag, url) => ({
    type: 'remote',
    tag,
    format: 'binary',
    url,
    ...(useHttpClient ? {} : { download_detour: detourTag }),
  });
  return [
    ...GEOSITE_RULE_TAGS.map(tag =>
      buildItem(tag, `https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/${tag}.srs`)
    ),
    buildItem('geoip-cn', 'https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-cn.srs'),
  ];
};

const buildSingBoxConfig = ({
  outbounds = [],
  endpoints = [],
  nodeTags = [],
  hasIpv6Only = false,
  inboundMode = 'tun',
  useHttpClient = false,
} = {}) => {
  const nodes = Array.isArray(nodeTags) ? nodeTags.filter(Boolean) : [];
  const nodesOrDirect = nodes.length ? nodes : ['🎯 全球直连'];
  const proxySelectorTag = '🔰 节点选择';

  const inbounds = inboundMode === 'mixed'
    ? [
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: '127.0.0.1',
        listen_port: 2080,
      },
    ]
    : [
      {
        type: 'tun',
        tag: 'tun-in',
        address: ['172.19.0.1/30', 'fdfe:dcba:9876::1/126'],
        auto_route: true,
        strict_route: true,
        platform: {
          http_proxy: {
            enabled: true,
            server: '127.0.0.1',
            listen_port: undefined,
            server_port: 2080,
          },
        },
      },
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: '127.0.0.1',
        listen_port: 2080,
      },
    ];

  // Clean undefined key inside platform.http_proxy
  if (inboundMode !== 'mixed' && inbounds[0].platform && inbounds[0].platform.http_proxy) {
    delete inbounds[0].platform.http_proxy.listen_port;
  }

  const groupOutbounds = [
    {
      type: 'selector',
      tag: proxySelectorTag,
      outbounds: ['⚡ 自动选优', ...nodes, '🎯 全球直连'],
      default: nodes.length ? '⚡ 自动选优' : '🎯 全球直连',
    },
    {
      type: 'urltest',
      tag: '⚡ 自动选优',
      outbounds: [...nodesOrDirect],
      url: 'https://www.gstatic.com/generate_204',
      interval: '3m',
      tolerance: 50,
    },
    {
      type: 'selector',
      tag: '🤖 AI 服务',
      outbounds: [proxySelectorTag, '⚡ 自动选优', ...nodes],
      default: proxySelectorTag,
    },
    {
      type: 'selector',
      tag: '📲 Telegram',
      outbounds: [proxySelectorTag, '⚡ 自动选优', ...nodes],
      default: proxySelectorTag,
    },
    {
      type: 'selector',
      tag: '🎬 流媒体',
      outbounds: [proxySelectorTag, '⚡ 自动选优', ...nodes, '🎯 全球直连'],
      default: proxySelectorTag,
    },
    {
      type: 'selector',
      tag: '🍎 苹果服务',
      outbounds: ['🎯 全球直连', proxySelectorTag, '⚡ 自动选优'],
      default: '🎯 全球直连',
    },
    {
      type: 'selector',
      tag: '🐟 漏网之鱼',
      outbounds: [proxySelectorTag, '⚡ 自动选优', '🎯 全球直连'],
      default: proxySelectorTag,
    },
  ];

  const config = {
    log: {
      level: 'info',
      timestamp: true,
    },
    ...(useHttpClient ? {
      http_clients: [
        {
          tag: 'rule-download',
          detour: nodes.length ? proxySelectorTag : '🎯 全球直连',
        },
      ],
    } : {}),
    dns: {
      servers: [
        {
          type: 'https',
          tag: 'dns-direct',
          server: '223.5.5.5',
          path: '/dns-query',
        },
        {
          type: 'https',
          tag: 'dns-remote',
          server: '1.1.1.1',
          path: '/dns-query',
          detour: nodes.length ? proxySelectorTag : '🎯 全球直连',
        },
      ],
      rules: [
        {
          domain_suffix: ['.cn', '.local', '.lan', '.localhost', '.home.arpa'],
          server: 'dns-direct',
        },
        {
          rule_set: ['geosite-cn', 'geosite-private'],
          server: 'dns-direct',
        },
        {
          rule_set: ['geosite-category-ads-all'],
          action: 'reject',
        },
      ],
      final: 'dns-remote',
      ...(hasIpv6Only ? {} : { strategy: 'prefer_ipv4' }),
    },
    inbounds,
    ...(Array.isArray(endpoints) && endpoints.length ? { endpoints } : {}),
    outbounds: [
      ...groupOutbounds,
      ...(Array.isArray(outbounds) ? outbounds : []),
      {
        type: 'direct',
        tag: '🎯 全球直连',
      },
    ],
    route: {
      auto_detect_interface: true,
      default_domain_resolver: 'dns-direct',
      ...(useHttpClient ? { default_http_client: 'rule-download' } : {}),
      rule_set: buildRuleSetEntries(useHttpClient, nodes.length ? proxySelectorTag : '🎯 全球直连'),
      rules: [
        {
          action: 'sniff',
        },
        {
          protocol: 'dns',
          action: 'hijack-dns',
        },
        {
          ip_is_private: true,
          outbound: '🎯 全球直连',
        },
        {
          domain_suffix: ['.local', '.lan', '.localhost', '.home.arpa'],
          outbound: '🎯 全球直连',
        },
        {
          rule_set: ['geosite-private'],
          outbound: '🎯 全球直连',
        },
        {
          rule_set: ['geosite-category-ads-all'],
          action: 'reject',
        },
        {
          domain_suffix: [
            'openai.com',
            'chatgpt.com',
            'oaistatic.com',
            'oaiusercontent.com',
            'sora.com',
            'anthropic.com',
            'claude.ai',
            'claudeusercontent.com',
            'gemini.google.com',
            'aistudio.google.com',
            'deepmind.com',
            'deepmind.google',
            'notebooklm.google.com',
            'perplexity.ai',
            'x.ai',
            'grok.com',
            'cursor.sh',
            'cursor.com',
            'cursorapi.com',
          ],
          outbound: '🤖 AI 服务',
        },
        {
          rule_set: ['geosite-openai', 'geosite-anthropic', 'geosite-google-gemini'],
          outbound: '🤖 AI 服务',
        },
        {
          rule_set: ['geosite-telegram'],
          outbound: '📲 Telegram',
        },
        {
          ip_cidr: TELEGRAM_CIDRS,
          outbound: '📲 Telegram',
        },
        {
          rule_set: [
            'geosite-youtube',
            'geosite-netflix',
            'geosite-disney',
            'geosite-tiktok',
            'geosite-spotify',
          ],
          outbound: '🎬 流媒体',
        },
        {
          ip_cidr: NETFLIX_CIDRS,
          outbound: '🎬 流媒体',
        },
        {
          rule_set: ['geosite-github', 'geosite-google', 'geosite-geolocation-!cn'],
          outbound: proxySelectorTag,
        },
        {
          rule_set: ['geosite-apple'],
          outbound: '🍎 苹果服务',
        },
        {
          domain_suffix: ['.cn'],
          outbound: '🎯 全球直连',
        },
        {
          rule_set: ['geosite-cn', 'geoip-cn'],
          outbound: '🎯 全球直连',
        },
      ],
      final: '🐟 漏网之鱼',
    },
    experimental: {
      cache_file: {
        enabled: true,
      },
    },
  };

  return config;
};

module.exports = {
  buildSingBoxConfig,
  TELEGRAM_CIDRS,
  NETFLIX_CIDRS,
  GEOSITE_RULE_TAGS,
};
