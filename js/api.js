/* ==========================================================================
   api.js — Claude API 호출 (스트리밍 / 단발)

   브라우저에서 직접 호출하므로 anthropic-dangerous-direct-browser-access 헤더를 쓴다.
   ⚠️ API 키가 네트워크 요청에 그대로 실린다. 로컬 개인 사용 전용이며,
      배포하려면 키를 감추는 백엔드 프록시가 필요하다 (README 참고).
   ========================================================================== */
(function (App) {
  "use strict";

  const cfg = App.config;
  const st  = App.state;

  let abortCtl = null;

  /* ---------------- 공통 ---------------- */

  function headers() {
    return {
      "content-type": "application/json",
      "x-api-key": st.S.apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    };
  }

  /** 실패 응답 본문에서 사람이 읽을 메시지 뽑기 */
  async function readError(res) {
    try {
      const j = await res.json();
      return (j && j.error && j.error.message) ? j.error.message : JSON.stringify(j);
    } catch (e) {
      try { return await res.text(); } catch (e2) { return ""; }
    }
  }

  /* ---------------- SSE 파싱 ---------------- */

  /** SSE 블록 하나(이벤트 하나) 처리 */
  function handleBlock(block, ctx, onDelta) {
    for (const line of block.split("\n")) {
      if (!line.startsWith("data:")) continue;

      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;

      let ev;
      try { ev = JSON.parse(payload); } catch (e) { continue; }

      if (ev.type === "content_block_delta" && ev.delta && ev.delta.type === "text_delta") {
        ctx.full += ev.delta.text;
        onDelta(ctx.full);
      } else if (ev.type === "message_delta") {
        if (ev.delta && ev.delta.stop_reason) ctx.stopReason = ev.delta.stop_reason;
      } else if (ev.type === "error") {
        throw new Error((ev.error && ev.error.message) || "스트리밍 중 오류가 발생했습니다.");
      }
    }
  }

  /** 스트림을 끝까지 읽으며 델타를 넘긴다 */
  async function drain(body, onDelta) {
    const reader  = body.getReader();
    const decoder = new TextDecoder();
    const ctx     = { full: "", stopReason: null };
    let buf = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        // CRLF(\r\n\r\n) 구분자도 받아들이도록 개행을 통일한다
        buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");

        let sep;
        while ((sep = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, sep);
          buf = buf.slice(sep + 2);
          handleBlock(block, ctx, onDelta);
        }
      }

      // 마지막 블록이 구분자 없이 끝났을 수 있다
      buf += decoder.decode();
      if (buf.trim()) handleBlock(buf, ctx, onDelta);
    } finally {
      try { reader.releaseLock(); } catch (e) { /* 이미 닫힘 */ }
    }

    return ctx;
  }

  /* ---------------- 공개 API ---------------- */

  App.api = {
    /**
     * 키가 실제로 쓸 수 있는지 확인한다.
     * 모델 목록만 조회하므로 토큰을 쓰지 않는다. 키 값은 어디에도 노출하지 않는다.
     * @param {string} key 확인할 키 (아직 저장되지 않은 입력값이어도 됨)
     * @returns {Promise<string>} 성공 시 안내 문구
     */
    async testKey(key) {
      const k = String(key || "").trim();
      if (!k) throw new Error("ANTHROPIC API 키를 입력해 주세요.");

      let res;
      try {
        res = await fetch(`${cfg.MODELS_URL}?limit=1`, {
          headers: {
            "x-api-key": k,
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true"
          }
        });
      } catch (e) {
        throw new Error(App.utils.describeNetworkError(e));
      }

      if (!res.ok) throw new Error(App.utils.describeHttp(res.status, "Anthropic"));
      return "연결됨 · 대화를 시작할 수 있습니다.";
    },

    /**
     * 답변을 스트리밍으로 받는다.
     * @param {(partial:string)=>void} onDelta 지금까지 누적된 원문(메타 태그 포함)
     * @returns {Promise<{full:string, stopReason:string|null}>}
     */
    async send(onDelta) {
      if (!st.S.apiKey) throw new Error("ANTHROPIC API 키가 없습니다.");

      const ctl = new AbortController();
      abortCtl = ctl;

      try {
        const res = await fetch(cfg.API_URL, {
          method: "POST",
          signal: ctl.signal,
          headers: headers(),
          body: JSON.stringify({
            model: cfg.MODEL,
            max_tokens: cfg.MAX_TOKENS,
            system: App.prompt.systemBlocks(),
            messages: App.memory.messagesForApi(),
            thinking: { type: "adaptive" },
            output_config: { effort: cfg.EFFORT },
            stream: true
          })
        });

        if (!res.ok) throw new Error(`API 오류 ${res.status}\n${await readError(res)}`);
        if (!res.body) throw new Error("응답 본문을 받지 못했습니다. 네트워크 상태를 확인해 주세요.");

        return await drain(res.body, onDelta);
      } finally {
        // 성공/실패/중단 어느 경로로 빠져나가도 반드시 정리
        if (abortCtl === ctl) abortCtl = null;
      }
    },

    /**
     * 스트리밍 없이 한 번에 받는다 (요약 등 내부 작업용).
     * @param {{system?:string, messages:Array, maxTokens?:number, outputConfig?:object, model?:string}} opts
     * @returns {Promise<string>} 첫 번째 텍스트 블록
     */
    async once(opts) {
      if (!st.S.apiKey) throw new Error("ANTHROPIC API 키가 없습니다.");

      const body = {
        model: opts.model || cfg.MODEL,
        max_tokens: opts.maxTokens || 2048,
        messages: opts.messages,
        thinking: { type: "adaptive" },
        output_config: Object.assign({ effort: "low" }, opts.outputConfig || {})
      };
      if (opts.system) body.system = opts.system;

      const res = await fetch(cfg.API_URL, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(body)
      });

      if (!res.ok) throw new Error(`API 오류 ${res.status}\n${await readError(res)}`);

      const json = await res.json();
      if (json.stop_reason === "refusal") throw new Error("요청이 거부되었습니다.");

      const block = (json.content || []).find(b => b.type === "text");
      return block ? block.text : "";
    },

    /** 진행 중인 스트리밍 중단 */
    abort() {
      if (abortCtl) abortCtl.abort();
    },

    get busy() { return abortCtl !== null; }
  };

})(window.App);
