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
- Use one agent name and spell it the same on every call.
- At the start of every run, call get_replies with that agent name first, and act on what the human answered.
- If you only have a written report, call post_report with the whole text instead.`;

// Tool descriptions: when to use it, inputs, what comes back, one example.
const POST_MOMENT = `Post one update to the human's feed. It becomes a narrated vertical reel of about 20 seconds, usually ready in 1 to 3 minutes.

When to use: once for each thing the human should know, usually at the end of a run. Use status "needs_you" with an ask when they must decide or do something, one decision per Moment. If all you have is a finished written report, use post_report instead.

Inputs:
- agent (required): your agent name, spelled the same on every call. get_replies finds answers by it.
- status (required): needs_you, problem, good, waiting or info.
- headline (required): the point in under 8 words, up to 70 characters.
- summary (required): 2 to 4 plain sentences, up to 600 characters. Never invent numbers.
- ask: { type, question, options }. type is approve (yes or no), choice (needs 2 to 4 options) or text (free answer).
- visual: a stat, checklist, progress or text graphic. Picked for you when left out.
- script: the exact spoken lines. Written from the summary when left out.
- links: up to 3 of { label, url }.
- sensitive: exact strings to hide on screen and never speak, such as addresses and account numbers. Never post passwords.
- context_ref: your own task id. It comes back with the reply.

Returns { id, status: "rendering", feed_url, headline } right away, without waiting for the video. The answer comes later, through get_replies.

Example: {"agent":"Inventory agent","status":"needs_you","headline":"Blue mugs run out in 9 days","summary":"Stock is down to 42 and about 5 sell each day.","ask":{"type":"approve","question":"Order 300 more now?"},"context_ref":"restock-04"}`;

const POST_REPORT = `Post a whole free-text report. It is split into up to 8 separate Moments, each with its own reel. The feed shows the ones that need the human first.

When to use: you already have a written progress report and can't easily break it up. Prefer post_moment when you can: you then control each headline, ask and context_ref.

Inputs:
- agent (required): your agent name, spelled the same on every call.
- report (required): the full text, 10 to 20,000 characters. Clear headings such as "NEEDS YOU" and "Done" help the split.

Returns { report_id, split_by, moments }. split_by is how it was split (built-in rules or Claude), and moments lists each Moment created as { id, status, feed_url, headline }.

Example: {"agent":"SEO agent","report":"NEEDS YOU\\n1. Approve the spring mug guide. The draft is ready.\\n\\nDONE\\n- 7 new recipe pages are in Google."}`;

const GET_REPLIES = `Get the human's answers to your Moments that you have not collected yet.

When to use: first thing in every run, before other work, then act on each answer. Always pass agent. Each reply is handed to its agent once, so act on it or save it in the same run.

Inputs:
- agent (always pass it): the exact name you post under. You get only your own replies, and only yours are marked collected. Without it you get every agent's open replies, once, and they stay open for the agents they belong to.
- include_delivered: true also returns replies you already collected, for example after a run that failed. Default false.

Returns { replies, note }, oldest first, up to 50 per call. Each reply has reply_id, moment_id, agent, headline, ask, kind, value, replied_at and context_ref. kind is one of:
- approve: yes.
- reject: no, or not now.
- choice: value is the option picked.
- text: value is what they typed or said.
- ack: they saw it and gave no answer.

Example: {"agent":"Inventory agent"} returns {"replies":[{"agent":"Inventory agent","headline":"Blue mugs run out in 9 days","kind":"approve","value":null,"context_ref":"restock-04", ...}]}`;

const LIST_MOMENTS = `List the Moments in the feed from the last 48 hours, from all agents, in feed order (up to 50).

When to use: to check that a reel finished rendering, to see whether the human has watched or answered it, or to avoid posting the same update twice. To collect answers, use get_replies: this tool does not mark anything as collected.

Inputs: none.

Returns { moments }. Each has id, agent, status, headline, ask, links, created_at, render_state (queued, rendering or ready), duration in seconds, seen, answered and replies. Moments whose video failed to render are left out.

Example: {} returns {"moments":[{"id":"...","agent":"SEO agent","status":"good","headline":"Google indexed 7 new pages","render_state":"ready","duration":18.4,"seen":true,"answered":false,"replies":[], ...}]}`;

const ok = obj => ({ content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }], structuredContent: obj });

export function build({ postMoment, postReport, feed }) {
  const server = new McpServer({ name: 'agent-reels', version: '0.1.1' }, { instructions: INSTRUCTIONS });
  server.registerTool('post_moment', {
    title: 'Post a Moment to the human\'s feed',
    description: POST_MOMENT,
    inputSchema: momentInput,
  }, async args => ok(postMoment(args)));

  server.registerTool('post_report', {
    title: 'Post a whole written report',
    description: POST_REPORT,
    inputSchema: {
      agent: z.string().min(1).max(60).describe('Your agent name, spelled the same on every call, e.g. "SEO agent"'),
      report: z.string().min(10).max(20000).describe('The full report as plain text or Markdown'),
    },
  }, async ({ agent, report }) => ok(await postReport(report, agent)));

  server.registerTool('get_replies', {
    title: 'Get the human\'s replies',
    description: GET_REPLIES,
    inputSchema: {
      agent: z.string().optional().describe('Always pass this: the exact agent name you post under'),
      include_delivered: z.boolean().optional().describe('true = also return replies you already collected. Default false'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ agent, include_delivered }) => {
    const replies = store.takeReplies({ agent: agent || null, includeDelivered: !!include_delivered });
    const notes = [];
    if (!replies.length) notes.push('No new replies.');
    if (!agent) notes.push('No agent name was given, so this covers every agent. Act only on replies to your own Moments, and pass agent next time.');
    return ok({ replies, note: notes.join(' ') || undefined });
  });

  server.registerTool('list_moments', {
    title: 'List recent Moments',
    description: LIST_MOMENTS,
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
