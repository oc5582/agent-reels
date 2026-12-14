// Text-to-speech. Synthesizes each line separately (gives exact caption timing), then joins them with pauses.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { config } from './config.js';

const run = promisify(execFile);
const SR = 24000, LEAD = 0.35, GAP = 0.28, TAIL = 1.6;

// ---- Kokoro (local, free) ----
let worker, pending = new Map(), ready;
function kokoro() {
  if (worker) return ready;
  worker = spawn(config.kokoroPython, [path.join(config.root, 'voice', 'kokoro_worker.py'), config.kokoroModels], { stdio: ['pipe', 'pipe', 'pipe'] });
  worker.stderr.on('data', d => { const s = String(d); if (!/warn/i.test(s)) process.stderr.write('[kokoro] ' + s); });
  ready = new Promise((resolve, reject) => {
    const rl = readline.createInterface({ input: worker.stdout });
    rl.on('line', line => {
      let msg; try { msg = JSON.parse(line); } catch { return; }
      if (msg.ready) return resolve();
      const p = pending.get(msg.id); if (!p) return;
      pending.delete(msg.id); msg.ok ? p.resolve(msg.duration) : p.reject(new Error(msg.error));
    });
    worker.on('exit', code => { worker = null; reject(new Error('kokoro worker exited ' + code));
      for (const p of pending.values()) p.reject(new Error('kokoro worker exited')); pending.clear(); });
  });
  return ready;
}
let seq = 0;
async function kokoroLine(text, out) {
  await kokoro();
  const id = String(++seq);
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.stdin.write(JSON.stringify({ id, text, out, voice: config.kokoroVoice, speed: 1.12 }) + '\n');
  });
}

// ---- Hosted voices (better quality) ----
async function openaiLine(text, out) {
  const r = await fetch('https://api.openai.com/v1/audio/speech', { method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.OPENAI_TTS_MODEL || 'tts-1', voice: process.env.OPENAI_TTS_VOICE || 'nova', input: text, response_format: 'wav', speed: 1.1 }) });
  if (!r.ok) throw new Error(`OpenAI TTS ${r.status}: ${await r.text()}`);
  fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
}
async function elevenLine(text, out) {
  const voice = process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM';
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, { method: 'POST',
    headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, model_id: process.env.ELEVENLABS_MODEL || 'eleven_flash_v2_5' }) });
  if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${await r.text()}`);
  fs.writeFileSync(out.replace(/\.wav$/, '.mp3'), Buffer.from(await r.arrayBuffer()));
}

// Decode any audio file to raw 24 kHz mono 16-bit PCM.
async function toPcm(file) {
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', file, '-f', 's16le', '-ac', '1', '-ar', String(SR), '-'], { encoding: 'buffer', maxBuffer: 1 << 28 });
  return stdout;
}
function wavHeader(bytes) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(bytes, 40);
  return h;
}
const silence = s => Buffer.alloc(Math.round(s * SR) * 2);

/** Synthesize lines -> one WAV. Returns { file, duration, lines: [{start, end}] }. */
export async function synthesize(lines, outFile) {
  const dir = outFile + '.parts'; fs.mkdirSync(dir, { recursive: true });
  const provider = config.ttsProvider;
  const parts = [silence(LEAD)]; const timing = []; let t = LEAD;
  for (let i = 0; i < lines.length; i++) {
    const f = path.join(dir, `${i}.wav`);
    if (provider === 'openai') await openaiLine(lines[i], f);
    else if (provider === 'elevenlabs') await elevenLine(lines[i], f);
    else await kokoroLine(lines[i], f);
    const pcm = await toPcm(provider === 'elevenlabs' ? f.replace(/\.wav$/, '.mp3') : f);
    const dur = pcm.length / 2 / SR;
    timing.push({ start: +t.toFixed(3), end: +(t + dur).toFixed(3) });
    parts.push(pcm, silence(GAP)); t += dur + GAP;
  }
  parts.push(silence(TAIL));
  const data = Buffer.concat(parts);
  fs.writeFileSync(outFile, Buffer.concat([wavHeader(data.length), data]));
  fs.rmSync(dir, { recursive: true, force: true });
  return { file: outFile, duration: +(data.length / 2 / SR).toFixed(3), lines: timing };
}

export function stopVoice() { worker?.kill(); }
