const app = angular.module('app');
const window = require('window');
const cdn = window.cdn || '';

app.factory('encryptionUpgradeDialog', ['$mdDialog', 'userApi', ($mdDialog, userApi) => {
  const publicInfo = {
    status: 'show',
  };
  let dialogPromise = null;
  const isDialogShow = () => !!(dialogPromise && !dialogPromise.$$state.status);

  const show = (options = {}) => {
    if (isDialogShow()) {
      return dialogPromise;
    }
    const config = options.config || window.ssmgrConfig || {};
    publicInfo.status = 'show';
    publicInfo.config = config;
    publicInfo.account = options.account || null;
    publicInfo.accounts = options.accounts || [];
    publicInfo.methods = [
      '2022-blake3-aes-256-gcm',
      '2022-blake3-aes-128-gcm',
      '2022-blake3-chacha20-poly1305',
      '2022-blake3-chacha8-poly1305',
    ];
    const preferredMethod = options.method
      || (config.encryptionUpgrade && config.encryptionUpgrade.recommendedMethod);
    publicInfo.method = publicInfo.methods.includes(preferredMethod)
      ? preferredMethod
      : '2022-blake3-aes-256-gcm';
    publicInfo.mode = 'random';
    publicInfo.customPassword = publicInfo.account
      ? userApi.generateAead2022Key(publicInfo.method)
      : '';
    publicInfo.upgradedResults = [];
    publicInfo.errorMessage = '';

    dialogPromise = $mdDialog.show(dialog).finally(() => {
      dialogPromise = null;
    });
    return dialogPromise;
  };

  const regenerateKey = () => {
    publicInfo.customPassword = userApi.generateAead2022Key(publicInfo.method);
  };

  const onMethodChange = () => {
    if (publicInfo.account && (publicInfo.mode === 'random' || !userApi.isValidAead2022Key(publicInfo.method, publicInfo.customPassword))) {
      publicInfo.customPassword = userApi.generateAead2022Key(publicInfo.method);
    }
  };

  const upgradeNow = () => {
    if (publicInfo.account && publicInfo.mode === 'custom'
      && !userApi.isValidAead2022Key(publicInfo.method, publicInfo.customPassword)) {
      publicInfo.errorMessage = 'AEAD-2022 密钥长度不符合所选加密算法要求';
      return;
    }
    publicInfo.errorMessage = '';
    publicInfo.status = 'loading';
    const promise = publicInfo.account
      ? userApi.upgradeAccountEncryption(publicInfo.account.id, {
        method: publicInfo.method,
        mode: publicInfo.mode === 'custom' ? 'random' : publicInfo.mode,
        password: (publicInfo.mode === 'random' || publicInfo.mode === 'custom')
          ? publicInfo.customPassword
          : undefined,
      }).then(res => [res])
      : userApi.upgradeAllAccountsEncryption({
        method: publicInfo.method,
        mode: publicInfo.mode,
        regenerate: publicInfo.mode === 'random',
      }).then(res => res.upgraded || []);

    promise.then(results => {
      publicInfo.upgradedResults = results;
      publicInfo.status = 'success';
      if (publicInfo.config && publicInfo.config.id) {
        try {
          window.localStorage.removeItem(`ssmgr_upgrade_dismissed_${ publicInfo.config.id }`);
        } catch (err) {}
      }
    }).catch(err => {
      publicInfo.errorMessage = (err && err.data) ? err.data : '升级失败';
      publicInfo.status = 'error';
    });
  };

  const remindLater = () => {
    try {
      window.sessionStorage.setItem('ssmgr_upgrade_snoozed', '1');
    } catch (err) {}
    return $mdDialog.hide('snooze').finally(() => {
      dialogPromise = null;
    });
  };

  const keepLegacy = () => {
    try {
      if (publicInfo.config && publicInfo.config.id) {
        window.localStorage.setItem(`ssmgr_upgrade_dismissed_${ publicInfo.config.id }`, '1');
      }
      window.sessionStorage.setItem('ssmgr_upgrade_snoozed', '1');
    } catch (err) {}
    return $mdDialog.hide('dismiss').finally(() => {
      dialogPromise = null;
    });
  };

  const close = () => {
    return $mdDialog.hide('done').finally(() => {
      dialogPromise = null;
    });
  };

  publicInfo.regenerateKey = regenerateKey;
  publicInfo.onMethodChange = onMethodChange;
  publicInfo.upgradeNow = upgradeNow;
  publicInfo.remindLater = remindLater;
  publicInfo.keepLegacy = keepLegacy;
  publicInfo.close = close;

  const dialog = {
    templateUrl: `${ cdn }/public/views/dialog/encryptionUpgrade.html`,
    escapeToClose: false,
    locals: { bind: publicInfo },
    bindToController: true,
    controller: ['$scope', '$mdMedia', 'bind', ($scope, $mdMedia, bind) => {
      $scope.publicInfo = bind;
      $scope.setDialogWidth = () => {
        if ($mdMedia('xs') || $mdMedia('sm')) {
          return {};
        }
        return { 'min-width': '440px', 'max-width': '560px' };
      };
    }],
    clickOutsideToClose: false,
  };

  return {
    show,
  };
}]);
