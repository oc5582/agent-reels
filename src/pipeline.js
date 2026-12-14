// Queue: posted Moment -> script -> voice -> video -> delivered. One render at a time (each render is already parallel).
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { config } from './config.js';
import { store } from './db.js';
import { buildScript } from './script.js';
import { synthesize } from './voice.js';
import { renderVideo, renderStill } from './render.js';

export const events = new EventEmitter();
const videoDir = path.join(config.dataDir, 'videos');
fs.mkdirSync(videoDir, { recursive: true });

const queue = [];
let busy = false;

export function enqueue(id) { if (!queue.includes(id)) queue.push(id); kick(); }

function when(iso) {
  return new Date(iso).toLocaleString('en-CA', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: config.timezone });
}

export async function produce(m) {
  const { lines, screen, askLine } = buildScript(m);
  const base = path.join(videoDir, m.id);
  const audio = await synthesize(lines.map(l => l.say), base + '.wav');
  const data = { moment: screen, askLine, duration: audio.duration, when: when(m.created_at),
    lines: lines.map((l, i) => ({ caption: l.caption, ...audio.lines[i] })) };
  fs.writeFileSync(base + '.json', JSON.stringify(data));
  await renderVideo(data, audio.file, base + '.mp4');
  await renderStill(data, Math.min(audio.duration - 0.5, (audio.lines[1]?.end ?? 3) + 1), base + '.jpg');
  fs.rmSync(audio.file, { force: true });
  return { video_path: base + '.mp4', duration: audio.duration };
}

async function kick() {
  if (busy) return; busy = true;
  try {
    while (queue.length) {
      const id = queue.shift();
      const m = store.getMoment(id); if (!m) continue;
      store.setRender(id, { render_state: 'rendering', render_error: null });
      const t0 = Date.now();
      try {
        const out = await produce(m);
        store.setRender(id, { render_state: 'ready', ...out });
        console.log(`[render] ${id} "${m.headline}" ${out.duration}s in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
        events.emit('ready', store.getMoment(id));
      } catch (e) {
        console.error('[render] failed', id, e);
        store.setRender(id, { render_state: 'failed', render_error: String(e.message || e).slice(0, 500) });
      }
    }
  } finally { busy = false; }
}

// Resume anything left mid-render after a restart.
export function resume() { for (const id of store.queued()) enqueue(id); }
