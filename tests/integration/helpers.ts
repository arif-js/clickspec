import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium, type BrowserContext, type Worker } from '@playwright/test';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const outDir = path.join(repoRoot, 'tests', 'integration', '.out');
export const extensionDir = path.join(repoRoot, 'packages', 'extension-recorder', 'dist-test');

export const SAMPLES = {
  todo: { port: 4173, command: ['node', 'samples/todo-react/server.mjs'] },
  shop: { port: 4280, command: ['node', 'node_modules/next/dist/bin/next', 'start', '-p', '{port}', '-H', '127.0.0.1'], cwd: 'samples/shop-next' },
  forms: { port: 4300, command: ['node', 'samples/forms/server.mjs'] }
} as const;

export type SampleName = keyof typeof SAMPLES;

export interface Running {
  url: string;
  stop(): Promise<void>;
}

export async function startSample(name: SampleName, env: Record<string, string> = {}, port?: number): Promise<Running> {
  const s = SAMPLES[name];
  const p = port ?? s.port;
  const cwd = 'cwd' in s ? path.join(repoRoot, s.cwd) : repoRoot;
  const [cmd, ...args] = s.command.map((a) => a.replace('{port}', String(p)));
  const child: ChildProcess = spawn(cmd!, args, { cwd, env: { ...process.env, PORT: String(p), NEXT_TELEMETRY_DISABLED: '1', ...env }, stdio: 'pipe' });
  let log = '';
  child.stdout?.on('data', (d: Buffer) => (log += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (log += d.toString()));
  const url = `http://127.0.0.1:${p}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      const r = await fetch(`${url}/`);
      if (r.status < 500) break;
    } catch {
      // not up yet
    }
    if (child.exitCode !== null || Date.now() > deadline) throw new Error(`Sample ${name} did not start:\n${log}`);
    await new Promise((r) => setTimeout(r, 300));
  }
  return {
    url,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', () => resolve());
        child.kill('SIGTERM');
      })
  };
}

export async function launchRecorder(): Promise<{ context: BrowserContext; worker: Worker }> {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 720 },
    locale: 'en-US',
    timezoneId: 'UTC',
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`]
  });
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker');
  return { context, worker };
}

export function bundlePath(name: string): string {
  return path.join(outDir, `${name}.clickspec.zip`);
}

export function saveBundle(name: string, base64: string): string {
  mkdirSync(outDir, { recursive: true });
  const file = bundlePath(name);
  writeFileSync(file, Buffer.from(base64, 'base64'));
  return file;
}

/** A fresh user project with @playwright/test linked in. */
export function userProject(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'clickspec-it-'));
  mkdirSync(path.join(dir, 'node_modules', '@playwright'), { recursive: true });
  symlinkSync(path.join(repoRoot, 'node_modules', '@playwright', 'test'), path.join(dir, 'node_modules', '@playwright', 'test'));
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'it-project', private: true }));
  mkdirSync(path.join(dir, 'clickspec', 'recordings'), { recursive: true });
  return dir;
}
