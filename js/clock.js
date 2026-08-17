/* ==========================================================================
   clock.js — 앱 내부 시계
   실제 시각을 그대로 쓰지 않고 앱이 자체 시간을 굴린다.
   첫 실행 시각을 출발점으로 잡고, 한 턴이 끝날 때마다 시간을 흘려보낸다.
   흘려보낼 양은 모델이 메타 태그(wait:)로 정하고, 없으면 모드별 기본값을 쓴다.
   ========================================================================== */
(function (App) {
  "use strict";

  const st  = App.state;
  const cfg = App.config.TIME;

  /** 시계가 없으면 지금 시각으로 초기화 */
  function ensure() {
    const S = st.S;
    if (!S.clock || !S.clock.now) {
      const t = Date.now();
      S.clock = { start: t, now: t };
    }
    return S.clock;
  }

  /** 자정 기준 날짜 차이 */
  function dayDiff(from, to) {
    const a = new Date(from); a.setHours(0, 0, 0, 0);
    const b = new Date(to);   b.setHours(0, 0, 0, 0);
    return Math.round((b - a) / 86400000);
  }

  App.clock = {
    /** 앱 내 현재 시각 (ms) */
    now() { return ensure().now; },

    /** 시계 출발점 (ms) */
    origin() { return ensure().start; },

    /** 시각을 직접 맞춘다 */
    set(ms) {
      ensure();
      st.S.clock.now = ms;
      if (ms < st.S.clock.start) st.S.clock.start = ms;
    },

    /** 실제 현재 시각으로 되돌린다 (시계는 유지, 지금으로 점프) */
    syncToReal() { App.clock.set(Date.now()); },

    /** 시간을 흘려보낸다 (음수 무시, 상한 적용) */
    advance(ms) {
      ensure();
      const capped = Math.max(0, Math.min(Number(ms) || 0, cfg.MAX_ADVANCE_MIN * 60000));
      st.S.clock.now += capped;
      return capped;
    },

    /**
     * "30m" "2h" "1d" "90분" "0" → 밀리초. 해석 못 하면 null.
     */
    parseDuration(text) {
      if (text == null) return null;
      const s = String(text).trim().toLowerCase();
      if (!s) return null;

      const m = s.match(/^(\d+(?:\.\d+)?)\s*(m|min|mins|분|h|hr|hrs|시간|d|day|days|일)?$/);
      if (!m) return null;

      const n = parseFloat(m[1]);
      if (!isFinite(n) || n < 0) return null;

      const unit = m[2] || "m";
      const minutes =
        /^(h|hr|hrs|시간)$/.test(unit)      ? n * 60 :
        /^(d|day|days|일)$/.test(unit)      ? n * 1440 :
                                              n;
      return Math.round(minutes * 60000);
    },

    /** 모델이 지정하지 않았을 때 한 턴에 흘려보낼 시간 */
    defaultStep() {
      const min = st.S.mode === "date" ? cfg.DEFAULT_DATE_MIN : cfg.DEFAULT_MESSENGER_MIN;
      return min * 60000;
    },

    /** 답변이 오기까지의 짧은 간격 */
    replyGap() { return cfg.REPLY_GAP_MIN * 60000; },

    /** 시작일로부터 며칠째인가 (첫날 = 1) */
    dayIndex() {
      const c = ensure();
      return dayDiff(c.start, c.now) + 1;
    },

    /** 헤더에 쓸 짧은 표기 — "3일차 · 오후 9:14" */
    label() {
      const c = ensure();
      return `${App.clock.dayIndex()}일차 · ${App.utils.time(c.now)}`;
    },

    /** 지금이 하루 중 어느 때인가 — 프롬프트에서 시간대에 맞는 말을 하도록 */
    partOfDay() {
      const h = new Date(ensure().now).getHours();
      if (h < 5)  return "새벽";
      if (h < 9)  return "이른 아침";
      if (h < 12) return "오전";
      if (h < 14) return "점심 무렵";
      if (h < 18) return "오후";
      if (h < 21) return "저녁";
      if (h < 24) return "밤";
      return "밤";
    },

    /** 계절 (날짜에서 계산) */
    season() {
      const m = new Date(ensure().now).getMonth() + 1;
      if (m <= 2 || m === 12) return "겨울";
      if (m <= 5) return "봄";
      if (m <= 8) return "여름";
      return "가을";
    },

    /** "2026년 8월 12일 (수)" */
    dateLabel() {
      return new Date(ensure().now).toLocaleDateString("ko-KR", {
        year: "numeric", month: "long", day: "numeric", weekday: "short"
      });
    },

    /** 설정에서 쓸 자세한 표기 */
    fullLabel() {
      const c = ensure();
      const d = new Date(c.now);
      const date = d.toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "short" });
      return `${date} ${App.utils.time(c.now)} (${App.clock.dayIndex()}일차)`;
    }
  };

})(window.App);
