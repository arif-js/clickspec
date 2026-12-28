import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DEFAULT_TEST_DIR, hashZip, notesPathFor, readBundle, recordingNotesSchema, validateNotes, writeProject, type ProjectSettings, type RecordingNotes, type ScanFinding } from 'clickspec-generator';
import { fileFilter, playwrightCli, readReport, relativePath, resolveFromRoot, runPlaywright, tempDir, type TestOutcome } from './playwright.js';

/** The project folder with links followed, so it compares equal to the paths insideRoot returns. */
export function projectRoot(root: string): string {
  const abs = path.resolve(root);
  return existsSync(abs) ? realpathSync(abs) : abs;
}

/** Resolve a path given by a user or an agent, and refuse anything outside the project folder. */
export function insideRoot(root: string, target: string): string {
  const base = realpathSync(path.resolve(root));
  const resolved = path.resolve(base, target);
  let real = resolved;
  try {
    real = realpathSync(resolved);
  } catch {
    let dir = path.dirname(resolved);
    while (!existsSync(dir) && dir !== path.dirname(dir)) dir = path.dirname(dir);
    real = path.join(realpathSync(dir), path.relative(dir, resolved));
  }
  const rel = path.relative(base, real);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return real;
  throw new Error(`Path is outside the project folder: ${target}`);
}

export interface GenerateOptions {
  root: string;
  recording: string;
  name?: string;
  outDir?: string;
  ignoreFields?: string[];
  passthrough?: string[];
  auth?: string;
  redact?: boolean;
  setup?: boolean;
  upgrade?: boolean;
  baseURL?: string;
  webServer?: string;
  browsers?: string[];
  devices?: string[];
  /** How many runs in a row must pass before the test is kept. 0 skips the check. */
  flakeRuns?: number;
  keepFlaky?: boolean;
  quiet?: boolean;
}

export interface GenerateResult {
  name: string;
  testFile: string;
  harFile: string;
  baselines: string[];
  warnings: string[];
  findings: ScanFinding[];
  flakeCheck?: { runs: number; passed: number; flakySteps: string[]; kept: boolean };
}

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p));
    else out.push(p);
  }
  return out;
}

function baselineDir(testFile: string): string {
  return `${testFile}-snapshots`;
}

export async function generate(options: GenerateOptions): Promise<GenerateResult> {
  const root = projectRoot(options.root);
  const recording = insideRoot(root, options.recording);
  const zipBytes = new Uint8Array(readFileSync(recording));
  const bundle = readBundle(zipBytes);
  const sidecarWarnings: string[] = [];
  let notes: RecordingNotes | undefined;
  const nPath = notesPathFor(recording);
  if (existsSync(nPath)) {
    try {
      const parsed = recordingNotesSchema.parse(JSON.parse(readFileSync(nPath, 'utf8')));
      const checked = validateNotes(parsed, bundle, hashZip(zipBytes));
      sidecarWarnings.push(...checked.warnings);
      if (!checked.valid) sidecarWarnings.push(...checked.errors.map((e) => `Ignored invalid note: ${e}`));
      else notes = checked.appliedNotes;
    } catch (e) {
      sidecarWarnings.push(`Ignored unreadable notes file: ${(e as Error).message}`);
    }
  }
  if (options.setup) bundle.meta.setup = true;
  const settings: ProjectSettings = {};
  if (options.baseURL) settings.baseURL = options.baseURL;
  if (options.webServer) settings.webServer = { command: options.webServer, url: options.baseURL ?? new URL(bundle.meta.startUrl).origin, reuseExistingServer: true };
  if (options.browsers?.length) settings.browsers = options.browsers;
  if (options.devices?.length) settings.devices = options.devices;
  const outDir = path.relative(root, insideRoot(root, options.outDir ?? DEFAULT_TEST_DIR));
  const written = writeProject(bundle, {
    root,
    outDir,
    ...(options.name ? { name: options.name } : {}),
    ...(options.ignoreFields ? { ignoreFields: options.ignoreFields } : {}),
    ...(options.passthrough ? { passthrough: options.passthrough } : {}),
    ...(options.auth ? { auth: options.auth } : {}),
    ...(notes ? { notes } : {}),
    redact: options.redact ?? false,
    ...(options.upgrade ? { upgrade: true } : {}),
    settings
  });
  const result: GenerateResult = {
    name: written.name,
    testFile: written.testFile,
    harFile: written.harFile,
    baselines: [],
    warnings: [...sidecarWarnings, ...written.warnings],
    findings: written.findings
  };
  const runs = options.flakeRuns ?? 10;
  if (runs > 0 && !bundle.meta.setup) {
    if (!playwrightCli(root)) {
      result.warnings.push('Skipped the 10 run check because @playwright/test is not installed here.');
      return result;
    }
    const filter = fileFilter(root, written.testFile);
    const quiet = options.quiet ?? false;
    await runPlaywright({ root, configFile: written.configFile, args: [filter, '--update-snapshots=all', '--project=chromium'], quiet });
    const tmpJson = path.join(tempDir('clickspec-flake'), 'report.json');
    const run = await runPlaywright({
      root,
      configFile: written.configFile,
      args: [filter, `--repeat-each=${runs}`, '--update-snapshots=none', '--project=chromium'],
      jsonFile: tmpJson,
      quiet
    });
    const report = readReport(tmpJson, root);
    const own = report.tests.filter((t) => path.resolve(root, t.file) === written.testFile || t.file.endsWith(path.basename(written.testFile)));
    const passed = own.filter((t) => t.status === 'passed').length;
    const flakySteps = [...new Set(own.filter((t) => t.status !== 'passed').map((t) => t.failingStep ?? t.error?.split('\n')[0] ?? 'unknown step'))];
    const ok = run.code === 0 && passed === runs;
    const kept = ok || options.keepFlaky === true;
    result.flakeCheck = { runs, passed, flakySteps, kept };
    if (!kept) {
      rmSync(written.testFile, { force: true });
      rmSync(written.harFile, { force: true });
      rmSync(baselineDir(written.testFile), { recursive: true, force: true });
    }
  }
  result.baselines = listFiles(baselineDir(written.testFile));
  return result;
}

