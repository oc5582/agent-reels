// Free-text agent report -> Moments. Uses Claude when ANTHROPIC_API_KEY is set, else a rule-based splitter.
import { config } from './config.js';
import { normalize } from './moment.js';

const NEEDS = /\b(needs you|please|your call|your decision|decide|waiting on you|with you|you'd|you need|send it|reply to|only step left|step left|left for you)\b/i;
const DECISION = /\b(your call|your decision|decide|decision)\b/i;
const PROBLEM = /\b(failed|failure|error|bounced|broken|down|blocked by)\b/i;
const WAITING = /\b(pending|waiting|on hold|until|hasn't|haven't)\b/i;
const GOOD = /(#1\b|ranks?|ranking|up from|indexed|won|signed|new client|launched|published|good sign|good news)/i;
const SECTION = /^([A-Z][A-Z &/'-]{2,40})(?:\s*\((\d+)[^)]*\))?\s*:?\s*$/;

const firstSentence = t => (t.match(/^.*?[.!?](?=\s|$)/) || [t])[0];
function headlineOf(text) {
  let t = text.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').replace(/\s*\([^)]*\)/g, '').replace(/["“”]/g, '').trim();
  const colon = t.match(/^([^:.]{3,40}):\s*(.+)$/);
  if (colon && /^(good sign|good news|bad news|note|update|fyi|heads up|summary|result)$/i.test(colon[1].trim())) t = colon[2];
  else if (colon) {
    const tail = firstSentence(colon[2]).replace(/[.!]+$/, '');
    return tail.length <= 26 ? `${colon[1]}: ${tail}` : colon[1];
  }
  t = firstSentence(t).replace(/^./, c => c.toUpperCase()).replace(/[.!]+$/, '');
  if (t.length > 52) { // cut at a natural clause break
    const m = t.slice(18).search(/,\s| for | because | so | and | which | to (?:the|our)| on (?!Google)/);
    if (m > 0) t = t.slice(0, 18 + m);
  }
  if (t.length <= 60) return t;
  const cut = t.slice(0, 60); return cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:\s]+$/, '').replace(/\s+(a|an|the|of|for|to|and|with|on|in)$/i, '');
}
function statusOf(text, section = '') {
  const s = section.toUpperCase();
  if (/NEEDS YOU|ACTION|DECISION/.test(s)) return 'needs_you';
  if (/PUBLISHED|SHIPPED|WINS?/.test(s)) return 'good';
  if (/INBOUND|OUTREACH|NUMBERS|NEXT|GROUPS|DONE/.test(s)) return 'info';
  if (NEEDS.test(text)) return 'needs_you';
  if (PROBLEM.test(text)) return 'problem';
  if (GOOD.test(text)) return 'good';
  if (WAITING.test(text)) return 'waiting';
  return 'info';
}
const trim = (t, n) => t.length <= n ? t : t.slice(0, t.lastIndexOf(' ', n - 1)) + '…';
const clean = t => t.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
function askFor(text) {
  return DECISION.test(text)
    ? { type: 'choice', question: 'What should I do?', options: ['Go ahead', 'Not now', 'Tell me more'] }
    : { type: 'choice', question: 'When will you handle it?', options: ['Today', 'Tomorrow', 'Done already'] };
}

/** Rule-based splitter: sections in CAPS, numbered or bulleted items, "Still open/with you" lists. */
export function splitRules(report, agent) {
  const lines = report.replace(/\r/g, '').split('\n');
  const blocks = []; let section = ''; let cur = null;
  const flush = () => { if (cur && cur.text.trim()) blocks.push(cur); cur = null; };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const sec = line.match(SECTION);
    if (sec && !/[a-z]/.test(sec[1])) { flush(); section = sec[1].trim(); continue; }
    if (/^(\d+[.)]|[-*•])\s+/.test(line)) { flush(); cur = { section, text: line, item: true }; continue; }
    if (!cur) cur = { section, text: line, item: false }; else cur.text += ' ' + line;
  }
  flush();

  const moments = [], recap = { done: [], pending: [] }, open = [];
  for (const b of blocks) {
    const text = clean(b.text.replace(/^(\d+[.)]|[-*•])\s*/, ''));
    if (/^(morning|evening|night|daily) run\b/i.test(text) && text.length < 60) continue;
    const still = text.match(/^(still (?:open|with you)[^:]*|open asks?):\s*(.+)$/i);
    if (still) { open.push(...still[2].split(/,\s*(?:and\s+)?|\s+and\s+/).map(s => s.replace(/\.$/, '').trim()).filter(Boolean)); continue; }
    const status = statusOf(text, b.section);
    const sec = b.section.toUpperCase();
    // routine sections become one recap moment
    if (status === 'info' && /INBOUND|OUTREACH|NEXT|NUMBERS|PUBLISHED|GROUPS/.test(sec) || (!b.item && status === 'info' && moments.length > 2)) {
      recap.done.push(trim(headlineOf(text), 30)); recap.items = [...(recap.items || []), { text, status }]; continue;
    }
    const m = { agent, status, headline: headlineOf(text), summary: trim(text, 600) };
    if (status === 'needs_you') m.ask = askFor(text);
    moments.push(m);
  }
  if (open.length) moments.push({ agent, status: 'needs_you', headline: `${open.length} things still with you`,
    summary: `Still open from earlier: ${open.join(', ')}.`,
    visual: { type: 'checklist', title: 'Still with you', items: open.slice(0, 7).map(l => ({ label: trim(l, 58), done: false })) },
    ask: { type: 'text', question: 'Which one will you do next?' } });
  if (recap.done.length === 1) moments.push({ agent, status: 'info', headline: headlineOf(recap.items[0].text), summary: trim(recap.items[0].text, 600) });
  else if (recap.done.length) moments.push({ agent, status: 'info', headline: 'Everything else, in one minute',
    summary: `Also done: ${recap.done.join('; ')}.`,
    script: [`Plus ${recap.done.length} routine update${recap.done.length > 1 ? 's' : ''}, nothing that needs you.`,
      `${recap.done.slice(0, 3).map(x => x.replace(/[,…:]+$/, '')).join(', ')}${recap.done.length > 3 ? ', and more on screen.' : '.'}`], visual: { type: 'progress', done: recap.done.slice(0, 10), pending: [] } });
  return moments.slice(0, 8);
}

