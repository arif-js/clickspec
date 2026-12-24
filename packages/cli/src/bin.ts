import { parseArgs } from 'node:util';
import path from 'node:path';
import { doctor, generate, listRecordings, runTests, update } from './commands.js';

const HELP = `clickspec: record a flow once, get a Playwright test

Usage:
  clickspec generate <recording.zip> [--name <name>] [--out tests/clickspec] [--ignore-field <name>]...
                     [--passthrough <url part>]... [--auth <setup name>] [--setup] [--redact]
                     [--base-url <url>] [--web-server "<command>"] [--flake-runs 10] [--keep-flaky]
  clickspec run [--grep <text>] [--out tests/clickspec]
  clickspec update [--grep <text>] [--out tests/clickspec]
  clickspec doctor [--out tests/clickspec]
  clickspec list

Every command works in the current folder. Nothing is uploaded anywhere.
`;

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const command = argv[0];
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(HELP);
    return 0;
  }
  const { values, positionals } = parseArgs({
    args: argv.slice(1),
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      name: { type: 'string' },
      out: { type: 'string' },
      'ignore-field': { type: 'string', multiple: true },
      passthrough: { type: 'string', multiple: true },
      auth: { type: 'string' },
      setup: { type: 'boolean' },
      redact: { type: 'boolean' },
      'base-url': { type: 'string' },
      'web-server': { type: 'string' },
      'flake-runs': { type: 'string' },
      'keep-flaky': { type: 'boolean' },
      grep: { type: 'string' },
      json: { type: 'boolean' }
    }
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const root = process.cwd();
  const outDir = values.out;
  switch (command) {
    case 'generate': {
      const recording = positionals[0];
      if (!recording) throw new Error('Give the recording file: clickspec generate <recording.zip>');
      const result = await generate({
        root,
        recording,
        ...(values.name ? { name: values.name } : {}),
        ...(outDir ? { outDir } : {}),
        ...(values['ignore-field'] ? { ignoreFields: values['ignore-field'] } : {}),
        ...(values.passthrough ? { passthrough: values.passthrough } : {}),
        ...(values.auth ? { auth: values.auth } : {}),
        ...(values['base-url'] ? { baseURL: values['base-url'] } : {}),
        ...(values['web-server'] ? { webServer: values['web-server'] } : {}),
        redact: values.redact ?? false,
        setup: values.setup ?? false,
        flakeRuns: values['flake-runs'] !== undefined ? Number(values['flake-runs']) : 10,
        keepFlaky: values['keep-flaky'] ?? false
      });
      if (values.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      } else {
        for (const w of result.warnings) process.stdout.write(`warning: ${w}\n`);
        for (const f of result.findings) process.stdout.write(`private data: ${f.kind} in the ${f.where} of ${f.url} (${f.sample})\n`);
        if (result.flakeCheck) {
          const fc = result.flakeCheck;
          process.stdout.write(`flake check: ${fc.passed} of ${fc.runs} runs passed\n`);
          if (fc.flakySteps.length) process.stdout.write(`flaky step(s): ${fc.flakySteps.join('; ')}\n`);
          if (!fc.kept) {
            process.stdout.write('The test was not saved because it did not pass every run. Use --keep-flaky to keep it anyway.\n');
            return 1;
          }
        }
        process.stdout.write(`wrote ${path.relative(root, result.testFile)}\n`);
        process.stdout.write(`wrote ${path.relative(root, result.harFile)}\n`);
        for (const b of result.baselines) process.stdout.write(`wrote ${path.relative(root, b)}\n`);
      }
      return 0;
    }
    case 'run':
    case 'update': {
      const opts = { root, ...(outDir ? { testDir: outDir } : {}), ...(values.grep ? { grep: values.grep } : {}) };
      const result: Awaited<ReturnType<typeof update>> | Awaited<ReturnType<typeof runTests>> = command === 'run' ? await runTests(opts) : await update(opts);
      process.stdout.write(`\n${result.passed} passed, ${result.failed} failed\n`);
      for (const t of result.tests.filter((x) => x.status !== 'passed')) {
        process.stdout.write(`failed: ${t.title}${t.failingStep ? ` at step "${t.failingStep}"` : ''}\n`);
        for (const u of t.unmatchedRequests) process.stdout.write(`  request not in the recording: ${u}\n`);
        for (const img of t.images.filter((i) => i.kind === 'diff')) process.stdout.write(`  screenshot diff: ${path.relative(root, img.path)}\n`);
      }
      if ('updated' in result) {
        const updated = (result as Awaited<ReturnType<typeof update>>).updated;
        for (const u of updated) process.stdout.write(`updated baseline: ${u}\n`);
        if (!updated.length) process.stdout.write('No screenshots changed.\n');
        return result.errors.length ? 1 : 0;
      }
      return result.ok ? 0 : 1;
    }
    case 'doctor': {
      const result = await doctor(root, outDir);
      for (const c of result.checks) {
        process.stdout.write(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}: ${c.detail}\n`);
        if (!c.ok && c.fix) process.stdout.write(`     fix: ${c.fix}\n`);
      }
      return result.ok ? 0 : 1;
    }
    case 'list': {
      const recs = listRecordings(root);
      if (!recs.length) process.stdout.write('No recordings found. Save exported recordings as clickspec/recordings/<name>.zip\n');
      for (const r of recs) process.stdout.write(`${r.file}  ${r.name}  ${r.steps} steps  ${r.recordedAt}${r.error ? `  error: ${r.error}` : ''}\n`);
      return 0;
    }
    default:
      process.stderr.write(`Unknown command "${command}".\n\n${HELP}`);
      return 2;
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`clickspec: ${(error as Error).message}\n`);
    process.exit(1);
  }
);
