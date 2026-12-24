// Runs Next.js with telemetry off. A script, because `NAME=1 next build` does not work on Windows.
process.env.NEXT_TELEMETRY_DISABLED = '1';
await import('next/dist/bin/next');
