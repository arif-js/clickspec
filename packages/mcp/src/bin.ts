import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: { root: { type: 'string' }, 'test-dir': { type: 'string' } }
});

const server = createServer({ root: values.root ?? process.cwd(), ...(values['test-dir'] ? { testDir: values['test-dir'] } : {}) });
await server.connect(new StdioServerTransport());
