// Minimal MCP client: node test/mcp-client.mjs <tool> '<json args>'
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const [tool, args = '{}'] = process.argv.slice(2);
const url = new URL((process.env.AGENT_REELS_URL || 'http://localhost:8787') + '/mcp');
const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${process.env.AGENT_REELS_TOKEN}` } } });
const client = new Client({ name: 'test-agent', version: '0.0.1' });
await client.connect(transport);
if (!tool) { const t = await client.listTools(); console.log(t.tools.map(x => x.name).join(', ')); }
else { const r = await client.callTool({ name: tool, arguments: JSON.parse(args) }); console.log(r.content[0].text); }
await client.close();
