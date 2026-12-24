import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
  .split('\n')
  .filter((f) => f && /\.(ts|tsx|js|mjs|json|md|yml|yaml|html|css)$/.test(f) && !f.endsWith('pnpm-lock.yaml'));

const synced = (f) => f.startsWith('.agents/skills/') || f.startsWith('.claude/skills/');
const problems = [];
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  text.split('\n').forEach((line, i) => {
    if (!synced(file) && /\u2014/.test(line)) problems.push(`${file}:${i + 1}: em dash; use plain words instead`);
    if (/[ \t]+$/.test(line) && !file.endsWith('.md')) problems.push(`${file}:${i + 1}: trailing whitespace`);
  });
  if (/(^|\/)\.env(\.|$)/.test(file)) problems.push(`${file}: env files must not be committed`);
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`lint ok (${files.length} files)`);
