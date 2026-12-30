const DB = "dropstitch";
const STORE = "kv";
const LEGACY_CLIP_KEY = "clip";
const TAB_ID_KEY = "dropstitch-tab-id-v1";
const IDB_TIMEOUT_MS = 5000;
const MAX_STASH_AGE_MS = 24 * 60 * 60 * 1000;

interface StashRecord {
  file: File;
  savedAt: number;
}

function getTabId(): string {
  if (typeof sessionStorage === "undefined") return "default";
  try {
    let id = sessionStorage.getItem(TAB_ID_KEY);
    if (!id) {
      id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem(TAB_ID_KEY, id);
    }
    return id;
  } catch {
    return "default";
  }
}

function tabClipKey(): string {
  return `clip:${getTabId()}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

function openDb(): Promise<IDBDatabase> {
  return withTimeout(
    new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("indexedDB unavailable"));
        return;
      }
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("indexedDB open failed"));
      req.onblocked = () => reject(new Error("indexedDB open blocked by another tab"));
    }),
    IDB_TIMEOUT_MS,
    "indexedDB open",
  );
}

function txDone(tx: IDBTransaction): Promise<void> {
  return withTimeout(
    new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("indexedDB tx failed"));
      tx.onabort = () => reject(tx.error ?? new Error("indexedDB tx aborted"));
    }),
    IDB_TIMEOUT_MS,
    "indexedDB tx",
  );
}

function unwrapFile(val: unknown): File | null {
  if (val instanceof File) return val;
  if (val && typeof val === "object" && "file" in val) {
    const rec = val as Partial<StashRecord>;
    if (rec.file instanceof File) return rec.file;
  }
  return null;
}

export async function stashClip(file: File): Promise<void> {
  const db = await openDb();
  try {
    const key = tabClipKey();
    const now = Date.now();
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    store.put({ file, savedAt: now } satisfies StashRecord, key);
    // Prune stale clip entries from long-closed tabs so IDB stays lean
    const cursorReq = store.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) return;
      const k = String(cursor.key);
      if (k !== key && k.startsWith("clip:")) {
        const rec = cursor.value as Partial<StashRecord> | undefined;
        if (!rec?.savedAt || now - rec.savedAt > MAX_STASH_AGE_MS) {
          cursor.delete();
        }
      }
      cursor.continue();
    };
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function loadStashedClip(expectedName?: string): Promise<File | null> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readonly");
    const store = tx.objectStore(STORE);
    const readKey = (k: string) =>
      new Promise<unknown>((resolve, reject) => {
        const req = store.get(k);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const own = unwrapFile(await readKey(tabClipKey()));
    if (own && (!expectedName || own.name === expectedName)) {
      await txDone(tx);
      return own;
    }
    // Fallback to legacy shared key only when filename matches this tab's snapshot
    const legacy = unwrapFile(await readKey(LEGACY_CLIP_KEY));
    await txDone(tx);
    if (legacy && (!expectedName || legacy.name === expectedName)) {
      return legacy;
    }
    return null;
  } finally {
    db.close();
  }
}

export async function clearStashedClip(): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    store.delete(tabClipKey());
    store.delete(LEGACY_CLIP_KEY);
    await txDone(tx);
  } finally {
    db.close();
  }
}
