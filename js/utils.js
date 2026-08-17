/* ==========================================================================
   utils.js — 공통 헬퍼
   ========================================================================== */
(function (App) {
  "use strict";

  const cfg = App.config;

  App.utils = {
    /** id로 엘리먼트 조회 */
    $(id) { return document.getElementById(id); },

    /** 값을 [lo, hi] 범위로 자르기 */
    clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); },

    /** HTML 속성/본문에 넣기 전 이스케이프 */
    esc(s) {
      return String(s == null ? "" : s)
        .replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
    },

    /** 타임스탬프 → "오후 3:24" */
    time(ts) {
      return new Date(ts).toLocaleTimeString("ko-KR", { hour:"2-digit", minute:"2-digit" });
    },

    /** 호감도 수치 → 관계 단계 객체 */
    stageOf(affection) {
      return cfg.STAGES.reduce((acc, s) => (affection >= s.min ? s : acc), cfg.STAGES[0]);
    },

    /**
     * 모델이 보내온 자유로운 감정 단어 → 미리 정의된 감정 버킷
     * 이미지 생성이 무한히 늘어나지 않도록 6종으로 묶는다.
     */
    emotionOf(word) {
      const w = String(word || "");
      const fallback = cfg.EMOTIONS[cfg.EMOTIONS.length - 1];   // calm
      if (!w) return fallback;

      for (const e of cfg.EMOTIONS) {
        if (e.match.some(m => w.includes(m))) return e;
      }
      return fallback;
    },

    /** 감정 key → 정의 객체 */
    emotionByKey(key) {
      return cfg.EMOTIONS.find(e => e.key === key) || cfg.EMOTIONS[cfg.EMOTIONS.length - 1];
    },

    /** 장소 이름을 저장소 키로 쓸 수 있게 정규화 */
    slug(text) {
      return String(text || "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 40);
    },

    /** 객체 깊은 복사 */
    clone(o) { return JSON.parse(JSON.stringify(o)); },

    /**
     * HTTP 상태 코드 → 사용자가 이해할 수 있는 한국어 설명.
     * 키 값 자체는 절대 넣지 않는다.
     */
    describeHttp(status, service) {
      const s = service || "서버";
      switch (status) {
        case 400: return `${s}가 요청을 이해하지 못했습니다.`;
        case 401: return "키가 올바르지 않습니다. 다시 확인해 주세요.";
        case 403: return `이 키로는 접근 권한이 없습니다. ${s} 콘솔에서 결제 수단이나 조직 인증 상태를 확인해 주세요.`;
        case 404: return `${s} 주소를 찾을 수 없습니다.`;
        case 429: return "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.";
        default:
          if (status >= 500) return `${s}에 일시적인 문제가 있습니다. 잠시 후 다시 시도해 주세요.`;
          return `${s} 오류 (${status})`;
      }
    },

    /** fetch가 던진 예외 → 사용자 안내 문구 */
    describeNetworkError(err) {
      if (err && err.name === "AbortError") return "요청이 취소되었습니다.";
      return "네트워크에 연결하지 못했습니다. 인터넷 연결 상태와 브라우저의 요청 차단(CORS) 여부를 확인해 주세요.";
    },

    /**
     * 파일 이름으로 쓸 수 있게 정리한다.
     * 빈 값이나 금지 문자가 들어와도 저장이 실패하지 않도록.
     */
    safeFilename(name, fallback) {
      const cleaned = String(name || "")
        .split("").filter(ch => ch.charCodeAt(0) > 31).join("")  // 제어 문자 제거
        .replace(/[\\/:*?"<>|]/g, "")                            // 파일 시스템 금지 문자
        .replace(/\s+/g, " ")                                    // 연속 공백 정리
        .replace(/^[.\s]+|[.\s]+$/g, "")                         // 앞뒤 점·공백
        .slice(0, 60);
      return cleaned || fallback || "untitled";
    },

    /** 10초 단위로 반올림 (예상 시간을 너무 정밀하게 보여 주지 않기 위해) */
    round10(sec) {
      return Math.max(10, Math.round(Number(sec) / 10) * 10);
    },

    /** 초 → "1분 30초" / "45초" */
    duration(sec) {
      const s = Math.max(0, Math.round(sec));
      if (s < 60) return `${s}초`;
      const m = Math.floor(s / 60);
      const r = s % 60;
      return r ? `${m}분 ${r}초` : `${m}분`;
    },

    /** 배열에서 겹치지 않게 n개 뽑기 */
    sample(arr, n) {
      const pool = arr.slice();
      const out = [];
      while (out.length < n && pool.length) {
        out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      }
      return out;
    },

    /** YYYYMMDD */
    stamp(ts) {
      const d = new Date(ts || Date.now());
      const p = n => String(n).padStart(2, "0");
      return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
    },

    /** Blob → data URL (IndexedDB를 못 쓸 때 localStorage에 넣기 위해) */
    blobToDataUrl(blob) {
      return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload  = () => resolve(r.result);
        r.onerror = () => reject(r.error || new Error("이미지를 읽지 못했습니다."));
        r.readAsDataURL(blob);
      });
    },

    /** canvas → Blob (toBlob의 콜백을 Promise로) */
    canvasToBlob(canvas, mime, quality) {
      return new Promise((resolve, reject) => {
        canvas.toBlob(
          b => b ? resolve(b) : reject(new Error("이미지 변환에 실패했습니다.")),
          mime, quality
        );
      });
    },

    /** data URL → Blob (이미지 편집 API 업로드용) */
    dataUrlToBlob(dataUrl) {
      const [head, body] = String(dataUrl).split(",");
      const mime = (head.match(/:(.*?);/) || [])[1] || "image/png";
      const bin = atob(body);
      const buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      return new Blob([buf], { type: mime });
    }
  };

})(window.App);
