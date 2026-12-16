const app = angular.module('app');

app
.controller('UserController', ['$scope', '$mdMedia', '$mdSidenav', '$state', '$http', '$interval', '$localStorage', 'userApi', 'configManager', '$window',
  ($scope, $mdMedia, $mdSidenav, $state, $http, $interval, $localStorage, userApi, configManager, $window) => {
    const config = configManager.getConfig();
    if(config.status === 'admin') {
      return $state.go('admin.index');
    } else if(!config.status) {
      return $state.go('home.index');
    } else {
      $scope.setMainLoading(false);
    }
    $scope.setConfig(config);
    
    $scope.innerSideNav = true;
    $scope.sideNavWidth = () => {
      if($scope.innerSideNav) {
        return {
          width: '200px',
        };
      } else {
        return {
          width: '60px',
        };
      }
    };
    $scope.menuButton = function() {
      if($scope.menuButtonIcon) {
        return $scope.menuButtonClick();
      }
      if ($mdMedia('gt-sm')) {
        $scope.innerSideNav = !$scope.innerSideNav;
      } else {
        $mdSidenav('left').toggle();
      }
    };
    $scope.menus = [{
      name: '首页',
      icon: 'home',
      click: 'user.index'
    }, {
      name: '账号',
      icon: 'account_circle',
      click: 'user.account'
    }, {
      name: '订单',
      icon: 'attach_money',
      click: 'user.order',
      hide: true,
    }, {
      name: '设置',
      icon: 'settings',
      click: 'user.settings'
    }, {
      name: 'divider',
    }, {
      name: '退出',
      icon: 'exit_to_app',
      click: function() {
        $http.post('/api/home/logout').then(() => {
          $localStorage.home = {};
          $localStorage.user = {};
          configManager.deleteConfig();
          if(config.crisp) {
            $crisp.push(['do', 'session:reset', [false]]);
          }
          $state.go('home.index');
        });
      },
    }];
    $scope.menuClick = index => {
      $mdSidenav('left').close();
      if(typeof $scope.menus[index].click === 'function') {
        $scope.menus[index].click();
      } else {
        $state.go($scope.menus[index].click);
      }
    };

    $http.get('/api/user/order').then(success => {
      if(success.data.length) {
        $scope.menus[2].hide = false;
      };
    });

    $scope.menuButtonIcon = '';
    $scope.menuButtonClick = () => {};
    $scope.setMenuButton = (icon, to) => {
      $scope.menuButtonIcon = icon;
      $scope.menuButtonClick = () => {
        $state.go(to);
      };
    };

    $scope.title = '';
    $scope.setTitle = str => { $scope.title = str; };
    $scope.fabButton = false;
    $scope.fabButtonIcon = '';
    $scope.fabButtonClick = () => {};
    $scope.setFabButton = (fn, icon = '') => {
      $scope.fabButtonIcon = icon;
      if(!fn) {
        $scope.fabButton = false;
        $scope.fabButtonClick = () => {};
        return;
      }
      $scope.fabButton = true;
      $scope.fabButtonClick = fn;
    };
    $scope.interval = null;
    $scope.setInterval = interval => {
      $scope.interval = interval;
    };
    $scope.$on('$stateChangeStart', function(event, toUrl, fromUrl) {
      $scope.fabButton = false;
      $scope.fabButtonIcon = '';
      $scope.title = '';
      $scope.interval && $interval.cancel($scope.interval);
      $scope.menuButtonIcon = '';
    });

    if(!$localStorage.user.serverInfo && !$localStorage.user.accountInfo) {
      userApi.getUserAccount().then(success => {
        $localStorage.user.serverInfo = {
          data: success.servers,
          time: Date.now(),
        };
        $localStorage.user.accountInfo = {
          data: success.account,
          time: Date.now(),
        };
      });
    };
    document.addEventListener('crispReady', function (e) {
      $crisp.push(['set', 'session:data', [[['user-type', 'ssmgr-user']]]]);
      $crisp.push(['set', 'session:data', [[['user-agent', navigator.userAgent]]]]);
      $crisp.push(['on', 'message:received', () => {
        $crisp.push(['do', 'chat:open']);
        $crisp.push(['do', 'chat:show']);
      }]);
      if(!$scope.crispToken) {
        $scope.crispToken = $crisp.get('session:identifier');
        $http.post('/api/user/crisp', { token: $scope.crispToken });
      }
    }, false);
    const startCrisp = () => {
      $crisp.push(['do', 'chat:hide']);
      $crisp.push(['on', 'chat:closed', () => {
        $crisp.push(['do', 'chat:hide']);
      }]);
      (function() {
        d = document;
        s = d.createElement('script');
        s.src = 'https://client.crisp.chat/l.js';
        s.async = 1;
        d.getElementsByTagName('head')[0].appendChild(s);
      })();
    };
    if(config.crisp) {
      $http.get('/api/user/crisp').then(success => {
        $scope.crispToken = success.data.token;
        $crisp.push(['set', 'user:email', config.email]);
        if(!$scope.crispToken) {
          startCrisp();
        } else {
          window.CRISP_TOKEN_ID = $scope.crispToken;
          startCrisp();
        }
      });
    }
  }
])
.controller('UserIndexController', ['$scope', '$state', 'userApi', 'markdownDialog', '$sessionStorage', 'autopopDialog', 'encryptionUpgradeDialog', 'configManager',
  ($scope, $state, userApi, markdownDialog, $sessionStorage, autopopDialog, encryptionUpgradeDialog, configManager) => {
    $scope.setTitle('首页');
    $scope.notices = [];
    $scope.otherNotices = {};
    const maybePromptUpgrade = () => {
      if(userApi.shouldShowUpgradePrompt($scope.config)) {
        encryptionUpgradeDialog.show({ config: $scope.config }).then(res => {
          if(res === 'done') {
            configManager.deleteConfig();
            configManager.getConfig();
          }
        });
      }
    };
    userApi.getNotice().then(success => {
      $scope.notices = success;
      let noticeDialogPromise = null;
      if(!$sessionStorage.showNotice) {
        $sessionStorage.showNotice = true;
        const autopopNotice = $scope.notices.filter(notice => notice.autopop);
        if(autopopNotice.length) {
          noticeDialogPromise = autopopDialog.show(autopopNotice);
        }
      }
      if(noticeDialogPromise) {
        noticeDialogPromise.finally(maybePromptUpgrade);
      } else {
        maybePromptUpgrade();
      }
      $scope.notices.forEach(notice => {
        if(notice.title.match(/^\[([\s\S]{1,})\]([\s\S]{1,})/)) {
          const [ match, category, title ] = notice.title.match(/^\[([\s\S]{1,})\]([\s\S]{1,})/);
          if(!$scope.otherNotices[category]) {
            $scope.otherNotices[category] = [];
          }
          $scope.otherNotices[category].push({ ...notice, ...{ title } });
        }
      });
      $scope.notices = $scope.notices.filter(f => !f.title.match(/^\[([\s\S]{1,})\]([\s\S]{1,})/));
    }, () => {
      maybePromptUpgrade();
    });
    userApi.getUsage().then(success => {
      $scope.usage = success;
    });
    $scope.toMyAccount = () => {
      $state.go('user.account');
    };
    $scope.showNotice = notice => {
      markdownDialog.show(notice.title, notice.content);
    };
    $scope.toTelegram = () => {
      $state.go('user.telegram');
    };
    $scope.toNotice = () => {
      $state.go('user.notice');
    };
    $scope.toRef = () => {
      $state.go('user.ref');
    };
    $scope.toCrisp = () => {
      $crisp.push(['do', 'chat:open']);
      $crisp.push(['do', 'chat:show']);
    };
  }
])
.controller('UserAccountController', ['$scope', '$http', '$mdMedia', 'userApi', '$filter', 'payDialog', 'qrcodeDialog', '$interval', '$localStorage', 'changePasswordDialog', 'payByGiftCardDialog', 'subscribeDialog', '$q', '$state', 'wireGuardConfigDialog', 'encryptionUpgradeDialog', 'configManager',
  ($scope, $http, $mdMedia, userApi, $filter, payDialog, qrcodeDialog, $interval, $localStorage, changePasswordDialog, payByGiftCardDialog, subscribeDialog, $q, $state, wireGuardConfigDialog, encryptionUpgradeDialog, configManager) => {
    $scope.setTitle('账号');
    $scope.setFabButton($scope.config.multiAccount ? () => {
      $scope.createOrder();
    } : null);
    $scope.flexGtSm = 100;
    if(!$localStorage.user.serverInfo) {
      $localStorage.user.serverInfo = {
        time: Date.now(),
        data: [],
      };
    }
    $scope.servers = $localStorage.user.serverInfo.data;
    if(!$localStorage.user.accountInfo) {
      $localStorage.user.accountInfo = {
        time: Date.now(),
        data: [],
      };
    }
    $scope.account = $localStorage.user.accountInfo.data;
    if($scope.account.length >= 2) {
      $scope.flexGtSm = 50;
    }

    const setAccountServerList = (account, server) => {
      account.forEach(a => {
        a.serverList = $scope.servers.filter(f => {
          return !a.server || a.server.indexOf(f.id) >= 0 || $scope.config.showAllServer;
        });
        if(a.server && $scope.config.showAllServer) {
          a.serverList.sort((f, e) => {
            if(a.server.indexOf(f.id) >= 0 && a.server.indexOf(e.id) < 0) { return -1; }
            return 1;
          });
        }
      });
    };
    setAccountServerList($scope.account, $scope.servers);

    const getUserAccountInfo = (first) => {
      userApi.getUserAccount().then(success => {
        $scope.servers = success.servers;
        let setDefaultTab = !!first; //false;
        if(success.account.map(m => m.id).join('') === $scope.account.map(m => m.id).join('')) {
          success.account.forEach((a, index) => {
            $scope.account[index].data = a.data;
            $scope.account[index].password = a.password;
            $scope.account[index].method = a.method;
            $scope.account[index].effectiveMethod = a.effectiveMethod;
            $scope.account[index].needsUpgrade = a.needsUpgrade;
            $scope.account[index].isFallback = a.isFallback;
            $scope.account[index].port = a.port;
            $scope.account[index].type = a.type;
            $scope.account[index].active = a.active;
          });
        } else {
          $scope.account = success.account;
          $scope.account.forEach(f => {
            const firstServer = $scope.servers.filter((server, index) => {
              if(!f.server) { return index === 0; }
              return f.server.indexOf(server.id) >= 0;
            })[0];
            if(firstServer) {
              $scope.getServerPortData(f, firstServer.id);
            }
          });
          setDefaultTab = true;
        }
        setAccountServerList($scope.account, $scope.servers);
        if(setDefaultTab) {
          $scope.account.forEach(f => {
            f.defaultTab = f.serverList.findIndex(e => e.id === f.idle);
            if(f.defaultTab < 0) { f.defaultTab = 0; }
          });
        }
        $localStorage.user.serverInfo.data = success.servers;
        $localStorage.user.serverInfo.time = Date.now();
        $localStorage.user.accountInfo.data = success.account;
        $localStorage.user.accountInfo.time = Date.now();
        if($scope.account.length >= 2) {
          $scope.flexGtSm = 50;
        }
        if(first && userApi.shouldShowUpgradePrompt($scope.config)) {
          encryptionUpgradeDialog.show({ config: $scope.config }).then(res => {
            if(res === 'done') {
              configManager.deleteConfig();
              getUserAccountInfo();
            }
          });
        }
      });
    };
    getUserAccountInfo(true);

    const base64Encode = str => {
      return btoa(encodeURIComponent(str).replace(/%([0-9A-F]{2})/g, function(match, p1) {
        return String.fromCharCode('0x' + p1);
      }));
    };
    const urlsafeBase64Encode = str => {
      return base64Encode(str).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    };
    const parseSip003Plugin = (rawPluginOptions, port) => {
      if(!rawPluginOptions) { return ''; }
      const substituted = String(rawPluginOptions).trim().replace(/\$\{port\}/g, String(port));
      if(!substituted) { return ''; }
      try {
        const parsed = JSON.parse(substituted);
        if(parsed && typeof parsed === 'object') {
          if(typeof parsed.sip003 === 'string' && parsed.sip003.trim()) {
            return parsed.sip003.trim();
          }
          const pluginName = parsed.plugin || (parsed.clash && parsed.clash.plugin);
          if(pluginName) {
            if(parsed.plugin_opts) {
              return `${ pluginName };${ parsed.plugin_opts }`;
            }
            const clashOpts = parsed.clash && parsed.clash['plugin-opts'];
            if(clashOpts && typeof clashOpts === 'object') {
              const parts = [pluginName];
              if(clashOpts.mode === 'websocket') {
                if(clashOpts.tls) { parts.push('tls'); }
                if(clashOpts.host) { parts.push(`host=${ clashOpts.host }`); }
                if(clashOpts.path) { parts.push(`path=${ clashOpts.path }`); }
              } else if(clashOpts.mode === 'tls' || clashOpts.mode === 'http') {
                parts.push(`obfs=${ clashOpts.mode }`);
                if(clashOpts.host) { parts.push(`obfs-host=${ clashOpts.host }`); }
              }
              return parts.join(';');
            }
            return String(pluginName);
          }
          return '';
        }
      } catch(err) {
        // fall through to plain SIP003 string
      }
      return substituted;
    };
    const formatHostForUrl = host => {
      if(!host) { return ''; }
      if(host.indexOf(':') >= 0 && !host.startsWith('[')) {
        return `[${ host }]`;
      }
      return host;
    };
    const REMOVED_AEAD_2022 = ['2022-blake3-chacha8-poly1305', '2022-blake3-chacha12-poly1305'];
    const resolveClientMethod = (server, account) => {
      const accountMethod = account && account.method && account.method !== 'inherit' ? account.method : null;
      const serverMethod = server && server.method ? server.method : 'aes-256-gcm';
      let targetMethod = accountMethod || serverMethod || 'aes-256-gcm';
      if(REMOVED_AEAD_2022.includes(targetMethod)) {
        targetMethod = '2022-blake3-chacha20-poly1305';
      }
      if(userApi.isAead2022Method(targetMethod)) {
        if(account && userApi.isValidAead2022Key(targetMethod, account.password)) {
          return targetMethod;
        }
        return (userApi.isAead2022Method(serverMethod) || REMOVED_AEAD_2022.includes(serverMethod)) ? 'aes-256-gcm' : serverMethod;
      }
      return targetMethod;
    };
    $scope.resolveAccountMethod = (server, account) => resolveClientMethod(server, account);
    $scope.createQrCode = (server, account) => {
      if(!server) { return ''; }
      if(server.type === 'WireGuard') {
        const a = account.port % 254;
        const b = (account.port - a) / 254;
        return [
          '[Interface]',
          `Address = ${ server.net.split('.')[0] }.${ server.net.split('.')[1] }.${ b }.${ a + 1 }/32`,
          `PrivateKey = ${ account.privateKey }`,
          'DNS = 8.8.8.8',
          '[Peer]',
          `PublicKey = ${ server.key }`,
          `Endpoint = ${ formatHostForUrl(server.host) }:${ server.wgPort }`,
          `AllowedIPs = 0.0.0.0/0`,
        ].join('\n');
      } else if(server.type === 'Shadowsocks') {
        const method = resolveClientMethod(server, account);
        const host = formatHostForUrl(server.host);
        const port = account.port + server.shift;
        const pluginStr = parseSip003Plugin(server.pluginOptions, port);
        const userinfo = urlsafeBase64Encode(`${ method }:${ account.password }`);
        const pluginQuery = pluginStr ? `/?plugin=${ encodeURIComponent(pluginStr) }` : '';
        return `ss://${ userinfo }@${ host }:${ port }${ pluginQuery }#${ encodeURIComponent(server.name || '') }`;
      } else if(server.type === 'Trojan') {
        return 'trojan://' + encodeURIComponent(account.port + ':' + account.password) + '@' + formatHostForUrl(server.host) + ':' + server.tjPort + '#' + encodeURIComponent(server.name);
      }
    };

    $scope.getServerPortData = (account, serverId) => {
      account.currentServerId = serverId;
      if(!account.isFlowOutOfLimit) { account.isFlowOutOfLimit = {}; }
      userApi.getServerPortData(account, serverId).then(success => {
        account.lastConnect = success.lastConnect;
        account.serverPortFlow = success.flow;
        if(account.data && account.data.flow > 0) {
          account.isFlowOutOfLimit[serverId] = ((account.data.flow + account.data.flowPack) <= account.serverPortFlow);
        } else {
          account.isFlowOutOfLimit[serverId] = false;
        }
      });
      account.serverInfo = $scope.servers.filter(f => {
        return f.id === serverId;
      })[0];
    };

    $scope.$on('visibilitychange', (event, status) => {
      if(status === 'visible') {
        if($localStorage.user.accountInfo && Date.now() - $localStorage.user.accountInfo.time >= 10 * 1000) {
          getUserAccountInfo();
        }
      }
    });
    $scope.setInterval($interval(() => {
      if(Date.now() - $localStorage.user.accountInfo.time <= 15 * 1000) { return; }
      getUserAccountInfo();
      $scope.account.forEach(a => {
        const currentServerId = a.currentServerId;
        userApi.getServerPortData(a, a.currentServerId, a.port).then(success => {
          if(currentServerId !== a.currentServerId) { return; }
          a.lastConnect = success.lastConnect;
          a.serverPortFlow = success.flow;
        });
      });
    }, 60 * 1000));

    $scope.getQrCodeSize = () => {
      if($mdMedia('xs')) {
        return 230;
      }
      return 180;
    };
    $scope.showChangePasswordDialog = (accountId, password, method) => {
      changePasswordDialog.show(accountId, password, method).then(() => {
        configManager.deleteConfig();
        getUserAccountInfo();
      });
    };
    $scope.showUpgradeEncryptionDialog = account => {
      encryptionUpgradeDialog.show({
        account,
        config: $scope.config,
      }).then(res => {
        if(res === 'done') {
          configManager.deleteConfig();
          getUserAccountInfo();
        }
      });
    };
    $scope.subscribe = accountId => {
      subscribeDialog.show(accountId);
    };
    $scope.createOrder = account => {
      payDialog.choosePayType(account).then(() => {
        getUserAccountInfo();
      });
    };
    $scope.useGiftCard = (accountId) => {
      payByGiftCardDialog.show(accountId).then(() => getUserAccountInfo());
    };

    $scope.fontColor = account => {
      if(account.data.expire >= Date.now()) {
        return {
          color: '#333',
        };
      }
      return {
        color: '#a33',
      };
    };
    $scope.isAccountOutOfDate = account => {
      if(account.type >= 2 && account.type <= 5) {
        return Date.now() >= account.data.expire;
      } else {
        return false;
      }
    };
    $scope.showQrcodeDialog = (server, account) => {
      const ssAddress = $scope.createQrCode(server, account);
      qrcodeDialog.show(server.name, ssAddress);
    };
    $scope.cycleStyle = account => {
      let percent = 0;
      if(account.type !== 1) {
        percent = ((Date.now() - account.data.from) / (account.data.to - account.data.from) * 100).toFixed(0);
      }
      if(percent > 100) {
        percent = 100;
      }
      return {
        background: `linear-gradient(90deg, rgba(0,0,0,0.12) ${ percent }%, rgba(0,0,0,0) 0%)`
      };
    };
    $scope.activeAccount = account => {
      $http.put(`/api/user/account/${ account.id }/active`).then(success => {
        // account.active = 1;
        getUserAccountInfo();
      });
    };
    $scope.isBlur = account => {
      if(account.active) { return {}; }
      return {
        filter: 'blur(4px)'
      };
    };
    $scope.clipboardSuccess = event => {
      $scope.toast($filter('translate')('二维码链接已复制到剪贴板'));
    };
    $scope.isWG = server => { return (server && server.type === 'WireGuard'); };
    $scope.isSS = server => { return (server && server.type === 'Shadowsocks'); };
    $scope.isTJ = server => { return (server && server.type === 'Trojan'); };
    $scope.showWireGuard = (server, account) => {
      wireGuardConfigDialog.show(server, account);
    };
  }
])
.controller('UserSettingsController', ['$scope', '$state',
  ($scope, $state) => {
    $scope.setTitle('设置');
    $scope.toPassword = () => {
      $state.go('user.changePassword');
    };
    $scope.toTelegram = () => {
      $state.go('user.telegram');
    };
    $scope.toRef = () => {
      $state.go('user.ref');
    };
    $scope.toMac = () => {
      $state.go('user.macAddress');
    };
  }
])
.controller('UserChangePasswordController', ['$scope', '$state', 'userApi', 'alertDialog', '$http', '$localStorage',
  ($scope, $state, userApi, alertDialog, $http, $localStorage) => {
    $scope.setTitle('修改密码');
    $scope.setMenuButton('arrow_back', 'user.settings');
    $scope.data = {
      password: '',
      newPassword: '',
      newPasswordAgain: '',
    };
    $scope.confirm = () => {
      alertDialog.loading();
      userApi.changePassword($scope.data.password, $scope.data.newPassword).then(success => {
        alertDialog.show('修改密码成功，请重新登录', '确定')
        .then(() => {
          return $http.post('/api/home/logout');
        }).then(() => {
          $localStorage.home = {};
          $localStorage.user = {};
          $state.go('home.index');
        });
      }).catch(err => {
        alertDialog.show('修改密码失败', '确定');
      });
    };
  }
])
.controller('UserTelegramController', ['$scope', '$http', '$interval',
  ($scope, $http, $interval) => {
    $scope.setTitle('绑定Telegram');
    $scope.setMenuButton('arrow_back', 'user.settings');
    $scope.isLoading = true;
    $scope.code = {};
    const getCode = () => {
      $http.get('/api/user/telegram/code').then(success => {
        $scope.code = success.data;
        $scope.isLoading = false;
      });
    };
    $scope.setInterval($interval(() => {
      getCode();
    }, 5 * 1000));
    getCode();
    $scope.unbind = () => {
      $scope.isLoading = true;
      $http.post('/api/user/telegram/unbind');
    };
  }
])
.controller('UserRefController', ['$scope', '$http', '$filter',
  ($scope, $http, $filter) => {
    $scope.setTitle('邀请码');
    $scope.setMenuButton('arrow_back', 'user.settings');
    $http.get('/api/user/ref/code').then(success => { $scope.code = success.data; });
    $http.get('/api/user/ref/user').then(success => { $scope.user = success.data; });
    $scope.getRefUrl = code => `${ $scope.config.site }/home/ref/${ code }`;
    $scope.clipboardSuccess = event => {
      $scope.toast($filter('translate')('邀请链接已复制到剪贴板'));
    };
  }
])
.controller('UserOrderController', ['$scope', '$http',
  ($scope, $http) => {
    $scope.setTitle('我的订单');
    $http.get('/api/user/order').then(success => {
      $scope.orders = success.data;
    });
  }
])
.controller('UserMacAddressController', ['$scope', '$state', '$http', 'addMacAccountDialog',
  ($scope, $state, $http, addMacAccountDialog) => {
    $scope.setTitle('MAC地址');
    $scope.setMenuButton('arrow_back', 'user.settings');
    const getMacAccount = () => {
      $http.get('/api/user/account/mac').then(success => {
        $scope.macAccounts = success.data;
        if(!$scope.macAccounts.length) {
          $scope.setFabButton(() => {
            addMacAccountDialog.show().then(() => {
              getMacAccount();
            }).catch(err => {
              getMacAccount();
            });
          });
        } else {
          $scope.setFabButton();
        }
      });
    };
    $scope.addMacAccount = () => {
      addMacAccountDialog.show().then(() => {
        getMacAccount();
      }).catch(err => {
        getMacAccount();
      });
    };
    getMacAccount();
  }
])
.controller('UserNoticeController', ['$scope', 'userApi', 'markdownDialog',
  ($scope, userApi, markdownDialog) => {
    $scope.setTitle('公告');
    $scope.setMenuButton('arrow_back', 'user.index');
    userApi.getNotice().then(success => {
      $scope.notices = success;
    });
    $scope.showNotice = notice => {
      markdownDialog.show(notice.title, notice.content);
    };
  }
])
;
