import { build } from 'esbuild';
import type { BuildOptions, Plugin } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'sass';

// Project root; this file lives in scripts/.
const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Compiles imported .scss files into the CSS bundle (dist/app.css).
const sassPlugin: Plugin = {
  name: 'sass',
  setup: (pluginBuild) => {
    pluginBuild.onLoad({ filter: /\.scss$/ }, ({ path }) => {
      const result = compile(path, {
        // ponytail: pnpm keeps Carbon's own dependencies (@carbon/styles) out of
        // packages/web/node_modules, so Sass also searches pnpm's hoisted store.
        loadPaths: [
          resolve(webRoot, 'node_modules'),
          resolve(webRoot, '../../node_modules/.pnpm/node_modules'),
        ],
        quietDeps: true,
      });
      return {
        contents: result.css,
        loader: 'css',
        watchFiles: result.loadedUrls
          .filter((url) => url.protocol === 'file:')
          .map((url) => fileURLToPath(url)),
      };
    });
  },
};

export const buildOptions: BuildOptions = {
  absWorkingDir: webRoot,
  entryPoints: ['src/main.tsx'],
  outfile: 'dist/app.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
  plugins: [sassPlugin],
  // Fonts are served by the server from @ibm/plex-sans-kr, not bundled.
  external: ['/fonts/*'],
};

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await build({ ...buildOptions, minify: true });
}
