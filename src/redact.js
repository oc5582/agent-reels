// Hide sensitive details. Two outputs: what is shown on screen (masked) and what is spoken (replaced).
const PATTERNS = [
  // API keys and tokens
  { re: /\b(?:sk|pk|rk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{12,}\b/g, show: () => '••••••', say: 'a private key' },
  { re: /\b[A-Za-z0-9_-]{32,}\b/g, show: () => '••••••', say: 'a private code' },
  // Card numbers
  { re: /\b(?:\d[ -]?){13,16}\b/g, show: s => '•••• ' + s.replace(/\D/g, '').slice(-4), say: 'a card number' },
  // Phone numbers (North American and international)
  { re: /(?:\+\d{1,3}[ .-]?)?\(?\b\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/g, show: s => s.replace(/\d(?=(?:\D*\d){4})/g, '•'), say: 'your phone number' },
  // Street addresses: "123 Main Street", "45 King St W"
  { re: /\b\d{1,5}\s+(?:[A-Z][a-z]+\s){1,3}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Court|Ct|Crescent|Cres|Way|Place|Pl)\b\.?(?:\s[NSEW]\b)?/g, show: () => '••• (address hidden)', say: 'the address' },
];

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function makeRedactor(extra = []) {
  const custom = extra.filter(s => s && s.length >= 3).map(s => ({ re: new RegExp(escapeRe(s), 'g'), show: () => '•••', say: 'a private detail' }));
  const all = [...custom, ...PATTERNS];
  return {
    show(text) { let t = String(text); for (const p of all) t = t.replace(p.re, p.show); return t; },
    say(text) { let t = String(text); for (const p of all) t = t.replace(p.re, p.say); return t; },
  };
}

// Apply to every on-screen string of a moment (deep).
export function redactMoment(m) {
  const r = makeRedactor(m.sensitive || []);
  const walk = v => typeof v === 'string' ? r.show(v) : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'url' ? x : walk(x)])) : v;
  return { screen: walk({ ...m, sensitive: undefined }), redactor: r };
}
