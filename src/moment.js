// The Moment: one update an agent posts, which becomes one reel.
import { z } from 'zod';

export const STATUSES = ['needs_you', 'problem', 'good', 'waiting', 'info'];

const item = z.object({
  label: z.string().min(1).max(60),
  value: z.string().max(60).optional(),
  done: z.boolean().optional().describe('true = done/ticked, false = still open'),
});

export const visualSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('stat'), value: z.union([z.number(), z.string()]).describe('The big number, e.g. 7'),
    of: z.number().optional().describe('Optional total, e.g. 11 for "7 of 11"'), label: z.string().max(40).describe('What the number counts, e.g. "pages indexed"') }),
  z.object({ type: z.literal('checklist'), title: z.string().max(50).optional(), items: z.array(item).min(1).max(8) }),
  z.object({ type: z.literal('progress'), done: z.array(z.string().max(30)).max(10), pending: z.array(z.string().max(30)).max(8).default([]) }),
  z.object({ type: z.literal('text'), lines: z.array(z.string().max(170)).min(1).max(4) }),
]);

export const askSchema = z.object({
  type: z.enum(['approve', 'choice', 'text']).describe('approve = yes/no; choice = pick one option; text = free answer'),
  question: z.string().min(3).max(120),
  options: z.array(z.string().min(1).max(40)).max(4).optional().describe('Required for choice'),
});

export const momentInput = {
  agent: z.string().min(1).max(60).describe('Name of the agent posting, e.g. "SEO agent"'),
  status: z.enum(STATUSES).describe('needs_you: a human decision or action is required. problem: something failed. good: a win. waiting: blocked on someone else. info: routine progress or plan change.'),
  headline: z.string().min(3).max(70).describe('The point in under 8 words, e.g. "Google has indexed 7 pages"'),
  summary: z.string().min(3).max(600).describe('2 to 4 plain sentences: what happened and why it matters'),
  script: z.array(z.string().max(200)).max(7).optional().describe('Optional: the exact spoken lines (3 to 6 short sentences, 40 to 90 words total). Leave out to generate from summary.'),
  visual: visualSchema.optional().describe('Optional on-screen graphic. Chosen automatically when left out.'),
  ask: askSchema.optional().describe('Include when the human must decide or answer something'),
  links: z.array(z.object({ label: z.string().max(40), url: z.string().url() })).max(3).optional(),
  sensitive: z.array(z.string()).max(20).optional().describe('Exact strings to hide on screen and never speak (addresses, account numbers)'),
  context_ref: z.string().max(200).optional().describe('Your own reference (task id etc.), returned with replies'),
};
export const MomentSchema = z.object(momentInput);

const WEIGHT = { needs_you: 100, problem: 90, waiting: 40, good: 30, info: 20 };

export function priorityOf(m) {
  return WEIGHT[m.status] + (m.ask ? 15 : 0);
}

// Pick a visual when the agent did not give one.
export function autoVisual(m) {
  if (m.visual) return m.visual;
  const rank = m.headline.match(/#(\d+)\b/);
  if (rank) {
    const where = m.headline.slice(rank.index + rank[0].length).trim().split(/\s+/).slice(0, 3).join(' ');
    return { type: 'stat', value: rank[0], label: where ? `rank ${where}` : 'rank' };
  }
  const text = `${m.headline}. ${m.summary}`;
  const num = m.headline.match(/(?<!(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s)(?<![$#])\b(\d{1,6})\b(?!\s*(?:am|pm|st|nd|rd|th)\b)/i);
  if (num && m.status !== 'needs_you') {
    const of = text.match(new RegExp(`\\b${num[1]}\\s+(?:of|out of)\\s+(\\d+)`));
    const after = m.headline.slice(num.index + num[0].length).trim().split(/\s+/).slice(0, 3).join(' ');
    return { type: 'stat', value: Number(num[1]), ...(of ? { of: Number(of[1]) } : {}), label: after || 'total' };
  }
  const sentences = m.summary.replace(/\s*\([^)]*\)/g, '').split(/(?<=[.!?])\s+/).filter(s => s.length > 3).slice(0, 3);
  return { type: 'text', lines: sentences.map(fitLine) };
}

// A text card holds about 4 lines. Keep sentences whole when they fit; otherwise end at the
// last clause break (comma, semicolon, dash) so the card reads as a finished thought.
// The voice still says the full sentence.
export const TEXT_LINE_MAX = 170;
export function fitLine(s) {
  if (s.length <= TEXT_LINE_MAX) return s;
  const head = s.slice(0, TEXT_LINE_MAX);
  const breaks = [...head.matchAll(/[,;:]\s|\s[–—-]\s/g)].map(b => b.index).filter(i => i >= 60);
  if (breaks.length) return head.slice(0, breaks.at(-1)).trimEnd() + '.';
  return head.slice(0, head.lastIndexOf(' ', TEXT_LINE_MAX - 2)) + '…';
}

export function normalize(input) {
  const m = MomentSchema.parse(input);
  if (m.ask?.type === 'choice' && !(m.ask.options?.length >= 2)) throw new Error('ask.options needs at least 2 options for a choice');
  m.visual = autoVisual(m);
  return m;
}
