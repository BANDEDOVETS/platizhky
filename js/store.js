import { defaultState } from './model.js';

const DB_NAME = 'platizhky';
const DB_VERSION = 1;
const STORE = 'kv';
const KEY = 'state';
const LS_STATE = 'platizhky-state';
const LS_THEME = 'platizhky-theme';
const LS_LOCALE = 'platizhky-locale';

let dbPromise = null;
let memoryMode = false;

export function mirrorPrefs(settings = {}) {
  try {
    localStorage.setItem(LS_THEME, settings.theme || 'system');
    localStorage.setItem(LS_LOCALE, settings.locale || 'uk');
  } catch {
    /* Private mode can block localStorage. IndexedDB may still work. */
  }
}

function openDb() {
  if (!('indexedDB' in globalThis)) return Promise.reject(new Error('no-idb'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function readLs() {
  try {
    const raw = localStorage.getItem(LS_STATE);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLs(data) {
  localStorage.setItem(LS_STATE, JSON.stringify(data));
}

async function idbGet(db) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const request = tx.objectStore(STORE).get(KEY);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbSet(db, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('abort'));
  });
}

function snapshot(state) {
  return {
    version: 1,
    settings: state.settings,
    categories: state.categories,
    items: state.items,
    payments: state.payments,
  };
}

export async function loadState() {
  try {
    if (!dbPromise) dbPromise = openDb();
    const db = await dbPromise;
    const stored = await idbGet(db);
    if (stored && typeof stored === 'object') {
      mirrorPrefs(stored.settings);
      return stored;
    }
    const fromLs = readLs();
    if (fromLs) {
      await idbSet(db, fromLs);
      mirrorPrefs(fromLs.settings);
      return fromLs;
    }
    const initial = defaultState();
    await idbSet(db, initial);
    mirrorPrefs(initial.settings);
    return initial;
  } catch {
    memoryMode = true;
    const fromLs = readLs();
    if (fromLs) {
      mirrorPrefs(fromLs.settings);
      return fromLs;
    }
    const initial = defaultState();
    try {
      writeLs(initial);
    } catch {
      /* Keep the empty state in memory for this visit. */
    }
    mirrorPrefs(initial.settings);
    return initial;
  }
}

export async function saveState(state) {
  const data = snapshot(state);
  mirrorPrefs(data.settings);
  if (!memoryMode) {
    try {
      if (!dbPromise) dbPromise = openDb();
      const db = await dbPromise;
      await idbSet(db, data);
      return;
    } catch {
      memoryMode = true;
    }
  }
  writeLs(data);
}
