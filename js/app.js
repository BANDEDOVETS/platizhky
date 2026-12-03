import { countdownLabel, pluralKey, t } from './i18n.js';
import { buildICS, icsStamp } from './ics.js';
import { buildDemo } from './demo.js';
import { compressImage, readClipboardImage, recognizeImage } from './ocr.js';
import { parseCaptureHash, parseReceipt, rankItems } from './receipt.js';
import { looksLikeSubscriptionList, matchSubscriptionItem, parseAppStoreSubscriptions } from './subscriptions.js';
import { alignAnchor, buildStats, shiftAnchor } from './stats.js';
import {
  COLOR_PRESETS,
  applyPayment,
  clampInt,
  coerceState,
  daysBetween,
  defaultCategories,
  formatDate,
  formatDayMonth,
  formatMoney,
  intlTag,
  normalizeReceipt,
  isSafeUrl,
  isValidDate,
  lastDay,
  monthGrid,
  nextMonthlyOnOrAfter,
  nextYearlyOnOrAfter,
  normalizeBackup,
  occurrencesInMonth,
  parseAmount,
  restoreAfterUndo,
  roundMoney,
  todayISO,
  urgency,
  weekdayHeaders,
} from './model.js';
import { loadState, saveState } from './store.js';

const VERSION = '1.1.0';
const TEXT_FIELDS = ['name', 'amount', 'consequence', 'paymentMethod', 'payUrl', 'notes', 'aliases', 'customName'];

const state = {
  ready: false,
  fatal: false,
  tab: 'home',
  settings: { theme: 'system', locale: 'uk' },
  categories: [],
  items: [],
  payments: [],
  today: '',
  query: '',
  showDone: false,
  calendar: { year: 2026, month: 1, selected: '' },
  stats: { mode: 'month', anchor: '', currency: 'UAH' },
  sheet: null,
  confirm: null,
  pendingBackup: null,
  animateSheet: false,
  animateConfirm: false,
  pendingFocus: '',
  resetScroll: false,
};

const app = () => document.getElementById('app');
let toastTimer = 0;
let busy = false;

function tr(key, vars) {
  return t(state.settings.locale, key, vars);
}

function tag() {
  return intlTag(state.settings.locale);
}

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function safeColor(color) {
  return /^#[0-9A-Fa-f]{6}$/.test(color || '') ? color : '#8E8E93';
}

function ink(color) {
  const hex = safeColor(color).slice(1);
  const channel = (start) => Number.parseInt(hex.slice(start, start + 2), 16);
  const luma = (channel(0) * 299 + channel(2) * 587 + channel(4) * 114) / 1000;
  return luma > 170 ? '#1c1c1e' : '#ffffff';
}

function money(amount, currency, approx = false) {
  const formatted = formatMoney(amount, currency, tag());
  return approx ? `≈ ${formatted}` : formatted;
}

function catById(id) {
  return state.categories.find((category) => category.id === id) || null;
}

function catLabel(category, fallback = '') {
  if (!category) return fallback;
  if (category.customName) return category.customName;
  if (category.nameKey) return tr(category.nameKey);
  return fallback || category.id;
}

function ordinal(n) {
  const value = n % 100;
  if (value >= 11 && value <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

function scheduleText(item) {
  const rec = item.recurrence;
  if (rec.type === 'once') return tr('recurrence.once');
  if (rec.type === 'monthly') {
    const day = state.settings.locale === 'en' ? ordinal(rec.dayOfMonth) : rec.dayOfMonth;
    return tr('recurrence.monthly', { day });
  }
  if (rec.type === 'yearly') {
    return tr('recurrence.yearly', { date: formatDayMonth(rec.month, rec.day, tag()) });
  }
  const n = rec.every || 1;
  return tr(`recurrence.every.${rec.unit}.${pluralKey(state.settings.locale, n)}`, { n });
}

function monthTitle(year, month) {
  const name = new Intl.DateTimeFormat(tag(), { month: 'long' }).format(new Date(year, month - 1, 1));
  return `${name.charAt(0).toLocaleUpperCase(tag()) + name.slice(1)} ${year}`;
}

function showToast(message) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('show');
  }, 2800);
}

async function persist() {
  try {
    await saveState(state);
    return true;
  } catch {
    showToast(tr('toast.storage'));
    return false;
  }
}

