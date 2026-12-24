// Reply delivery is tracked per agent, and the MCP tools describe themselves properly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-replies-'));
// Start from a database made before per-agent delivery, so the upgrade is tested too.
const old = new DatabaseSync(path.join(process.env.DATA_DIR, 'agent-reels.db'));
old.exec(`CREATE TABLE replies (id TEXT PRIMARY KEY, moment_id TEXT NOT NULL, created_at TEXT NOT NULL, kind TEXT NOT NULL, value TEXT, delivered_at TEXT)`);
old.close();

const { store } = await import('../src/db.js');
const { normalize } = await import('../src/moment.js');
const { build } = await import('../src/mcp.js');

const client = new Client({ name: 'test', version: '0' });
const [a, b] = InMemoryTransport.createLinkedPair();
await Promise.all([build({ postMoment() {}, postReport() {}, feed: () => [] }).connect(a), client.connect(b)]);
const get = async args => (await client.callTool({ name: 'get_replies', arguments: args })).structuredContent;
const refs = r => r.replies.map(x => x.context_ref);
function answer(agent, ref) {
  const m = store.insertMoment(normalize({ agent, status: 'needs_you', headline: 'Pick one', summary: 'Please decide.', ask: { type: 'approve', question: 'Go ahead?' }, context_ref: ref }));
  store.addReply(m.id, 'approve', null);
}

test('two agents each collect their own replies, once', async () => {
  answer('Mug agent', 'mug-1'); answer('Plate agent', 'plate-1');
  assert.deepEqual(refs(await get({ agent: 'Mug agent' })), ['mug-1']);
  assert.deepEqual(refs(await get({ agent: 'Mug agent' })), []);
  assert.deepEqual(refs(await get({ agent: 'Plate agent' })), ['plate-1']);
  assert.deepEqual(refs(await get({ agent: 'Mug agent', include_delivered: true })), ['mug-1']);
});

test('a call without an agent name does not use up the replies of named agents', async () => {
  answer('Mug agent', 'mug-2'); answer('Plate agent', 'plate-2');
  const first = await get({});
  assert.deepEqual(refs(first), ['mug-2', 'plate-2'], 'open replies only, not the ones already collected');
  assert.match(first.note, /pass agent/);
  assert.deepEqual(refs(await get({})), [], 'the unnamed caller does not see them twice');
  assert.deepEqual(refs(await get({ agent: 'Mug agent' })), ['mug-2']);
  assert.deepEqual(refs(await get({ agent: 'Plate agent' })), ['plate-2']);
});

test('every tool says when to use it, its inputs, what it returns, and gives an example', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), ['get_replies', 'list_moments', 'post_moment', 'post_report']);
  for (const t of tools) {
    for (const part of ['When to use:', 'Inputs:', 'Returns', 'Example:']) assert.ok(t.description.includes(part), `${t.name}: ${part}`);
    for (const k of Object.keys(t.inputSchema.properties ?? {})) assert.match(t.description, new RegExp(`- ${k}\\b`), `${t.name}: input ${k}`);
  }
  assert.match(tools.find(t => t.name === 'get_replies').description, /Always pass agent/);
});

test('the example in the post_moment and post_report descriptions is accepted', async () => {
  const { tools } = await client.listTools();
  const ex = n => JSON.parse(tools.find(t => t.name === n).description.split('Example: ')[1]);
  assert.doesNotThrow(() => normalize(ex('post_moment')));
  const { splitRules } = await import('../src/splitter.js');
  const { agent, report } = ex('post_report');
  const ms = splitRules(report, agent);
  assert.equal(ms[0].status, 'needs_you');
  assert.ok(ms.length >= 2);
});
