// Runs the README demo on samples/action-demo with the todo recording that the browser tests
// make (tests/integration/.out/todo.clickspec.zip): generate a test, run it clean, then run it
// against a CSS break. Saves what a terminal shows, plus the screenshot diff, to demo-out/.
// scripts/demo/render-gif.py then draws docs/media/demo.gif. Runs in the "Demo GIF" workflow.
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const demo = path.join(root, 'samples/action-demo');
const out = path.join(root, 'demo-out');
const cli = `node "${path.join(root, 'packages/cli/dist/bin.js')}"`;
mkdirSync(out, { recursive: true });
mkdirSync(path.join(demo, 'recordings'), { recursive: true });
copyFileSync(path.join(root, 'tests/integration/.out/todo.clickspec.zip'), path.join(demo, 'recordings/todo.zip'));

function startApp(env) {
  const app = spawn(process.execPath, [path.join(root, 'samples/todo-react/server.mjs')], { env: { ...process.env, ...env }, stdio: 'ignore' });
  execFileSync('bash', ['-c', 'for i in $(seq 1 50); do curl -sf http://127.0.0.1:4173/ > /dev/null && exit 0; sleep 0.2; done; exit 1']);
  return app;
}

function run(shown, command) {
  let output;
  try {
    output = execFileSync('bash', ['-c', `${command} 2>&1`], { cwd: demo, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  } catch (err) {
    output = String(err.stdout ?? '') + String(err.stderr ?? '');
  }
  const lines = output
    .split('\n')
    .filter((line) => !/Warning: The 'NO_COLOR'|--trace-warnings|snapshot doesn't exist|writing actual/.test(line));
  const kept = lines.length > 20 ? ['...', ...lines.slice(-20)] : lines;
  return { command: shown, output: kept.join('\n').trim() };
}

function findDiff(dir) {
  if (!existsSync(dir)) return undefined;
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) {
      const hit = findDiff(file);
      if (hit) return hit;
    } else if (name.endsWith('-diff.png')) return file;
  }
  return undefined;
}

const steps = [];
let app = startApp({});
steps.push(run('npx clickspec generate recordings/todo.zip --flake-runs 3', `${cli} generate recordings/todo.zip --flake-runs 3`));
steps.push(run('npx clickspec run', `${cli} run`));
app.kill();
app = startApp({ SAMPLE_BREAK: 'css' });
steps.push(run('npx clickspec run', `${cli} run`));
app.kill();

const diff = findDiff(path.join(demo, 'test-results'));
if (diff) {
  copyFileSync(diff, path.join(out, 'diff.png'));
  steps.push({ image: path.join(out, 'diff.png'), caption: 'The screenshot diff for the failing step' });
}
writeFileSync(path.join(out, 'transcript.json'), JSON.stringify(steps, null, 2));
console.log(JSON.stringify(steps, null, 2));
