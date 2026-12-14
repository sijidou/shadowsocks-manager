const app = angular.module('app');
const window = require('window');

const AEAD_2022_KEY_BYTES = {
  '2022-blake3-aes-256-gcm': 32,
  '2022-blake3-aes-128-gcm': 16,
  '2022-blake3-chacha20-poly1305': 32,
  '2022-blake3-chacha8-poly1305': 32,
};

app.factory('userApi', ['$q', '$http', ($q, $http) => {
  const isAead2022Method = method => Boolean(method && AEAD_2022_KEY_BYTES[method]);

  const generateAead2022Key = method => {
    const bytesLen = AEAD_2022_KEY_BYTES[method] || 32;
    const bytes = new Uint8Array(bytesLen);
    window.crypto.getRandomValues(bytes);
    let binary = '';
    for(let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return window.btoa(binary);
  };

  const isValidAead2022Key = (method, key) => {
    const expected = AEAD_2022_KEY_BYTES[method];
    if(!expected) { return true; }
    if(typeof key !== 'string' || !key) { return false; }
    try {
      const trimmed = key.trim();
      const decoded = window.atob(trimmed);
      return decoded.length === expected && window.btoa(decoded) === trimmed;
    } catch(err) {
      return false;
    }
  };

  const shouldShowUpgradePrompt = config => {
    if(!config || !config.encryptionUpgrade || !config.encryptionUpgrade.needsUpgrade) {
      return false;
    }
    try {
      if(window.sessionStorage.getItem('ssmgr_upgrade_snoozed') === '1') {
        return false;
      }
      if(config.id && window.localStorage.getItem(`ssmgr_upgrade_dismissed_${ config.id }`) === '1') {
        return false;
      }
    } catch(err) {}
    return true;
  };

  let userAccountPromise = null;
  const getUserAccount = () => {
    if(userAccountPromise && !userAccountPromise.$$state.status) {
      return userAccountPromise;
    }
    userAccountPromise = $q.all([
      $http.get('/api/user/account'),
      $http.get('/api/user/server'),
    ]).then(success => {
      return {
        account: success[0].data,
        servers: success[1].data.map(server => {
          return server;
        }),
      };
    });
    return userAccountPromise;
  };

  const changeShadowsocksPassword = (accountId, password, method) => {
    return $http.put(`/api/user/${ accountId }/password`, {
      password,
      method,
    });
  };

  const upgradeAccountEncryption = (accountId, options = {}) => {
    return $http.post(`/api/user/account/${ accountId }/upgradeEncryption`, options)
      .then(success => success.data);
  };

  const upgradeAllAccountsEncryption = (options = {}) => {
    return $http.post('/api/user/account/upgradeEncryption', options)
      .then(success => success.data);
  };

  const getCiphers = () => {
    return $http.get('/api/ciphers').then(success => success.data);
  };

  const changePassword = (password, newPassword) => {
    return $http.post('/api/user/changePassword', {
      password,
      newPassword,
    });
  };

  const updateAccount = account => {
    if(!account.length) {
      return $http.get('/api/user/account').then(success => {
        success.data.forEach(a => {
          account.push(a);
        });
      });
    } else {
      account.forEach((a, index) => {
        $http.get(`/api/user/account/${ a.id }`).then(success => {
          if(!success.data.id) {
            account.splice(index, 1);
            return;
          }
          a.password = success.data.password;
          a.method = success.data.method;
          a.data = success.data.data;
          a.type = success.data.type;
        });
      });
      return $q.resolve();
    }
  };

  let serverPortDataPromise = {};
  const getServerPortData = (account, serverId) => {
    if(serverPortDataPromise[`${ account.id }`] && !serverPortDataPromise[`${ account.id }`].$$state.status) {
      return serverPortDataPromise[`${ account.id }`];
    }
    const Promises = [
      $http.get(`/api/user/flow/${ serverId }/${ account.id }/lastConnect`),
    ];
    if(account.type >= 1 && account.type <= 5) {
      Promises.push(
        $http.get(`/api/user/flow/${ serverId }/${ account.id }`)
      );
    }
    serverPortDataPromise[`${ account.id }`] = $q.all(Promises).then(success => {
      return {
        lastConnect: success[0].data.lastConnect,
        flow: success[1] ? success[1].data[0] : null,
      };
    });
    return serverPortDataPromise[`${ account.id }`];
  };

  const getNotice = () => {
    return $http.get('/api/user/notice').then(success => success.data);
  };

  const getUsage = () => {
    return $http.get('/api/user/usage').then(success => success.data);
  };

  return {
    isAead2022Method,
    generateAead2022Key,
    isValidAead2022Key,
    shouldShowUpgradePrompt,
    getServerPortData,
    getUserAccount,
    changeShadowsocksPassword,
    upgradeAccountEncryption,
    upgradeAllAccountsEncryption,
    getCiphers,
    changePassword,
    updateAccount,
    getNotice,
    getUsage,
  };
}]);
