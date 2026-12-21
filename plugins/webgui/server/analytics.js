const crypto = require('crypto');
const moment = require('moment');
const log4js = require('log4js');
const logger = log4js.getLogger('webgui');

const GA4_ID_REGEX = /^(G|GT)-[A-Z0-9]{4,20}$/i;
const LEGACY_UA_REGEX = /^UA-\d+-\d+$/i;
const PROPERTY_ID_REGEX = /^(?:properties\/)?(\d{4,20})$/i;
const TOTAL_PATH_KEY = '__TOTAL__';
const MAX_DAILY_PATHS = 40;
const MAX_DAILY_VISITORS = 20000;
const MAX_ACTIVE_VISITORS = 10000;
const ACTIVE_WINDOW_MS = 30 * 60 * 1000;
const DEDUP_WINDOW_MS = 3000;
const RETENTION_DAYS = 30;
const CONFIG_CACHE_TTL_MS = 15 * 1000;

let warnedLegacyUa = false;
let cachedBase = { time: 0, value: null };
let writeQueue = Promise.resolve();
let lastPruneDate = '';

const activeVisitors = new Map();
const dailyState = {
  date: '',
  salt: crypto.randomBytes(16),
  totalVisitors: new Set(),
  pathVisitors: new Map(),
  knownPaths: new Set(),
  recentHits: new Map(),
};

const parseMeasurementId = raw => {
  if (raw === undefined || raw === null) {
    return { measurementId: '', valid: true, isLegacyUa: false };
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return { measurementId: '', valid: true, isLegacyUa: false };
  }
  if (GA4_ID_REGEX.test(trimmed)) {
    return { measurementId: trimmed.toUpperCase(), valid: true, isLegacyUa: false };
  }
  if (LEGACY_UA_REGEX.test(trimmed) || /^UA-/i.test(trimmed)) {
    return { measurementId: '', valid: false, isLegacyUa: true, raw: trimmed };
  }
  return { measurementId: '', valid: false, isLegacyUa: false, raw: trimmed };
};

const parsePropertyId = raw => {
  if (raw === undefined || raw === null) {
    return { propertyId: '', valid: true };
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return { propertyId: '', valid: true };
  }
  const match = trimmed.match(PROPERTY_ID_REGEX);
  if (match) {
    return { propertyId: match[1], valid: true };
  }
  return { propertyId: '', valid: false };
};

const buildReportUrl = propertyId => {
  const parsed = parsePropertyId(propertyId);
  if (parsed.valid && parsed.propertyId) {
    return `https://analytics.google.com/analytics/web/#/p${parsed.propertyId}/reports/intelligenthome`;
  }
  return 'https://analytics.google.com/analytics/web/';
};

const warnLegacyOnce = raw => {
  if (warnedLegacyUa) {
    return;
  }
  warnedLegacyUa = true;
  logger.warn(
    `Ignoring legacy Universal Analytics ID (${raw}). Universal Analytics is discontinued; please configure a GA4 Measurement ID (e.g. G-XXXXXXXXXX).`
  );
};

const resolveConfig = (webguiCfg = {}, baseSetting = {}) => {
  const cfgGa = webguiCfg && webguiCfg.googleAnalytics;
  const rawCfgMeasurement = (cfgGa && typeof cfgGa === 'object')
    ? (cfgGa.measurementId || cfgGa.id || '')
    : (cfgGa || '');
  const rawCfgProperty = (cfgGa && typeof cfgGa === 'object')
    ? (cfgGa.propertyId || webguiCfg.googleAnalyticsPropertyId || '')
    : ((webguiCfg && webguiCfg.googleAnalyticsPropertyId) || '');

  const cfgParsedId = parseMeasurementId(rawCfgMeasurement);
  if (cfgParsedId.isLegacyUa) {
    warnLegacyOnce(cfgParsedId.raw);
  }
  const cfgParsedProp = parsePropertyId(rawCfgProperty);

  const baseParsedId = parseMeasurementId(baseSetting && baseSetting.googleAnalytics);
  if (baseParsedId.isLegacyUa) {
    warnLegacyOnce(baseParsedId.raw);
  }
  const baseParsedProp = parsePropertyId(baseSetting && baseSetting.googleAnalyticsPropertyId);

  const measurementId = baseParsedId.measurementId || cfgParsedId.measurementId || '';
  const propertyId = baseParsedProp.propertyId || cfgParsedProp.propertyId || '';

  return {
    enabled: Boolean(measurementId),
    measurementId,
    propertyId,
    reportUrl: buildReportUrl(propertyId),
    configMeasurementId: cfgParsedId.measurementId,
  };
};