function applyTheme() {
  const mode = state.settings.theme;
  const dark = mode === 'dark' || (mode !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  document.documentElement.lang = state.settings.locale === 'en'
    ? 'en'
    : state.settings.locale === 'pl' ? 'pl' : 'uk';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? '#000000' : '#F2F2F7';
  document.title = tr('app.title');
  const skip = document.getElementById('skip');
  if (skip) skip.textContent = tr('a11y.skip');
}

function tabFromHash() {
  const tab = location.hash.replace('#', '');
  return ['home', 'calendar', 'history', 'stats', 'settings'].includes(tab) ? tab : 'home';
}

const glyph = '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M3.2 1.6h9.6v12.1l-1.2-.9-1.2.9-1.2-.9-1.2.9-1.2-.9-1.2.9-1.2-.9-1.2.9V1.6Zm2 3.2h5.6v1.3H5.2V4.8Zm0 2.6h4.2v1.3H5.2V7.4Z"/></svg>';

function icon(paths) {
  return `<svg viewBox="0 0 25 25" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
}

const icons = {
  home: icon('<path d="M4.5 11.2 12.5 4.5l8 6.7V20a1.2 1.2 0 0 1-1.2 1.2h-4.4V14h-4.8v7.2H5.7A1.2 1.2 0 0 1 4.5 20Z"/>'),
  calendar: icon('<rect x="4" y="5" width="17" height="15.5" rx="2"/><path d="M4 10h17M8.5 3.5v4M16.5 3.5v4"/>'),
  history: icon('<circle cx="12.5" cy="13" r="7.2"/><path d="M12.5 9.2V13l2.6 2"/>'),
  settings: icon('<path d="M4 8h17M4 12.5h17M4 17h17"/><circle cx="9" cy="8" r="2.1" fill="var(--tabbar)"/><circle cx="16" cy="12.5" r="2.1" fill="var(--tabbar)"/><circle cx="11" cy="17" r="2.1" fill="var(--tabbar)"/>'),
  stats: icon('<path d="M5 19.5V11M10 19.5V6.5M15 19.5v-6M20 19.5V8"/>'),
  plus: icon('<path d="M12.5 6v13M6 12.5h13"/>'),
  receipt: icon('<path d="M7 4.5h11v16l-1.6-1.2-1.5 1.2-1.5-1.2-1.5 1.2-1.5-1.2L7 20.5Z"/><path d="M9.5 9h6M9.5 12.5h6M9.5 16h3.5"/>'),
  left: icon('<path d="M14.5 6.5 9 12.5l5.5 6"/>'),
  right: icon('<path d="M10.5 6.5 16 12.5l-5.5 6"/>'),
  check: icon('<path d="M5 12.5 10 17.5 20 7.5"/>'),
  search: icon('<circle cx="11" cy="11" r="5.2"/><path d="m15 15 4.2 4.2"/>'),
  empty: '<svg viewBox="0 0 64 64" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="14" y="10" width="36" height="44" rx="8"/><path d="M22 24h20M22 32h14M22 40h10"/><circle cx="44" cy="44" r="8" fill="none"/><path d="m41 44 2 2 4-4"/></svg>',
};

function render() {
  const root = app();
  if (!root) return;
  const active = document.activeElement;
  const focusId = active && root.contains(active) ? active.id : '';
  const selection = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;
  const screen = document.getElementById('screen');
  const scroll = screen ? screen.scrollTop : 0;
  const sheetBody = document.querySelector('.sheet-body');
  const sheetScroll = sheetBody ? sheetBody.scrollTop : 0;
  const pending = state.pendingFocus;
  state.pendingFocus = '';

  root.innerHTML = shell();
  document.body.classList.toggle('sheet-open', Boolean(state.sheet || state.confirm));

  const nextScreen = document.getElementById('screen');
  if (nextScreen) nextScreen.scrollTop = state.resetScroll ? 0 : scroll;
  state.resetScroll = false;
  const nextSheet = document.querySelector('.sheet-body');
  if (nextSheet) nextSheet.scrollTop = sheetScroll;

  const focusTarget = pending || focusId;
  if (focusTarget) {
    const element = document.getElementById(focusTarget);
    if (element) {
      element.focus();
      if (!pending && selection != null && focusTarget === focusId && element.setSelectionRange) {
        try { element.setSelectionRange(selection, selection); } catch { /* date inputs */ }
      }
    }
  }
}

function shell() {
  if (state.fatal) {
    return `<div class="fatal"><h1>${esc(tr('app.title'))}</h1><p>${esc(tr('storage.error'))}</p><button type="button" class="btn-block" data-action="retry">${esc(tr('storage.retry'))}</button></div>`;
  }
  return `${screenView()}${tabbar()}${sheetView()}${confirmView()}`;
}

function tabbar() {
  const tabs = [
    ['home', icons.home, 'tabs.home'],
    ['calendar', icons.calendar, 'tabs.calendar'],
    ['history', icons.history, 'tabs.history'],
    ['stats', icons.stats, 'tabs.stats'],
    ['settings', icons.settings, 'tabs.settings'],
  ];
  return `<nav class="tabbar" aria-label="${esc(tr('a11y.tabs'))}">${tabs.map(([id, iconSvg, key]) => {
    const current = state.tab === id ? ' aria-current="page"' : '';
    return `<button type="button" class="tab" data-action="tab" data-tab="${id}"${current}>${iconSvg}<span>${esc(tr(key))}</span></button>`;
  }).join('')}</nav>`;
}

function screenView() {
  const titles = {
    home: tr('app.title'),
    calendar: monthTitle(state.calendar.year, state.calendar.month),
    history: tr('tabs.history'),
    stats: tr('tabs.stats'),
    settings: tr('tabs.settings'),
  };
  const compact = state.tab === 'calendar' || state.tab === 'stats' ? ' compact' : '';
  const add = state.tab === 'settings'
    ? ''
    : `<span class="title-actions">${state.tab === 'home' ? `<button type="button" class="icon-btn" data-action="add-receipt" aria-label="${esc(tr('a11y.addReceipt'))}">${icons.receipt}</button>` : ''}<button type="button" class="icon-btn" data-action="add" aria-label="${esc(tr('a11y.add'))}">${icons.plus}</button></span>`;
  const monthLine = state.tab === 'calendar' ? `<div class="month-line">
      <button type="button" class="chev" data-action="month" data-delta="-1" aria-label="${esc(tr('a11y.prevMonth'))}">${icons.left}</button>
      <button type="button" class="today-btn" data-action="today">${esc(tr('action.today'))}</button>
      <button type="button" class="chev" data-action="month" data-delta="1" aria-label="${esc(tr('a11y.nextMonth'))}">${icons.right}</button>
    </div>` : '';
  const body = {
    home: homeView(),
    calendar: calendarView(),
    history: historyView(),
    stats: statsView(),
    settings: settingsView(),
  }[state.tab];
  return `<div class="screen" id="screen">
    <header class="topbar">
      <div class="title-row${compact}"><h1>${esc(titles[state.tab])}</h1>${add}</div>
      ${monthLine}
    </header>
    <div class="content">${body}</div>
  </div>`;
}

function homeView() {
  if (!state.items.length) return emptyHome();
  const query = state.query.trim().toLocaleLowerCase(tag());
  const matched = state.items.filter((item) => {
    if (!query) return true;
    const category = catLabel(catById(item.categoryId));
    return [item.name, item.aliases, category, item.notes, item.consequence, item.paymentMethod]
      .join(' ')
      .toLocaleLowerCase(tag())
      .includes(query);
  });
  const search = state.items.length >= 6 ? `<label class="search">${icons.search}
      <input id="search" data-bind="query" type="search" enterkeyhint="search" placeholder="${esc(tr('home.search'))}" value="${esc(state.query)}" aria-label="${esc(tr('a11y.search'))}">
    </label>` : '';
  if (!matched.length) {
    return `${search}${summaryLine()}<div class="empty"><h2>${esc(tr('home.noResults'))}</h2></div>`;
  }
  const active = matched.filter((item) => item.status === 'active');
  const buckets = { overdue: [], soon: [], later: [] };
  for (const item of active) {
    const days = daysBetween(state.today, item.nextDue);
    const key = days < 0 ? 'overdue' : days <= 3 ? 'soon' : 'later';
    buckets[key].push({ item, days });
  }
  const byDays = (a, b) => a.days - b.days || a.item.name.localeCompare(b.item.name, tag());
  buckets.overdue.sort(byDays);
  buckets.soon.sort(byDays);
  buckets.later.sort(byDays);
  const paused = matched.filter((item) => item.status === 'paused');
  const done = matched.filter((item) => item.status === 'done');
  const block = (key, rows) => {
    if (!rows.length) return '';
    return `<h2 class="section-label">${esc(tr(`home.${key}`))}</h2><div class="group">${rows.map(({ item }) => paymentRow(item)).join('')}</div>`;
  };
  const pausedBlock = paused.length
    ? `<h2 class="section-label">${esc(tr('home.paused'))}</h2><div class="group">${paused.map((item) => paymentRow(item, false)).join('')}</div>`
    : '';
  const doneBlock = done.length
    ? `<div class="group"><button type="button" class="check-row" data-action="toggle-done" aria-expanded="${state.showDone}">
        <span class="grow">${esc(tr('home.done'))} · ${done.length}</span>${state.showDone ? icons.check : ''}
      </button>${state.showDone ? done.map((item) => paymentRow(item, false)).join('') : ''}</div>`
    : '';
  const sections = `${block('overdue', buckets.overdue)}${block('soon', buckets.soon)}${block('later', buckets.later)}`;
  const nothing = sections ? '' : `<p class="footnote">${esc(tr('home.nothingDue'))}</p>`;
  return `${search}${summaryLine()}${sections}${nothing}${pausedBlock}${doneBlock}`;
}

function emptyHome() {
  return `<div class="empty">${icons.empty}<h2>${esc(tr('home.emptyTitle'))}</h2><p>${esc(tr('home.emptyBody'))}</p></div>
    <div class="stack">
      <button type="button" class="btn-block" data-action="add">${esc(tr('home.emptyAdd'))}</button>
      <button type="button" class="btn-secondary" data-action="import-subs">${esc(tr('subs.import'))}</button>
      <button type="button" class="btn-secondary" data-action="ask-demo">${esc(tr('home.emptyDemo'))}</button>
    </div>`;
}

function summaryLine() {
  const overdue = state.items.filter((item) => item.status === 'active' && item.nextDue < state.today).length;
  const [year, month] = state.today.split('-').map(Number);
  const totals = sumExpected(monthEvents(year, month).dues);
  if (!overdue && !totals.length) {
    return `<p class="summary-line">${esc(tr('home.summaryEmpty'))}</p>`;
  }
  const parts = [];
  if (overdue) parts.push(`<span class="danger">${esc(tr('home.overdue'))}: ${overdue}</span>`);
  for (const total of totals) {
    parts.push(`<span>${esc(tr('home.expected'))} ${esc(money(total.amount, total.currency, total.approx))}</span>`);
  }
  return `<p class="summary-line">${parts.join('<span class="dotsep">·</span>')}</p>`;
}

function paymentRow(item, withPay = true) {
  const category = catById(item.categoryId);
  const days = daysBetween(state.today, item.nextDue);
  const level = item.status === 'active' ? urgency(item.nextDue, state.today) : '';
  const badgeClass = level === 'overdue' ? 'overdue' : level === 'soon' ? 'soon' : '';
  const badgeText = item.status === 'paused'
    ? tr('badge.paused')
    : item.status === 'done' ? tr('badge.done') : countdownLabel(days, state.settings.locale);
  const amount = money(item.amount, item.currency, item.amountType === 'variable');
  const note = item.consequence ? `<span class="cell-note">${esc(item.consequence)}</span>` : '';
  const pay = withPay && item.status === 'active'
    ? `<button type="button" class="pay" data-action="pay" data-id="${esc(item.id)}" aria-label="${esc(tr('a11y.pay', { name: item.name }))}">${esc(tr('action.paid'))}</button>`
    : '';
  const cls = ['cell', 'has-icon', level === 'overdue' ? 'is-overdue' : '', level === 'soon' ? 'is-soon' : '', item.status === 'active' ? '' : 'is-muted'].filter(Boolean).join(' ');
  return `<div class="${cls}">
    <button type="button" class="cell-open" data-action="open" data-id="${esc(item.id)}">
      ${iconTile(category)}
      <span class="cell-body">
        <span class="cell-title">${esc(item.name)}</span>
        <span class="cell-sub"><span class="amount ${level === 'overdue' ? 'neg' : ''}">${esc(amount)}</span><span class="badge ${badgeClass}">${esc(badgeText)}</span></span>
        ${note}
      </span>
    </button>
    ${pay}
  </div>`;
}

function iconTile(category) {
  const color = safeColor(category?.color);
  return `<span class="app-icon" style="background:${color};color:${ink(color)}">${glyph}</span>`;
}

function monthEvents(year, month) {
  const dues = [];
  for (const item of state.items) {
    if (item.status !== 'active') continue;
    for (const iso of occurrencesInMonth(item, year, month)) {
      const paid = state.payments.some((payment) => payment.itemId === item.id && payment.previousDue === iso);
      dues.push({ item, iso, paid });
    }
  }
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  const paid = state.payments.filter((payment) => payment.paidAt.startsWith(prefix));
  return { dues, paid };
}

function sumExpected(dues) {
  const map = new Map();
  for (const due of dues) {
    const current = map.get(due.item.currency) || { currency: due.item.currency, amount: 0, approx: false };
    current.amount = roundMoney(current.amount + due.item.amount);
    if (due.item.amountType === 'variable') current.approx = true;
    map.set(due.item.currency, current);
  }
  return [...map.values()];
}

function sumPaid(payments) {
  const map = new Map();
  for (const payment of payments) {
    const current = map.get(payment.currency) || { currency: payment.currency, amount: 0 };
    current.amount = roundMoney(current.amount + payment.amount);
    map.set(payment.currency, current);
  }
  return [...map.values()];
}

function calendarView() {
  const { year, month, selected } = state.calendar;
  const data = monthEvents(year, month);
  const byDay = new Map();
  for (const due of data.dues) {
    const list = byDay.get(due.iso) || [];
    list.push({ kind: 'due', ...due });
    byDay.set(due.iso, list);
  }
  for (const payment of data.paid) {
    const listed = (byDay.get(payment.paidAt) || []).some((entry) => entry.kind === 'due' && entry.item.id === payment.itemId && entry.paid && entry.iso === payment.previousDue);
    if (listed) continue;
    const list = byDay.get(payment.paidAt) || [];
    list.push({ kind: 'paid', payment });
    byDay.set(payment.paidAt, list);
  }
  const headers = weekdayHeaders(tag()).map((day) => `<span>${esc(day)}</span>`).join('');
  const cells = monthGrid(year, month).map((cell) => {
    const list = byDay.get(cell.iso) || [];
    const dots = list.slice(0, 3).map((entry) => {
      const categoryId = entry.kind === 'paid' ? entry.payment.categoryId : entry.item.categoryId;
      return `<i style="background:${safeColor(catById(categoryId)?.color)}"></i>`;
    }).join('');
    const classes = ['day', cell.inMonth ? '' : 'out', cell.iso === state.today ? 'today' : '', cell.iso === selected ? 'selected' : ''].filter(Boolean).join(' ');
    return `<button type="button" class="${classes}" data-action="select-day" data-date="${cell.iso}" aria-pressed="${cell.iso === selected}" aria-label="${esc(formatDate(cell.iso, tag(), { weekday: 'long' }))}">
      <span class="num">${Number(cell.iso.slice(8, 10))}</span><span class="dots">${dots}</span>
    </button>`;
  }).join('');
  const dayList = byDay.get(selected) || [];
  const dayBody = dayList.length
    ? `<div class="group">${dayList.map((entry) => entry.kind === 'due' ? dueLine(entry) : paidLine(entry.payment)).join('')}</div>`
    : `<p class="footnote">${esc(tr('calendar.emptyDay'))}</p>`;
  return `<div class="weekdays" aria-hidden="true">${headers}</div>
    <div class="grid" role="group" aria-label="${esc(tr('tabs.calendar'))}">${cells}</div>
    <h2 class="day-head">${esc(formatDate(selected, tag(), { weekday: 'long' }))}</h2>
    ${dayBody}
    ${totalsBlock(data)}
    <p class="footnote">${esc(tr('calendar.hint'))}</p>`;
}

function dueLine(entry) {
  if (!entry.paid && entry.iso === entry.item.nextDue) return paymentRow(entry.item);
  const extra = entry.paid ? tr('badge.paid') : countdownLabel(daysBetween(state.today, entry.iso), state.settings.locale);
  return quietRow(entry.item, extra, entry.paid);
}

function paidLine(payment) {
  const category = catById(payment.categoryId);
  return `<button type="button" class="nav-row has-icon" data-action="open" data-id="${esc(payment.itemId)}">
    ${iconTile(category)}
    <span class="grow"><span class="cell-title">${esc(payment.itemName)}</span><span class="cell-sub">${esc(tr('badge.paid'))}</span></span>
    <span class="amount">${esc(money(payment.amount, payment.currency))}</span>
  </button>`;
}

function quietRow(item, extra, paid = false) {
  const category = catById(item.categoryId);
  return `<button type="button" class="nav-row has-icon" data-action="open" data-id="${esc(item.id)}">
    ${iconTile(category)}
    <span class="grow"><span class="cell-title">${esc(item.name)}</span><span class="cell-sub"><span class="badge ${paid ? 'ok' : ''}">${esc(extra)}</span></span></span>
    <span class="amount">${esc(money(item.amount, item.currency, item.amountType === 'variable'))}</span>
  </button>`;
}

function totalsBlock(data) {
  const expected = sumExpected(data.dues);
  const paid = sumPaid(data.paid);
  if (!expected.length && !paid.length) return `<p class="footnote">${esc(tr('calendar.noMoney'))}</p>`;
  const lines = [
    ...expected.map((total) => kv(tr('calendar.expected'), money(total.amount, total.currency, total.approx))),
    ...paid.map((total) => kv(tr('calendar.paid'), money(total.amount, total.currency))),
  ];
  const byCategory = new Map();
  for (const due of data.dues) {
    const key = `${due.item.categoryId}:${due.item.currency}`;
    const current = byCategory.get(key) || {
      categoryId: due.item.categoryId,
      currency: due.item.currency,
      amount: 0,
      approx: false,
    };
    current.amount = roundMoney(current.amount + due.item.amount);
    if (due.item.amountType === 'variable') current.approx = true;
    byCategory.set(key, current);
  }
  const categoryRows = [...byCategory.values()].map((row) => {
    const category = catById(row.categoryId);
    return `<div class="kv"><span class="cat-name"><i class="mini-dot" style="background:${safeColor(category?.color)}"></i>${esc(catLabel(category))}</span><strong>${esc(money(row.amount, row.currency, row.approx))}</strong></div>`;
  }).join('');
  return `<h2 class="section-label">${esc(tr('calendar.byCategory'))}</h2><div class="group">${lines.join('')}${categoryRows}</div>`;
}

function kv(label, value) {
  return `<div class="kv"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
}

function statsView() {
  if (!state.stats.anchor) state.stats.anchor = alignAnchor(state.stats.mode, state.today);
  const currencies = currenciesInUse();
  if (!currencies.includes(state.stats.currency)) state.stats.currency = currencies[0];
  const report = buildStats({
    items: state.items,
    payments: state.payments,
    mode: state.stats.mode,
    anchor: state.stats.anchor,
    today: state.today,
    currency: state.stats.currency,
  });
  const modes = segment('stats-mode', [
    ['month', tr('stats.month')],
    ['half', tr('stats.half')],
    ['year', tr('stats.year')],
  ], state.stats.mode, tr('tabs.stats'));
  const moneyOf = (amount, approx = false) => money(amount, report.currency, approx);
  const currencySwitch = currencies.length > 1
    ? `<div class="stats-currency">${segment('stats-currency', currencies.map((code) => [code, code === 'UAH' ? '₴' : code === 'USD' ? '$' : '€']), state.stats.currency, tr('editor.currency'))}</div>`
    : '';
  return `<div class="stats-switch">${modes}</div>
    <div class="month-line">
      <button type="button" class="chev" data-action="stats-shift" data-delta="-1" aria-label="${esc(tr('a11y.prevPeriod'))}">${icons.left}</button>
      <h2 class="stats-label">${esc(statsPeriodLabel(report.range))}</h2>
      <button type="button" class="chev" data-action="stats-shift" data-delta="1" aria-label="${esc(tr('a11y.nextPeriod'))}">${icons.right}</button>
    </div>
    ${currencySwitch}
    <div class="group">
      ${kv(tr('stats.paid'), moneyOf(report.paid))}
      ${kv(tr('stats.upcoming'), moneyOf(report.planned, report.plannedApprox))}
      ${kv(tr('stats.total'), moneyOf(report.total, report.plannedApprox))}
    </div>
    ${report.total ? chartCard(report) : `<p class="footnote">${esc(tr('stats.empty'))}</p>`}
    <p class="footnote">${esc(tr('stats.hint'))}</p>
    ${categoryBlock(report)}
    ${subscriptionBlock(report)}`;
}

function currenciesInUse() {
  const found = new Set();
  for (const item of state.items) found.add(item.currency);
  for (const payment of state.payments) found.add(payment.currency);
  const list = ['UAH', 'USD', 'EUR'].filter((code) => found.has(code));
  return list.length ? list : ['UAH'];
}

function statsPeriodLabel(range) {
  const start = range.start;
  const end = range.end;
  if (range.mode === 'year') return start.slice(0, 4);
  if (range.mode === 'month') return monthTitle(Number(start.slice(0, 4)), Number(start.slice(5, 7)));
  const fmt = new Intl.DateTimeFormat(tag(), { month: 'short' });
  const cap = (iso) => {
    const name = fmt.format(new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, 1));
    return name.charAt(0).toLocaleUpperCase(tag()) + name.slice(1);
  };
  return `${cap(start)} – ${cap(end)} ${end.slice(0, 4)}`;
}

