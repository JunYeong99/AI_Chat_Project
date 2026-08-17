/* ==========================================================================
   state.js — 앱 상태 + localStorage 영속화

   저장 전략
     localStorage.setItem은 동기 작업이라 대화가 길어질수록 UI를 막는다.
     save()는 즉시 쓰지 않고 "쓸 예정"으로 표시만 하고, 같은 실행 흐름에서
     여러 번 불려도 한 번만 기록한다. 즉시 기록이 필요하면 flush()를 쓴다.
     update(fn)은 여러 변경을 한 묶음으로 처리하고 끝에서 한 번 저장한다.

   이미지는 여기 담지 않는다 (store.js / gallery.js 담당).
   다른 모듈은 App.state.S 로 접근한다 (구조 분해 금지 — 초기화 시 교체됨).
   ========================================================================== */
(function (App) {
  "use strict";

  const LS_KEY = App.config.LS_KEY;
  const LEGACY_KEYS = ["aiCouple.v2", "aiCouple.v1"];

  function defaultState() {
    return {
      apiKey: "",        // Anthropic
      imageKey: "",      // OpenAI (이미지 생성용, 선택)

      user: { name: "", callMe: "" },

      char: {
        avatar: "💗", name: "", age: "", identity: "",
        tone: "다정한 반말", traits: [], bio: "", greet: "",
        images: { profile: "", full: "" }   // 레거시 자리 — gallery가 저장소로 옮긴 뒤 비운다
      },

      ttsAuto: false,       // AI 응답이 도착하면 자동으로 읽어 줄지

      clock: null,          // { start, now } — clock.js가 첫 접근 때 초기화

      region: "KR",         // 기온을 볼 지역 (프로토타입: 대한민국만)
      weather: { temp: null, code: null, at: 0 },

      affection: 10,        // 화면에는 노출하지 않음 (내부 판단용)
      mood: "",             // 모델이 보내온 원래 감정 단어 (헤더 표시용)
      currentEmotion: "calm", // 감정 버킷 key (표정 이미지 선택용)

      mode: "messenger",    // "messenger" | "date"
      place: "",            // 데이트 모드일 때의 장소
      pendingMeet: null,    // { place } — "만나러 가기" 버튼 대기 상태

      // 오래된 대화를 압축해 두는 곳 (장기 기억)
      memory: {
        summary: "",            // 지금까지의 흐름 요약
        summarizedUpTo: 0,      // messages 배열에서 요약이 끝난 지점
        userMemory: [],         // 사용자의 취향·이름·일정 등 짧은 문장들
        relationshipEvents: []  // { at, kind, text } — 첫 만남·약속·데이트·다툼·화해
      },

      // { role: "user" | "assistant", text, ts, kind?: "scene" | "photo" }
      // kind가 있는 항목은 API로 보내지 않는 화면 전용 카드다.
      // kind === "photo" 인 항목은 photoKey(gallery 키)를 함께 갖는다.
      messages: []
    };
  }

  /** 저장된 데이터에 새 필드가 없을 수 있으므로 깊게 보정 */
  function migrate(raw) {
    const base = defaultState();
    const s = Object.assign(base, raw || {});

    s.user = Object.assign(base.user, s.user);
    s.char = Object.assign(base.char, s.char);
    s.char.images = Object.assign({ profile: "", full: "" }, s.char.images);
    s.memory = Object.assign(base.memory, s.memory);
    s.weather = Object.assign(base.weather, s.weather);
    if (!s.region) s.region = "KR";

    if (!Array.isArray(s.char.traits)) s.char.traits = [];
    if (!Array.isArray(s.messages))    s.messages = [];

    delete s.char.height;                                    // 더 이상 쓰지 않는 항목
    if (typeof s.ttsAuto !== "boolean") s.ttsAuto = false;

    // 이전 버전의 userFacts를 userMemory로 옮긴다
    if (!Array.isArray(s.memory.userMemory)) {
      s.memory.userMemory = Array.isArray(s.memory.userFacts) ? s.memory.userFacts : [];
    }
    delete s.memory.userFacts;
    if (!Array.isArray(s.memory.relationshipEvents)) s.memory.relationshipEvents = [];
    if (typeof s.memory.summary !== "string") s.memory.summary = "";
    if (typeof s.memory.summarizedUpTo !== "number" || s.memory.summarizedUpTo < 0) {
      s.memory.summarizedUpTo = 0;
    }
    if (s.memory.summarizedUpTo > s.messages.length) {
      s.memory.summarizedUpTo = s.messages.length;
    }
    if (s.mode !== "date") s.mode = "messenger";
    if (!s.currentEmotion) s.currentEmotion = "calm";

    return s;
  }

  /* ---------------- 저장 스케줄링 ---------------- */

  let depth = 0;        // update() 중첩 깊이
  let pending = false;  // 기록할 변경이 있는가
  let timer = null;
  let warnedQuota = false;

  function write() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(store.S));
    } catch (e) {
      console.warn("[state] 저장 실패", e);
      if (!warnedQuota && String(e).includes("Quota")) {
        warnedQuota = true;
        alert("저장 공간이 부족합니다. 설정에서 대화 기록을 정리해 주세요.");
      }
    }
  }

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!pending) return;
    pending = false;
    write();
  }

  function schedule() {
    pending = true;
    if (depth > 0 || timer) return;   // 묶음 처리 중이거나 이미 예약됨
    timer = setTimeout(flush, 0);
  }

  const store = {
    S: null,
    defaultState,

    load() {
      try {
        let raw = localStorage.getItem(LS_KEY);
        if (!raw) {
          for (const k of LEGACY_KEYS) {          // 이전 버전 데이터 이어받기
            raw = localStorage.getItem(k);
            if (raw) break;
          }
        }
        store.S = migrate(raw ? JSON.parse(raw) : null);
      } catch (e) {
        console.warn("[state] 불러오기 실패, 기본값 사용", e);
        store.S = defaultState();
      }
      return store.S;
    },

    /**
     * 저장 예약. 같은 실행 흐름에서 여러 번 불러도 실제 기록은 한 번이다.
     * 기존 코드가 st.save()를 여러 번 부르던 것을 그대로 두어도 안전하다.
     */
    save: schedule,

    /** 예약된 저장을 즉시 기록 (종료 직전 등) */
    flush,

    /**
     * 여러 변경을 한 묶음으로 처리하고 끝에서 한 번만 저장한다.
     * @param {(S:object)=>any} fn
     */
    update(fn) {
      depth++;
      try {
        return fn(store.S);
      } finally {
        depth--;
        schedule();
      }
    },

    reset() {
      try {
        localStorage.removeItem(LS_KEY);
        LEGACY_KEYS.forEach(k => localStorage.removeItem(k));
      } catch (e) { /* noop */ }
      pending = false;
      if (timer) { clearTimeout(timer); timer = null; }
      store.S = defaultState();
      return store.S;
    },

    /** 온보딩 완료 여부 */
    isReady() {
      return Boolean(store.S && store.S.apiKey && store.S.char.name);
    }
  };

  store.load();
  App.state = store;

  // 창이 닫히거나 숨겨질 때 예약된 저장을 확실히 기록
  window.addEventListener("pagehide", flush);
  window.addEventListener("beforeunload", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });

})(window.App);
