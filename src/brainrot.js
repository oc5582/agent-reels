// Brain rot mode: looping, muted background clips shown under the reel (TikTok split screen).
// The raw clips are never committed (their licences forbid redistributing them unchanged).
// brainrot/clips.json lists each clip's page; the first time the mode is turned on we resolve
// the MP4 from that page, download it, crop it to the bottom-half shape (9:8), cross-fade the end
// into the start so the loop has no visible cut, and keep only that edited copy in DATA_DIR/brainrot.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from './config.js';

const run = promisify(execFile);
export const manifest = JSON.parse(fs.readFileSync(new URL('../brainrot/clips.json', import.meta.url), 'utf8'));
const dir = path.join(config.dataDir, 'brainrot');
const statusFile = path.join(dir, 'status.json');
const UA = 'AgentReels/0.1 (personal feed; downloads each background clip once)';
export const OUT = { w: 720, h: 640, maxSeconds: 20, fade: 0.6, maxBytes: 80 << 20 };
const RETRY_AFTER_MS = 60 * 60e3;

export const clipFile = id => path.join(dir, `${Number(id)}.mp4`);
export const pageId = url => url.match(/(\d+)\/?(?:[?#].*)?$/)?.[1] ?? null;

// Pick the clip's MP4 out of its page. Prefers files that carry the page's own id (not a
// "related videos" strip) and a 720p / medium rendition: big enough, small to download.
export function pickMp4(html, pageUrl) {
  const id = pageId(pageUrl);
  const urls = [...new Set((html.match(/https?:\\?\/\\?\/[^"'\s<>()]+?\.mp4(?:\?[^"'\s<>()]*)?/g) || [])
    .map(u => u.replace(/\\\//g, '/').replace(/&amp;/g, '&')))];
  if (!urls.length) return null;
  const score = u => (id && u.includes(id) ? 100 : 0) + (/[-_](720|medium)\b/.test(u) ? 10 : /[-_](1080|large)\b/.test(u) ? 6 : /[-_](360|small)\b/.test(u) ? 3 : 0);
  const best = urls.sort((a, b) => score(b) - score(a))[0];
  return id && !best.includes(id) && urls.length > 1 ? null : best;
}

// Crop to 9:8 (the shape of the bottom half of a 9:16 phone screen), then loop with a cross-fade:
// the last `fade` seconds blend into the first frames, so playback wraps around with no jump.
export function loopArgs({ input, output, width, height, duration }) {
  const D = Math.min(duration, OUT.maxSeconds);
  const F = Math.min(OUT.fade, D / 4);
  const even = n => Math.max(2, Math.floor(n / 2) * 2);
  const [cw, ch] = width / height > 9 / 8 ? [even(height * 9 / 8), even(height)] : [even(width), even(width * 8 / 9)];
  const r = n => n.toFixed(3);
  const graph = `[0:v]trim=0:${r(D)},setpts=PTS-STARTPTS,fps=30,crop=${cw}:${ch},scale=${OUT.w}:${OUT.h},setsar=1,split[a][b];` +
    `[a]trim=${r(F)}:${r(D)},setpts=PTS-STARTPTS[m];[b]trim=0:${r(F)},setpts=PTS-STARTPTS[h];` +
    `[m][h]xfade=transition=fade:duration=${r(F)}:offset=${r(D - 2 * F)},format=yuv420p[v]`;
  return { seconds: D - F, args: ['-y', '-loglevel', 'error', '-i', input, '-filter_complex', graph, '-map', '[v]', '-an',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-movflags', '+faststart', output] };
}

// ---- status, kept on disk so failures are still reported after a restart ----
let state = load();
let running = null;
function load() {
  try { return JSON.parse(fs.readFileSync(statusFile, 'utf8')); } catch { return {}; }
}
function save() { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(statusFile, JSON.stringify(state, null, 1)); }
function set(id, fields) { state[id] = { ...state[id], ...fields, at: new Date().toISOString() }; save(); }

export function status() {
  const clips = manifest.clips.map(c => {
    const s = state[c.id] || {};
    const ready = fs.existsSync(clipFile(c.id));
    return { id: c.id, name: s.used_backup ? c.backup.name : c.name, source: s.used_backup ? c.backup.source : c.source,
      state: ready ? 'ready' : running && s.state !== 'failed' ? (s.state || 'waiting') : s.state || 'not_started',
      error: ready ? null : s.error || null };
  });
  return { running: !!running, ready: clips.filter(c => c.state === 'ready').map(c => c.id), clips };
}

// Start fetching whatever is not cached yet. Safe to call often: one job at a time, and a clip
// that failed is retried at most once an hour.
export function prepare({ force = false } = {}) {
  if (running) return status();
  const todo = manifest.clips.filter(c => !fs.existsSync(clipFile(c.id)) &&
    (force || state[c.id]?.state !== 'failed' || Date.now() - Date.parse(state[c.id].at) > RETRY_AFTER_MS));
  if (!todo.length) return status();
  running = (async () => {
    for (const c of todo) set(c.id, { state: 'waiting', error: null });
    for (const c of todo) {
      try { await fetchClip(c); }
      catch (e) { set(c.id, { state: 'failed', error: e.message.slice(0, 300) }); console.warn(`brain rot clip ${c.id} (${c.name}): ${e.message}`); }
    }
  })().finally(() => { running = null; });
  return status();
}

async function fetchClip(c) {
  set(c.id, { state: 'downloading' });
  let url, usedBackup = false, firstError;
  try { url = await resolve(c); }
  catch (e) {
    if (!c.backup) throw e;
    firstError = e.message;
    url = await resolve(c.backup).catch(e2 => { throw new Error(`${firstError}; backup (${c.backup.name}): ${e2.message}`); });
    usedBackup = true;
  }
  fs.mkdirSync(dir, { recursive: true });
  const raw = path.join(dir, `${c.id}.download`), tmp = path.join(dir, `${c.id}.tmp.mp4`);
  try {
    await download(url, raw);
    const info = await probe(raw);
    const { args } = loopArgs({ input: raw, output: tmp, ...info });
    await ffmpeg(args);
    fs.renameSync(tmp, clipFile(c.id));
    set(c.id, { state: 'ready', error: null, used_backup: usedBackup });
  } finally {
    fs.rmSync(raw, { force: true }); fs.rmSync(tmp, { force: true });   // never keep the unedited original
  }
}

// From the clip's page. Pixabay also offers an official API; it is used only when the page
// cannot be read and PIXABAY_API_KEY is set in .env.
async function resolve(c) {
  let pageError;
  try {
    const r = await fetch(c.source, { headers: { 'user-agent': UA, accept: 'text/html' }, signal: AbortSignal.timeout(30e3) });
    if (!r.ok) throw new Error(`page answered ${r.status}`);
    const url = pickMp4(await r.text(), c.source);
    if (url) return url;
    throw new Error('no video file found on the page');
  } catch (e) { pageError = e.name === 'TimeoutError' ? 'page timed out' : e.message; }
  if (c.licence === 'pixabay' && process.env.PIXABAY_API_KEY) {
    const r = await fetch(`https://pixabay.com/api/videos/?key=${encodeURIComponent(process.env.PIXABAY_API_KEY)}&id=${pageId(c.source)}`,
      { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30e3) });
    const v = r.ok ? (await r.json()).hits?.[0]?.videos : null;
    const url = v && (v.medium?.url || v.small?.url || v.large?.url);
    if (url) return url;
    throw new Error(`${pageError}; Pixabay API: ${r.ok ? 'no video for this id' : 'answered ' + r.status}`);
  }
  throw new Error(pageError);
}

async function download(url, file) {
  const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(120e3) });
  if (!r.ok) throw new Error(`video file answered ${r.status}`);
  if (Number(r.headers.get('content-length')) > OUT.maxBytes) throw new Error('video file is too large');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > OUT.maxBytes) throw new Error('video file is too large');
  fs.writeFileSync(file, buf);
}

async function probe(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file]);
  const j = JSON.parse(stdout);
  const info = { width: j.streams?.[0]?.width, height: j.streams?.[0]?.height, duration: Number(j.format?.duration) };
  if (!info.width || !info.height || !(info.duration > 1)) throw new Error('downloaded file is not a usable video');
  return info;
}

function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', code => code === 0 ? resolve() : reject(new Error('ffmpeg: ' + err.slice(-300))));
  });
}
