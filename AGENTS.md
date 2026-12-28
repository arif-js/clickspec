# AGENTS.md: clickspec

<!-- agent-protocol:start -->
> **Maintainer notes.** If a `STATUS.md` file exists in this folder, read it before any change and update it before you finish. It holds private working notes and is not part of this repository: never commit it, and never copy from it into tracked files.
<!-- agent-protocol:end -->

This is the single source of agent instructions for every tool. `CLAUDE.md` and `GEMINI.md` only point here. Edit this file, never those.

## 1. What this is

clickspec records a flow in Chrome once and turns it into a real Playwright test that runs on every pull request, with self-healing locators, network and WebSocket replay, frozen time, screenshot checks, ReportTheBug report import, and agent-recorded flows over MCP. It is for solo devs, small teams, QA testers and people using AI coding agents. Stack: TypeScript, pnpm workspaces, Chrome Manifest V3 extension (React and Vite for the popup with Raditail, esbuild for the scripts), Playwright, the shared capture core from reportthebug, fflate, zod, the official MCP TypeScript SDK, Vitest.

## 2. Source of truth docs

- `docs/goals-and-tests.md`: the definition of done for version 1 and every test case. Wins on conflict.
- `docs/technical-analysis.md`: architecture, components, MCP tools.
- `docs/edge-cases.md`: required behavior for edge cases.

## 3. Commands

Setup:

```
pnpm install
```

Build, lint, typecheck, unit tests:

```
pnpm build
pnpm lint
pnpm typecheck
pnpm test
```

Browser tests (record in the extension, then replay; needs `pnpm exec playwright install --with-deps chromium`):

```
pnpm build:samples
pnpm test:integration
```

CI (`.github/workflows/ci.yml`) runs the unit job, the browser job and the Action check on every push and pull request.

## 4. Architecture map

- `packages/extension-recorder/`: Chrome extension that records a tab and exports a bundle
- `packages/generator/`: turns a bundle or ReportTheBug report into Playwright code, a HAR fixture, sidecar notes and baselines
- `packages/cli/`: `generate`, `from-report`, `run`, `update`, `heal`, `review`, `doctor`, `list`
- `packages/mcp/`: MCP server over stdio (recording list, generation, agent flow recording, annotations, report-to-test, test running, failure explanation, heal and baseline proposals)
- `action/`: GitHub Action that runs the tests
- `samples/`: the sample apps used by the browser tests (`todo-react`, `shop-next`, `forms`, and `action-demo` for the Action check)
- `tests/integration/`: Playwright tests that record through the extension and replay flows and v2 features
- `reportthebug-capture-core` and `reportthebug-bundle-schema` come from npm at an exact version, from the reportthebug repo; never copy their source here
- The extension uses capture-core for network capture; the generator reads shared bundles and HTML bug reports through `packages/generator/src/shared.ts` and `packages/generator/src/report.ts`

## 5. Non negotiable rules

- Nothing leaves the user's machine or their own CI: no hosted service, no telemetry, no uploads.
- Never save password, card or token field values; masked fields become environment variables in generated tests.
- Authorization and Cookie headers are always stripped from saved HAR files.
- No MCP tool commits, pushes or writes outside the project folder; baselines change only after a human approves.
- No server cost: everything runs on the user's machine, in the browser, or in the user's own CI.
- Never commit secrets, tokens or `.env` files.

## 6. Conventions

- Work in a loop for every phase: write the tests first, build, run them, fix, and repeat until every test for that phase passes. A phase is not done while any of its tests fail.
- TypeScript strict mode, zod for every external input, Vitest for unit tests.
- UI uses Raditail components and stays consistent across screens.
- Docs use simple words and no em dashes; commands go in code blocks with no inline comments.

## 7. Release, deploy and store sync

- Release pipeline: `.github/workflows/release.yml` runs only on a `v*` tag and publishes to npm through OIDC Trusted Publishing, then calls `.github/workflows/mcp-registry.yml`. `scripts/check-release.mjs` (run in CI) checks that every published package and `server.json` carry one version; with `--publish` it also refuses what cannot be published yet.
- Glama: `Dockerfile` builds and starts `clickspec-mcp` over stdio and `glama.json` names `arif-js` as maintainer. The `Glama image` workflow (`.github/workflows/glama.yml`, every push on any branch) builds the image and runs `scripts/mcp-smoke.sh`; keep both passing whenever the MCP package or its build changes.
- npm names: published packages are unscoped (`clickspec` for the CLI, `clickspec-generator`, `clickspec-mcp`) under the maintainer's own npm account; there is no npm organization. Private workspace packages keep the `@clickspec/` prefix, which is never published.
- Icon: `docs/media/icon.svg` is the source of `docs/media/icon.png` (README, `server.json`) and the extension's 128 px icon. `packages/extension-recorder/icons/icon-small.svg` shows the mouse larger and is the source of the 16, 32 and 48 px icons. `docs/media/social-preview.png` is the GitHub link preview. Export the PNGs again after editing either SVG.
- Demo GIF: `.github/workflows/demo.yml` is run by hand and uploads `docs/media/demo.gif` as an artifact.
- Ask the maintainer before any version change, tag, npm publish, Chrome Web Store upload, MCP Registry listing or deploy.
- Releases publish from GitHub Actions with npm OIDC Trusted Publishing; never `npm publish` locally.

## 8. Known gaps and hazards

- Flaky tests are the main risk: every generated test must pass 10 runs in a row before it is saved.
- Playwright's own codegen is free; the value here is network replay, frozen time, masked screenshots and MCP.
- The browser tests need Chromium; they run in CI. A container with no Playwright browser skips the browser parts of the unit tests.
- The test build of the extension (`dist-test`) grants all sites so tests need no permission prompt; the real build asks per site.

## 9. Definition of done

- All tests in `docs/goals-and-tests.md` for the current phase pass.
- `pnpm lint`, `pnpm typecheck` and `pnpm test` pass.
