// Moment -> MP4. Draws render/template.html frame by frame in Chromium, split across parallel pages.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { config } from './config.js';

const require = createRequire(import.meta.url);
let chromium;
function loadPlaywright() {
  if (chromium) return chromium;
  try { ({ chromium } = require('playwright')); }
  catch { ({ chromium } = require(path.join(process.env.NODE_PATH_GLOBAL || '/opt/node22/lib/node_modules', 'playwright'))); }
  return chromium;
}

let browserP;
async function browser() {
  if (!browserP) browserP = loadPlaywright().launch(config.chromiumPath ? { executablePath: config.chromiumPath } : {})
    .then(b => { b.on('disconnected', () => { browserP = null; }); return b; });
  return browserP;
}

function ffmpeg(args, input) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: [input ? 'pipe' : 'ignore', 'ignore', 'pipe'] });
    let err = ''; p.stderr.on('data', d => { err += d; });
    p.on('close', c => c === 0 ? resolve() : reject(new Error('ffmpeg: ' + err.slice(-500))));
    p.on('error', reject);
    if (input) input(p.stdin);
  });
}

async function renderSegment(data, from, to, outFile) {
  const b = await browser();
  const page = await b.newPage({ viewport: { width: 540, height: 960 }, deviceScaleFactor: 2 });
  try {
    await page.addInitScript(d => { window.DATA = d; }, data);
    await page.goto('file://' + path.join(config.root, 'render', 'template.html'));
    await page.waitForFunction(() => window.READY === true, null, { timeout: 15000 });
    await ffmpeg(['-f', 'image2pipe', '-framerate', String(config.fps), '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast',
      '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(config.fps), outFile], async stdin => {
      try {
        for (let f = from; f < to; f++) {
          await page.evaluate(t => window.seek(t), f / config.fps);
          const buf = await page.screenshot({ type: 'jpeg', quality: 90 });
          if (!stdin.write(buf)) await new Promise(r => stdin.once('drain', r));
        }
      } finally { stdin.end(); }
    });
  } finally { await page.close(); }
}

/** data: { moment (screen-safe), lines: [{caption,start,end}], askLine, duration, when } */
export async function renderVideo(data, audioFile, outFile) {
  const frames = Math.ceil(data.duration * config.fps);
  const n = Math.max(1, Math.min(config.renderWorkers, Math.ceil(frames / 60)));
  const per = Math.ceil(frames / n);
  const tmp = outFile + '.segs'; fs.mkdirSync(tmp, { recursive: true });
  const segs = Array.from({ length: n }, (_, i) => path.join(tmp, `${i}.mp4`));
  await Promise.all(segs.map((f, i) => renderSegment(data, i * per, Math.min(frames, (i + 1) * per), f)));
  fs.writeFileSync(path.join(tmp, 'list.txt'), segs.map(s => `file '${s}'`).join('\n'));
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', path.join(tmp, 'list.txt'), '-i', audioFile, '-map', '0:v', '-map', '1:a',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', outFile]);
  fs.rmSync(tmp, { recursive: true, force: true });
  return outFile;
}

/** One still frame (PNG) for previews and thumbnails. */
export async function renderStill(data, t, outFile) {
  const b = await browser();
  const page = await b.newPage({ viewport: { width: 540, height: 960 }, deviceScaleFactor: 1 });
  try {
    await page.addInitScript(d => { window.DATA = d; }, data);
    await page.goto('file://' + path.join(config.root, 'render', 'template.html'));
    await page.waitForFunction(() => window.READY === true, null, { timeout: 15000 });
    await page.evaluate(x => window.seek(x), t);
    await page.screenshot({ path: outFile, type: outFile.endsWith('.png') ? 'png' : 'jpeg' });
  } finally { await page.close(); }
}

export async function closeBrowser() { if (browserP) (await browserP).close(); }
