// SPEC.md and its JSON Schema stay in step with each other and with what the app accepts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Ajv from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-spec-'));
const { normalize } = await import('../src/moment.js');

const schema = JSON.parse(fs.readFileSync(new URL('../schema/moment-0.1.schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
ajv.addSchema(schema);
const isMoment = ajv.compile(schema);
const isReply = ajv.getSchema('urn:agent-reels:moment:0.1#/$defs/reply');
const examples = [...fs.readFileSync(new URL('../SPEC.md', import.meta.url), 'utf8').matchAll(/```json\n([\s\S]*?)```/g)].map(m => JSON.parse(m[1]));

test('SPEC.md has the four examples (three Moments, one reply)', () => {
  assert.equal(examples.length, 4);
});

test('every SPEC.md example is valid against the schema, and the app accepts every Moment', () => {
  for (const ex of examples) {
    if (ex.answer) { assert.ok(isReply(ex), JSON.stringify(isReply.errors)); continue; }
    assert.ok(isMoment(ex), JSON.stringify(isMoment.errors));
    assert.doesNotThrow(() => normalize(ex), ex.headline);
  }
});

test('schema and app both reject what the spec forbids', () => {
  const base = { agent: 'Test agent', status: 'needs_you', headline: 'Pick a mug colour', summary: 'We need a colour for the spring run.' };
  const bad = [
    { ...base, status: 'urgent' },
    { ...base, headline: 'x'.repeat(71) },
    { ...base, ask: { type: 'choice', question: 'Which colour?' } },
    { ...base, ask: { type: 'choice', question: 'Which colour?', options: ['Blue'] } },
    { ...base, ask: { type: 'choice', question: 'Which colour?', options: ['A', 'B', 'C', 'D', 'E'] } },
    { ...base, links: [{ label: 'Shop', url: 'not a url' }] },
    { ...base, visual: { type: 'stat', label: 'mugs' } },
    { ...base, visual: { type: 'progress', done: ['x'.repeat(31)] } },
  ];
  for (const m of bad) {
    assert.equal(isMoment(m), false, 'schema accepted ' + JSON.stringify(m));
    assert.throws(() => normalize(m), 'app accepted ' + JSON.stringify(m));
  }
  const missing = { agent: 'A', status: 'info', headline: 'Hello' };
  assert.equal(isMoment(missing), false);
  assert.throws(() => normalize(missing));
});
