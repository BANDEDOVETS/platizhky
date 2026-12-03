/**
 * Real OCR check against the Ukrainian App Store subscriptions screenshot.
 *
 * Requires tesseract.js, sharp, and ukr+eng traineddata:
 *   npm install tesseract.js sharp
 *   TESSDATA=/path/to/tessdata SUBS_SAMPLE=/path/to/appstore-subs-uk.jpg node tests/ocr-sample.mjs
 */
import { existsSync } from 'node:fs';
import { preprocessPixels } from '../js/ocr-preprocess.js';
import { looksLikeSubscriptionList, parseAppStoreSubscriptions } from '../js/subscriptions.js';

const { createWorker } = await import('tesseract.js');
const sharp = (await import('sharp')).default;

const SAMPLE = process.env.SUBS_SAMPLE || '/workspace/platizhky-assets/appstore-subs-uk.jpg';
const TESSDATA = process.env.TESSDATA || '/tmp/tessocr/tessdata';
const TODAY = '2026-12-03';
const EXPECTED = [
  { name: '1.1.1.1: Faster Internet', amount: 0.99, currency: 'USD', nextDue: '2026-12-17', period: 'monthly' },
  { name: 'Google Фото', amount: 1.99, currency: 'USD', nextDue: '2026-12-10', period: 'monthly' },
  { name: 'iCloud+', amount: 0.99, currency: 'USD', nextDue: '2026-12-13', period: 'monthly' },
  { name: 'Telegram Messenger', amount: 29.99, currency: 'USD', nextDue: '2027-10-28', period: 'yearly' },
  { name: 'YouTube', amount: 8.49, currency: 'USD', nextDue: '2026-12-18', period: 'monthly' },
];

if (!existsSync(SAMPLE)) throw new Error(`Missing sample image: ${SAMPLE}`);
if (!existsSync(`${TESSDATA}/eng.traineddata`) && !existsSync(`${TESSDATA}/eng.traineddata.gz`)) {
  throw new Error(`Missing traineddata in ${TESSDATA}`);
}

const { data, info } = await sharp(SAMPLE, { failOn: 'none' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const pixels = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
const prepared = preprocessPixels(pixels, info.width, info.height);
const png = await sharp(Buffer.from(prepared.data.buffer, prepared.data.byteOffset, prepared.data.byteLength), {
  raw: { width: prepared.width, height: prepared.height, channels: 4 },
}).png().withMetadata({ density: 144 }).toBuffer();

const worker = await createWorker('ukr+eng', 1, { langPath: TESSDATA, cachePath: process.env.TESSCACHE || '/tmp/tessocr/cache', gzip: true });
await worker.setParameters({ tessedit_pageseg_mode: '6', user_defined_dpi: '144' });
const text = (await worker.recognize(png)).data.text || '';
await worker.terminate();

const entries = parseAppStoreSubscriptions(text, TODAY);
const compact = entries.map((entry) => ({
  name: entry.name, amount: entry.amount, currency: entry.currency, nextDue: entry.nextDue, period: entry.period,
}));
console.log(text);
console.log(JSON.stringify(entries, null, 2));
if (!looksLikeSubscriptionList(text) || JSON.stringify(compact) !== JSON.stringify(EXPECTED)) {
  console.error('OCR parse mismatch', compact);
  process.exit(1);
}
console.log('OCR sample parsed all 5 entries correctly');
