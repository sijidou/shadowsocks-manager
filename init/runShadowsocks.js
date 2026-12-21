const log4js = require('log4js');
const logger = log4js.getLogger('system');

const config = appRequire('services/config').all();

const crypto = require('crypto');
const spawn = require('child_process').spawn;

const buildSpawnSpec = (rawRunParams, ssConfig = {}) => {
  if (!rawRunParams) {
    return null;
  }
  const strParams = (typeof rawRunParams === 'boolean' && rawRunParams) ? '' : String(rawRunParams);
  let explicitMethod = null;
  if (strParams.includes(':')) {
    explicitMethod = strParams.split(':').slice(1).join(':').trim() || null;
  }
  const fallbackMethod = explicitMethod || 'aes-256-gcm';
  const address = ssConfig.address || '127.0.0.1:6001';
  const pluginOptions = [
    ...(ssConfig['plugin'] ? ['--plugin', ssConfig['plugin']] : []),
    ...(ssConfig['plugin-opts'] ? ['--plugin-opts', ssConfig['plugin-opts']] : []),
  ];

  if (strParams.includes('python')) {
    const tempPassword = crypto.randomBytes(8).toString('hex');
    // there is no SIP003 support in the python port, so just ignore the pluginOptions
    return {
      type: 'python',
      command: 'ssserver',
      args: ['-m', fallbackMethod, '-p', '65535', '-k', tempPassword, '--manager-address', address],
    };
  }
  if (strParams.includes('rust')) {
    return {
      type: 'rust',
      command: 'ssmanager',
      args: [
        ...(explicitMethod ? ['-m', explicitMethod] : []),
        '-U',
        '-s', '::',
        '--tcp-no-delay',
        '--tcp-fast-open',
        '-n', '51200',
        '--manager-addr', address,
        ...pluginOptions,
      ],
    };
  }
  return {
    type: 'libev',
    command: 'ss-manager',
    args: ['-v', '-m', fallbackMethod, '-u', '--manager-address', address, ...pluginOptions],
  };
};

const run = async () => {
  if (typeof global.isMainWorker === 'function' && !global.isMainWorker()) {
    return;
  }
  const spec = buildSpawnSpec(config.runShadowsocks, config.shadowsocks);
  if (!spec) {
    return;
  }
  const shadowsocks = spawn(spec.command, spec.args);

  const cleanup = () => {
    try {
      if (shadowsocks && !shadowsocks.killed) {
        shadowsocks.kill();
      }
    } catch {}
  };
  process.once('exit', cleanup);

  shadowsocks.stdout.on('data', (data) => {
    // console.log(`stdout: ${data}`);
  });

  shadowsocks.stderr.on('data', (data) => {
    // console.error(`stderr: ${data}`);
  });

  shadowsocks.on('close', (code) => {
    logger.error(`child process exited with code ${code}`);
  });
  logger.info(`Run shadowsocks (${spec.type})`);
  return;
};

exports.run = run;
exports.buildSpawnSpec = buildSpawnSpec;
