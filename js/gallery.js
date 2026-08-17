/* ==========================================================================
   gallery.js — 이미지 자산 관리
   "무엇이 이미 있고, 없으면 언제 만들지"를 결정한다.
   실제 생성은 image.js, 저장은 store.js가 맡는다.

   저장 형태
     IndexedDB를 쓸 수 있으면 Blob 그대로 담고, 화면에는 objectURL로 보여 준다.
     (data URL을 통째로 들고 있는 것보다 메모리·저장 공간에 훨씬 유리하다)
     file:// 등에서 IndexedDB가 막히면 store가 알아서 data URL 문자열로 담는다.

   저장 키
     char:profile      메신저 프로필 (배경 있음)
     char:full         전신 기본 표정 (배경 투명)
     char:emo:<key>    전신 감정별 표정 (배경 투명)
     bg:<장소>         장소 배경 (인물 없음)
     ref:<성별>:<n>    사용자가 올린 캐릭터 기준 이미지 (생성물 아님, 삭제해도 자동 복구 안 됨)
   ========================================================================== */
(function (App) {
  "use strict";

  const st = App.state;
  const U  = App.utils;

  const raw      = new Map();   // key → Blob | dataURL 문자열
  const urls     = new Map();   // key → 화면에 쓸 URL (objectURL 포함)
  const keys     = new Set();   // 저장소에 존재하는 키
  const inflight = new Map();   // key → Promise (중복 생성 방지)

  const K = {
    profile: "char:profile",
    full:    "char:full",
    emo:     k => `char:emo:${k}`,
    bg:      place => `bg:${U.slug(place)}`,
    ref:     (g, i) => `ref:${g}:${i}`
  };

  /* ---------------- 저장소 접근 ---------------- */

  async function readRaw(key) {
    if (raw.has(key)) return raw.get(key);
    if (!keys.has(key)) return null;

    const v = await App.store.get(key);
    if (v) raw.set(key, v);
    return v || null;
  }

  /** 화면에 바로 쓸 수 있는 URL로 변환 (objectURL은 캐시해 두고 재사용) */
  function toUrl(key, value) {
    if (!value) return null;
    if (typeof value === "string") return value;      // data URL

    if (urls.has(key)) return urls.get(key);
    const u = URL.createObjectURL(value);
    urls.set(key, u);
    return u;
  }

  function forget(key) {
    const u = urls.get(key);
    if (u && u.startsWith("blob:")) URL.revokeObjectURL(u);
    urls.delete(key);
    raw.delete(key);
  }

  async function put(key, value) {
    await App.store.put(key, value);
    forget(key);          // 이전 URL 폐기
    raw.set(key, value);
    keys.add(key);
  }

  async function del(key) {
    await App.store.del(key);
    forget(key);
    keys.delete(key);
  }

  /** 같은 키를 동시에 두 번 생성하지 않도록 감싼다 */
  function once(key, factory) {
    if (inflight.has(key)) return inflight.get(key);
    const p = factory()
      .then(async value => { await put(key, value); return value; })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  /* ---------------- 레거시 이전 ---------------- */

  /** v1/v2에서 localStorage에 직접 넣어 두었던 data URL 이미지를 저장소로 옮긴다 */
  async function migrateLegacy() {
    const imgs = st.S.char && st.S.char.images;
    if (!imgs) return;
    if (!imgs.profile && !imgs.full) return;

    try {
      if (imgs.profile && !keys.has(K.profile)) {
        await put(K.profile, U.dataUrlToBlob(imgs.profile));
      }
      if (imgs.full && !keys.has(K.full)) {
        await put(K.full, U.dataUrlToBlob(imgs.full));
      }
    } catch (e) {
      console.warn("[gallery] 이전 이미지 이전 실패", e);
    }

    st.update(s => { s.char.images = { profile: "", full: "" }; });  // localStorage 용량 회수
  }

  /** 성별당 한 장이던 시절의 ref:<성별> 을 ref:<성별>:0 으로 옮긴다 */
  async function migrateReferences() {
    for (const g of ["female", "male", "neutral"]) {
      const old = `ref:${g}`;
      if (!keys.has(old)) continue;
      try {
        const v = await App.store.get(old);
        if (v) await put(K.ref(g, 0), v);
        await del(old);
      } catch (e) {
        console.warn(`[gallery] 기준 이미지(${g}) 이전 실패`, e);
      }
    }
  }

  /* ---------------- 공개 API ---------------- */

  App.gallery = {
    K,

    async init() {
      try {
        await App.store.ready();
        (await App.store.keys()).forEach(k => keys.add(k));
      } catch (e) {
        console.warn("[gallery] 저장소 키 목록을 읽지 못했습니다.", e);
      }
      await migrateLegacy();
      await migrateReferences();
    },

    has(key) { return keys.has(key); },

    /** 화면에 표시할 URL */
    async url(key) {
      return toUrl(key, await readRaw(key));
    },

    /** 편집 API 업로드용 Blob */
    async blob(key) {
      const v = await readRaw(key);
      if (!v) return null;
      return typeof v === "string" ? U.dataUrlToBlob(v) : v;
    },

    /** 캐릭터 사진이 하나라도 있는가 */
    get hasCharacter() { return keys.has(K.profile) || keys.has(K.full); },

    /** 생성이 끝난 감정 목록 (표시용 이름) */
    get emotions() {
      return App.config.EMOTIONS.filter(e => keys.has(K.emo(e.key))).map(e => e.name);
    },

    /** 생성이 끝난 장소 배경 목록 */
    get backgrounds() {
      return Array.from(keys).filter(k => k.startsWith("bg:")).map(k => k.slice(3));
    },

    /** 저장된 이미지 개수 */
    get count() { return keys.size; },

    /** 미리 만들 수 있는 표정 개수 (calm은 전신 원본을 그대로 쓴다) */
    get expressionCount() {
      return App.config.EMOTIONS.filter(e => e.key !== "calm").length;
    },

    /**
     * 예상 소요 시간(ms). 장당 고정값을 곱하기만 한다.
     * @param {boolean} [withExpressions] true면 표정까지 포함해 계산
     */
    estimateMs(withExpressions) {
      const n = 2 + (withExpressions ? App.gallery.expressionCount : 0);
      return n * App.image.estimateMs();
    },

    /* ---------------- 캐릭터 기준 이미지 ----------------
       생성물이 아니라 사용자가 직접 올린 자료이므로 사진 삭제·재생성의 영향을
       받지 않는다. 이 이미지들이 캐릭터의 얼굴·헤어·피부톤·체형·복장·신발을
       결정하는 정본이고, 성별마다 최대 REF_MAX_COUNT장까지 둘 수 있다. */

    /** 한 성별에 등록할 수 있는 최대 장수 */
    get referenceMax() { return App.config.IMAGE.REF_MAX_COUNT; },

    /** 등록된 기준 이미지의 슬롯 번호들 (오름차순) */
    referenceSlots(gender) {
      const out = [];
      for (let i = 0; i < App.gallery.referenceMax; i++) {
        if (keys.has(K.ref(gender, i))) out.push(i);
      }
      return out;
    },

    referenceCount(gender) { return App.gallery.referenceSlots(gender).length; },

    hasReference(gender) { return App.gallery.referenceCount(gender) > 0; },

    referenceUrl(gender, i) { return App.gallery.url(K.ref(gender, i)); },

    /**
     * 기준 이미지를 빈 슬롯에 추가한다 (너무 크면 줄여서).
     * @returns {number} 저장된 슬롯 번호
     */
    async addReference(gender, file) {
      for (let i = 0; i < App.gallery.referenceMax; i++) {
        const key = K.ref(gender, i);
        if (keys.has(key)) continue;
        await put(key, await App.image.prepareReference(file));
        return i;
      }
      throw new Error(`기준 이미지는 성별당 ${App.gallery.referenceMax}장까지 등록할 수 있습니다.`);
    },

    async clearReference(gender, i) {
      const key = K.ref(gender, i);
      if (keys.has(key)) await del(key);
    },

    /** 지금 캐릭터의 성별에 맞는 기준 이미지 전부 (없으면 빈 배열) */
    async currentReferences() {
      const g = App.image.genderKey();
      const out = [];
      for (const i of App.gallery.referenceSlots(g)) {
        const b = await App.gallery.blob(K.ref(g, i));
        if (b) out.push(b);
      }
      return out;
    },

    /**
     * 기본 생성 — 프로필과 전신 2장만 만든다.
     * 표정은 필요할 때 ensureExpression()이 한 장씩 만든다.
     * 얼굴이 바뀌므로 기존 표정은 지운다.
     * @param {(p:{done:number,total:number})=>void} onProgress
     */
    async makeCharacter(onProgress) {
      const total = 2;
      let done = 0;
      const report = () => { if (onProgress) onProgress({ done, total }); };
      report();

      const refs = await App.gallery.currentReferences();

      await put(K.profile, await App.image.makeProfile(refs));
      done++; report();

      // 기준 이미지가 정본이고, 방금 만든 프로필도 함께 넘겨
      // 한 세트 안에서 얼굴이 흔들리지 않게 한다.
      const profileBlob = await App.gallery.blob(K.profile);
      await put(K.full, await App.image.makeFullBody(profileBlob, refs));
      done++; report();

      await App.gallery.clearExpressions();
      st.update(s => { s.currentEmotion = "calm"; });
    },

    /**
     * 전체 생성 — 프로필 · 전신 · 표정을 한 번에 만든다.
     * 대화 중 기다림이 없도록 표정까지 미리 준비해 두는 경로.
     * @param {(p:{done:number,total:number})=>void} onProgress
     */
    async makeEverything(onProgress) {
      const total = 2 + App.gallery.expressionCount;
      let done = 0;
      const report = () => { if (onProgress) onProgress({ done, total }); };
      report();

      await App.gallery.makeCharacter(p => { done = p.done; report(); });
      done = 2; report();

      await App.gallery.makeAllExpressions(p => { done = 2 + p.done; report(); });
    },

    /**
     * 표정을 한꺼번에 미리 만든다 (선택).
     * 대화 중 기다림을 없애고 싶을 때만 쓴다. 한 장이 실패해도 나머지는 계속 만든다.
     */
    async makeAllExpressions(onProgress) {
      const targets = App.config.EMOTIONS.filter(e => e.key !== "calm" && !keys.has(K.emo(e.key)));
      const total = targets.length;
      let done = 0;
      const report = () => { if (onProgress) onProgress({ done, total }); };
      report();

      const base = await App.gallery.blob(K.full);
      if (!base || !App.image.available) return;

      for (const e of targets) {
        try {
          await put(K.emo(e.key), await App.image.makeExpression(base, e));
        } catch (err) {
          console.warn(`[gallery] '${e.name}' 표정 생성 실패 — 건너뜁니다.`, err);
        }
        done++; report();
      }
    },

    /**
     * 해당 감정의 전신 이미지를 확보한다.
     * 이미 있으면 그것을, 없으면 원본에서 표정만 바꿔 한 장 만든다.
     * @returns {Promise<string|null>} 화면에 쓸 URL
     */
    async ensureExpression(emoKey) {
      if (!keys.has(K.full)) return null;
      if (emoKey === "calm") return App.gallery.url(K.full);

      const key = K.emo(emoKey);
      if (keys.has(key)) return App.gallery.url(key);
      if (!App.image.available) return App.gallery.url(K.full);

      const base = await App.gallery.blob(K.full);
      if (!base) return null;

      await once(key, () => App.image.makeExpression(base, U.emotionByKey(emoKey)));
      return App.gallery.url(key);
    },

    /**
     * 지금 가진 것만으로 고른 표정 URL (생성하지 않음).
     * 화면을 먼저 그릴 때 쓴다. 없으면 기본 전신으로 되돌아간다.
     */
    expressionUrl(emoKey) {
      if (!keys.has(K.full)) return Promise.resolve(null);
      const key = K.emo(emoKey);
      if (emoKey !== "calm" && keys.has(key)) return App.gallery.url(key);
      return App.gallery.url(K.full);
    },

    /**
     * 장소 배경을 확보한다. 없으면 생성.
     * @returns {Promise<string|null>} 화면에 쓸 URL
     */
    async ensureBackground(place) {
      if (!place) return null;

      const key = K.bg(place);
      if (keys.has(key)) return App.gallery.url(key);
      if (!App.image.available) return null;

      await once(key, () => App.image.makeBackground(place));
      return App.gallery.url(key);
    },

    /** 표정 이미지만 전부 삭제 */
    async clearExpressions() {
      for (const e of App.config.EMOTIONS) {
        const key = K.emo(e.key);
        if (keys.has(key)) await del(key);
      }
    },

    /** 장소 배경만 전부 삭제 */
    async clearBackgrounds() {
      await App.store.delPrefix("bg:");
      for (const k of Array.from(keys)) {
        if (k.startsWith("bg:")) { keys.delete(k); forget(k); }
      }
    },

    /** 사용자가 올린 참고 이미지 전부 삭제 */
    async clearReferences() {
      await App.store.delPrefix("ref:");
      for (const k of Array.from(keys)) {
        if (k.startsWith("ref:")) { keys.delete(k); forget(k); }
      }
    },

    /** 생성된 이미지 전부 삭제 (사용자가 올린 참고 이미지는 남긴다) */
    async clearAll() {
      await App.store.delPrefix("char:");
      await App.store.delPrefix("bg:");
      for (const k of Array.from(keys)) {
        if (!k.startsWith("ref:")) { keys.delete(k); forget(k); }
      }
    }
  };

})(window.App);