const sanitizeAnalyticsPath = rawPath => {
  if (typeof rawPath !== 'string') {
    return null;
  }
  let clean = rawPath.split('?')[0].split('#')[0].trim();
  if (!clean) {
    return '/';
  }
  if (!clean.startsWith('/')) {
    clean = '/' + clean;
  }
  clean = clean.replace(/\/{2,}/g, '/');
  if (clean.length > 1 && clean.endsWith('/')) {
    clean = clean.slice(0, -1);
  }
  if (clean === '/home/index') {
    return '/';
  }
  if (/^\/home\/password\/reset\/.+/i.test(clean)) {
    return '/home/password/reset/[redacted]';
  }
  if (/^\/home\/mac\/.+/i.test(clean)) {
    return '/home/mac/[redacted]';
  }
  if (clean === '/admin' || clean.startsWith('/admin/') || clean === '/api' || clean.startsWith('/api/')) {
    return null;
  }
  if (!/^\/[a-zA-Z0-9/_.\-[\]]{0,95}$/.test(clean)) {
    return null;
  }
  return clean;
};

const isBotUserAgent = ua => {
  return /(bot|spider|crawler|curl|wget|headlesschrome|python-requests|go-http-client|uptime|monitor)/i.test(String(ua || ''));
};

const rotateDailyState = dateStr => {
  if (dailyState.date === dateStr) {
    return;
  }
  dailyState.date = dateStr;
  dailyState.salt = crypto.randomBytes(16);
  dailyState.totalVisitors.clear();
  dailyState.pathVisitors.clear();
  dailyState.knownPaths.clear();
  dailyState.recentHits.clear();
};

const pruneActiveVisitors = now => {
  const cutoff = now - ACTIVE_WINDOW_MS;
  for (const [key, seenAt] of activeVisitors.entries()) {
    if (seenAt < cutoff) {
      activeVisitors.delete(key);
    }
  }
  while (activeVisitors.size > MAX_ACTIVE_VISITORS) {
    const oldestKey = activeVisitors.keys().next().value;
    activeVisitors.delete(oldestKey);
  }
};

const hashVisitor = (ip, userAgent) => {
  return crypto
    .createHash('sha256')
    .update(dailyState.salt)
    .update('|')
    .update(String(ip || 'unknown'))
    .update('|')
    .update(String(userAgent || '').slice(0, 200))
    .digest('hex')
    .slice(0, 24);
};

const isDuplicateConstraintError = err => {
  if (!err) {
    return false;
  }
  const msg = String(err.message || '');
  return err.code === 'SQLITE_CONSTRAINT' ||
    err.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    err.code === 'ER_DUP_ENTRY' ||
    msg.includes('UNIQUE constraint') ||
    msg.includes('Duplicate entry');
};

const incrementRow = async (knexInstance, dateStr, pathKey, isUnique) => {
  const uvDelta = isUnique ? 1 : 0;
  const updated = await knexInstance('webguiVisitDaily')
    .where({ date: dateStr, path: pathKey })
    .increment({ pv: 1, uv: uvDelta });
  if (updated > 0) {
    return;
  }
  try {
    await knexInstance('webguiVisitDaily').insert({
      date: dateStr,
      path: pathKey,
      pv: 1,
      uv: uvDelta,
    });
  } catch (err) {
    if (!isDuplicateConstraintError(err)) {
      throw err;
    }
    await knexInstance('webguiVisitDaily')
      .where({ date: dateStr, path: pathKey })
      .increment({ pv: 1, uv: uvDelta });
  }
};

