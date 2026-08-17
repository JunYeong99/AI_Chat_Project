/* ==========================================================================
   flow.js — 앱 상태 전이 한 곳으로 모으기

   메신저/데이트/만남카드/설정 열림 같은 화면 상태가 여러 모듈에 흩어져
   있으면 중복 만남 카드, 모드 꼬임, 렌더 누락이 생긴다.
   상태를 바꾸는 일은 전부 여기 dispatch()를 거치게 하고,
   각 전이는 조건을 먼저 검사한 뒤 상태를 바꾸고 이벤트를 알린다.

   사용법
     App.flow.dispatch(App.flow.E.DATE_STARTED, { place: "한강 공원" });
     App.flow.on(App.flow.E.DATE_ENDED, payload => { ... });
   ========================================================================== */
(function (App) {
  "use strict";

  const st = App.state;

  /* ---------------- 이벤트 종류 ---------------- */

  const E = {
    MEET_OFFERED:     "MEET_OFFERED",
    MEET_CANCELLED:   "MEET_CANCELLED",
    DATE_STARTED:     "DATE_STARTED",
    DATE_ENDED:       "DATE_ENDED",
    SETTINGS_OPENED:  "SETTINGS_OPENED",
    SETTINGS_CLOSED:  "SETTINGS_CLOSED",
    ONBOARDING_OPENED:"ONBOARDING_OPENED",
    ONBOARDING_CLOSED:"ONBOARDING_CLOSED",
    BUSY_CHANGED:     "BUSY_CHANGED"    // 스트리밍/이미지 생성 등 진행 중 여부
  };

  /* ---------------- 화면 전용 상태 (저장하지 않음) ---------------- */

  const view = {
    settingsOpen: false,
    onboardingOpen: false,
    busy: { chat: false, image: false }
  };

  /* ---------------- 아주 작은 이벤트 버스 ---------------- */

  const listeners = new Map();

  function on(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
    return () => off(type, fn);
  }

  function off(type, fn) {
    const set = listeners.get(type);
    if (set) set.delete(fn);
  }

  function emit(type, payload) {
    const set = listeners.get(type);
    if (!set) return;
    for (const fn of Array.from(set)) {
      try { fn(payload, type); }
      catch (e) { console.warn(`[flow] ${type} 처리 중 오류`, e); }
    }
  }

  /* ---------------- 전이 규칙 ----------------
     각 항목은 { guard, apply, persist } 형태.
     guard가 false를 돌려주면 아무 일도 일어나지 않는다 (중복 방지).
     apply는 상태만 바꾸고, 화면 갱신은 이벤트를 받은 쪽이 한다.
     persist는 저장(localStorage)이 필요한 전이인지. 설정 열림·진행 중 표시처럼
     화면 전용 상태만 바꾸는 전이는 false로 두어 불필요한 기록을 만들지 않는다.
     ------------------------------------------------------------ */

  const transitions = {
    [E.MEET_OFFERED]: {
      persist: true,
      // 이미 만나는 중이거나 같은 카드가 떠 있으면 무시
      guard: p => st.S.mode === "messenger" &&
                  !(st.S.pendingMeet && st.S.pendingMeet.place === (p.place || "")),
      apply: p => { st.S.pendingMeet = { place: p.place || "" }; }
    },

    [E.MEET_CANCELLED]: {
      persist: true,
      guard: () => Boolean(st.S.pendingMeet),
      apply: () => { st.S.pendingMeet = null; }
    },

    [E.DATE_STARTED]: {
      persist: true,
      guard: () => st.S.mode !== "date",
      apply: p => {
        const S = st.S;
        S.place = p.place || (S.pendingMeet && S.pendingMeet.place) || "약속 장소";
        S.pendingMeet = null;
        S.mode = "date";
      }
    },

    [E.DATE_ENDED]: {
      persist: true,
      guard: () => st.S.mode === "date",
      apply: p => {
        const S = st.S;
        p.place = S.place;          // 이벤트를 받는 쪽이 어디서 헤어졌는지 알 수 있게
        S.mode = "messenger";
        S.place = "";
      }
    },

    [E.SETTINGS_OPENED]: {
      guard: () => !view.settingsOpen,
      apply: () => { view.settingsOpen = true; }
    },

    [E.SETTINGS_CLOSED]: {
      guard: () => view.settingsOpen,
      apply: () => { view.settingsOpen = false; }
    },

    [E.ONBOARDING_OPENED]: {
      guard: () => !view.onboardingOpen,
      apply: () => { view.onboardingOpen = true; }
    },

    [E.ONBOARDING_CLOSED]: {
      guard: () => view.onboardingOpen,
      apply: () => { view.onboardingOpen = false; }
    },

    [E.BUSY_CHANGED]: {
      guard: p => view.busy[p.kind] !== p.value,
      apply: p => { view.busy[p.kind] = p.value; }
    }
  };

  /* ---------------- 공개 API ---------------- */

  App.flow = {
    E, on, off,

    /** 화면 전용 상태 읽기 */
    get view() { return view; },

    /** 무언가 진행 중인가 (전송 중이거나 이미지 생성 중) */
    get busy() { return view.busy.chat || view.busy.image; },

    /**
     * 상태 전이를 시도한다.
     * @returns {boolean} 실제로 전이가 일어났는지 (조건에 걸리면 false)
     */
    dispatch(type, payload) {
      const t = transitions[type];
      if (!t) { console.warn(`[flow] 알 수 없는 이벤트: ${type}`); return false; }

      const p = payload || {};
      if (t.guard && !t.guard(p)) return false;

      // 저장이 필요한 전이만 st.update()를 거친다 (묶음 처리 + 저장 한 번).
      // 화면 전용 상태는 저장할 것이 없으므로 그냥 바꾼다.
      if (t.persist) st.update(() => t.apply(p));
      else t.apply(p);

      emit(type, p);
      return true;
    },

    /** 진행 중 표시 (kind: "chat" | "image") */
    setBusy(kind, value) {
      return App.flow.dispatch(E.BUSY_CHANGED, { kind, value: Boolean(value) });
    }
  };

})(window.App);
