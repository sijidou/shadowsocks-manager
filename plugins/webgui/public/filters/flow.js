const app = angular.module('app');

app.filter('flow', function() {
  const K = 1000;
  const M = 1000 * 1000;
  const G = 1000 * 1000 * 1000;
  const T = 1000 * 1000 * 1000 * 1000;
  const P = 1000 * 1000 * 1000 * 1000 * 1000;
  return function(input) {
    const num = Number(input) || 0;
    if (num < K) {
      return num + ' B';
    } else if (num < M) {
      return (num / K).toFixed(1) + ' KB';
    } else if (num < G) {
      return (num / M).toFixed(1) + ' MB';
    } else if (num < T) {
      return (num / G).toFixed(2) + ' GB';
    } else if (num < P) {
      return (num / T).toFixed(3) + ' TB';
    } else {
      return (num / P).toFixed(3) + ' PB';
    }
  };
});

app.filter('flowStr2Num', function() {
  const K = 1000;
  const M = 1000 * 1000;
  const G = 1000 * 1000 * 1000;
  const T = 1000 * 1000 * 1000 * 1000;
  const P = 1000 * 1000 * 1000 * 1000 * 1000;
  return function(input) {
    if(!input) {
      return 0;
    } else if(Number.isInteger(+input)) {
      return +input;
    } else if(input.match(/^\d{1,}.?\d{0,}[Kk]$/)) {
      return +input.substr(0, input.length - 1) * K;
    } else if(input.match(/^\d{1,}.?\d{0,}[Mm]$/)) {
      return +input.substr(0, input.length - 1) * M;
    } else if(input.match(/^\d{1,}.?\d{0,}[Gg]$/)) {
      return +input.substr(0, input.length - 1) * G;
    } else if(input.match(/^\d{1,}.?\d{0,}[Tt]$/)) {
      return +input.substr(0, input.length - 1) * T;
    } else if(input.match(/^\d{1,}.?\d{0,}[Pp]$/)) {
      return +input.substr(0, input.length - 1) * P;
    } else {
      return 1;
    }
  };
});

app.filter('flowNum2Str', function() {
  const K = 1000;
  const M = 1000 * 1000;
  const G = 1000 * 1000 * 1000;
  const T = 1000 * 1000 * 1000 * 1000;
  const P = 1000 * 1000 * 1000 * 1000 * 1000;
  return function(input) {
    const num = Number(input) || 0;
    if (num < K) {
      return num.toString();
    } else if (num < M) {
      return +(num / K).toFixed(1) + 'K';
    } else if (num < G) {
      return +(num / M).toFixed(1) + 'M';
    } else if (num < T) {
      return +(num / G).toFixed(2) + 'G';
    } else if (num < P) {
      return +(num / T).toFixed(3) + 'T';
    } else {
      return +(num / P).toFixed(3) + 'P';
    }
  };
});

app.filter('formatHost', function() {
  return function(host, hostMode) {
    if (!host) { return ''; }
    const str = String(host).trim();
    if (hostMode === 'domain') { return str; }
    if (hostMode === 'ipv6' || (str.match(/:/g) || []).length >= 2) {
      return str.startsWith('[') ? str : `[${ str }]`;
    }
    if (str.includes(':')) {
      return str.split(':')[0];
    }
    return str;
  };
});
