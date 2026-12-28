import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { generateTest, isIdentityTarget, slug, type CodegenOptions } from './codegen.js';
import { maskValuesInHar, redactHar, sanitizeBundle, scanHar, type ScanFinding } from './mask.js';
import type { Bundle } from './schema.js';
import { SUPPORT_FILE_NAME, SUPPORT_SOURCE } from './support-template.js';

export const DEFAULT_TEST_DIR = 'tests/clickspec';
export const SIZE_CAP_BYTES = 25 * 1024 * 1024;

export interface ProjectSettings {
  baseURL?: string;
  webServer?: { command: string; url: string; reuseExistingServer?: boolean };
  ignoreFields?: string[];
  browsers?: string[];
  devices?: string[];
}

const BROWSER_DEVICE: Record<string, string> = {
  chromium: 'Desktop Chrome',
  firefox: 'Desktop Firefox',
  webkit: 'Desktop Safari'
};

export function configSource(settings: ProjectSettings): string {
  const web = settings.webServer ? `\n  ...(process.env.CLICKSPEC_BASE_URL ? {} : { webServer: ${JSON.stringify(settings.webServer)} }),` : '';
  const browsers = settings.browsers?.length ? settings.browsers : ['chromium'];
  const projects: string[] = [`    { name: 'setup', testMatch: /.*\\.setup\\.ts/ }`];
  for (const b of browsers) {
    const key = b.toLowerCase();
    const device = BROWSER_DEVICE[key] ?? 'Desktop Chrome';
    projects.push(`    { name: ${JSON.stringify(key)}, use: { ...devices[${JSON.stringify(device)}] }, testIgnore: /.*\\.setup\\.ts/, dependencies: ['setup'] }`);
  }
  for (const d of settings.devices ?? []) {
    const name = d.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    projects.push(`    { name: ${JSON.stringify(name)}, use: { ...devices[${JSON.stringify(d)}] }, testIgnore: /.*\\.setup\\.ts/, dependencies: ['setup'] }`);
  }
  return `// Written by clickspec from clickspec.json. Change clickspec.json, then run clickspec generate again.
import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';

export default defineConfig({
  testDir: '.',
  outputDir: process.env.CLICKSPEC_OUTPUT_DIR ?? path.join(process.cwd(), 'test-results', 'clickspec'),
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: process.env.CLICKSPEC_JSON ?? path.join(process.cwd(), '.clickspec', 'last-run.json') }]],
  expect: { toHaveScreenshot: { animations: 'disabled', caret: 'hide', maxDiffPixels: 0 } },
  use: {
    baseURL: process.env.CLICKSPEC_BASE_URL ?? ${JSON.stringify(settings.baseURL ?? 'http://localhost:3000')},
    trace: 'retain-on-failure'
  },
  projects: [
${projects.join(',\n')}
  ],${web}
});
`;
}

export interface WriteOptions extends Omit<CodegenOptions, 'name'> {
  root: string;
  outDir?: string;
  name?: string;
  redact?: boolean;
  upgrade?: boolean;
  settings?: ProjectSettings;
}

export interface WriteResult {
  testFile: string;
  harFile: string;
  supportFile: string;
  configFile: string;
  fixtureFiles: string[];
  warnings: string[];
  findings: ScanFinding[];
  name: string;
}

function within(root: string, target: string): string {
  const resolved = path.resolve(root, target);
  const rel = path.relative(path.resolve(root), resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`Refusing to write outside the project folder: ${target}`);
  return resolved;
}

/** Plan every file a generate run would write, without writing anything. */
export function planProject(bundle: Bundle, options: WriteOptions) {
  const root = path.resolve(options.root);
  const outDir = within(root, options.outDir ?? DEFAULT_TEST_DIR);
  const name = slug(options.name ?? bundle.meta.name);
  let clean = sanitizeBundle(bundle);
  if (clean.meta.setup) {
    // A setup test signs in with TEST_USERNAME, so the recorded user name must not pin the replay.
    const names = clean.steps.filter((st) => st.type === 'fill' && st.value && isIdentityTarget(st.target)).map((st) => st.value!);
    clean = { ...clean, har: maskValuesInHar(clean.har, names) };
  }
  const findings = scanHar(clean.har);
  const har = options.redact ? redactHar(clean.har) : clean.har;
  const gen = generateTest(clean, { ...options, name });
  const warnings = [...gen.warnings];
  if (findings.length && !options.redact) {
    warnings.push(`The network fixture holds ${findings.length} email or token shaped value(s). Run again with --redact to replace them.`);
  }
  const harText = JSON.stringify(har, null, 2);
  if (harText.length > SIZE_CAP_BYTES) warnings.push('The network fixture is over 25 MB. Split the flow into smaller recordings.');
  const supportPath = path.join(outDir, SUPPORT_FILE_NAME);
  let overwriteSupport = options.upgrade === true;
  if (!overwriteSupport && existsSync(supportPath)) {
    const existingSupport = readFileSync(supportPath, 'utf8');
    if (existingSupport.startsWith('// Written by clickspec.') && (!existingSupport.includes('export const cs') || !existingSupport.includes('replayWebSockets'))) {
      overwriteSupport = true;
    }
  }
  const files: { file: string; content: string; overwrite: boolean }[] = [
    { file: path.join(outDir, gen.fileName), content: gen.code, overwrite: true },
    { file: path.join(outDir, 'fixtures', `${name}.har`), content: harText, overwrite: true },
    { file: supportPath, content: SUPPORT_SOURCE, overwrite: overwriteSupport },
  ];
  for (const f of gen.fixtureFiles) {
    files.push({ file: path.join(outDir, 'fixtures', 'files', f), content: `clickspec placeholder for ${f}. Replace it with a real file.\n`, overwrite: false });
  }
  const settingsFile = path.join(outDir, 'clickspec.json');
  let settings: ProjectSettings = {};
  if (existsSync(settingsFile)) settings = JSON.parse(readFileSync(settingsFile, 'utf8')) as ProjectSettings;
  const next: ProjectSettings = { ...settings, ...options.settings };
  if (!next.baseURL) {
    try {
      next.baseURL = new URL(bundle.meta.startUrl).origin;
    } catch {
      // leave unset
    }
  }
  files.push({ file: settingsFile, content: `${JSON.stringify(next, null, 2)}\n`, overwrite: true });
  files.push({ file: path.join(outDir, 'playwright.config.ts'), content: configSource(next), overwrite: true });
  return {
    name,
    outDir,
    files,
    warnings,
    findings,
    testFile: path.join(outDir, gen.fileName),
    harFile: path.join(outDir, 'fixtures', `${name}.har`),
    supportFile: path.join(outDir, SUPPORT_FILE_NAME),
    configFile: path.join(outDir, 'playwright.config.ts'),
    fixtureFiles: gen.fixtureFiles.map((f) => path.join(outDir, 'fixtures', 'files', f))
  };
}

export function writeProject(bundle: Bundle, options: WriteOptions): WriteResult {
  const plan = planProject(bundle, options);
  for (const f of plan.files) {
    if (!f.overwrite && existsSync(f.file)) continue;
    mkdirSync(path.dirname(f.file), { recursive: true });
    writeFileSync(f.file, f.content);
  }
  return {
    name: plan.name,
    testFile: plan.testFile,
    harFile: plan.harFile,
    supportFile: plan.supportFile,
    configFile: plan.configFile,
    fixtureFiles: plan.fixtureFiles,
    warnings: plan.warnings,
    findings: plan.findings
  };
}