const TOOL = {
  name: 'emit_moments',
  description: 'Return the report as 1 to 6 Moments, most important first.',
  input_schema: { type: 'object', required: ['moments'], properties: { moments: { type: 'array', items: { type: 'object',
    required: ['status', 'headline', 'summary'], properties: {
      status: { enum: ['needs_you', 'problem', 'good', 'waiting', 'info'] },
      headline: { type: 'string', description: 'The point in under 8 words, max 60 characters' },
      summary: { type: 'string', description: '2 to 4 plain sentences' },
      script: { type: 'array', items: { type: 'string' }, description: '3 to 6 short spoken sentences, 40 to 90 words, first one is the hook' },
      visual: { type: 'object', description: 'One of: {type:"stat",value,of?,label} | {type:"checklist",title?,items:[{label,value?,done}]} | {type:"progress",done:[],pending:[]} | {type:"text",lines:[]}' },
      ask: { type: 'object', description: '{type:"approve"|"choice"|"text", question, options?} only when the human must act' },
    } } } } },
};

async function splitClaude(report, agent) {
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST',
    headers: { 'x-api-key': config.anthropicKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: config.anthropicModel, max_tokens: 4000, tools: [TOOL], tool_choice: { type: 'tool', name: 'emit_moments' },
      system: 'You turn an AI agent\'s progress report into short vertical-video "Moments" for its busy human owner. Group related items; one decision per Moment; put anything that needs the human first. Never invent facts or numbers. Keep routine progress to one recap Moment. Labels max 30 characters.',
      messages: [{ role: 'user', content: `Agent: ${agent}\n\nReport:\n${report}` }] }) });
  if (!r.ok) throw new Error(`Claude ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = await r.json();
  const out = j.content.find(c => c.type === 'tool_use')?.input?.moments || [];
  return out.map(m => ({ ...m, agent }));
}

/** Returns validated moments (invalid ones from the model fall back to rules). */
export async function splitReport(report, agent) {
  let raw = null, via = 'rules';
  if (config.anthropicKey) {
    try { raw = await splitClaude(report, agent); via = 'claude'; } catch (e) { console.warn('[splitter] Claude failed, using rules:', e.message); }
  }
  if (!raw?.length) { raw = splitRules(report, agent); via = 'rules'; }
  const moments = [];
  for (const m of raw) { try { moments.push(normalize(m)); } catch (e) { console.warn('[splitter] dropped a moment:', e.message); } }
  return { moments, via };
}
