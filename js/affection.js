/* ==========================================================================
   affection.js — 메타 태그 파싱 + 호감도 반영

   모델은 답변 마지막 줄에 다음 형태의 태그를 붙인다:
     [[emotion:설렘|affection:+2]]
     [[emotion:설렘|affection:+3|action:meet|place:한강 공원]]
     [[emotion:졸림|affection:+1|wait:8h]]

   본문 안에 대괄호 두 개가 우연히 들어가도 오작동하지 않도록
   "마지막 줄에 있는 태그"만 메타로 인정한다.
   호감도 수치는 화면에 노출하지 않고 캐릭터 태도 결정에만 쓴다.
   ========================================================================== */
(function (App) {
  "use strict";

  const st = App.state;
  const U  = App.utils;

  // 문자열 맨 끝(뒤 공백 허용)에 홀로 있는 [[...]] 만 인정
  const TAIL_META_RE = /\n?[ \t]*\[\[([^\[\]]*)\]\][ \t]*$/;

  /** "a:1|b:2" → { a:"1", b:"2" } */
  function parseFields(body) {
    const out = {};
    for (const part of body.split("|")) {
      const i = part.indexOf(":");
      if (i < 0) continue;
      const key = part.slice(0, i).trim().toLowerCase();
      const val = part.slice(i + 1).trim();
      if (key) out[key] = val;
    }
    return out;
  }

  /** 메타 태그로 볼 수 있는 내용인가 (본문 속 대괄호와 구분) */
  function looksLikeMeta(fields) {
    return Object.prototype.hasOwnProperty.call(fields, "emotion") ||
           Object.prototype.hasOwnProperty.call(fields, "affection");
  }

  App.affection = {
    /**
     * 스트리밍 중 화면에 보여줄 텍스트.
     * 아직 닫히지 않은 "[[" 이후는 잘라내 사용자에게 노출하지 않는다.
     * 이미 닫힌 태그가 문장 중간에 있으면 본문으로 보고 그대로 둔다.
     */
    visible(raw) {
      const open = raw.lastIndexOf("[[");
      if (open < 0) return raw.trimEnd();

      // 마지막 "[["가 아직 닫히지 않았다면 그 앞까지만 보여 준다
      const closed = raw.indexOf("]]", open) >= 0;
      if (!closed) return raw.slice(0, open).trimEnd();

      // 닫혀 있고 그게 문자열 끝의 메타 태그라면 감춘다
      const m = raw.match(TAIL_META_RE);
      if (m && looksLikeMeta(parseFields(m[1]))) {
        return raw.slice(0, m.index).trimEnd();
      }
      return raw.trimEnd();
    },

    /**
     * 완성된 응답을 본문 / 감정 / 호감도 / 행동 / 시간으로 분리한다.
     * @returns {{ text:string, emotion:string|null, delta:number,
     *             action:string|null, place:string|null, wait:string|null }}
     */
    parse(raw) {
      const empty = { emotion: null, delta: 0, action: null, place: null, wait: null };
      const m = raw.match(TAIL_META_RE);

      if (!m || !looksLikeMeta(parseFields(m[1]))) {
        // 태그가 없거나 잘린 경우 — 끝에 열려만 있는 대괄호는 제거
        const open = raw.lastIndexOf("[[");
        const cut = (open >= 0 && raw.indexOf("]]", open) < 0) ? raw.slice(0, open) : raw;
        return Object.assign({ text: cut.trim() }, empty);
      }

      const f = parseFields(m[1]);
      const action = (f.action || "").toLowerCase();

      return {
        text: raw.slice(0, m.index).trim(),
        emotion: f.emotion || null,
        delta: U.clamp(parseInt(f.affection, 10) || 0, -5, 5),
        action: (action === "meet" || action === "leave") ? action : null,
        place: f.place || null,
        wait: f.wait || null      // 이 턴 뒤에 흘려보낼 시간 ("30m", "2h", "1d", "0")
      };
    },

    /**
     * 파싱 결과를 상태에 반영한다. 저장은 호출자가 담당.
     * @returns {number} 실제로 적용된 변화량
     */
    apply(emotion, delta) {
      const S = st.S;
      if (emotion) S.mood = emotion;

      const before = S.affection;
      S.affection = U.clamp(before + delta, 0, 100);
      return S.affection - before;
    }
  };

})(window.App);
