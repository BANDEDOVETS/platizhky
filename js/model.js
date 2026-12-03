import { LOCALES } from './i18n.js';

export const CURRENCIES = ['UAH', 'USD', 'EUR'];
export const BUILTIN_CATEGORIES = [
  { id: 'sub', nameKey: 'cat.subscription', color: '#AF52DE' },
  { id: 'util', nameKey: 'cat.utilities', color: '#FF9500' },
  { id: 'comm', nameKey: 'cat.comms', color: '#32ADE6' },
  { id: 'credit', nameKey: 'cat.credit', color: '#FF375F' },
  { id: 'other', nameKey: 'cat.other', color: '#8E8E93' },
];

export const COLOR_PRESETS = [
  '#FF3B30', '#FF9500', '#FFCC00', '#34C759', '#00C7BE',
  '#32ADE6', '#007AFF', '#5856D6', '#AF52DE', '#FF375F', '#8E8E93',
];

const STATUSES = ['active', 'paused', 'done'];
const RECURRENCE = ['monthly', 'yearly', 'interval', 'once'];
const UNITS = ['days', 'weeks', 'months'];
const THEMES = ['system', 'light', 'dark'];
const LOCALE_IDS = LOCALES.map((item) => item.id);

function pad(n) {
  return String(n).padStart(2, '0');
}

export function toISO({ y, m, d }) {
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function parseISO(iso) {
  return {
    y: Number(iso.slice(0, 4)),
    m: Number(iso.slice(5, 7)),
    d: Number(iso.slice(8, 10)),
  };
}

export function lastDay(year, month) {
  return new Date(year, month, 0).getDate();
}

export function isValidDate(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const { y, m, d } = parseISO(iso);
  if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1) return false;
  return d <= lastDay(y, m);
}

export function todayISO(now = new Date()) {
  return toISO({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() });
}

export function addDays(iso, days) {
  const { y, m, d } = parseISO(iso);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return toISO({ y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() });
}

export function addMonths(iso, months, anchorDay) {
  const { y, m, d } = parseISO(iso);
  const day = anchorDay ?? d;
  const index = y * 12 + (m - 1) + months;
  const ny = Math.floor(index / 12);
  const nm = index - ny * 12;
  const nd = Math.min(Math.max(1, day), lastDay(ny, nm + 1));
  return toISO({ y: ny, m: nm + 1, d: nd });
}

export function daysBetween(fromISO, toISODate) {
  const a = parseISO(fromISO);
  const b = parseISO(toISODate);
  const ua = Date.UTC(a.y, a.m - 1, a.d);
  const ub = Date.UTC(b.y, b.m - 1, b.d);
  return Math.round((ub - ua) / 86400000);
}

export function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function recurrenceOf(item) {
  return item.recurrence || { type: 'monthly', dayOfMonth: parseISO(item.nextDue).d };
}

function anchorDay(item, iso) {
  const rec = recurrenceOf(item);
  if (rec.type === 'yearly') return rec.day || parseISO(iso).d;
  return rec.dayOfMonth || parseISO(iso).d;
}

function intervalCount(item) {
  return clampInt(item.recurrence?.every, 1, 999, 1);
}

export function stepForward(item, iso) {
  const rec = recurrenceOf(item);
  if (rec.type === 'once') return null;
  if (rec.type === 'monthly') return addMonths(iso, 1, anchorDay(item, iso));
  if (rec.type === 'yearly') return addMonths(iso, 12, anchorDay(item, iso));
  const n = intervalCount(item);
  if (rec.unit === 'days') return addDays(iso, n);
  if (rec.unit === 'weeks') return addDays(iso, n * 7);
  return addMonths(iso, n, anchorDay(item, iso));
}

export function stepBackward(item, iso) {
  const rec = recurrenceOf(item);
  if (rec.type === 'once') return null;
  if (rec.type === 'monthly') return addMonths(iso, -1, anchorDay(item, iso));
  if (rec.type === 'yearly') return addMonths(iso, -12, anchorDay(item, iso));
  const n = intervalCount(item);
  if (rec.unit === 'days') return addDays(iso, -n);
  if (rec.unit === 'weeks') return addDays(iso, -n * 7);
  return addMonths(iso, -n, anchorDay(item, iso));
}

