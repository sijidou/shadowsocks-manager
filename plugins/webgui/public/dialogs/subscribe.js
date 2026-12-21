const app = angular.module('app');
const window = require('window');
const cdn = window.cdn || '';

app.factory('subscribeDialog', [ '$mdDialog', '$http', 'configManager', ($mdDialog, $http, configManager) => {
  const publicInfo = {
    linkType: 'shadowrocket',
    ip: '0',
    flow: '1',
    androidRoute: 'bypass-lan-china',
    singboxInbound: 'tun',
  };
  const config = configManager.getConfig();
  publicInfo.userType = config.status === 'admin' ? 'admin' : 'user';
  publicInfo.updateSubscribePage = false;
  const hide = () => {
    return $mdDialog.hide()
    .then(() => {
      dialogPromise = null;
      return;
    }).catch(() => {
      dialogPromise = null;
      return;
    });
  };
  publicInfo.hide = hide;
  const getSubscribe = () => {
    return $http.get(`/api/${publicInfo.userType}/account/${ publicInfo.accountId }/subscribe`);
  };
  publicInfo.getSubscribe = getSubscribe;
  const updateSubscribe = () => {
    return $http.put(`/api/user/account/${ publicInfo.accountId }/subscribe`);
  };
  publicInfo.updateSubscribe = updateSubscribe;
  let dialogPromise = null;
  const isDialogShow = () => {
    if(dialogPromise && !dialogPromise.$$state.status) {
      return true;
    }
    return false;
  };
  const encodeBase64Url = str => {
    const bytes = new TextEncoder().encode(String(str));
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const dialog = {
    templateUrl: `${ cdn }/public/views/dialog/subscribe.html`,
    escapeToClose: false,
    locals: { bind: publicInfo },
    bindToController: true,
    controller: ['$scope', 'bind', 'configManager', '$mdToast', function($scope, bind, configManager, $mdToast) {
      $scope.publicInfo = bind;
      $scope.publicInfo.types = [
        { id: 'shadowrocket', label: 'Shadowrocket' },
        { id: 'clash', label: 'Clash / Mihomo' },
        { id: 'sing-box', label: 'sing-box' },
        { id: 'android', label: 'shadowsocks-android (SIP008)' },
        { id: 'sip002', label: 'SIP002 (ss://)' },
      ];
      $scope.publicInfo.androidRoutes = [
        { id: 'bypass-lan-china', label: '绕过局域网与中国大陆 (推荐)' },
        { id: 'bypass-china', label: '绕过中国大陆' },
        { id: 'bypass-lan', label: '绕过局域网' },
        { id: 'gfwlist', label: 'GFWList 模式' },
        { id: 'all', label: '全局代理' },
      ];
      $scope.publicInfo.singboxInbounds = [
        { id: 'tun', label: 'TUN 全局模式 (推荐)' },
        { id: 'mixed', label: 'Mixed 本地代理端口 (2080)' },
      ];
      const toHttpsOrigin = raw => {
        const trimmed = String(raw || '').trim().replace(/\/+$/, '');
        if (!trimmed) { return ''; }
        let candidate = trimmed;
        if (candidate.startsWith('//')) {
          candidate = `https:${candidate}`;
        } else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
          candidate = `https://${candidate.replace(/^\/+/, '')}`;
        }
        try {
          const u = new URL(candidate);
          if (u.protocol === 'http:' && (u.port === '' || u.port === '80')) {
            u.port = '';
          }
          u.protocol = 'https:';
          if (u.port === '443') {
            u.port = '';
          }
          const basePath = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');
          return `${u.origin}${basePath}`;
        } catch {
          return candidate.replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
        }
      };
      const currentConfig = configManager.getConfig();
      const baseOrigin = toHttpsOrigin(currentConfig.site || window.location.origin || '');
      const updateLinks = () => {
        const info = $scope.publicInfo;
        if(!info.token) {
          info.subscribeLink = '';
          info.shadowrocketConfLink = '';
          info.shadowrocketConfImportLink = '';
          info.importLink = '';
          return;
        }
        const baseSub = `${ baseOrigin }/api/user/account/subscribe/${ info.token }`;
        let query = `type=${ encodeURIComponent(info.linkType) }&ip=${ info.ip }&flow=${ info.flow }`;
        if(info.linkType === 'android' && info.androidRoute) {
          query += `&route=${ encodeURIComponent(info.androidRoute) }`;
        }
        if(info.linkType === 'sing-box' && info.singboxInbound) {
          query += `&inbound=${ encodeURIComponent(info.singboxInbound) }`;
        }
        info.subscribeLink = `${ baseSub }?${ query }`;
        info.shadowrocketConfLink = `${ baseSub }?type=shadowrocket-conf`;
        info.shadowrocketConfImportLink = `shadowrocket://config/add/${ info.shadowrocketConfLink }`;
        if(info.linkType === 'shadowrocket') {
          info.importLink = `shadowrocket://add/sub://${ encodeBase64Url(info.subscribeLink) }`;
        } else if(info.linkType === 'clash') {
          info.importLink = `clash://install-config?url=${ encodeURIComponent(info.subscribeLink) }`;
        } else if(info.linkType === 'sing-box') {
          info.importLink = `sing-box://import-remote-profile?url=${ encodeURIComponent(info.subscribeLink) }`;
        } else {
          info.importLink = '';
        }
      };
      $scope.publicInfo.toUpdateSubscribePage = () => {
        $scope.publicInfo.updateSubscribePage = true;
      };
      $scope.changeLinkType = () => {
        updateLinks();
      };
      $scope.publicInfo.getSubscribe().then(success => {
        $scope.publicInfo.token = success.data.subscribe;
        updateLinks();
      });
      $scope.publicInfo.updateLink = () => {
        $scope.publicInfo.updateSubscribe().then(success => {
          $scope.publicInfo.token = success.data.subscribe;
          updateLinks();
          $scope.publicInfo.updateSubscribePage = false;
        });
      };
      $scope.toast = message => {
        $mdToast.show(
          $mdToast.simple()
            .textContent(message || '链接已复制到剪贴板')
            .position('top right')
            .hideDelay(3000)
        );
      };
    }],
    fullscreen: false,
    clickOutsideToClose: true,
  };
  const show = accountId => {
    if(isDialogShow()) {
      return dialogPromise;
    }
    publicInfo.accountId = accountId;
    publicInfo.updateSubscribePage = false;
    dialogPromise = $mdDialog.show(dialog);
    return dialogPromise;
  };
  return {
    show,
  };
}]);
