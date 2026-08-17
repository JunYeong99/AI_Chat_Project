/* ==========================================================================
   store.js — 이미지 전용 저장소 (IndexedDB, 실패 시 localStorage 폴백)
   설정·대화는 state.js의 localStorage에, 용량이 큰 이미지만 여기에 둔다.
   file:// 환경에서는 브라우저가 IndexedDB를 막을 수 있어 폴백이 필요하다.
   ========================================================================== */
(function (App) {
  "use strict";

  const DB_NAME = "aiCoupleImages";
  const STORE   = "images";
  const VERSION = 1;
  const LS_PREFIX = "aiCoupleImg:";

  let dbPromise = null;
  let useFallback = false;

  /* ---------------- IndexedDB ---------------- */

  function openDb() {
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve, reject) => {
      let req;
      try {
        req = indexedDB.open(DB_NAME, VERSION);
      } catch (e) {
        reject(e); return;
      }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
      req.onblocked = () => reject(new Error("IndexedDB blocked"));
    }).catch(err => {
      console.warn("[store] IndexedDB를 쓸 수 없어 localStorage로 대체합니다.", err);
      useFallback = true;
      throw err;
    });

    return dbPromise;
  }

  function idbRun(mode, fn) {
    return openDb().then(db => new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror    = () => reject(t.error);
      t.onabort    = () => reject(t.error);
    }));
  }

  /* ---------------- localStorage 폴백 ---------------- */

  const fb = {
    get:  k => Promise.resolve(localStorage.getItem(LS_PREFIX + k)),
    put:  (k, v) => { localStorage.setItem(LS_PREFIX + k, v); return Promise.resolve(); },
    del:  k => { localStorage.removeItem(LS_PREFIX + k); return Promise.resolve(); },
    keys: () => {
      const out = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(LS_PREFIX)) out.push(k.slice(LS_PREFIX.length));
      }
      return Promise.resolve(out);
    }
  };

  /** IndexedDB를 시도하고 실패하면 폴백으로 재시도 */
  function run(op, idbFn, fbFn) {
    if (useFallback) return fbFn();
    return idbFn().catch(err => {
      console.warn(`[store] ${op} 실패 → localStorage 사용`, err);
      useFallback = true;
      return fbFn();
    });
  }

  /* ---------------- 공개 API ---------------- */

  App.store = {
    /**
     * 어떤 저장소를 쓸지 미리 정해 둔다.
     * @returns {Promise<boolean>} IndexedDB(=Blob 저장) 사용 가능 여부
     */
    async ready() {
      if (useFallback) return false;
      try { await openDb(); return true; }
      catch (e) { return false; }
    },

    /** Blob을 그대로 담을 수 있는가 (false면 data URL 문자열로 저장됨) */
    get supportsBlob() { return !useFallback; },

    get(key) {
      return run("get", () => idbRun("readonly", s => s.get(key)), () => fb.get(key))
        .then(v => v == null ? null : v);
    },

    /**
     * 값 저장. Blob을 넘겨도 되고, localStorage로 넘어갈 때는 data URL로 바꿔 담는다.
     * IndexedDB 쓰기가 실패해 폴백으로 내려가는 경우에도 변환을 거치도록
     * run() 대신 직접 분기한다 (Blob을 그대로 localStorage에 넣으면 깨진다).
     */
    async put(key, value) {
      if (await App.store.ready()) {
        try {
          return await idbRun("readwrite", s => s.put(value, key));
        } catch (e) {
          console.warn("[store] put 실패 → localStorage 사용", e);
          useFallback = true;
        }
      }

      const v = (value instanceof Blob) ? await App.utils.blobToDataUrl(value) : value;
      return fb.put(key, v);
    },

    del(key) {
      return run("del", () => idbRun("readwrite", s => s.delete(key)), () => fb.del(key));
    },

    keys() {
      return run("keys", () => idbRun("readonly", s => s.getAllKeys()), () => fb.keys())
        .then(ks => (ks || []).map(String));
    },

    /** 접두사로 시작하는 키 전부 삭제 */
    async delPrefix(prefix) {
      const ks = await App.store.keys();
      for (const k of ks) {
        if (k.startsWith(prefix)) await App.store.del(k);
      }
    },

    /** 현재 localStorage 폴백으로 동작 중인지 */
    get isFallback() { return useFallback; }
  };

})(window.App);