function chartCard(report) {
  const max = Math.max(...report.buckets.map((bucket) => bucket.paid + bucket.planned), 1);
  const width = 320;
  const plot = 108;
  const gap = report.range.mode === 'month' ? 1.5 : 6;
  const bar = (width - gap * (report.buckets.length - 1)) / report.buckets.length;
  const bars = report.buckets.map((bucket, index) => {
    const x = index * (bar + gap);
    const paidH = (bucket.paid / max) * plot;
    const planH = (bucket.planned / max) * plot;
    const base = 112;
    const showLabel = report.range.mode !== 'month' || [1, 8, 15, 22, 28].includes(Number(bucket.key.slice(8, 10)));
    const label = report.range.mode === 'month'
      ? bucket.key.slice(8, 10).replace(/^0/, '')
      : report.range.mode === 'year'
        ? String(Number(bucket.start.slice(5, 7)))
        : new Intl.DateTimeFormat(tag(), { month: 'short' }).format(new Date(Number(bucket.start.slice(0, 4)), Number(bucket.start.slice(5, 7)) - 1, 1));
    return `${planH ? `<rect x="${x.toFixed(2)}" y="${(base - paidH - planH).toFixed(2)}" width="${bar.toFixed(2)}" height="${planH.toFixed(2)}" fill="url(#planStripe)" rx="1.2"/>` : ''}
      ${paidH ? `<rect x="${x.toFixed(2)}" y="${(base - paidH).toFixed(2)}" width="${bar.toFixed(2)}" height="${paidH.toFixed(2)}" fill="var(--blue)" rx="1.2"/>` : ''}
      ${showLabel ? `<text x="${(x + bar / 2).toFixed(2)}" y="126" text-anchor="middle" class="chart-label">${esc(label)}</text>` : ''}`;
  }).join('');
  return `<div class="chart-card" role="img" aria-label="${esc(tr('tabs.stats'))}">
    <svg viewBox="0 0 320 132" class="chart">
      <defs>
        <pattern id="planStripe" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="5" height="5" fill="var(--blue-tint)"/>
          <rect width="2" height="5" fill="var(--blue)"/>
        </pattern>
      </defs>
      <line x1="0" y1="112" x2="320" y2="112" class="chart-axis"/>
      ${bars}
    </svg>
    <div class="legend">
      <span><i class="swatch solid"></i>${esc(tr('stats.paid'))}</span>
      <span><i class="swatch striped"></i>${esc(tr('stats.upcoming'))}</span>
    </div>
  </div>`;
}

function categoryBlock(report) {
  if (!report.categories.length) return '';
  const r = 40;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  const rings = report.categories.map((row) => {
    const dash = (row.total / report.total) * circ;
    const color = safeColor(catById(row.categoryId)?.color);
    const circle = `<circle cx="54" cy="54" r="${r}" fill="none" stroke="${color}" stroke-width="12" stroke-dasharray="${dash.toFixed(3)} ${(circ - dash).toFixed(3)}" stroke-dashoffset="${(-offset).toFixed(3)}" transform="rotate(-90 54 54)"/>`;
    offset += dash;
    return circle;
  }).join('');
  const rows = report.categories.map((row) => {
    const category = catById(row.categoryId);
    return `<div class="kv"><span class="cat-name"><i class="mini-dot" style="background:${safeColor(category?.color)}"></i>${esc(catLabel(category, row.categoryId))}</span><strong>${esc(money(row.total, report.currency, row.approx))}</strong></div>`;
  }).join('');
  return `<h2 class="section-label">${esc(tr('stats.byCategory'))}</h2>
    <div class="group donut-wrap"><svg viewBox="0 0 108 108" class="donut" aria-hidden="true">${rings}</svg></div>
    <div class="group">${rows}</div>`;
}

function subscriptionBlock(report) {
  const rows = report.subscriptions.map((row) => `<div class="sub-row">
      <div class="cell-title">${esc(row.item.name)}</div>
      <div class="sub-figures">
        <strong>${esc(money(row.period, report.currency, row.approx))}</strong>
        <span>${esc(tr('stats.perYear', { amount: money(row.yearly, report.currency, row.approx) }))}</span>
      </div>
    </div>`).join('');
  return `<h2 class="section-label">${esc(tr('stats.subscriptions'))}</h2>
    ${rows ? `<div class="group">${rows}</div>` : `<p class="footnote">${esc(tr('stats.noSubscriptions'))}</p>`}`;
}

function historyView() {
  if (!state.payments.length) {
    return `<div class="empty"><h2>${esc(tr('history.emptyTitle'))}</h2><p>${esc(tr('history.emptyBody'))}</p></div>`;
  }
  const sorted = [...state.payments].sort((a, b) => b.paidAt.localeCompare(a.paidAt) || b.id.localeCompare(a.id));
  const groups = [];
  for (const payment of sorted) {
    const key = payment.paidAt.slice(0, 7);
    let group = groups.find((entry) => entry.key === key);
    if (!group) {
      group = { key, label: monthTitle(Number(key.slice(0, 4)), Number(key.slice(5, 7))), rows: [] };
      groups.push(group);
    }
    group.rows.push(payment);
  }
  return groups.map((group) => `<h2 class="section-label">${esc(group.label)}</h2><div class="group">${group.rows.map(historyRow).join('')}</div>`).join('');
}

function historyRow(payment) {
  const category = catById(payment.categoryId);
  const label = catLabel(category, payment.categoryName);
  const exists = state.items.some((item) => item.id === payment.itemId);
  const main = exists
    ? `<button type="button" class="cell-open" data-action="open" data-id="${esc(payment.itemId)}">`
    : '<div class="cell-open">';
  const end = exists ? '</button>' : '</div>';
  return `<div class="cell has-icon">${main}${iconTile(category)}
      <span class="cell-body">
        <span class="cell-title">${esc(payment.itemName)}</span>
        <span class="cell-sub">${esc(label)} · ${esc(formatDate(payment.paidAt, tag()))}${payment.receipt ? `<span class="badge ok">${esc(tr('receipt.badge'))}</span>` : ''}</span>
      </span>
      <span class="amount">${esc(money(payment.amount, payment.currency))}</span>
    ${end}
    ${payment.receipt ? `<button type="button" class="thumb" data-action="view-receipt" data-id="${esc(payment.id)}" aria-label="${esc(tr('a11y.viewReceipt'))}"><img alt="" src="${esc(payment.receipt)}"></button>` : `<button type="button" class="text-btn" data-action="attach-receipt" data-id="${esc(payment.id)}">${esc(tr('receipt.add'))}</button>`}
    <button type="button" class="text-btn" data-action="ask-undo" data-id="${esc(payment.id)}">${esc(tr('action.undo'))}</button>
  </div>`;
}

function settingsView() {
  const theme = segment('theme', [
    ['system', tr('settings.theme.system')],
    ['light', tr('settings.theme.light')],
    ['dark', tr('settings.theme.dark')],
  ], state.settings.theme, tr('settings.theme'));
  const languages = stateLanguages();
  const categories = state.categories.map((category) => `<button type="button" class="nav-row has-icon" data-action="edit-category" data-id="${esc(category.id)}">
      ${iconTile(category)}<span class="grow cell-title">${esc(catLabel(category))}</span><span class="chevron" aria-hidden="true">›</span>
    </button>`).join('');
  return `<h2 class="section-label">${esc(tr('settings.appearance'))}</h2>
    <div class="group"><div class="field"><span class="lbl">${esc(tr('settings.theme'))}</span>${theme}</div></div>
    <h2 class="section-label">${esc(tr('settings.language'))}</h2>
    <div class="group">${languages}</div>
    <h2 class="section-label">${esc(tr('settings.categories'))}</h2>
    <div class="group">${categories}
      <button type="button" class="nav-row accent" data-action="add-category">${esc(tr('settings.addCategory'))}</button>
    </div>
    <h2 class="section-label">${esc(tr('settings.data'))}</h2>
    <div class="group">
      ${nav('export-json', tr('settings.exportJson'))}
      ${nav('import-json', tr('settings.importJson'))}
      ${nav('export-ics', tr('settings.exportIcs'))}
      ${nav('add-receipt', tr('settings.addReceipt'))}
      ${nav('import-subs', tr('settings.importSubs'))}
      ${nav('ask-demo', tr('settings.demo'))}
      ${nav('ask-clear', tr('settings.clear'), 'danger')}
    </div>
    <p class="footnote">${esc(tr('settings.aboutBody'))}</p>
    <h2 class="section-label">${esc(tr('settings.install'))}</h2>
    <p class="footnote">${esc(tr('settings.installBody'))}</p>
    <p class="footnote">${esc(tr('settings.version', { version: VERSION }))}</p>`;
}

function nav(action, label, extra = '') {
  return `<button type="button" class="nav-row ${extra}" data-action="${action}"><span class="grow">${esc(label)}</span></button>`;
}

function stateLanguages() {
  return [
    ['uk', 'Українська'],
    ['en', 'English'],
    ['pl', 'Polski'],
  ].map(([id, label]) => `<button type="button" class="check-row" data-action="locale" data-value="${id}" aria-pressed="${state.settings.locale === id}">
      <span class="grow">${esc(label)}</span>${icons.check}
    </button>`).join('');
}

