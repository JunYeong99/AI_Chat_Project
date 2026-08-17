/* ==========================================================================
   date.js — 데이트 모드(직접 만나서 대화) 진입 / 종료

   상태 전이는 flow.js가 담당하고, 여기서는 그 결과에 따른 화면 처리만 한다.
   덕분에 만남 카드가 중복으로 생기거나 모드가 꼬이는 일이 없다.
   ========================================================================== */
(function (App) {
  "use strict";

  const st = App.state;
  const E  = App.flow.E;

  /**
   * 화면 전용 안내문을 대화 목록에 남긴다 (API로는 전송되지 않음).
   * modeAfter를 함께 저장해 두면, 나중에 "여기부터 다시"로 되돌렸을 때
   * 그 시점의 모드를 정확히 복원할 수 있다.
   */
  function pushScene(text, modeAfter, place) {
    st.update(s => {
      s.messages.push({
        role: "assistant", text, ts: App.clock.now(), kind: "scene",
        modeAfter: modeAfter || null,
        place: place || ""
      });
    });
  }

  /* ---------------- 전이에 대한 화면 처리 ---------------- */

  function onMeetOffered(p) {
    App.ui.addMeetCard(p.place);
    App.memory.addEvent("약속", `${p.place || "어딘가"}에서 만나기로 했다`);
  }

  /**
   * 데이트 시작 — 채팅 화면으로 바로 넘어가지 않고 "이동 중" 화면을 먼저 띄운다.
   * 장소 사진이 준비된 뒤에 대화로 넘어가므로, 사용자는 이동하는 흐름으로 받아들인다.
   */
  async function onDateStarted() {
    const S = st.S;
    const place = S.place;

    pushScene(`${place}에서 만났다`, "date", place);
    App.memory.addEvent("데이트", `${place}에서 직접 만났다`);

    App.ui.renderAll();                       // 뒤에서 미리 채팅 화면을 갱신해 둔다
    await App.travel.run(place);              // 이동 중 화면 (배경 준비될 때까지)

    App.chat.setInputEnabled(true);
    App.utils.$("input").focus();
    App.ui.requestEmotion(S.currentEmotion || "calm");
  }

  function onDateEnded(p) {
    pushScene(p.place ? `${p.place}에서 헤어졌다` : "헤어졌다", "messenger", "");
    App.ui.renderAll();
    App.chat.setInputEnabled(true);
  }

  /* ---------------- 공개 API ---------------- */

  App.date = {
    /** 약속 제안이 들어왔을 때 (이미 카드가 있거나 만나는 중이면 무시됨) */
    offer(place) {
      return App.flow.dispatch(E.MEET_OFFERED, { place: place || "" });
    },

    /** 데이트 모드 진입 */
    start(place) {
      return App.flow.dispatch(E.DATE_STARTED, { place: place || "" });
    },

    /** 메신저 모드로 복귀 */
    end() {
      return App.flow.dispatch(E.DATE_ENDED, {});
    },

    bind() {
      App.flow.on(E.MEET_OFFERED,   onMeetOffered);
      App.flow.on(E.MEET_CANCELLED, () => App.ui.removeMeetCard());
      App.flow.on(E.DATE_STARTED,   onDateStarted);
      App.flow.on(E.DATE_ENDED,     onDateEnded);

      App.utils.$("btnLeave").onclick = () => {
        if (confirm("오늘은 여기까지 할까요? 메신저로 돌아갑니다.")) App.date.end();
      };
    }
  };

})(window.App);
