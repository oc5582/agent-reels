import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { config } from './config.js';
import { store } from './db.js';
import { normalize, priorityOf } from './moment.js';
import { splitReport } from './splitter.js';
import { enqueue, resume, events } from './pipeline.js';
import { mountMcp } from './mcp.js';
import { startTelegram } from './telegram.js';
import { closeBrowser } from './render.js';
import { stopVoice } from './voice.js';
import * as brainrot from './brainrot.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// ---- auth: Bearer token, ?key=, or the cookie set when the feed is opened with ?key= ----
const safeEq = (a, b) => a && b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
function tokenOf(req) {
  const h = req.get('authorization') || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  if (req.query.key) return String(req.query.key);
  const c = (req.get('cookie') || '').split(/;\s*/).find(x => x.startsWith('ar_key='));
  return c ? decodeURIComponent(c.slice(7)) : '';
}
function auth(req, res, next) {
  if (safeEq(tokenOf(req), config.token)) return next();
  res.status(401).json({ error: 'Missing or wrong token. Use Authorization: Bearer <token> or ?key=<token>.' });
}

// ---- shared actions (used by REST, MCP and Telegram) ----
export function postMoment(input, opts = {}) {
  const m = normalize(input);
  const row = store.insertMoment(m, { priority: priorityOf(m), ...opts });
  enqueue(row.id);
  return { id: row.id, status: 'rendering', feed_url: `${config.publicUrl}/feed#${row.id}`, headline: m.headline };
}
export async function postReport(report, agent) {
  const reportId = crypto.randomUUID();
  const { moments, via } = await splitReport(report, agent);
  const posted = moments.map(m => postMoment(m, { reportId }));
  return { report_id: reportId, split_by: via, moments: posted };
}
export function feed() {
  const all = store.listMoments({ sinceHours: 48 });
  const rank = m => (m.answered_at ? -200 : 0) + (m.seen_at ? -100 : 0) + m.priority;
  const items = all.filter(m => m.render_state !== 'failed').sort((a, b) => rank(b) - rank(a) || a.created_at.slice(0, 13).localeCompare(b.created_at.slice(0, 13)) * -1 || a.created_at.localeCompare(b.created_at));
  return items.map(m => ({
    id: m.id, agent: m.agent, status: m.status, headline: m.headline, ask: m.ask ?? null, links: m.links ?? [],
    created_at: m.created_at, render_state: m.render_state, duration: m.duration, seen: !!m.seen_at, answered: !!m.answered_at,
    replies: store.repliesFor(m.id).map(r => ({ kind: r.kind, value: r.value, at: r.created_at })),
    video: m.render_state === 'ready' ? `/media/${m.id}.mp4` : null, poster: m.render_state === 'ready' ? `/media/${m.id}.jpg` : null,
  }));
}
export function reply(id, kind, value) {
  const m = store.getMoment(id);
  if (!m) throw Object.assign(new Error('No such moment'), { status: 404 });
  if (!['approve', 'reject', 'choice', 'text', 'ack'].includes(kind)) throw Object.assign(new Error('Bad reply kind'), { status: 400 });
  if (kind === 'choice' && !(m.ask?.options || []).includes(value)) throw Object.assign(new Error('Not one of the options'), { status: 400 });
  if (kind === 'text' && !String(value || '').trim()) throw Object.assign(new Error('Empty reply'), { status: 400 });
  const rid = store.addReply(id, kind, kind === 'text' ? String(value).slice(0, 2000) : value ?? null);
  events.emit('reply', { moment: m, kind, value });
  return { reply_id: rid };
}

