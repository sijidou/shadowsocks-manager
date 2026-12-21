const app = angular.module('app');
const window = require('window');

const config = window.ssmgrConfig;
app.config(['$mdThemingProvider', $mdThemingProvider => {
  const checkColor = color => {
    const colors = [
      'red',
      'pink',
      'purple',
      'deep-purple',
      'indigo',
      'blue',
      'light-blue',
      'cyan',
      'teal',
      'green',
      'light-green',
      'lime',
      'yellow',
      'amber',
      'orange',
      'deep-orange',
      'brown',
      'grey',
      'blue-grey',
    ];
    return colors.indexOf(color) >= 0;
  };
  const primary = checkColor(config.themePrimary) ? config.themePrimary : 'indigo';
  const accent = checkColor(config.themeAccent) ? config.themeAccent : 'pink';
  $mdThemingProvider.theme('default').primaryPalette(primary).accentPalette(accent);
  $mdThemingProvider.theme('dark').primaryPalette(primary).accentPalette(accent).dark();
  $mdThemingProvider.alwaysWatchTheme(true);
}]);
