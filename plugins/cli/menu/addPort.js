'use strict';

const manager = appRequire('services/manager');
const index = appRequire('plugins/cli/index');
const ciphers = appRequire('init/ciphers');

const inquirerMod = require('inquirer');
const inquirer = inquirerMod.default || inquirerMod;

const menu = [{
  type: 'input',
  name: 'port',
  message: 'Enter port:',
  validate: function (value) {
    if(Number.isNaN(+value)) {
      return 'Please enter a valid port number.';
    } else if (+value <= 0 || +value >= 65536) {
      return 'Port number must between 1 to 65535.';
    } else {
      return true;
    }
  },
}, {
  type: 'list',
  name: 'method',
  message: 'Select AEAD-2022 cipher method:',
  choices: ciphers.AEAD_2022_METHODS,
  default: ciphers.DEFAULT_2022_METHOD,
}, {
  type: 'input',
  name: 'password',
  message: 'Enter AEAD-2022 Base64 key:',
  default: answers => ciphers.generateAead2022Key(answers.method || ciphers.DEFAULT_2022_METHOD),
  validate: function (value, answers) {
    const selectedMethod = (answers && answers.method) || ciphers.DEFAULT_2022_METHOD;
    if(!value) {
      return 'You can not set an empty password.';
    }
    if(!ciphers.isValidAead2022Key(selectedMethod, value)) {
      return `Invalid AEAD-2022 key for ${ selectedMethod }.`;
    }
    return true;
  },
}];

const add = async () => {
  try {
    const addPort = await inquirer.prompt(menu);
    await manager.send({
      command: 'add',
      port: +addPort.port,
      password: addPort.password,
      method: addPort.method || ciphers.DEFAULT_2022_METHOD,
    }, index.getManagerAddress());
    return;
  } catch(err) {
    return Promise.reject(err);
  }
};

exports.add = add;
