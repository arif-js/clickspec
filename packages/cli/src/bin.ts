import { parseArgs } from 'node:util';
import path from 'node:path';
import readline from 'node:readline/promises';
import { doctor, generate, listRecordings, runTests, update } from './commands.js';
import { applyHeals, proposeHeals } from './heal.js';
import { fromReport } from './report.js';
import { startReviewServer } from './review.js';

const HELP = `clickspec: record a flow once, get a Playwright test

Usage:
  clickspec generate <recording.zip> [--name <name>] [--out tests/clickspec] [--ignore-field <name>]...
                     [--passthrough <url part>]... [--auth <setup name>] [--setup] [--redact]
                     [--base-url <url>] [--web-server "<command>"] [--flake-runs 10] [--keep-flaky] [--upgrade]
                     [--browsers chromium,firefox,webkit] [--devices "Pixel 7,iPhone 15"]
  clickspec from-report <report.html> [--name <name>] [--out tests/clickspec] [--base-url <url>] [--fix-check] [--json]
  clickspec run [--grep <text>] [--out tests/clickspec]
  clickspec update [--grep <text>] [--out tests/clickspec]
  clickspec heal [--yes] [--json]
  clickspec review [--out tests/clickspec]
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
      'fix-check': { type: 'boolean' },
      browsers: { type: 'string' },
      devices: { type: 'string' },
      upgrade: { type: 'boolean' },
      yes: { type: 'boolean' },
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
        ...(values.browsers ? { browsers: values.browsers.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
        ...(values.devices ? { devices: values.devices.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
        redact: values.redact ?? false,
        setup: values.setup ?? false,
        ...(values.upgrade ? { upgrade: true } : {}),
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
    case 'from-report': {
      const report = positionals[0];
      if (!report) throw new Error('Give the report file: clickspec from-report <report.html>');
      const res = await fromReport({
        root,
        report,
        ...(values.name ? { name: values.name } : {}),
        ...(outDir ? { outDir } : {}),
        ...(values['base-url'] ? { baseURL: values['base-url'] } : {}),
        fixCheck: values['fix-check'] ?? false
      });
      if (values.json) {
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
        return 0;
      }
      for (const w of res.warnings) process.stdout.write(`warning: ${w}\n`);
      process.stdout.write(`wrote ${path.relative(root, res.testFile)}\n`);
      if (res.fixme && res.fixmeReason) process.stdout.write(`marked test.fixme: ${res.fixmeReason}\n`);
      if (res.beforeFix) {
        process.stdout.write(`fix-check: ${res.beforeFix.status}${res.beforeFix.failingStep ? ` at "${res.beforeFix.failingStep}"` : ''}${res.beforeFix.cause ? ` (${res.beforeFix.cause})` : ''}\n`);
      }
      return 0;
    }
    case 'heal': {
      const proposals = proposeHeals(root);
      if (values.json) {
        process.stdout.write(`${JSON.stringify({ proposals }, null, 2)}\n`);
        return 0;
      }
      if (!proposals.length) {
        process.stdout.write('No heal notes found.\n');
        return 0;
      }
      const ready = proposals.filter((p) => p.status === 'ready');
      for (const p of proposals) {
        if (p.status === 'skipped') {
          process.stdout.write(`skip ${p.relFile} (${p.step}, seen ${p.count}x): ${p.reason}\n`);
        } else {
          process.stdout.write(`${p.relFile} (${p.step}, seen ${p.count}x): ${p.from} -> ${p.to}\n`);
          process.stdout.write(`  - ${p.lineBefore.trim()}\n`);
          process.stdout.write(`  + ${p.lineAfter.trim()}\n`);
        }
      }
      if (!ready.length) return 0;
      let approved = values.yes === true;
      if (!approved) {
        if (!process.stdin.isTTY) {
          process.stdout.write('Not rewriting specs without approval. Re-run with --yes to apply.\n');
          return 0;
        }
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        try {
          const answer = (await rl.question(`Apply ${ready.length} heal change(s)? [y/N] `)).trim().toLowerCase();
          approved = answer === 'y' || answer === 'yes';
        } finally {
          rl.close();
        }
      }
      if (!approved) {
        process.stdout.write('Cancelled. No files were changed.\n');
        return 0;
      }
      const res = applyHeals(ready);
      for (const p of res.applied) process.stdout.write(`updated ${p.relFile} (${p.step})\n`);
      for (const p of res.skipped) process.stdout.write(`skip ${p.relFile} (${p.step}): ${p.reason}\n`);
      return 0;
    }
    case 'review': {
      const handle = await startReviewServer({ root });
      if (!handle.started) {
        process.stdout.write(`${handle.message}\n`);
        return 0;
      }
      process.stdout.write(`Reviewing ${handle.count} screenshot failure(s).\nOpen: ${handle.url}\nPress Ctrl+C to stop.\n`);
      await new Promise<void>(() => {
        // Keep server alive until closed from the page, timeout, or Ctrl+C.
      });
      return 0;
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
