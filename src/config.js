import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR || path.join(root, 'data');
fs.mkdirSync(dataDir, { recursive: true });

// Access token: set AGENT_REELS_TOKEN, or one is generated once and kept in data/token.
function loadToken() {
  if (process.env.AGENT_REELS_TOKEN) return process.env.AGENT_REELS_TOKEN;
  const f = path.join(dataDir, 'token');
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  const t = crypto.randomBytes(18).toString('base64url');
  fs.writeFileSync(f, t, { mode: 0o600 });
  return t;
}

export const config = {
  root,
  dataDir,
  port: Number(process.env.PORT || 8787),
  publicUrl: (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 8787}`).replace(/\/$/, ''),
  token: loadToken(),
  ownerName: process.env.OWNER_NAME || '',
  timezone: process.env.TIMEZONE || 'UTC',
  // Voice
  ttsProvider: process.env.TTS_PROVIDER || (process.env.ELEVENLABS_API_KEY ? 'elevenlabs' : process.env.OPENAI_API_KEY ? 'openai' : 'kokoro'),
  kokoroPython: process.env.KOKORO_PYTHON || 'python3',
  kokoroModels: process.env.KOKORO_MODELS || path.join(root, 'voice', 'models'),
  kokoroVoice: process.env.KOKORO_VOICE || 'af_heart',
  // Render
  fps: Number(process.env.RENDER_FPS || 30),
  renderWorkers: Number(process.env.RENDER_WORKERS || 2),
  chromiumPath: process.env.CHROMIUM_PATH || undefined,
  // Optional integrations
  anthropicKey: process.env.ANTHROPIC_API_KEY || '',
  anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
  telegramToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramChatId: process.env.TELEGRAM_CHAT_ID || '',
};
