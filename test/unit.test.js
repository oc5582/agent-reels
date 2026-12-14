import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-test-'));
const { makeRedactor, redactMoment } = await import('../src/redact.js');
const { speakable, buildScript } = await import('../src/script.js');
const { splitRules } = await import('../src/splitter.js');
const { normalize, priorityOf, fitLine, TEXT_LINE_MAX } = await import('../src/moment.js');
const report = f => fs.readFileSync(new URL(`./reports/${f}.txt`, import.meta.url), 'utf8');

test('phone numbers are masked on screen and never spoken', () => {
  const r = makeRedactor();
  assert.equal(r.show('Call 212-555-0199 today'), 'Call •••-•••-0199 today');
  assert.equal(r.say('Call 212-555-0199 today'), 'Call your phone number today');
});

test('street addresses and custom sensitive strings are hidden', () => {
  const r = makeRedactor(['Unit 4B']);
  assert.match(r.show('Ship to 123 King Street W, Unit 4B'), /address hidden/);
  assert.doesNotMatch(r.show('Ship to 123 King Street W, Unit 4B'), /Unit 4B/);
  assert.doesNotMatch(r.say('Ship to 123 King Street W'), /123/);
});

test('API keys are hidden', () => {
  assert.equal(makeRedactor().show('key sk-ant-abcdefghijklmnop1234'), 'key ••••••');
});

test('redactMoment keeps link URLs but masks visible text', () => {
  const { screen } = redactMoment({ headline: 'Call 212-555-0199', summary: 'x', links: [{ label: 'Form', url: 'https://example.com/a' }] });
  assert.equal(screen.links[0].url, 'https://example.com/a');
  assert.match(screen.headline, /•••/);
});

test('speakable expands dates, acronyms, domains and links', () => {
  assert.equal(speakable('Due Dec 1'), 'Due December 1st');
  assert.equal(speakable('the FNSKU guide'), 'the F N S K U guide');
  assert.equal(speakable('see example-shop.com'), 'see example-shop dot com');
  assert.equal(speakable('open https://x.com/a?b=1 now'), 'open the link now');
  assert.equal(speakable('~2 min'), 'about 2 minutes');
});

test('script starts with a hook, ends with the question, stays short', () => {
  const m = normalize({ agent: 'A', status: 'needs_you', headline: 'Licence needed', summary: 'They need the licence. They hold the application until Jan 4. I told them you would send it.', ask: { type: 'approve', question: 'Can you send it today?' } });
  const s = buildScript(m);
  assert.match(s.lines[0].say, /needs you/);
  assert.equal(s.lines.at(-1).caption, 'Can you send it today?');
  assert.equal(s.askLine, s.lines.length - 1);
  assert.ok(s.lines.map(l => l.say).join(' ').split(/\s+/).length <= 120);
});

test('needs-you moments rank above good news', () => {
  const a = normalize({ agent: 'A', status: 'needs_you', headline: 'Decide', summary: 'Please decide.', ask: { type: 'approve', question: 'Go ahead?' } });
  const b = normalize({ agent: 'A', status: 'good', headline: 'Won', summary: 'We won.' });
  assert.ok(priorityOf(a) > priorityOf(b));
});

test('choice asks need at least two options', () => {
  assert.throws(() => normalize({ agent: 'A', status: 'needs_you', headline: 'Pick', summary: 'Pick one.', ask: { type: 'choice', question: 'Which?', options: ['One'] } }));
});

test('rank headlines get a "#1" stat, not a date number', () => {
  const m = normalize({ agent: 'A', status: 'good', headline: 'Our July 1 article now ranks #1 on Google.ca', summary: 'It ranks first.' });
  assert.equal(m.visual.type, 'stat');
  assert.equal(m.visual.value, '#1');
});

test('text cards keep sentences whole, or end at a clause break, never mid-phrase', () => {
  const long = 'Less than a minute later the mail provider reported a spam complaint on our Dec 6 email, and the sender blocked the address, so no email from us can reach the client.';
  const m = normalize({ agent: 'A', status: 'needs_you', headline: 'Email blocked', summary: `First line. ${long} Last line.` });
  assert.equal(m.visual.type, 'text');
  assert.equal(m.visual.lines[1], long, 'a 160-character sentence stays whole');
  const longer = 'The supplier confirmed the order, shipped the first pallet on Monday, and expects the second pallet to leave the warehouse later this week once the customs papers arrive from the broker.';
  assert.equal(fitLine(longer), 'The supplier confirmed the order, shipped the first pallet on Monday.');
  const noBreaks = 'word '.repeat(50).trim();
  assert.ok(fitLine(noBreaks).endsWith('…') && fitLine(noBreaks).length <= TEXT_LINE_MAX);
});

