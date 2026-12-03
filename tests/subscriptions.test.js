import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  looksLikeSubscriptionList,
  parseAppStoreSubscriptions,
  matchSubscriptionItem,
} from '../js/subscriptions.js';

export const CLEAN_UK = `Активні
Сортувати

1.1.1.1: Faster Internet
WARP+ UNLIMITED
0,99 USD >
Поновиться 17 грудня

Google Фото
100 ГБ
1,99 USD >
Поновиться 10 грудня

iCloud+
iCloud+ з обсягом 50 ГБ
0,99 USD >
Поновиться 13 грудня

Telegram Messenger
Telegram Premium An...
29,99 USD >
Поновиться
28 жовтня 2027 р.

YouTube
Premium
8,49 USD >
Поновиться 18 грудня
`;

const TODAY = '2026-12-03';

const EXPECTED = [
  { name: '1.1.1.1: Faster Internet', plan: 'WARP+ UNLIMITED', amount: 0.99, currency: 'USD', nextDue: '2026-12-17', period: 'monthly', renewing: true },
  { name: 'Google Фото', plan: '100 ГБ', amount: 1.99, currency: 'USD', nextDue: '2026-12-10', period: 'monthly', renewing: true },
  { name: 'iCloud+', plan: 'iCloud+ з обсягом 50 ГБ', amount: 0.99, currency: 'USD', nextDue: '2026-12-13', period: 'monthly', renewing: true },
  { name: 'Telegram Messenger', plan: 'Telegram Premium An...', amount: 29.99, currency: 'USD', nextDue: '2027-10-28', period: 'yearly', renewing: true },
  { name: 'YouTube', plan: 'Premium', amount: 8.49, currency: 'USD', nextDue: '2026-12-18', period: 'monthly', renewing: true },
];

function compact(entry) {
  return {
    name: entry.name,
    plan: entry.plan,
    amount: entry.amount,
    currency: entry.currency,
    nextDue: entry.nextDue,
    period: entry.period,
    renewing: entry.renewing,
  };
}

describe('parseAppStoreSubscriptions', () => {
  it('parses a clean Ukrainian Active subscriptions list', () => {
    assert.equal(looksLikeSubscriptionList(CLEAN_UK), true);
    const entries = parseAppStoreSubscriptions(CLEAN_UK, TODAY);
    assert.deepEqual(entries.map(compact), EXPECTED);
  });

  it('parses English, Polish and Russian layouts and Expires', () => {
    const en = `Subscriptions
Active
Sort
YouTube
Premium
$8.49 >
Renews December 18
iCloud+
50 GB
$0.99
Expires January 5`;
    const entries = parseAppStoreSubscriptions(en, TODAY);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].name, 'YouTube');
    assert.equal(entries[0].amount, 8.49);
    assert.equal(entries[0].currency, 'USD');
    assert.equal(entries[0].nextDue, '2026-12-18');
    assert.equal(entries[0].period, 'monthly');
    assert.equal(entries[1].name, 'iCloud+');
    assert.equal(entries[1].nextDue, '2027-01-05');
    assert.equal(entries[1].period, 'once');
    assert.equal(entries[1].renewing, false);

    const pl = `Aktywne
YouTube
Premium
8,49 USD
Odnowienie 18 grudnia
Telegram Messenger
Telegram Premium Annual
29,99 USD
Odnowienie 28 października 2027`;
    const plEntries = parseAppStoreSubscriptions(pl, TODAY);
    assert.equal(plEntries.length, 2);
    assert.equal(plEntries[0].nextDue, '2026-12-18');
    assert.equal(plEntries[1].nextDue, '2027-10-28');
    assert.equal(plEntries[1].period, 'yearly');

    const ru = `Активные
YouTube
Premium
8,49 USD
Продлится 18 декабря
iCloud+
50 ГБ
0,99 USD
Закончится 5 января`;
    const ruEntries = parseAppStoreSubscriptions(ru, TODAY);
    assert.equal(ruEntries[0].nextDue, '2026-12-18');
    assert.equal(ruEntries[1].period, 'once');
    assert.equal(ruEntries[1].nextDue, '2027-01-05');
  });

  it('defaults a past month to the next year', () => {
    const text = `Активні
YouTube
Premium
8,49 USD
Поновиться 18 грудня`;
    const entries = parseAppStoreSubscriptions(text, '2026-12-20');
    assert.equal(entries[0].nextDue, '2027-12-18');
    assert.equal(entries[0].period, 'yearly');
  });

  it('does not treat a regular receipt as a list', () => {
    const receipt = 'Сума 199 грн\nРазом 199 грн\n17 грудня 2026';
    assert.equal(looksLikeSubscriptionList(receipt), false);
    assert.equal(parseAppStoreSubscriptions(receipt, TODAY).length, 0);
  });

  it('matches existing payments by name or keywords', () => {
    const items = [
      { id: 'yt', name: 'YouTube Premium', aliases: 'youtube', status: 'active' },
      { id: 'tg', name: 'Telegram', aliases: 'premium', status: 'active' },
    ];
    const entries = parseAppStoreSubscriptions(CLEAN_UK, TODAY);
    const yt = matchSubscriptionItem(items, entries.find((e) => e.name === 'YouTube'));
    const tg = matchSubscriptionItem(items, entries.find((e) => e.name.startsWith('Telegram')));
    const warp = matchSubscriptionItem(items, entries[0]);
    assert.equal(yt?.item.id, 'yt');
    assert.equal(tg?.item.id, 'tg');
    assert.equal(warp, null);
  });
});

