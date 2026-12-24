// Refreshes the vendored shared capture packages from a reportthebug checkout.
// Usage: node scripts/sync-capture-core.mjs [path to reportthebug]   (default: ../reportthebug)
// Once reportthebug-capture-core and reportthebug-bundle-schema are on npm, depend on them
// by version instead, and delete vendor/ and this script.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.resolve(process.argv[2] ?? path.join(root, '..', 'reportthebug'));
const packs = path.join(source, 'dist-packs');
rmSync(packs, { recursive: true, force: true });
execFileSync('pnpm', ['install', '--frozen-lockfile'], { cwd: source, stdio: 'inherit' });
execFileSync('pnpm', ['pack:shared'], { cwd: source, stdio: 'inherit' });
const vendor = path.join(root, 'vendor');
mkdirSync(vendor, { recursive: true });
for (const f of readdirSync(vendor)) if (f.endsWith('.tgz')) rmSync(path.join(vendor, f));
for (const f of readdirSync(packs)) if (f.endsWith('.tgz')) copyFileSync(path.join(packs, f), path.join(vendor, f));
const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim();
console.log(`vendored the shared capture packages from reportthebug ${commit}`);
console.log('Run pnpm install next. If the version changed, update the file: paths in package.json files.');
