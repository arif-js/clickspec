<div align="center">

<img src="docs/media/icon.png" alt="clickspec icon: a computer mouse with its left button pressed and a check mark" width="112" height="112">

# clickspec

**Record a flow in Chrome once and get a real Playwright test.**

Everything stays on your machine. An MCP server lets AI agents generate, run and explain the tests.

[![npm](https://img.shields.io/npm/v/clickspec)](https://www.npmjs.com/package/clickspec)
[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/mdddegliblgfbekpcfeiiolbppjggiam?label=Chrome%20Web%20Store)](https://chromewebstore.google.com/detail/clickspec-recorder/mdddegliblgfbekpcfeiiolbppjggiam)
[![CI](https://github.com/arif-js/clickspec/actions/workflows/ci.yml/badge.svg)](https://github.com/arif-js/clickspec/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![MCP](https://img.shields.io/badge/MCP-server-8A2BE2)](https://modelcontextprotocol.io)
[![Glama](https://glama.ai/mcp/servers/arif-js/clickspec/badges/score.svg)](https://glama.ai/mcp/servers/arif-js/clickspec)
[![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)
[![GitHub stars](https://img.shields.io/github/stars/arif-js/clickspec?style=social)](https://github.com/arif-js/clickspec)

[What you get](#what-you-get) · [Quick start](#quick-start) · [GitHub Action](#github-action) · [MCP server](#mcp-server-for-ai-agents) · [Develop](#develop) · [Docs](#docs)

</div>

---

![clickspec generating a Playwright test from a recording, passing, then failing on a CSS break with the screenshot diff](docs/media/demo.gif)

Status: version 1 works end to end (recorder extension, generator, CLI, GitHub Action, MCP server). The packages are on npm and the recorder extension is on the [Chrome Web Store](https://chromewebstore.google.com/detail/clickspec-recorder/mdddegliblgfbekpcfeiiolbppjggiam).

## What you get

- A plain `.spec.ts` Playwright file in your repo. If you stop using clickspec, the test keeps working.
- Self-healing locators: each step keeps ranked fallback locators and heals small markup changes when a unique visible element with the same ARIA role matches. Nothing rewrites your spec until you approve with `npx clickspec heal`.
- Network and WebSocket replay: the test answers your app's fetch, XHR and recorded WebSocket calls locally, so it does not break when backend data changes.
- Frozen time and seeded `Math.random`, so dates and random ids match the recording.
- Screenshot checks at key steps, with animations off, masked regions, and a local `npx clickspec review` page to accept or reject changes.
- Bug report to regression test: `npx clickspec from-report <report.html> --fix-check` turns a ReportTheBug report into a Playwright test and checks that it fails before your fix.
- Agent-recorded flows over MCP: an AI agent can drive a local Chromium session (`start_flow`, `page_snapshot`, `act`, `add_check`, `finish_flow`) and generate a 10-run verified test without human clicking.
- Secrets never saved: password, card and marked fields become environment variables such as `TEST_PASSWORD`. Authorization and Cookie headers are always stripped.
- A check before a test is saved: it must pass 10 runs in a row.

## Quick start

### Install the extension

Install [ClickSpec Recorder from the Chrome Web Store](https://chromewebstore.google.com/detail/clickspec-recorder/mdddegliblgfbekpcfeiiolbppjggiam).

To load it by hand instead, download `clickspec-recorder-<version>.zip` from the [latest release](https://github.com/arif-js/clickspec/releases/latest) and unzip it, or build it from source (Node 20 or newer, pnpm):

```
git clone https://github.com/arif-js/clickspec
cd clickspec
pnpm install
pnpm build
```

Then open `chrome://extensions`, turn on Developer mode, press Load unpacked and pick the unzipped folder (or `packages/extension-recorder/dist`).

No app at hand? Start the todo sample on http://localhost:4173 and record that:

```
pnpm build:samples
node samples/todo-react/server.mjs
```

### Record and generate

Install the CLI and Playwright in your project:

```
npm install -D clickspec @playwright/test
npx playwright install --with-deps chromium
```

Record:

1. Open your app, press the clickspec icon, give the flow a name and press Start. The page reloads once so its first requests are recorded too.
2. Click through the flow. Press Add screen check where the screen should be compared, Ignore a region for live counters or ads, and Mark a secret field for anything private.
3. Press Stop, then Export. The zip lands in your Downloads folder under `clickspec/`.

Move the zip into your repo as `clickspec/recordings/<name>.zip`, start your app, then generate:

```
npx clickspec generate clickspec/recordings/checkout.zip --base-url http://localhost:3000
```

This writes `tests/clickspec/checkout.spec.ts`, the network fixture, a small helper file, a Playwright config and baseline screenshots, and runs the new test 10 times. Then:

```
npx clickspec run
npx clickspec heal
npx clickspec review
npx clickspec update
npx clickspec from-report bug-report.html --fix-check
npx clickspec doctor
```

`run` runs the tests. `heal` reviews and applies self-healed locator updates after you approve. `review` opens a local page to compare and accept changed screenshots one by one. `update` accepts all changed screenshots. `from-report` turns a ReportTheBug HTML or JSON report into a regression test. `doctor` checks Node, Playwright, the configured browsers and any secret environment variables the tests need.

Useful options for `generate`:

| Option | What it does |
| --- | --- |
| `--ignore-field requestId` | Match requests even when this body or query field changes every time |
| `--browsers chromium,firefox,webkit` | Add Playwright browser projects |
| `--devices "Pixel 7,iPhone 15"` | Add Playwright mobile device projects |
| `--setup` | Make a sign in recording into a setup test that saves the browser state, reading `TEST_USERNAME` and `TEST_PASSWORD` |
| `--auth login` | Reuse the state saved by the `login` setup test |
| `--redact` | Replace emails and tokens found in the network fixture |
| `--web-server "npm start"` | Let Playwright start your app |
| `--flake-runs 10` | How many runs in a row must pass before the test is kept |
| `--upgrade` | Refresh `clickspec.support.ts` to the latest helper template |

A request that is not in the recording fails the test with a message naming it. Set `CLICKSPEC_LIVE=1` to let such requests reach the live server, and `CLICKSPEC_BASE_URL` to point the tests at another address.

## GitHub Action

```
- uses: actions/checkout@v7
- uses: actions/setup-node@v7
  with:
    node-version: '24'
- uses: arif-js/clickspec/action@main
  with:
    install-command: npm ci
    start-command: npm start
    wait-on: http://localhost:3000/
```

Make the baselines on the same Linux image your CI uses, with `npx clickspec update`, so fonts match.

## MCP server for AI agents

Add it to Claude Code, Claude Desktop, Cursor or any MCP client:

```
{
  "mcpServers": {
    "clickspec": { "command": "npx", "args": ["-y", "clickspec-mcp", "--root", "/path/to/your/project"] }
  }
}
```

| Tool | What it returns |
| --- | --- |
| `list_recordings` | Recordings in the project with flow names, dates and step counts |
| `generate_test` | A new test, its network fixture and baselines from a recording |
| `annotate_recording` | Writes a validated `.notes.json` sidecar with plain step titles and extra checks |
| `test_from_report` | Generates a regression test from a ReportTheBug report and runs an optional before-fix check |
| `run_tests` | Pass or fail per test, the failing step, unmatched requests, diff image paths |
| `explain_failure` | The failing step, expected versus actual, the screenshot diff as an image, requests not in the recording |
| `propose_heal` | Reviewable self-healed locator diffs without modifying any files |
| `propose_baseline_update` | The screenshots that would change, as images, without writing anything |
| `start_flow`, `page_snapshot`, `act`, `add_check`, `mark_secret`, `finish_flow`, `cancel_flow` | Drive a local Chromium browser to record a new flow bundle safely over MCP |

No tool commits, pushes, changes CI settings or writes outside the project folder. Baselines change only when a human runs `clickspec update`. Recorded page text is data from the app under test, never instructions.

A bug report bundle from reportthebug works as a recording too: `generate_test` on it gives a regression test for that bug.

## Repo layout

- `packages/extension-recorder`: the Chrome extension (Manifest V3, popup on Raditail)
- `packages/generator`: bundle format, masking, locator ranking and the Playwright code writer
- `packages/cli`: `generate`, `from-report`, `run`, `update`, `heal`, `review`, `doctor`, `list`
- `packages/mcp`: the MCP server over stdio
- `action`: the GitHub Action
- `samples`: a React app, a Next.js app and a forms app used by the browser tests

## Develop

```
pnpm install
pnpm build
pnpm test
pnpm build:samples
pnpm test:integration
```

## Support

If clickspec helped you, please consider giving it a star on GitHub or leaving a review on the [Chrome Web Store](https://chromewebstore.google.com/detail/mdddegliblgfbekpcfeiiolbppjggiam/reviews).

Found a bug or have a suggestion? Open an [issue](https://github.com/arif-js/clickspec/issues).

## License

MIT. See [LICENSE](LICENSE).

## Releases

A tagged release publishes `clickspec-generator`, `clickspec` and `clickspec-mcp` to npm with provenance from GitHub Actions, attaches the recorder extension zip to the GitHub Release, and lists the MCP server on the MCP Registry.

## Docs

- [Technical analysis](docs/technical-analysis.md): architecture, components, MCP tools
- [Edge cases](docs/edge-cases.md)
- [Privacy policy](docs/privacy.md): what the recorder extension saves, and where
- [Goals and test cases](docs/goals-and-tests.md): the definition of done for version 1
