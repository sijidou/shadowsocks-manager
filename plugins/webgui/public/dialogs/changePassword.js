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
  const AEAD_2022_METHODS = [
    '2022-blake3-aes-256-gcm',
    '2022-blake3-aes-128-gcm',
    '2022-blake3-chacha20-poly1305',
  ];
  const REMOVED_METHODS = [
    '2022-blake3-chacha8-poly1305',
    '2022-blake3-chacha12-poly1305',
  ];
  const show = (accountId, password, method) => {
    if(isDialogShow()) {
      return dialogPromise;
    }
    const current = method || 'inherit';
    const isRemoved = REMOVED_METHODS.includes(current);
    const locked = userApi.isAead2022Method(current) || isRemoved;
    publicInfo.status = 'show';
    publicInfo.accountId = accountId;
    publicInfo.password = password;
    publicInfo.originalMethod = current;
    publicInfo.lockedToAead2022 = locked;
    publicInfo.method = isRemoved ? '2022-blake3-chacha20-poly1305' : current;
    publicInfo.methods = locked ? [...AEAD_2022_METHODS] : [current, ...AEAD_2022_METHODS];
    publicInfo.errorMessage = '';
    if(isRemoved) {
      onMethodChange();
    }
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
  const onMethodChange = () => {
    if(isAead2022() && !userApi.isValidAead2022Key(publicInfo.method, publicInfo.password)) {
      publicInfo.password = userApi.generateAead2022Key(publicInfo.method);
    }
  };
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
  publicInfo.onMethodChange = onMethodChange;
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
