import { preprocessPixels } from './ocr-preprocess.js';

const CORE = 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1';
const LANG = 'https://tessdata.projectnaptha.com/4.0.0_fast';

let workerPromise = null;
let onProgress = () => {};

async function worker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const mod = await import('./vendor/tesseract.esm.min.js');
      const api = mod.default;
      return api.createWorker('ukr+eng', 1, {
        workerPath: new URL('./vendor/worker.min.js', import.meta.url).href,
        corePath: CORE,
        langPath: LANG,
        workerBlobURL: false,
        logger: (message) => onProgress(message),
      });
    })().catch((error) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

export async function recognizeImage(source, progress) {
  onProgress = progress || (() => {});
  const prepared = await prepareImageForOcr(source);
  const engine = await worker();
  await engine.setParameters({
    tessedit_pageseg_mode: '6',
    user_defined_dpi: '144',
  });
  const result = await engine.recognize(prepared);
  return result?.data?.text || '';
}

export async function prepareImageForOcr(source) {
  const { image, width, height, close } = await loadSource(source);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, width, height);
  if (close) close();
  const raw = ctx.getImageData(0, 0, width, height);
  const prepared = preprocessPixels(raw.data, width, height);
  canvas.width = prepared.width;
  canvas.height = prepared.height;
  const out = ctx.createImageData(prepared.width, prepared.height);
  out.data.set(prepared.data);
  ctx.putImageData(out, 0, 0);
  return canvas;
}

async function loadSource(source) {
  if (source && typeof source === 'object' && source.getContext) {
    return { image: source, width: source.width, height: source.height, close: null };
  }
  if (typeof createImageBitmap === 'function' && (source instanceof Blob || source instanceof File || typeof source === 'string')) {
    try {
      const bitmap = typeof source === 'string'
        ? await fetch(source).then((res) => res.blob()).then((blob) => createImageBitmap(blob, { imageOrientation: 'from-image' }))
        : await createImageBitmap(source, { imageOrientation: 'from-image' });
      return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close && bitmap.close() };
    } catch {
      /* fall through and use Image() */
    }
  }
  if (typeof source === 'string' || source instanceof Blob || source instanceof File) {
    const image = await loadImage(source);
    return { image, width: image.naturalWidth, height: image.naturalHeight, close: null };
  }
  const image = await loadImage(source);
  return { image, width: image.naturalWidth || image.width, height: image.naturalHeight || image.height, close: null };
}

export async function compressImage(file, maxEdge = 1600, quality = 0.7) {
  const bitmap = typeof createImageBitmap === 'function'
    ? await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null)
    : null;
  const image = bitmap || await loadImage(file);
  const width = bitmap ? bitmap.width : image.naturalWidth;
  const height = bitmap ? bitmap.height : image.naturalHeight;
  const scale = Math.min(1, maxEdge / Math.max(width, height, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  if (bitmap?.close) bitmap.close();
  return canvas.toDataURL('image/jpeg', quality);
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const revoke = file instanceof Blob || file instanceof File;
    const url = typeof file === 'string' ? file : URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      if (revoke) URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      if (revoke) URL.revokeObjectURL(url);
      reject(new Error('image'));
    };
    image.src = url;
  });
}

export async function readClipboardImage() {
  if (!navigator.clipboard?.read) return { ok: false, reason: 'unsupported' };
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find((entry) => entry.startsWith('image/'));
      if (!type) continue;
      return { ok: true, blob: await item.getType(type) };
    }
    return { ok: false, reason: 'empty' };
  } catch (error) {
    const name = error?.name || '';
    if (name === 'NotAllowedError' || name === 'SecurityError') return { ok: false, reason: 'denied' };
    return { ok: false, reason: 'unsupported' };
  }
}
