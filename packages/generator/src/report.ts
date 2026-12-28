import { type Bundle as SharedBundle } from 'reportthebug-bundle-schema';
import { EMBED_ID, readReportFile, type ReportFormat } from 'reportthebug-capture-core';
import { fromSharedBundle } from './shared.js';
import type { Bundle } from './schema.js';

export const REPORT_EMBED_ID = EMBED_ID;
export type { ReportFormat };

export interface BugEvidence {
  consoleErrors: { message: string; stack?: string }[];
  failedRequests: { method: string; url: string; status: number }[];
  graphqlErrors: { url: string; operation?: string; message: string }[];
  unsupportedFacts: string[];
  originChanged: boolean;
  noSteps: boolean;
}

export interface LoadedReport {
  format: ReportFormat;
  shared: SharedBundle;
  bundle: Bundle;
  evidence: BugEvidence;
  warnings: string[];
}

function isExtensionError(message: string, stack?: string): boolean {
  return /chrome-extension:\/\//i.test(message) || (stack ? /chrome-extension:\/\//i.test(stack) : false);
}

/** Read a ReportTheBug HTML, zip, JSON, or shared bundle object via capture-core's readReportFile(). */
export function readBugReport(input: Uint8Array | string | object, baseURL?: string): LoadedReport {
  const { bundle: shared, format, files } = readReportFile(input);

  const warnings: string[] = [];
  const unsupportedFacts: string[] = [];

  for (const nc of shared.meta.notCaptured) {
    unsupportedFacts.push(`Not captured: ${nc.what} (${nc.detail})`);
  }

  // Filter out browser extension errors.
  const consoleErrors: BugEvidence['consoleErrors'] = [];
  for (const c of shared.console) {
    if (c.level !== 'error') continue;
    const msg = c.message ?? '';
    if (isExtensionError(msg, c.stack)) {
      unsupportedFacts.push(`Excluded browser-extension error: ${msg.slice(0, 80)}`);
      continue;
    }
    consoleErrors.push({ message: msg, ...(c.stack ? { stack: c.stack } : {}) });
  }

  const failedRequests: BugEvidence['failedRequests'] = [];
  const graphqlErrors: BugEvidence['graphqlErrors'] = [];
  for (const n of shared.network) {
    if (n.type === 'websocket') {
      unsupportedFacts.push(`WebSocket entry not asserted automatically: ${n.url}`);
      continue;
    }
    if (n.status !== undefined && n.status >= 400) {
      failedRequests.push({ method: n.method.toUpperCase(), url: n.url, status: n.status });
    } else if (n.status === 200 && n.responseBody && n.responseBody.kind !== 'omitted' && n.responseBody.text) {
      try {
        const parsed = JSON.parse(n.responseBody.text) as { errors?: Array<{ message?: string }> };
        if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
          let operation: string | undefined;
          if (n.requestBody && n.requestBody.kind !== 'omitted' && n.requestBody.text) {
            try {
              const reqJson = JSON.parse(n.requestBody.text) as { operationName?: string };
              operation = reqJson.operationName;
            } catch {
              // ignore
            }
          }
          graphqlErrors.push({
            url: n.url,
            ...(operation ? { operation } : {}),
            message: parsed.errors[0]?.message ?? 'GraphQL error'
          });
        }
      } catch {
        // not JSON
      }
    }
  }

  const bundle = fromSharedBundle(shared, files);
  // Bug reports do not carry Playwright golden snapshot baselines; functional assertions check the bug evidence instead.
  for (const s of bundle.steps) delete s.checkpoint;
  const hasExplicitAction = shared.steps.some((s) => s.type !== 'scroll' && s.type !== 'submit');
  const hasEvidence = consoleErrors.length > 0 || failedRequests.length > 0 || graphqlErrors.length > 0;
  if (!hasExplicitAction && !hasEvidence) {
    throw new Error('This report has no usable steps and no bug evidence (console errors, failed requests, or GraphQL errors).');
  }
  let originChanged = false;
  if (baseURL) {
    try {
      const reportOrigin = new URL(shared.environment.url).origin;
      const targetOrigin = new URL(baseURL).origin;
      if (reportOrigin !== targetOrigin) {
        originChanged = true;
        warnings.push(`Report was captured on ${reportOrigin}; generated test uses baseURL ${targetOrigin} and keeps only the path.`);
        bundle.meta.startUrl = targetOrigin + new URL(shared.environment.url).pathname + new URL(shared.environment.url).search;
      }
    } catch {
      // ignore invalid URLs
    }
  }
  if (!hasExplicitAction) {
    warnings.push('Report had no recorded steps before the error; the test opens the page and checks only the captured evidence.');
  }
  if (!hasEvidence) {
    warnings.push('Report had no safe bug assertion (no console error, failed request, or GraphQL error); test is marked test.fixme until reviewed.');
  }
  for (const fact of unsupportedFacts) warnings.push(fact);

  return {
    format,
    shared,
    bundle,
    evidence: {
      consoleErrors,
      failedRequests,
      graphqlErrors,
      unsupportedFacts,
      originChanged,
      noSteps: !hasExplicitAction
    },
    warnings
  };
}
