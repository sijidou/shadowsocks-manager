const app = angular.module('app');
const window = require('window');
const themePresets = require('../../themePresets');

const config = window.ssmgrConfig || {};
const DARK_ACCENT_HUES = {
  default: 'A200',
  'hue-1': 'A100',
  'hue-2': 'A400',
  'hue-3': 'A700',
};

app.config(['$mdThemingProvider', $mdThemingProvider => {
  themePresets.THEME_PRESETS.forEach(preset => {
    $mdThemingProvider.definePalette(preset.paletteNames.lightPrimary, themePresets.buildLightPalette(preset.lightPrimary));
    $mdThemingProvider.definePalette(preset.paletteNames.lightAccent, themePresets.buildLightPalette(preset.lightAccent));
    $mdThemingProvider.definePalette(preset.paletteNames.darkPrimary, themePresets.buildDarkPalette(preset.darkPrimary, preset.darkToolbar));
    $mdThemingProvider.definePalette(preset.paletteNames.darkAccent, themePresets.buildDarkPalette(preset.darkAccent));

    $mdThemingProvider.theme(preset.themeNames.light).primaryPalette(preset.paletteNames.lightPrimary).accentPalette(preset.paletteNames.lightAccent);
    $mdThemingProvider.theme(preset.themeNames.dark).primaryPalette(preset.paletteNames.darkPrimary).accentPalette(preset.paletteNames.darkAccent, DARK_ACCENT_HUES).dark();
  });

  const initial = themePresets.resolvePreset(config.themePrimary, config.themeAccent);
  $mdThemingProvider.theme('default').primaryPalette(initial.paletteNames.lightPrimary).accentPalette(initial.paletteNames.lightAccent);
  $mdThemingProvider.theme('dark').primaryPalette(initial.paletteNames.darkPrimary).accentPalette(initial.paletteNames.darkAccent, DARK_ACCENT_HUES).dark();

  $mdThemingProvider.registerStyles(`
    html.ssmgr-dark md-toolbar.md-THEME_NAME-theme:not(.md-menu-toolbar):not(.md-accent):not(.md-warn) {
      background-color: '{{primary-800}}';
      color: '{{primary-800-contrast}}';
    }
    html.ssmgr-dark md-toolbar.md-THEME_NAME-theme:not(.md-menu-toolbar):not(.md-accent):not(.md-warn) md-icon {
      color: '{{primary-800-contrast}}';
      fill: '{{primary-800-contrast}}';
    }
  `);

  $mdThemingProvider.generateThemesOnDemand(true);
  $mdThemingProvider.alwaysWatchTheme(true);
}]);

app.run(['$mdTheming', $mdTheming => {
  const initial = themePresets.resolvePreset(config.themePrimary, config.themeAccent);
  $mdTheming.generateTheme('default');
  $mdTheming.generateTheme('dark');
  $mdTheming.generateTheme(initial.themeNames.light);
  $mdTheming.generateTheme(initial.themeNames.dark);
}]);
