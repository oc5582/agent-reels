// MCP over stdio, for clients that start the server themselves (e.g. Claude Desktop, MCP directories).
// The feed still runs over HTTP (default port 8787) so the human can watch and answer.
// stdout carries MCP messages only, so all logging goes to stderr.
console.log = console.info = (...a) => console.error(...a);

const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
const { start, postMoment, postReport, feed } = await import('./server.js');
const { build } = await import('./mcp.js');

await start();
const server = build({ postMoment, postReport, feed });
await server.connect(new StdioServerTransport());
console.error('MCP on stdio is ready.');

// The client closed the pipe: shut down like on Ctrl+C.
process.stdin.on('close', () => process.emit('SIGTERM', 'SIGTERM'));