function segment(field, options, current, label) {
  const buttons = options.map(([value, text]) => `<button type="button" id="seg-${field}-${value}" data-action="segment" data-field="${field}" data-value="${value}" aria-pressed="${current === value}">${esc(text)}</button>`).join('');
  return `<div class="segment" role="group" aria-label="${esc(label)}">${buttons}</div>`;
}

function sheetView() {
  if (!state.sheet) return '';
  if (state.sheet.type === 'receipt') return receiptViewer(state.sheet.id);
  const anim = state.animateSheet ? ' backdrop-in' : '';
  const rise = state.animateSheet ? ' sheet-in' : '';
  return `<div class="backdrop${anim}" data-action="backdrop"><div class="sheet${rise}" role="dialog" aria-modal="true" aria-labelledby="sheet-title" data-action="none">${sheetBody()}</div></div>`;
}

function sheetBody() {
  const sheet = state.sheet;
  if (sheet.type === 'detail') return detailSheet(sheet.id);
  if (sheet.type === 'edit') return editSheet();
  if (sheet.type === 'pay') return paySheet();
  if (sheet.type === 'category') return categorySheet();
  if (sheet.type === 'subs') return subsSheet();
  if (sheet.type === 'capture') return captureSheet();
  return '';
}

function sheetHead(title, mode) {
  const label = mode === 'close' ? tr('a11y.close') : tr('action.cancel');
  return `<div class="grabber" aria-hidden="true"></div>
    <div class="sheet-bar">
      <button type="button" class="bar-btn" id="sheet-close" data-action="close">${esc(label)}</button>
      <h2 id="sheet-title">${esc(title)}</h2>
    </div>`;
}

function detailSheet(id) {
  const item = state.items.find((entry) => entry.id === id);
  if (!item) return '';
  const category = catById(item.categoryId);
  const days = daysBetween(state.today, item.nextDue);
  const level = item.status === 'active' ? urgency(item.nextDue, state.today) : '';
  const amountLabel = item.amountType === 'variable' ? tr('detail.approx') : tr('detail.amount');
  const rows = [
    [tr('detail.category'), catLabel(category)],
    [tr('detail.schedule'), scheduleText(item)],
    [tr('detail.next'), `${formatDate(item.nextDue, tag())} · ${item.status === 'active' ? countdownLabel(days, state.settings.locale) : item.status === 'paused' ? tr('badge.paused') : tr('badge.done')}`],
  ];
  if (item.paymentMethod) rows.push([tr('detail.method'), item.paymentMethod]);
  if (item.notes) rows.push([tr('detail.notes'), item.notes]);
  const link = isSafeUrl(item.payUrl)
    ? `<a class="nav-row accent" href="${esc(item.payUrl)}" target="_blank" rel="noopener noreferrer">${esc(tr('pay.openLink'))}</a>`
    : '';
  const primary = item.status === 'active'
    ? `<button type="button" class="nav-row accent" data-action="pay" data-id="${esc(item.id)}">${esc(tr('action.paid'))}</button>
       <button type="button" class="nav-row" data-action="pause" data-id="${esc(item.id)}">${esc(tr('action.pause'))}</button>`
    : `<button type="button" class="nav-row accent" data-action="resume" data-id="${esc(item.id)}">${esc(tr('action.resume'))}</button>`;
  const pauseHint = item.status === 'paused' ? `<p class="footnote">${esc(tr('detail.pausedHint'))}</p>` : '';
  const callout = item.consequence
    ? `<div class="callout"><strong>${esc(tr('detail.consequence'))}</strong>${esc(item.consequence)}</div>`
    : '';
  return `${sheetHead(item.name, 'close')}
    <div class="sheet-body" id="sheet-body">
      <div class="hero"><div class="hero-kicker">${esc(amountLabel)}</div><div class="hero-amount ${level === 'overdue' ? 'amount neg' : ''}">${esc(money(item.amount, item.currency, item.amountType === 'variable'))}</div></div>
      ${callout}
      <div class="group">${rows.map(([label, value]) => kv(label, value)).join('')}${link}</div>
      <div class="group">${primary}<button type="button" class="nav-row" data-action="edit" data-id="${esc(item.id)}">${esc(tr('editor.edit'))}</button></div>
      ${pauseHint}
      <button type="button" class="btn-text" data-action="ask-delete" data-id="${esc(item.id)}">${esc(tr('action.delete'))}</button>
    </div>`;
}

