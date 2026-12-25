// Checks that a release can be cut: every published package and server.json carry the same
// version, and (with --tag) that the git tag matches it. With --publish it also refuses local
// file dependencies, which cannot work once published.
// Run in CI on every push, and by the release workflow before anything is published.
import { existsSync, readFileSync } from 'node:fs';

const PUBLISHED = ['packages/generator', 'packages/cli', 'packages/mcp'];
const REPOSITORY = 'git+https://github.com/arif-js/clickspec.git';
const args = process.argv.slice(2);
const tagIndex = args.indexOf('--tag');
const tag = tagIndex >= 0 ? args[tagIndex + 1] : undefined;
const publish = args.includes('--publish');

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const problems = [];
const pkgs = PUBLISHED.map((dir) => read(`${dir}/package.json`));
const version = pkgs[0].version;
for (const [i, pkg] of pkgs.entries()) {
  // npm refuses provenance without the repository link, and shows an empty page without a README.
  if (pkg.repository?.url !== REPOSITORY) problems.push(`${pkg.name} needs repository.url ${REPOSITORY}`);
  if (!existsSync(`${PUBLISHED[i]}/README.md`)) problems.push(`${pkg.name} has no README.md`);
  if (pkg.private) problems.push(`${pkg.name} is marked private, so it cannot be published`);
  if (pkg.version !== version) problems.push(`${pkg.name} is ${pkg.version}, expected ${version}`);
  if (publish) {
    for (const [dep, spec] of Object.entries(pkg.dependencies ?? {})) {
      if (String(spec).startsWith('file:')) problems.push(`${pkg.name} depends on ${dep} through ${spec}; publish it to npm and depend on a version first`);
    }
    if (pkg.bundleDependencies?.length) problems.push(`${pkg.name} still has bundleDependencies (${pkg.bundleDependencies.join(', ')}), so pnpm pack fails; remove it once they are on npm`);
  }
}
if (publish) {
  const overrides = read('package.json').pnpm?.overrides ?? {};
  for (const [dep, spec] of Object.entries(overrides)) {
    if (String(spec).startsWith('file:')) problems.push(`the root package.json overrides ${dep} with ${spec}; remove it once ${dep} is on npm`);
  }
}

const server = read('server.json');
const mcp = read('packages/mcp/package.json');
if (server.version !== version) problems.push(`server.json version is ${server.version}, expected ${version}`);
if (server.packages?.[0]?.version !== version) problems.push(`server.json packages[0].version is ${server.packages?.[0]?.version}, expected ${version}`);
if (server.packages?.[0]?.identifier !== mcp.name) problems.push(`server.json packages[0].identifier must be ${mcp.name}`);
if (mcp.mcpName !== server.name) problems.push(`packages/mcp/package.json mcpName must be ${server.name}`);
if (server.description.length > 100) problems.push(`server.json description has ${server.description.length} characters; the MCP Registry allows 100`);
if (tag && tag !== `v${version}`) problems.push(`tag ${tag} does not match version v${version}`);

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`release check ok: ${pkgs.map((p) => p.name).join(', ')} at ${version}${tag ? `, tag ${tag}` : ''}`);
