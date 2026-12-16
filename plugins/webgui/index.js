const log4js = require('log4js');
const logger = log4js.getLogger('webgui');
const expressLogger = log4js.getLogger('express');

const config = appRequire('services/config').all();
const fs = require('fs');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const { ConnectSessionKnexStore } = require('connect-session-knex');
const knex = appRequire('init/knex').knex;
const bodyParser = require('body-parser');
const compression = require('compression');
const cors = require('cors');

const getSessionSecret = () => {
  if (config.plugins.webgui.sessionSecret) {
    return String(config.plugins.webgui.sessionSecret);
  }
  const secretPath = path.resolve(os.homedir(), './.ssmgr/.session_secret');
  try {
    if (fs.existsSync(secretPath)) {
      const saved = fs.readFileSync(secretPath, 'utf8').trim();
      if (saved.length >= 32) {
        return saved;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(secretPath), { recursive: true });
    fs.writeFileSync(secretPath, generated, { mode: 0o600 });
    return generated;
  } catch (err) {
    logger.warn('Could not persist session secret to disk, using ephemeral secret:', err.message);
    return crypto.randomBytes(32).toString('hex');
  }
};

const tlsConfig = config.plugins.webgui.tls;
const useTls = !!(tlsConfig && tlsConfig.key && tlsConfig.cert);
const isHttps = useTls || String(config.plugins.webgui.site || '').startsWith('https://');

const store = new ConnectSessionKnexStore({
  knex,
  tableName: 'sessions',
  createTable: true,
});

const sessionParser = session({
  name: 'ssmgr.sid',
  secret: getSessionSecret(),
  rolling: true,
  resave: false,
  saveUninitialized: false,
  proxy: true,
  cookie: {
    secure: isHttps ? 'auto' : false,
    httpOnly: true,
    maxAge: 7 * 24 * 3600 * 1000,
    sameSite: 'lax',
  },
  store,
});

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.plugins.webgui.trustProxy !== undefined ? config.plugins.webgui.trustProxy : 'loopback');
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  hsts: isHttps ? undefined : false,
}));
app.use(log4js.connectLogger(expressLogger, {
  level: 'auto',
  format: '[:req[host]] [:remote-addr] :method :status :response-timems :url',
}));

if(config.plugins.webgui.cors) {
  const whitelist = config.plugins.webgui.cors;
  const corsOptions = {
    origin: whitelist,
    methods: ['GET', 'PUT', 'POST', 'DELETE'],
    allowedHeaders: ['Content-Type'],
    credentials: true,
  };
  app.use(cors(corsOptions));
}

app.use(bodyParser.json({ limit: '1mb' }));
app.use(appRequire('plugins/webgui/server/validator'));
app.use(compression());
app.use(bodyParser.urlencoded({ extended: true, limit: '1mb' }));
app.use(sessionParser);

app.engine('.html', require('ejs').__express);
app.engine('.js', require('ejs').__express);
app.set('view engine', 'html');
app.set('views', path.resolve('./plugins/webgui/views'));

app.use('/libs', express.static(path.resolve('./plugins/webgui/libs')));
app.use('/libs', express.static(path.resolve(os.homedir(), './.ssmgr/libs')));
app.use('/public', express.static(path.resolve('./plugins/webgui/public')));
app.use('/public/views/skin', express.static(path.resolve(os.homedir(), './.ssmgr/skin')));

app.use('/api', (req, res, next) => {
  res.setHeader('Surrogate-Control', 'no-store');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

exports.app = app;
exports.sessionParser = sessionParser;

appRequire('plugins/webgui/server/route');

app.use((err, req, res, next) => {
  logger.error(err);
  if (res.headersSent) {
    return next(err);
  }
  return res.status(500).render('error');
});

const port = config.plugins.webgui.port || 8080;
const host = config.plugins.webgui.host || '0.0.0.0';

let server;
if (useTls) {
  const tlsOptions = {
    key: fs.existsSync(tlsConfig.key) ? fs.readFileSync(tlsConfig.key) : tlsConfig.key,
    cert: fs.existsSync(tlsConfig.cert) ? fs.readFileSync(tlsConfig.cert) : tlsConfig.cert,
    minVersion: tlsConfig.minVersion || 'TLSv1.2',
  };
  if (tlsConfig.ca) {
    tlsOptions.ca = fs.existsSync(tlsConfig.ca) ? fs.readFileSync(tlsConfig.ca) : tlsConfig.ca;
  }
  server = https.createServer(tlsOptions, app);
} else {
  server = http.createServer(app);
}

server.listen(port, host, () => {
  logger.info(`${ useTls ? 'https' : 'http' } server start at ${ host }:${ port }`);
}).on('error', err => {
  logger.error('express server error: ' + err);
  process.exit(1);
});

exports.server = server;
