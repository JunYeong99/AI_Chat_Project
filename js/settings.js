/* ==========================================================================
   settings.js — 설정 시트
   API 키 / 캐릭터 / 사진 / 나 / 관계(비공개 수치) / 앱 내 시간 / 데이터 관리

   이벤트는 data-action 기반 위임 하나로 처리한다.
   시간 조작처럼 화면 일부만 바뀌는 동작은 폼 전체를 다시 그리지 않는다
   (입력 중이던 값이 사라지지 않도록).
   ========================================================================== */
(function (App) {
  "use strict";

  const cfg = App.config;
  const st  = App.state;
  const U   = App.utils;
  const $   = U.$;
  const E   = App.flow.E;

  let generating = false;

  /* ---------------- 사진 섹션 ---------------- */

  function photoBlock() {
    if (!App.gallery.hasCharacter) {
      return `<div class="hint">아직 만든 사진이 없습니다.</div>`;
    }

    const emos = App.gallery.emotions;
    const bgs  = App.gallery.backgrounds;

    return `
      <div class="img-preview">
        <figure><img id="pvProfile" alt=""><figcaption>프로필</figcaption></figure>
        <figure><img id="pvFull" class="cutout" alt=""><figcaption>전신 (배경 없음)</figcaption></figure>
      </div>
      <div class="hint">
        만들어 둔 표정: ${emos.length ? U.esc(emos.join(", ")) : "없음"}<br>
        만들어 둔 장소 배경: ${bgs.length ? U.esc(bgs.join(", ")) : "없음"}<br>
        기준 이미지: ${App.gallery.referenceCount(App.image.genderKey())}장 적용 중<br>
        이번 캐릭터 키: 약 ${App.image.heightCm()}cm · ${cfg.BODY.HEADS}등신 (성별과 성격에서 자동 결정)<br>
        저장 방식: ${App.store.supportsBlob ? "IndexedDB (권장)" : "localStorage 대체 — 용량이 작으니 사진을 적게 유지하세요"}
      </div>`;
  }

  /* ---------------- 캐릭터 기준 이미지 섹션 ----------------
     여기 올린 이미지가 캐릭터의 정본이다. 얼굴·헤어·피부톤·체형·복장·신발이
     전부 이 이미지에서 정해지고, 프롬프트는 표정·자세·구도만 지시한다. */

  const REF_GROUPS = [
    { key: "female", label: "여성" },
    { key: "male",   label: "남성" }
  ];

  function refGroup(group) {
    const G = App.gallery;
    const max = G.referenceMax;
    const slots = G.referenceSlots(group.key);
    const active = group.key === App.image.genderKey();

    const items = slots.map(i => `
      <figure class="ref-item">
        <img id="pvRef_${group.key}_${i}" alt="기준 이미지 ${i + 1}">
        <button class="ref-del" type="button" title="이 이미지 삭제"
                aria-label="${group.label} 기준 이미지 ${i + 1} 삭제"
                data-action="ref-clear" data-g="${group.key}" data-i="${i}">✕</button>
      </figure>`).join("");

    const add = slots.length >= max ? "" : `
      <label class="ref-add" title="기준 이미지 추가">
        <span aria-hidden="true">＋</span>
        <input type="file" accept="image/*" multiple hidden
               data-ref="${group.key}" aria-label="${group.label} 기준 이미지 추가">
      </label>`;

    return `
      <div class="ref-group${active ? " is-active" : ""}">
        <div class="ref-group-head">
          <b>${group.label}</b>${active ? ` <span class="muted-inline">· 지금 적용</span>` : ""}
          <span class="ref-count">${slots.length} / ${max}</span>
        </div>
        <div class="ref-thumbs">
          ${items || `<div class="ref-empty">등록된 기준 이미지 없음</div>`}
          ${add}
        </div>
      </div>`;
  }

  function refBlock() {
    return `
      ${REF_GROUPS.map(refGroup).join("")}
      <div class="hint">
        여기 올린 이미지가 이 캐릭터의 <b>기준</b>입니다.
        얼굴 · 헤어 · 피부톤 · 체형 · 복장 · 신발을 이 이미지에서 가져오고,
        <b>표정 · 시선 · 분위기 · 자세 · 구도 · 배경만</b> 상황에 따라 바뀝니다.
        성격 설정도 표정과 분위기에만 반영되고 외모는 바꾸지 않습니다.
        <br>
        전신과 신발이 보이는 사진을 함께 넣으면 전신 이미지가 훨씬 잘 맞습니다.
        성별마다 최대 ${App.gallery.referenceMax}장까지 등록할 수 있고,
        옷 색이나 소품이 서로 다르면 <b>맨 앞 이미지를 기준</b>으로 삼습니다.
        <br>
        <b>참고 이미지를 기준으로 같은 캐릭터처럼 생성합니다.
        단, AI 생성 특성상 완전 복제는 보장되지 않습니다.</b>
        <br>
        본인 사진 또는 사용 권한이 있는 이미지만 사용하세요.
        성별이 여성/남성 어느 쪽도 아니면 기준 이미지를 쓰지 않고
        성별 · 나이 설정만으로 만듭니다.
        올린 이미지는 이 기기에만 저장되며 사진을 전부 삭제해도 남습니다.
      </div>`;
  }

  async function fillPreview() {
    const body = $("stBody");
    const p = body.querySelector("#pvProfile");
    const f = body.querySelector("#pvFull");
    if (p) { const src = await App.gallery.url(App.gallery.K.profile); if (src) p.src = src; }
    if (f) { const src = await App.gallery.url(App.gallery.K.full);    if (src) f.src = src; }

    for (const g of REF_GROUPS) {
      for (const i of App.gallery.referenceSlots(g.key)) {
        const el = body.querySelector(`#pvRef_${g.key}_${i}`);
        if (!el) continue;
        const src = await App.gallery.referenceUrl(g.key, i);
        if (src) el.src = src;
      }
    }
  }

  /* ---------------- 전체 폼 ---------------- */

  function view() {
    const S = st.S;
    const c = S.char;
    const stage = U.stageOf(S.affection);
    const mem = S.memory;

    return `
      <div class="sec-title">대화 API</div>
      <div class="field"><label for="sKey">ANTHROPIC API KEY</label>
        <input type="password" id="sKey" value="${U.esc(S.apiKey)}" autocomplete="off" spellcheck="false">
        <div class="key-row">
          <button class="btn ghost btn-sm" type="button" data-action="test-anthropic"
                  aria-label="Anthropic 키 연결 확인">연결 확인</button>
          <span class="key-status" id="sKeyStatus" role="status" aria-live="polite"></span>
        </div>
        <div class="hint">모델: <b>${cfg.MODEL}</b> · 스트리밍</div>
      </div>

      <div class="divider"></div>
      <div class="sec-title">사진</div>
      <div class="field"><label for="sImgKey">OPENAI API KEY <span class="muted-inline">(이미지 생성용)</span></label>
        <input type="password" id="sImgKey" value="${U.esc(S.imageKey)}" autocomplete="off" spellcheck="false">
        <div class="key-row">
          <button class="btn ghost btn-sm" type="button" data-action="test-openai"
                  aria-label="OpenAI 키 연결 확인">연결 확인</button>
          <span class="key-status" id="sImgKeyStatus" role="status" aria-live="polite"></span>
        </div>
        <div class="hint">모델: <b>${cfg.IMAGE.MODEL}</b> · 실사 스타일</div>
      </div>

      <div class="sec-sub">캐릭터 기준 이미지 <span class="muted-inline">(선택)</span></div>
      ${refBlock()}

      ${photoBlock()}
      <div class="gen-status" id="sGenStatus" role="status" aria-live="polite"></div>
      <button class="btn ghost" id="sGen" type="button" data-action="regen" style="margin-top:8px">
        인물 사진 다시 만들기
        <span class="btn-eta">예상 ${U.esc(U.duration(U.round10(App.gallery.estimateMs(true) / 1000)))}</span>
      </button>
      <div class="row" style="margin-top:8px">
        <button class="btn ghost" id="sGenBasic" type="button" data-action="regen-basic">
          테스트용 사진만 생성
          <span class="btn-eta">예상 ${U.esc(U.duration(U.round10(App.gallery.estimateMs() / 1000)))}</span>
        </button>
        <button class="btn danger" type="button" data-action="clear-images">사진 전부 삭제</button>
      </div>
      <div class="hint">
        「인물 사진 다시 만들기」는 프로필 · 전신과 표정 ${App.gallery.expressionCount}종까지
        <b>총 ${2 + App.gallery.expressionCount}장</b>을 새로 만듭니다.
        「테스트용 사진만 생성」은 <b>프로필과 전신 2장</b>만 만들어 얼굴이 같은 사람으로 나오는지 빠르게 확인할 때 씁니다.
        어느 쪽이든 얼굴이 바뀌므로 표정은 초기화되며, 없는 표정은 대화 중 필요할 때 한 장씩 자동으로 만들어집니다.
        장소 배경은 그대로 남습니다.
      </div>
      ${App.gallery.hasCharacter ? `
        <div class="warn">
          사진 스타일이 <b>증명사진(프로필) · 여행 스냅(전신)</b>으로 바뀌었습니다.
          이미 만들어 둔 사진에는 적용되지 않으니, 새 스타일로 보고 싶다면
          「인물 사진 다시 만들기」를 눌러 주세요. 누르지 않으면 비용은 들지 않습니다.
        </div>` : ""}

      <div class="divider"></div>
      <div class="sec-title">캐릭터</div>
      <div class="row">
        <div class="field"><label>이름</label><input type="text" id="sName" value="${U.esc(c.name)}"></div>
        <div class="field" style="flex:0 0 88px"><label>나이</label><input type="text" id="sAge" value="${U.esc(c.age)}"></div>
      </div>
      <div class="field"><label>성별 / 정체성</label><input type="text" id="sIdent" value="${U.esc(c.identity)}"></div>
      <div class="field"><label>말투</label>
        <select id="sTone">
          ${cfg.TONES.map(t => `<option ${t === c.tone ? "selected" : ""}>${t}</option>`).join("")}
        </select></div>
      <div class="field"><label>성격</label>
        <div class="chips" id="sTraits">
          ${cfg.TRAIT_POOL.map(t =>
            `<button class="chip" type="button" data-action="toggle-trait" data-t="${U.esc(t)}" aria-pressed="${c.traits.includes(t)}">${t}</button>`
          ).join("")}
        </div></div>
      <div class="field"><label>배경 설정</label><textarea id="sBio">${U.esc(c.bio)}</textarea></div>

      <div class="divider"></div>
      <div class="sec-title">나</div>
      <div class="field"><label>내 이름</label><input type="text" id="sUName" value="${U.esc(S.user.name)}"></div>
      <div class="field"><label>나를 부르는 호칭</label><input type="text" id="sCall" value="${U.esc(S.user.callMe)}"></div>

      <div class="divider"></div>
      <div class="sec-title">관계 (비공개)</div>
      <div class="field">
        <label>내부 호감도 수치 — 현재 ${S.affection} · ${U.esc(stage.name)}</label>
        <input type="text" id="sAff" value="${S.affection}">
        <div class="hint">
          대화 화면에는 표시되지 않습니다. 캐릭터의 태도를 결정하는 내부 값이며, 여기서만 직접 조정할 수 있어요.
        </div>
      </div>

      <div class="divider"></div>
      <div class="sec-title">앱 내 시간</div>
      <div class="field">
        <label id="sClockLabel">현재 앱 시각 — ${U.esc(App.clock.fullLabel())}</label>
        <div class="hint">
          실제 시각과 별개로 흘러갑니다. 메신저에서는 한 턴에 약
          ${cfg.TIME.DEFAULT_MESSENGER_MIN}분, 만나는 중에는 약 ${cfg.TIME.DEFAULT_DATE_MIN}분씩 흐르고,
          "자고 일어나서 보자" 같은 대화가 나오면 그만큼 건너뜁니다.
        </div>
      </div>
      <div class="row">
        <button class="btn ghost" type="button" data-action="clock-sync">실제 시각으로 맞추기</button>
        <button class="btn ghost" type="button" data-action="clock-skip">하루 건너뛰기</button>
      </div>

      <div class="divider"></div>
      <div class="sec-title">지역 · 날씨</div>
      <div class="field">
        <label for="sRegion">지역</label>
        <select id="sRegion">
          ${App.weather.REGIONS.map(r =>
            `<option value="${r.key}" ${r.key === S.region ? "selected" : ""}>${U.esc(r.label)}</option>`
          ).join("")}
        </select>
        <div class="hint">
          현재 날씨: <b id="sWeather">${U.esc(App.weather.describe() || "아직 못 가져왔어요")}</b><br>
          기온과 계절은 대화에만 쓰입니다. 지금이 추운지 더운지에 맞게 상대가 반응해요.<br>
          <span class="muted-inline">
            브라우저 위치 권한은 <code>file://</code>에서 막히기 때문에 지역을 직접 고릅니다.
            프로토타입이라 지금은 대한민국만 지원합니다.
          </span>
        </div>
      </div>
      <button class="btn ghost" type="button" data-action="weather-refresh">날씨 다시 받기</button>

      <div class="divider"></div>
      <div class="sec-title">장기 기억</div>
      <div class="field">
        <label>요약된 대화 ${mem.summarizedUpTo}개 · 기억 ${mem.userMemory.length}개 · 관계 사건 ${mem.relationshipEvents.length}개</label>
        <div class="hint">
          ${mem.summary
            ? U.esc(mem.summary)
            : `아직 요약이 없습니다. 대화가 ${cfg.MEMORY.SUMMARIZE_AFTER}개를 넘으면 오래된 부분부터 자동으로 정리됩니다.`}
        </div>
      </div>
      ${mem.userMemory.length ? `
        <div class="field">
          <label>기억하고 있는 것</label>
          <ul class="memo-list">${mem.userMemory.slice(-8).map(f => `<li>${U.esc(f)}</li>`).join("")}</ul>
        </div>` : ""}
      ${mem.relationshipEvents.length ? `
        <div class="field">
          <label>둘 사이에 있었던 일</label>
          <ul class="memo-list">${mem.relationshipEvents.slice(-8).map(e =>
            `<li><b>${U.esc(e.kind)}</b> ${U.esc(e.text)}</li>`).join("")}</ul>
        </div>` : ""}
      <button class="btn ghost" type="button" data-action="clear-memory">기억만 지우기</button>

      <div class="divider"></div>
      <div class="sec-title">데이터 저장 위치</div>
      <div class="warn">
        · API 키와 대화 기록은 <b>이 브라우저</b>의 localStorage에, 사진은
          ${App.store.supportsBlob ? "IndexedDB" : "localStorage"}에 저장됩니다.<br>
        · 서버 계정도, 클라우드 동기화도 없습니다. 다른 기기에서는 보이지 않습니다.<br>
        · 브라우저 데이터를 지우면 대화와 사진도 함께 사라집니다.<br>
        · 이 앱은 <b>로컬 개인용 프로토타입</b>입니다. 다른 사람과 공유하거나 배포하려면
          키를 숨겨 줄 백엔드 프록시가 필요합니다 (README 참고).
      </div>

      <div class="divider"></div>
      <div class="row" style="margin-bottom:10px">
        <button class="btn ghost" type="button" data-action="export">대화 내보내기</button>
        <button class="btn danger" type="button" data-action="clear-chat">대화만 삭제</button>
      </div>
      <button class="btn danger" type="button" data-action="reset">전체 초기화 (캐릭터·API 키·사진 포함)</button>
      <div style="height:30px"></div>`;
  }

  /* ---------------- 동작 ---------------- */

  function exportChat() {
    const S = st.S;
    const lines = S.messages.map(m => {
      if (m.kind === "scene") return `— ${m.text} —`;
      if (m.kind === "photo") return `— 사진: ${m.text || "이미지"} —`;
      const who = m.role === "user" ? (S.user.name || "나") : S.char.name;
      return `[${new Date(m.ts).toLocaleString("ko-KR")}] ${who}: ${m.text}`;
    });

    if (!lines.length) { alert("내보낼 대화가 없습니다."); return; }

    // 이름이 비어 있거나 파일명에 못 쓰는 문자가 있어도 저장이 실패하지 않게 정리
    const base = U.safeFilename(S.char.name, "chat");
    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${base}_대화기록_${U.stamp()}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function clearChat() {
    if (!confirm("대화 기록을 모두 삭제할까요? (캐릭터와 사진은 유지됩니다)")) return;
    App.api.abort();                 // 스트리밍 중이면 먼저 멈춘다
    App.tts.stop();
    st.update(s => {
      s.messages = [];
      s.mood = "";
      s.mode = "messenger";
      s.place = "";
      s.pendingMeet = null;
    });
    App.memory.clear();
    st.flush();
    App.ui.renderAll();
    close();
  }

  function clearMemory() {
    if (!confirm("요약과 기억해 둔 사실만 지울까요? (대화 원문은 남습니다)")) return;
    App.memory.clear();
    st.flush();
    open();
  }

  async function resetAll() {
    if (!confirm("모든 데이터(API 키, 캐릭터, 사진, 대화)를 삭제하고 처음부터 시작할까요?")) return;
    App.api.abort();                 // 스트리밍 중이면 먼저 멈춘다
    App.tts.stop();
    App.travel.close();
    await App.gallery.clearAll();
    await App.gallery.clearReferences();   // 전체 초기화에서는 올린 자료도 함께 지운다
    App.ui.invalidateImages();
    st.reset();
    close();
    App.ui.renderAll();
    App.chat.setInputEnabled(false);
    App.onboarding.start();
  }

  /** @param {boolean} basicOnly true면 프로필·전신 2장만 만든다 (테스트용) */
  async function regenerate(basicOnly) {
    if (generating) return;
    const body = $("stBody");
    const key = body.querySelector("#sImgKey").value.trim();
    if (!key) { alert("OpenAI API 키를 먼저 입력해 주세요."); return; }

    collect();                       // 지금 폼의 캐릭터 설정으로 생성해야 한다
    st.update(s => { s.imageKey = key; });
    st.flush();

    const status = body.querySelector("#sGenStatus");
    const btn = body.querySelector("#sGen");
    const btnBasic = body.querySelector("#sGenBasic");
    generating = true;
    App.flow.setBusy("image", true);
    if (btn) btn.disabled = true;
    if (btnBasic) btnBasic.disabled = true;

    const progress = App.ui.progressTracker(status);

    try {
      await (basicOnly ? App.gallery.makeCharacter : App.gallery.makeEverything)(progress.onProgress);
      progress.stop();
      st.flush();
      App.ui.invalidateImages();
      generating = false;
      open();                        // 미리보기 갱신
      App.ui.renderHeader();
      App.ui.paintStage();
    } catch (err) {
      progress.stop("");
      generating = false;
      alert(err.message);
      const scope = $("stBody");
      const b  = scope.querySelector("#sGen");
      const bb = scope.querySelector("#sGenBasic");
      if (b)  b.disabled = false;
      if (bb) bb.disabled = false;
    } finally {
      App.flow.setBusy("image", false);
    }
  }

  async function clearImages() {
    if (!confirm("만들어 둔 사진(인물·표정·장소 배경)을 모두 삭제할까요?")) return;
    await App.gallery.clearAll();
    App.ui.invalidateImages();
    st.update(s => { s.currentEmotion = "calm"; });
    st.flush();
    open();
    App.ui.renderHeader();
    App.ui.paintStage();
  }

  /** 시계만 바꾸고 폼은 그대로 둔다 (입력 중이던 값 보존) */
  function touchClock(fn) {
    collect();                       // 지금까지 입력한 값을 먼저 반영
    st.update(fn);
    st.flush();

    const label = $("stBody").querySelector("#sClockLabel");
    if (label) label.textContent = `현재 앱 시각 — ${App.clock.fullLabel()}`;
    App.ui.renderClock();
  }

  /* ---------------- 이벤트 위임 ---------------- */

  const actions = {
    "test-anthropic"(el, body) {
      App.ui.testKey("anthropic", body.querySelector("#sKey"), body.querySelector("#sKeyStatus"), el);
    },
    "test-openai"(el, body) {
      App.ui.testKey("openai", body.querySelector("#sImgKey"), body.querySelector("#sImgKeyStatus"), el);
    },
    "toggle-trait"(el) {
      const trait = el.dataset.t;
      let added = false;
      st.update(s => {
        const i = s.char.traits.indexOf(trait);
        if (i >= 0) s.char.traits.splice(i, 1); else { s.char.traits.push(trait); added = true; }
      });
      el.setAttribute("aria-pressed", added);
    },
    async "weather-refresh"(el, body) {
      const out = body.querySelector("#sWeather");
      if (out) out.textContent = "받아오는 중…";
      el.disabled = true;
      try {
        collect();
        await App.weather.refresh(true);
        if (out) out.textContent = App.weather.describe() || "가져오지 못했어요";
      } finally {
        el.disabled = false;
      }
    },
    "clock-sync": () => touchClock(() => App.clock.syncToReal()),
    "clock-skip": () => touchClock(() => App.clock.advance(24 * 60 * 60000)),
    "regen": () => regenerate(false),
    "regen-basic": () => regenerate(true),
    "clear-images": clearImages,
    async "ref-clear"(el) {
      await App.gallery.clearReference(el.dataset.g, parseInt(el.dataset.i, 10));
      collect();
      open();
    },
    "clear-memory": clearMemory,
    "export": exportChat,
    "clear-chat": clearChat,
    "reset": resetAll
  };

  function onClick(e) {
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const fn = actions[el.dataset.action];
    if (fn) { e.preventDefault(); fn(el, $("stBody")); }
  }

  /** 캐릭터 기준 이미지 파일 선택 (여러 장 한 번에 가능) */
  async function onChange(e) {
    const el = e.target.closest("input[data-ref]");
    if (!el || !el.files || !el.files.length) return;

    const gender = el.dataset.ref;
    const files = Array.from(el.files).filter(f => /^image\//.test(f.type));
    if (!files.length) { alert("이미지 파일을 골라 주세요."); return; }

    const room = App.gallery.referenceMax - App.gallery.referenceCount(gender);
    if (room <= 0) {
      alert(`기준 이미지는 성별당 ${App.gallery.referenceMax}장까지 등록할 수 있습니다.`);
      return;
    }

    el.disabled = true;
    const skipped = files.length - Math.min(files.length, room);
    try {
      for (const f of files.slice(0, room)) {
        await App.gallery.addReference(gender, f);
      }
      if (skipped > 0) alert(`빈 자리가 ${room}장뿐이라 ${skipped}장은 넣지 않았습니다.`);
      collect();                     // 입력 중이던 값을 잃지 않도록 먼저 반영
      open();                        // 미리보기 갱신
    } catch (err) {
      alert("기준 이미지를 저장하지 못했습니다.\n" + err.message);
      el.disabled = false;
    }
  }

  /* ---------------- 폼 ↔ 상태 ---------------- */

  function collect() {
    const body = $("stBody");
    const g = id => body.querySelector("#" + id);
    if (!g("sKey")) return;          // 폼이 아직 없음

    st.update(S => {
      S.apiKey        = g("sKey").value.trim();
      S.imageKey      = g("sImgKey").value.trim();
      S.char.name     = g("sName").value.trim() || S.char.name;
      S.char.age      = g("sAge").value.trim();
      S.char.identity = g("sIdent").value.trim();
      S.char.tone     = g("sTone").value;
      S.char.bio      = g("sBio").value.trim();
      S.user.name     = g("sUName").value.trim();
      S.user.callMe   = g("sCall").value.trim();
      if (g("sRegion")) S.region = g("sRegion").value;

      const aff = parseInt(g("sAff").value, 10);
      if (!isNaN(aff)) S.affection = U.clamp(aff, 0, 100);
    });
  }

  function open() {
    $("stBody").innerHTML = view();
    fillPreview();
    $("scSettings").hidden = false;
    App.flow.dispatch(E.SETTINGS_OPENED, {});
  }

  function close() {
    if (generating) { alert("사진을 만드는 중입니다. 잠시만 기다려 주세요."); return; }
    $("scSettings").hidden = true;
    App.flow.dispatch(E.SETTINGS_CLOSED, {});
  }

  function save() {
    if (generating) { alert("사진을 만드는 중입니다. 잠시만 기다려 주세요."); return; }
    collect();
    st.flush();
    App.ui.renderHeader();
    App.ui.applyMode();
    close();
  }

  App.settings = {
    open, close, save,
    bind() {
      $("btnSettings").onclick = open;
      $("stClose").onclick     = close;
      $("stSave").onclick      = save;
      $("stBody").addEventListener("click", onClick);
      $("stBody").addEventListener("change", onChange);
    }
  };

})(window.App);
