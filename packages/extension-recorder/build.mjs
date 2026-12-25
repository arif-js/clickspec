import { build as esbuild } from 'esbuild';
import { build as vite } from 'vite';
import react from '@vitejs/plugin-react';
import { copyFileSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const testBuild = process.argv.includes('--test');
const out = path.join(here, testBuild ? 'dist-test' : 'dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const name of ['background', 'content', 'page']) {
  await esbuild({
    entryPoints: [path.join(here, 'src', `${name}.ts`)],
    outfile: path.join(out, `${name}.js`),
    bundle: true,
    format: name === 'background' ? 'esm' : 'iife',
    target: 'chrome120',
    minify: true,
    legalComments: 'none'
  });
}

await vite({
  root: path.join(here, 'src', 'popup'),
  base: './',
  logLevel: 'warn',
  plugins: [react()],
  css: { postcss: path.join(here, 'postcss.config.cjs') },
  build: { outDir: path.join(out, 'popup'), emptyOutDir: true, target: 'chrome120' }
});

const icons = {};
mkdirSync(path.join(out, 'icons'), { recursive: true });
for (const size of [16, 32, 48, 128]) {
  icons[size] = `icons/icon-${size}.png`;
  copyFileSync(path.join(here, icons[size]), path.join(out, icons[size]));
}

const pkg = JSON.parse(readFileSync(path.join(here, 'package.json'), 'utf8'));
const manifest = {
  manifest_version: 3,
  name: 'clickspec recorder',
  description: 'Record a flow once and turn it into a Playwright test. Everything stays on your computer.',
  version: pkg.version,
  icons,
  action: { default_popup: 'popup/index.html', default_title: 'clickspec', default_icon: icons },
  background: { service_worker: 'background.js', type: 'module' },
  permissions: ['activeTab', 'scripting', 'storage', 'unlimitedStorage', 'downloads', 'tabs', 'webNavigation'],
  optional_host_permissions: ['http://*/*', 'https://*/*'],
  minimum_chrome_version: '120'
};
if (testBuild) manifest.host_permissions = ['<all_urls>'];
writeFileSync(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`built ${path.relative(process.cwd(), out)}`);
