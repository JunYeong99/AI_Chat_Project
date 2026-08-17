/* ==========================================================================
   chat.js — 메시지 전송 흐름
   입력 → 상태 반영 → 스트리밍 수신 → 호감도(비공개)·시간·표정 갱신 → 만남/작별

   · 전송 중에는 보내기 버튼이 "중단"으로 바뀌고, 다시 전송되지 않는다.
   · API 오류가 나면 오류 카드에 "다시 시도" 버튼이 붙는다.
     사용자 메시지는 이미 기록에 들어가 있으므로, 재시도는 같은 기록으로
     API만 다시 부른다 (중복 저장이 생기지 않는다).
   · 상태 변경은 st.update()로 묶어 저장이 한 번만 일어나게 한다.
   ========================================================================== */
(function (App) {
  "use strict";

  const cfg = App.config;
  const st  = App.state;
  const U   = App.utils;
  const $   = U.$;

  let streaming = false;

  /* ---------------- 입력창 / 버튼 상태 ---------------- */

  /** 전송 중이면 입력을 막고 버튼을 "중단"으로 바꾼다 */
  function setSending(on) {
    streaming = on;

    const send  = $("send");
    const input = $("input");

    input.disabled = on;
    send.classList.toggle("stop", on);
    send.textContent = on ? "■" : "➤";
    send.setAttribute("aria-label", on ? "응답 중단" : "메시지 보내기");
    send.title = on ? "응답 중단" : "메시지 보내기";
    send.disabled = on ? false : !input.value.trim();   // 중단은 항상 누를 수 있어야 한다
    $("btnPhoto").disabled = on;
  }

  function setInputEnabled(on) {
    if (streaming) return;          // 전송 중에는 건드리지 않는다
    const input = $("input");
    input.disabled = !on;
    $("send").disabled = !on || !input.value.trim();
    $("btnPhoto").disabled = !on;
  }

  function autoGrow() {
    const t = $("input");
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, 110) + "px";
    if (!streaming) $("send").disabled = !t.value.trim();
  }

  function noticeForStopReason(reason) {
    if (reason === "max_tokens") return "응답이 길어서 잘렸습니다. 다시 물어봐 주세요.";
    if (reason === "refusal")    return "이 요청은 안전 정책상 응답할 수 없었습니다. 다른 이야기를 해볼까요?";
    return null;
  }

  /** 모델이 알려준 행동(만남 성사 / 작별) — 조건 검사는 flow가 한다 */
  function handleAction(action, place) {
    if (action === "meet")  App.date.offer(place);
    else if (action === "leave") App.date.end();
  }

  /* ---------------- 한 턴 처리 ---------------- */

  /**
   * 지금 기록된 대화로 응답을 받아 화면과 상태에 반영한다.
   * 사용자 메시지를 넣는 일은 하지 않으므로, 재시도할 때 그대로 다시 부를 수 있다.
   */
  async function runTurn() {
    setSending(true);
    App.flow.setBusy("chat", true);

    const typing = App.ui.showTyping();
    let bubble = null;
    let ok = false;
    let committed = false;   // 응답이 messages에 저장되었는가 (오류 시 말풍선 제거 판단)

    try {
      const { full, stopReason } = await App.api.send(partial => {
        const visible = App.affection.visible(partial);
        if (!visible) return;
        if (!bubble) {
          typing.remove();
          bubble = App.ui.addMessage("assistant", "");
        }
        bubble.textContent = visible;
        App.ui.scroll();
      });

      typing.remove();

      // 메타 태그 분리 후 확정 — 상태 변경을 한 묶음으로
      const meta = App.affection.parse(full);
      const finalText = meta.text || "…";

      const repliedAt = st.update(s => {
        // 답장은 내 메시지보다 살짝 뒤에 도착한 것으로 본다
        App.clock.advance(App.clock.replyGap());
        const at = App.clock.now();

        s.messages.push({ role: "assistant", text: finalText, ts: at });
        App.affection.apply(meta.emotion, meta.delta);   // 호감도는 조용히 반영

        // 다음 턴까지 흘려보낼 시간 — 모델이 정했으면 그것, 아니면 모드별 기본값
        const waitMs = App.clock.parseDuration(meta.wait);
        App.clock.advance(waitMs == null ? App.clock.defaultStep() : waitMs);

        return at;
      });
      committed = true;

      const aiIndex = st.S.messages.length - 1;
      if (bubble) {
        bubble.textContent = finalText;
        const wrap = bubble.parentElement;
        wrap.dataset.index = aiIndex;                 // 되돌리기 기준점
        const timeEl = wrap.querySelector(".time");
        if (timeEl) timeEl.textContent = U.time(repliedAt);
      } else {
        App.ui.addMessage("assistant", finalText, repliedAt, aiIndex);
      }

      App.ui.renderTail();            // 「다시 생성」 줄 갱신
      App.ui.renderHeader();          // 감정 문구 + 시계
      App.ui.requestEmotion(U.emotionOf(meta.emotion).key);

      handleAction(meta.action, meta.place);

      const notice = noticeForStopReason(stopReason);
      if (notice) App.ui.addError(notice);

      ok = true;

      // 자동 읽기 — 정상 완료된 응답만, 켜져 있을 때만 읽는다
      if (st.S.ttsAuto && App.tts.available && finalText.trim()) {
        App.tts.speak(finalText);       // speak()가 읽던 것을 먼저 멈춘다
      }

    } catch (err) {
      typing.remove();

      // 스트리밍 중 만든 임시 말풍선은 상태에 없으므로 화면에서도 지운다.
      // 이미 저장까지 끝난 응답(committed)은 건드리지 않는다.
      if (bubble && !committed) {
        const msg = bubble.closest(".msg");
        if (msg) msg.remove();
      }

      if (err.name === "AbortError") {
        App.ui.addError("응답을 중단했습니다.");
      } else {
        // 마지막 사용자 메시지는 그대로 남아 있으므로 같은 내용으로 다시 부를 수 있다
        App.ui.addError(
          `${err.message}\n\nAPI 키와 네트워크를 확인해 주세요. (설정 ⚙️)`,
          { retry: true }
        );
      }
    } finally {
      setSending(false);
      App.flow.setBusy("chat", false);
      $("input").focus();
    }

    // 대화가 길어졌으면 오래된 부분을 요약해 둔다 (실패해도 무시)
    if (ok && cfg.MEMORY.ENABLED) App.memory.maybeSummarize();
    return ok;
  }

  /* ---------------- 공개 동작 ---------------- */

  async function send() {
    const input = $("input");
    const text = input.value.trim();
    if (!text || streaming) return;

    input.value = "";
    autoGrow();

    const sentAt = App.clock.now();
    st.update(s => { s.messages.push({ role: "user", text, ts: sentAt }); });
    App.ui.addMessage("user", text, sentAt, st.S.messages.length - 1);

    await runTurn();
  }

  /** 마지막 사용자 메시지를 그대로 다시 보낸다 (기록은 추가되지 않음) */
  async function retry() {
    if (streaming) return;

    const last = st.S.messages.filter(m => !m.kind).pop();
    if (!last || last.role !== "user") {
      App.ui.addError("다시 보낼 메시지가 없습니다.");
      return;
    }
    await runTurn();
  }

  /** 화면 전용 카드를 건너뛰고 실제 대화의 마지막 인덱스를 찾는다 */
  function lastRealIndex(from) {
    let i = (from == null ? st.S.messages.length : from) - 1;
    while (i >= 0 && st.S.messages[i].kind) i--;
    return i;
  }

  /**
   * 마지막 assistant 응답을 지우고 같은 질문으로 다시 받는다.
   * 지운 만큼 앱 내 시계도 되돌려 시간이 이중으로 흐르지 않게 한다.
   */
  async function regenerate() {
    if (streaming) return;

    const S = st.S;
    const ai = lastRealIndex();
    if (ai < 0 || S.messages[ai].role !== "assistant") {
      App.ui.addError("다시 생성할 응답이 없습니다.");
      return;
    }

    const ui = lastRealIndex(ai);
    if (ui < 0 || S.messages[ui].role !== "user") {
      App.ui.addError("직전에 보낸 메시지가 없어 다시 생성할 수 없습니다.");
      return;
    }

    const userTs = S.messages[ui].ts;
    st.update(s => { s.messages.splice(ai); });   // 응답과 그 뒤 카드들 제거
    App.clock.set(userTs);
    App.memory.clampTo(st.S.messages.length);
    st.flush();

    App.ui.renderAll();
    await runTurn();
  }

  /**
   * 고른 메시지 이후를 모두 지우고 그 시점부터 다시 이어간다.
   * 장면 안내에 기록해 둔 modeAfter로 그때의 모드(메신저/데이트)를 복원한다.
   * 캐릭터·사진·설정은 건드리지 않는다.
   */
  function rewind(index) {
    if (streaming) { App.ui.addError("응답을 받는 중에는 되돌릴 수 없습니다."); return; }

    const S = st.S;
    if (index < 0 || index >= S.messages.length) return;

    const removed = S.messages.length - index - 1;
    if (removed <= 0) return;
    if (!confirm(`이 메시지 이후 ${removed}개를 지우고 여기서부터 다시 이어갈까요?\n(캐릭터와 사진은 그대로 남습니다)`)) return;

    const ts = S.messages[index].ts;

    st.update(s => {
      s.messages.splice(index + 1);

      // 남은 장면 안내를 훑어 그 시점의 모드를 복원
      let mode = "messenger", place = "";
      for (const m of s.messages) {
        if (m.kind === "scene" && m.modeAfter) { mode = m.modeAfter; place = m.place || ""; }
      }
      s.mode = mode;
      s.place = place;
      s.pendingMeet = null;
    });

    App.clock.set(ts);
    App.memory.clampTo(st.S.messages.length);
    st.flush();

    App.tts.stop();
    App.ui.invalidateImages();
    App.ui.renderAll();
  }

  /** 스트리밍 중단 */
  function stop() {
    if (streaming) App.api.abort();
  }

  /** 보내기 버튼 클릭 — 전송 중이면 중단으로 동작한다 */
  function onSendClick() {
    if (streaming) stop();
    else send();
  }

  /* ---------------- 사진 보내기 ---------------- */

  /**
   * 캐릭터/장소 사진을 대화 카드로 남긴다. 없으면 만들지 물어본다.
   * @param {"profile"|"full"|"place"} what
   */
  async function sendPhoto(what) {
    if (streaming) return;

    const S = st.S;
    const G = App.gallery;
    const emoKey = S.currentEmotion || "calm";

    // 무엇을 보낼지 → 저장소 키와 설명
    let key, caption;
    if (what === "place") {
      if (S.mode !== "date" || !S.place) { App.ui.addError("지금은 보낼 장소가 없습니다."); return; }
      key = G.K.bg(S.place);
      caption = `${S.place}에서`;
    } else if (what === "full") {
      key = (emoKey !== "calm" && G.has(G.K.emo(emoKey))) ? G.K.emo(emoKey) : G.K.full;
      caption = "지금 내 모습";
    } else {
      key = G.K.profile;
      caption = "프로필 사진";
    }

    // 없으면 만들지 물어본다 (비용이 드는 작업이므로 반드시 확인)
    if (!G.has(key)) {
      if (!App.image.available) {
        App.ui.addError("사진을 만들려면 설정 ⚙️ 에서 OPENAI API 키를 넣어 주세요.\n지금은 이모지로만 대화할 수 있어요.");
        return;
      }
      if (!confirm("아직 만들어 둔 사진이 없습니다.\n지금 만들까요? 생성 비용이 들고 10~20초쯤 걸립니다.")) return;

      App.flow.setBusy("image", true);
      const waiting = App.ui.addScene(
        what === "place" ? "장소 사진 찾는 중…" : "프로필 사진 찾는 중…"
      );
      try {
        if (what === "place") await G.ensureBackground(S.place);
        else                  await G.makeCharacter(() => {});   // 프로필·전신 2장 (표정은 필요할 때 따로)
        st.flush();
        App.ui.invalidateImages();
      } catch (e) {
        if (waiting) waiting.remove();
        App.ui.addError(e.message);
        return;
      } finally {
        App.flow.setBusy("image", false);
        if (waiting) waiting.remove();
      }
    }

    if (!G.has(key)) { App.ui.addError("사진을 준비하지 못했습니다."); return; }

    const at = App.clock.now();
    st.update(s => {
      s.messages.push({ role: "assistant", kind: "photo", photoKey: key, text: caption, ts: at });
    });
    st.flush();
    App.ui.addPhotoCard(key, caption);
  }

  App.chat = {
    send,
    retry,
    regenerate,
    rewind,
    sendPhoto,
    stop,
    onSendClick,
    setInputEnabled,
    autoGrow,
    get streaming() { return streaming; }
  };

})(window.App);
