import { build } from 'esbuild';
import type { BuildOptions } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const buildOptions: BuildOptions = {
  // Project root; this file lives in scripts/.
  absWorkingDir: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
  entryPoints: ['src/main.tsx'],
  outfile: 'dist/app.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
};

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await build({ ...buildOptions, minify: true });
}
