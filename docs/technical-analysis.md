# clickspec: technical analysis

Written Dec 24, 2026.

## Architecture

*Diagram: Nothing leaves the user's machine or their own CI (clickspec architecture · 9 parts)*

Developer or tester · clicks through the app · once in Chrome\
Claude or another agent · asks for a test, a run · or why one failed\
Local MCP server · calls the same CLI · on the user's machine\
Recorder extension · shared capture core: · steps, network, console\
Recording bundle · one zip: steps, HAR, · screenshots\
Generator CLI · writes Playwright code · and network fixtures\
User's repo · test file, HAR fixture, · baseline screenshots\
GitHub Action · runs the tests on · every pull request\
Pull request check · pass or fail, plus · screenshot diffs

A recording flows from the extension to a zip, then to the generator, into the repo and through CI. The MCP server is a second door into the same CLI, and the highlighted capture core is the piece shared with reportthebug.

## Components and tech stack

clickspec is a TypeScript monorepo (pnpm workspaces). It depends on the shared `capture-core`, `bundle-schema` and `ui-kit` packages that live in the reportthebug repo and are published to npm. The recorder adds a test generator, a CLI and an MCP server on top.

| Package | What it does | Shared with reportthebug |
| --- | --- | --- |
| `capture-core` | Records steps, DOM changes, network, console; masks secrets; reads and writes the bundle | Yes, the same package |
| `bundle-schema` | Versioned zod schema for the recording bundle, so old bundles still load | Yes |
| `extension-recorder` | Chrome extension: start, stop, mark regions to ignore, export | Shares UI parts and the capture core |
| `generator` | Turns a bundle into Playwright code, a HAR fixture and baselines | No |
| `cli` | `generate`, `run`, `update`, `doctor` commands | No |
| `mcp` | MCP server over stdio for Claude and other agents | No |
| `action` | GitHub Action that installs Playwright and runs the tests | No |

### How the capture works

- **Steps:** a content script listens for clicks, typing, selects, scrolls and route changes, and saves several locator candidates for each target: `data-testid`, ARIA role plus name, label text, visible text, then CSS as a last resort.
- **Page changes:** rrweb (an open source library that records every DOM change so a session can be replayed) runs alongside, so a reviewer can watch what happened.
- **Network and console:** a small script in the page’s own context (the extension’s main world, which sees the real `fetch` and `XMLHttpRequest`) records requests, responses and console errors.
- **Storage:** IndexedDB inside the extension; export writes the zip with fflate (a small, fast zip library).

### How a test is written

- **Locators:** the generator picks the most stable candidate and warns when it falls back to CSS.
- **Network replay:** Playwright’s `routeFromHAR` answers every request from the saved HAR, so the test needs no live backend data.
- **Time and randomness:** `page.clock` freezes the clock at the recording time, and an init script seeds `Math.random`, so dates and random ids match.
- **Screenshots:** `toHaveScreenshot` at key steps, with animations off and user marked regions masked.

### Stack

TypeScript, React with Vite for the extension UI (Raditail components), Playwright, rrweb, fflate, zod, the official MCP TypeScript SDK, and Vitest for unit tests. The demo site is static on Cloudflare Pages.

## MCP and AI agents

AI coding agents are a main target user, so the MCP server ships in version 1 as a first class part, not an add on. It runs over stdio from `npx`, so it works in Claude Code, Claude Desktop, Cursor and any other MCP client.

### Tools

| Tool | What it returns | What the agent does with it |
| --- | --- | --- |
| `list_recordings` | Recordings in the repo with flow names and dates | Finds the flows that cover the code it just changed |
| `generate_test` | A new test file, HAR fixture and baselines from a recording | Adds a test after building a feature, without a human writing it |
| `run_tests` | Pass or fail per test, the failing step, diff image paths | Checks its own change before saying it is done |
| `explain_failure` | The failing step, expected versus actual, screenshot diff as an image, requests that did not match the recording | Decides whether its code broke the page or the change is intended |
| `propose_baseline_update` | The screenshots that would change, as images, without writing them | Shows the human the visual change and asks before accepting |
| `record_flow` (version 1.1) | A recording made by driving a browser through a flow described in plain words | Writes a brand new test from “sign up, then add a todo” with no human clicking |

### Agent workflows

1. **Check my change:** after editing UI code, the agent runs `run_tests`, reads `explain_failure`, and fixes its code rather than the test.
2. **Lock in a bug fix:** after fixing a bug from a reportthebug report, the agent calls `generate_test` on that same bundle, so the bug can never quietly come back.
3. **Tests from words (1.1):** the agent records a flow itself with `record_flow`, then generates the test.

### Safety rules for agents

- No tool commits, pushes or changes CI settings.
- Baselines change only through `propose_baseline_update`, which returns images for a human to approve.
- Tools read and write only inside the project folder.
