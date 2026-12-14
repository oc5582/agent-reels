// Moment -> spoken lines (+ on-screen captions). No LLM needed: the agent can send `script`, or we build one.
import { redactMoment } from './redact.js';
import { config } from './config.js';

const MONTHS = { Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', Jun: 'June', Jul: 'July', Aug: 'August',
  Sep: 'September', Sept: 'September', Oct: 'October', Nov: 'November', Dec: 'December' };
const SAY_AS_WORD = new Set(['NASA', 'SaaS', 'AJAX', 'JSON', 'ASAP']);
const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

// Make text pleasant for a text-to-speech voice.
export function speakable(text) {
  return String(text)
    .replace(/https?:\/\/\S+/g, 'the link')
    .replace(/\b([a-z0-9-]+)\.(com|ca|io|ai|org|net|co|app|dev)\b/gi, (_, a, b) => `${a} dot ${b}`)
    .replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.? (\d{1,2})\b/g, (_, m, d) => `${MONTHS[m]} ${ordinal(+d)}`)
    .replace(/~\s?/g, 'about ')
    .replace(/\b(\d+)\s?min\b/g, '$1 minutes')
    .replace(/\b(\d+)\s?hrs?\b/g, '$1 hours')
    .replace(/\s&\s/g, ' and ')
    .replace(/\b[A-Z]{2,6}s?\b/g, w => SAY_AS_WORD.has(w) ? w : w.replace(/s$/, '').split('').join(' ') + (w.endsWith('s') && w.length > 2 ? "'s" : ''))
    .replace(/[•·|]/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

const HOOK = {
  needs_you: (h, n) => `${n ? n + ', o' : 'O'}ne thing needs you. ${h}.`,
  problem: h => `Something went wrong. ${h}.`,
  good: h => `Good news. ${h}.`,
  waiting: h => `Still waiting. ${h}.`,
  info: h => `${h}.`,
};

const sentences = t => String(t).split(/(?<=[.!?])\s+(?=[A-Z0-9"“])/).map(s => s.trim()).filter(Boolean);

const MAX_WORDS = 17;
const JOIN = /^(but|so|which|because|while|then|who|where|although)$/i;
function chunk(sentence) {
  const words = sentence.split(/\s+/);
  if (words.length <= MAX_WORDS) return [sentence];
  // best break near the middle: ", which" > "which" > "," (list commas lose to clause breaks)
  const mid = words.length / 2; let best = -1, bestScore = 1e9;
  words.forEach((w, i) => {
    if (i < 3 || i > words.length - 4) return;
    const comma = /[,;:]$/.test(w), join = JOIN.test(words[i + 1] || '');
    if (!comma && !join) return;
    const score = Math.abs(i + 1 - mid) + (comma && join ? 0 : join ? 2 : 3);
    if (score < bestScore) { best = i; bestScore = score; }
  });
  if (best < 0) best = Math.floor(mid) - 1;
  return [...chunk(words.slice(0, best + 1).join(' ')), ...chunk(words.slice(best + 1).join(' '))];
}

export function buildScript(moment) {
  const { screen, redactor } = redactMoment(moment);
  let raw;
  if (moment.script?.length) raw = moment.script;
  else {
    raw = [HOOK[moment.status](moment.headline.replace(/[.!]+$/, ''), config.ownerName)];
    const hl = moment.headline.toLowerCase();
    const label = new RegExp('^' + moment.headline.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:\\s*', 'i');
    for (let s of sentences(moment.summary.replace(/\s*\([^)]*\)/g, ''))) {
      s = s.replace(label, '').replace(/^./, c => c.toUpperCase());
      if (raw.length >= 5) break;
      const sl = s.toLowerCase().replace(/[.!?]$/, '');
      if (sl === hl || (sl.includes(hl) && sl.length < hl.length + 12)) continue; // don't repeat the headline
      raw.push(s);
    }
    if (moment.ask) raw.push(moment.ask.question);
  }
  // split long sentences so captions stay at 3 lines or fewer
  raw = raw.flatMap(chunk);
  // keep it short: about 110 words max
  const out = []; let words = 0;
  for (const s of raw) { words += s.split(/\s+/).length; if (out.length && words > 115) break; out.push(s); }
  const lines = out.map(s => ({ say: speakable(redactor.say(s)), caption: redactor.show(s) }));
  return { lines, screen, askLine: moment.ask ? lines.length - 1 : -1 };
}
