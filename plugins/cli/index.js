'use strict';

appRequire('plugins/cli/menu/main');

const config = appRequire('services/config').all();

const netUtils = appRequire('init/netUtils');
const parsedManager = netUtils.parseHostPort(config.manager.address);

let managerAddress = {
  host: parsedManager.host,
  port: parsedManager.port,
  password: config.manager.password,
};

const setManagerAddress = (host, port, password) => {
  managerAddress.host = host;
  managerAddress.port = port;
  managerAddress.password = password;
};

const getManagerAddress = () => {
  return managerAddress;
};

exports.setManagerAddress = setManagerAddress;
exports.getManagerAddress = getManagerAddress;
