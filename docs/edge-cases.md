# clickspec: edge cases

Written Dec 24, 2026.

## Edge cases

The biggest danger is flaky tests, since one test that fails at random makes a team stop trusting all of them. Most cases below exist to stop that, or to keep private data out of the repo.

### While recording

| Case | How it is handled |
| --- | --- |
| Password, card or token fields | Never saved. The test reads the value from an environment variable such as `TEST_PASSWORD` |
| Class names that change every build (CSS modules, hashed names) | Locators prefer test ids, roles and labels; a CSS fallback gets a warning in the output |
| Iframes, such as an embedded form | Steps save the frame path and the test uses `frameLocator`. Payment iframes are skipped with a warning |
| Shadow DOM (web components) | Open shadow roots work, since Playwright reaches into them. Closed ones get a warning |
| Canvas or WebGL apps (maps, editors, games) | Clicks are saved as positions, and the step is marked low confidence; screenshots do the checking |
| File uploads | The picked file cannot be read, so the test calls `setInputFiles` with a fixture path the user fills in |
| New tabs and sign in popups | The test waits for the new page event and carries on in it |
| Drag and drop, hover menus | Saved as pointer moves and written as `dragTo` or `hover` |
| Single page app route changes | History changes count as navigation and get a URL check |
| Cookie and consent banners | The dismiss click is a normal step, or the user saves a signed in state once |
| Sites with a strict content security policy | The main world script is injected by the extension, which page policies should not block. Verify on strict sites in Phase 1 |

### While replaying

| Case | How it is handled |
| --- | --- |
| Login needed | A setup step signs in once with a test account from environment variables and saves Playwright’s storage state |
| A request that is not in the saved HAR (new endpoint after a code change) | Default is to fail with a clear message naming the request; a flag lets it hit the live server |
| POST bodies with unique values (timestamps, request ids) | Matching ignores fields the user lists; a custom route handler replaces `routeFromHAR` when needed |
| WebSockets and live streams | Version 1 lets them reach the real server and warns; mocking comes later |
| Service workers serving cached answers | Tests run with service workers blocked, so every request passes the replay |
| Dates, timers and random ids | Clock frozen at the recording time, `Math.random` seeded |
| Spinners and animations | Animations off for screenshots; steps wait for the replayed requests to finish |
| Ads, A/B tests, live counters | The user marks regions to mask in the extension |
| Different language or time zone on the CI machine | Locale and time zone are copied from the recording into the test config |
| App runs on another port in CI | Tests use `baseURL` from config or an environment variable |

### Privacy and CI

| Case | How it is handled |
| --- | --- |
| Personal data inside saved responses (emails, names) | A scan before writing lists emails and token shaped strings and offers to redact them; Authorization and Cookie headers are always stripped |
| Fonts and rendering differ between a Mac and Linux CI | Baselines are made in the same Playwright Docker image the CI uses, through `update` |
| Very long sessions | A size cap with a prompt to split the flow into smaller tests |
| Old bundle after a schema change | The bundle carries its schema version and the generator upgrades it or explains why it cannot |