const resetRuntimeStateForTest = () => {
  activeVisitors.clear();
  dailyState.date = '';
  dailyState.salt = crypto.randomBytes(16);
  dailyState.totalVisitors.clear();
  dailyState.pathVisitors.clear();
  dailyState.knownPaths.clear();
  dailyState.recentHits.clear();
  lastPruneDate = '';
  warnedLegacyUa = false;
  cachedBase = { time: 0, value: null };
  writeQueue = Promise.resolve();
};

const invalidateConfigCache = () => {
  cachedBase = { time: 0, value: null };
};

const recordVisit = async ({ knexInstance, ip, userAgent, path: rawPath, now = Date.now() }) => {
  if (isBotUserAgent(userAgent)) {
    return false;
  }
  const cleanPath = sanitizeAnalyticsPath(rawPath);
  if (!cleanPath) {
    return false;
  }

  const dateStr = moment(now).format('YYYY-MM-DD');
  rotateDailyState(dateStr);

  const visitorHash = hashVisitor(ip, userAgent);
  activeVisitors.set(visitorHash, now);
  pruneActiveVisitors(now);

  const bucketPath = (!dailyState.knownPaths.has(cleanPath) && dailyState.knownPaths.size >= MAX_DAILY_PATHS)
    ? '/other'
    : cleanPath;
  dailyState.knownPaths.add(bucketPath);

  const hitKey = `${visitorHash}:${bucketPath}`;
  const prevHit = dailyState.recentHits.get(hitKey);
  if (prevHit && now - prevHit < DEDUP_WINDOW_MS) {
    return false;
  }
  dailyState.recentHits.set(hitKey, now);
  if (dailyState.recentHits.size > MAX_DAILY_VISITORS) {
    const cutoff = now - DEDUP_WINDOW_MS;
    for (const [k, ts] of dailyState.recentHits.entries()) {
      if (ts < cutoff) {
        dailyState.recentHits.delete(k);
      }
    }
  }

  let isTotalUnique = false;
  if (!dailyState.totalVisitors.has(visitorHash)) {
    if (dailyState.totalVisitors.size < MAX_DAILY_VISITORS) {
      dailyState.totalVisitors.add(visitorHash);
    }
    isTotalUnique = true;
  }

  let pathSet = dailyState.pathVisitors.get(bucketPath);
  if (!pathSet) {
    pathSet = new Set();
    dailyState.pathVisitors.set(bucketPath, pathSet);
  }
  let isPathUnique = false;
  if (!pathSet.has(visitorHash)) {
    if (pathSet.size < MAX_DAILY_VISITORS) {
      pathSet.add(visitorHash);
    }
    isPathUnique = true;
  }

  const dbTask = async () => {
    await incrementRow(knexInstance, dateStr, TOTAL_PATH_KEY, isTotalUnique);
    await incrementRow(knexInstance, dateStr, bucketPath, isPathUnique);
    if (lastPruneDate !== dateStr) {
      lastPruneDate = dateStr;
      const expireBefore = moment(now).subtract(RETENTION_DAYS, 'days').format('YYYY-MM-DD');
      await knexInstance('webguiVisitDaily').where('date', '<', expireBefore).del();
    }
  };

  const chained = writeQueue.then(dbTask, dbTask);
  writeQueue = chained.catch(err => {
    logger.warn('Failed to persist visit stats:', err && err.message ? err.message : err);
  });
  await chained;
  return true;
};

