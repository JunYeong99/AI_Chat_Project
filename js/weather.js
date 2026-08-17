/* ==========================================================================
   weather.js — 현재 기온

   file:// 에서는 브라우저가 위치 권한을 막기 때문에 navigator.geolocation을 쓸 수 없다.
   그래서 지역을 직접 고르는 방식으로 간다. 프로토타입이므로 지금은 대한민국만 지원한다.

   Open-Meteo(무료, API 키 불필요, CORS 허용)에서 기온을 받아 와
   대화 프롬프트에 계절·기온 맥락으로 넘긴다.
   ========================================================================== */
(function (App) {
  "use strict";

  const st = App.state;

  const API = "https://api.open-meteo.com/v1/forecast";
  const TTL = 30 * 60 * 1000;   // 30분 동안은 다시 받아오지 않는다

  /* 프로토타입 범위: 대한민국만 */
  const REGIONS = [
    { key: "KR", label: "대한민국", city: "서울", lat: 37.5665, lon: 126.9780, tz: "Asia/Seoul" }
  ];

  /** WMO 날씨 코드 → 한국어 (자주 나오는 것만) */
  const SKY = {
    0:"맑음", 1:"대체로 맑음", 2:"구름 조금", 3:"흐림",
    45:"안개", 48:"짙은 안개",
    51:"가랑비", 53:"가랑비", 55:"가랑비",
    61:"비", 63:"비", 65:"강한 비",
    71:"눈", 73:"눈", 75:"많은 눈",
    80:"소나기", 81:"소나기", 82:"강한 소나기",
    95:"천둥번개", 96:"천둥번개", 99:"천둥번개"
  };

  function regionOf(key) {
    return REGIONS.find(r => r.key === key) || REGIONS[0];
  }

  let inflight = null;

  App.weather = {
    REGIONS,

    /** 현재 고른 지역 */
    get region() { return regionOf(st.S.region); },

    /** 저장된 기온 정보 (없으면 null) */
    get current() {
      const w = st.S.weather;
      return (w && typeof w.temp === "number") ? w : null;
    },

    /** 지역 변경 — 캐시를 비우고 다시 받아 온다 */
    async setRegion(key) {
      st.update(s => {
        s.region = regionOf(key).key;
        s.weather = { temp: null, code: null, at: 0 };
      });
      return App.weather.refresh(true);
    },

    /**
     * 기온을 받아 온다. 30분 안에 받아 둔 게 있으면 그대로 쓴다.
     * 실패해도 조용히 넘어간다 (대화에는 기온만 빠진다).
     */
    async refresh(force) {
      const w = st.S.weather;
      if (!force && w && typeof w.temp === "number" && Date.now() - w.at < TTL) return w;
      if (inflight) return inflight;

      const r = App.weather.region;
      const url = `${API}?latitude=${r.lat}&longitude=${r.lon}` +
                  `&current=temperature_2m,weather_code&timezone=${encodeURIComponent(r.tz)}`;

      inflight = (async () => {
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`날씨 조회 실패 (${res.status})`);

          const json = await res.json();
          const cur = json.current || {};
          if (typeof cur.temperature_2m !== "number") throw new Error("기온을 읽지 못했습니다.");

          st.update(s => {
            s.weather = {
              temp: Math.round(cur.temperature_2m),
              code: typeof cur.weather_code === "number" ? cur.weather_code : null,
              at: Date.now()
            };
          });
          return st.S.weather;
        } catch (e) {
          console.warn("[weather] 기온을 가져오지 못했습니다.", e);
          return null;
        } finally {
          inflight = null;
        }
      })();

      return inflight;
    },

    /** 프롬프트·설정에 쓸 한 줄 표기 ("서울 24도, 흐림") */
    describe() {
      const w = App.weather.current;
      if (!w) return "";
      const r = App.weather.region;
      const sky = w.code != null && SKY[w.code] ? `, ${SKY[w.code]}` : "";
      return `${r.city} ${w.temp}도${sky}`;
    }
  };

})(window.App);
