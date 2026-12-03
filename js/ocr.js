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
  const engine = await worker();
  const result = await engine.recognize(source);
  return result?.data?.text || '';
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
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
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
