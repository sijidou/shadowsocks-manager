const fs = require('fs');
const path = require('path');
const gulp = require('gulp');
const webpack = require('webpack');
const CleanCSS = require('clean-css');

const LIB_FILES = [
  'plugins/webgui/libs/jquery.min.js',
  'plugins/webgui/libs/angular.min.js',
  'plugins/webgui/libs/angular-inview.js',
  'plugins/webgui/libs/angular-animate.min.js',
  'plugins/webgui/libs/angular-aria.min.js',
  'plugins/webgui/libs/angular-messages.min.js',
  'plugins/webgui/libs/angular-material.min.js',
  'plugins/webgui/libs/angular-ui-router.min.js',
  'plugins/webgui/libs/angular-translate.min.js',
  'plugins/webgui/libs/qrcode.min.js',
  'plugins/webgui/libs/angular-qr.min.js',
  'plugins/webgui/libs/clipboard.min.js',
  'plugins/webgui/libs/ngclipboard.min.js',
  'plugins/webgui/libs/ngStorage.min.js',
  'plugins/webgui/libs/Chart.min.js',
  'plugins/webgui/libs/angular-chart.min.js',
  'plugins/webgui/libs/moment.min.js',
  'plugins/webgui/libs/angular-moment.min.js',
  'plugins/webgui/libs/angular-websocket.min.js',
  'plugins/webgui/libs/marked.min.js',
  'plugins/webgui/libs/angular-marked.min.js',
];

const collectCssFiles = async (dir, rootDir = dir) => {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await collectCssFiles(fullPath, rootDir));
    } else if (entry.isFile() && entry.name.endsWith('.css')) {
      files.push(fullPath);
    }
  }
  files.sort((a, b) => {
    const relA = path.relative(rootDir, a);
    const relB = path.relative(rootDir, b);
    if (relA < relB) return -1;
    if (relA > relB) return 1;
    return 0;
  });
  return files;
};

gulp.task('clean', async () => {
  await Promise.all([
    'plugins/webgui/libs/bundle.js',
    'plugins/webgui/libs/lib.js',
    'plugins/webgui/libs/style.css',
  ].map(file => fs.promises.rm(path.resolve(__dirname, file), { force: true })));
});

gulp.task('webguiLib', async () => {
  const buffers = await Promise.all(
    LIB_FILES.map(file => fs.promises.readFile(path.resolve(__dirname, file)))
  );
  const parts = [];
  for (let i = 0; i < buffers.length; i += 1) {
    if (i > 0) parts.push(Buffer.from('\n'));
    parts.push(buffers[i]);
  }
  await fs.promises.writeFile(
    path.resolve(__dirname, 'plugins/webgui/libs/lib.js'),
    Buffer.concat(parts)
  );
});

gulp.task('webguiBuild', () => {
  const compiler = webpack({
    entry: path.resolve(__dirname, 'plugins/webgui/public/app.js'),
    output: {
      path: path.resolve(__dirname, 'plugins/webgui/libs'),
      filename: 'bundle.js',
    },
    externals: {
      window: 'window',
    },
    module: {
      rules: [{
        test: /\.js$/,
        exclude: /node_modules/,
        use: [{
          loader: 'babel-loader',
          options: {
            presets: [
              [
                '@babel/preset-env', {
                  targets: {
                    browsers: [
                      'last 3 versions',
                    ],
                  },
                },
              ],
            ],
          },
        }],
      }],
    },
    optimization: {
      minimize: true,
    },
    mode: 'production',
    performance: { hints: false },
  });

  return new Promise((resolve, reject) => {
    compiler.run((err, stats) => {
      compiler.close(closeErr => {
        if (err) {
          return reject(err);
        }
        if (closeErr) {
          return reject(closeErr);
        }
        if (stats) {
          console.log(stats.toString({
            chunks: false,
            colors: process.stdout.isTTY,
            modules: false,
          }));
          if (stats.hasErrors()) {
            return reject(new Error(stats.toString({ all: false, errors: true })));
          }
        }
        resolve();
      });
    });
  });
});

gulp.task('webguiCss', async () => {
  const stylesDir = path.resolve(__dirname, 'plugins/webgui/public/styles');
  const cssFiles = await collectCssFiles(stylesDir);
  const minified = await Promise.all(cssFiles.map(async filePath => {
    const styles = await fs.promises.readFile(filePath, 'utf8');
    const result = new CleanCSS({
      compatibility: '*',
      rebaseTo: path.dirname(filePath),
    }).minify({
      [filePath]: { styles },
    });
    if (result.errors && result.errors.length > 0) {
      throw new Error(result.errors.join('\n'));
    }
    return result.styles;
  }));
  await fs.promises.writeFile(
    path.resolve(__dirname, 'plugins/webgui/libs/style.css'),
    minified.join('\n'),
    'utf8'
  );
});

gulp.task('default', gulp.series('clean', gulp.parallel('webguiBuild', 'webguiLib', 'webguiCss')));
