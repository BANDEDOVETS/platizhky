import { daysBetween, isValidDate, parseAmount, toISO, todayISO } from './model.js';
import { foldText } from './receipt.js';

const YEARLY_PLAN = /\b(annual|annu\w*|yearly|year|річн\w*|на рік|roczn\w*|rocznie|год(ов|ов[аяую]|овая)?\w*|аннуал\w*|ап)\b|\ban\b|[аa]n\.+|[аa]п\.+$/i;
const RENEW = /поновить?с[ья]|поновит(?:ься)?|продл(?:ится|иться|ение)|renews?|renewal|odnowienie|odnowi(?:\s*się)?|odnawia(?:\s*się)?/i;
const EXPIRE = /закінч(?:иться|ується|иться)|законч(?:ится|иться)|истекает|expires?|expiring|expiration|wygasa|wyga(?:ś|s)nie/i;
const PRICE = /(?:(₴|€|\$|грн\.?|uah|usd|eur|us[do]|uah)\s*)?(\d{1,4})([.,](\d{2}))\s*(₴|€|\$|грн\.?|uah|usd|eur|us[do])?/i;
const TRAILING_JUNK = /[\s>›»⟶→・·•]+$/g;

const MONTHS = [
  { n: 1, names: ['january', 'jan', 'січень', 'січня', 'январь', 'января', 'январ', 'styczen', 'stycznia'] },
  { n: 2, names: ['february', 'feb', 'лютий', 'лютого', 'февраль', 'февраля', 'luty', 'lutego'] },
  { n: 3, names: ['march', 'mar', 'березень', 'березня', 'март', 'марта', 'marzec', 'marca'] },
  { n: 4, names: ['april', 'apr', 'квітень', 'квітня', 'апрель', 'апреля', 'kwiecien', 'kwietnia'] },
  { n: 5, names: ['may', 'травень', 'травня', 'май', 'мая', 'maj', 'maja'] },
  { n: 6, names: ['june', 'jun', 'червень', 'червня', 'июнь', 'июня', 'czerwiec', 'czerwca'] },
  { n: 7, names: ['july', 'jul', 'липень', 'липня', 'июль', 'июля', 'lipiec', 'lipca'] },
  { n: 8, names: ['august', 'aug', 'серпень', 'серпня', 'август', 'августа', 'sierpien', 'sierpnia'] },
  { n: 9, names: ['september', 'sep', 'sept', 'вересень', 'вересня', 'сентябрь', 'сентября', 'wrzesien', 'wrzesnia'] },
  { n: 10, names: ['october', 'oct', 'жовтень', 'жовтня', 'октябрь', 'октября', 'pazdziernik', 'pazdziernika'] },
  { n: 11, names: ['november', 'nov', 'листопад', 'листопада', 'ноябрь', 'ноября', 'listopad', 'listopada'] },
  { n: 12, names: ['december', 'dec', 'грудень', 'грудня', 'декабрь', 'декабря', 'grudzien', 'grudnia'] },
];

