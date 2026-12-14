// MCP endpoint (Streamable HTTP, stateless) so any Claude agent can post Moments and read replies.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { momentInput } from './moment.js';
import { store } from './db.js';

const INSTRUCTIONS = `Agent Reels turns your updates into short narrated vertical videos ("reels") in your human's feed, and returns their answers.
How to use it well:
- Post one Moment per thing the human should know. A daily report is usually 2 to 5 Moments.
- Anything that needs the human gets status "needs_you" and an "ask" (approve, choice or text). Keep one decision per Moment.
- Headline = the point in under 8 words. Summary = 2 to 4 plain sentences. Never invent numbers.
- Add a "visual" when it helps: stat (one big number), checklist (what is done vs. open), progress (done and pending items).
- Put addresses, phone numbers or account details in "sensitive" so they are hidden and never spoken.
- At the start of every run, call get_replies first and act on what the human answered.
- If you only have a written report, call post_report with the whole text instead.`;

const ok = obj => ({ content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }], structuredContent: obj });

export function build({ postMoment, postReport, feed }) {
  const server = new McpServer({ name: 'agent-reels', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  server.registerTool('post_moment', {
    title: 'Post a Moment to the human\'s feed',
    description: 'Post one update. It becomes a ~20 second narrated reel in the human\'s feed (ready in about 2 minutes). Use status needs_you + ask when they must decide something.',
    inputSchema: momentInput,
  }, async args => ok(postMoment(args)));

  server.registerTool('post_report', {
    title: 'Post a whole written report',
    description: 'Send a full free-text progress report. It is split into Moments automatically (needs-you items first). Prefer post_moment when you can structure updates yourself.',
    inputSchema: { agent: z.string().min(1).max(60), report: z.string().min(10).max(20000) },
  }, async ({ agent, report }) => ok(await postReport(report, agent)));

  server.registerTool('get_replies', {
    title: 'Get the human\'s replies',
    description: 'Returns answers the human gave in the feed (approve, reject, a chosen option, or a typed/voice text reply) that you have not collected yet. Call at the start of each run.',
    inputSchema: { agent: z.string().optional().describe('Only replies to Moments posted under this agent name'),
      include_delivered: z.boolean().optional().describe('Also return replies you already collected') },
    annotations: { readOnlyHint: false },
  }, async ({ agent, include_delivered }) => {
    const replies = store.takeReplies({ agent: agent || null, includeDelivered: !!include_delivered });
    return ok({ replies, note: replies.length ? undefined : 'No new replies.' });
  });

  server.registerTool('list_moments', {
    title: 'List recent Moments',
    description: 'Recent Moments with render state, whether the human has watched and answered them.',
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => ok({ moments: feed().map(({ video, poster, ...m }) => m) }));
  return server;
}

export function mountMcp(app, auth, actions) {
  app.post('/mcp', auth, async (req, res) => {
    const server = build(actions);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close(); server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error('[mcp]', e);
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
    }
  });
  const notAllowed = (req, res) => res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
  app.get('/mcp', notAllowed); app.delete('/mcp', notAllowed);
}
