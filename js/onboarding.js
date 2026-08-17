/* ==========================================================================
   onboarding.js — 최초 설정 4단계
   0) Claude API 키  1) 캐릭터  2) 나  3) 사진 만들기(선택)
   3단계에 들어가기 직전에 draft를 실제 상태로 확정한다 (이미지 생성이 상태를 읽으므로).
   ========================================================================== */
(function (App) {
  "use strict";

  const cfg = App.config;
  const st  = App.state;
  const U   = App.utils;
  const $   = U.$;

  let step = 0;
  let busy = false;                       // 이미지 생성 중
  const draft = { apiKey: "", imageKey: "", user: null, char: null,
                  affection: 10, situation: null };

  /* ---------------- 관계 · 상황 프리셋 ---------------- */

  const SITU_MARK = "[관계]";

  /** 이전에 적용한 상황 설명을 bio에서 걷어낸다 (겹쳐 쌓이지 않게) */
  function stripSituation(bio) {
    const i = String(bio || "").indexOf(SITU_MARK);
    return (i < 0 ? String(bio || "") : String(bio).slice(0, i)).trim();
  }

  /** 상황을 골랐을 때 bio·말투·성격·인사말·호감도에 한 번에 반영 */
  function applySituation(sit) {
    collectCharacter();

    const base = stripSituation(draft.char.bio);
    draft.char.bio    = (base ? base + "\n\n" : "") + `${SITU_MARK} ${sit.bio}`;
    draft.char.tone   = sit.tone || draft.char.tone;
    draft.char.traits = Array.from(new Set(draft.char.traits.concat(sit.traits))).slice(0, 6);
    draft.char.greet  = sit.greet;
    draft.affection   = sit.affection;
    draft.situation   = sit.key;

    render();
  }

  /* ---------------- 0. API 키 (대화 + 이미지 한 번에) ---------------- */

  function viewApiKey() {
    return `
      <div class="field">
        <label for="fKey">ANTHROPIC API KEY <span class="muted-inline">(대화 · 필수)</span></label>
        <input type="password" id="fKey" placeholder="sk-ant-..." value="${U.esc(draft.apiKey)}"
               autocomplete="off" spellcheck="false">
        <div class="key-row">
          <button class="btn ghost btn-sm" type="button" id="obTestKey"
                  aria-label="Anthropic 키 연결 확인">연결 확인</button>
          <span class="key-status" id="obKeyStatus" role="status" aria-live="polite"></span>
        </div>
        <div class="hint">console.anthropic.com → API Keys</div>
      </div>

      <div class="field">
        <label for="fImgKey">OPENAI API KEY <span class="muted-inline">(사진 · 선택)</span></label>
        <input type="password" id="fImgKey" placeholder="sk-..." value="${U.esc(draft.imageKey)}"
               autocomplete="off" spellcheck="false">
        <div class="key-row">
          <button class="btn ghost btn-sm" type="button" id="obTestImgKey"
                  aria-label="OpenAI 키 연결 확인">연결 확인</button>
          <span class="key-status" id="obImgKeyStatus" role="status" aria-live="polite"></span>
        </div>
        <div class="hint">
          platform.openai.com → API keys. 캐릭터 사진·표정·장소 배경을 만들 때만 쓰입니다.
          비워 두면 이모지로 진행합니다.
        </div>
      </div>

      <div class="warn">
        ⚠️ 이 앱은 브라우저에서 API를 직접 호출합니다. 키가 이 기기의 localStorage에 저장되고
        네트워크 요청에 그대로 실립니다. <b>본인 컴퓨터에서 개인 용도로만</b> 사용하세요.
      </div>`;
  }

  function bindApiKeyStep() {
    const body = $("obBody");
    const q = id => body.querySelector("#" + id);

    q("obTestKey").onclick = e =>
      App.ui.testKey("anthropic", q("fKey"), q("obKeyStatus"), e.currentTarget);

    q("obTestImgKey").onclick = e =>
      App.ui.testKey("openai", q("fImgKey"), q("obImgKeyStatus"), e.currentTarget);
  }

  /* ---------------- 1. 캐릭터 ---------------- */

  /* ---------------- 추천 (빠른 시작 · 이름) ---------------- */

  let presetPicks = [];        // 화면에 보여 줄 캐릭터 프리셋 인덱스
  let nameGender = null;       // "female" | "male" — 먼저 성별을 고른 뒤 이름을 추천한다
  let namePicks = [];

  const GENDERS = [
    { key: "female", label: "여성" },
    { key: "male",   label: "남성" }
  ];

  /** 이전 추천과 겹치지 않게 프리셋을 새로 뽑는다 */
  function rollPresets() {
    const all = cfg.PRESETS.map((_, i) => i);
    const n = Math.min(cfg.SUGGEST.PRESETS, all.length);

    // 이번에 보여 주던 것을 제외하고 뽑되, 후보가 모자라면 전체에서 채운다
    const fresh = all.filter(i => !presetPicks.includes(i));
    const picked = U.sample(fresh, n);
    if (picked.length < n) {
      picked.push(...U.sample(all.filter(i => !picked.includes(i)), n - picked.length));
    }
    presetPicks = picked;
  }

  /** 고른 성별로 이름을 새로 뽑는다 (이전 추천과 겹치지 않게) */
  function rollNames() {
    if (!nameGender) { namePicks = []; return; }

    const pool = cfg.NAMES[nameGender] || [];
    const n = Math.min(cfg.SUGGEST.NAMES, pool.length);
    const fresh = pool.filter(x => !namePicks.includes(x));

    const picked = U.sample(fresh, n);
    if (picked.length < n) {
      picked.push(...U.sample(pool.filter(x => !picked.includes(x)), n - picked.length));
    }
    namePicks = picked;
  }

  const genderLabel = key => (GENDERS.find(g => g.key === key) || {}).label || "";

  function viewCharacter() {
    const c = draft.char;
    if (!presetPicks.length) rollPresets();

    return `
      <div class="sec-head">
        <span class="sec-title">빠른 시작</span>
        <button class="btn ghost btn-sm" type="button" id="rollPresets"
                aria-label="다른 캐릭터 추천받기">↻ 다른 추천</button>
      </div>
      <div class="preset-grid" id="presetGrid">
        ${presetPicks.map(i => {
          const p = cfg.PRESETS[i];
          return `
          <button class="preset" data-i="${i}">
            <b>${U.esc(p.name)}<span class="preset-sub"> · ${U.esc(p.identity)} ${U.esc(p.age)}</span></b>
            <span>${U.esc(p.traits.join(" · "))}</span>
          </button>`;
        }).join("")}
      </div>

      <div class="sec-head" style="margin-top:18px">
        <span class="sec-title">이름</span>
        ${nameGender ? `
          <button class="btn ghost btn-sm" type="button" id="rollNames"
                  aria-label="${U.esc(genderLabel(nameGender))} 이름 다시 추천받기">↻ 다른 이름</button>` : ""}
      </div>

      <div class="chips" id="genderPick" role="group" aria-label="이름 추천 성별">
        ${GENDERS.map(g => `
          <button class="chip" type="button" data-g="${g.key}"
                  aria-pressed="${nameGender === g.key}">${g.label}</button>`).join("")}
      </div>

      ${nameGender ? `
        <div class="name-row" id="nameRow">
          ${namePicks.map(n => `
            <button class="name-chip" type="button" data-name="${U.esc(n)}"
                    data-identity="${U.esc(genderLabel(nameGender))}"
                    aria-pressed="${c.name === n}">${U.esc(n)}</button>`).join("")}
        </div>
        <div class="hint">누르면 이름과 성별이 아래 입력란에 채워집니다.</div>`
      : `<div class="hint">성별을 먼저 고르면 그에 맞는 이름을 추천해 드려요.</div>`}

      <div class="divider"></div>

      <div class="sec-title">관계 · 상황 <span class="muted-inline">(선택 · 좌우로 넘겨 보세요)</span></div>
      <div class="preset-scroll" id="situGrid">
        ${cfg.SITUATIONS.map((s, i) => `
          <button class="preset situ" data-s="${i}" aria-pressed="${draft.situation === s.key}">
            <b>${s.emoji} ${U.esc(s.name)}</b>
            <span>${U.esc(s.bio.slice(0, 34))}…</span>
          </button>`).join("")}
      </div>
      <div class="hint">
        고르면 배경 설정·말투·성격·첫 인사말과 시작 친밀도가 한 번에 맞춰집니다.
        다른 것을 고르면 이전 상황은 지워지고 새로 적용돼요.
      </div>
      <div class="divider"></div>

      <div class="row">
        <div class="field"><label>이름</label>
          <input type="text" id="fName" value="${U.esc(c.name)}" placeholder="하린"></div>
        <div class="field" style="flex:0 0 88px"><label>나이</label>
          <input type="text" id="fAge" value="${U.esc(c.age)}" placeholder="24"></div>
      </div>
      <div class="field"><label>성별 / 정체성</label>
        <input type="text" id="fIdent" value="${U.esc(c.identity)}" placeholder="여성 / 남성 / 논바이너리 …"></div>
      <div class="field"><label>말투</label>
        <select id="fTone">
          ${cfg.TONES.map(t => `<option ${t === c.tone ? "selected" : ""}>${t}</option>`).join("")}
        </select></div>
      <div class="field"><label>성격 (여러 개 선택 가능)</label>
        <div class="chips" id="traitBox">
          ${cfg.TRAIT_POOL.map(t =>
            `<button class="chip" data-t="${U.esc(t)}" aria-pressed="${c.traits.includes(t)}">${t}</button>`
          ).join("")}
        </div></div>
      <div class="field"><label>배경 설정 / 세계관</label>
        <textarea id="fBio" placeholder="직업, 취미, 성장 배경, 나와의 관계 등 자유롭게">${U.esc(c.bio)}</textarea>
        <div class="hint">여기 쓴 내용이 사진의 옷차림·분위기에도 반영됩니다.</div></div>
      <div class="field"><label>첫 인사말 (선택)</label>
        <input type="text" id="fGreet" value="${U.esc(c.greet)}" placeholder="비워두면 인사말 없이 시작합니다"></div>`;
  }

  function bindCharacterStep() {
    const body = $("obBody");

    body.querySelectorAll("#presetGrid .preset").forEach(btn => {
      btn.onclick = () => {
        draft.char = U.clone(cfg.PRESETS[Number(btn.dataset.i)]);
        draft.situation = null;            // 캐릭터를 새로 고르면 상황은 초기화
        render();
      };
    });

    body.querySelectorAll("#situGrid .preset").forEach(btn => {
      btn.onclick = () => applySituation(cfg.SITUATIONS[Number(btn.dataset.s)]);
    });

    body.querySelector("#rollPresets").onclick = () => {
      collectCharacter();
      rollPresets();
      render();
    };

    body.querySelectorAll("#genderPick .chip").forEach(btn => {
      btn.onclick = () => {
        collectCharacter();
        nameGender = btn.dataset.g;
        namePicks = [];          // 성별이 바뀌었으니 처음부터 다시
        rollNames();
        render();
      };
    });

    body.querySelectorAll("#nameRow .name-chip").forEach(btn => {
      btn.onclick = () => {
        collectCharacter();
        draft.char.name = btn.dataset.name;
        draft.char.identity = btn.dataset.identity;
        render();
      };
    });

    const rollNameBtn = body.querySelector("#rollNames");
    if (rollNameBtn) {
      rollNameBtn.onclick = () => {
        collectCharacter();
        rollNames();
        render();
      };
    }

    body.querySelectorAll("#traitBox .chip").forEach(btn => {
      btn.onclick = () => {
        const trait = btn.dataset.t;
        const i = draft.char.traits.indexOf(trait);
        if (i >= 0) draft.char.traits.splice(i, 1); else draft.char.traits.push(trait);
        btn.setAttribute("aria-pressed", i < 0);
      };
    });
  }

  function collectCharacter() {
    const body = $("obBody");
    const g = id => body.querySelector("#" + id);
    if (!g("fName")) return;

    draft.char.name     = g("fName").value.trim();
    draft.char.age      = g("fAge").value.trim();
    draft.char.identity = g("fIdent").value.trim();
    draft.char.tone     = g("fTone").value;
    draft.char.bio      = g("fBio").value.trim();
    draft.char.greet    = g("fGreet").value.trim();
  }

  /* ---------------- 2. 나 ---------------- */

  function viewUser() {
    const name = U.esc(draft.char.name || "상대");
    return `
      <div class="field"><label>내 이름</label>
        <input type="text" id="fUName" value="${U.esc(draft.user.name)}" placeholder="지훈"></div>
      <div class="field"><label>${name}가 나를 부르는 호칭</label>
        <input type="text" id="fCall" value="${U.esc(draft.user.callMe)}" placeholder="지훈아 / 자기 / 오빠 …"></div>
      <div class="warn">
        대화를 나눌수록 ${name}의 태도가 조금씩 달라집니다. 수치는 보여드리지 않아요 —
        말투와 반응으로 느껴보세요. 대화는 이 브라우저에만 저장됩니다.
      </div>`;
  }

  /* ---------------- 3. 사진 만들기 ---------------- */

  function viewPhoto() {
    const S = st.S;
    const has = App.gallery.hasCharacter;

    if (!S.imageKey) {
      return `
        <div class="warn">
          OPENAI API KEY를 입력하지 않아 프로필 사진을 확인할 수 없습니다.
          지금은 사진 없이 진행하고, 나중에 설정 ⚙️에서 키를 넣으면 만들 수 있어요.
        </div>`;
    }

    const etaAll  = U.duration(U.round10(App.gallery.estimateMs(true) / 1000));
    const etaBase = U.duration(U.round10(App.gallery.estimateMs() / 1000));
    const total   = 2 + App.gallery.expressionCount;

    return `
      <button class="btn ghost" id="btnGen" type="button">
        ${has ? "다시 확인하기" : "상대 프로필 사진 확인하기"}
        <span class="btn-eta">예상 ${etaAll}</span>
      </button>

      <button class="btn ghost" id="btnGenBasic" type="button" style="margin-top:8px">
        테스트용 사진만 생성
        <span class="btn-eta">예상 ${etaBase}</span>
      </button>
      <div class="hint">
        위쪽은 프로필 · 전신과 표정 ${App.gallery.expressionCount}종까지 <b>총 ${total}장</b>을 한 번에 만듭니다.
        아래쪽 테스트용은 <b>프로필과 전신 2장만</b> 만들어, 얼굴과 전신이 같은 사람으로
        나오는지 빠르게 확인할 때 씁니다. 표정이 없으면 대화 중 필요할 때 한 장씩 자동으로 만들어집니다.<br>
        정해 둔 캐릭터 이미지가 있다면 설정 ⚙️의 「캐릭터 기준 이미지」에 올려 두세요.
        그 이미지를 기준으로 같은 캐릭터처럼 생성합니다.
        단, AI 생성 특성상 완전 복제는 보장되지 않습니다.
      </div>
      <div class="gen-status" id="genStatus" role="status" aria-live="polite"></div>

      <div class="img-preview" id="imgPreview">
        ${has ? `
          <figure><img id="pvProfile" alt=""><figcaption>프로필</figcaption></figure>
          <figure><img id="pvFull" class="cutout" alt=""><figcaption>전신</figcaption></figure>` : ""}
      </div>

      <div class="warn">
        프로필 사진(메신저용) · 전신 사진(만났을 때) · 대화 중 바뀔 <b>표정 5종</b>을
        한 번에 준비합니다. 미리 만들어 두기 때문에 대화 중에는 기다림 없이 표정이 바뀝니다.<br>
        총 7장이라 <b>1분 30초쯤</b> 걸리고 그만큼 생성 비용이 듭니다.
        나중에 설정에서도 확인할 수 있어요.
      </div>`;
  }

  /** 저장소에서 미리보기 이미지를 채운다 */
  async function fillPreview(scope) {
    const p = scope.querySelector("#pvProfile");
    const f = scope.querySelector("#pvFull");
    if (p) { const src = await App.gallery.url(App.gallery.K.profile); if (src) p.src = src; }
    if (f) { const src = await App.gallery.url(App.gallery.K.full);    if (src) f.src = src; }
  }

  function bindPhotoStep() {
    const body = $("obBody");
    fillPreview(body);

    const genBtn = body.querySelector("#btnGen");
    if (!genBtn) return;          // 키를 넣지 않아 안내문만 표시된 경우

    const basicBtn = body.querySelector("#btnGenBasic");

    /** 전체 세트 / 테스트용 두 버튼이 같은 흐름을 쓴다 */
    async function run(maker) {
      const status = body.querySelector("#genStatus");

      busy = true;
      App.flow.setBusy("image", true);
      genBtn.disabled = true;
      if (basicBtn) basicBtn.disabled = true;
      $("obNext").disabled = true;

      // 진행률과 남은 시간을 계속 갱신해 준다
      const progress = App.ui.progressTracker(status);

      try {
        await maker(progress.onProgress);
        progress.stop();
        st.flush();
        App.ui.invalidateImages();
        render();   // 미리보기 갱신
      } catch (err) {
        progress.stop("");
        alert(err.message);
      } finally {
        busy = false;
        App.flow.setBusy("image", false);
        $("obNext").disabled = false;

        const scope = $("obBody");
        const g = scope.querySelector("#btnGen");
        const b = scope.querySelector("#btnGenBasic");
        if (g) g.disabled = false;
        if (b) b.disabled = false;
      }
    }

    genBtn.onclick = () => run(App.gallery.makeEverything);
    if (basicBtn) basicBtn.onclick = () => run(App.gallery.makeCharacter);
  }

  /* ---------------- 단계 정의 ---------------- */

  const STEPS = [
    { title: "API 키 연결", sub: "키를 입력하고 「연결 확인」으로 검사해 보세요.", view: viewApiKey, bind: bindApiKeyStep },
    { title: "연인 만들기", sub: "프리셋을 고르거나 직접 설정해 보세요.",      view: viewCharacter, bind: bindCharacterStep },
    { title: "나에 대해",   sub: "상대가 당신을 어떻게 부를지 정해주세요.",    view: viewUser },
    { title: "상대 프로필 사진 확인하기", sub: "어떤 사진이 있는지 찾아서 확인해 봅시다.",
      view: viewPhoto, bind: bindPhotoStep }
  ];

  function render() {
    const meta = STEPS[step];
    $("obTitle").textContent = meta.title;
    $("obSub").textContent   = meta.sub;
    $("obBody").innerHTML    = meta.view();

    // 첫 단계에서는 자리까지 비워 「다음」이 한 줄을 다 쓰게 한다
    // (visibility:hidden으로 두면 90px 자리가 남아 오른쪽에 빈칸이 생긴다)
    $("obBack").hidden      = step === 0;
    $("obNext").textContent = step === STEPS.length - 1 ? "대화 시작하기" : "다음";

    if (meta.bind) meta.bind();
    $("obBody").scrollTop = 0;
  }

  /* ---------------- 단계 이동 ---------------- */

  function back() {
    if (busy) return;
    if (step === 1) collectCharacter();
    step = Math.max(0, step - 1);
    render();
  }

  function next() {
    if (busy) return;
    const body = $("obBody");

    if (step === 0) {
      const key = body.querySelector("#fKey").value.trim();
      if (!key) { alert("ANTHROPIC API 키를 입력해 주세요."); return; }
      draft.apiKey  = key;
      draft.imageKey = body.querySelector("#fImgKey").value.trim();
    }

    if (step === 1) {
      collectCharacter();
      if (!draft.char.name) { alert("연인의 이름을 입력해 주세요."); return; }
    }

    if (step === 2) {
      draft.user.name   = body.querySelector("#fUName").value.trim();
      draft.user.callMe = body.querySelector("#fCall").value.trim();
      commitDraft();          // 사진 단계는 실제 상태를 읽으므로 여기서 확정
    }

    if (step === 3) {
      finish();
      return;
    }

    step++;
    render();
  }

  /** draft를 실제 상태에 반영 (변경을 한 묶음으로 처리) */
  function commitDraft() {
    let firstTime = false;

    st.update(S => {
      S.apiKey   = draft.apiKey;
      S.imageKey = draft.imageKey;
      S.user     = draft.user;

      // 이미지는 gallery(저장소)가 관리하므로 여기서는 빈 자리만 둔다
      S.char = Object.assign({}, draft.char, { images: { profile: "", full: "" } });

      // 관계·상황 프리셋을 골랐다면 시작 친밀도도 함께 맞춘다
      if (draft.situation) S.affection = U.clamp(draft.affection, 0, 100);

      if (S.messages.length === 0) {
        firstTime = true;
        if (S.char.greet) {
          S.messages.push({ role: "assistant", text: S.char.greet, ts: App.clock.now() });
        }
      }
    });

    if (firstTime) {
      const sit = draft.situation
        ? (cfg.SITUATIONS.find(s => s.key === draft.situation) || {}).name
        : null;
      App.memory.addEvent("첫 만남",
        sit ? `${st.S.char.name}와 '${sit}' 관계로 이야기를 시작했다`
            : `${st.S.char.name}와 처음 이야기를 나눴다`);
    }

    st.flush();
  }

  function finish() {
    st.flush();
    $("scOnboard").hidden = true;
    App.flow.dispatch(App.flow.E.ONBOARDING_CLOSED, {});
    App.ui.renderAll();
    App.chat.setInputEnabled(true);
    $("input").focus();
  }

  /* ---------------- 공개 API ---------------- */

  App.onboarding = {
    start() {
      draft.apiKey   = st.S.apiKey;
      draft.imageKey = st.S.imageKey;
      draft.user     = U.clone(st.S.user);
      draft.char      = U.clone(st.S.char);
      delete draft.char.images;           // 이미지는 draft가 아니라 상태에서 관리
      draft.affection = st.S.affection;
      draft.situation = null;

      // 시작할 때마다 새로운 추천을 보여 준다
      presetPicks = [];
      nameGender  = null;
      namePicks   = [];

      step = 0;
      busy = false;
      $("scOnboard").hidden = false;
      App.flow.dispatch(App.flow.E.ONBOARDING_OPENED, {});
      render();
    },

    bind() {
      $("obBack").onclick = back;
      $("obNext").onclick = next;
    }
  };

})(window.App);