// ---- REST API ----
const api = express.Router();
api.use(auth);
const wrap = fn => async (req, res) => {
  try { res.json(await fn(req, res)); }
  catch (e) { res.status(e.status || (e.name === 'ZodError' ? 400 : 500)).json({ error: e.name === 'ZodError' ? e.issues : e.message }); }
};
api.post('/moments', wrap(req => postMoment(req.body)));
api.post('/reports', wrap(req => {
  if (!req.body?.report) throw Object.assign(new Error('Body needs { agent, report }'), { status: 400 });
  return postReport(String(req.body.report), String(req.body.agent || 'My agent'));
}));
api.get('/feed', wrap(() => ({ items: feed() })));
api.get('/moments/:id', wrap(req => { const m = store.getMoment(req.params.id); if (!m) throw Object.assign(new Error('Not found'), { status: 404 }); return m; }));
api.post('/moments/:id/reply', wrap(req => reply(req.params.id, req.body?.kind, req.body?.value)));
api.post('/moments/:id/event', wrap(req => {
  const kind = String(req.body?.kind || '');
  if (!['view', 'complete', 'skip', 'share'].includes(kind)) throw Object.assign(new Error('Bad event'), { status: 400 });
  store.addEvent(req.params.id, kind, Number(req.body?.value) || null);
  if (kind === 'complete') store.markSeen(req.params.id);
  return { ok: true };
}));
api.get('/replies', wrap(req => ({ replies: store.takeReplies({ agent: req.query.agent || null, includeDelivered: req.query.all === '1' }) })));
// ---- settings (kept on the server, so they follow you across devices and reloads) ----
export function settings() { return { brainrot: store.kvGet('brainrot') === '1' }; }
api.get('/settings', wrap(() => settings()));
api.put('/settings', wrap(req => {
  if (typeof req.body?.brainrot !== 'boolean') throw Object.assign(new Error('Body needs { brainrot: true | false }'), { status: 400 });
  store.kvSet('brainrot', req.body.brainrot ? '1' : '0');
  if (req.body.brainrot) brainrot.prepare();   // first time on: fetch and cache the background clips
  return settings();
}));
// ---- brain rot mode background clips ----
api.get('/brainrot', wrap(() => brainrot.status()));
api.post('/brainrot/prepare', wrap(req => brainrot.prepare({ force: req.body?.force === true })));
app.use('/api', api);

// ---- media ----
app.get('/media/:file', auth, (req, res) => {
  const m = req.params.file.match(/^([0-9a-f-]{36})\.(mp4|jpg)$/);
  if (!m) return res.sendStatus(404);
  const f = path.join(config.dataDir, 'videos', `${m[1]}.${m[2]}`);
  if (!fs.existsSync(f)) return res.sendStatus(404);
  res.sendFile(f, { headers: { 'Cache-Control': 'private, max-age=86400' } });
});

app.get('/media/brainrot/:file', auth, (req, res) => {
  const m = req.params.file.match(/^(\d{1,3})\.mp4$/);
  const f = m && brainrot.clipFile(m[1]);
  if (!f || !fs.existsSync(f)) return res.sendStatus(404);
  res.sendFile(f, { headers: { 'Cache-Control': 'private, max-age=604800' } });
});

// ---- feed app ----
app.get('/', (req, res) => res.redirect('/feed'));
app.get('/feed', (req, res) => {
  if (req.query.key) {
    if (!safeEq(String(req.query.key), config.token)) return res.status(401).send('Wrong key');
    res.cookie('ar_key', config.token, { httpOnly: true, sameSite: 'lax', maxAge: 400 * 864e5, secure: config.publicUrl.startsWith('https') });
    return res.redirect('/feed');
  }
  if (!safeEq(tokenOf(req), config.token)) return res.status(401).sendFile(path.join(config.root, 'public', 'login.html'));
  res.sendFile(path.join(config.root, 'public', 'feed.html'));
});
app.use('/static', express.static(path.join(config.root, 'public'), { index: false }));
app.get('/healthz', (req, res) => res.json({ ok: true }));

mountMcp(app, auth, { postMoment, postReport, feed });

export function start() {
  return new Promise(resolve => {
    const server = app.listen(config.port, () => {
      console.log(`Agent Reels on ${config.publicUrl}`);
      console.log(`  Feed:  ${config.publicUrl}/feed?key=${config.token}`);
      console.log(`  MCP:   ${config.publicUrl}/mcp   (header Authorization: Bearer ${config.token})`);
      console.log(`  Voice: ${config.ttsProvider}   Splitter: ${config.anthropicKey ? 'Claude' : 'rules'}   Telegram: ${config.telegramToken ? 'on' : 'off'}`);
      resume();
      startTelegram({ reply });
      resolve(server);
    });
    server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${config.port} is already in use.` : e); process.exit(1); });
    const stop = async sig => {
      console.log(`${sig}: shutting down`);
      server.close(); stopVoice();
      await Promise.race([closeBrowser().catch(() => {}), new Promise(r => setTimeout(r, 3000))]);
      process.exit(0);
    };
    process.once('SIGTERM', () => stop('SIGTERM')); process.once('SIGINT', () => stop('SIGINT'));
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) start();
