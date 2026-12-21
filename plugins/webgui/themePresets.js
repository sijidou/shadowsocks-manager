'use strict';

const DEFAULT_PRESET_ID = 'nord';

const RAW_PRESETS = [
  {
    id: 'nord',
    name: 'Nord',
    subtitle: '极地冰蓝 · 极光青',
    lightPrimary: '#35658A',
    lightAccent: '#2D7466',
    darkPrimary: '#88C0D0',
    darkAccent: '#A3BE8C',
    darkToolbar: '#243647',
  },
  {
    id: 'dracula',
    name: 'Dracula',
    subtitle: '暗夜魅紫 · 霓虹粉',
    lightPrimary: '#6A3FB5',
    lightAccent: '#B82573',
    darkPrimary: '#BD93F9',
    darkAccent: '#FF79C6',
    darkToolbar: '#31264A',
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    subtitle: '东京夜蓝 · 紫罗兰',
    lightPrimary: '#2358B8',
    lightAccent: '#7340B8',
    darkPrimary: '#7AA2F7',
    darkAccent: '#BB9AF7',
    darkToolbar: '#1F2A48',
  },
  {
    id: 'gruvbox',
    name: 'Gruvbox',
    subtitle: '复古暖橙 · 矿石青',
    lightPrimary: '#AF3A03',
    lightAccent: '#427B58',
    darkPrimary: '#FE8019',
    darkAccent: '#8EC07C',
    darkToolbar: '#422E20',
  },
  {
    id: 'catppuccin',
    name: 'Catppuccin',
    subtitle: '薰衣草紫 · 蜜桃橙',
    lightPrimary: '#7832D8',
    lightAccent: '#B4481B',
    darkPrimary: '#CBA6F7',
    darkAccent: '#FAB387',
    darkToolbar: '#312547',
  },
  {
    id: 'rose-pine',
    name: 'Rosé Pine',
    subtitle: '雾玫瑰粉 · 松针青',
    lightPrimary: '#A43E5D',
    lightAccent: '#286983',
    darkPrimary: '#EBBCBA',
    darkAccent: '#9CCFD8',
    darkToolbar: '#3E2534',
  },
  {
    id: 'everforest',
    name: 'Everforest',
    subtitle: '森系草绿 · 溪涧青',
    lightPrimary: '#3D6E46',
    lightAccent: '#266D73',
    darkPrimary: '#A7C080',
    darkAccent: '#7FBBB3',
    darkToolbar: '#25392C',
  },
  {
    id: 'solarized',
    name: 'Solarized',
    subtitle: '日光青蓝 · 琥珀橙',
    lightPrimary: '#0E698C',
    lightAccent: '#A84912',
    darkPrimary: '#58AEE8',
    darkAccent: '#F0A63A',
    darkToolbar: '#073642',
  },
  {
    id: 'one-dark',
    name: 'One Dark',
    subtitle: '原子天蓝 · 语法紫',
    lightPrimary: '#1F60B2',
    lightAccent: '#8D2CA6',
    darkPrimary: '#61AFEF',
    darkAccent: '#DF92F2',
    darkToolbar: '#212D3F',
  },
  {
    id: 'sunset',
    name: 'DaisyUI Sunset',
    subtitle: '落日珊瑚 · 晚霞粉',
    lightPrimary: '#BA3D0A',
    lightAccent: '#B42763',
    darkPrimary: '#FF865B',
    darkAccent: '#FF7DA6',
    darkToolbar: '#45231D',
  },
  {
    id: 'emerald',
    name: 'DaisyUI Emerald',
    subtitle: '翡翠碧绿 · 晴空蓝',
    lightPrimary: '#137752',
    lightAccent: '#2457C5',
    darkPrimary: '#66CC8A',
    darkAccent: '#7AA8FF',
    darkToolbar: '#163B2C',
  },
  {
    id: 'corporate',
    name: 'DaisyUI Corporate',
    subtitle: '商务钴蓝 · 钢青灰',
    lightPrimary: '#244BC5',
    lightAccent: '#3D5A78',
    darkPrimary: '#75A2FF',
    darkAccent: '#8FB3DA',
    darkToolbar: '#1C2E52',
  },
];

const THEME_PRESETS = RAW_PRESETS.map(p => ({
  id: p.id,
  name: p.name,
  subtitle: p.subtitle,
  lightPrimary: p.lightPrimary,
  lightAccent: p.lightAccent,
  darkPrimary: p.darkPrimary,
  darkAccent: p.darkAccent,
  darkToolbar: p.darkToolbar,
  primaryValue: p.id,
  accentValue: `${p.id}-accent`,
  browserColor: p.lightPrimary,
  paletteNames: {
    lightPrimary: `ssmgr-${p.id}-lp`,
    lightAccent: `ssmgr-${p.id}-la`,
    darkPrimary: `ssmgr-${p.id}-dp`,
    darkAccent: `ssmgr-${p.id}-da`,
  },
  themeNames: {
    light: `preset-${p.id}`,
    dark: `preset-${p.id}-dark`,
  },
}));

