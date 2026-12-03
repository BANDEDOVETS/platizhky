import {
  addDays,
  addMonths,
  lastDay,
  occurrencesInMonth,
  parseISO,
  roundMoney,
  toISO,
} from './model.js';

export function alignAnchor(mode, iso) {
  const { y, m } = parseISO(iso);
  if (mode === 'year') return toISO({ y, m: 1, d: 1 });
  if (mode === 'half') return toISO({ y, m: m <= 6 ? 1 : 7, d: 1 });
  return toISO({ y, m, d: 1 });
}

export function shiftAnchor(mode, anchor, delta) {
  if (mode === 'year') return addMonths(anchor, delta * 12, 1);
  if (mode === 'half') return addMonths(anchor, delta * 6, 1);
  return addMonths(anchor, delta, 1);
}

function monthBucket(start) {
  const { y, m } = parseISO(start);
  return {
    start,
    end: toISO({ y, m, d: lastDay(y, m) }),
    key: start.slice(0, 7),
  };
}

export function periodRange(mode, anchor) {
  const start = alignAnchor(mode, anchor);
  const buckets = [];
  if (mode === 'month') {
    const { y, m } = parseISO(start);
    const end = toISO({ y, m, d: lastDay(y, m) });
    let cursor = start;
    while (cursor <= end) {
      buckets.push({ start: cursor, end: cursor, key: cursor });
      cursor = addDays(cursor, 1);
    }
    return { mode, start, end, buckets };
  }
  const count = mode === 'half' ? 6 : 12;
  for (let i = 0; i < count; i += 1) buckets.push(monthBucket(addMonths(start, i, 1)));
  return { mode, start, end: buckets[buckets.length - 1].end, buckets };
}

function bucketFor(buckets, iso) {
  return buckets.find((bucket) => iso >= bucket.start && iso <= bucket.end) || null;
}

function monthsInRange(start, end) {
  const months = [];
  let cursor = start.slice(0, 8) + '01';
  const last = end.slice(0, 8) + '01';
  while (cursor <= last) {
    months.push(cursor);
    cursor = addMonths(cursor, 1, 1);
  }
  return months;
}

export function yearlyCost(item) {
  const amount = Number(item.amount) || 0;
  const rule = item.recurrence || {};
  if (item.status === 'done' || rule.type === 'once') return 0;
  if (rule.type === 'monthly') return roundMoney(amount * 12);
  if (rule.type === 'yearly') return roundMoney(amount);
  const every = Math.max(1, Number(rule.every) || 1);
  if (rule.unit === 'days') return roundMoney(amount * (365 / every));
  if (rule.unit === 'weeks') return roundMoney(amount * (52 / every));
  return roundMoney(amount * (12 / every));
}

export function buildStats({ items, payments, mode, anchor, today, currency }) {
  const range = periodRange(mode, anchor);
  const buckets = range.buckets.map((bucket) => ({
    ...bucket,
    paid: 0,
    planned: 0,
    plannedApprox: false,
  }));
  const paidSet = new Set(payments.map((payment) => `${payment.itemId}|${payment.previousDue}`));
  const categories = new Map();
  const itemTotals = new Map();

  const touchCategory = (id) => {
    if (!categories.has(id)) categories.set(id, { categoryId: id, paid: 0, planned: 0, approx: false });
    return categories.get(id);
  };
  const touchItem = (item) => {
    if (!itemTotals.has(item.id)) {
      itemTotals.set(item.id, {
        item,
        paid: 0,
        planned: 0,
        approx: item.amountType === 'variable',
        yearly: yearlyCost(item),
      });
    }
    return itemTotals.get(item.id);
  };

  for (const payment of payments) {
    if (payment.currency !== currency) continue;
    if (payment.paidAt < range.start || payment.paidAt > range.end) continue;
    const bucket = bucketFor(buckets, payment.paidAt);
    if (bucket) bucket.paid = roundMoney(bucket.paid + payment.amount);
    const category = touchCategory(payment.categoryId);
    category.paid = roundMoney(category.paid + payment.amount);
    const item = items.find((entry) => entry.id === payment.itemId);
    if (item) touchItem(item).paid = roundMoney(touchItem(item).paid + payment.amount);
  }

  for (const item of items) {
    if (!item || item.status === 'paused' || item.status === 'done' || item.currency !== currency) continue;
    for (const month of monthsInRange(range.start, range.end)) {
      const { y, m } = parseISO(month);
      for (const iso of occurrencesInMonth(item, y, m)) {
        if (iso < today || iso < range.start || iso > range.end) continue;
        if (paidSet.has(`${item.id}|${iso}`)) continue;
        const bucket = bucketFor(buckets, iso);
        if (!bucket) continue;
        bucket.planned = roundMoney(bucket.planned + item.amount);
        if (item.amountType === 'variable') bucket.plannedApprox = true;
        const category = touchCategory(item.categoryId);
        category.planned = roundMoney(category.planned + item.amount);
        if (item.amountType === 'variable') category.approx = true;
        const row = touchItem(item);
        row.planned = roundMoney(row.planned + item.amount);
      }
    }
  }

  const paid = roundMoney(buckets.reduce((sum, bucket) => sum + bucket.paid, 0));
  const planned = roundMoney(buckets.reduce((sum, bucket) => sum + bucket.planned, 0));
  const categoryRows = [...categories.values()]
    .map((row) => ({ ...row, total: roundMoney(row.paid + row.planned) }))
    .filter((row) => row.total > 0)
    .sort((a, b) => b.total - a.total);
  const subscriptions = [...itemTotals.values()]
    .filter((row) => row.item.categoryId === 'sub')
    .map((row) => ({ ...row, period: roundMoney(row.paid + row.planned) }))
    .filter((row) => row.period > 0)
    .sort((a, b) => b.period - a.period || b.yearly - a.yearly);

  return {
    range,
    buckets,
    currency,
    paid,
    planned,
    total: roundMoney(paid + planned),
    plannedApprox: buckets.some((bucket) => bucket.plannedApprox) || categoryRows.some((row) => row.approx),
    categories: categoryRows,
    subscriptions,
  };
}