function editSheet() {
  const draft = state.sheet.draft;
  const amountLabel = draft.amountType === 'variable' ? tr('editor.estimate') : tr('editor.amount');
  const categories = state.categories.map((category) => `<option value="${esc(category.id)}"${category.id === draft.categoryId ? ' selected' : ''}>${esc(catLabel(category))}</option>`).join('');
  const schedule = [
    ['monthly', tr('editor.monthly')],
    ['yearly', tr('editor.yearly')],
    ['interval', tr('editor.every')],
    ['once', tr('editor.once')],
  ].map(([value, label]) => `<button type="button" class="check-row" data-action="segment" data-field="recurrenceType" data-value="${value}" aria-pressed="${draft.recurrenceType === value}"><span class="grow">${esc(label)}</span>${icons.check}</button>`).join('');
  const extra = scheduleExtra(draft);
  const status = draft.status === 'done'
    ? `<button type="button" class="nav-row accent" data-action="draft-resume">${esc(tr('action.resume'))}</button>`
    : `<div class="switch-row"><div><div class="cell-title">${esc(tr('editor.active'))}</div><p>${esc(tr('editor.activeHint'))}</p></div>
        <button type="button" class="switch" role="switch" aria-label="${esc(tr('editor.active'))}" aria-checked="${draft.status === 'active'}" data-action="toggle-active"></button></div>`;
  const importBtn = draft.id ? '' : `<div class="stack"><button type="button" class="btn-secondary" data-action="import-subs">${esc(tr('subs.import'))}</button></div>`;
  return `${sheetHead(draft.id ? tr('editor.edit') : tr('editor.new'), 'cancel')}
    ${importBtn}
    <form class="sheet-body" id="editor-form" data-form="editor">
      <div class="group">
        ${field(tr('editor.name'), `<input id="field-name" data-bind="name" maxlength="80" autocomplete="off" placeholder="${esc(tr('editor.namePh'))}" value="${esc(draft.name)}">`)}
        ${field(tr('editor.category'), `<select data-bind="categoryId">${categories}</select>`)}
      </div>
      <div class="group">
        ${field(tr('editor.amountType'), segment('amountType', [['fixed', tr('editor.fixed')], ['variable', tr('editor.variable')]], draft.amountType, tr('editor.amountType')))}
        ${field(amountLabel, `<input id="field-amount" data-bind="amount" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(draft.amount)}">`)}
        ${field(tr('editor.currency'), segment('currency', [['UAH', '₴'], ['USD', '$'], ['EUR', '€']], draft.currency, tr('editor.currency')))}
      </div>
      ${draft.amountType === 'variable' ? `<p class="footnote">${esc(tr('editor.estimateHint'))}</p>` : ''}
      <h2 class="section-label">${esc(tr('editor.schedule'))}</h2>
      <div class="group">${schedule}</div>
      ${extra}
      <div class="group">${field(tr('editor.nextDue'), `<input data-bind="nextDue" type="date" value="${esc(draft.nextDue)}">`)}</div>
      <p class="footnote">${esc(tr('editor.rollHint'))}</p>
      <p class="footnote">${esc(tr('editor.aliasesHint'))}</p>
      <div class="group">
        ${field(tr('editor.consequence'), `<input data-bind="consequence" maxlength="240" placeholder="${esc(tr('editor.consequencePh'))}" value="${esc(draft.consequence)}">`)}
        ${field(tr('editor.method'), `<input data-bind="paymentMethod" maxlength="80" placeholder="${esc(tr('editor.methodPh'))}" value="${esc(draft.paymentMethod)}">`)}
        ${field(tr('editor.link'), `<input data-bind="payUrl" type="url" maxlength="500" inputmode="url" placeholder="${esc(tr('editor.linkPh'))}" value="${esc(draft.payUrl)}">`)}
        ${field(tr('editor.notes'), `<textarea data-bind="notes" maxlength="1000" placeholder="${esc(tr('editor.notesPh'))}">${esc(draft.notes)}</textarea>`)}
        ${field(tr('editor.aliases'), `<input data-bind="aliases" maxlength="200" placeholder="${esc(tr('editor.aliasesPh'))}" value="${esc(draft.aliases || '')}">`)}
      </div>
      <div class="group">${status}</div>
      <p class="err" id="form-error" role="alert"${draft.error ? '' : ' hidden'}>${esc(draft.error || '')}</p>
    </form>
    <div class="sheet-foot"><button type="submit" class="btn-block" form="editor-form">${esc(tr('action.save'))}</button></div>`;
}

function field(label, control) {
  const tagName = control.includes('<button') ? 'div' : 'label';
  return `<${tagName} class="field"><span class="lbl">${esc(label)}</span>${control}</${tagName}>`;
}

function scheduleExtra(draft) {
  if (draft.recurrenceType === 'monthly') {
    return `<div class="group">${field(tr('editor.dayOfMonth'), stepper('dayOfMonth', draft.dayOfMonth))}</div>`;
  }
  if (draft.recurrenceType === 'yearly') {
    const months = Array.from({ length: 12 }, (_, index) => {
      const month = index + 1;
      const name = new Intl.DateTimeFormat(tag(), { month: 'long' }).format(new Date(2024, index, 1));
      const label = name.charAt(0).toLocaleUpperCase(tag()) + name.slice(1);
      return `<option value="${month}"${month === Number(draft.month) ? ' selected' : ''}>${esc(label)}</option>`;
    }).join('');
    return `<div class="group">${field(tr('editor.dateOfYear'), `<select data-bind="month">${months}</select>`)}${field(tr('editor.dayOfMonth'), stepper('dayOfMonth', draft.dayOfMonth))}</div>`;
  }
  if (draft.recurrenceType === 'interval') {
    return `<div class="group">${field(tr('editor.interval'), stepper('every', draft.every))}${field(tr('editor.unit'), segment('unit', [['days', tr('editor.unit.days')], ['weeks', tr('editor.unit.weeks')], ['months', tr('editor.unit.months')]], draft.unit, tr('editor.unit')))}</div>`;
  }
  return '';
}

function stepper(fieldName, value) {
  return `<div class="stepper">
    <button type="button" id="${fieldName}-dec" data-action="step" data-field="${fieldName}" data-delta="-1" aria-label="−">−</button>
    <strong>${esc(value)}</strong>
    <button type="button" id="${fieldName}-inc" data-action="step" data-field="${fieldName}" data-delta="1" aria-label="+">+</button>
  </div>`;
}

function paySheet() {
  const item = state.items.find((entry) => entry.id === state.sheet.id);
  if (!item) return '';
  const hint = item.amountType === 'variable'
    ? `<p class="footnote">${esc(tr('pay.estimateWas', { amount: money(item.amount, item.currency, true) }))}</p>`
    : '';
  const link = isSafeUrl(item.payUrl)
    ? `<a class="nav-row accent" href="${esc(item.payUrl)}" target="_blank" rel="noopener noreferrer">${esc(tr('pay.openLink'))}</a>`
    : '';
  return `${sheetHead(tr('pay.title'), 'cancel')}
    <form class="sheet-body" id="pay-form" data-form="pay">
      <div class="hero"><div class="hero-kicker">${esc(item.name)}</div></div>
      <div class="group">
        ${field(tr('pay.date'), `<input data-bind="paidAt" type="date" value="${esc(state.sheet.paidAt)}">`)}
        ${field(tr('pay.amount'), `<input id="pay-amount" data-bind="amount" inputmode="decimal" autocomplete="off" value="${esc(state.sheet.amount)}">`)}
        ${link}
      </div>
      ${hint}
      <p class="err" id="form-error" role="alert"${state.sheet.error ? '' : ' hidden'}>${esc(state.sheet.error || '')}</p>
    </form>
    <div class="sheet-foot"><button type="submit" class="btn-block" form="pay-form">${esc(tr('action.paid'))}</button></div>`;
}

function categorySheet() {
  const draft = state.sheet.draft;
  const swatches = COLOR_PRESETS.map((color, index) => `<button type="button" class="swatch" style="background:${color}" data-action="color" data-value="${color}" role="option" aria-selected="${draft.color.toUpperCase() === color}" aria-label="${esc(tr('a11y.color', { n: index + 1 }))}"></button>`).join('');
  const reset = draft.builtin && draft.customName && draft.customName !== tr(draft.nameKey)
    ? `<button type="button" class="nav-row" data-action="reset-name">${esc(tr('action.resetName'))}</button>`
    : '';
  const remove = draft.id && state.categories.length > 1
    ? `<button type="button" class="btn-text" data-action="ask-delete-category" data-id="${esc(draft.id)}">${esc(tr('action.delete'))}</button>`
    : '';
  return `${sheetHead(draft.id ? tr('categories.edit') : tr('categories.new'), 'cancel')}
    <form class="sheet-body" id="category-form" data-form="category">
      <div class="group">
        ${field(tr('categories.name'), `<input id="field-name" data-bind="customName" maxlength="40" placeholder="${esc(tr('categories.placeholder'))}" value="${esc(draft.customName)}">`)}
        <div class="field"><span class="lbl">${esc(tr('categories.color'))}</span><div class="swatches" role="listbox">${swatches}</div></div>
        ${reset}
      </div>
      <p class="err" id="form-error" role="alert"${draft.error ? '' : ' hidden'}>${esc(draft.error || '')}</p>
      ${remove}
    </form>
    <div class="sheet-foot"><button type="submit" class="btn-block" form="category-form">${esc(tr('action.save'))}</button></div>`;
}

function confirmView() {
  if (!state.confirm) return '';
  const anim = state.animateConfirm ? ' backdrop-in' : '';
  const rise = state.animateConfirm ? ' sheet-in' : '';
  return `<div class="backdrop confirm-layer${anim}" data-action="backdrop">
    <div class="actions${rise}" data-action="none">
      <div class="action-card">
        <p class="action-message">${esc(state.confirm.message)}</p>
        <button type="button" class="action-danger" data-action="confirm-yes">${esc(state.confirm.confirmLabel)}</button>
      </div>
      <button type="button" class="action-cancel" id="confirm-cancel" data-action="confirm-no">${esc(tr('action.cancel'))}</button>
    </div>
  </div>`;
}

function amountToField(amount) {
  const sep = new Intl.NumberFormat(tag()).formatToParts(1.1).find((part) => part.type === 'decimal')?.value || '.';
  return String(amount).replace('.', sep);
}

function activeChoices() {
  return state.items.filter((item) => item.status !== 'done');
}


function rowsFromSubscriptions(text) {
  return parseAppStoreSubscriptions(text, state.today).map((entry, index) => {
    const match = matchSubscriptionItem(state.items, entry);
    return {
      key: `row-${index}`,
      included: true,
      name: entry.name,
      plan: entry.plan,
      amount: amountToField(entry.amount),
      currency: ['UAH', 'USD', 'EUR'].includes(entry.currency) ? entry.currency : 'USD',
      nextDue: entry.nextDue,
      recurrenceType: entry.period,
      renewing: entry.renewing,
      itemId: match?.item.id || '',
      mode: match ? 'update' : 'new',
      matchName: match?.item.name || '',
    };
  });
}

function openSubsSheet({ text = '', receipt = null, runOcr = false } = {}) {
  const rows = rowsFromSubscriptions(text);
  openSheet({
    type: 'subs',
    text,
    receipt: normalizeReceipt(receipt),
    rows,
    ocr: runOcr ? 'run' : '',
    error: !runOcr && !rows.length ? tr('subs.empty') : '',
  }, rows.length ? 'sub-name-0' : '');
  if (runOcr && receipt) recognizeSubs(receipt);
}

async function recognizeSubs(receipt) {
  const mark = state.sheet;
  try {
    const text = await recognizeImage(receipt, (message) => {
      const node = document.getElementById('ocr-status');
      if (node && message?.status) node.textContent = tr('subs.ocr');
    });
    if (state.sheet !== mark || mark.type !== 'subs') return;
    mark.text = text;
    mark.rows = rowsFromSubscriptions(text);
    mark.ocr = text.trim() ? 'done' : 'fail';
    mark.error = mark.rows.length ? '' : tr('subs.empty');
  } catch {
    if (state.sheet !== mark) return;
    mark.ocr = 'fail';
    if (!mark.rows.length) mark.error = tr('receipt.ocrFail');
  }
  if (state.sheet === mark) render();
}

function subField(index, bind, control) {
  return control.replace('<input', `<input data-sub-index="${index}"`).replace('<select', `<select data-sub-index="${index}"`);
}

function subsSheet() {
  const sheet = state.sheet;
  const preview = sheet.receipt ? `<img class="receipt-preview" alt="" src="${esc(sheet.receipt)}">` : '';
  const status = sheet.ocr === 'run'
    ? `<p class="footnote" id="ocr-status">${esc(tr('subs.ocr'))}</p>`
    : sheet.ocr === 'fail' && !sheet.rows.length
      ? `<p class="footnote">${esc(tr('receipt.ocrFail'))}</p>`
      : '';
  const items = state.items.filter((item) => item.status !== 'done');
  const cards = sheet.rows.map((row, index) => {
    const off = row.included ? '' : ' is-off';
    const options = [`<option value=""${row.mode === 'new' ? ' selected' : ''}>${esc(tr('subs.addNew'))}</option>`]
      .concat(items.map((item) => `<option value="${esc(item.id)}"${row.mode === 'update' && row.itemId === item.id ? ' selected' : ''}>${esc(tr('subs.updateExisting', { name: item.name }))}</option>`))
      .join('');
    const hint = row.mode === 'update' && row.matchName
      ? `<p class="footnote">${esc(tr('subs.match', { name: row.matchName }))}</p>`
      : `<p class="footnote">${esc(tr('subs.unmatched'))}</p>`;
    const schedule = segmentForSub(index, 'recurrenceType', [
      ['monthly', tr('editor.monthly')],
      ['yearly', tr('editor.yearly')],
      ['once', tr('editor.once')],
    ], row.recurrenceType);
    const currency = segmentForSub(index, 'currency', [['UAH', '₴'], ['USD', '$'], ['EUR', '€']], row.currency);
    const dateLabel = row.renewing === false || row.recurrenceType === 'once' ? tr('subs.expires') : tr('subs.renews');
    return `<article class="sub-card${off}">
      <div class="sub-card-head">
        <button type="button" class="sub-check" data-action="sub-toggle" data-index="${index}" role="checkbox" aria-checked="${row.included}" aria-label="${esc(tr('subs.include'))}">${icons.check}</button>
        <span class="cell-title grow">${esc(row.name || tr('subs.unmatched'))}</span>
      </div>
      <div class="group">
        ${field(tr('editor.name'), subField(index, 'name', `<input id="sub-name-${index}" data-bind="name" maxlength="80" autocomplete="off" value="${esc(row.name)}">`))}
        ${row.plan ? field(tr('subs.plan'), subField(index, 'plan', `<input data-bind="plan" maxlength="120" autocomplete="off" value="${esc(row.plan)}">`)) : ''}
        ${field(tr('editor.amount'), subField(index, 'amount', `<input data-bind="amount" inputmode="decimal" autocomplete="off" value="${esc(row.amount)}">`))}
        ${field(tr('editor.currency'), currency)}
        ${field(dateLabel, subField(index, 'nextDue', `<input data-bind="nextDue" type="date" value="${esc(row.nextDue)}">`))}
        ${field(tr('editor.schedule'), schedule)}
        ${field(tr('subs.mode'), subField(index, 'itemId', `<select data-bind="itemId">${options}</select>`))}
      </div>
      ${hint}
    </article>`;
  }).join('');
  const empty = !sheet.rows.length && sheet.ocr !== 'run' ? `<p class="footnote">${esc(sheet.error || tr('subs.empty'))}</p>` : '';
  const excerpt = sheet.text && !sheet.rows.length
    ? `<p class="footnote"><span class="lbl">${esc(tr('receipt.excerpt'))}</span><br>${esc(sheet.text.replace(/\\s+/g, ' ').slice(0, 240))}</p>`
    : '';
  const selected = sheet.rows.filter((row) => row.included).length;
  const foot = selected
    ? `<div class="sheet-foot"><button type="submit" class="btn-block" form="subs-form">${esc(tr('subs.importAction'))} · ${selected}</button></div>`
    : '';
  return `${sheetHead(tr('subs.title'), 'cancel')}
    <form class="sheet-body" id="subs-form" data-form="subs">
      ${preview}
      ${status}
      <p class="footnote">${esc(tr('subs.reviewHint'))}</p>
      ${cards}${empty}${excerpt}
      <div class="stack">
        <button type="button" class="btn-secondary" data-action="attach-subs">${esc(tr('receipt.attach'))}</button>
        <button type="button" class="btn-secondary" data-action="paste-receipt">${esc(tr('receipt.paste'))}</button>
      </div>
      <p class="err" id="form-error" role="alert"${sheet.error && sheet.rows.length ? '' : ' hidden'}>${esc(sheet.error || '')}</p>
    </form>
    ${foot}`;
}

function segmentForSub(index, field, options, current) {
  const buttons = options.map(([value, text]) => `<button type="button" data-action="sub-segment" data-index="${index}" data-field="${field}" data-value="${value}" aria-pressed="${current === value}">${esc(text)}</button>`).join('');
  return `<div class="segment" role="group">${buttons}</div>`;
}

async function saveSubs() {
  const sheet = state.sheet;
  if (!sheet || sheet.type !== 'subs' || busy) return;
  const rows = sheet.rows.filter((row) => row.included);
  if (!rows.length) {
    sheet.error = tr('subs.noneSelected');
    render();
    return;
  }
  for (const row of rows) {
    if (!row.name.trim()) {
      sheet.error = tr('editor.errName');
      render();
      return;
    }
    if (parseAmount(row.amount) == null) {
      sheet.error = tr('editor.errAmount');
      render();
      return;
    }
    if (!isValidDate(row.nextDue)) {
      sheet.error = tr('editor.errDate');
      render();
      return;
    }
  }
  const now = new Date().toISOString();
  const fallbackCat = state.categories.some((category) => category.id === 'sub') ? 'sub' : (state.categories[0]?.id || 'other');
  let added = 0;
  let updated = 0;
  for (const row of rows) {
    const amount = parseAmount(row.amount);
    const due = parseDateParts(row.nextDue);
    const type = ['monthly', 'yearly', 'once'].includes(row.recurrenceType) ? row.recurrenceType : 'monthly';
    const recurrence = type === 'yearly'
      ? { type: 'yearly', dayOfMonth: due.d, month: due.m, day: due.d, every: 1, unit: 'months' }
      : type === 'once'
        ? { type: 'once', dayOfMonth: due.d, month: due.m, day: due.d, every: 1, unit: 'days' }
        : { type: 'monthly', dayOfMonth: due.d, month: due.m, day: due.d, every: 1, unit: 'months' };
    const currency = ['UAH', 'USD', 'EUR'].includes(row.currency) ? row.currency : 'USD';
    const existing = row.mode === 'update' && row.itemId
      ? state.items.find((item) => item.id === row.itemId)
      : null;
    const payload = {
      name: row.name.trim().slice(0, 80),
      amount,
      currency,
      categoryId: existing?.categoryId && existing.categoryId !== 'other' ? existing.categoryId : fallbackCat,
      amountType: 'fixed',
      recurrence,
      nextDue: row.nextDue,
      notes: (existing?.notes || row.plan || '').slice(0, 1000),
      aliases: (existing?.aliases || row.plan || '').slice(0, 200),
      paymentMethod: (existing?.paymentMethod || tr('subs.method')).slice(0, 80),
      updatedAt: now,
    };
    if (existing) {
      Object.assign(existing, payload);
      updated += 1;
    } else {
      state.items.push({
        ...payload,
        id: uid(),
        consequence: '',
        payUrl: '',
        status: 'active',
        createdAt: now,
      });
      added += 1;
    }
  }
  busy = true;
  const saved = await persist();
  busy = false;
  if (!saved) return;
  state.sheet = null;
  state.tab = 'home';
  state.resetScroll = true;
  if (location.hash && location.hash.startsWith('#/capture')) history.replaceState(null, '', '#home');
  const toast = added && updated
    ? tr('subs.saved', { added, updated })
    : updated
      ? tr('subs.savedUpdated', { updated })
      : tr('subs.savedAdded', { added });
  showToast(toast);
  render();
}

function openCapture({ text = '', amount = '', currency = '', receipt = null, runOcr = false } = {}) {
  if (looksLikeSubscriptionList(text)) {
    openSubsSheet({ text, receipt, runOcr: false });
    return;
  }
  const parsed = parseReceipt(text, { amount, currency });
  const ranked = rankItems(state.items, text, parsed, state.today);
  const best = ranked[0];
  openSheet({
    type: 'capture',
    text,
    itemId: best?.item.id || activeChoices()[0]?.id || '',
    amount: parsed.amount != null ? amountToField(parsed.amount) : '',
    paidAt: state.today,
    receipt: normalizeReceipt(receipt),
    confident: Boolean(best?.confident),
    parsedCurrency: parsed.currency || '',
    ocr: runOcr ? 'run' : '',
    error: '',
    amountTouched: false,
    itemTouched: false,
  }, 'capture-amount');
  if (runOcr && receipt) recognizeCapture(receipt);
}

async function recognizeCapture(receipt) {
  const mark = state.sheet;
  try {
    const text = await recognizeImage(receipt, (message) => {
      const node = document.getElementById('ocr-status');
      if (node && message?.status) node.textContent = tr('receipt.ocr');
    });
    if (state.sheet !== mark || mark.type !== 'capture') return;
    if (looksLikeSubscriptionList(text)) {
      openSubsSheet({ text, receipt: mark.receipt, runOcr: false });
      return;
    }
    const parsed = parseReceipt(text);
    mark.text = text;
    mark.ocr = text.trim() ? 'done' : 'fail';
    mark.parsedCurrency = parsed.currency || mark.parsedCurrency;
    if (!mark.amountTouched && parsed.amount != null) mark.amount = amountToField(parsed.amount);
    if (!mark.itemTouched) {
      const ranked = rankItems(state.items, text, parsed, state.today);
      if (ranked[0]) {
        mark.itemId = ranked[0].item.id;
        mark.confident = ranked[0].confident;
      }
    }
  } catch {
    if (state.sheet !== mark) return;
    mark.ocr = 'fail';
  }
  if (state.sheet === mark) render();
}

function captureSheet() {
  const sheet = state.sheet;
  const choices = activeChoices();
  const selected = choices.find((item) => item.id === sheet.itemId) || choices[0];
  const options = choices.map((item) => `<option value="${esc(item.id)}"${item.id === sheet.itemId ? ' selected' : ''}>${esc(item.name)}</option>`).join('');
  const preview = sheet.receipt ? `<img class="receipt-preview" alt="" src="${esc(sheet.receipt)}">` : '';
  const status = sheet.ocr === 'run'
    ? `<p class="footnote" id="ocr-status">${esc(tr('receipt.ocr'))}</p>`
    : sheet.ocr === 'fail'
      ? `<p class="footnote">${esc(tr('receipt.ocrFail'))}</p>`
      : '';
  const match = !choices.length
    ? `<p class="footnote">${esc(tr('receipt.noItems'))}</p>`
    : `<p class="footnote">${esc(sheet.confident && selected ? tr('receipt.matched', { name: selected.name }) : tr('receipt.weak'))}</p>`;
  const currencyNote = selected && sheet.parsedCurrency && selected.currency !== sheet.parsedCurrency
    ? `<p class="footnote">${esc(tr('receipt.currencyNote', { currency: sheet.parsedCurrency, itemCurrency: selected.currency }))}</p>`
    : '';
  const excerpt = sheet.text
    ? `<p class="footnote"><span class="lbl">${esc(tr('receipt.excerpt'))}</span><br>${esc(sheet.text.replace(/\s+/g, ' ').slice(0, 180))}</p>`
    : '';
  return `${sheetHead(tr('receipt.confirmTitle'), 'cancel')}
    <form class="sheet-body" id="capture-form" data-form="capture">
      ${preview}
      ${status}
      ${choices.length ? `<div class="group">
        ${field(tr('receipt.payment'), `<select id="capture-item" data-bind="itemId">${options}</select>`)}
        ${field(tr('pay.amount'), `<input id="capture-amount" data-bind="amount" inputmode="decimal" autocomplete="off" value="${esc(sheet.amount)}">`)}
        ${field(tr('pay.date'), `<input data-bind="paidAt" type="date" value="${esc(sheet.paidAt)}">`)}
      </div>` : ''}
      ${match}${currencyNote}${excerpt}
      <div class="stack">
        <button type="button" class="btn-secondary" data-action="attach-receipt">${esc(tr('receipt.attach'))}</button>
        <button type="button" class="btn-secondary" data-action="paste-receipt">${esc(tr('receipt.paste'))}</button>
      </div>
      <p class="footnote">${esc(tr('receipt.hint'))}</p>
      <p class="err" id="form-error" role="alert"${sheet.error ? '' : ' hidden'}>${esc(sheet.error || '')}</p>
    </form>
    ${choices.length ? `<div class="sheet-foot"><button type="submit" class="btn-block" form="capture-form">${esc(tr('action.paid'))}</button></div>` : ''}`;
}

function receiptViewer(id) {
  const payment = state.payments.find((entry) => entry.id === id);
  if (!payment?.receipt) return '';
  return `<div class="viewer" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
    <div class="viewer-bar">
      <button type="button" class="bar-btn" id="sheet-close" data-action="close">${esc(tr('a11y.close'))}</button>
      <h2 id="sheet-title">${esc(payment.itemName)}</h2>
    </div>
    <img alt="${esc(tr('receipt.badge'))}" src="${esc(payment.receipt)}">
  </div>`;
}

async function saveCapture() {
  const sheet = state.sheet;
  if (!sheet || sheet.type !== 'capture' || busy) return;
  const item = state.items.find((entry) => entry.id === sheet.itemId);
  if (!item) {
    sheet.error = tr('receipt.noItems');
    render();
    return;
  }
  const amount = parseAmount(sheet.amount);
  if (!isValidDate(sheet.paidAt)) {
    sheet.error = tr('editor.errDate');
    render();
    return;
  }
  if (amount == null) {
    sheet.error = tr('editor.errAmount');
    render();
    return;
  }
  const result = applyPayment(item, {
    paidAt: sheet.paidAt,
    amount,
    id: uid(),
    categoryName: catLabel(catById(item.categoryId)),
    receipt: sheet.receipt,
  });
  busy = true;
  Object.assign(item, result.item);
  state.payments.push(result.payment);
  const saved = await persist();
  busy = false;
  if (!saved) return;
  state.sheet = null;
  state.tab = 'history';
  state.resetScroll = true;
  if (location.hash !== '#history') history.replaceState(null, '', '#history');
  showToast(result.payment.receipt ? tr('receipt.saved') : tr('receipt.savedPlain'));
  render();
}

function pickReceipt(mode) {
  state.receiptMode = mode;
  document.getElementById('receipt-file').click();
}

async function useReceiptFile(file) {
  let data;
  try {
    data = normalizeReceipt(await compressImage(file));
  } catch {
    showToast(tr('receipt.ocrFail'));
    return;
  }
  if (!data) {
    showToast(tr('receipt.ocrFail'));
    return;
  }
  if (state.receiptMode && state.receiptMode !== 'capture' && state.receiptMode !== 'new') {
    const payment = state.payments.find((entry) => entry.id === state.receiptMode);
    if (payment) {
      payment.receipt = data;
      if (await persist()) showToast(tr('receipt.attached'));
      render();
    }
    return;
  }
  if (state.receiptMode === 'subs' || state.sheet?.type === 'subs') {
    openSubsSheet({ text: state.sheet?.type === 'subs' ? state.sheet.text : '', receipt: data, runOcr: true });
    return;
  }
  if (state.sheet?.type === 'capture' && state.receiptMode === 'capture') {
    state.sheet.receipt = data;
    const shouldRead = !state.sheet.text;
    state.sheet.ocr = shouldRead ? 'run' : state.sheet.ocr;
    render();
    if (shouldRead) recognizeCapture(data);
    return;
  }
  openCapture({ receipt: data, runOcr: true });
}

async function pasteReceipt() {
  const result = await readClipboardImage();
  if (!result.ok) {
    const key = result.reason === 'empty' ? 'receipt.pasteEmpty' : result.reason === 'denied' ? 'receipt.pasteDenied' : 'receipt.pasteUnsupported';
    if (state.sheet?.type === 'capture' || state.sheet?.type === 'subs') {
      state.sheet.error = tr(key);
      render();
    } else showToast(tr(key));
    return;
  }
  state.receiptMode = state.sheet?.type === 'subs' ? 'subs' : state.sheet?.type === 'capture' ? 'capture' : 'new';
  await useReceiptFile(result.blob);
}

function openSheet(sheet, focus = '') {
  state.sheet = sheet;
  state.animateSheet = true;
  state.pendingFocus = focus;
  render();
  state.animateSheet = false;
}

function ask(confirm) {
  state.confirm = confirm;
  state.animateConfirm = true;
  state.pendingFocus = 'confirm-cancel';
  render();
  state.animateConfirm = false;
}

function closeSheet() {
  state.sheet = null;
  state.confirm = null;
  render();
}

function blankDraft() {
  const day = Number(state.today.slice(8, 10));
  const month = Number(state.today.slice(5, 7));
  return {
    id: '',
    name: '',
    categoryId: state.categories[0]?.id || 'other',
    amountType: 'fixed',
    amount: '',
    currency: 'UAH',
    recurrenceType: 'monthly',
    dayOfMonth: day,
    month,
    every: 1,
    unit: 'months',
    nextDue: state.today,
    dueTouched: false,
    consequence: '',
    paymentMethod: '',
    payUrl: '',
    notes: '',
    aliases: '',
    status: 'active',
    error: '',
  };
}

function draftFromItem(item) {
  const rec = item.recurrence;
  const sep = new Intl.NumberFormat(tag()).formatToParts(1.1).find((part) => part.type === 'decimal')?.value || '.';
  return {
    id: item.id,
    name: item.name,
    categoryId: item.categoryId,
    amountType: item.amountType,
    amount: String(item.amount).replace('.', sep),
    currency: item.currency,
    recurrenceType: rec.type,
    dayOfMonth: rec.type === 'yearly' ? rec.day : rec.dayOfMonth,
    month: rec.month,
    every: rec.every || 1,
    unit: rec.unit || 'months',
    nextDue: item.nextDue,
    dueTouched: true,
    consequence: item.consequence,
    paymentMethod: item.paymentMethod,
    payUrl: item.payUrl,
    notes: item.notes,
    aliases: item.aliases || '',
    status: item.status,
    error: '',
  };
}

function maxDay(draft) {
  if (draft.recurrenceType === 'yearly') return lastDay(2024, clampInt(draft.month, 1, 12, 1));
  return 31;
}

function suggestDue(draft) {
  if (draft.recurrenceType === 'monthly') return nextMonthlyOnOrAfter(draft.dayOfMonth, state.today);
  if (draft.recurrenceType === 'yearly') return nextYearlyOnOrAfter(draft.month, draft.dayOfMonth, state.today);
  return draft.nextDue || state.today;
}

function onDraftChange(field, value) {
  const draft = state.sheet?.draft;
  if (!draft) return;
  if (field === 'dayOfMonth' || field === 'month' || field === 'every') value = Number(value);
  draft[field] = value;
  draft.error = '';
  if (field === 'nextDue') draft.dueTouched = true;
  if (field === 'month') {
    const limit = maxDay(draft);
    if (draft.dayOfMonth > limit) draft.dayOfMonth = limit;
  }
  if (!draft.dueTouched && ['dayOfMonth', 'month', 'recurrenceType'].includes(field)) {
    draft.nextDue = field === 'recurrenceType' && (value === 'once' || value === 'interval')
      ? state.today
      : suggestDue(draft);
  }
  render();
}

function recurrenceFromDraft(draft) {
  const due = parseDateParts(draft.nextDue);
  const day = clampInt(draft.dayOfMonth, 1, maxDay(draft), due.d);
  const month = clampInt(draft.month, 1, 12, due.m);
  const every = clampInt(draft.every, 1, 999, 1);
  if (draft.recurrenceType === 'yearly') {
    return { type: 'yearly', dayOfMonth: day, month, day, every: 1, unit: 'months' };
  }
  if (draft.recurrenceType === 'once') {
    return { type: 'once', dayOfMonth: due.d, month: due.m, day: due.d, every: 1, unit: 'days' };
  }
  if (draft.recurrenceType === 'interval') {
    return { type: 'interval', dayOfMonth: due.d, month: due.m, day: due.d, every, unit: draft.unit };
  }
  return { type: 'monthly', dayOfMonth: day, month: due.m, day: due.d, every: 1, unit: 'months' };
}

function parseDateParts(iso) {
  return { y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)), d: Number(iso.slice(8, 10)) };
}

async function saveEditor() {
  const draft = state.sheet?.draft;
  if (!draft || busy) return;
  const name = draft.name.trim();
  if (!name) return failDraft('editor.errName');
  const amount = parseAmount(draft.amount);
  if (amount == null) return failDraft('editor.errAmount');
  if (!isValidDate(draft.nextDue)) return failDraft('editor.errDate');
  if (draft.payUrl.trim() && !isSafeUrl(draft.payUrl.trim())) return failDraft('editor.errUrl');
  if (draft.recurrenceType === 'interval' && clampInt(draft.every, 1, 999, 0) < 1) return failDraft('editor.errEvery');
  const existing = state.items.find((item) => item.id === draft.id);
  const now = new Date().toISOString();
  const item = {
    id: existing?.id || uid(),
    name: name.slice(0, 80),
    categoryId: state.categories.some((category) => category.id === draft.categoryId) ? draft.categoryId : state.categories[0].id,
    amountType: draft.amountType === 'variable' ? 'variable' : 'fixed',
    amount,
    currency: ['UAH', 'USD', 'EUR'].includes(draft.currency) ? draft.currency : 'UAH',
    recurrence: recurrenceFromDraft(draft),
    nextDue: draft.nextDue,
    consequence: draft.consequence.trim().slice(0, 240),
    paymentMethod: draft.paymentMethod.trim().slice(0, 80),
    payUrl: isSafeUrl(draft.payUrl) ? draft.payUrl.trim() : '',
    notes: draft.notes.trim().slice(0, 1000),
    aliases: draft.aliases.trim().slice(0, 200),
    status: draft.status === 'paused' ? 'paused' : draft.status === 'done' ? 'done' : 'active',
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  busy = true;
  if (existing) Object.assign(existing, item);
  else state.items.push(item);
  const saved = await persist();
  busy = false;
  if (!saved) return;
  state.sheet = null;
  showToast(tr('toast.saved'));
  render();
}

function failDraft(key) {
  state.sheet.draft.error = tr(key);
  render();
}

async function savePayment() {
  const sheet = state.sheet;
  const item = state.items.find((entry) => entry.id === sheet?.id);
  if (!item || busy) return;
  const amount = parseAmount(sheet.amount);
  if (!isValidDate(sheet.paidAt)) {
    sheet.error = tr('editor.errDate');
    render();
    return;
  }
  if (amount == null) {
    sheet.error = tr('editor.errAmount');
    render();
    return;
  }
  const result = applyPayment(item, {
    paidAt: sheet.paidAt,
    amount,
    id: uid(),
    categoryName: catLabel(catById(item.categoryId)),
  });
  busy = true;
  Object.assign(item, result.item);
  state.payments.push(result.payment);
  const saved = await persist();
  busy = false;
  if (!saved) return;
  state.sheet = null;
  const message = result.item.status === 'done'
    ? tr('pay.successOnce')
    : tr('pay.success', { date: formatDate(result.item.nextDue, tag()) });
  showToast(message);
  render();
}

async function saveCategory() {
  const draft = state.sheet?.draft;
  if (!draft || busy) return;
  const name = draft.customName.trim();
  if (!name) {
    draft.error = tr('editor.errName');
    render();
    return;
  }
  const color = safeColor(draft.color).toUpperCase();
  if (draft.id) {
    const category = catById(draft.id);
    if (!category) return;
    category.color = color;
    category.customName = category.builtin && name === tr(category.nameKey) ? '' : name.slice(0, 40);
  } else {
    state.categories.push({
      id: `c${uid().replaceAll('-', '').slice(0, 12)}`,
      nameKey: '',
      color,
      customName: name.slice(0, 40),
      builtin: false,
    });
  }
  busy = true;
  const saved = await persist();
  busy = false;
  if (!saved) return;
  state.sheet = null;
  showToast(tr('toast.saved'));
  render();
}

function openPay(id) {
  const item = state.items.find((entry) => entry.id === id);
  if (!item || item.status !== 'active') return;
  const sep = new Intl.NumberFormat(tag()).formatToParts(1.1).find((part) => part.type === 'decimal')?.value || '.';
  openSheet({
    type: 'pay',
    id,
    paidAt: state.today,
    amount: String(item.amount).replace('.', sep),
    error: '',
  }, 'pay-amount');
}

function download(name, text, type) {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function exportJson() {
  const data = {
    app: 'platizhky',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: state.settings,
    categories: state.categories,
    items: state.items,
    payments: state.payments,
  };
  download(`platizhky-${state.today}.json`, JSON.stringify(data, null, 2), 'application/json');
  showToast(tr('toast.exported'));
}

function describeItem(item) {
  const lines = [
    tr('ics.amount', { amount: money(item.amount, item.currency, item.amountType === 'variable') }),
    tr('ics.category', { name: catLabel(catById(item.categoryId)) }),
    scheduleText(item),
  ];
  if (item.consequence) lines.push(tr('ics.consequence', { text: item.consequence }));
  if (item.paymentMethod) lines.push(tr('ics.method', { text: item.paymentMethod }));
  if (item.notes) lines.push(tr('ics.notes', { text: item.notes }));
  return lines.join('\n');
}

function exportIcs() {
  const text = buildICS(state.items, {
    calendarName: tr('app.title'),
    stamp: icsStamp(new Date()),
    summary: (item) => `${item.name} — ${money(item.amount, item.currency, item.amountType === 'variable')}`,
    describe: describeItem,
    alarmBefore: (item) => tr('ics.alarmBefore', { name: item.name }),
    alarmOnDay: (item) => tr('ics.alarmDay', { name: item.name }),
  });
  download('platizhky.ics', text, 'text/calendar');
  showToast(tr('toast.exported'));
}

async function runConfirm() {
  const confirm = state.confirm;
  if (!confirm || busy) return;
  state.confirm = null;
  if (confirm.kind === 'delete-item') {
    state.items = state.items.filter((item) => item.id !== confirm.id);
    state.sheet = null;
    if (await persist()) showToast(tr('toast.deleted'));
  } else if (confirm.kind === 'undo') {
    const payment = state.payments.find((entry) => entry.id === confirm.id);
    const item = payment && state.items.find((entry) => entry.id === payment.itemId);
    const result = payment ? restoreAfterUndo(item, payment) : { restored: false };
    if (result.restored && item) Object.assign(item, result.item);
    state.payments = state.payments.filter((entry) => entry.id !== confirm.id);
    if (await persist()) showToast(tr(result.restored ? 'history.undone' : 'history.undoneKept'));
  } else if (confirm.kind === 'clear') {
    state.items = [];
    state.payments = [];
    state.categories = defaultCategories();
    state.query = '';
    if (await persist()) showToast(tr('toast.cleared'));
  } else if (confirm.kind === 'demo') {
    await addDemo();
  } else if (confirm.kind === 'import' && state.pendingBackup) {
    const backup = state.pendingBackup;
    state.settings = backup.settings;
    state.categories = backup.categories;
    state.items = backup.items;
    state.payments = backup.payments;
    state.sheet = null;
    state.query = '';
    applyTheme();
    if (await persist()) showToast(tr('toast.imported'));
    state.pendingBackup = null;
  } else if (confirm.kind === 'delete-category') {
    const fallback = state.categories.find((category) => category.id !== confirm.id);
    if (fallback) {
      for (const item of state.items) {
        if (item.categoryId === confirm.id) item.categoryId = fallback.id;
      }
      state.categories = state.categories.filter((category) => category.id !== confirm.id);
      state.sheet = null;
      if (await persist()) showToast(tr('toast.deleted'));
    }
  }
  render();
}

async function addDemo() {
  const demo = buildDemo(state.today, (key, vars) => tr(key, vars));
  let added = 0;
  for (const item of demo.items) {
    if (state.items.some((existing) => existing.id === item.id)) continue;
    state.items.push(item);
    added += 1;
  }
  for (const payment of demo.payments) {
    if (state.payments.some((existing) => existing.id === payment.id)) continue;
    state.payments.push(payment);
    added += 1;
  }
  if (!added) {
    showToast(tr('toast.demoNone'));
    render();
    return;
  }
  if (await persist()) showToast(tr('toast.demo', { n: added }));
  render();
}

function shiftMonth(delta) {
  const index = state.calendar.year * 12 + (state.calendar.month - 1) + delta;
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  const wanted = Number(state.calendar.selected.slice(8, 10)) || 1;
  const day = Math.min(wanted, lastDay(year, month));
  const selected = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  state.calendar = { year, month, selected };
  render();
}

function selectDay(iso) {
  if (!isValidDate(iso)) return;
  state.calendar = {
    year: Number(iso.slice(0, 4)),
    month: Number(iso.slice(5, 7)),
    selected: iso,
  };
  render();
}

async function onClick(event) {
  const element = event.target.closest('[data-action]');
  if (!element || !app().contains(element)) return;
  const action = element.dataset.action;
  if (action === 'none') return;
  if (action === 'backdrop') {
    if (state.confirm) {
      state.confirm = null;
      render();
      return;
    }
    if (state.sheet && (state.sheet.type === 'detail' || state.sheet.type === 'pay')) closeSheet();
    return;
  }
  if (action === 'tab') {
    const tab = element.dataset.tab;
    if (state.tab !== tab) state.resetScroll = true;
    state.tab = tab;
    if (location.hash !== `#${tab}`) location.hash = tab;
    render();
    return;
  }
  if (action === 'add') {
    openSheet({ type: 'edit', draft: blankDraft() }, 'field-name');
    return;
  }
  if (action === 'open') {
    if (!state.items.some((item) => item.id === element.dataset.id)) return;
    openSheet({ type: 'detail', id: element.dataset.id }, 'sheet-close');
    return;
  }
  if (action === 'edit') {
    const item = state.items.find((entry) => entry.id === element.dataset.id);
    if (item) openSheet({ type: 'edit', draft: draftFromItem(item) }, 'field-name');
    return;
  }
  if (action === 'pay') {
    openPay(element.dataset.id);
    return;
  }
  if (action === 'close' || action === 'confirm-no') {
    if (state.confirm && action === 'confirm-no') {
      state.confirm = null;
      render();
      return;
    }
    closeSheet();
    return;
  }
  if (action === 'confirm-yes') {
    await runConfirm();
    return;
  }
  if (action === 'month') {
    shiftMonth(Number(element.dataset.delta));
    return;
  }
  if (action === 'stats-mode') {
    state.stats.mode = element.dataset.value;
    state.stats.anchor = alignAnchor(state.stats.mode, state.stats.anchor || state.today);
    render();
    return;
  }
  if (action === 'stats-shift') {
    const anchor = state.stats.anchor || alignAnchor(state.stats.mode, state.today);
    state.stats.anchor = shiftAnchor(state.stats.mode, anchor, Number(element.dataset.delta));
    render();
    return;
  }
  if (action === 'stats-currency') {
    state.stats.currency = element.dataset.value;
    render();
    return;
  }
  if (action === 'today') {
    const [year, month] = state.today.split('-').map(Number);
    state.calendar = { year, month, selected: state.today };
    render();
    return;
  }
  if (action === 'select-day') {
    selectDay(element.dataset.date);
    return;
  }
  if (action === 'segment') {
    if (element.dataset.field === 'theme') {
      state.settings.theme = element.dataset.value;
      applyTheme();
      await persist();
      render();
      return;
    }
    if (element.dataset.field === 'stats-mode') {
      state.stats.mode = element.dataset.value;
      state.stats.anchor = alignAnchor(state.stats.mode, state.stats.anchor || state.today);
      render();
      return;
    }
    if (element.dataset.field === 'stats-currency') {
      state.stats.currency = element.dataset.value;
      render();
      return;
    }
    onDraftChange(element.dataset.field, element.dataset.value);
    return;
  }
  if (action === 'locale') {
    state.settings.locale = element.dataset.value;
    applyTheme();
    await persist();
    render();
    return;
  }
  if (action === 'step') {
    const draft = state.sheet?.draft;
    if (!draft) return;
    const field = element.dataset.field;
    const delta = Number(element.dataset.delta);
    if (field === 'dayOfMonth') {
      const limit = maxDay(draft);
      onDraftChange(field, Math.min(limit, Math.max(1, Number(draft.dayOfMonth) + delta)));
    } else {
      onDraftChange(field, Math.min(999, Math.max(1, Number(draft.every) + delta)));
    }
    state.pendingFocus = element.id;
    return;
  }
  if (action === 'toggle-active') {
    const draft = state.sheet?.draft;
    if (!draft || draft.status === 'done') return;
    draft.status = draft.status === 'active' ? 'paused' : 'active';
    render();
    return;
  }
  if (action === 'draft-resume') {
    state.sheet.draft.status = 'active';
    render();
    return;
  }
  if (action === 'toggle-done') {
    state.showDone = !state.showDone;
    render();
    return;
  }
  if (action === 'pause' || action === 'resume') {
    const item = state.items.find((entry) => entry.id === element.dataset.id);
    if (!item) return;
    if (action === 'resume' && item.status === 'done' && item.recurrence.type === 'once' && item.nextDue < state.today) {
      item.nextDue = state.today;
    }
    item.status = action === 'pause' ? 'paused' : 'active';
    item.updatedAt = new Date().toISOString();
    if (await persist()) showToast(tr(action === 'pause' ? 'toast.paused' : 'toast.resumed'));
    render();
    return;
  }
  if (action === 'ask-delete') {
    const item = state.items.find((entry) => entry.id === element.dataset.id);
    if (!item) return;
    ask({ kind: 'delete-item', id: item.id, message: tr('detail.deleteAsk', { name: item.name }), confirmLabel: tr('action.delete') });
    return;
  }
  if (action === 'ask-undo') {
    ask({ kind: 'undo', id: element.dataset.id, message: tr('history.undoAsk'), confirmLabel: tr('action.undo') });
    return;
  }
  if (action === 'ask-clear') {
    ask({ kind: 'clear', message: tr('confirm.clear'), confirmLabel: tr('action.clear') });
    return;
  }
  if (action === 'ask-demo') {
    ask({ kind: 'demo', message: tr('confirm.demo'), confirmLabel: tr('action.add') });
    return;
  }
  if (action === 'export-json') {
    exportJson();
    return;
  }
  if (action === 'import-json') {
    document.getElementById('import-file').click();
    return;
  }
  if (action === 'export-ics') {
    exportIcs();
    return;
  }
  if (action === 'add-category') {
    openSheet({
      type: 'category',
      draft: { id: '', customName: '', color: '#007AFF', builtin: false, nameKey: '', error: '' },
    }, 'field-name');
    return;
  }
  if (action === 'edit-category') {
    const category = catById(element.dataset.id);
    if (!category) return;
    openSheet({
      type: 'category',
      draft: {
        id: category.id,
        customName: category.customName || (category.nameKey ? tr(category.nameKey) : ''),
        color: category.color,
        builtin: category.builtin,
        nameKey: category.nameKey,
        error: '',
      },
    }, 'field-name');
    return;
  }
  if (action === 'color') {
    if (state.sheet?.draft) {
      state.sheet.draft.color = element.dataset.value;
      render();
    }
    return;
  }
  if (action === 'reset-name') {
    const draft = state.sheet?.draft;
    if (!draft?.nameKey) return;
    draft.customName = tr(draft.nameKey);
    render();
    return;
  }
  if (action === 'ask-delete-category') {
    if (state.categories.length < 2) {
      showToast(tr('categories.last'));
      return;
    }
    const category = catById(element.dataset.id);
    const other = state.categories.find((entry) => entry.id !== element.dataset.id);
    if (!category || !other) return;
    ask({
      kind: 'delete-category',
      id: category.id,
      message: tr('categories.deleteAsk', { name: catLabel(category), other: catLabel(other) }),
      confirmLabel: tr('action.delete'),
    });
    return;
  }
  if (action === 'import-subs' || action === 'attach-subs') {
    pickReceipt('subs');
    return;
  }
  if (action === 'sub-toggle') {
    const row = state.sheet?.type === 'subs' ? state.sheet.rows[Number(element.dataset.index)] : null;
    if (!row) return;
    row.included = !row.included;
    state.sheet.error = '';
    render();
    return;
  }
  if (action === 'sub-segment') {
    const row = state.sheet?.type === 'subs' ? state.sheet.rows[Number(element.dataset.index)] : null;
    if (!row) return;
    row[element.dataset.field] = element.dataset.value;
    state.sheet.error = '';
    render();
    return;
  }
  if (action === 'add-receipt') {
    pickReceipt('new');
    return;
  }
  if (action === 'attach-receipt') {
    pickReceipt(element.dataset.id || 'capture');
    return;
  }
  if (action === 'view-receipt') {
    openSheet({ type: 'receipt', id: element.dataset.id }, 'sheet-close');
    return;
  }
  if (action === 'paste-receipt') {
    pasteReceipt();
    return;
  }
  if (action === 'retry') init();
}

