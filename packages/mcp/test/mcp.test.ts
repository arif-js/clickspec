import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasBrowser, makeProject, repoRoot, startFixtureApp, type FixtureApp } from '../../cli/test/fixture-app.js';

const bin = path.join(repoRoot, 'packages', 'mcp', 'dist', 'bin.js');
let app: FixtureApp;

type ToolResult = { isError?: boolean; content: { type: string; text?: string; data?: string; mimeType?: string }[] };

async function connect(root: string): Promise<Client> {
  const client = new Client({ name: 'clickspec-test', version: '0.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin, '--root', root], stderr: 'pipe' }));
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  return (await client.callTool({ name, arguments: args })) as ToolResult;
}

function json(r: ToolResult): Record<string, unknown> {
  const t = r.content.find((c) => c.type === 'text');
  try {
    return JSON.parse(t?.text ?? '{}') as Record<string, unknown>;
  } catch {
    return { text: t?.text };
  }
}

function treeHash(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.set(path.relative(dir, p), createHash('sha256').update(readFileSync(p)).digest('hex') + ':' + statSync(p).mtimeMs);
    }
  };
  walk(dir);
  return out;
}

beforeAll(async () => {
  app = await startFixtureApp();
});
afterAll(async () => {
  await app.close();
});

describe('MCP server', () => {
  it('lists its v1 and v2 tools', async () => {
    const client = await connect(makeProject(app.url, []));
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name).sort()).toEqual([
      'act',
      'add_check',
      'annotate_recording',
      'cancel_flow',
      'explain_failure',
      'finish_flow',
      'generate_test',
      'list_recordings',
      'mark_secret',
      'page_snapshot',
      'propose_baseline_update',
      'propose_heal',
      'run_tests',
      'start_flow',
      'test_from_report'
    ]);
    await client.close();
  });

  it('21a. list_recordings and generate_test return valid results', async () => {
    const project = makeProject(app.url, ['a']);
    const client = await connect(project);
    const list = json(await call(client, 'list_recordings'));
    expect(list.count).toBe(1);
    const gen = await call(client, 'generate_test', { recording: 'clickspec/recordings/a.zip', flakeRuns: 0 });
    expect(gen.isError).toBeFalsy();
    expect(json(gen).testFile).toBe('tests/clickspec/load-items-a.spec.ts');
    await client.close();
  });

  it('23. no tool reads or writes outside the project folder', async () => {
    const project = makeProject(app.url, ['a']);
    const client = await connect(project);
    for (const [tool, args] of [
      ['generate_test', { recording: '../a.zip' }],
      ['generate_test', { recording: '../../../../etc/passwd' }],
      ['generate_test', { recording: '/etc/passwd' }],
      ['run_tests', { files: ['../outside.spec.ts'] }]
    ] as const) {
      const r = await call(client, tool, args);
      expect(r.isError, `${tool} ${JSON.stringify(args)}`).toBe(true);
      expect(r.content[0]?.text).toMatch(/outside the project|No clickspec tests/);
    }
    await client.close();
  });
});

describe.skipIf(!hasBrowser())('MCP with a browser', () => {
  it('21b. run_tests and explain_failure return valid results', async () => {
    const project = makeProject(app.url, ['a']);
    const client = await connect(project);
    const gen = json(await call(client, 'generate_test', { recording: 'clickspec/recordings/a.zip', flakeRuns: 2 }));
    expect(gen.kept).toBe(true);
    const ok = json(await call(client, 'run_tests'));
    expect(ok.ok).toBe(true);
    app.broken.add('a');
    try {
      const bad = json(await call(client, 'run_tests'));
      expect(bad.ok).toBe(false);
      const explain = await call(client, 'explain_failure');
      const body = json(explain);
      expect(body.kind).toMatch(/^visual/);
      expect(String(body.failingStep)).toMatch(/Check the screen/);
      expect(explain.content.some((c) => c.type === 'image' && c.mimeType === 'image/png' && (c.data?.length ?? 0) > 100)).toBe(true);
    } finally {
      app.broken.delete('a');
    }
    await client.close();
  });

  it('22. propose_baseline_update returns images and writes nothing', async () => {
    const project = makeProject(app.url, ['a']);
    const client = await connect(project);
    json(await call(client, 'generate_test', { recording: 'clickspec/recordings/a.zip', flakeRuns: 1 }));
    await call(client, 'run_tests');
    app.broken.add('a');
    try {
      const before = treeHash(project);
      const r = await call(client, 'propose_baseline_update');
      const after = treeHash(project);
      expect(json(r).changedScreens).toBe(1);
      expect(r.content.filter((c) => c.type === 'image').length).toBeGreaterThanOrEqual(2);
      expect([...after.entries()]).toEqual([...before.entries()]);
    } finally {
      app.broken.delete('a');
    }
    await client.close();
  });
});

describe('clickspec-mcp options', () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' });

  it('prints help and the package version', () => {
    const help = run('--help');
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('--root');
    const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'packages', 'mcp', 'package.json'), 'utf8')) as { version: string };
    expect(run('--version').stdout.trim()).toBe(pkg.version);
  });

  it('explains an unknown option without a stack trace', () => {
    const bad = run('--nope');
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('Usage:');
    expect(bad.stderr).not.toContain('    at ');
  });
});
