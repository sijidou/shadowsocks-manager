const os = require('os');
const path = require('path');
const { program } = require('commander');
const version = appRequire('package').version;
const log = appRequire('init/log');

const log4js = require('log4js');
const logger = log4js.getLogger('system');

const ssmgrPath = path.resolve(os.homedir(), './.ssmgr/');

program
  .version('shadowsocks-manager ' + version)
  .option('-c, --config [file]', 'config file, default: ~/.ssmgr/default.yml')
  .option('-d, --db [file]', 'sqlite3 file, sample: ~/.ssmgr/db.sqlite')
  .option('-t, --type [type]', 'type, s for server side, m for manager side')
  .option('-s, --shadowsocks [address]', 'ss-manager address, sample: 127.0.0.1:6001')
  .option('-m, --manager [address]', 'manager address, sample: 0.0.0.0:6002')
  .option('-p, --password [password]', 'manager password, both server side and manager side must be equals')
  .option('-r, --run [type]', 'run shadowsocks from child_process, sample: libev / libev:aes-256-cfb / python / python:aes-256-cfb')
  .option('--debug', 'show debug message')
  .option('--multiCore', 'multi core')
  .option('--isGfwUrl [isGfwUrl]', 'custom gfw status url')
  .parse(process.argv);

const opts = program.opts();

if(opts.config) { global.configFile = opts.config; }

if(!opts.debug) {
  log.setConsoleLevel('ERROR');
}

const config = appRequire('services/config');
let logName = 'uname';

if(opts.type) {config.set('type', opts.type);}
if(opts.shadowsocks) {config.set('shadowsocks.address', opts.shadowsocks);}
if(opts.manager) {config.set('manager.address', opts.manager);}
if(opts.password) {config.set('manager.password', opts.password);}
if(opts.db) {config.set('db', opts.db);}
if(opts.isGfwUrl) {config.set('isGfwUrl', opts.isGfwUrl);}
if (typeof config.get('db') === 'object') {
  logName = config.get('db.database');
} else {
  const dbpath = config.get('db');
  logName = path.basename(dbpath).split('.')[0];
  if (dbpath[0] === '/' || dbpath[0] === '.' || dbpath[0] === '~') {
    config.set('db', path.resolve(dbpath));
  } else {
    config.set('db', path.resolve(ssmgrPath, dbpath));
  }
}
log.setFileAppenders(logName);

if(opts.run) {
  config.set('runShadowsocks', opts.run);
}

const managerProtocol = appRequire('init/managerProtocol');
if (config.get('type') === 's') {
  const strength = managerProtocol.assessPasswordStrength(config.get('manager.password'));
  if (strength.level === 'weak') {
    const warnMsg = `Weak manager.password detected (${ strength.reason }). Configure a >= 16-character high-entropy random secret in manager.password.`;
    if (config.get('manager.rejectWeakPassword')) {
      logger.error(warnMsg);
      process.exit(1);
    }
    logger.warn(warnMsg);
  }
}