function onInput(event) {
  const element = event.target;
  const bind = element.dataset.bind;
  if (!bind || element.tagName === 'SELECT' || element.type === 'date') return;
  if (bind === 'query') {
    state.query = element.value;
    render();
    return;
  }
  if ((state.sheet?.type === 'pay' || state.sheet?.type === 'capture') && bind === 'amount') {
    state.sheet.amount = element.value;
    state.sheet.amountTouched = true;
    state.sheet.error = '';
    return;
  }
  if (state.sheet?.type === 'subs' && element.dataset.subIndex != null) {
    const row = state.sheet.rows[Number(element.dataset.subIndex)];
    if (!row || !bind) return;
    row[bind] = element.value;
    state.sheet.error = '';
    return;
  }
  if (state.sheet?.draft && TEXT_FIELDS.includes(bind)) {
    state.sheet.draft[bind] = element.value;
    state.sheet.draft.error = '';
    const error = document.getElementById('form-error');
    if (error) {
      error.hidden = true;
      error.textContent = '';
    }
  }
}

function onChange(event) {
  const element = event.target;
  const bind = element.dataset.bind;
  if (!bind) return;
  if (element.tagName !== 'SELECT' && element.type !== 'date') return;
  if (state.sheet?.type === 'pay' || state.sheet?.type === 'capture') {
    state.sheet[bind] = element.value;
    if (bind === 'itemId') state.sheet.itemTouched = true;
    state.sheet.error = '';
    render();
    return;
  }
  if (state.sheet?.type === 'subs' && element.dataset.subIndex != null) {
    const row = state.sheet.rows[Number(element.dataset.subIndex)];
    if (!row || !bind) return;
    if (bind === 'itemId') {
      row.itemId = element.value;
      row.mode = element.value ? 'update' : 'new';
      const item = state.items.find((entry) => entry.id === element.value);
      row.matchName = item?.name || '';
    } else {
      row[bind] = element.value;
    }
    state.sheet.error = '';
    render();
    return;
  }
  if (state.sheet?.draft) onDraftChange(bind, element.value);
}

