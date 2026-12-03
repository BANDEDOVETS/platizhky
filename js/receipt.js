import { daysBetween, parseAmount } from './model.js';

const TOTAL = /сума|разом|total|amount|списано|списання|до сплати|сума операції|сума платежу|сплачено|оплачено/i;
const BALANCE = /баланс|залишок|available|balance|доступно|на рахунку/i;
const CARD = /картк|card|рахунок|\*{2,}|•{2,}|·{2,}|••/;

const TOKEN = /([+\-−–])?\s*(?:(₴|€|\$|грн\.?|uah|usd|eur)\s*)?(\d{1,3}(?:[ \u00A0]\d{3})+|\d{1,9})(?:[.,](\d{2}))?\s*(₴|€|\$|грн\.?|uah|usd|eur)?/gi;

export function foldText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanText(value) {
  return String(value || '')
    .replace(/[\u00A0\u202F\u2007\u2009]/g, ' ')
    .replace(/\r/g, '');
}

function currencyOf(token) {
  const raw = String(token || '').toLowerCase().replace('.', '');
  if (raw === '₴' || raw === 'грн' || raw === 'uah') return 'UAH';
  if (raw === '$' || raw === 'usd') return 'USD';
  if (raw === '€' || raw === 'eur') return 'EUR';
  return '';
}

function lineKind(line) {
  const total = TOTAL.test(line);
  const balance = BALANCE.test(line);
  if (total && !balance) return 'total';
  if (balance && !total) return 'balance';
  if (CARD.test(line)) return 'card';
  return 'other';
}

function extractMoney(line) {
  const found = [];
  const source = line.replace(/[\u00A0\u202F\u2007]/g, ' ');
  TOKEN.lastIndex = 0;
  let match = TOKEN.exec(source);
  while (match) {
    const [whole, sign, prefix, digits, cents, suffix] = match;
    const before = source[match.index - 1] || '';
    const after = source[match.index + whole.length] || '';
    const glued = /\d/.test(before) || /\d/.test(after);
    const currency = currencyOf(suffix) || currencyOf(prefix);
    const numeric = parseAmount(`${digits.replace(/ /g, '')}${cents ? `.${cents}` : ''}`);
    if (!glued && numeric != null && numeric > 0 && numeric < 1e8) {
      const digitRun = digits.replace(/ /g, '');
      const cardRun = digitRun.length >= 12 && !cents && !currency;
      const year = !cents && !currency && numeric >= 1990 && numeric <= 2099;
      if (!cardRun && !year) {
        found.push({
          amount: numeric,
          currency,
          cents: Boolean(cents),
          signed: Boolean(sign),
        });
      }
    }
    match = TOKEN.exec(source);
  }
  return found;
}

function inferCurrency(text) {
  if (/₴|грн|uah/i.test(text)) return 'UAH';
  if (/\$|\busd\b/i.test(text)) return 'USD';
  if (/€|\beur\b/i.test(text)) return 'EUR';
  return '';
}

function pickAmount(entries) {
  const usable = entries.filter((entry) => entry.kind !== 'balance' && entry.kind !== 'card');
  const labeled = usable.filter((entry) => entry.kind === 'total');
  const pool = labeled.length ? labeled : usable.filter((entry) => entry.currency || entry.cents);
  if (!pool.length) return null;
  const withCurrency = pool.filter((entry) => entry.currency);
  const chosen = (withCurrency.length ? withCurrency : pool).at(-1);
  return {
    amount: chosen.amount,
    currency: chosen.currency || '',
    source: chosen.kind === 'total' ? 'total' : 'amount',
  };
}

export function parseReceipt(text, hints = {}) {
  const raw = cleanText(text);
  const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean);
  const entries = [];
  lines.forEach((line, index) => {
    const kind = lineKind(line);
    for (const token of extractMoney(line)) entries.push({ ...token, kind, index });
    if (kind === 'total' && !extractMoney(line).length) {
      for (let step = 1; step <= 2 && lines[index + step]; step += 1) {
        const next = lines[index + step];
        if (lineKind(next) === 'balance') break;
        for (const token of extractMoney(next)) {
          entries.push({ ...token, kind: 'total', index: index + step });
        }
        if (extractMoney(next).length) break;
      }
    }
  });
  const hinted = hints.amount != null && String(hints.amount).trim() !== '' ? parseAmount(hints.amount) : null;
  const hintedCurrency = currencyOf(hints.currency) || (['UAH', 'USD', 'EUR'].includes(hints.currency) ? hints.currency : '');
  const picked = hinted != null
    ? { amount: hinted, currency: hintedCurrency || inferCurrency(raw) || 'UAH', source: 'hint' }
    : pickAmount(entries);
  return {
    amount: picked?.amount ?? null,
    currency: picked?.currency || inferCurrency(raw) || 'UAH',
    source: picked?.source || '',
    text: raw,
  };
}

function tokens(value) {
  return foldText(value).split(' ').filter((token) => token.length >= 3);
}

function aliasList(item) {
  return String(item.aliases || '').split(/[,;\n]/).map((part) => part.trim()).filter(Boolean);
}

export function rankItems(items, text, parsed, today) {
  const hay = foldText(text);
  return items
    .filter((item) => item && item.status !== 'done')
    .map((item) => {
      let score = 0;
      const name = foldText(item.name);
      if (name && name.length >= 3 && hay.includes(name)) score += 80;
      for (const token of tokens(item.name)) {
        if (hay.includes(token)) score += 25;
      }
      for (const alias of aliasList(item)) {
        const folded = foldText(alias);
        if (!folded) continue;
        if (hay.includes(folded)) score += folded.includes(' ') ? 70 : 35;
        else {
          for (const token of tokens(alias)) {
            if (hay.includes(token)) score += 30;
          }
        }
      }
      if (parsed?.currency && item.currency === parsed.currency) score += 8;
      if (parsed?.amount != null && item.amountType !== 'variable') {
        const delta = Math.abs(item.amount - parsed.amount);
        if (delta <= 0.01 || delta / Math.max(item.amount, 1) <= 0.02) score += 18;
      }
      const distance = Math.abs(daysBetween(today, item.nextDue));
      score += Math.max(0, 36 - Math.min(36, distance));
      if (item.status === 'paused') score -= 12;
      if (daysBetween(today, item.nextDue) > 45 && score < 50) score -= 10;
      return { item, score, confident: score >= 55 };
    })
    .sort((a, b) => b.score - a.score || a.item.nextDue.localeCompare(b.item.nextDue));
}

export function parseCaptureHash(hash) {
  const body = String(hash || '').replace(/^#/, '');
  const path = body.startsWith('/') ? body.slice(1) : body;
  if (path !== 'capture' && !path.startsWith('capture?')) return null;
  const query = path.includes('?') ? path.slice(path.indexOf('?') + 1) : '';
  const params = new URLSearchParams(query);
  return {
    text: (params.get('text') || '').slice(0, 8000),
    amount: params.get('amount') || '',
    currency: (params.get('currency') || '').slice(0, 8),
  };
}
