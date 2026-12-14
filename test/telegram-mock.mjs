// Runs the Telegram integration against a fake Telegram API (no network needed).
// Usage: node test/telegram-mock.mjs   (needs a free port 8899 and 8788)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const calls = []; let updates = [];
const fake = http.createServer((req, res) => {
  let body = []; req.on('data', d => body.push(d)); req.on('end', () => {
    const method = req.url.split('/').pop();
    calls.push({ method, size: Buffer.concat(body).length, body: req.headers['content-type']?.includes('json') ? JSON.parse(Buffer.concat(body)) : null });
    let result = true;
    if (method === 'getUpdates') { result = updates; updates = []; }
    if (method === 'sendVideo') result = { message_id: 501 };
    if (method === 'sendMessage') result = { message_id: 900 };
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, result }));
  });
}).listen(8899);

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-tg-'));
process.env.TELEGRAM_API_BASE = 'http://localhost:8899';
process.env.TELEGRAM_BOT_TOKEN = 'TEST';
process.env.AGENT_REELS_TOKEN = 'secret-token';
process.env.PORT = '8788';
const { store } = await import('../src/db.js');
const { events } = await import('../src/pipeline.js');
const { normalize } = await import('../src/moment.js');
const { startTelegram } = await import('../src/telegram.js');
const replies = [];
startTelegram({ reply: (id, kind, value) => { replies.push({ id, kind, value }); return {}; } });

const wait = ms => new Promise(r => setTimeout(r, ms));
const chat = { id: 42 };
updates = [{ update_id: 1, message: { message_id: 1, chat, text: '/start wrong' } }, { update_id: 2, message: { message_id: 2, chat, text: '/start secret-token' } }];
await wait(300);
const m = store.insertMoment(normalize({ agent: 'A', status: 'needs_you', headline: 'Pick one', summary: 'Pick.', ask: { type: 'choice', question: 'Which?', options: ['Red', 'Blue'] } }));
const video = path.join(process.env.DATA_DIR, 'v.mp4'); fs.writeFileSync(video, 'fake');
store.setRender(m.id, { render_state: 'ready', video_path: video });
events.emit('ready', store.getMoment(m.id));
await wait(300);
updates = [{ update_id: 3, callback_query: { id: 'cb1', data: `r|${m.id}|c1`, message: { chat } } },
  { update_id: 4, message: { message_id: 3, chat, text: 'Blue, but only if cheap', reply_to_message: { message_id: 501 } } },
  { update_id: 5, message: { message_id: 4, chat: { id: 999 }, text: 'intruder', reply_to_message: { message_id: 501 } } }];
await wait(400);

const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) process.exitCode = 1; };
ok(store.kvGet('telegram_chat_id') === '42', 'chat linked only with the right token');
ok(calls.some(c => c.method === 'sendMessage' && /Open the link/.test(c.body?.text)), 'wrong token refused');
ok(calls.some(c => c.method === 'sendVideo' && c.size > 0), 'reel sent as a video');
ok(replies[0]?.kind === 'choice' && replies[0]?.value === 'Blue', 'button tap becomes a choice reply');
ok(replies[1]?.kind === 'text' && /only if cheap/.test(replies[1]?.value), 'reply-to-video becomes a text reply');
ok(replies.length === 2, 'messages from other chats are ignored');
fake.close(); process.exit();
