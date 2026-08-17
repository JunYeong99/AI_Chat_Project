/* ==========================================================================
   main.js — 부팅 + 전역 이벤트 연결
   모든 모듈이 로드된 뒤 마지막에 실행된다
   ========================================================================== */
(function (App) {
  "use strict";

  const st = App.state;
  const $  = App.utils.$;

  function bindChatEvents() {
    // 전송 중에는 같은 버튼이 "중단"으로 동작한다
    $("send").onclick = App.chat.onSendClick;

    // 🔇 / 🔊 — AI 응답이 도착하면 자동으로 읽어 줄지
    $("btnTts").onclick = App.ui.toggleTtsAuto;

    const input = $("input");
    input.addEventListener("input", App.chat.autoGrow);
    input.addEventListener("keydown", e => {
      // Enter 전송 / Shift+Enter 줄바꿈. 한글 조합 중(isComposing)에는 무시.
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        if (!App.chat.streaming) App.chat.send();   // 전송 중 중복 전송 방지
      }
    });
  }

  /** 📷 버튼 — 무엇을 보낼지 고르는 작은 메뉴 */
  function bindPhotoMenu() {
    const btn  = $("btnPhoto");
    const menu = $("photoMenu");

    function close() {
      menu.hidden = true;
      btn.setAttribute("aria-expanded", "false");
    }

    function open() {
      // "지금 이 장소"는 만나는 중일 때만 의미가 있다
      $("photoPlace").hidden = st.S.mode !== "date";
      menu.hidden = false;
      btn.setAttribute("aria-expanded", "true");
    }

    btn.onclick = e => {
      e.stopPropagation();
      if (menu.hidden) open(); else close();
    };

    menu.onclick = e => {
      const item = e.target.closest("[data-photo]");
      if (!item) return;
      close();
      App.chat.sendPhoto(item.dataset.photo);
    };

    document.addEventListener("click", e => {
      if (!menu.hidden && !menu.contains(e.target) && e.target !== btn) close();
    });
    document.addEventListener("keydown", e => {
      if (e.key === "Escape") { close(); App.tts.stop(); }
    });
  }

  async function boot() {
    bindChatEvents();
    bindPhotoMenu();
    App.tts.init();
    App.onboarding.bind();
    App.settings.bind();
    App.date.bind();

    // 이미지 저장소 준비 (키 목록 로드 + 이전 버전 이미지 이전)
    await App.gallery.init();

    // 기온은 대화 맥락에만 쓰이므로 화면을 막지 않고 뒤에서 받아 온다
    App.weather.refresh();

    App.ui.renderAll();

    if (st.isReady()) {
      $("scOnboard").hidden = true;
      App.chat.setInputEnabled(true);
    } else {
      App.chat.setInputEnabled(false);
      App.onboarding.start();
    }
  }

  boot();

})(window.App);
