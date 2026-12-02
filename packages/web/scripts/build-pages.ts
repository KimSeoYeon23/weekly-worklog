import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(webRoot, 'pages-dist');

const headersContent = `/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self' http://127.0.0.1:* http://localhost:*; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
`;

const buildPages = async () => {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(resolve(outDir, 'fonts'), { recursive: true });

  await Promise.all([
    copyFile(resolve(webRoot, 'public/index.html'), resolve(outDir, 'index.html')),
    copyFile(resolve(webRoot, 'public/favicon.svg'), resolve(outDir, 'favicon.svg')),
    copyFile(resolve(webRoot, 'dist/app.js'), resolve(outDir, 'app.js')),
    copyFile(resolve(webRoot, 'dist/app.css'), resolve(outDir, 'app.css')),
    copyFile(
      resolve(
        webRoot,
        'node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2',
      ),
      resolve(outDir, 'fonts/PretendardVariable.woff2'),
    ),
    writeFile(resolve(outDir, '_headers'), headersContent, 'utf8'),
  ]);

  console.log(`Cloudflare Pages static output ready: ${outDir}`);
};

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await buildPages();
}
