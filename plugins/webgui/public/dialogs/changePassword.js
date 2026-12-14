const app = angular.module('app');
const window = require('window');
const cdn = window.cdn || '';

app.factory('changePasswordDialog', ['$mdDialog', 'userApi', ($mdDialog, userApi) => {
  const publicInfo = {
    status: 'show',
  };
  let dialogPromise = null;
  const isDialogShow = () => {
    if(dialogPromise && !dialogPromise.$$state.status) {
      return true;
    }
    return false;
  };
  const methods = [
    'inherit',
    '2022-blake3-aes-256-gcm',
    '2022-blake3-aes-128-gcm',
    '2022-blake3-chacha20-poly1305',
    '2022-blake3-chacha8-poly1305',
    'aes-256-gcm',
    'aes-128-gcm',
    'chacha20-ietf-poly1305',
    'xchacha20-ietf-poly1305',
  ];
  const show = (accountId, password, method) => {
    if(isDialogShow()) {
      return dialogPromise;
    }
    publicInfo.status = 'show';
    publicInfo.accountId = accountId;
    publicInfo.password = password;
    publicInfo.method = method || 'inherit';
    publicInfo.methods = methods;
    publicInfo.errorMessage = '';
    dialogPromise = $mdDialog.show(dialog);
    return dialogPromise;
  };
  const close = () => {
    return $mdDialog.hide()
    .then(() => {
      dialogPromise = null;
      return;
    }).catch(() => {
      dialogPromise = null;
      return;
    });
  };
  const isAead2022 = () => userApi.isAead2022Method(publicInfo.method);
  const generateKey = () => {
    const targetMethod = isAead2022() ? publicInfo.method : '2022-blake3-aes-256-gcm';
    if(!isAead2022()) {
      publicInfo.method = targetMethod;
    }
    publicInfo.password = userApi.generateAead2022Key(targetMethod);
  };
  const canSubmit = () => {
    if(!publicInfo.password || publicInfo.password.length < 6) {
      return false;
    }
    if(isAead2022()) {
      return userApi.isValidAead2022Key(publicInfo.method, publicInfo.password);
    }
    return true;
  };
  const changePassword = () => {
    if(!canSubmit()) { return; }
    publicInfo.status = 'loading';
    publicInfo.errorMessage = '';
    const submitMethod = publicInfo.method === 'inherit' ? null : publicInfo.method;
    userApi.changeShadowsocksPassword(publicInfo.accountId, publicInfo.password, submitMethod)
    .then(() => {
      publicInfo.status = 'success';
    })
    .catch(err => {
      publicInfo.errorMessage = (err && err.data) ? err.data : '';
      publicInfo.status = 'error';
    });
  };
  publicInfo.close = close;
  publicInfo.changePassword = changePassword;
  publicInfo.isAead2022 = isAead2022;
  publicInfo.generateKey = generateKey;
  publicInfo.canSubmit = canSubmit;
  const dialog = {
    templateUrl: `${ cdn }/public/views/dialog/changePassword.html`,
    escapeToClose: false,
    locals: { bind: publicInfo },
    bindToController: true,
    controller: ['$scope', 'bind', ($scope, bind) => {
      $scope.publicInfo = bind;
    }],
    clickOutsideToClose: false,
  };
  return {
    show,
  };
}]);
