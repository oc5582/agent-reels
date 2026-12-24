// A render that fails half-way must reject, so the queue can go on. It must not take the server down.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-render-'));
const { ffmpeg } = await import('../src/render.js');
const noFfmpeg = spawnSync('ffmpeg', ['-version']).error ? 'ffmpeg is not installed' : false;
const args = out => ['-f', 'image2pipe', '-framerate', '30', '-i', '-', out];

test('an error while feeding frames fails that render only', { skip: noFfmpeg, timeout: 20000 }, async () => {
  const out = path.join(process.env.DATA_DIR, 'a.mp4');
  await assert.rejects(ffmpeg(args(out), async () => { throw new Error('screenshot timed out'); }), /screenshot timed out/);
});

test('ffmpeg quitting while frames are still coming fails that render only', { skip: noFfmpeg, timeout: 20000 }, async () => {
  const out = path.join(process.env.DATA_DIR, 'no-such-folder', 'b.mp4');
  await assert.rejects(ffmpeg(args(out), async stdin => {
    for (let i = 0; i < 50; i++) { stdin.write(Buffer.alloc(65536, 1)); await new Promise(r => setTimeout(r, 5)); }
    stdin.end();
  }), /ffmpeg/);
});
