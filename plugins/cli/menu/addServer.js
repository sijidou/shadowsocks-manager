'use strict';

const flowSaverServer = appRequire('plugins/flowSaver/server');
const managerProtocol = appRequire('init/managerProtocol');
const ciphers = appRequire('init/ciphers');
const inquirerMod = require('inquirer');
const inquirer = inquirerMod.default || inquirerMod;

const menu = [
  {
    type: 'input',
    name: 'name',
    message: 'Enter server name:',
    validate: function (value) {
      if(value === '') {
        return 'You can not set an empty name.';
      } else {
        return true;
      }
    },
  }, {
    type: 'input',
    name: 'host',
    message: 'Enter server host:',
    validate: function (value) {
      if(value === '') {
        return 'You can not set an empty host.';
      } else {
        return true;
      }
    },
  }, {
    type: 'input',
    name: 'port',
    message: 'Enter server port:',
    validate: function (value) {
      if(Number.isNaN(+value)) {
        return 'Please enter a valid port number.';
      } else if (+value <= 0 || +value >= 65536) {
        return 'Port number must between 1 to 65535.';
      } else {
        return true;
      }
    }
  }, {
    type: 'input',
    name: 'password',
    message: 'Enter password (>= 16 chars recommended):',
    default: () => managerProtocol.generateStrongPassword(24),
    validate: function (value) {
      if(!value || String(value).length < 6) {
        return 'Password must be at least 6 characters.';
      }
      return true;
    },
  }, {
    type: 'list',
    name: 'method',
    message: 'Select AEAD-2022 cipher method:',
    choices: ciphers.AEAD_2022_METHODS,
    default: ciphers.DEFAULT_2022_METHOD,
  }, {
    type: 'list',
    name: 'hostMode',
    message: 'Select host mode:',
    choices: ['auto', 'ipv6', 'domain'],
    default: 'auto',
  }
];

const add = async () => {
  try {
    const addServer = await inquirer.prompt(menu);
    await flowSaverServer.add({
      name: addServer.name,
      host: addServer.host,
      port: +addServer.port,
      password: addServer.password,
      method: addServer.method || ciphers.DEFAULT_2022_METHOD,
      hostMode: addServer.hostMode || 'auto',
    });
    return;
  } catch(err) {
    console.log(err);
    return Promise.reject(err);
  }
};

exports.add = add;
