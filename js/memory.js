/* ==========================================================================
   memory.js — 장기 기억

   최근 메시지만 보내면 오래된 이야기가 통째로 사라진다. 네 층으로 나눈다.

     summary             지금까지의 흐름을 압축한 문단
     userMemory          사용자의 취향·이름·자주 언급한 것·일정 (짧은 문장들)
     relationshipEvents  첫 만남·약속·데이트·다툼·화해 같은 관계 사건
     recentMessages      아직 요약하지 않은 최근 원문

   관계 이벤트는 두 경로로 쌓인다.
     · 앱이 확실히 아는 것(약속·데이트 시작)은 그 자리에서 바로 기록
     · 대화 속에서만 드러나는 것(다툼·화해·고백)은 요약할 때 모델이 뽑아냄

   벡터DB나 외부 저장소는 쓰지 않는다. 전부 localStorage 안에 있다.
   ========================================================================== */
(function (App) {
  "use strict";

  const cfg = App.config;
  const st  = App.state;

  let running = false;

  /** API로 보낼 수 있는 실제 대화만 (장면 안내·사진 카드 제외) */
  function isReal(m) { return !m.kind; }

  const SUMMARY_SYSTEM = `당신은 대화 기록을 압축하는 도구입니다. 롤플레이에 참여하지 마세요.
주어진 것은 사용자와 가상의 연인 캐릭터가 나눈 대화입니다.
다음 JSON 형식으로만 답하세요.

{
  "summary": "지금까지의 관계 흐름을 3~6문장으로. 기존 요약이 주어지면 그것을 포함해 하나로 다시 씁니다.",
  "memory": ["사용자에 대해 기억할 짧은 사실", "..."],
  "events": [{ "kind": "약속", "text": "한 문장 설명" }]
}

규칙
- 한국어로 씁니다.
- summary에는 관계에 영향을 준 일을 남기고 잡담은 버립니다.
- memory는 사용자의 이름·직업·취향·일정·고민처럼 나중에 언급하면 좋을 것만. 한 항목은 한 문장.
- events의 kind는 다음 중 하나만 씁니다: 첫 만남, 약속, 데이트, 다툼, 화해, 고백, 선물, 소식.
  관계에 실제로 영향을 준 사건만 담고, 없으면 빈 배열로 둡니다.
- 추측하지 말고 대화에 실제로 나온 것만 적습니다.`;

  /** 요약 대상 구간을 한 덩어리 텍스트로 */
  function transcriptOf(list) {
    const name = st.S.char.name || "상대";
    const me = st.S.user.name || "나";
    return list.map(m => `${m.role === "user" ? me : name}: ${m.text}`).join("\n");
  }

  /**
   * 모델이 JSON만 답하도록 요청해도 설명 문장을 덧붙이는 경우가 있다.
   * 그대로 파싱해 보고, 실패하면 첫 { 부터 마지막 } 까지만 잘라 한 번 더 시도한다.
   * @returns {object|null}
   */
  function parseJson(raw) {
    const text = String(raw || "");
    try { return JSON.parse(text); } catch (e) { /* 아래에서 다시 시도 */ }

    const from = text.indexOf("{");
    const to   = text.lastIndexOf("}");
    if (from < 0 || to <= from) return null;

    try { return JSON.parse(text.slice(from, to + 1)); }
    catch (e) { return null; }
  }

  /** 이벤트 한 줄 표기 */
  function eventLine(e) {
    const when = new Date(e.at).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" });
    return `- (${when}) [${e.kind}] ${e.text}`;
  }

  App.memory = {
    /**
     * API에 보낼 messages 배열.
     * 요약이 끝난 구간은 빼고, 그 뒤 최근 대화만 보낸다.
     */
    messagesForApi() {
      const S = st.S;
      const real = S.messages.filter(isReal);

      // summarizedUpTo는 전체 messages 기준이므로 실제 대화 기준으로 환산
      const skipped = S.messages.slice(0, S.memory.summarizedUpTo).filter(isReal).length;

      return real
        .slice(skipped)
        .slice(-cfg.HISTORY_TURNS)
        .map(m => ({ role: m.role, content: m.text }));
    },

    /** 시스템 프롬프트에 끼워 넣을 기억 블록 (없으면 빈 문자열) */
    contextBlock() {
      const mem = st.S.memory;
      const parts = [];

      if (mem.summary) {
        parts.push(`지금까지의 이야기:\n${mem.summary}`);
      }
      if (mem.userMemory.length) {
        parts.push(`${st.S.user.name || "상대"}에 대해 기억하고 있는 것:\n` +
                   mem.userMemory.map(f => `- ${f}`).join("\n"));
      }
      if (mem.relationshipEvents.length) {
        const recent = mem.relationshipEvents.slice(-12);
        parts.push(`둘 사이에 있었던 일:\n${recent.map(eventLine).join("\n")}`);
      }
      return parts.join("\n\n");
    },

    /**
     * 관계 이벤트를 기록한다. 같은 내용이 연달아 들어오면 무시한다.
     * @param {string} kind 첫 만남 / 약속 / 데이트 / 다툼 / 화해 / 고백 / 선물 / 소식
     * @param {string} text 한 문장 설명
     */
    addEvent(kind, text) {
      const t = String(text || "").trim();
      if (!t) return;

      st.update(s => {
        const list = s.memory.relationshipEvents;
        const last = list[list.length - 1];
        if (last && last.kind === kind && last.text === t) return;   // 중복 방지

        list.push({ at: App.clock.now(), kind, text: t });
        if (list.length > cfg.MEMORY.MAX_EVENTS) {
          s.memory.relationshipEvents = list.slice(-cfg.MEMORY.MAX_EVENTS);
        }
      });
    },

    /** 아직 요약하지 않은 메시지 수 */
    get pendingCount() {
      return Math.max(0, st.S.messages.length - st.S.memory.summarizedUpTo);
    },

    /** 요약이 필요한 상황인가 */
    get needsSummary() {
      return cfg.MEMORY.ENABLED &&
             !running &&
             Boolean(st.S.apiKey) &&
             App.memory.pendingCount > cfg.MEMORY.SUMMARIZE_AFTER;
    },

    /**
     * 조건이 맞으면 오래된 구간을 요약하고 기억을 갱신한다.
     * 실패해도 대화에는 영향을 주지 않는다 (조용히 넘어감).
     *
     * chat.js가 await 없이 부르므로, 요약이 도는 동안 사용자가 되돌리기·재생성·
     * 삭제를 할 수 있다. 그러면 이미 사라진 대화를 기준으로 한 요약이 나중에
     * 덮어써진다. 시작 시점을 기억해 두었다가 끝나기 직전에 비교하고,
     * 대화가 짧아졌거나 요약 지점이 바뀌었으면 결과를 버린다.
     */
    async maybeSummarize() {
      if (!App.memory.needsSummary) return false;

      const S = st.S;
      const from = S.memory.summarizedUpTo;
      const to   = Math.max(from, S.messages.length - cfg.MEMORY.KEEP_RECENT);

      const chunk = S.messages.slice(from, to).filter(isReal);
      if (chunk.length < 4) return false;

      const startLen  = S.messages.length;
      const startUpTo = from;

      running = true;
      try {
        const prior = S.memory.summary ? `기존 요약:\n${S.memory.summary}\n\n` : "";

        const raw = await App.api.once({
          model: cfg.MEMORY.MODEL,
          maxTokens: 1800,
          system: SUMMARY_SYSTEM,
          messages: [{
            role: "user",
            content: `${prior}새로 요약할 대화:\n${transcriptOf(chunk)}`
          }],
          outputConfig: {
            format: {
              type: "json_schema",
              schema: {
                type: "object",
                properties: {
                  summary: { type: "string" },
                  memory: { type: "array", items: { type: "string" } },
                  events: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: { kind: { type: "string" }, text: { type: "string" } },
                      required: ["kind", "text"],
                      additionalProperties: false
                    }
                  }
                },
                required: ["summary", "memory", "events"],
                additionalProperties: false
              }
            }
          }
        });

        // 대화가 그새 바뀌었으면(되돌리기·재생성·삭제) 이 결과는 버린다.
        // 새 메시지가 더 쌓인 것은 문제가 없으므로 길이가 줄었을 때만 막는다.
        if (st.S.messages.length < startLen || st.S.memory.summarizedUpTo !== startUpTo) {
          console.warn("[memory] 요약 중 대화가 바뀌어 결과를 버립니다.");
          return false;
        }

        const parsed = parseJson(raw);
        if (!parsed) {
          console.warn("[memory] 요약 응답을 JSON으로 읽지 못했습니다.");
          return false;
        }

        const facts  = Array.isArray(parsed.memory) ? parsed.memory : [];
        const events = Array.isArray(parsed.events) ? parsed.events : [];
        const at = chunk.length ? chunk[chunk.length - 1].ts : App.clock.now();

        st.update(s => {
          s.memory.summary = String(parsed.summary || s.memory.summary);
          s.memory.summarizedUpTo = to;

          // 사용자 정보 — 중복 없이 합치고 최근 것 위주로 상한 유지
          const merged = s.memory.userMemory
            .concat(facts.map(f => String(f).trim()).filter(Boolean));
          s.memory.userMemory = Array.from(new Set(merged)).slice(-cfg.MEMORY.MAX_USER_MEMORY);

          // 관계 이벤트 — 같은 문장은 넣지 않는다
          const seen = new Set(s.memory.relationshipEvents.map(e => e.text));
          for (const e of events) {
            const text = String(e.text || "").trim();
            if (!text || seen.has(text)) continue;
            seen.add(text);
            s.memory.relationshipEvents.push({ at, kind: String(e.kind || "소식"), text });
          }
          if (s.memory.relationshipEvents.length > cfg.MEMORY.MAX_EVENTS) {
            s.memory.relationshipEvents =
              s.memory.relationshipEvents.slice(-cfg.MEMORY.MAX_EVENTS);
          }
        });

        return true;
      } catch (e) {
        console.warn("[memory] 요약 실패 — 다음 기회에 다시 시도합니다.", e);
        return false;
      } finally {
        running = false;
      }
    },

    /** 되돌리기 등으로 대화가 짧아졌을 때 요약 지점을 맞춘다 */
    clampTo(length) {
      st.update(s => {
        if (s.memory.summarizedUpTo > length) s.memory.summarizedUpTo = length;
      });
    },

    /** 기억 초기화 (대화 삭제 시 함께 호출) */
    clear() {
      st.update(s => {
        s.memory.summary = "";
        s.memory.summarizedUpTo = 0;
        s.memory.userMemory = [];
        s.memory.relationshipEvents = [];
      });
    }
  };

})(window.App);