export function nextMonthlyOnOrAfter(dayOfMonth, fromISO) {
  const day = clampInt(dayOfMonth, 1, 31, 1);
  const { y, m } = parseISO(fromISO);
  const current = toISO({ y, m, d: Math.min(day, lastDay(y, m)) });
  if (current >= fromISO) return current;
  return addMonths(toISO({ y, m, d: 1 }), 1, day);
}

export function nextYearlyOnOrAfter(month, day, fromISO) {
  const mm = clampInt(month, 1, 12, 1);
  const dd = clampInt(day, 1, 31, 1);
  const { y } = parseISO(fromISO);
  const current = toISO({ y, m: mm, d: Math.min(dd, lastDay(y, mm)) });
  if (current >= fromISO) return current;
  const ny = y + 1;
  return toISO({ y: ny, m: mm, d: Math.min(dd, lastDay(ny, mm)) });
}

export function urgency(due, today) {
  const days = daysBetween(today, due);
  if (days < 0) return 'overdue';
  if (days <= 3) return 'soon';
  return 'later';
}

export function occurrencesInMonth(item, year, month) {
  if (!item || item.status === 'paused' || item.status === 'done') return [];
  if (!isValidDate(item.nextDue)) return [];
  const start = toISO({ y: year, m: month, d: 1 });
  const end = toISO({ y: year, m: month, d: lastDay(year, month) });
  if ((item.recurrence?.type || 'monthly') === 'once') {
    return item.nextDue >= start && item.nextDue <= end ? [item.nextDue] : [];
  }

  let cursor = item.nextDue;
  let guard = 0;
  while (cursor > end && guard++ < 4000) {
    const prev = stepBackward(item, cursor);
    if (!prev || prev >= cursor) return [];
    cursor = prev;
  }
  while (cursor < start && guard++ < 4000) {
    const next = stepForward(item, cursor);
    if (!next || next <= cursor) return [];
    cursor = next;
  }
  if (cursor < start || cursor > end) return [];

  guard = 0;
  while (guard++ < 400) {
    const prev = stepBackward(item, cursor);
    if (!prev || prev >= cursor || prev < start) break;
    cursor = prev;
  }

  const dates = [];
  guard = 0;
  while (cursor <= end && guard++ < 400) {
    if (cursor >= start) dates.push(cursor);
    const next = stepForward(item, cursor);
    if (!next || next <= cursor) break;
    cursor = next;
  }
  return dates;
}

export function monthGrid(year, month) {
  const first = toISO({ y: year, m: month, d: 1 });
  const weekday = new Date(year, month - 1, 1).getDay();
  const offset = (weekday + 6) % 7;
  const start = addDays(first, -offset);
  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const iso = addDays(start, i);
    cells.push({ iso, inMonth: Number(iso.slice(5, 7)) === month });
  }
  if (cells.slice(35).every((cell) => !cell.inMonth)) cells.length = 35;
  return cells;
}

export function parseAmount(raw) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0 || raw > 1e9) return null;
    return Math.round(raw * 100) / 100;
  }
  const cleaned = String(raw ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0 || value > 1e9) return null;
  return Math.round(value * 100) / 100;
}

export function isSafeUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (/[\s,;]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isHexColor(value) {
  return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value);
}

export function defaultCategories() {
  return BUILTIN_CATEGORIES.map((category) => ({
    id: category.id,
    nameKey: category.nameKey,
    color: category.color,
    customName: '',
    builtin: true,
  }));
}

export function defaultState() {
  return {
    version: 1,
    settings: { theme: 'system', locale: 'uk' },
    categories: defaultCategories(),
    items: [],
    payments: [],
  };
}

export function normalizeCategory(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 40) : '';
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
  const builtin = BUILTIN_CATEGORIES.find((category) => category.id === id);
  const customName = String(raw.customName ?? '').trim().slice(0, 40);
  if (!builtin && !customName) return null;
  return {
    id,
    nameKey: builtin?.nameKey || '',
    color: isHexColor(raw.color) ? raw.color.toUpperCase() : (builtin?.color || '#8E8E93'),
    customName,
    builtin: Boolean(builtin),
  };
}

