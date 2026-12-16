const knex = appRequire('init/knex').knex;
const manager = appRequire('services/manager');
const netUtils = appRequire('init/netUtils');
const ciphers = appRequire('init/ciphers');
const accountFlow = appRequire('plugins/account/accountFlow');

const add = async options => {
  const {
    type = 'Shadowsocks',
    name,
    comment = '',
    host,
    hostMode = 'auto',
    clientHost = '',
    port,
    password,
    method,
    scale = 1,
    shift = 0,
    key,
    net,
    wgPort,
    tjPort,
    pluginOptions,
  } = options;
  const effectiveMethod = type === 'Shadowsocks' ? (method || ciphers.DEFAULT_2022_METHOD) : method;
  if (type === 'Shadowsocks' && !ciphers.isAead2022(effectiveMethod)) {
    return Promise.reject('新增 Shadowsocks 节点仅支持 AEAD-2022 加密方式');
  }
  const cleanHost = netUtils.stripBrackets(host);
  const cleanClientHost = netUtils.stripBrackets(clientHost);
  const normalizedHostMode = netUtils.normalizeHostMode(
    hostMode || (netUtils.isIPv6(cleanHost) ? 'ipv6' : 'auto')
  );
  const [ serverId ] = await knex('server').insert({
    type,
    name,
    comment,
    host: cleanHost,
    hostMode: normalizedHostMode,
    clientHost: cleanClientHost,
    port,
    password,
    method: effectiveMethod,
    scale,
    shift,
    key,
    net,
    wgPort,
    tjPort,
    pluginOptions,
  });
  accountFlow.addServer(serverId);
  return [ serverId ];
};

const del = async id => {
  await knex.transaction(async trx => {
    await trx('server').where({ id }).delete();
    await trx('saveFlow').where({ id }).delete();
    await trx('account_flow').where({ serverId: id }).delete();
  });
};

const edit = async options => {
  const {
    id,
    type = 'Shadowsocks',
    name, host, hostMode = 'auto', clientHost = '', port, password, method, scale = 1, comment = '', shift = 0,
    key, net, wgPort, tjPort, pluginOptions,
    check,
  } = options;
  const cleanHost = netUtils.stripBrackets(host);
  const cleanClientHost = netUtils.stripBrackets(clientHost);
  const normalizedHostMode = netUtils.normalizeHostMode(
    hostMode || (netUtils.isIPv6(cleanHost) ? 'ipv6' : 'auto')
  );
  const serverInfo = await knex('server').where({ id }).then(s => s[0]);
  if (!serverInfo) {
    return Promise.reject('server not found');
  }
  if (type === 'Shadowsocks') {
    const transition = ciphers.validateMethodTransition(serverInfo.method, method);
    if (!transition.ok) {
      return Promise.reject(transition.reason);
    }
  }
  if(serverInfo && serverInfo.shift !== shift) {
    const accounts = await knex('account_plugin').where({});
    (async srv => {
      for(const account of accounts) {
        await manager.send({
          command: 'del',
          port: account.port + srv.shift,
        }, {
          host: srv.host,
          port: srv.port,
          password: srv.password,
          hostMode: srv.hostMode,
        }).catch(() => {});
      }
    })(serverInfo);
  }
  if(check) { accountFlow.editServer(id); }
  return knex('server').where({ id }).update({
    type,
    name,
    comment,
    host: cleanHost,
    hostMode: normalizedHostMode,
    clientHost: cleanClientHost,
    port,
    password,
    method,
    scale,
    shift,
    key,
    net,
    wgPort,
    tjPort,
    pluginOptions,
  });
};

const list = async (options = {}) => {
  const serverList = await knex('server').select([
    'id',
    'type',
    'name',
    'host',
    'hostMode',
    'clientHost',
    'port',
    'password',
    'method',
    'scale',
    'comment',
    'shift',
    'key',
    'net',
    'wgPort',
    'tjPort',
    'pluginOptions',
  ]).orderBy('name');
  if(options.status) {
    const serverStatus = [];
    const getServerStatus = (server, index) => {
      return manager.send({
        command: 'version',
      }, {
        host: server.host,
        port: server.port,
        password: server.password,
        hostMode: server.hostMode,
      }).then(success => {
        return { status: success.version, isGfw: success.isGfw, number: success.number || 1, index };
      }).catch(() => {
        return { status: -1, index };
      });
    };
    serverList.forEach((server, index) => {
      serverStatus.push(getServerStatus(server, index));
    });
    const status = await Promise.all(serverStatus);
    status.forEach(f => {
      serverList[f.index].status = f.status;
      serverList[f.index].isGfw = !!f.isGfw;
      serverList[f.index].number = f.number;
    });
  }
  return serverList;
};

exports.add = add;
exports.del = del;
exports.edit = edit;
exports.list = list;
