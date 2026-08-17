/* ==========================================================================
   image.js — OpenAI 이미지 생성
   프롬프트 조립 + generations/edits 호출 + 축소·WebP 변환까지만 담당한다.
   무엇을 언제 만들지(캐시 판단)는 gallery.js가 결정한다.

   캐릭터의 생김새는 프롬프트가 아니라 "캐릭터 기준 이미지"가 정한다.
   기준 이미지가 등록되어 있으면 얼굴·헤어·피부톤·체형·복장·신발은 전부 거기서
   가져오고, 프롬프트는 바꿔도 되는 것(표정·시선·분위기·자세·구도·배경·조명)만
   지시한다. 성격은 표정과 분위기에만 반영하고 외모에는 관여하지 않는다.

   프롬프트는 네 가지만 지킨다. 그 밖의 세부 연출은 두지 않는다.
     1) 같은 캐릭터처럼 보일 것
     2) 실사 사진처럼 보일 것
     3) 노출·성적 포즈·로고·텍스트가 없을 것
     4) 전신과 표정은 투명 배경일 것
   ========================================================================== */
(function (App) {
  "use strict";

  const cfg = App.config.IMAGE;
  const LOOKS = App.config.TRAIT_LOOKS;
  const st = App.state;
  const U  = App.utils;

  /* ---------------- 인물 묘사 ---------------- */

  function genderPhrase(identity) {
    const s = String(identity || "");
    if (/여성|여자|female|woman|girl/i.test(s)) return "woman";
    if (/남성|남자|male|man|boy/i.test(s))      return "man";
    if (s.trim()) return "androgynous person";
    return "person";
  }

  function agePhrase(age) {
    const n = parseInt(String(age).replace(/[^0-9]/g, ""), 10);
    if (!n || n < 15 || n > 90) return "in their twenties";
    return `${n} years old`;
  }

  /**
   * 성격 → 표정·눈빛·분위기·자세. (최대 3개)
   * 얼굴 구조·헤어·복장·체형에는 관여하지 않는다는 점을 프롬프트에 못박는다.
   */
  function moodPhrase() {
    const looks = (st.S.char.traits || []).map(t => LOOKS[t]).filter(Boolean).slice(0, 3);
    const body = looks.length ? looks.join(", ") : "a natural relaxed expression";
    return `Personality shows only in expression, gaze, mood and posture: ${body}. ` +
           "Personality must never change the face structure, hairstyle, outfit, shoes or build.";
  }

  /** 기준 이미지가 없을 때만 쓰는 최소한의 인물 설명 (외모 지시는 두지 않는다) */
  function subject() {
    const c = st.S.char;
    return `A fictional Korean ${genderPhrase(c.identity)} ${agePhrase(c.age)}. ` +
           "Ordinary everyday clothing.";
  }

  /* ---------------- 고정 규칙 ---------------- */

  /** 기준 이미지를 성별별로 나눠 두기 위한 키 */
  function genderKey(identity) {
    const g = genderPhrase(identity === undefined ? st.S.char.identity : identity);
    return g === "woman" ? "female" : g === "man" ? "male" : "neutral";
  }

  /**
   * 키(cm). 입력받지 않고 성별과 성격으로 정한다.
   * 성격 점수의 평균을 성별 범위에 매핑하므로 같은 설정이면 늘 같은 값이 나온다.
   */
  function heightCm() {
    const B = App.config.BODY;
    const range = B.RANGE[genderKey()] || B.RANGE.neutral;
    const min = range[0], max = range[1];

    const scores = (st.S.char.traits || [])
      .map(t => B.TRAIT_HEIGHT[t])
      .filter(v => typeof v === "number");

    const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
    const mid = (min + max) / 2;

    return Math.round(U.clamp(mid + avg * ((max - min) / 2), min, max));
  }

  /**
   * 전신에서 지킬 키와 비율.
   * 머리 크기(HEADS)와 다리 길이(LEG_RATIO)를 따로 지시한다.
   * 한 덩어리로 말하면 모델이 다리를 늘리는 대신 머리를 줄여 버려서,
   * 얼굴 비율은 그대로 두라는 조건을 따로 못박아 둔다.
   * 모델이 기본적으로 다리를 짧게 그리는 경향이 있어 금지형까지 붙인다.
   */
  function proportionPhrase() {
    const B = App.config.BODY;
    const legPct = Math.round(B.LEG_RATIO * 100);

    return [
      `Body scale: approximately ${heightCm()} cm tall, ` +
        `with a ${B.HEADS}-head-tall proportion — a small head and a long neck.`,
      "Long lower body: the natural waist sits high on the torso, the torso is short, " +
        `and the legs are noticeably long — the distance from the floor to the hip joint is ` +
        `about ${legPct}% of the total height, with long thighs and long shins.`,
      "Lengthen the legs, not the head — keep the head size and the face proportion exactly as they are.",
      "Do not shorten the legs, do not lengthen the torso, do not enlarge the head, " +
        "and do not compress the figure."
    ].join(" ");
  }

  const MODESTY =
    "Everyday look. A cropped hem showing a little of the waistline is fine. " +
    "No cleavage, no bare chest, no visible underwear, no swimwear. " +
    "No sexualised or suggestive posing.";

  /**
   * AI로 만든 티가 나지 않게 하는 조건.
   * "사진처럼"만으로는 부족해서, 실제 사진에는 있고 생성 이미지에는 없는
   * 결점들(모공·잔머리·옷 주름·초점 흔들림·노이즈)을 직접 요구한다.
   */
  const REALISM = [
    "This is a real photograph taken on a phone by a friend — not a generated, rendered or retouched image.",
    "Visible skin texture: pores, fine lines, slightly uneven tone, a few small blemishes or moles.",
    "Natural hair with stray strands out of place. Real fabric with actual creases and wrinkles.",
    "Slightly imperfect framing and focus, natural white balance, mild sensor noise.",
    "Asymmetric, ordinary features — not a symmetrical idealised face.",
    "No beauty filter, no skin smoothing, no glossy or waxy skin, no glamour rim lighting.",
    "No illustration, no 3D render, no CGI, no airbrushed studio retouching."
  ].join(" ");

  const NO_MARKS = "No text, no watermark, no logo.";

  /** 참고 이미지 없이 새로 만들 때 — 실존 인물을 닮지 않게 한다 */
  const SAFETY =
    "Completely fictional person who must not resemble any real or public figure. " + NO_MARKS;

  /** 전신·표정에서 반드시 지켜야 하는 조건 */
  const TRANSPARENT =
    "The subject must be fully isolated on a transparent background — no scenery, no floor, no shadow.";

  function contextHint() {
    const bio = cleanPromptText(st.S.char.bio, 300);
    return bio
      ? `Character background — use for mood only, never for appearance or clothing: ${bio}`
      : "";
  }

  /**
   * 모델 응답이나 사용자 입력이 그대로 들어오므로 길이와 공백을 정리한다.
   * @param {string} text
   * @param {number} max
   */
  function cleanPromptText(text, max) {
    return String(text || "").replace(/\s+/g, " ").trim().slice(0, max);
  }

  /**
   * 캐릭터 기준 이미지 규칙.
   * 등록된 이미지가 이 캐릭터의 정본이다. 생김새는 전부 거기서 가져오고,
   * 프롬프트는 바꿔도 되는 것만 지시한다. 외모·복장 텍스트를 함께 넣으면
   * 이미지와 충돌해 모델이 캐릭터를 다시 디자인하므로 넣지 않는다.
   */
  const CANONICAL = [
    "Use the provided reference images as the canonical character reference.",
    "Keep the same character identity: the same face and face shape,",
    "the same impression of the eyes, nose and mouth,",
    "the same hairstyle and hair colour, the same skin tone,",
    "the same body shape and build, the same outfit, the same shoes,",
    "and the same overall silhouette.",
    // 여러 장을 넘기면 옷 색·소품이 조금씩 다를 수 있다. 그때 모델이 매번
    // 다르게 고르지 않도록 첫 장을 기준으로 삼게 한다.
    "If the reference images disagree on any detail of the clothing, colour or accessories,",
    "follow the FIRST reference image and ignore the others for that detail.",
    "Do not add accessories that are not in the first reference image.",
    "Only change expression, gaze, mood, hand position, pose, camera framing, background and lighting.",
    "Do not redesign the character: do not rebuild the face as a new person,",
    "do not change the hairstyle, the clothes, the shoes, the build, the age or the gender.",
    "No excessive beautification. No idol, editorial or fashion-model reinterpretation."
  ].join(" ");

  /**
   * 인물 사진이 공통으로 쓰는 규칙. 무엇이 캐릭터의 정본인지에 따라 갈린다.
   * @param {"canonical"|"derive"|"fresh"} mode
   *   canonical — 캐릭터 기준 이미지가 정본 (기준 이미지를 함께 넘긴 경우)
   *   derive    — 함께 넘긴 이미지 한 장이 정본 (프로필에서 파생·표정 교체)
   *   fresh     — 정본이 없어 설정만으로 새로 만드는 경우
   */
  function baseRules(mode) {
    const rules = [];
    if (mode === "canonical") rules.push(CANONICAL);
    if (mode === "fresh")     rules.push(subject());

    rules.push(moodPhrase(), MODESTY, REALISM);
    rules.push(mode === "fresh" ? SAFETY : NO_MARKS);
    rules.push(contextHint());

    return rules.filter(Boolean).join("\n");
  }

  /* ---------------- 프롬프트 ---------------- */

  /** 프로필 사진의 구도 — 기준 이미지가 있든 없든 같다 */
  const PROFILE_FRAMING =
    "A natural, realistic profile photo. Upper body and face, facing the camera, " +
    "focus on the face. Plain simple background.";

  function profilePrompt() {
    return [PROFILE_FRAMING, baseRules("fresh")].join("\n");
  }

  /** 기준 이미지가 있을 때의 프로필 */
  function profileFromReferencePrompt() {
    return [
      "All attached images show the SAME character.",
      "A profile photo of that same character.",
      PROFILE_FRAMING,
      "Keep the face, hairstyle, skin tone and outfit identical to the reference images.",
      baseRules("canonical")
    ].join("\n");
  }

  /** 전신 사진의 구도와 빛 — 자세와 구도는 바꿔도 되는 영역이다 */
  const FULL_BODY_POSE =
    "Whole body visible from the top of the head to the feet, with the shoes fully in frame. " +
    "Standing relaxed with weight on one leg, hands loose at the sides or resting in the front pockets, " +
    "looking slightly off to the side rather than at the lens. " +
    // 카메라를 허리 아래에서 잡으면 왜곡 없이 다리가 길어 보인다
    "Camera held low, a little below waist height and angled very slightly upward. " +
    "Natural daylight from one side.";

  /** 기준 이미지 없이 전신을 만들 때 */
  function fullBodyPrompt() {
    return [
      "A natural, realistic full-body photo.",
      FULL_BODY_POSE,
      TRANSPARENT,
      baseRules("fresh"),
      proportionPhrase()
    ].join("\n");
  }

  /**
   * 프로필 한 장에서 파생. 기준 이미지가 없거나, 여러 장을 함께 넘기지
   * 못했을 때 쓴다. 이때는 첨부된 프로필이 곧 정본이다.
   */
  function fullBodyFromProfilePrompt() {
    return [
      "Full-body photo of the SAME CHARACTER as in the attached image.",
      "Keep the same face, hairstyle, hair colour, skin tone, outfit, shoes, build, age and gender. " +
        "Do not rebuild the face, beautify or slim down.",
      FULL_BODY_POSE,
      TRANSPARENT,
      baseRules("derive"),
      proportionPhrase()
    ].join("\n");
  }

  /** 기준 이미지 + 프로필을 함께 넘겨 전신을 만든다 */
  function fullBodyFromReferencePrompt() {
    return [
      "All attached images show the SAME character.",
      "A full-body photo of that same character.",
      "Keep the outfit and the shoes exactly as they are in the reference images.",
      "Keep the same body shape and silhouette as in the reference images.",
      FULL_BODY_POSE,
      TRANSPARENT,
      baseRules("canonical"),
      proportionPhrase()
    ].join("\n");
  }

  /** 표정만 교체 — 캐릭터를 다시 그리지 않도록 짧게 유지한다 */
  function expressionPrompt(emotion) {
    return [
      `Change ONLY the facial expression and the gaze of this character to: ${emotion.prompt}.`,
      "Keep the same face and face shape, the same hairstyle and hair colour, the same skin tone, " +
        "the same outfit, the same shoes, the same body, the same pose, the same framing and the same lighting.",
      "Do not retouch, beautify or redesign the character.",
      TRANSPARENT,
      REALISM
    ].join("\n");
  }

  function backgroundPrompt(place) {
    return [
      `A real photo of this place: ${cleanPromptText(place, 60)}.`,
      "No people. Vertical composition. Simple enough to place a person in front of it.",
      REALISM,
      "No text, no watermark, no logo."
    ].join("\n");
  }

  /* ---------------- 이미지 후처리 ---------------- */

  /** 이미지 주소 → 축소된 WebP Blob (투명도 유지) */
  function shrinkSource(src, maxW, maxH, revoke) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const done = () => { if (revoke) URL.revokeObjectURL(src); };

      img.onload = async () => {
        done();
        const ratio = Math.min(maxW / img.width, maxH / img.height, 1);
        const w = Math.round(img.width * ratio);
        const h = Math.round(img.height * ratio);

        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);

        try {
          resolve(await U.canvasToBlob(canvas, "image/webp", cfg.WEBP_QUALITY));
        } catch (e) {
          try {
            resolve(await U.canvasToBlob(canvas, "image/png"));   // WebP 미지원 브라우저
          } catch (e2) {
            reject(e2);
          }
        }
      };

      img.onerror = () => { done(); reject(new Error("이미지를 불러오지 못했습니다.")); };
      img.src = src;
    });
  }

  /** base64 응답 → 축소된 Blob */
  function shrink(b64, maxW, maxH, mime) {
    return shrinkSource(`data:${mime || "image/png"};base64,` + b64, maxW, maxH, false);
  }

  /**
   * 사용자가 고른 파일 → 참고용으로 쓸 만한 크기의 Blob.
   * 캔버스가 막히는 환경(file:// 등)에서는 원본을 그대로 쓴다.
   * @param {File|Blob} file
   */
  async function prepareReference(file) {
    try {
      return await shrinkSource(URL.createObjectURL(file), cfg.REF_MAX, cfg.REF_MAX, true);
    } catch (e) {
      console.warn("[image] 참고 이미지를 줄이지 못해 원본을 그대로 씁니다.", e);
      return file;
    }
  }

  /* ---------------- API 호출 ---------------- */

  async function readError(res) {
    try {
      const j = await res.json();
      return (j.error && j.error.message) || JSON.stringify(j);
    } catch (e) {
      return await res.text().catch(() => "");
    }
  }

  function authHeader() {
    if (!st.S.imageKey) throw new Error("OpenAI API 키가 없습니다.");
    return "Bearer " + st.S.imageKey;
  }

  /** 텍스트 → 이미지 */
  async function generate(prompt, size, transparent) {
    const body = {
      model: cfg.MODEL,
      prompt: prompt,
      size: size,
      quality: cfg.QUALITY,
      n: 1
    };
    if (transparent) {
      body.background = "transparent";
      body.output_format = "png";
    }

    const res = await fetch(cfg.GEN_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: authHeader() },
      body: JSON.stringify(body)
    });

    if (!res.ok) throw new Error(`이미지 생성 실패 (${res.status})\n${await readError(res)}`);

    const json = await res.json();
    const b64 = json.data && json.data[0] && json.data[0].b64_json;
    if (!b64) throw new Error("이미지 응답을 해석하지 못했습니다.");
    return b64;
  }

  /**
   * 이미지 + 지시문 → 편집된 이미지.
   * @param {Blob|Blob[]} sources 참조할 이미지. 여러 장이면 프롬프트에서
   *   FIRST / SECOND 로 구분해 각각 무엇을 가져올지 지시한다.
   * @param {string} prompt
   * @param {string} size
   * @param {boolean} transparent 배경을 비울지 (전신·표정은 반드시 true)
   */
  async function edit(sources, prompt, size, transparent) {
    const list = (Array.isArray(sources) ? sources : [sources]).filter(Boolean);
    if (!list.length) throw new Error("편집할 이미지가 없습니다.");

    const form = new FormData();
    form.append("model", cfg.MODEL);
    form.append("prompt", prompt);
    form.append("size", size);
    form.append("quality", cfg.QUALITY);
    form.append("n", "1");

    if (list.length === 1) form.append("image", list[0], "source.png");
    else list.forEach((b, i) => form.append("image[]", b, `source${i + 1}.png`));

    if (transparent) {
      form.append("background", "transparent");
      form.append("output_format", "png");
    }

    const res = await fetch(cfg.EDIT_URL, {
      method: "POST",
      headers: { authorization: authHeader() },   // content-type은 브라우저가 지정
      body: form
    });

    if (!res.ok) throw new Error(`이미지 편집 실패 (${res.status})\n${await readError(res)}`);

    const json = await res.json();
    const b64 = json.data && json.data[0] && json.data[0].b64_json;
    if (!b64) throw new Error("편집된 이미지 응답을 해석하지 못했습니다.");
    return b64;
  }

  /* ---------------- 공개 API ---------------- */

  App.image = {
    get available() { return Boolean(st.S.imageKey); },

    /**
     * 키가 실제로 쓸 수 있는지 확인한다.
     * 모델 목록만 조회하므로 이미지를 만들지 않고 비용도 들지 않는다.
     * @param {string} key 확인할 키 (아직 저장되지 않은 입력값이어도 됨)
     * @returns {Promise<string>} 성공 시 안내 문구
     */
    async testKey(key) {
      const k = String(key || "").trim();
      if (!k) throw new Error("OPENAI API 키를 입력해 주세요.");

      let res;
      try {
        res = await fetch(cfg.MODELS_URL, { headers: { authorization: "Bearer " + k } });
      } catch (e) {
        throw new Error(U.describeNetworkError(e));
      }

      if (!res.ok) throw new Error(U.describeHttp(res.status, "OpenAI"));

      // 이미지 모델을 실제로 쓸 수 있는지까지는 여기서 알 수 없다는 점을 알려 준다
      let hasImageModel = false;
      try {
        const json = await res.json();
        hasImageModel = (json.data || []).some(m => String(m.id).includes("image"));
      } catch (e) { /* 목록을 못 읽어도 키 자체는 유효 */ }

      return hasImageModel
        ? "연결됨 · 사진을 만들 수 있습니다."
        : `연결됨 · 다만 ${cfg.MODEL} 사용 권한은 실제로 만들어 봐야 확인됩니다.`;
    },

    /** 한 장을 만드는 데 걸릴 대략적인 시간(ms) */
    estimateMs() { return cfg.EST_MS_PER_IMAGE; },

    cleanPromptText,
    genderKey,
    heightCm,
    prepareReference,

    /**
     * 프로필 사진.
     * @param {Blob[]} [refBlobs] 캐릭터 기준 이미지. 주면 그 캐릭터의 프로필로 만든다.
     *   여러 장을 함께 넘겨 얼굴·헤어·복장을 한 번에 잡는다.
     */
    async makeProfile(refBlobs) {
      const refs = (refBlobs || []).filter(Boolean);
      if (!refs.length) {
        return shrink(await generate(profilePrompt(), cfg.PROFILE_SIZE, false),
                      cfg.STORE_PROFILE, cfg.STORE_PROFILE);
      }

      let b64;
      try {
        b64 = await edit(refs, profileFromReferencePrompt(), cfg.PROFILE_SIZE, false);
      } catch (e) {
        if (refs.length === 1) throw e;
        // 다중 이미지가 거부되면 첫 장만으로 다시 — 그래도 실패하면 그대로 알린다
        console.warn("[image] 기준 이미지를 여러 장 넘기지 못해 첫 장만으로 만듭니다.", e);
        b64 = await edit(refs[0], profileFromReferencePrompt(), cfg.PROFILE_SIZE, false);
      }
      return shrink(b64, cfg.STORE_PROFILE, cfg.STORE_PROFILE);
    },

    /**
     * 전신 사진.
     * @param {Blob} [profileBlob] 방금 만든 프로필. 기준 이미지와 함께 넘겨
     *   한 세트 안에서 얼굴이 흔들리지 않게 한다.
     * @param {Blob[]} [refBlobs] 캐릭터 기준 이미지. 복장·신발·체형의 정본.
     *   다중 이미지 편집이 거부되면 프로필 한 장만으로 다시 시도한다.
     */
    async makeFullBody(profileBlob, refBlobs) {
      const refs = (refBlobs || []).filter(Boolean);
      let b64;

      if (refs.length) {
        // 기준 이미지가 정본이고, 프로필은 세트 내 일관성을 위해 뒤에 덧붙인다
        const all = profileBlob ? refs.concat([profileBlob]) : refs;
        try {
          b64 = await edit(all, fullBodyFromReferencePrompt(), cfg.FULL_SIZE, true);
        } catch (e) {
          console.warn("[image] 기준 이미지를 함께 넘기지 못했습니다.", e);
        }
      }

      if (!b64) {
        b64 = profileBlob
          ? await edit(profileBlob, fullBodyFromProfilePrompt(), cfg.FULL_SIZE, true)
          : await generate(fullBodyPrompt(), cfg.FULL_SIZE, true);
      }

      return shrink(b64, cfg.STORE_FULL_W, cfg.STORE_FULL_W * 2);
    },

    async makeExpression(baseBlob, emotion) {
      const b64 = await edit(baseBlob, expressionPrompt(emotion), cfg.FULL_SIZE, true);
      return shrink(b64, cfg.STORE_FULL_W, cfg.STORE_FULL_W * 2);
    },

    async makeBackground(place) {
      const b64 = await generate(backgroundPrompt(place), cfg.BG_SIZE, false);
      return shrink(b64, cfg.STORE_BG_W, cfg.STORE_BG_W * 2);
    }
  };

})(window.App);
