const app = angular.module('app');
const window = require('window');

app.config(['$sceDelegateProvider', '$compileProvider', 'markedProvider', ($sceDelegateProvider, $compileProvider, markedProvider) => {
  const whitelist = ['self'];
  if (window.cdn) {
    whitelist.push(`${ window.cdn.replace(/\/+$/, '') }/**`);
  }
  $sceDelegateProvider.resourceUrlWhitelist(whitelist);
  $compileProvider.aHrefSanitizationWhitelist(/^\s*(https?|ftp|mailto|tel|file|ss|ssr|vmess|trojan|wg|wireguard|clash|shadowrocket|ssconf|sing-box|surge|surge3|quantumult|quantumult-x|sub):/i);
  markedProvider.setOptions({
    gfm: true,
    tables: true,
    sanitize: true,
  });
}]);
