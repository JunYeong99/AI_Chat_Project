/* ==========================================================================
   travel.js — "이동 중" 화면

   장소 사진을 대화 도중에 몰래 만들면 사용자는 그냥 멈춘 것처럼 느낀다.
   그래서 만나기로 한 뒤 채팅으로 바로 넘어가지 않고, 이동하는 화면을 먼저 보여 준다.
   장소 사진이 준비되면 그 배경을 적용하고 대화로 넘어간다.
   ========================================================================== */
(function (App) {
  "use strict";

  const $ = App.utils.$;

  const MIN_SHOW_MS = 1100;   // 너무 깜빡이지 않도록 최소한 이만큼은 보여 준다
  const ARRIVE_MS   = 500;    // "도착" 문구를 보여 주는 시간

  const wait = ms => new Promise(r => setTimeout(r, ms));

  App.travel = {
    /**
     * 이동 중 화면을 띄우고, 장소 배경이 준비되면 닫는다.
     * @param {string} place
     */
    async run(place) {
      const screen = $("scTravel");
      const msg    = $("travelMsg");

      const known = App.gallery.has(App.gallery.K.bg(place));
      const willMake = !known && App.image.available;

      $("travelPlace").textContent = place ? `${place}으로 가는 길` : "가는 길";
      msg.textContent = willMake
        ? "가는 길이에요. 풍경을 담는 중…"
        : "가는 길이에요…";

      screen.hidden = false;
      const startedAt = Date.now();

      try {
        // 배경을 준비한다 (없으면 여기서 만든다)
        await App.ui.requestBackground(place);
      } catch (e) {
        console.warn("[travel] 장소 사진을 준비하지 못했습니다.", e);
        msg.textContent = "장소 사진은 준비하지 못했지만, 그래도 만나러 가요.";
        await wait(900);
      }

      const rest = MIN_SHOW_MS - (Date.now() - startedAt);
      if (rest > 0) await wait(rest);

      msg.textContent = place ? `${place}에 도착했어요` : "도착했어요";
      await wait(ARRIVE_MS);

      screen.hidden = true;
    },

    /** 강제로 닫기 (초기화 등) */
    close() {
      const screen = $("scTravel");
      if (screen) screen.hidden = true;
    }
  };

})(window.App);