function onSubmit(event) {
  event.preventDefault();
  const form = event.target.dataset.form;
  if (form === 'editor') saveEditor();
  if (form === 'pay') savePayment();
  if (form === 'category') saveCategory();
  if (form === 'capture') saveCapture();
  if (form === 'subs') saveSubs();
}

async function onImport(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  try {
    const data = coerceImported(JSON.parse(await file.text()));
    state.pendingBackup = data;
    ask({ kind: 'import', message: tr('confirm.import'), confirmLabel: tr('action.replace') });
  } catch {
    showToast(tr('toast.importBad'));
  }
}

function coerceImported(data) {
  return normalizeBackup(data);
}

function trapFocus(event) {
  if (event.key !== 'Tab') return;
  const root = document.querySelector('.confirm-layer .actions, .sheet');
  if (!root) return;
  const focusable = [...root.querySelectorAll('button, a[href], input, select, textarea')].filter((element) => !element.disabled);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function onKeydown(event) {
  if (event.key === 'Escape') {
    if (state.confirm) {
      state.confirm = null;
      render();
      return;
    }
    if (state.sheet) closeSheet();
    return;
  }
  trapFocus(event);
}

async function init() {
  state.fatal = false;
  try {
    const stored = await loadState();
    const data = coerceState(stored);
    state.settings = data.settings;
    state.categories = data.categories;
    state.items = data.items;
    state.payments = data.payments;
    if (JSON.stringify(stored) !== JSON.stringify(data)) await saveState(data);
  } catch {
    state.fatal = true;
  }
  state.today = todayISO();
  const [year, month] = state.today.split('-').map(Number);
  state.calendar = { year, month, selected: state.today };
  const capture = parseCaptureHash(location.hash);
  state.tab = capture ? 'home' : tabFromHash();
  state.ready = true;
  applyTheme();
  render();
  if (capture) openCapture(capture);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

const root = app();
if (root) {
  root.addEventListener('click', (event) => { onClick(event); });
  root.addEventListener('input', onInput);
  root.addEventListener('change', onChange);
  root.addEventListener('submit', onSubmit);
  document.getElementById('import-file').addEventListener('change', (event) => { onImport(event); });
  document.getElementById('receipt-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) await useReceiptFile(file);
  });
  document.addEventListener('keydown', onKeydown);
  window.addEventListener('hashchange', () => {
    const capture = parseCaptureHash(location.hash);
    if (capture) {
      openCapture(capture);
      return;
    }
    const tab = tabFromHash();
    if (tab === state.tab) return;
    state.tab = tab;
    state.resetScroll = true;
    render();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const next = todayISO();
    if (next === state.today) return;
    state.today = next;
    render();
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (state.settings.theme === 'system') {
      applyTheme();
      render();
    }
  });
  init();
}
