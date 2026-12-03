import { addDays, stepBackward } from './model.js';

function monthly(today, offset) {
  const nextDue = addDays(today, offset);
  const day = Number(nextDue.slice(8, 10));
  const month = Number(nextDue.slice(5, 7));
  return {
    nextDue,
    recurrence: {
      type: 'monthly',
      dayOfMonth: day,
      month,
      day,
      every: 1,
      unit: 'months',
    },
  };
}

function item(partial) {
  return {
    amountType: 'fixed',
    currency: 'UAH',
    payUrl: '',
    notes: '',
    status: 'active',
    createdAt: '',
    updatedAt: '',
    ...partial,
  };
}

export function buildDemo(today, translate) {
  const powerDue = addDays(today, -4);
  const youtube = monthly(today, 3);
  const items = [
    item({
      id: 'demo-power',
      name: translate('demo.name.power'),
      categoryId: 'util',
      amountType: 'variable',
      amount: 1450,
      ...monthly(today, -4),
      nextDue: powerDue,
      consequence: translate('demo.power'),
      paymentMethod: translate('demo.card', { last: '2208' }),
    }),
    item({
      id: 'demo-internet',
      name: translate('demo.name.internet'),
      categoryId: 'comm',
      amount: 399,
      ...monthly(today, 0),
      consequence: translate('demo.internet'),
      paymentMethod: translate('demo.card', { last: '4421' }),
    }),
    item({
      id: 'demo-mobile',
      name: translate('demo.name.mobile'),
      categoryId: 'comm',
      amount: 275,
      ...monthly(today, 1),
      consequence: translate('demo.mobile'),
      paymentMethod: translate('demo.card', { last: '4421' }),
    }),
    item({
      id: 'demo-youtube',
      name: 'YouTube Premium',
      categoryId: 'sub',
      amount: 189.99,
      ...youtube,
      consequence: translate('demo.youtube'),
      paymentMethod: translate('demo.card', { last: '4421' }),
      payUrl: 'https://www.youtube.com/paid_memberships',
    }),
    item({
      id: 'demo-x',
      name: 'X Premium',
      categoryId: 'sub',
      amount: 11,
      currency: 'USD',
      ...monthly(today, 6),
      consequence: translate('demo.x'),
      paymentMethod: translate('demo.card', { last: '9012' }),
      payUrl: 'https://x.com/i/premium_sign_up',
    }),
    item({
      id: 'demo-telegram',
      name: 'Telegram Premium',
      categoryId: 'sub',
      amount: 199,
      ...monthly(today, 10),
      consequence: translate('demo.telegram'),
      paymentMethod: translate('demo.card', { last: '4421' }),
      payUrl: 'https://telegram.org/faq',
    }),
    item({
      id: 'demo-warp',
      name: 'Cloudflare WARP+',
      categoryId: 'sub',
      amount: 4.99,
      currency: 'USD',
      ...monthly(today, 16),
      consequence: translate('demo.warp'),
      paymentMethod: translate('demo.card', { last: '9012' }),
      payUrl: 'https://one.one.one.one/',
    }),
    item({
      id: 'demo-credit',
      name: translate('demo.name.credit'),
      categoryId: 'credit',
      amount: 4200,
      ...monthly(today, 22),
      consequence: translate('demo.credit'),
      paymentMethod: translate('demo.card', { last: '1180' }),
    }),
    item({
      id: 'demo-icloud',
      name: translate('demo.name.icloud'),
      categoryId: 'sub',
      amount: 39.99,
      ...monthly(today, 8),
      consequence: translate('demo.icloud'),
      status: 'paused',
    }),
  ];

  const youtubeItem = items.find((entry) => entry.id === 'demo-youtube');
  const previousDue = stepBackward(youtubeItem, youtubeItem.nextDue);
  const payments = [
    {
      id: 'demo-pay-youtube',
      itemId: 'demo-youtube',
      itemName: 'YouTube Premium',
      categoryId: 'sub',
      categoryName: translate('cat.subscription'),
      paidAt: previousDue,
      amount: 189.99,
      currency: 'UAH',
      previousDue,
      newDue: youtubeItem.nextDue,
      previousStatus: 'active',
      createdAt: '',
    },
  ];

  return { items, payments };
}