const OCR_ORIG = `Активні СортуватитТ|
1.1.1.1: Faster Internet

id WARP+ UNLIMITED 0,99 USD
Поновиться 17 грудня
Google Фото

93 100 ГБ 1,99 USD
Поновиться 10 грудня
iCloud+

С) iCloud+ з обсягом 50ГБ 0,99 USD
Поновиться 13 грудня
Telegram Messenger

(4 Telegram Premium Ап... 29,99 USD
Поновиться
28 жовтня 2027 р.
YouTube

С) Premium 8,49 USD
Поновиться 18 грудня
`;

const OCR_INVERT = `Активні
+, 1.1.1.1: Faster Internet

kid WARP+ UNLIMITED 0,99 USD
Поновиться 17 грудня
Google Фото

є 100 ГБ 1,99 USD
Поновиться 10 грудня
iCloud+

б iCloud+ з обсягом 50 ГБ 0,99 USD
Поновиться 13 грудня
Telegram Messenger

Telegram Premium An... 29,99 USD
Поновиться
28 жовтня 2027 р.
YouTube

В Premium 8,49 USD
Поновиться 18 грудня
`;

describe('noisy OCR fixtures', () => {
  for (const [label, text] of [['original photo', OCR_ORIG], ['inverted binarized', OCR_INVERT]]) {
    it(`recovers all 5 subscriptions from ${label}`, () => {
      assert.equal(looksLikeSubscriptionList(text), true);
      const entries = parseAppStoreSubscriptions(text, TODAY);
      assert.deepEqual(entries.map((entry) => ({
        name: entry.name,
        amount: entry.amount,
        currency: entry.currency,
        nextDue: entry.nextDue,
        period: entry.period,
      })), [
        { name: '1.1.1.1: Faster Internet', amount: 0.99, currency: 'USD', nextDue: '2026-12-17', period: 'monthly' },
        { name: 'Google Фото', amount: 1.99, currency: 'USD', nextDue: '2026-12-10', period: 'monthly' },
        { name: 'iCloud+', amount: 0.99, currency: 'USD', nextDue: '2026-12-13', period: 'monthly' },
        { name: 'Telegram Messenger', amount: 29.99, currency: 'USD', nextDue: '2027-10-28', period: 'yearly' },
        { name: 'YouTube', amount: 8.49, currency: 'USD', nextDue: '2026-12-18', period: 'monthly' },
      ]);
    });
  }
});
