const app = angular.module('app');
const themePresets = require('../../themePresets');

app.controller('MainController', ['$scope', '$localStorage', '$location', '$http', '$translate', 'languageDialog', '$state', '$mdToast', '$mdTheming',
  ($scope, $localStorage, $location, $http, $translate, languageDialog, $state, $mdToast, $mdTheming) => {
    $scope.setConfig = (key, value) => {
      if(angular.isObject(key)) {
        for(const k in key) {
          $scope.config[k] = key[k];
        }
      } else {
        $scope.config[key] = value;
      }
    };
    $scope.config = window.ssmgrConfig;
    $scope.config.title = window.title;
    $scope.config.skin = $scope.config.skin || 'default';
    $scope.config.fullscreenSkin = false;
    $scope.currentThemePreset = themePresets.resolvePreset($scope.config.themePrimary, $scope.config.themeAccent);
    const darkMediaQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    const applyColorScheme = isDark => {
      const preset = $scope.currentThemePreset || themePresets.resolvePreset($scope.config.themePrimary, $scope.config.themeAccent);
      const targetTheme = isDark ? preset.themeNames.dark : preset.themeNames.light;
      $mdTheming.generateTheme(targetTheme);
      $scope.isDarkMode = !!isDark;
      $scope.activeTheme = targetTheme;
      document.documentElement.classList.toggle('ssmgr-dark', !!isDark);
      const themeMeta = document.querySelector('meta[name="theme-color"]:not([media])');
      if (themeMeta) {
        themeMeta.setAttribute('content', isDark ? preset.darkToolbar : preset.lightPrimary);
      }
    };
    $scope.applyThemePreset = presetId => {
      const next = themePresets.resolvePreset(presetId);
      $scope.currentThemePreset = next;
      $scope.config.themePrimary = next.primaryValue;
      $scope.config.themeAccent = next.accentValue;
      $scope.config.browserColor = next.lightPrimary;
      applyColorScheme($scope.isDarkMode);
    };
    applyColorScheme(darkMediaQuery ? darkMediaQuery.matches : false);
    if (darkMediaQuery) {
      const onSchemeChange = event => {
        $scope.$applyAsync(() => applyColorScheme(event.matches));
      };
      if (typeof darkMediaQuery.addEventListener === 'function') {
        darkMediaQuery.addEventListener('change', onSchemeChange);
      } else if (typeof darkMediaQuery.addListener === 'function') {
        darkMediaQuery.addListener(onSchemeChange);
      }
    }
    // $scope.config.url = $location.protocol() + '://' + $location.host();
    // if($location.protocol() === 'https' && $location.port() !== 443) {
    //   $scope.config.url += (':' + $location.port());
    // }
    // if($location.protocol() === 'http' && $location.port() !== 80) {
    //   $scope.config.url += (':' + $location.port());
    // }
    $scope.config.url = document.location.origin;
    $scope.setId = id => { $scope.id = id; };
    $localStorage.$default({
      admin: {},
      home: {},
      user: {},
    });
    $scope.mainLoading = true;
    $scope.setMainLoading = status => {
      $scope.mainLoading = status;
    };
    document.addEventListener('visibilitychange', () => {
      $scope.$broadcast('visibilitychange', document.visibilityState);
    });
    const isSafari = () => {
      const ua = navigator.userAgent;
      const iOS = !!ua.match(/iPad/i) || !!ua.match(/iPhone/i);
      const webkit = !!ua.match(/WebKit/i);
      const standalone = !!window.navigator.standalone;
      const iOSSafari = iOS && webkit && !ua.match(/CriOS/i);
      return iOSSafari && standalone;
    };
    if(isSafari() && $location.url() === '/' && $localStorage.home.url !== '/home/index') {
      location.href = $localStorage.home.url || '/home/index';
    }
    const setFs = () => {
      const skin = String($scope.config.skin || 'default');
      if(skin.substr(0, 3) === 'fs_' && $state.current.name === 'home.index') {
        $scope.config.fullscreenSkin = true;
      } else {
        $scope.config.fullscreenSkin = false;
      }
    };
    const sanitizeAnalyticsPath = rawPath => {
      if (typeof rawPath !== 'string') {
        return null;
      }
      let clean = rawPath.split('?')[0].split('#')[0].trim();
      if (!clean) {
        return '/';
      }
      if (!clean.startsWith('/')) {
        clean = '/' + clean;
      }
      clean = clean.replace(/\/{2,}/g, '/');
      if (clean.length > 1 && clean.endsWith('/')) {
        clean = clean.slice(0, -1);
      }
      if (clean === '/home/index') {
        return '/';
      }
      if (/^\/home\/password\/reset\/.+/i.test(clean)) {
        return '/home/password/reset/[redacted]';
      }
      if (/^\/home\/mac\/.+/i.test(clean)) {
        return '/home/mac/[redacted]';
      }
      if (clean === '/admin' || clean.startsWith('/admin/') || clean === '/api' || clean.startsWith('/api/')) {
        return null;
      }
      if (!/^\/[a-zA-Z0-9/_.\-[\]]{0,95}$/.test(clean)) {
        return null;
      }
      return clean;
    };
    let lastTrackedPath = '';
    let lastTrackedAt = 0;
    $scope.$on('$stateChangeSuccess', () => {
      $scope.currentState = $state.current.name;
      $localStorage.home.url = $location.url();
      setFs();
      if ($scope.config.analytics && $scope.config.status !== 'admin') {
        const cleanPath = sanitizeAnalyticsPath($location.path());
        const now = Date.now();
        if (cleanPath && (cleanPath !== lastTrackedPath || now - lastTrackedAt > 2000)) {
          lastTrackedPath = cleanPath;
          lastTrackedAt = now;
          if (typeof window.gtag === 'function') {
            window.gtag('event', 'page_view', {
              page_title: document.title,
              page_path: cleanPath,
              page_location: window.location.origin + cleanPath,
            });
          }
          $http.post('/api/home/visit', { path: cleanPath }).catch(() => {});
        }
      }
    });
    $scope.$watch('config.skin', () => {
      setFs();
    });

    const isWechatBrowser = () => /micromessenger/.test(navigator.userAgent.toLowerCase());
    if(!isWechatBrowser() && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/serviceworker.js').then(function() {
        return navigator.serviceWorker.ready;
      }).then(reg => {
        console.log('Service Worker is ready to go!', reg.scope);
      }).catch(function(error) {
        console.log('Service Worker failed to boot', error);
      });
    }
    $scope.chooseLanguage = () => {
      languageDialog.show();
    };
    $translate.use($localStorage.language || $scope.config.language || navigator.language || 'zh-CN');
    $scope.toast = (content, delay = 3000) => {
      $mdToast.show(
        $mdToast.simple()
          .textContent(content)
          .position('top right')
          .hideDelay(delay)
      );
    };
  }
]);
