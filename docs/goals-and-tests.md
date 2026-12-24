# clickspec: goals and test cases

## Goal for version 1

A developer or tester records a flow in Chrome, runs one command, and gets a Playwright test that passes 10 runs in a row on CI, catches a real UI break, and can be generated, run and explained by an AI agent through MCP. Nothing leaves the user's machine.

Work loop for every phase: write the tests first, build, run, fix, repeat until every test below for that phase passes. A phase is not done while any of its tests fail.

## Shared code

The capture core (steps, DOM changes, network, console, masking, bundle format) is shared with reportthebug. It lives in the reportthebug repo as the `capture-core` and `bundle-schema` packages and is published to npm; clickspec depends on it. Until the first publish, use a git dependency or a workspace link.

## Test cases

### Unit (Vitest)

1. Bundle round trip: write a bundle with 10 steps, 20 requests and 3 screenshots, read it back, deep equal.
2. Bundle version upgrade: a version 0 fixture loads and upgrades to the current schema.
3. Locator ranking: given candidates, `data-testid` beats role plus name, beats label, beats text, beats CSS.
4. CSS fallback warning is emitted when only CSS is available.
5. Masking: password, credit card autocomplete and user marked fields never appear in the bundle; the generated test reads `process.env` names instead.
6. HAR redaction: Authorization and Cookie headers are removed; an email in a response body is reported by the scan.
7. Code generation snapshot: a known bundle produces the expected `.spec.ts` text.
8. Generated code compiles with `tsc --noEmit`.

### Integration (Playwright against the three sample apps)

9. Record a 10 step flow in each sample app through the extension (loaded unpacked in Playwright's Chromium); no missing or doubled steps.
10. Generate and run each test 10 times in a row: 10 out of 10 pass.
11. A deliberate CSS change (button color, layout shift) fails the screenshot check.
12. A changed timestamp on the page does not fail (clock is frozen).
13. A request that is not in the HAR fails with a message naming the request.
14. A POST with a unique request id still matches when the field is in the ignore list.
15. Login flow: setup step with env credentials saves storage state and later tests reuse it.
16. Iframe step and new tab step both replay.
17. File upload step uses `setInputFiles` with the fixture placeholder.

### CLI, Action and MCP

18. `doctor` reports missing Playwright browsers and how to install them.
19. `update` writes new baselines only for tests that changed.
20. GitHub Action on a sample repo: a pull request with a UI break gets a failing check; a clean one passes.
21. MCP `list_recordings`, `generate_test`, `run_tests`, `explain_failure` each return valid results on a sample repo through the MCP Inspector.
22. MCP `propose_baseline_update` returns images and writes nothing.
23. No MCP tool writes outside the project folder (path traversal test with `../`).

## Definition of done for version 1

All 23 tests pass in CI on Linux, plus a manual run of the README quick start on Mac and Windows.
