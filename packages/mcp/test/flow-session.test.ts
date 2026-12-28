import { describe, expect, it } from 'vitest';
import { checkAllowedOrigin, FlowSessionManager, isSecretFieldInfo } from '../src/flow-session.js';

describe('v2 phase 2: agent flow session guards', () => {
  it('allows only configured origins', () => {
    const allowed = new Set(['http://localhost:4173']);
    expect(() => checkAllowedOrigin('http://localhost:4173/settings', allowed)).not.toThrow();
    expect(() => checkAllowedOrigin('https://evil.example/steal', allowed)).toThrow(/not in allowOrigins/);
  });

  it('detects password, card, and marked secret fields', () => {
    expect(isSecretFieldInfo({ inputType: 'password' })).toBe(true);
    expect(isSecretFieldInfo({ autocomplete: 'cc-number' })).toBe(true);
    expect(isSecretFieldInfo({ name: 'API key' })).toBe(true);
    expect(isSecretFieldInfo({ marked: true, name: 'Custom' })).toBe(true);
    expect(isSecretFieldInfo({ inputType: 'text', name: 'Todo title' })).toBe(false);
  });

  it('cancel_flow is a no-op when no session is active', async () => {
    const mgr = new FlowSessionManager(process.cwd());
    expect(await mgr.cancelFlow()).toEqual({ closed: false });
    await expect(mgr.pageSnapshot()).rejects.toThrow(/No active flow session/);
  });
});
