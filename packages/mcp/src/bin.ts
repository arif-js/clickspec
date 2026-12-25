import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, SERVER_VERSION } from './server.js';

const HELP = `clickspec-mcp: local MCP server for clickspec, over stdio

Usage:
  clickspec-mcp [--root <project folder>] [--test-dir tests/clickspec]
  clickspec-mcp --version
  clickspec-mcp --help

--root is the project to work in. The default is the current folder.
An MCP client starts this command for you. Nothing is uploaded anywhere.`;

function readOptions() {
  try {
    return parseArgs({
      args: process.argv.slice(2),
      options: {
        root: { type: 'string' },
        'test-dir': { type: 'string' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' }
      }
    }).values;
  } catch (e) {
    console.error(`${(e as Error).message}\n\n${HELP}`);
    process.exit(2);
  }
}

const values = readOptions();
if (values.help || values.version) {
  console.log(values.help ? HELP : SERVER_VERSION);
  process.exit(0);
}

const server = createServer({ root: values.root ?? process.cwd(), ...(values['test-dir'] ? { testDir: values['test-dir'] } : {}) });
await server.connect(new StdioServerTransport());
