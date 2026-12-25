import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

export interface RunOptions {
  root: string;
  configFile: string;
  args?: string[];
  env?: NodeJS.ProcessEnv;
  outputDir?: string;
  jsonFile?: string;
  quiet?: boolean;
}

export interface RunOutput {
  code: number;
  stdout: string;
  stderr: string;
  jsonFile: string;
  outputDir: string;
}

/** A path relative to the project, with forward slashes on every system, for output and reports. */
export function relativePath(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join('/');
}

/** Playwright reads a test file argument as a regular expression, so `\\` in a Windows path must be escaped. */
export function fileFilter(root: string, file: string): string {
  return path.relative(root, file).replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
}

export function resolveFromRoot(root: string, id: string): string | undefined {
  try {
    return createRequire(path.join(path.resolve(root), 'noop.js')).resolve(id);
  } catch {
    return undefined;
  }
}

export function playwrightCli(root: string): string | undefined {
  const pkg = resolveFromRoot(root, '@playwright/test/package.json');
  if (!pkg) return undefined;
  const cli = path.join(path.dirname(pkg), 'cli.js');
  return existsSync(cli) ? cli : undefined;
}

/** Run Playwright's own test runner in the user's project. */
export function runPlaywright(options: RunOptions): Promise<RunOutput> {
  const root = path.resolve(options.root);
  const cli = playwrightCli(root);
  if (!cli) {
    return Promise.reject(new Error('@playwright/test is not installed in this project. Run: npm install -D @playwright/test'));
  }
  const outputDir = options.outputDir ?? path.join(root, 'test-results', 'clickspec');
  const jsonFile = options.jsonFile ?? path.join(root, '.clickspec', 'last-run.json');
  mkdirSync(path.dirname(jsonFile), { recursive: true });
  const args = [cli, 'test', '-c', options.configFile, ...(options.args ?? [])];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: { ...process.env, ...options.env, CLICKSPEC_OUTPUT_DIR: outputDir, CLICKSPEC_JSON: jsonFile, FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString();
      if (!options.quiet) process.stdout.write(d);
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
      if (!options.quiet) process.stderr.write(d);
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr, jsonFile, outputDir }));
  });
}

export function tempDir(prefix: string): string {
  const dir = path.join(os.tmpdir(), `${prefix}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

// The JSON reporter's shape, the parts we read.
interface JsonStep {
  title: string;
  error?: { message?: string };
  steps?: JsonStep[];
}
interface JsonAttachment {
  name: string;
  contentType: string;
  path?: string;
}
interface JsonResult {
  status: string;
  error?: { message?: string; stack?: string };
  errors?: { message?: string }[];
  steps?: JsonStep[];
  attachments?: JsonAttachment[];
  duration?: number;
}
interface JsonTest {
  projectName: string;
  results: JsonResult[];
  annotations?: { type: string; description?: string }[];
  status?: string;
}
interface JsonSpec {
  title: string;
  file: string;
  line?: number;
  tests: JsonTest[];
}
interface JsonSuite {
  title: string;
  file?: string;
  specs?: JsonSpec[];
  suites?: JsonSuite[];
}
interface JsonReport {
  suites?: JsonSuite[];
  errors?: { message?: string }[];
  config?: { rootDir?: string };
}

export interface TestOutcome {
  title: string;
  file: string;
  project: string;
  status: 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted' | 'flaky';
  runs: number;
  failedRuns: number;
  failingStep?: string;
  error?: string;
  screenshotMismatch: boolean;
  images: { name: string; path: string; kind: 'expected' | 'actual' | 'diff' }[];
  unmatchedRequests: string[];
}

const ANSI = /\u001b\[[0-9;]*m/g;

export function stripAnsi(s: string): string {
  return s.replace(ANSI, '');
}

function firstFailingStep(steps: JsonStep[] | undefined): string | undefined {
  for (const s of steps ?? []) {
    if (s.error) {
      const inner = firstFailingStep(s.steps);
      if (/^\d+\./.test(s.title)) return s.title;
      return inner ?? s.title;
    }
  }
  return undefined;
}

export function readReport(jsonFile: string, rootDir?: string): { tests: TestOutcome[]; errors: string[] } {
  if (!existsSync(jsonFile)) return { tests: [], errors: [`No test report found at ${jsonFile}. Run the tests first.`] };
  const report = JSON.parse(readFileSync(jsonFile, 'utf8')) as JsonReport;
  const base = report.config?.rootDir ?? rootDir ?? '';
  const tests: TestOutcome[] = [];
  const visit = (suite: JsonSuite) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests) {
        const failed = t.results.filter((r) => r.status !== 'passed' && r.status !== 'skipped');
        const last = failed[failed.length - 1] ?? t.results[t.results.length - 1];
        const errText = stripAnsi(last?.error?.message ?? last?.errors?.[0]?.message ?? '');
        const images: TestOutcome['images'] = [];
        for (const a of last?.attachments ?? []) {
          if (!a.path || a.contentType !== 'image/png') continue;
          const kind = a.name.endsWith('-diff.png') ? 'diff' : a.name.endsWith('-expected.png') ? 'expected' : a.name.endsWith('-actual.png') ? 'actual' : undefined;
          if (kind) images.push({ name: a.name, path: a.path, kind });
        }
        const unmatched = new Set<string>();
        for (const a of t.annotations ?? []) if (a.type === 'clickspec-unmatched' && a.description) a.description.split(', ').forEach((u) => unmatched.add(u));
        const m = /Request not in the recording: (.+?)\. Record/.exec(errText);
        if (m?.[1]) m[1].split(', ').forEach((u) => unmatched.add(u));
        let status: TestOutcome['status'];
        if (failed.length === 0) status = t.results.every((r) => r.status === 'skipped') ? 'skipped' : 'passed';
        else if (failed.length < t.results.length) status = 'flaky';
        else status = (last?.status as TestOutcome['status']) ?? 'failed';
        const outcome: TestOutcome = {
          title: spec.title,
          file: relativePath(process.cwd(), path.resolve(base, spec.file)),
          project: t.projectName,
          status,
          runs: t.results.length,
          failedRuns: failed.length,
          screenshotMismatch: /toHaveScreenshot|Screenshot comparison failed|screenshot/i.test(errText) && images.some((i) => i.kind === 'actual'),
          images,
          unmatchedRequests: [...unmatched]
        };
        const failingStep = failed.length ? firstFailingStep(last?.steps) : undefined;
        if (failingStep) outcome.failingStep = failingStep;
        if (errText) outcome.error = errText.split('\n').slice(0, 30).join('\n');
        tests.push(outcome);
      }
    }
    for (const s of suite.suites ?? []) visit(s);
  };
  for (const s of report.suites ?? []) visit(s);
  return { tests, errors: (report.errors ?? []).map((e) => stripAnsi(e.message ?? '')) };
}
