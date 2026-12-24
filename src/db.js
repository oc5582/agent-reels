// SQLite storage (node:sqlite, built into Node 22.13+). One file, no native deps.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

fs.mkdirSync(config.dataDir, { recursive: true });
const db = new DatabaseSync(path.join(config.dataDir, 'agent-reels.db'));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS moments (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  agent TEXT NOT NULL,
  status TEXT NOT NULL,
  headline TEXT NOT NULL,
  body TEXT NOT NULL,            -- full normalized moment JSON
  report_id TEXT,
  priority REAL NOT NULL DEFAULT 0,
  render_state TEXT NOT NULL DEFAULT 'queued',  -- queued | rendering | ready | failed
  render_error TEXT,
  video_path TEXT,
  duration REAL,
  seen_at TEXT,
  answered_at TEXT
);
CREATE TABLE IF NOT EXISTS replies (
  id TEXT PRIMARY KEY,
  moment_id TEXT NOT NULL REFERENCES moments(id),
  created_at TEXT NOT NULL,
  kind TEXT NOT NULL,            -- approve | reject | choice | text | ack
  value TEXT,
  delivered_at TEXT,             -- collected by the agent that asked
  unnamed_at TEXT                -- handed to a caller that gave no agent name
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  moment_id TEXT,
  created_at TEXT NOT NULL,
  kind TEXT NOT NULL,            -- view | complete | skip | share
  value REAL
);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
`);

// Databases made before unnamed_at existed get the column added.
if (!db.prepare('PRAGMA table_info(replies)').all().some(c => c.name === 'unnamed_at')) db.exec('ALTER TABLE replies ADD COLUMN unnamed_at TEXT');

const now = () => new Date().toISOString();
const row2moment = r => r && ({ ...JSON.parse(r.body), id: r.id, created_at: r.created_at, priority: r.priority,
  render_state: r.render_state, render_error: r.render_error, video_path: r.video_path, duration: r.duration,
  seen_at: r.seen_at, answered_at: r.answered_at, report_id: r.report_id });

export const store = {
  insertMoment(m, { reportId = null, priority = 0 } = {}) {
    const id = randomUUID();
    db.prepare(`INSERT INTO moments (id, created_at, agent, status, headline, body, report_id, priority)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, now(), m.agent, m.status, m.headline, JSON.stringify(m), reportId, priority);
    return this.getMoment(id);
  },
  getMoment(id) { return row2moment(db.prepare('SELECT * FROM moments WHERE id = ?').get(id)); },
  setRender(id, fields) {
    const keys = Object.keys(fields);
    db.prepare(`UPDATE moments SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map(k => fields[k]), id);
  },
  listMoments({ sinceHours = 36, includeSeen = true, limit = 50 } = {}) {
    const since = new Date(Date.now() - sinceHours * 3600e3).toISOString();
    const rows = db.prepare(`SELECT * FROM moments WHERE created_at >= ? ${includeSeen ? '' : 'AND seen_at IS NULL'}
      ORDER BY created_at DESC LIMIT ?`).all(since, limit);
    return rows.map(row2moment);
  },
  queued() { return db.prepare(`SELECT id FROM moments WHERE render_state IN ('queued','rendering') ORDER BY created_at`).all().map(r => r.id); },
  markSeen(id) { db.prepare('UPDATE moments SET seen_at = COALESCE(seen_at, ?) WHERE id = ?').run(now(), id); },
  addEvent(momentId, kind, value = null) {
    db.prepare('INSERT INTO events (moment_id, created_at, kind, value) VALUES (?, ?, ?, ?)').run(momentId, now(), kind, value);
  },
  addReply(momentId, kind, value) {
    const id = randomUUID();
    db.prepare('INSERT INTO replies (id, moment_id, created_at, kind, value) VALUES (?, ?, ?, ?, ?)').run(id, momentId, now(), kind, value ?? null);
    if (kind !== 'ack') db.prepare('UPDATE moments SET answered_at = COALESCE(answered_at, ?) WHERE id = ?').run(now(), momentId);
    this.markSeen(momentId);
    return id;
  },
  repliesFor(momentId) { return db.prepare('SELECT * FROM replies WHERE moment_id = ? ORDER BY created_at').all(momentId); },
  // Replies not collected yet. Delivery is tracked per agent: only a call that names the agent marks
  // its replies collected. A call without a name gets every agent's open replies once, and leaves
  // them open for the agents they belong to.
  takeReplies({ agent = null, includeDelivered = false, limit = 50 } = {}) {
    const rows = db.prepare(`SELECT r.*, m.agent, m.headline, m.body FROM replies r JOIN moments m ON m.id = r.moment_id
      WHERE (? IS NULL OR m.agent = ?) ${includeDelivered ? '' : `AND r.delivered_at IS NULL ${agent ? '' : 'AND r.unnamed_at IS NULL'}`}
      ORDER BY r.created_at LIMIT ?`).all(agent, agent, limit);
    const t = now();
    const col = agent ? 'delivered_at' : 'unnamed_at';
    const mark = db.prepare(`UPDATE replies SET ${col} = COALESCE(${col}, ?) WHERE id = ?`);
    for (const r of rows) mark.run(t, r.id);
    return rows.map(r => {
      const m = JSON.parse(r.body);
      return { reply_id: r.id, moment_id: r.moment_id, agent: r.agent, headline: r.headline, ask: m.ask ?? null,
        kind: r.kind, value: r.value, replied_at: r.created_at, context_ref: m.context_ref ?? null };
    });
  },
  kvGet(k) { return db.prepare('SELECT v FROM kv WHERE k = ?').get(k)?.v; },
  kvSet(k, v) { db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, v); },
  stats() {
    return db.prepare(`SELECT kind, COUNT(*) n FROM events GROUP BY kind`).all();
  },
};
