<img src="https://raw.githubusercontent.com/arif-js/clickspec/main/docs/media/icon.png" alt="clickspec icon: a computer mouse with its left button pressed and a check mark" width="112" height="112">

# clickspec-generator

The part of [clickspec](https://github.com/arif-js/clickspec) that turns a browser recording into a Playwright test, with the saved network calls and screenshot checks.

Most people want the [`clickspec`](https://www.npmjs.com/package/clickspec) command line tool, which uses this package. Use this one to build your own tool on top.

## Install

You need Node.js 20 or newer.

```
npm install clickspec-generator
```

## Use

```js
import { readFileSync } from 'node:fs';
import { readBundle, writeProject } from 'clickspec-generator';

const recording = readBundle(new Uint8Array(readFileSync('checkout.zip')));
const result = writeProject(recording, { root: process.cwd() });
console.log(result);
```

- `readBundle(data)` reads and checks a recording zip. It throws an error when the file is not a valid recording.
- `writeProject(recording, options)` writes the test, the saved network calls, a helper file and a Playwright config under `tests/clickspec` in `root`. It does not run the test.
- `generateTest(recording, options)` returns the test code without writing any file.

Passwords, card numbers and marked fields become environment variables. Authorization and Cookie headers are removed.

## License

MIT