const querySummary = async ({ knexInstance, webguiCfg = {}, baseSetting = {}, now = Date.now() }) => {
  const cfg = resolveConfig(webguiCfg, baseSetting);
  if (!cfg.enabled) {
    return { enabled: false };
  }
  pruneActiveVisitors(now);

  const todayStr = moment(now).format('YYYY-MM-DD');
  const yesterdayStr = moment(now).subtract(1, 'days').format('YYYY-MM-DD');
  const start7dStr = moment(now).subtract(6, 'days').format('YYYY-MM-DD');

  const rows = await knexInstance('webguiVisitDaily')
    .select('date', 'path', 'pv', 'uv')
    .where('date', '>=', start7dStr);

  const today = { pv: 0, uv: 0 };
  const yesterday = { pv: 0, uv: 0 };
  const last7Days = { pv: 0, uv: 0 };
  const topPagesRaw = [];

  for (const row of rows) {
    const pv = Number(row.pv) || 0;
    const uv = Number(row.uv) || 0;
    if (row.path === TOTAL_PATH_KEY) {
      last7Days.pv += pv;
      last7Days.uv += uv;
      if (row.date === todayStr) {
        today.pv = pv;
        today.uv = uv;
      } else if (row.date === yesterdayStr) {
        yesterday.pv = pv;
        yesterday.uv = uv;
      }
    } else if (row.date === todayStr) {
      topPagesRaw.push({ path: row.path, pv, uv });
    }
  }

  topPagesRaw.sort((a, b) => (b.pv - a.pv) || (b.uv - a.uv) || a.path.localeCompare(b.path));

  return {
    enabled: true,
    measurementId: cfg.measurementId,
    propertyId: cfg.propertyId,
    reportUrl: cfg.reportUrl,
    online30m: activeVisitors.size,
    today,
    yesterday,
    last7Days,
    topPages: topPagesRaw.slice(0, 5),
  };
};

const loadBaseSetting = async (knexInstance, forceFresh = false) => {
  const now = Date.now();
  if (!forceFresh && cachedBase.value && (now - cachedBase.time < CONFIG_CACHE_TTL_MS)) {
    return cachedBase.value;
  }
  const rows = await knexInstance('webguiSetting').select('value').where({ key: 'base' });
  const parsed = rows.length ? JSON.parse(rows[0].value) : {};
  cachedBase = { time: now, value: parsed };
  return parsed;
};

exports.parseMeasurementId = parseMeasurementId;
exports.parsePropertyId = parsePropertyId;
exports.buildReportUrl = buildReportUrl;
exports.resolveConfig = resolveConfig;
exports.sanitizeAnalyticsPath = sanitizeAnalyticsPath;
exports.isBotUserAgent = isBotUserAgent;
exports.recordVisit = recordVisit;
exports.querySummary = querySummary;
exports.invalidateConfigCache = invalidateConfigCache;
exports.resetRuntimeStateForTest = resetRuntimeStateForTest;

exports.postVisit = async (req, res) => {
  try {
    if (req.session && req.session.type === 'admin') {
      return res.status(204).end();
    }
    const cleanPath = sanitizeAnalyticsPath(req.body && req.body.path);
    const userAgent = req.get ? req.get('user-agent') : '';
    if (!cleanPath || isBotUserAgent(userAgent)) {
      return res.status(204).end();
    }
    const { knex } = appRequire('init/knex');
    const config = appRequire('services/config').all();
    const baseSetting = await loadBaseSetting(knex);
    const cfg = resolveConfig(config.plugins && config.plugins.webgui, baseSetting);
    if (!cfg.enabled) {
      return res.status(204).end();
    }
    await recordVisit({
      knexInstance: knex,
      ip: req.ip || (req.connection && req.connection.remoteAddress) || '',
      userAgent,
      path: cleanPath,
    });
    return res.status(204).end();
  } catch (err) {
    logger.warn('Analytics postVisit error:', err && err.message ? err.message : err);
    return res.status(204).end();
  }
};

exports.getSummary = async (req, res) => {
  try {
    if (!req.adminInfo || req.adminInfo.id !== 1) {
      return res.send({ enabled: false });
    }
    const { knex } = appRequire('init/knex');
    const config = appRequire('services/config').all();
    const baseSetting = await loadBaseSetting(knex, true);
    const summary = await querySummary({
      knexInstance: knex,
      webguiCfg: config.plugins && config.plugins.webgui,
      baseSetting,
    });
    return res.send(summary);
  } catch (err) {
    logger.error('Analytics getSummary error:', err && err.message ? err.message : err);
    return res.send({ enabled: false });
  }
};
