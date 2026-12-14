// Optional Telegram delivery: each ready reel is sent as a video with answer buttons.
// Link your chat by opening t.me/<your_bot>?start=<AGENT_REELS_TOKEN> (or set TELEGRAM_CHAT_ID).
import fs from 'node:fs';
import { config } from './config.js';
import { store } from './db.js';
import { events } from './pipeline.js';

const API = `${process.env.TELEGRAM_API_BASE || 'https://api.telegram.org'}/bot${config.telegramToken}`;
async function tg(method, body, isForm = false) {
  const r = await fetch(`${API}/${method}`, isForm ? { method: 'POST', body } :
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram ${method}: ${j.description || r.status}`);
  return j.result;
}
const chatId = () => config.telegramChatId || store.kvGet('telegram_chat_id');

function keyboard(m) {
  const rows = [];
  // callback_data max 64 bytes: "r|<uuid>|<code>"
  if (m.ask?.type === 'approve') rows.push([{ text: 'Yes', callback_data: `r|${m.id}|y` }, { text: 'Not now', callback_data: `r|${m.id}|n` }]);
  if (m.ask?.type === 'choice') m.ask.options.forEach((o, i) => rows.push([{ text: o, callback_data: `r|${m.id}|c${i}` }]));
  rows.push([{ text: m.ask ? '💬 Reply to this message to answer in words' : 'Got it', callback_data: `r|${m.id}|k` }]);
  rows.push([{ text: 'Open the feed', url: `${config.publicUrl}/feed#${m.id}` }]);
  return { inline_keyboard: rows };
}

async function sendReel(m) {
  const chat = chatId(); if (!chat || !m.video_path) return;
  const form = new FormData();
  form.append('chat_id', chat);
  form.append('caption', `${m.status === 'needs_you' ? '🟠 ' : ''}${m.headline}${m.ask ? `\n\n${m.ask.question}` : ''}`);
  form.append('supports_streaming', 'true');
  form.append('reply_markup', JSON.stringify(keyboard(m)));
  form.append('video', new Blob([fs.readFileSync(m.video_path)], { type: 'video/mp4' }), 'reel.mp4');
  const msg = await tg('sendVideo', form, true);
  store.kvSet(`tg_msg_${msg.message_id}`, m.id);
}

export function startTelegram({ reply }) {
  if (!config.telegramToken) return;
  events.on('ready', m => sendReel(m).catch(e => console.error('[telegram]', e.message)));
  let offset = Number(store.kvGet('telegram_offset') || 0);
  const loop = async () => {
    try {
      const updates = await tg('getUpdates', { offset, timeout: 50, allowed_updates: ['message', 'callback_query'] });
      for (const u of updates) {
        offset = u.update_id + 1; store.kvSet('telegram_offset', String(offset));
        const msg = u.message, cb = u.callback_query;
        if (msg?.text?.startsWith('/start')) {
          if (msg.text.split(' ')[1] === config.token) {
            store.kvSet('telegram_chat_id', String(msg.chat.id));
            await tg('sendMessage', { chat_id: msg.chat.id, text: 'Linked. Your agents\' reels will arrive here.' });
          } else await tg('sendMessage', { chat_id: msg.chat.id, text: 'Open the link from your Agent Reels setup to connect this chat.' });
          continue;
        }
        if (String(msg?.chat?.id ?? cb?.message?.chat?.id) !== String(chatId())) continue; // only the linked chat
        if (cb) {
          const [, id, code] = cb.data.split('|');
          const m = store.getMoment(id);
          let text = 'Saved';
          try {
            if (code === 'y') reply(id, 'approve', null), text = 'Sent: yes';
            else if (code === 'n') reply(id, 'reject', null), text = 'Sent: not now';
            else if (code?.startsWith('c')) { const o = m.ask.options[Number(code.slice(1))]; reply(id, 'choice', o); text = `Sent: ${o}`; }
            else reply(id, 'ack', null), text = m?.ask ? 'Reply to the video message with your answer' : 'Marked as seen';
          } catch (e) { text = e.message; }
          await tg('answerCallbackQuery', { callback_query_id: cb.id, text });
        } else if (msg?.text && msg.reply_to_message) {
          const id = store.kvGet(`tg_msg_${msg.reply_to_message.message_id}`);
          if (id) { reply(id, 'text', msg.text); await tg('sendMessage', { chat_id: msg.chat.id, text: 'Sent to your agent ✓', reply_to_message_id: msg.message_id }); }
        }
      }
    } catch (e) { console.error('[telegram]', e.message); await new Promise(r => setTimeout(r, 5000)); }
    setImmediate(loop);
  };
  loop();
  console.log('[telegram] polling for updates');
}
