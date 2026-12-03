import { isSafeUrl, isValidDate } from './model.js';

function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\n|\r/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function fold(line) {
  const encoder = new TextEncoder();
  let out = '';
  let bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > 75) {
      out += '\r\n ';
      bytes = 1;
    }
    out += ch;
    bytes += size;
  }
  return out;
}

export function icsStamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}T${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`;
}

function rruleFor(item) {
  const rec = item.recurrence || {};
  const day = Math.min(31, Math.max(1, Number(rec.dayOfMonth) || Number(item.nextDue.slice(8, 10))));
  const every = Math.min(999, Math.max(1, Math.trunc(Number(rec.every) || 1)));
  if (rec.type === 'monthly') return `FREQ=MONTHLY;BYMONTHDAY=${day}`;
  if (rec.type === 'yearly') {
    const month = Math.min(12, Math.max(1, Number(rec.month) || Number(item.nextDue.slice(5, 7))));
    const yearlyDay = Math.min(31, Math.max(1, Number(rec.day) || day));
    return `FREQ=YEARLY;BYMONTH=${month};BYMONTHDAY=${yearlyDay}`;
  }
  if (rec.type === 'interval') {
    if (rec.unit === 'days') return every === 1 ? 'FREQ=DAILY' : `FREQ=DAILY;INTERVAL=${every}`;
    if (rec.unit === 'weeks') return every === 1 ? 'FREQ=WEEKLY' : `FREQ=WEEKLY;INTERVAL=${every}`;
    return every === 1
      ? `FREQ=MONTHLY;BYMONTHDAY=${day}`
      : `FREQ=MONTHLY;INTERVAL=${every};BYMONTHDAY=${day}`;
  }
  return '';
}

function alarm(description, trigger) {
  return [
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeText(description)}`,
    `TRIGGER:${trigger}`,
    'END:VALARM',
  ];
}

export function buildICS(items, options) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Platizhky//Payments//UK',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(options.calendarName || 'Платіжки')}`,
  ];
  const stamp = options.stamp || icsStamp(new Date());
  for (const item of items) {
    if (!item || item.status !== 'active' || !isValidDate(item.nextDue)) continue;
    const uid = String(item.id || 'item').replace(/[^A-Za-z0-9-]/g, '').slice(0, 64) || 'item';
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:platizhky-${uid}@platizhky.local`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART;VALUE=DATE:${item.nextDue.replaceAll('-', '')}`);
    const rule = rruleFor(item);
    if (rule) lines.push(`RRULE:${rule}`);
    lines.push(`SUMMARY:${escapeText(options.summary(item))}`);
    const description = options.describe(item);
    if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
    if (isSafeUrl(item.payUrl)) lines.push(`URL:${item.payUrl.trim()}`);
    lines.push('TRANSP:TRANSPARENT');
    lines.push(...alarm(options.alarmBefore(item), '-P3D'));
    lines.push(...alarm(options.alarmOnDay(item), 'PT0S'));
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
