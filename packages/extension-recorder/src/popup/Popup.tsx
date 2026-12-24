import { useEffect, useState } from 'react';
import { Badge } from 'raditail/badge';
import { Button } from 'raditail/button';
import { Card, CardContent, CardHeader, CardTitle } from 'raditail/card';
import { Input } from 'raditail/input';

interface Status {
  recording: boolean;
  name: string;
  steps: number;
  requests: number;
  maskRegions: string[];
  maskSelectors: string[];
  warnings: string[];
}

type Action = 'start' | 'stop' | 'checkpoint' | 'export' | 'status' | 'pick-mask' | 'pick-secret';

async function ask<T>(action: Action, extra: Record<string, unknown> = {}): Promise<T> {
  return (await chrome.runtime.sendMessage({ type: 'popup', action, ...extra })) as T;
}

async function allowSite(): Promise<{ tabId: number } | { error: string }> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/.test(tab.url)) return { error: 'Open the web app you want to record first.' };
  const origin = `${new URL(tab.url).origin}/*`;
  const granted = await chrome.permissions.request({ origins: [origin] });
  if (!granted) return { error: 'clickspec needs access to this site to record it. Nothing is sent anywhere.' };
  return { tabId: tab.id };
}

export function Popup() {
  const [status, setStatus] = useState<Status | undefined>();
  const [name, setName] = useState('my flow');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = async () => setStatus(await ask<Status>('status'));
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 1000);
    return () => clearInterval(timer);
  }, []);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      const r = (await fn()) as { ok?: boolean; error?: string } | undefined;
      if (r && r.ok === false && r.error) setError(r.error);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const start = () =>
    run(async () => {
      const allowed = await allowSite();
      if ('error' in allowed) return { ok: false, error: allowed.error };
      return ask('start', { name, tabId: allowed.tabId });
    });

  const recording = status?.recording ?? false;
  return (
    <Card className="w-80 rounded-none border-0 shadow-none">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-base">clickspec</CardTitle>
        <Badge colorScheme={recording ? 'destructive' : 'secondary'}>{recording ? 'Recording' : 'Idle'}</Badge>
      </CardHeader>
      <CardContent className="space-y-3">
        {!recording && (
          <label className="block space-y-1 text-sm">
            <span>Flow name</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Flow name" />
          </label>
        )}
        <p className="text-sm text-muted-foreground">
          {status ? `${status.steps} steps, ${status.requests} requests` : 'Loading'}
        </p>
        <div className="grid grid-cols-2 gap-2">
          {recording ? (
            <Button colorScheme="destructive" disabled={busy} onClick={() => void run(() => ask('stop'))}>
              Stop
            </Button>
          ) : (
            <Button colorScheme="primary" disabled={busy} onClick={() => void start()}>
              Start
            </Button>
          )}
          <Button variant="outline" disabled={busy || !status?.steps} onClick={() => void run(() => ask('export'))}>
            Export
          </Button>
          <Button variant="outline" disabled={!recording || busy} onClick={() => void run(() => ask('checkpoint'))}>
            Add screen check
          </Button>
          <Button variant="outline" disabled={!recording || busy} onClick={() => void run(() => ask('pick-mask'))}>
            Ignore a region
          </Button>
          <Button variant="outline" className="col-span-2" disabled={!recording || busy} onClick={() => void run(() => ask('pick-secret'))}>
            Mark a secret field
          </Button>
        </div>
        {status && (status.maskRegions.length > 0 || status.maskSelectors.length > 0) && (
          <p className="text-xs text-muted-foreground">
            {status.maskRegions.length} ignored region(s), {status.maskSelectors.length} secret field(s)
          </p>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {status?.warnings.slice(-3).map((w) => (
          <p key={w} className="text-xs text-warning">
            {w}
          </p>
        ))}
        <p className="text-xs text-muted-foreground">Everything stays on this computer. Export saves a zip to your Downloads folder.</p>
      </CardContent>
    </Card>
  );
}