export interface RunTestsOptions {
  root: string;
  testDir?: string;
  grep?: string;
  files?: string[];
  updateSnapshots?: 'none' | 'changed' | 'missing' | 'all';
  jsonFile?: string;
  outputDir?: string;
  repeatEach?: number;
  env?: NodeJS.ProcessEnv;
  quiet?: boolean;
}

export interface RunTestsResult {
  ok: boolean;
  passed: number;
  failed: number;
  tests: TestOutcome[];
  errors: string[];
  jsonFile: string;
  output: string;
}

export function configFor(root: string, testDir = DEFAULT_TEST_DIR): string {
  const file = insideRoot(root, path.join(testDir, 'playwright.config.ts'));
  if (!existsSync(file)) throw new Error(`No clickspec tests found: ${path.relative(root, file)} is missing. Run clickspec generate first.`);
  return file;
}

export async function runTests(options: RunTestsOptions): Promise<RunTestsResult> {
  const root = projectRoot(options.root);
  const configFile = configFor(root, options.testDir);
  const args: string[] = [];
  for (const f of options.files ?? []) args.push(fileFilter(root, insideRoot(root, f)));
  if (options.grep) args.push('--grep', options.grep);
  args.push(`--update-snapshots=${options.updateSnapshots ?? 'none'}`);
  if (options.repeatEach) args.push(`--repeat-each=${options.repeatEach}`);
  const run = await runPlaywright({
    root,
    configFile,
    args,
    quiet: options.quiet ?? false,
    ...(options.env ? { env: options.env } : {}),
    ...(options.jsonFile ? { jsonFile: options.jsonFile } : {}),
    ...(options.outputDir ? { outputDir: options.outputDir } : {})
  });
  const report = readReport(run.jsonFile, root);
  const tests = report.tests.filter((t) => t.status !== 'skipped');
  const failed = tests.filter((t) => t.status !== 'passed').length;
  return {
    ok: run.code === 0 && failed === 0,
    passed: tests.length - failed,
    failed,
    tests,
    errors: report.errors,
    jsonFile: run.jsonFile,
    output: run.stdout + run.stderr
  };
}

/** Accept new screenshots, only for tests whose screen changed. */
export async function update(options: RunTestsOptions): Promise<RunTestsResult & { updated: string[] }> {
  const root = projectRoot(options.root);
  const dir = insideRoot(root, options.testDir ?? DEFAULT_TEST_DIR);
  const before = new Map(listFiles(dir).filter((f) => f.endsWith('.png')).map((f) => [f, statSync(f).mtimeMs]));
  const result = await runTests({ ...options, updateSnapshots: 'changed' });
  const updated = listFiles(dir).filter((f) => f.endsWith('.png') && before.get(f) !== statSync(f).mtimeMs);
  return { ...result, updated: updated.map((f) => relativePath(root, f)) };
}

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
  fix?: string;
}