function tidyLine(line) {
  return String(line || '')
    .replace(/[\u00A0\u202F\u2007\u2009]/g, ' ')
    .replace(/[|]/g, ' ')
    .replace(TRAILING_JUNK, '')
    .replace(/^\s*[>›»·•]+\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isHeaderToken(token) {
  const word = foldSimple(token);
  if (!word) return true;
  if (/^(активн|active|сорт|sort|copt|подписк|підписк|subscription|керув|управл|manage|змін|измен|edit)/.test(word)) return true;
  return false;
}

function isHeaderLine(line) {
  const tokens = foldSimple(line).split(' ').filter(Boolean);
  if (!tokens.length) return true;
  const leftover = tokens.filter((token) => !isHeaderToken(token));
  if (!leftover.length) return true;
  return tokens.some(isHeaderToken) && leftover.every((token) => token.length <= 3);
}

function stripLeadingJunk(line) {
  let text = tidyLine(line);
  const prefix = /^(?:[^\p{L}\p{N}]+|\(\d{1,2}\)|[A-Za-zА-Яа-яІіЇїЄєҐґСс]{1,3}\)|(?:id|wid|kid|iid|xid|wd|sy|tt|mm)\b\s+|[A-Za-zА-Яа-яІіЇїЄєҐґСсВв]\s+|\d{1,2}\s+(?=\d))/iu;
  for (let step = 0; step < 4; step += 1) {
    const next = tidyLine(text.replace(prefix, ''));
    if (next === text) break;
    text = next;
  }
  return text;
}

function cleanLine(line) {
  const parts = stripLeadingJunk(line).split(' ').filter(Boolean);
  while (parts.length && isHeaderToken(foldSimple(parts[0]))) parts.shift();
  return stripLeadingJunk(parts.join(' '));
}

function normalizeLines(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map(tidyLine)
    .filter((line) => line && !isHeaderLine(line) && !/^[>›»·•]+$/.test(line))
    .map(cleanLine)
    .filter(Boolean);
}

function foldSimple(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/['’`]/g, '')
    .replace(/ł/g, 'l')
    .replace(/ą/g, 'a')
    .replace(/ę/g, 'e')
    .replace(/ś/g, 's')
    .replace(/ć/g, 'c')
    .replace(/ń/g, 'n')
    .replace(/ż|ź/g, 'z')
    .replace(/[^\p{L}\p{N}.]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function distance(a, b) {
  if (a === b) return 0;
  if (!a || !b) return Math.max(a.length, b.length);
  if (Math.abs(a.length - b.length) > 2) return 99;
  const rows = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i += 1) {
    let prev = i;
    rows[0] = i + 1;
    for (let j = 0; j < b.length; j += 1) {
      const cur = rows[j + 1];
      const cost = a[i] === b[j] ? 0 : 1;
      rows[j + 1] = Math.min(rows[j + 1] + 1, rows[j] + 1, prev + cost);
      prev = cur;
    }
  }
  return rows[b.length];
}

function monthFromToken(token) {
  const word = foldSimple(token);
  if (!word || word.length < 3) return 0;
  let best = 0;
  let found = 0;
  for (const month of MONTHS) {
    for (const name of month.names) {
      if (word === name) return month.n;
      if (word.startsWith(name) || name.startsWith(word)) {
        const gap = Math.abs(word.length - name.length);
        if (gap <= 2 && (best === 0 || gap < best)) {
          best = gap;
          found = month.n;
        }
      } else {
        const allow = word.length >= 5 && name.length >= 5 ? 1 : 0;
        const d = distance(word, name);
        if (d <= allow && (best === 0 || d < best)) {
          best = d;
          found = month.n;
        }
      }
    }
  }
  return found;
}

function currencyOf(token) {
  const raw = String(token || '').toLowerCase().replace('.', '');
  if (raw === '₴' || raw === 'грн' || raw === 'uah') return 'UAH';
  if (raw === '$' || raw === 'usd' || raw === 'uso' || raw === 'usds') return 'USD';
  if (raw === '€' || raw === 'eur') return 'EUR';
  return '';
}

function isGluedPrice(source, index, whole) {
  const before = source[index - 1] || '';
  const after = source[index + whole.length] || '';
  if (/\d/.test(before) || /[.,]/.test(before)) return true;
  if (/\d/.test(after) || after === '.' || after === ',') return true;
  return false;
}

export function extractSubscriptionPrice(line) {
  const source = tidyLine(line);
  const re = /(?:(₴|€|\$|грн\.?|uah|usd|eur|uso)\s*)?(\d{1,4})([.,](\d{2}))\s*(₴|€|\$|грн\.?|uah|usd|eur|uso)?/gi;
  const found = [];
  let match = re.exec(source);
  while (match) {
    const [whole, prefix, digits, , cents, suffix] = match;
    if (!isGluedPrice(source, match.index, whole)) {
      const currency = currencyOf(suffix) || currencyOf(prefix);
      const amount = parseAmount(`${digits}.${cents}`);
      if (amount != null && amount > 0 && amount < 10000) {
        found.push({ amount, currency, index: match.index, length: whole.length, text: whole });
      }
    }
    match = re.exec(source);
  }
  if (!found.length) {
    const compact = source.match(/(?<![\d.,])(\d{3,4})\s*(₴|€|\$|грн\.?|uah|usd|eur|uso)\b/iu);
    if (compact) {
      const raw = compact[1];
      const currency = currencyOf(compact[2]);
      const amount = parseAmount(`${raw.slice(0, -2)}.${raw.slice(-2)}`);
      if (currency && amount != null && amount > 0 && amount < 10000) {
        found.push({ amount, currency, index: compact.index, length: compact[0].length, text: compact[0] });
      }
    }
  }
  if (!found.length) return null;
  const withCurrency = found.filter((item) => item.currency);
  return (withCurrency.length ? withCurrency : found).at(-1);
}

function stripPrice(line) {
  const price = extractSubscriptionPrice(line);
  if (!price) return tidyLine(line);
  const cut = `${line.slice(0, price.index)}${line.slice(price.index + price.length)}`;
  return tidyLine(cut);
}

function parseYear(raw) {
  const year = Number(raw);
  if (year >= 2020 && year <= 2100) return year;
  return 0;
}

function parseDateParts(line) {
  const source = tidyLine(line);
  if (!source) return null;
  const folded = source
    .replace(/(\d{4})\s*р\.?/i, '$1')
    .replace(/(\d{4})\s*r\.?/i, '$1')
    .replace(/,/g, ' ');
  const patterns = [
    /(?<!\p{L}|\p{N})(\d{1,2})\s+([^\s\d][\p{L}.]+)(?:\s+(\d{4}))?(?!\p{L}|\p{N})/u,
    /(?<!\p{L}|\p{N})([^\s\d][\p{L}.]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s+(\d{4}))?(?!\p{L}|\p{N})/u,
    /(?<![\d./-])(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}))?(?![\d./])/u,
  ];
  for (const [index, re] of patterns.entries()) {
    const match = folded.match(re);
    if (!match) continue;
    if (index === 2) {
      const a = Number(match[1]);
      const b = Number(match[2]);
      const year = parseYear(match[3]);
      if (a >= 1 && a <= 31 && b >= 1 && b <= 12) return { day: a, month: b, year };
      if (b >= 1 && b <= 31 && a >= 1 && a <= 12) return { day: b, month: a, year };
      continue;
    }
    const first = match[1];
    const second = match[2];
    const year = parseYear(match[3]);
    if (/^\d+$/.test(first)) {
      const month = monthFromToken(second);
      const day = Number(first);
      if (month && day >= 1 && day <= 31) return { day, month, year };
    } else {
      const month = monthFromToken(first);
      const day = Number(second);
      if (month && day >= 1 && day <= 31) return { day, month, year };
    }
  }
  return null;
}

function isRenewKeyword(line) {
  return RENEW.test(line) && !EXPIRE.test(line);
}

function isExpireKeyword(line) {
  return EXPIRE.test(line);
}

function parseAnchor(line, nextLine) {
  const current = tidyLine(line);
  const expires = isExpireKeyword(current);
  const renews = isRenewKeyword(current);
  const dateHere = parseDateParts(current);
  if (dateHere && (renews || expires || dateHere)) {
    if (renews || expires || dateHere) {
      const tagged = renews || expires;
      return {
        ...dateHere,
        expires: expires || false,
        renews: Boolean(renews) || (!expires && tagged),
        keyword: tagged,
        consumedNext: false,
      };
    }
  }
  if ((renews || expires) && !dateHere) {
    const next = parseDateParts(nextLine || '');
    if (next) {
      return {
        ...next,
        expires,
        renews: Boolean(renews) || !expires,
        keyword: true,
        consumedNext: true,
      };
    }
    return {
      day: 0,
      month: 0,
      year: 0,
      expires,
      renews: Boolean(renews) || !expires,
      keyword: true,
      consumedNext: false,
      incomplete: true,
    };
  }
  return null;
}

function resolveDate(parts, today) {
  if (!parts?.day || !parts?.month) return '';
  const todayParts = {
    y: Number(today.slice(0, 4)),
    m: Number(today.slice(5, 7)),
    d: Number(today.slice(8, 10)),
  };
  let year = parts.year || todayParts.y;
  let iso = toISO({ y: year, m: parts.month, d: Math.min(parts.day, 31) });
  if (!isValidDate(iso)) {
    const fallback = toISO({ y: year, m: parts.month, d: 1 });
    if (!isValidDate(fallback)) return '';
    iso = fallback;
  }
  if (!parts.year) {
    if (iso < today) {
      const next = toISO({ y: year + 1, m: parts.month, d: Number(iso.slice(8, 10)) });
      if (isValidDate(next)) iso = next;
    }
  }
  return isValidDate(iso) ? iso : '';
}

function inferPeriod(plan, nextDue, today, expires) {
  if (expires) return 'once';
  const hay = foldSimple(plan);
  if (YEARLY_PLAN.test(hay) || YEARLY_PLAN.test(plan || '')) return 'yearly';
  if (nextDue && today && daysBetween(today, nextDue) > 62) return 'yearly';
  return 'monthly';
}

function tidyName(name) {
  const trimmed = stripLeadingJunk(name);
  if (/^icloud\+?$/i.test(trimmed)) return 'iCloud+';
  return trimmed;
}

function parseBlock(lines, anchor, today) {
  const priceLine = [...lines].reverse().find((line) => extractSubscriptionPrice(line));
  const price = priceLine ? extractSubscriptionPrice(priceLine) : null;
  const leftovers = [];
  for (const line of lines) {
    const stripped = stripPrice(line);
    if (stripped) leftovers.push(stripped);
  }
  const name = tidyName(leftovers[0] || '');
  const plan = leftovers.slice(1).join(' ').replace(/(\d)(ГБ|GB|ТБ|TB)\b/gi, '$1 $2').trim();
  const nextDue = resolveDate(anchor, today);
  if (!name || !price || !nextDue) return null;
  const expires = Boolean(anchor.expires) && !anchor.renews;
  return {
    name: name.slice(0, 80),
    plan: plan.slice(0, 120),
    amount: price.amount,
    currency: price.currency || 'USD',
    nextDue,
    period: inferPeriod(plan, nextDue, today, expires),
    renewing: !expires,
  };
}

function collectAnchors(lines) {
  const anchors = [];
  for (let i = 0; i < lines.length; i += 1) {
    const anchor = parseAnchor(lines[i], lines[i + 1]);
    if (!anchor || anchor.incomplete) continue;
    if (!anchor.keyword && !extractSubscriptionPrice(lines[i])) {
      const onlyDate = tidyLine(lines[i]).length <= 28;
      if (!onlyDate) continue;
    }
    anchors.push({ index: i, ...anchor });
    if (anchor.consumedNext) i += 1;
  }
  return anchors;
}

export function countSubscriptionAnchors(text) {
  return collectAnchors(normalizeLines(text)).length;
}

export function looksLikeSubscriptionList(text) {
  const lines = normalizeLines(text);
  const anchors = collectAnchors(lines);
  if (anchors.filter((item) => item.keyword).length >= 2) return true;
  const prices = lines.filter((line) => extractSubscriptionPrice(line)?.currency).length;
  if (anchors.length >= 2 && prices >= 2) return true;
  return false;
}

export function parseAppStoreSubscriptions(text, today = todayISO()) {
  const lines = normalizeLines(text);
  const anchors = collectAnchors(lines);
  const entries = [];
  let start = 0;
  for (const anchor of anchors) {
    const block = lines.slice(start, anchor.index);
    const consumed = anchor.consumedNext ? lines[anchor.index + 1] : '';
    if (anchor.consumedNext && consumed && !parseDateParts(lines[anchor.index])) {
      /* date lived on the next line; keep it out of the following block */
    }
    const entry = parseBlock(block, anchor, today);
    if (entry) entries.push(entry);
    start = anchor.index + (anchor.consumedNext ? 2 : 1);
  }
  return entries;
}

function aliasList(item) {
  return String(item.aliases || '').split(/[,;\n]/).map((part) => part.trim()).filter(Boolean);
}

export function matchSubscriptionItem(items, entry) {
  const name = foldText(entry?.name || '');
  const plan = foldText(entry?.plan || '');
  if (!name) return null;
  let best = null;
  for (const item of items || []) {
    if (!item || item.status === 'done') continue;
    let score = 0;
    const itemName = foldText(item.name);
    if (itemName && itemName === name) score += 100;
    else if (itemName && name && (itemName.includes(name) || name.includes(itemName))) score += 80;
    const tokens = new Set(`${name} ${plan}`.split(' ').filter((token) => token.length >= 3));
    for (const token of itemName.split(' ').filter((part) => part.length >= 3)) {
      if (tokens.has(token)) score += 20;
    }
    for (const alias of aliasList(item)) {
      const folded = foldText(alias);
      if (!folded) continue;
      if (name.includes(folded) || plan.includes(folded) || folded.includes(name)) score += folded.includes(' ') ? 70 : 40;
    }
    if (plan && itemName && plan.includes(itemName)) score += 25;
    if (score > (best?.score || 0)) best = { item, score };
  }
  if (!best || best.score < 50) return null;
  return best;
}
