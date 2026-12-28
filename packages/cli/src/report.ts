import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_TEST_DIR, readBugReport, writeProject, type ProjectSettings } from 'clickspec-generator';
import { insideRoot, projectRoot } from './commands.js';
import { fileFilter, playwrightCli, readReport, relativePath, runPlaywright, tempDir } from './playwright.js';

export interface FromReportOptions {
  root: string;
  report: string;
  name?: string;
  outDir?: string;
  baseURL?: string;
  fixCheck?: boolean;
  quiet?: boolean;
}

export interface FromReportResult {
  name: string;
  testFile: string;
  harFile: string;
  steps: number;
  skippedSteps: string[];
  unsupportedFacts: string[];
  warnings: string[];
  fixme: boolean;
  fixmeReason?: string;
  beforeFix?: {
    status: 'failed' | 'passed-unknown' | 'skipped';
    failingStep?: string;
    cause?: string;
  };
}

export async function fromReport(options: FromReportOptions): Promise<FromReportResult> {
  const root = projectRoot(options.root);
  const reportPath = insideRoot(root, options.report);
  const raw = readFileSync(reportPath);
  const loaded = readBugReport(new Uint8Array(raw), options.baseURL);

  const hasSafeAssertion =
    loaded.evidence.consoleErrors.length > 0 ||
    loaded.evidence.failedRequests.length > 0 ||
    loaded.evidence.graphqlErrors.length > 0;
  let fixmeReason = hasSafeAssertion
    ? undefined
    : 'Report had no safe bug assertion (console error, failed request, or GraphQL error). Review before removing test.fixme.';

  const settings: ProjectSettings = {};
  if (options.baseURL) settings.baseURL = options.baseURL;
  const outDir = path.relative(root, insideRoot(root, options.outDir ?? DEFAULT_TEST_DIR));

  // Failed requests and GraphQL error endpoints must reach the live app server rather than replaying the recorded error from HAR.
  const passthroughPaths = new Set<string>();
  for (const fr of loaded.evidence.failedRequests) {
    try {
      passthroughPaths.add(new URL(fr.url).pathname);
    } catch {
      passthroughPaths.add(fr.url);
    }
  }
  for (const gq of loaded.evidence.graphqlErrors) {
    try {
      passthroughPaths.add(new URL(gq.url).pathname);
    } catch {
      passthroughPaths.add(gq.url);
    }
  }

  const written = writeProject(loaded.bundle, {
    root,
    outDir,
    ...(options.name ? { name: options.name } : {}),
    ...(passthroughPaths.size ? { passthrough: [...passthroughPaths] } : {}),
    bugEvidence: loaded.evidence,
    ...(fixmeReason ? { fixmeReason } : {}),
    finalScreenshot: false,
    settings
  });

  const warnings = [...new Set([...loaded.warnings, ...written.warnings])];
  const result: FromReportResult = {
    name: written.name,
    testFile: written.testFile,
    harFile: written.harFile,
    steps: loaded.bundle.steps.length,
    skippedSteps: [],
    unsupportedFacts: loaded.evidence.unsupportedFacts,
    warnings,
    fixme: !!fixmeReason,
    ...(fixmeReason ? { fixmeReason } : {})
  };

  if (options.fixCheck) {
    if (!playwrightCli(root)) {
      warnings.push('Skipped --fix-check because @playwright/test is not installed here.');
      result.beforeFix = { status: 'skipped' };
      return result;
    }
    const tmpJson = path.join(tempDir('clickspec-fix-check'), 'report.json');
    const filter = fileFilter(root, written.testFile);
    const run = await runPlaywright({
      root,
      configFile: written.configFile,
      args: [filter, '--update-snapshots=none', '--project=chromium'],
      jsonFile: tmpJson,
      quiet: options.quiet ?? false,
      env: { CLICKSPEC_LIVE: '1' }
    });
    const parsed = readReport(tmpJson, root);
    const testOutcome = parsed.tests[0];
    if (run.code !== 0 || (testOutcome && testOutcome.status !== 'passed' && testOutcome.status !== 'skipped')) {
      result.beforeFix = {
        status: 'failed',
        ...(testOutcome?.failingStep ? { failingStep: testOutcome.failingStep } : {}),
        ...(testOutcome?.error ? { cause: testOutcome.error.split('\n')[0] } : {})
      };
    } else if (testOutcome && testOutcome.status === 'passed') {
      const reason = 'Bug may already be fixed or the report did not capture the cause; fix-check passed on the first run.';
      fixmeReason = reason;
      result.fixme = true;
      result.fixmeReason = reason;
      result.beforeFix = { status: 'passed-unknown', cause: reason };
      // Mark the generated test with test.fixme so it never looks like a proven regression test.
      if (existsSync(written.testFile)) {
        const src = readFileSync(written.testFile, 'utf8');
        if (!src.includes('test.fixme(')) {
          const updated = src.replace(/(test\([^)]+, async \(\{[^}]+\}\) => \{\n)/, `$1  test.fixme(true, ${JSON.stringify(reason)});\n`);
          writeFileSync(written.testFile, updated);
        }
      }
      warnings.push(reason);
    } else {
      result.beforeFix = { status: 'skipped' };
    }
  }

  return result;
}
export { relativePath };