export async function doctor(root: string, testDir = DEFAULT_TEST_DIR): Promise<{ ok: boolean; checks: DoctorCheck[] }> {
  const checks: DoctorCheck[] = [];
  const major = Number(process.versions.node.split('.')[0]);
  checks.push({ name: 'Node.js', ok: major >= 20, detail: `version ${process.versions.node}`, ...(major >= 20 ? {} : { fix: 'Install Node.js 20 or newer.' }) });
  const pwPkg = resolveFromRoot(root, '@playwright/test/package.json');
  if (!pwPkg) {
    checks.push({ name: 'Playwright', ok: false, detail: '@playwright/test is not installed', fix: 'npm install -D @playwright/test' });
  } else {
    const version = (JSON.parse(readFileSync(pwPkg, 'utf8')) as { version: string }).version;
    checks.push({ name: 'Playwright', ok: true, detail: `@playwright/test ${version}` });
    let core: Record<string, { executablePath(): string }> | undefined;
    try {
      const req = createRequire(pwPkg);
      core = req('playwright-core') as Record<string, { executablePath(): string }>;
    } catch (e) {
      checks.push({ name: 'Chromium browser', ok: false, detail: `could not ask Playwright where Chromium is: ${(e as Error).message}`, fix: 'npx playwright install chromium' });
    }
    const settingsFile = path.join(path.resolve(root, testDir), 'clickspec.json');
    let browsers = ['chromium'];
    if (existsSync(settingsFile)) {
      try {
        const s = JSON.parse(readFileSync(settingsFile, 'utf8')) as { browsers?: string[] };
        if (s.browsers?.length) browsers = s.browsers.map((b) => b.toLowerCase());
      } catch {
        // default to chromium
      }
    }
    if (core) {
      for (const b of browsers) {
        const launcher = core[b];
        const label = `${b[0]!.toUpperCase()}${b.slice(1)} browser`;
        if (!launcher) {
          checks.push({ name: label, ok: false, detail: `unknown Playwright browser "${b}"`, fix: `Check browsers in clickspec.json.` });
          continue;
        }
        const exe = launcher.executablePath();
        const ok = existsSync(exe);
        checks.push({
          name: label,
          ok,
          detail: ok ? exe : `missing, Playwright expects it at ${exe}`,
          ...(ok ? {} : { fix: `npx playwright install --with-deps ${b}` })
        });
      }
    }
  }
  const dir = path.resolve(root, testDir);
  const config = path.join(dir, 'playwright.config.ts');
  checks.push({
    name: 'Tests',
    ok: existsSync(config),
    detail: existsSync(config) ? path.relative(root, dir) : `no ${path.relative(root, config)} yet`,
    ...(existsSync(config) ? {} : { fix: 'clickspec generate <recording.zip>' })
  });
  const needed = new Set<string>();
  for (const f of listFiles(dir).filter((f) => f.endsWith('.ts'))) {
    for (const m of readFileSync(f, 'utf8').matchAll(/secret\('([A-Z0-9_]+)'\)/g)) if (m[1]) needed.add(m[1]);
  }
  const missingEnv = [...needed].filter((n) => !process.env[n]);
  if (needed.size) {
    checks.push({
      name: 'Secret environment variables',
      ok: missingEnv.length === 0,
      detail: missingEnv.length ? `not set: ${missingEnv.join(', ')}` : `all set: ${[...needed].join(', ')}`,
      ...(missingEnv.length ? { fix: `Set ${missingEnv.join(', ')} in your shell or as CI secrets.` } : {})
    });
  }
  return { ok: checks.every((c) => c.ok), checks };
}

export interface RecordingInfo {
  file: string;
  name: string;
  recordedAt: string;
  startUrl: string;
  steps: number;
  requests: number;
  error?: string;
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'test-results', 'playwright-report', '.next']);

export function listRecordings(root: string): RecordingInfo[] {
  const base = projectRoot(root);
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(path.join(dir, e.name), depth + 1);
      } else if (e.name.endsWith('.clickspec.zip') || (e.name.endsWith('.zip') && path.basename(dir) === 'recordings')) {
        found.push(path.join(dir, e.name));
      }
    }
  };
  walk(base, 0);
  return found.sort().map((file) => {
    const rel = relativePath(base, file);
    try {
      const b = readBundle(new Uint8Array(readFileSync(file)));
      return {
        file: rel,
        name: b.meta.name,
        recordedAt: new Date(b.meta.recordedAt).toISOString(),
        startUrl: b.meta.startUrl,
        steps: b.steps.length,
        requests: b.har.log.entries.length
      };
    } catch (e) {
      return { file: rel, name: path.basename(file), recordedAt: '', startUrl: '', steps: 0, requests: 0, error: (e as Error).message };
    }
  });
}