export function normalizeItem(raw, fallbackCategoryId = 'other') {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name ?? '').trim().slice(0, 80);
  if (!name || !isValidDate(raw.nextDue)) return null;
  const amount = parseAmount(raw.amount);
  if (amount == null) return null;
  const id = typeof raw.id === 'string' && /^[A-Za-z0-9_-]+$/.test(raw.id) ? raw.id.slice(0, 80) : '';
  const rec = raw.recurrence && typeof raw.recurrence === 'object' ? raw.recurrence : {};
  const type = RECURRENCE.includes(rec.type) ? rec.type : 'monthly';
  const dayFromDue = Number(raw.nextDue.slice(8, 10));
  const monthFromDue = Number(raw.nextDue.slice(5, 7));
  const payUrl = isSafeUrl(raw.payUrl) ? String(raw.payUrl).trim().slice(0, 500) : '';
  return {
    id,
    name,
    categoryId: typeof raw.categoryId === 'string' && raw.categoryId
      ? raw.categoryId.slice(0, 40)
      : fallbackCategoryId,
    amountType: raw.amountType === 'variable' ? 'variable' : 'fixed',
    amount,
    currency: CURRENCIES.includes(raw.currency) ? raw.currency : 'UAH',
    recurrence: {
      type,
      dayOfMonth: clampInt(rec.dayOfMonth, 1, 31, dayFromDue),
      month: clampInt(rec.month, 1, 12, monthFromDue),
      day: clampInt(rec.day, 1, 31, dayFromDue),
      every: clampInt(rec.every, 1, 999, 1),
      unit: UNITS.includes(rec.unit) ? rec.unit : 'months',
    },
    nextDue: raw.nextDue,
    consequence: String(raw.consequence ?? '').trim().slice(0, 240),
    paymentMethod: String(raw.paymentMethod ?? '').trim().slice(0, 80),
    payUrl,
    notes: String(raw.notes ?? '').trim().slice(0, 1000),
    aliases: String(raw.aliases ?? '').trim().slice(0, 200),
    status: STATUSES.includes(raw.status) ? raw.status : 'active',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  };
}

export function normalizePayment(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(raw.id)) return null;
  if (!isValidDate(raw.paidAt)) return null;
  const amount = parseAmount(raw.amount);
  if (amount == null) return null;
  return {
    id: raw.id.slice(0, 80),
    itemId: typeof raw.itemId === 'string' ? raw.itemId.slice(0, 80) : '',
    itemName: String(raw.itemName ?? '').trim().slice(0, 80),
    categoryId: typeof raw.categoryId === 'string' ? raw.categoryId.slice(0, 40) : '',
    categoryName: String(raw.categoryName ?? '').trim().slice(0, 40),
    paidAt: raw.paidAt,
    amount,
    currency: CURRENCIES.includes(raw.currency) ? raw.currency : 'UAH',
    previousDue: isValidDate(raw.previousDue) ? raw.previousDue : '',
    newDue: isValidDate(raw.newDue) ? raw.newDue : '',
    previousStatus: STATUSES.includes(raw.previousStatus) ? raw.previousStatus : 'active',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    receipt: normalizeReceipt(raw.receipt),
  };
}

export function normalizeReceipt(raw) {
  const data = typeof raw === 'string' ? raw : raw?.data;
  if (typeof data !== 'string') return null;
  const compact = data.replace(/\s/g, '');
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(compact)) return null;
  if (compact.length > 2000000) return null;
  return compact;
}

export function normalizeBackup(data) {
  if (!data || typeof data !== 'object' || data.app !== 'platizhky' || data.version !== 1) {
    throw new Error('bad-backup');
  }
  if (!Array.isArray(data.categories) || !Array.isArray(data.items) || !Array.isArray(data.payments)) {
    throw new Error('bad-backup');
  }
  const seenCats = new Set();
  let categories = [];
  for (const raw of data.categories) {
    const category = normalizeCategory(raw);
    if (!category || seenCats.has(category.id)) continue;
    seenCats.add(category.id);
    categories.push(category);
  }
  if (!categories.length) categories = defaultCategories();
  const catIds = new Set(categories.map((category) => category.id));
  const fallback = categories[0].id;
  const seenItems = new Set();
  const items = [];
  for (const raw of data.items) {
    const item = normalizeItem(raw, fallback);
    if (!item || !item.id || seenItems.has(item.id)) continue;
    if (!catIds.has(item.categoryId)) item.categoryId = fallback;
    seenItems.add(item.id);
    items.push(item);
  }
  const seenPays = new Set();
  const payments = [];
  for (const raw of data.payments) {
    const payment = normalizePayment(raw);
    if (!payment || seenPays.has(payment.id)) continue;
    seenPays.add(payment.id);
    payments.push(payment);
  }
  const locale = LOCALE_IDS.includes(data.settings?.locale) ? data.settings.locale : 'uk';
  const theme = THEMES.includes(data.settings?.theme) ? data.settings.theme : 'system';
  return {
    version: 1,
    settings: { theme, locale },
    categories,
    items,
    payments,
  };
}

