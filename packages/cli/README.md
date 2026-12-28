<div align="center">

<img src="https://raw.githubusercontent.com/arif-js/clickspec/main/docs/media/icon.png" alt="clickspec icon: a computer mouse with its left button pressed and a check mark" width="112" height="112">

# clickspec

**Record a flow in Chrome once and get a real Playwright test.**

This is the command line tool. It turns a recording into a Playwright test, runs your tests and updates their screenshots. Everything stays on your machine.

[![npm](https://img.shields.io/npm/v/clickspec)](https://www.npmjs.com/package/clickspec)
[![CI](https://github.com/arif-js/clickspec/actions/workflows/ci.yml/badge.svg)](https://github.com/arif-js/clickspec/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/arif-js/clickspec/blob/main/LICENSE)
[![Node](https://img.shields.io/node/v/clickspec)](https://nodejs.org)

[Install](#install) · [Quick start](#quick-start) · [Commands](#commands) · [MCP server](https://www.npmjs.com/package/clickspec-mcp) · [Full guide](https://github.com/arif-js/clickspec#readme)

</div>

---

![clickspec generating a Playwright test from a recording, passing, then failing on a CSS break with the screenshot diff](https://raw.githubusercontent.com/arif-js/clickspec/main/docs/media/demo.gif)

- **A plain Playwright file in your repo.** If you stop using clickspec, the test keeps working.
- **Network replay.** The test answers your app's fetch and XHR calls from the recording, so changing backend data does not break it.
- **Frozen time** and seeded `Math.random`, so dates and random ids match the recording.
- **Screenshot checks** at the steps you choose.
- **Secrets are not saved.** Password, card and marked fields become environment variables such as `TEST_PASSWORD`.
- **Checked before it is kept.** A new test must pass 10 runs in a row.

## Install

You need Node.js 20 or newer.

```
npm install -D clickspec @playwright/test
npx playwright install --with-deps chromium
```

Recordings come from the [ClickSpec Recorder Chrome extension](https://chromewebstore.google.com/detail/clickspec-recorder/mdddegliblgfbekpcfeiiolbppjggiam). The [full guide](https://github.com/arif-js/clickspec#quick-start) shows how to record a flow.

## Quick start

Move the exported zip into your repo, start your app, then generate the test:

```
npx clickspec generate clickspec/recordings/checkout.zip --base-url http://localhost:3000
```

This writes `tests/clickspec/checkout.spec.ts`, the saved network calls, a small helper file, a Playwright config and the first screenshots. Then run it:

```
npx clickspec run
```

## Commands

| Command | What it does |
| --- | --- |
| `clickspec generate <recording.zip>` | Makes a test from a recording and runs it 10 times |
| `clickspec from-report <report.html>` | Turns a ReportTheBug report into a regression test (`--fix-check` verifies it fails before the fix) |
| `clickspec run` | Runs the tests |
| `clickspec heal` | Reviews and applies self-healed locator updates after approval |
| `clickspec review` | Opens a local token-protected page to compare and accept changed screenshots one by one |
| `clickspec update` | Accepts new screenshots, only for tests whose screen changed |
| `clickspec doctor` | Checks Node, Playwright, configured browsers and the secret environment variables your tests need |
| `clickspec list` | Lists your recordings |

Run `npx clickspec --help` for every option. The [full guide](https://github.com/arif-js/clickspec#readme) also covers sign in flows and the GitHub Action.

## License

MIT
