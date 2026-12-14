const os = require('os');
const fs = require('fs');
const fse = require('fs-extra');
const path = require('path');
const crypto = require('crypto');
const ssmgrPath = path.resolve(os.homedir(), './.ssmgr/');

const configFiles = [
  'default.yml',
];

const log4js = require('log4js');
const logger = log4js.getLogger('system');

try {
  fs.statSync(ssmgrPath);
} catch(err) {
  logger.info('~/.ssmgr/ not found, make dir for it.');
  fs.mkdirSync(ssmgrPath, { recursive: true, mode: 0o700 });
}
configFiles.forEach(configFile => {
  const destPath = path.resolve(ssmgrPath, configFile);
  try {
    fs.statSync(destPath);
  } catch(err) {
    logger.info(`~/.ssmgr/${ configFile } not found, make file for it.`);
    const srcPath = path.resolve(`./config/${ configFile }`);
    if (configFile === 'default.yml') {
      const randomSecret = crypto.randomBytes(24).toString('base64url');
      let content = fs.readFileSync(srcPath, 'utf8');
      content = content.replace("password: '123456'", `password: '${ randomSecret }'`);
      fs.writeFileSync(destPath, content, { mode: 0o600 });
      fs.chmodSync(destPath, 0o600);
      logger.info(`Generated random manager.password in ${ destPath }`);
    } else {
      fse.copySync(srcPath, destPath);
    }
  }
});
