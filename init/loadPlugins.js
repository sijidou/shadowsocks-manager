const fs = require('fs');
const path = require('path');
const config = appRequire('services/config').all();

const log4js = require('log4js');
const logger = log4js.getLogger('system');

const pluginLists = [];

const pluginExists = name => {
  return fs.existsSync(path.resolve(__dirname, `../plugins/${ name }/index.js`));
};

const loadOnePluginDb = async name => {
  if (!pluginExists(name)) {
    logger.warn(`Plugin [ ${ name } ] does not exist or has been removed, skipping.`);
    return;
  }
  const promises = [];
  logger.info(`Load plugin db: [ ${ name } ]`);
  try {
    const files = fs.readdirSync(path.resolve(__dirname, `../plugins/${ name }`));
    if(files.indexOf('db') >= 0) {
      const dbFiles = fs.readdirSync(path.resolve(__dirname, `../plugins/${ name }/db`));
      dbFiles.forEach(f => {
        logger.info(`Load plugin db: [ ${ name }/db/${ f } ]`);
        promises.push(appRequire(`plugins/${ name }/db/${ f }`).createTable());
      });
    }
    await Promise.all(promises);
  } catch(err) {
    logger.error(err);
  }
  const depPath = path.resolve(__dirname, `../plugins/${ name }/dependence.js`);
  if (fs.existsSync(depPath)) {
    try {
      const dependence = appRequire(`plugins/${ name }/dependence`);
      logger.info(`Load plugin dependence: [ ${ name } ]`);
      dependence.forEach(pluginName => {
        if(!pluginExists(pluginName)) {
          logger.warn(`Plugin [ ${ pluginName } ] does not exist or has been removed, skipping.`);
          return;
        }
        if(pluginLists.indexOf(pluginName) < 0) {
          pluginLists.push(pluginName);
        }
      });
    } catch (err) {
      logger.error(err);
    }
  }
};

const loadOnePlugin = name => {
  if (!pluginExists(name)) {
    logger.warn(`Plugin [ ${ name } ] does not exist or has been removed, skipping.`);
    return;
  }
  logger.info(`Load plugin: [ ${ name } ]`);
  appRequire(`plugins/${ name }/index`);
};

const loadPlugins = () => {
  if(!config.plugins) {
    return;
  }
  if(config.type !== 'm') {
    return;
  }
  for(const name in config.plugins) {
    if(config.plugins[name].use) {
      if (!pluginExists(name)) {
        logger.warn(`Plugin [ ${ name } ] does not exist or has been removed, skipping.`);
        continue;
      }
      pluginLists.push(name);
    }
  }
  (async () => {
    for(let pl of pluginLists) {
      await loadOnePluginDb(pl);
    }
    for(let pl of pluginLists) {
      loadOnePlugin(pl);
    }
  })();
};
loadPlugins();