test('splitter: morning report puts both NEEDS YOU items first and recaps the rest', () => {
  const ms = splitRules(report('morning'), 'Agent');
  assert.equal(ms[0].status, 'needs_you');
  assert.match(ms[0].headline, /Shop Finder Directory/);
  assert.equal(ms[1].status, 'needs_you');
  assert.ok(ms.some(m => m.visual?.type === 'checklist' && m.visual.items.length === 5), 'still-open list becomes a checklist');
  assert.ok(ms.some(m => m.visual?.type === 'progress'), 'routine sections become one recap');
  assert.ok(ms.length <= 6);
});

test('splitter: tonight report finds the ranking win and the ad decision', () => {
  const ms = splitRules(report('tonight'), 'Agent');
  assert.ok(ms.some(m => m.status === 'good' && /#1/.test(m.headline)));
  const ad = ms.find(m => /Coffee Corner Podcast/.test(m.headline));
  assert.equal(ad.status, 'needs_you');
  assert.equal(ad.ask.type, 'choice');
});

// ---- brain rot mode ----
const { pickMp4, loopArgs, manifest, pageId, OUT } = await import('../src/brainrot.js');

test('brain rot manifest: 10 clips, links only, known free licences', () => {
  assert.equal(manifest.clips.length, 10);
  assert.deepEqual(manifest.clips.map(c => c.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (const c of [...manifest.clips, ...manifest.clips.filter(c => c.backup).map(c => c.backup)]) {
    assert.match(c.source, /^https:\/\/(pixabay\.com\/videos|mixkit\.co\/free-stock-video)\/[a-z0-9-]+-\d+\/$/);
    assert.ok(manifest.licences[c.licence], `licence ${c.licence} is described`);
    assert.ok(!/\.mp4/i.test(c.source), 'no direct file links committed');
  }
  assert.equal(pageId(manifest.clips[6].source), '47351');
});

test('brain rot: picks the clip\'s own 720p file from its page, not a related video', () => {
  const mixkit = `<video src="https://assets.mixkit.co/videos/99999/99999-720.mp4"></video>
    <source src="https://assets.mixkit.co/videos/47351/47351-360.mp4"><source src="https://assets.mixkit.co/videos/47351/47351-720.mp4">`;
  assert.equal(pickMp4(mixkit, 'https://mixkit.co/free-stock-video/hands-of-a-woman-playing-with-purple-slime-47351/'),
    'https://assets.mixkit.co/videos/47351/47351-720.mp4');
  const escapedJson = `{"url":"https:\\/\\/cdn.pixabay.com\\/video\\/2025\\/01\\/01\\/317591_large.mp4","m":"https:\\/\\/cdn.pixabay.com\\/video\\/2025\\/01\\/01\\/317591_medium.mp4"}`;
  assert.equal(pickMp4(escapedJson, 'https://pixabay.com/videos/stickman-running-adventure-escape-317591/'),
    'https://cdn.pixabay.com/video/2025/01/01/317591_medium.mp4');
  assert.equal(pickMp4('<p>nothing here</p>', 'https://pixabay.com/videos/x-1/'), null);
  assert.equal(pickMp4('<a href="https://x.test/a-720.mp4"></a><a href="https://x.test/b.mp4"></a>', 'https://pixabay.com/videos/x-555/'), null,
    'several files, none of them this clip: refuse to guess');
});

test('brain rot: crops to the bottom-half shape and loops with a cross-fade', () => {
  const wide = loopArgs({ input: 'in', output: 'out', width: 1920, height: 1080, duration: 31.2 });
  const graph = wide.args[wide.args.indexOf('-filter_complex') + 1];
  assert.match(graph, /crop=1214:1080,/, '16:9 source cropped to 9:8 (even sizes)');
  assert.match(graph, new RegExp(`scale=${OUT.w}:${OUT.h}`));
  assert.match(graph, /xfade=transition=fade:duration=0\.600:offset=18\.800/, 'capped at 20 s, fade into the start');
  assert.equal(wide.seconds.toFixed(1), '19.4');
  assert.ok(wide.args.includes('-an'), 'muted');
  const tall = loopArgs({ input: 'in', output: 'out', width: 1080, height: 1920, duration: 6 });
  const g2 = tall.args[tall.args.indexOf('-filter_complex') + 1];
  assert.match(g2, /crop=1080:960,/, 'portrait source keeps full width');
  assert.match(g2, /duration=0\.600:offset=4\.800/, 'a 6 s clip still loops');
});
