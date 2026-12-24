import type { Bundle, Har, Step, Target } from './schema.js';

const SECRET_AUTOCOMPLETE = /^(cc-|current-password|new-password|one-time-code)/;
const SECRET_NAME = /(pass(word)?|secret|token|api[-_ ]?key|otp|cvv|cvc|card)/i;

/** True when a field's value must never be saved. */
export function isSecretTarget(target: Target | undefined): boolean {
  if (!target) return false;
  if (target.masked) return true;
  if (target.inputType === 'password') return true;
  if (target.autocomplete && SECRET_AUTOCOMPLETE.test(target.autocomplete.trim().toLowerCase())) return true;
  return false;
}

/** Build an environment variable name such as TEST_PASSWORD from a field's best label. */
export function envNameFor(target: Target | undefined, fallback = 'SECRET'): string {
  let base = fallback;
  if (target) {
    if (target.inputType === 'password' || /password/.test(target.autocomplete ?? '')) base = 'PASSWORD';
    else if (/^cc-number/.test(target.autocomplete ?? '')) base = 'CARD_NUMBER';
    else if (/^cc-csc/.test(target.autocomplete ?? '')) base = 'CARD_CVC';
    else if (/^cc-exp/.test(target.autocomplete ?? '')) base = 'CARD_EXPIRY';
    else if (/^cc-name/.test(target.autocomplete ?? '')) base = 'CARD_NAME';
    else {
      const named = target.candidates.find((c) => c.kind === 'label' || c.kind === 'testid' || c.kind === 'placeholder' || (c.kind === 'role' && c.name));
      const label = named ? (named.kind === 'role' ? named.name ?? '' : named.value) : '';
      if (label) base = label;
    }
  }
  const cleaned = base
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  return `TEST_${cleaned || fallback}`;
}

/** Remove any secret value from a step and point it at an environment variable instead. */
export function maskStep(step: Step): Step {
  if (step.type !== 'fill' && step.type !== 'press') return step;
  if (step.type === 'fill' && (isSecretTarget(step.target) || step.secretEnv)) {
    const { value: _drop, ...rest } = step;
    return { ...rest, secretEnv: step.secretEnv ?? envNameFor(step.target) };
  }
  return step;
}

export const STRIPPED_REQUEST_HEADERS = ['authorization', 'cookie', 'proxy-authorization', 'x-api-key', 'x-auth-token', 'x-csrf-token'];
export const STRIPPED_RESPONSE_HEADERS = ['set-cookie', 'www-authenticate'];

export function stripHarHeaders(har: Har): Har {
  return {
    log: {
      ...har.log,
      entries: har.log.entries.map((e) => ({
        ...e,
        request: { ...e.request, headers: e.request.headers.filter((h) => !STRIPPED_REQUEST_HEADERS.includes(h.name.toLowerCase())), cookies: [] },
        response: { ...e.response, headers: e.response.headers.filter((h) => !STRIPPED_RESPONSE_HEADERS.includes(h.name.toLowerCase())), cookies: [] }
      }))
    }
  };
}

/** Make sure no secret values and no auth headers can be written into a bundle. */
export function sanitizeBundle(bundle: Bundle): Bundle {
  const secretValues = new Set<string>();
  for (const s of bundle.steps) {
    if (s.type === 'fill' && (isSecretTarget(s.target) || s.secretEnv) && s.value) secretValues.add(s.value);
  }
  const steps = bundle.steps.map(maskStep);
  const har = maskValuesInHar(stripHarHeaders(bundle.har), secretValues);
  return { ...bundle, steps, har };
}

/** Replace each given value with *** anywhere in the HAR. Replay treats *** fields as matching any value. */
export function maskValuesInHar(har: Har, values: Iterable<string>): Har {
  let text = JSON.stringify(har);
  let changed = false;
  for (const v of values) {
    if (v.length < 3) continue;
    const jsonEscaped = JSON.stringify(v).slice(1, -1);
    const doubleEscaped = JSON.stringify(jsonEscaped).slice(1, -1);
    for (const form of [doubleEscaped, jsonEscaped, encodeURIComponent(v)]) {
      if (text.includes(form)) {
        text = text.split(form).join('***');
        changed = true;
      }
    }
  }
  return changed ? (JSON.parse(text) as Har) : har;
}

export interface ScanFinding {
  kind: 'email' | 'token' | 'jwt';
  entry: number;
  where: 'request' | 'response';
  url: string;
  sample: string;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
const TOKEN = /\b(?:sk|pk|ghp|gho|xox[abp]|AKIA)[A-Za-z0-9_-]{12,}\b|\b[a-f0-9]{40,}\b/g;

function mask(sample: string): string {
  if (sample.length <= 6) return '***';
  return `${sample.slice(0, 3)}***${sample.slice(-2)}`;
}

/** List emails and token shaped strings inside request and response bodies. */
export function scanHar(har: Har): ScanFinding[] {
  const out: ScanFinding[] = [];
  har.log.entries.forEach((e, i) => {
    const parts: [ScanFinding['where'], string | undefined][] = [
      ['request', e.request.postData?.text],
      ['response', e.response.content.text]
    ];
    for (const [where, text] of parts) {
      if (!text) continue;
      for (const [kind, re] of [
        ['jwt', JWT],
        ['email', EMAIL],
        ['token', TOKEN]
      ] as const) {
        for (const m of text.matchAll(re)) out.push({ kind, entry: i, where, url: e.request.url, sample: mask(m[0]) });
      }
    }
  });
  return out;
}

/** Replace emails and tokens in bodies with safe placeholders. */
export function redactHar(har: Har): Har {
  const fix = (t: string | undefined) =>
    t === undefined
      ? t
      : t.replace(JWT, 'redacted.jwt.token').replace(EMAIL, 'user@example.com').replace(TOKEN, 'redacted-token');
  return {
    log: {
      ...har.log,
      entries: har.log.entries.map((e) => ({
        ...e,
        request: { ...e.request, ...(e.request.postData ? { postData: { ...e.request.postData, text: fix(e.request.postData.text) ?? '' } } : {}) },
        response: { ...e.response, content: { ...e.response.content, ...(e.response.content.text !== undefined ? { text: fix(e.response.content.text) } : {}) } }
      }))
    }
  };
}
