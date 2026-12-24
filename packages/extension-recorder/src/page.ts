// Main world script: the shared capture core sees the page's real fetch and XMLHttpRequest
// and passes each finished call to the content script.
import { createBridgeSender, installNetworkCapture } from 'reportthebug-capture-core';

declare global {
  interface Window {
    __clickspecPage?: boolean;
  }
}

export const BRIDGE_CHANNEL = 'clickspec';
const SKIP = ['/_next/', '_rsc=', '/@vite/', '/@fs/', '/__vite', 'hot-update', '/sockjs-node', 'favicon.ico'];

if (!window.__clickspecPage) {
  window.__clickspecPage = true;
  installNetworkCapture(window, createBridgeSender(window, BRIDGE_CHANNEL), {
    maxBodyBytes: 1_000_000,
    resources: false,
    ignoreUrl: (url) => !/^https?:/.test(url) || SKIP.some((s) => url.includes(s))
  });
}