const PRESET_BY_ID = {};
THEME_PRESETS.forEach(p => {
  PRESET_BY_ID[p.id] = p;
});

const LEGACY_COLOR_TO_PRESET = {
  'light-blue': 'nord',
  'blue-grey': 'nord',
  purple: 'dracula',
  indigo: 'tokyo-night',
  orange: 'gruvbox',
  amber: 'gruvbox',
  yellow: 'gruvbox',
  brown: 'gruvbox',
  'deep-purple': 'catppuccin',
  pink: 'rose-pine',
  red: 'rose-pine',
  green: 'everforest',
  'light-green': 'everforest',
  lime: 'everforest',
  cyan: 'solarized',
  blue: 'one-dark',
  'deep-orange': 'sunset',
  teal: 'emerald',
  grey: 'corporate',
};

const parseHex = hex => {
  const clean = String(hex || '').replace('#', '');
  const full = clean.length === 3
    ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
    : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
};

const toHexByte = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0').toUpperCase();

const mixHex = (hexA, hexB, weightB) => {
  const a = parseHex(hexA);
  const b = parseHex(hexB);
  const wA = 1 - weightB;
  return '#' +
    toHexByte(a[0] * wA + b[0] * weightB) +
    toHexByte(a[1] * wA + b[1] * weightB) +
    toHexByte(a[2] * wA + b[2] * weightB);
};

const buildLightPalette = baseHex => {
  const base = String(baseHex).toUpperCase();
  return {
    '50': mixHex(base, '#FFFFFF', 0.92),
    '100': mixHex(base, '#FFFFFF', 0.82),
    '200': mixHex(base, '#FFFFFF', 0.66),
    '300': mixHex(base, '#FFFFFF', 0.46),
    '400': mixHex(base, '#FFFFFF', 0.22),
    '500': base,
    '600': mixHex(base, '#000000', 0.12),
    '700': mixHex(base, '#000000', 0.22),
    '800': mixHex(base, '#000000', 0.34),
    '900': mixHex(base, '#000000', 0.46),
    'A100': mixHex(base, '#FFFFFF', 0.55),
    'A200': base,
    'A400': mixHex(base, '#000000', 0.08),
    'A700': mixHex(base, '#000000', 0.14),
    contrastDefaultColor: 'light',
    contrastDarkColors: '50 100 200 300 A100',
    contrastStrongLightColors: '400 500 600 700 800 900 A200 A400 A700',
  };
};

const buildDarkPalette = (baseHex, toolbarHex) => {
  const base = String(baseHex).toUpperCase();
  const toolbar = toolbarHex ? String(toolbarHex).toUpperCase() : mixHex(base, '#000000', 0.68);
  return {
    '50': mixHex(base, '#FFFFFF', 0.88),
    '100': mixHex(base, '#FFFFFF', 0.72),
    '200': mixHex(base, '#FFFFFF', 0.52),
    '300': mixHex(base, '#FFFFFF', 0.30),
    '400': mixHex(base, '#FFFFFF', 0.15),
    '500': base,
    '600': mixHex(base, '#FFFFFF', 0.14),
    '700': mixHex(base, '#000000', 0.48),
    '800': toolbar,
    '900': mixHex(base, '#000000', 0.78),
    'A100': mixHex(base, '#FFFFFF', 0.24),
    'A200': base,
    'A400': mixHex(base, '#FFFFFF', 0.08),
    'A700': mixHex(base, '#FFFFFF', 0.16),
    contrastDefaultColor: 'dark',
    contrastLightColors: '700 800 900',
    contrastStrongLightColors: '700 800 900',
  };
};

const resolvePreset = (rawPrimary, rawAccent) => {
  const normalize = val => String(val || '').trim().toLowerCase();
  const primary = normalize(rawPrimary);
  const accent = normalize(rawAccent);

  if (primary && PRESET_BY_ID[primary]) {
    return PRESET_BY_ID[primary];
  }
  const strippedPrimary = primary.replace(/-accent$/, '');
  if (strippedPrimary && PRESET_BY_ID[strippedPrimary]) {
    return PRESET_BY_ID[strippedPrimary];
  }
  const strippedAccent = accent.replace(/-accent$/, '');
  if (strippedAccent && PRESET_BY_ID[strippedAccent]) {
    return PRESET_BY_ID[strippedAccent];
  }
  if (primary && LEGACY_COLOR_TO_PRESET[primary]) {
    return PRESET_BY_ID[LEGACY_COLOR_TO_PRESET[primary]];
  }
  if (accent && LEGACY_COLOR_TO_PRESET[accent]) {
    return PRESET_BY_ID[LEGACY_COLOR_TO_PRESET[accent]];
  }
  return PRESET_BY_ID[DEFAULT_PRESET_ID];
};

module.exports = {
  DEFAULT_PRESET_ID,
  THEME_PRESETS,
  LEGACY_COLOR_TO_PRESET,
  mixHex,
  buildLightPalette,
  buildDarkPalette,
  resolvePreset,
};
