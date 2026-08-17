/* ==========================================================================
   ui.js — 화면 렌더링

   메신저 모드와 데이트 모드는 #app 의 클래스만 바꿔 같은 DOM을 재사용한다.
   호감도 수치는 어디에도 표시하지 않는다.

   성능
     · 대화 추가는 append, 전체 렌더는 DocumentFragment로 한 번에 붙인다.
     · 오래된 대화는 최근 RENDER_LIMIT개만 그린다.
     · 아바타/무대 이미지는 지금 표시 중인 URL을 기억해 두고, 같으면 건드리지 않는다.
   ========================================================================== */
(function (App) {
  "use strict";

  const cfg = App.config;
  const st  = App.state;
  const U   = App.utils;
  const $   = U.$;

  let log = null;
  function logEl() { return log || (log = $("log")); }

  // 지금 화면에 붙어 있는 것 — 불필요한 DOM 갱신을 건너뛰기 위한 기억
  const painted = { avatar: null, stageChar: null, stageBg: null, mode: null };

  function scroll() {
    requestAnimationFrame(() => { const l = logEl(); l.scrollTop = l.scrollHeight; });
  }

  /* ---------------- 엘리먼트 만들기 ---------------- */

  /** 말풍선 아래에 붙는 작은 동작 버튼 */
  function actionBtn(label, onClick, aria) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "msg-act";
    b.textContent = label;
    if (aria) b.setAttribute("aria-label", aria);
    b.onclick = e => { e.stopPropagation(); onClick(b); };
    return b;
  }

  /**
   * 대화 말풍선.
   * 말풍선을 누르면 아래에 「읽기」·「여기부터 다시」 버튼이 펼쳐진다.
   */
  function messageEl(role, text, ts, index) {
    const wrap = document.createElement("div");
    wrap.className = "msg " + (role === "user" ? "me" : "her");
    if (index != null) wrap.dataset.index = index;

    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = text;
    bubble.tabIndex = 0;
    bubble.onclick = () => wrap.classList.toggle("open");
    bubble.onkeydown = e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); wrap.classList.toggle("open"); }
    };

    const actions = document.createElement("div");
    actions.className = "msg-actions";

    if (role === "assistant" && App.tts.available) {
      // 스트리밍으로 나중에 채워지는 말풍선이 있으므로, 만들 때의 text가 아니라
      // 누르는 시점의 내용을 읽는다.
      actions.appendChild(actionBtn("🔊 읽기",
        btn => App.tts.toggle(bubble.textContent, btn), "메시지 읽어주기"));
    }
    actions.appendChild(actionBtn("↩︎ 여기부터 다시", () => {
      const i = parseInt(wrap.dataset.index, 10);
      if (!isNaN(i)) App.chat.rewind(i);
    }, "이 메시지 이후를 지우고 여기서부터 다시 이어가기"));

    const time = document.createElement("div");
    time.className = "time";
    time.textContent = U.time(ts || App.clock.now());

    wrap.append(bubble, actions, time);
    return wrap;
  }

  function sceneEl(text, index) {
    const el = document.createElement("div");
    el.className = "day";
    el.textContent = text;
    if (index != null) el.dataset.index = index;
    return el;
  }

  /** 사진 카드 — 이미지는 저장소에서 비동기로 채운다 */
  function photoEl(key, caption, index) {
    const card = document.createElement("div");
    card.className = "msg her photo-msg";
    if (index != null) card.dataset.index = index;

    const box = document.createElement("div");
    box.className = "photo-card";

    const img = document.createElement("img");
    img.alt = caption || "사진";
    box.appendChild(img);

    const cap = document.createElement("div");
    cap.className = "photo-cap";
    cap.textContent = caption || "";
    box.appendChild(cap);

    App.gallery.url(key).then(src => {
      if (src) img.src = src;
      else cap.textContent = "사진을 불러오지 못했습니다.";
    });

    card.appendChild(box);
    return card;
  }

  function meetCardEl(place) {
    const card = document.createElement("div");
    card.className = "meet-card";
    card.innerHTML = `
      <div class="meet-place">📍 ${U.esc(place || "약속 장소")}</div>
      <div class="meet-sub">약속이 잡혔어요</div>
      <button class="btn" type="button" data-action="start-date">만나러 가기</button>`;
    card.querySelector("button").onclick = () => App.date.start(place);
    return card;
  }

  /* ---------------- 헤더 아바타 ---------------- */

  /** 프로필 사진이 아직 없으면 이름 첫 글자를 대신 보여 준다 */
  async function paintAvatar() {
    const S = st.S;
    const img = $("hAvaImg");
    const ph  = $("hAvaInitial");
    const src = await App.gallery.url(App.gallery.K.profile);
    const initial = (S.char.name || "?").trim().charAt(0) || "?";

    const next = src || `initial:${initial}`;
    if (painted.avatar === next) return;      // 바뀐 게 없으면 그대로 둔다
    painted.avatar = next;

    if (src) {
      img.src = src;
      img.alt = `${S.char.name || "상대"} 프로필 사진`;
      img.style.display = "block";
      ph.style.display = "none";
    } else {
      img.removeAttribute("src");
      img.style.display = "none";
      ph.style.display = "grid";
      ph.textContent = initial;
    }
  }

  /* ---------------- 데이트 모드 무대 ---------------- */

  /** 캐시에 있는 것만으로 무대를 다시 그린다 (생성은 하지 않음) */
  async function paintStage() {
    const S = st.S;
    const isDate = S.mode === "date";
    const bgEl = $("stageBg");
    const imgEl = $("stageImg");

    if (!isDate) {
      if (painted.mode === "messenger") return;
      painted.mode = "messenger";
      painted.stageChar = painted.stageBg = null;
      bgEl.classList.remove("on");
      imgEl.style.display = "none";
      return;
    }
    painted.mode = "date";

    // 배경
    const bg = await App.gallery.url(App.gallery.K.bg(S.place));
    if (painted.stageBg !== bg) {
      painted.stageBg = bg;
      if (bg) {
        bgEl.style.backgroundImage = `url("${bg}")`;
        bgEl.classList.add("on");
      } else {
        bgEl.classList.remove("on");
        bgEl.style.backgroundImage = "";
      }
    }

    // 인물 — 미리 만들어 둔 표정 중에서 고른다 (없으면 기본 전신)
    const emoKey = S.currentEmotion || "calm";
    const src = await App.gallery.expressionUrl(emoKey);

    const next = src || "none";
    if (painted.stageChar === next) return;
    painted.stageChar = next;

    if (src) {
      imgEl.style.opacity = "0";
      imgEl.onload = () => { imgEl.style.opacity = "1"; };
      imgEl.src = src;
      imgEl.alt = `${S.char.name || "상대"}`;
      imgEl.style.display = "block";
    } else {
      // 사진이 아직 없으면 배경만 보여 준다
      imgEl.removeAttribute("src");
      imgEl.style.display = "none";
    }
  }

  App.ui = {
    scroll,
    paintStage,

    /**
     * API 키 연결 확인 — 온보딩과 설정에서 함께 쓴다.
     * 키 값은 어디에도 표시하지 않고 결과 문구만 보여 준다.
     * @param {"anthropic"|"openai"} kind
     */
    async testKey(kind, inputEl, statusEl, btn) {
      if (!inputEl || !statusEl) return;

      statusEl.className = "key-status testing";
      statusEl.textContent = "확인 중…";
      if (btn) btn.disabled = true;

      try {
        const key = inputEl.value.trim();
        const msg = kind === "openai"
          ? await App.image.testKey(key)
          : await App.api.testKey(key);
        statusEl.className = "key-status ok";
        statusEl.textContent = `✓ ${msg}`;
      } catch (e) {
        statusEl.className = "key-status bad";
        statusEl.textContent = `✕ ${e.message}`;
      } finally {
        if (btn) btn.disabled = false;
      }
    },

    /**
     * 사진 생성 진행 표시기.
     * 문구는 항상 "프로필 사진 찾는 중"으로 통일하고, 뒤에 진행률과 남은 시간을 붙인다.
     * 남은 시간은 실제로 걸린 시간으로 계속 다시 계산된다.
     *
     * @param {HTMLElement} el 상태를 표시할 엘리먼트
     * @returns {{onProgress:Function, stop:Function}}
     */
    progressTracker(el) {
      const EST = App.config.IMAGE.EST_MS_PER_IMAGE;
      const startedAt = Date.now();
      let done = 0, total = 0, timer = null, tick = 0;

      function draw() {
        if (!el) return;

        // 점을 1개부터 6개까지 늘렸다가 다시 1개로 돌아온다
        const dots = ".".repeat((tick % 6) + 1);
        tick++;

        let detail = "";
        if (total) {
          if (done >= total) {
            detail = "마무리하고 있어요";
          } else {
            // 이미 만든 장수로 장당 소요 시간을 실측해 남은 시간을 다시 계산한다
            const per = done > 0 ? (Date.now() - startedAt) / done : EST;
            const left = Math.max(0, ((total - done) * per) / 1000);
            detail = `${done}/${total} · 약 ${U.duration(U.round10(left))} 남음`;
          }
        }

        el.innerHTML =
          `<span class="wait-line">프로필 사진 찾는 중<span class="wait-dots">${dots}</span></span>` +
          (detail ? `<span class="wait-detail">${detail}</span>` : "");
      }

      timer = setInterval(draw, 420);
      draw();

      return {
        onProgress(p) { done = p.done; total = p.total; draw(); },
        stop(message) {
          if (timer) { clearInterval(timer); timer = null; }
          if (el) el.textContent = message || "";
        }
      };
    },

    /** 이미지가 교체되었을 때 캐시를 비워 다음 렌더에서 다시 그리게 한다 */
    invalidateImages() {
      painted.avatar = painted.stageChar = painted.stageBg = null;
      painted.mode = null;
    },

    /** 메신저/데이트 모드에 맞춰 전체 레이아웃 전환 */
    applyMode() {
      const S = st.S;
      const isDate = S.mode === "date";

      $("app").classList.toggle("mode-date", isDate);
      App.ui.renderClock();
      $("btnLeave").hidden = !isDate;
      $("input").placeholder = isDate ? "무슨 말을 할까요…" : "메시지를 입력하세요…";

      paintStage();
    },

    /**
     * 헤더 보조줄 — 메신저에서는 앱 내 날짜·시각, 만나는 중에는 장소.
     * (만나는 중에는 시간 정보를 보여주지 않는다)
     */
    renderClock() {
      const S = st.S;
      $("hPlace").textContent = S.mode === "date" ? (S.place || "") : App.clock.label();
    },

    /** 상단 헤더 (프로필 사진, 이름, 감정) */
    renderHeader() {
      const S = st.S;
      $("hName").textContent = S.char.name || "—";
      $("hMood").textContent = S.mood ? `· ${S.mood}` : "";
      App.ui.renderClock();
      paintAvatar();
    },

    /** AI 응답 자동 읽기 토글 버튼의 겉모습을 상태에 맞춘다 */
    renderTtsToggle() {
      const btn = $("btnTts");
      if (!btn) return;

      if (!App.tts.available) {          // 지원하지 않는 브라우저에서는 숨긴다
        btn.hidden = true;
        return;
      }

      const on = Boolean(st.S.ttsAuto);
      btn.hidden = false;
      btn.textContent = on ? "🔊" : "🔇";
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
      btn.setAttribute("aria-label", on ? "AI 응답 자동 읽기 끄기" : "AI 응답 자동 읽기 켜기");
      btn.title = on ? "AI 응답 자동 읽기 끄기" : "AI 응답 자동 읽기 켜기";
    },

    /** 자동 읽기 켜기/끄기 — 끌 때는 읽고 있던 것도 멈춘다 */
    toggleTtsAuto() {
      st.update(s => { s.ttsAuto = !s.ttsAuto; });
      st.flush();
      if (!st.S.ttsAuto) App.tts.stop();
      App.ui.renderTtsToggle();
    },

    /**
     * 감정이 바뀌었을 때 — 미리 만들어 둔 표정으로 즉시 교체한다.
     * 대화 도중에 새로 생성하지 않으므로 기다림이 없다.
     * 해당 표정이 없으면 기본 전신으로 되돌아간다.
     */
    async requestEmotion(emoKey) {
      st.update(s => { s.currentEmotion = emoKey; });
      await paintStage();                        // 가진 것으로 먼저 그린다

      // 만나는 중이 아니면 화면에 보이지 않으므로 만들 필요가 없다
      if (st.S.mode !== "date") return;
      if (emoKey === "calm" || !App.image.available) return;
      if (App.gallery.has(App.gallery.K.emo(emoKey))) return;

      $("stageStatus").textContent = `${U.emotionByKey(emoKey).name} 표정 준비 중…`;
      try {
        await App.gallery.ensureExpression(emoKey);
        if (st.S.currentEmotion === emoKey) await paintStage();
      } catch (e) {
        console.warn("[ui] 표정 생성 실패", e);
      } finally {
        $("stageStatus").textContent = "";
      }
    },

    /** 장소가 정해졌을 때 — 배경을 준비되는 대로 깔아 준다 */
    async requestBackground(place) {
      await paintStage();
      if (!place) return;

      const needsMake = App.image.available && !App.gallery.has(App.gallery.K.bg(place));
      if (needsMake) $("stageStatus").textContent = "장소를 그리는 중…";

      try {
        await App.gallery.ensureBackground(place);
        if (st.S.place === place) await paintStage();
      } catch (e) {
        console.warn("[ui] 배경 생성 실패", e);
      } finally {
        if (needsMake) $("stageStatus").textContent = "";
      }
    },

    /**
     * 대화 버블 추가 (append)
     * @returns {HTMLElement} 텍스트를 갱신할 .bubble 엘리먼트
     */
    addMessage(role, text, ts, index) {
      const el = messageEl(role, text, ts, index);
      logEl().appendChild(el);
      scroll();
      return el.querySelector(".bubble");
    },

    /** 장면 전환 안내 (반환된 엘리먼트로 나중에 지울 수 있다) */
    addScene(text) {
      const el = sceneEl(text);
      logEl().appendChild(el);
      scroll();
      return el;
    },

    /** 사진 카드 추가 */
    addPhotoCard(key, caption) {
      const el = photoEl(key, caption, st.S.messages.length - 1);
      logEl().appendChild(el);
      scroll();
      App.ui.renderTail();
      return el;
    },

    /**
     * 대화 맨 아래의 「다시 생성」 줄.
     * 마지막 실제 메시지가 상대의 응답일 때만 보여 준다.
     */
    renderTail() {
      const l = logEl();
      l.querySelectorAll(".tail-actions").forEach(el => el.remove());

      const msgs = st.S.messages;
      let i = msgs.length - 1;
      while (i >= 0 && msgs[i].kind) i--;
      if (i < 0 || msgs[i].role !== "assistant") return;

      const bar = document.createElement("div");
      bar.className = "tail-actions";
      bar.appendChild(actionBtn("↻ 다시 생성", () => App.chat.regenerate(),
                                "마지막 응답을 다시 생성"));
      l.appendChild(bar);
    },

    /** "만나러 가기" 카드 — 이미 떠 있으면 다시 만들지 않는다 */
    addMeetCard(place) {
      const l = logEl();
      if (l.querySelector(".meet-card")) return null;
      const card = meetCardEl(place);
      l.appendChild(card);
      scroll();
      return card;
    },

    /** 화면에 떠 있는 만남 카드를 치운다 */
    removeMeetCard() {
      logEl().querySelectorAll(".meet-card").forEach(el => el.remove());
    },

    /**
     * 오류 안내. role="alert"로 스크린 리더에 즉시 읽힌다.
     * @param {string} message
     * @param {{retry?:boolean}} [opts] retry가 true면 "다시 시도" 버튼을 붙인다
     */
    addError(message, opts) {
      const el = document.createElement("div");
      el.className = "sys-err";
      el.setAttribute("role", "alert");

      const text = document.createElement("div");
      text.textContent = message;
      el.appendChild(text);

      if (opts && opts.retry) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "sys-err-retry";
        btn.textContent = "다시 시도";
        btn.onclick = () => { el.remove(); App.chat.retry(); };
        el.appendChild(btn);
      }

      logEl().appendChild(el);
      scroll();
      return el;
    },

    showTyping() {
      const wrap = document.createElement("div");
      wrap.className = "msg her";
      wrap.innerHTML = '<div class="bubble typing"><i></i><i></i><i></i></div>';
      logEl().appendChild(wrap);
      scroll();
      return wrap;
    },

    /**
     * 전체 다시 그리기.
     * 메시지가 많을 수 있으므로 DocumentFragment에 모아 한 번만 DOM에 붙인다.
     */
    renderAll() {
      const S = st.S;
      const l = logEl();
      const frag = document.createDocumentFragment();

      const total = S.messages.length;
      const from = Math.max(0, total - cfg.RENDER_LIMIT);

      if (total === 0) {
        frag.appendChild(sceneEl("대화가 시작되었어요"));
      } else if (from > 0) {
        frag.appendChild(sceneEl(`이전 대화 ${from}개는 생략했습니다`));
      }

      for (let i = from; i < total; i++) {
        const m = S.messages[i];
        if (m.kind === "scene")      frag.appendChild(sceneEl(m.text, i));
        else if (m.kind === "photo") frag.appendChild(photoEl(m.photoKey, m.text, i));
        else                         frag.appendChild(messageEl(m.role, m.text, m.ts, i));
      }

      if (S.pendingMeet && S.mode === "messenger") {
        frag.appendChild(meetCardEl(S.pendingMeet.place));
      }

      l.replaceChildren(frag);

      App.ui.renderTail();
      App.ui.renderHeader();
      App.ui.renderTtsToggle();
      App.ui.applyMode();
      scroll();
    }
  };

})(window.App);
