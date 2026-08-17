/* ==========================================================================
   tts.js — 응답 읽어주기 (Web Speech API)
   브라우저에 내장된 speechSynthesis만 쓴다. 외부 음성 API는 쓰지 않는다.
   한국어 음성이 있으면 우선 고른다.
   ========================================================================== */
(function (App) {
  "use strict";

  const synth = window.speechSynthesis || null;

  let voice = null;
  let currentBtn = null;

  /** 읽어 줄 때 방해가 되는 표기 정리 */
  function clean(text) {
    return String(text || "")
      .replace(/\[\[[\s\S]*?\]\]/g, "")   // 혹시 남아 있는 메타 태그
      .replace(/\(([^)]{1,30})\)/g, "")   // (웃으며) 같은 짧은 지문
      .replace(/\s+/g, " ")
      .trim();
  }

  /** ko-KR 음성을 우선 고른다 */
  function pickVoice() {
    if (!synth) return null;
    const list = synth.getVoices();
    if (!list.length) return null;

    return list.find(v => v.lang === "ko-KR")
        || list.find(v => (v.lang || "").toLowerCase().startsWith("ko"))
        || list.find(v => v.default)
        || list[0];
  }

  function markButton(btn, speaking) {
    if (!btn) return;
    btn.classList.toggle("on", speaking);
    btn.textContent = speaking ? "■ 멈춤" : "🔊 읽기";
    btn.setAttribute("aria-label", speaking ? "읽기 멈춤" : "메시지 읽어주기");
  }

  function reset() {
    markButton(currentBtn, false);
    currentBtn = null;
  }

  App.tts = {
    /** 이 브라우저에서 쓸 수 있는가 */
    get available() { return Boolean(synth); },

    /** 지금 읽고 있는가 */
    get speaking() { return Boolean(synth && (synth.speaking || synth.pending)); },

    stop() {
      if (!synth) return;
      synth.cancel();
      reset();
    },

    /**
     * 읽기 시작. 읽고 있던 것이 있으면 먼저 멈춘다.
     * @param {string} text
     * @param {HTMLElement} [btn] 상태를 표시할 버튼 (자동 읽기에서는 없음)
     */
    speak(text, btn) {
      if (!synth) return;

      App.tts.stop();

      const body = clean(text);
      if (!body) return;

      if (!voice) voice = pickVoice();

      const u = new SpeechSynthesisUtterance(body);
      if (voice) u.voice = voice;
      u.lang = (voice && voice.lang) || "ko-KR";
      u.rate = 1;
      u.pitch = 1;
      u.onend = reset;
      u.onerror = reset;

      currentBtn = btn || null;
      markButton(currentBtn, true);
      synth.speak(u);
    },

    /**
     * 수동 「읽기」 버튼용 — 같은 버튼을 다시 누르면 멈춘다.
     * @param {string} text
     * @param {HTMLElement} [btn] 상태를 표시할 버튼
     */
    toggle(text, btn) {
      if (!synth) {
        alert("이 브라우저에서는 음성 읽기를 지원하지 않습니다.");
        return;
      }

      const wasThisOne = currentBtn === btn && App.tts.speaking;
      if (wasThisOne) { App.tts.stop(); return; }   // 같은 버튼을 다시 눌렀으면 멈추기만

      App.tts.speak(text, btn);
    },

    /** 음성 목록은 비동기로 채워지므로 준비되면 다시 고른다 */
    init() {
      if (!synth) return;
      voice = pickVoice();
      if (typeof synth.onvoiceschanged !== "undefined") {
        synth.onvoiceschanged = () => { voice = pickVoice(); };
      }
      // 페이지를 떠날 때 읽던 것을 멈춘다
      window.addEventListener("pagehide", () => synth.cancel());
    }
  };

})(window.App);