export function coerceState(stored) {
  if (!stored || typeof stored !== 'object') return defaultState();
  try {
    return normalizeBackup({
      app: 'platizhky',
      version: 1,
      settings: stored.settings,
      categories: stored.categories,
      items: stored.items,
      payments: stored.payments,
    });
  } catch {
    return defaultState();
  }
}

export function applyPayment(item, { paidAt, amount, id, categoryName = '', now = '', receipt = null }) {
  const previousDue = item.nextDue;
  const previousStatus = item.status;
  let status = item.status === 'paused' ? 'active' : item.status;
  let nextDue = previousDue;
  if (item.recurrence?.type === 'once') {
    status = 'done';
  } else {
    const rolled = stepForward(item, previousDue);
    if (rolled) nextDue = rolled;
    if (status === 'done') status = 'active';
  }
  const stamp = now || new Date().toISOString();
  return {
    item: { ...item, nextDue, status, updatedAt: stamp },
    payment: {
      id,
      itemId: item.id,
      itemName: item.name,
      categoryId: item.categoryId,
      categoryName,
      paidAt,
      amount,
      currency: item.currency,
      previousDue,
      newDue: status === 'done' ? '' : nextDue,
      previousStatus,
      createdAt: stamp,
      receipt: normalizeReceipt(receipt),
    },
  };
}

export function restoreAfterUndo(item, payment, now = '') {
  if (!item || !payment) return { item, restored: false };
  const stamp = now || new Date().toISOString();
  if (payment.newDue) {
    if (item.nextDue !== payment.newDue) return { item, restored: false };
    return {
      item: {
        ...item,
        nextDue: payment.previousDue || item.nextDue,
        status: payment.previousStatus || 'active',
        updatedAt: stamp,
      },
      restored: true,
    };
  }
  if (item.status === 'done' && item.nextDue === payment.previousDue) {
    return {
      item: { ...item, status: payment.previousStatus || 'active', updatedAt: stamp },
      restored: true,
    };
  }
  return { item, restored: false };
}

export function intlTag(locale) {
  return LOCALES.find((item) => item.id === locale)?.intl || 'uk-UA';
}

export function formatMoney(amount, currency, localeTag) {
  try {
    return new Intl.NumberFormat(localeTag, {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
    }).format(amount);
  } catch {
    return new Intl.NumberFormat(localeTag, {
      style: 'currency',
      currency,
    }).format(amount);
  }
}

export function formatDate(iso, localeTag, options = {}) {
  const { y, m, d } = parseISO(iso);
  const fmt = { day: 'numeric', month: 'long', year: 'numeric', ...options };
  if (fmt.year === false) delete fmt.year;
  return new Intl.DateTimeFormat(localeTag, fmt).format(new Date(y, m - 1, d));
}

export function formatMonth(year, month, localeTag) {
  const formatted = new Intl.DateTimeFormat(localeTag, {
    month: 'long',
    year: 'numeric',
  }).format(new Date(year, month - 1, 1));
  return formatted.charAt(0).toLocaleUpperCase(localeTag) + formatted.slice(1);
}

export function formatDayMonth(month, day, localeTag) {
  const year = 2024;
  const d = Math.min(day, lastDay(year, month));
  const formatted = new Intl.DateTimeFormat(localeTag, {
    day: 'numeric',
    month: 'long',
  }).format(new Date(year, month - 1, d));
  return formatted;
}

export function weekdayHeaders(localeTag) {
  const fmt = new Intl.DateTimeFormat(localeTag, { weekday: 'short' });
  const headers = [];
  for (let i = 0; i < 7; i += 1) {
    headers.push(fmt.format(new Date(2024, 0, 1 + i)));
  }
  return headers;
}

export function roundMoney(value) {
  return Math.round(value * 100) / 100;
}
