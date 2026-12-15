/* ValueTemp SPA controller wired to live FastAPI SQLite endpoints */

(function () {
  const Charts = window.ValueTempCharts;

  // Consistent 15px stroke-1.75 authored SVG icons (zero emoji)
  const MACRO_ICONS = {
    WTI: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>`,
    USDKRW: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3l4 4-4 4"/><path d="M3 7h18"/><path d="M7 21l-4-4 4-4"/><path d="M21 17H3"/></svg>`,
    US10Y: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21h18"/><path d="M4 10h16"/><path d="M12 3l8 7H4l8-7z"/><path d="M6 10v11M12 10v11M18 10v11"/></svg>`,
    HY_OAS: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2l7 4v6c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-4z"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>`,
    DXY: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v10"/><path d="M14.5 9.5a2.5 2.5 0 0 0-5 0c0 2.5 5 1.5 5 4a2.5 2.5 0 0 1-5 0"/></svg>`,
    US10Y2Y: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8"/><path d="M3 12h18" stroke-dasharray="2 3"/></svg>`
  };

  const INDEX_ICONS = {
    SPX: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>`,
    NDX: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
    SOX: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1"/><path d="M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>`,
    SCHD: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.66 3.13 3 7 3s7-1.34 7-3V6"/><path d="M5 12v6c0 1.66 3.13 3 7 3s7-1.34 7-3v-6"/></svg>`,
    KOSPI: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h16"/><path d="M7 20V11"/><path d="M12 20V5"/><path d="M17 20V8"/></svg>`,
    KOSDAQ: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 20h10"/><path d="M12 20v-9"/><path d="M12 11c0-4 3-7 7-7 0 4-3 7-7 7z"/><path d="M12 13c0-3-2.5-5.5-6-5.5 0 3 2.5 5.5 6 5.5z"/></svg>`
  };

  // Dedicated monoline SVG icons for all 11 GICS sectors + 8 major sub-industry themes
  const SECTOR_ICON_PATHS = {
    XLK: `<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>`,
    XLF: `<path d="M3 21h18M4 10h16M12 3l8 7H4l8-7zM6 10v11M12 10v11M18 10v11"/>`,
    XLV: `<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 8v8M8 12h8"/>`,
    XLE: `<path d="M12 2.5c3.5 4.2 6.5 7.4 6.5 11a6.5 6.5 0 1 1-13 0c0-3.6 3-6.8 6.5-11z"/><path d="M12 17a2.5 2.5 0 0 1-2.5-2.5"/>`,
    XLI: `<path d="M3 21h18V9l-6 4V9l-6 4V4H3z"/><path d="M7 17h2M13 17h2"/>`,
    XLU: `<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>`,
    XLY: `<path d="M6 7h12l1 13H5L6 7z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/>`,
    XLC: `<circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19.1 4.9a10 10 0 0 1 0 14.2M4.9 19.1a10 10 0 0 1 0-14.2"/>`,
    XLP: `<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.2 11h11.3l2-8H6.5"/>`,
    XLRE: `<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M10 21v-3h4v3"/>`,
    XLB: `<polygon points="12 2 20 7 20 17 12 22 4 17 4 7 12 2"/><path d="M12 22V12M20 7l-8 5-8-5"/>`,
    SMH: `<rect x="7" y="7" width="10" height="10" rx="1"/><path d="M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4"/>`,
    CIBR: `<path d="M12 2l7 4v6c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-4z"/><rect x="9.5" y="10.5" width="5" height="4" rx="0.8"/><path d="M10.5 10.5V9a1.5 1.5 0 0 1 3 0v1.5"/>`,
    IGV: `<path d="M17.5 19H7a4.5 4.5 0 0 1-.6-8.95A5.5 5.5 0 0 1 17 8.5a4 4 0 0 1 .5 10.5z"/><path d="M10 13.5l-1.5 1.5 1.5 1.5M14 13.5l1.5 1.5-1.5 1.5"/>`,
    ITA: `<path d="M21 3l-6.5 18-3-7.5L4 10.5 21 3z"/><path d="M11.5 13.5L21 3"/>`,
    IBB: `<path d="M9 3h6M10 3v5.5L5.2 17a2 2 0 0 0 1.7 3h10.2a2 2 0 0 0 1.7-3L14 8.5V3"/><path d="M8.5 14h7"/>`,
    AIQ: `<path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2L12 3z"/><path d="M19 3v3M17.5 4.5h3"/>`,
    KRE: `<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="12" cy="12" r="3.5"/><path d="M12 8.5v-1.5M12 17v-1.5M8.5 12H7M17 12h-1.5"/>`,
    ITB: `<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>`
  };

  function sectorIconSvg(ticker, size = 15, cls = "tile-icon") {
    const inner = SECTOR_ICON_PATHS[ticker];
    if (!inner) return "";
    return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  }

  const BASELINE_META = {
    median_5y: { label: "5년 중앙값", short: "5Y 중앙", refKey: "median_5y", gapKey: "gap_median_5y_pct", diffKey: "diff_median_5y" },
    median_10y: { label: "10년 중앙값", short: "10Y 중앙", refKey: "median_10y", gapKey: "gap_median_10y_pct", diffKey: "diff_median_10y" },
    ewma_10y: { label: "최근 가중", short: "최근 가중", refKey: "ewma_10y", gapKey: "gap_ewma_10y_pct", diffKey: "diff_ewma_10y" },
    mean_10y: { label: "10년 평균", short: "10Y 평균", refKey: "avg_10y", gapKey: "gap_10y_pct", diffKey: "diff_10y" }
  };

  // Plain /teach explanations with everyday examples for each macro indicator
  const MACRO_TEACH = {
    WTI: {
      title: "WTI 국제유가",
      unit: "USD/bbl",
      plain: "미국 서부텍사스산 원유 1배럴 가격입니다. 원유를 전량 수입하는 한국 제조·수출 기업의 원가와 소비자 물가를 바로 흔듭니다.",
      example: "유가가 70달러에서 95달러로 뛰면 정유·항공·화학 원가가 오르고 물가 우려가 커집니다. 이때 코스피 이익 전망이 눌리며 주가가 약해지는 일이 잦습니다."
    },
    USDKRW: {
      title: "원/달러 환율",
      unit: "KRW",
      plain: "1달러를 사는 데 드는 원화 금액입니다. 숫자가 오를수록 원화 가치가 떨어졌다는 뜻입니다.",
      example: "환율이 1,300원에서 1,450원으로 오르면 한국 주식에 투자한 외국인은 환차손을 피하려 주식을 팝니다. 반대로 환율이 고점에서 꺾이면 외국인 자금이 돌아오기 쉽습니다."
    },
    US10Y: {
      title: "미국 10년물 국채금리",
      unit: "%",
      plain: "미국 정부에 10년간 돈을 빌려줄 때 받는 연 이자율입니다. 전 세계 주식의 적정 가격을 계산할 때 쓰는 기준 할인율이며, 연준 기준금리(단기 정책금리)와 함께 보면 금리 사이클이 한눈에 보입니다.",
      example: "금리가 3.5%에서 5.0%로 오르면 안전한 국채만으로 연 5%를 받습니다. 위험한 성장주를 비싼 PER에 살 이유가 줄어 나스닥 100 같은 기술주가 먼저 압박을 받습니다."
    },
    FEDFUNDS: {
      title: "미국 기준금리 (FOMC 상단)",
      unit: "%",
      plain: "미국 연준(FOMC)이 공식 발표하는 기준금리 목표 상단(2008년 12월 이전 단일 목표금리, 이후 목표 범위 상단)입니다. 시중 돈의 가격과 유동성 방향을 결정하는 출발점입니다.",
      example: "2022~2023년 기준금리가 0.25%에서 5.50%까지 가파르게 오를 때 나스닥 밸류에이션이 크게 눌렸고, 반대로 위기 직후 금리 인하는 시장 반등의 계기가 되곤 합니다."
    },
    HY_OAS: {
      title: "미국 하이일드 스프레드",
      unit: "%p",
      plain: "신용등급이 낮은 기업 채권 금리와 안전한 미국 국채 금리의 차이입니다. 채권 시장이 느끼는 부도 공포의 크기입니다.",
      example: "평상시엔 3~4%p 수준이지만 위기가 오면 5~8%p 이상으로 급등합니다. 주가가 빠져도 이 값이 3%p대면 단순 조정이고, 6%p를 넘기면 진짜 신용 위기 신호로 봅니다."
    },
    DXY: {
      title: "달러 인덱스 (DXY)",
      unit: "pt",
      plain: "유로·엔·파운드 등 주요 6개국 통화 대비 미국 달러의 종합 힘입니다. 기준값 100보다 높으면 글로벌 강달러 상태입니다.",
      example: "원/달러 환율과 달러 인덱스가 같이 오르면 한국만의 문제가 아니라 전 세계 돈이 미국 달러로 몰린다는 뜻입니다. 신흥국 증시 전반에 자금 이탈 압력이 커집니다."
    },
    US10Y2Y: {
      title: "미국 장단기 금리차 (10Y−2Y)",
      unit: "%p",
      plain: "미국 10년물 금리에서 2년물 금리를 뺀 값입니다. 보통 오래 빌릴수록 이자가 높아 플러스(+)를 유지합니다.",
      example: "이 값이 마이너스(-)로 뒤집히면 시장이 미래 경기 둔화를 걱정한다는 신호입니다. 특히 마이너스에서 다시 플러스로 돌아오는 시점에 증시 변동성이 커지는 경우가 많습니다."
    }
  };

  // Approximate seasonal sunrise/sunset minutes from midnight (mid-latitude ~37.5N, Jan..Dec)
  const SUN_SCHEDULE = [
    [465, 1055], [440, 1090], [400, 1120], [355, 1145],
    [325, 1175], [310, 1195], [325, 1190], [350, 1160],
    [375, 1115], [400, 1070], [430, 1040], [460, 1035]
  ];

  function fmtMins(m) {
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  }

  function computeAutoTheme() {
    const now = new Date();
    const monthIdx = now.getMonth();
    const [sunrise, sunset] = SUN_SCHEDULE[monthIdx];
    const mins = now.getHours() * 60 + now.getMinutes();
    const resolved = mins < sunrise || mins >= sunset ? "dark" : "light";
    return {
      resolved,
      month: monthIdx + 1,
      sunriseStr: fmtMins(sunrise),
      sunsetStr: fmtMins(sunset)
    };
  }

  const DEFAULT_WATCH_RULES = {
    fgMax: 25,
    vkMin: 28,
    perGapMax: -10,
    pbrGapMax: -10
  };

  function loadWatchRules() {
    try {
      const raw = localStorage.getItem("valuetemp_watch_rules");
      if (!raw) return { ...DEFAULT_WATCH_RULES };
      return { ...DEFAULT_WATCH_RULES, ...JSON.parse(raw) };
    } catch (_e) {
      return { ...DEFAULT_WATCH_RULES };
    }
  }

  const VALID_SYMBOLS = new Set(["SPX", "NDX", "SOX", "SCHD", "KOSPI", "KOSDAQ"]);
  const VALID_OVERLAYS = new Set(["sentiment", "CNN_FG", "VKOSPI", "FEDFUNDS", "WTI", "USDKRW", "US10Y", "HY_OAS", "DXY", "US10Y2Y"]);
  const MACRO_STRIP_KEYS = new Set(["WTI", "USDKRW", "US10Y", "HY_OAS", "DXY", "US10Y2Y"]);
  const VALID_RANGES = new Set(["3M", "6M", "1Y", "3Y", "5Y", "10Y", "ALL"]);
  const VALID_TABS = new Set(["overlay", "valuations", "compare", "sectors"]);
  const VALID_BASELINES = new Set(["median_5y", "median_10y", "ewma_10y", "mean_10y"]);
  const VALID_CHART_TYPES = new Set(["line", "scatter", "dot-trend"]);
  const VALID_VAL_METRICS = new Set(["per", "pbr", "yield_gap"]);
  const VALID_KR_FWD_MODES = new Set(["top_cap", "ex_semi", "semi"]);
  const VALID_FAIR_METRICS = new Set(["per", "pbr"]);
  // Baseline-linked +12M Forward earnings growth haircut & cap per index (eliminates current vs +12M inversion)
  const FWD_GROWTH_CFG = {
    SPX: { haircut: 0.45, cap: 0.14, note: "S&P 500 기준선 연동 (+12M 이익성장 45% 반영 · 상한 +14%)" },
    NDX: { haircut: 0.45, cap: 0.18, note: "나스닥 100 기준선 연동 (+12M 이익성장 45% 반영 · 상한 +18%)" },
    SOX: { haircut: 0.30, cap: 0.22, note: "반도체 사이클 보수 보정 (+12M 이익성장 30% 반영 · 상한 +22%)" },
    SCHD: { haircut: 0.35, cap: 0.10, note: "미국 배당가치주 기준선 연동 (+12M 이익성장 35% 반영 · 상한 +10%)" },
    KOSDAQ: { haircut: 0.70, cap: 0.15, note: "코스닥 흑자 컨센서스 연동 (+12M 이익성장 70% 반영 · 상한 +15%)" },
    KOSPI_ex_semi: { haircut: 0.50, cap: 0.14, note: "코스피 비반도체 26종목 연동 (+12M 이익성장 50% 반영 · 상한 +14%)" }
  };
  // KOSPI brokerage 3-tier cycle targets (preserves realistic 6,400~9,100 range during semi upcycle)
  const KOSPI_BROKERAGE_BANDS = {
    KOSPI_top_cap: { mults: [6.0, 7.0, 8.5], note: "증권가 코스피 선행 PER 타깃(6.0~8.5배)" },
    KOSPI_semi: { mults: [5.0, 6.0, 7.0], note: "반도체 2강 피크아웃 할인 타깃(5.0~7.0배)" }
  };
  // Honest 12M Forward fair benchmarks (compares Forward PER vs Forward norm, NOT trailing 10Y average)
  const FWD_BENCHMARK_PER = {
    SPX: { ref: 19.5, label: "FactSet 5~10Y 선행 평균 19.5x" },
    NDX: { ref: 23.5, label: "나스닥100 장기 선행 평균 23.5x" },
    SOX: { ref: 18.5, label: "반도체 사이클 선행 평균 18.5x" },
    SCHD: { ref: 15.5, label: "미국 배당가치 선행 평균 15.5x" },
    KOSPI_top_cap: { ref: 7.0, label: "증권가 코스피 선행 중립 7.0x" },
    KOSPI_ex_semi: { ref: 10.0, label: "비반도체 5Y 선행 평균 10.0x" },
    KOSPI_semi: { ref: 6.0, label: "반도체 2강 피크아웃 중립 6.0x" },
    KOSDAQ: { ref: 24.0, label: "코스닥 흑자 선행 평균 24.0x" }
  };

  const HISTORICAL_EVENTS = {
    iran2026: {
      label: "2026 이란전쟁",
      start: "2026-02-01",
      end: null,
      note: "중동 전쟁 확전 · WTI 유가 $113 급등 충격"
    },
    tariff2025: {
      label: "2025 트럼프관세",
      start: "2025-01-20",
      end: "2025-07-31",
      note: "상호관세 발표 · 글로벌 무역 충격"
    },
    rate2022: {
      label: "2022 금리 인상",
      start: "2022-01-01",
      end: "2023-03-31",
      note: "연준 급격한 긴축 · 고금리 밸류 조정"
    },
    covid2020: {
      label: "2020 코로나",
      start: "2020-01-15",
      end: "2020-09-30",
      note: "팬데믹 급락과 대규모 유동성 반등"
    },
    gfc2008: {
      label: "2008 글로벌 금융위기",
      start: "2007-09-01",
      end: "2009-12-31",
      note: "리먼 파산 · 글로벌 신용 경색"
    },
    dotcom2000: {
      label: "2000 닷컴버블",
      start: "1999-10-01",
      end: "2003-03-31",
      note: "IT 버블 붕괴 · 장기 밸류에이션 정상화"
    }
  };
  const VALID_ZOOMS = new Set(["all", "recent6m", ...Object.keys(HISTORICAL_EVENTS)]);

  function storedEnum(key, validSet, fallback) {
    const val = localStorage.getItem(key);
    return val && validSet.has(val) ? val : fallback;
  }

  const DEFAULT_SELECTED_SYMBOLS = ["SPX", "NDX"];
  const DEFAULT_OVERLAY_KEYS = [];

  const state = {
    themePref: localStorage.getItem("valuetemp_theme_pref") || "auto",
    theme: "light",
    priceConvention: localStorage.getItem("valuetemp_conv") || "KR",
    baseline: storedEnum("valuetemp_baseline_v2", VALID_BASELINES, "ewma_10y"),
    krFwdMode: storedEnum("valuetemp_kr_fwd", VALID_KR_FWD_MODES, "top_cap"),
    fairMetric: storedEnum("valuetemp_fair_metric", VALID_FAIR_METRICS, "per"),
    chartType: storedEnum("valuetemp_chart_type", VALID_CHART_TYPES, "line"),
    selectedSymbols: [...DEFAULT_SELECTED_SYMBOLS],
    chartTab: "overlay",
    overlayKey: "none",
    overlayKeys: [...DEFAULT_OVERLAY_KEYS],
    range: "5Y",
    zoomPreset: "all",
    krwMode: localStorage.getItem("valuetemp_krw_mode") === "1",
    showMdd: localStorage.getItem("valuetemp_show_mdd") === "1",
    logScale: false,
    showBands: true,
    showFairBand: true,
    invertVkospi: true,
    valMetric: "per", // per | pbr | yield_gap
    matrixMetric: "per", // per | pbr
    matrixScale: "zscore",
    sectorTier: "gics", // gics | theme | all
    sectorStyle: "all", // all | growth | cyclical | defensive
    sectorMetric: "forward_per", // forward_per | ttm_per | pbr
    sectorWindow: "10y", // 10y | 5y
    sectorRsPeriod: "3m", // 1m | 3m | ytd
    sectorSortKey: "gap_pct",
    sectorSortDir: "asc",
    sectorData: null,
    watchRules: loadWatchRules(),
    watchPanelOpen: false,
    chartMarks: [],
    showMarks: localStorage.getItem("valuetemp_show_marks") !== "0",
    markMode: false,
    pickedPoint: null,
    marksPanelOpen: false,
    marksScopeAll: false,
    editingMarkId: null,
    syncDrawerOpen: false,
    syncing: false,
    popoverPinned: false,
    lastPopoverTrigger: null,
    lastCompact: window.innerWidth <= 640,
    overview: null,
    overlayData: null,
    valuationDataList: [],
    matrixData: null
  };

  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatIndexTitle(name, symbol) {
    return name === symbol ? symbol : `${name} (${symbol})`;
  }

  function isPreValuationEvent() {
    return state.zoomPreset === "dotcom2000" || state.zoomPreset === "gfc2008";
  }

  function isPastFixedEvent() {
    const ev = HISTORICAL_EVENTS[state.zoomPreset];
    return Boolean(ev && ev.end);
  }

  function zScoreClass(z, invert = false) {
    if (z === null || z === undefined) return "delta-neutral";
    if (invert) {
      return z >= 0.5 ? "delta-cheap" : z <= -0.5 ? "delta-expensive" : "delta-neutral";
    }
    return z <= -0.5 ? "delta-cheap" : z >= 0.5 ? "delta-expensive" : "delta-neutral";
  }

  function extractAnchorYear(sourceStr) {
    const m = String(sourceStr || "").match(/(\d{4})/);
    return m ? `${m[1]}년 말` : "직전 연말";
  }

  function baselineInfo() {
    return BASELINE_META[state.baseline] || BASELINE_META.ewma_10y;
  }

  function getBaselineRef(stats) {
    if (!stats) return null;
    const val = stats[baselineInfo().refKey];
    return val !== undefined ? val : null;
  }

  function getBaselineGap(stats) {
    if (!stats) return null;
    const val = stats[baselineInfo().gapKey];
    return val !== undefined ? val : null;
  }

  function getBaselineDiff(stats) {
    if (!stats) return null;
    const val = stats[baselineInfo().diffKey];
    return val !== undefined ? val : null;
  }

  function resolveTrailingPer(item) {
    if (!item || !item.per) return { value: null, gapPct: null, tag: "", tooltip: "" };
    const bInfo = baselineInfo();
    const ref = getBaselineRef(item.per);
    let value = item.per.live;
    let gapPct = getBaselineGap(item.per);
    let tag = "";
    let tooltip = `${bInfo.label} (${ref !== null ? `${ref.toFixed(1)}x` : "—"}) 대비 확정 PER 괴리율`;

    if (item.symbol === "KOSPI") {
      const m = item.per_forward_meta || {};
      if (state.krFwdMode === "top_cap" && m.top_cap_ttm_per !== null && m.top_cap_ttm_per !== undefined) {
        value = Number(m.top_cap_ttm_per);
        tag = "전체";
        gapPct = ref && ref > 0 ? Number((((value - ref) / ref) * 100).toFixed(1)) : null;
        tooltip = `시총상위 ${m.top_cap_count || 28}개사 전체 확정 TTM ${value.toFixed(1)}x (반도체 비중 ${m.semi_weight_pct ?? "—"}% · 차트 현행 적정가는 비반도체 체력 ${item.per.live ? item.per.live.toFixed(1) : "—"}x 기준 보호)`;
      } else if (state.krFwdMode === "semi" && m.semi_ttm_per !== null && m.semi_ttm_per !== undefined) {
        value = Number(m.semi_ttm_per);
        tag = "2강";
        gapPct = ref && ref > 0 ? Number((((value - ref) / ref) * 100).toFixed(1)) : null;
        tooltip = `삼성전자·SK하이닉스 2강 확정 TTM ${value.toFixed(1)}x (메모리 사이클 정점 이익 반영 · 차트 현행 적정가는 비반도체 체력 기준 보호)`;
      } else {
        tag = "비반도체";
        tooltip = `반도체 2강 제외 비반도체 대형주 확정 TTM ${value !== null ? value.toFixed(1) : "—"}x · ${bInfo.label} 대비`;
      }
    }
    return { value, gapPct, tag, tooltip };
  }

  function resolveForwardPer(item) {
    if (!item) return { value: null, tag: "", analysis: null, gapPct: null, yieldGapPct: null, vsTtmPct: null, fwdRef: null, fwdBenchLabel: "" };
    let value = item.per_forward ?? null;
    let tag = item.etf_proxy || "ETF";
    let analysis = item.per_forward_analysis || null;
    let benchKey = item.symbol;

    if (item.symbol === "KOSPI") {
      if (state.krFwdMode === "semi" && item.per_forward_alt !== null && item.per_forward_alt !== undefined) {
        value = item.per_forward_alt;
        tag = "2강";
        analysis = item.per_forward_alt_analysis || null;
        benchKey = "KOSPI_semi";
      } else if (state.krFwdMode === "ex_semi") {
        const exVal =
          item.per_forward_ex_semi !== null && item.per_forward_ex_semi !== undefined
            ? item.per_forward_ex_semi
            : item.per_forward_meta && item.per_forward_meta.ex_semi_per !== undefined
              ? item.per_forward_meta.ex_semi_per
              : null;
        if (exVal !== null) {
          value = exVal;
          tag = "비반도체";
          analysis = item.per_forward_ex_semi_analysis || null;
          benchKey = "KOSPI_ex_semi";
        } else {
          tag = "전체";
          benchKey = "KOSPI_top_cap";
        }
      } else {
        tag = "전체";
        benchKey = "KOSPI_top_cap";
      }
    } else if (item.symbol === "KOSDAQ") {
      tag = "흑자60";
    }

    const bench = FWD_BENCHMARK_PER[benchKey] || null;
    const fwdRef = bench ? bench.ref : getBaselineRef(item.per);
    const fwdBenchLabel = bench ? bench.label : `${baselineInfo().label}`;
    let gapPct = null;
    if (value !== null && fwdRef && fwdRef > 0) {
      gapPct = Number((((value - fwdRef) / fwdRef) * 100).toFixed(1));
    }
    const yieldGapPct = analysis && analysis.yield_gap_pct !== undefined ? analysis.yield_gap_pct : null;
    const ttmObj = resolveTrailingPer(item);
    const vsTtmPct =
      value !== null && ttmObj.value && ttmObj.value > 0
        ? Number((((value - ttmObj.value) / ttmObj.value) * 100).toFixed(1))
        : analysis && analysis.vs_ttm_pct !== undefined
          ? analysis.vs_ttm_pct
          : null;
    return { value, tag, analysis, gapPct, yieldGapPct, vsTtmPct, fwdRef, fwdBenchLabel };
  }

  function hydrateStateFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const symsParam = params.get("symbols");
    if (symsParam) {
      const parsed = symsParam
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter((s) => VALID_SYMBOLS.has(s));
      if (parsed.length) state.selectedSymbols = Array.from(new Set(parsed));
    }
    const ov = params.get("overlay");
    if (ov !== null) {
      if (ov.trim().toLowerCase() === "none" || ov.trim() === "") {
        state.overlayKeys = [];
        state.overlayKey = "none";
      } else {
        const parts = ov
          .split(",")
          .map((s) => s.trim())
          .filter((s) => VALID_OVERLAYS.has(s) || VALID_OVERLAYS.has(s.toUpperCase()))
          .map((s) => (s.toLowerCase() === "sentiment" ? "sentiment" : s.toUpperCase()));
        if (parts.length) {
          state.overlayKeys = Array.from(new Set(parts));
          state.overlayKey = state.overlayKeys[0];
        }
      }
    }
    const rg = params.get("range");
    if (rg && VALID_RANGES.has(rg.toUpperCase())) state.range = rg.toUpperCase();
    const tab = params.get("tab");
    if (tab && VALID_TABS.has(tab)) state.chartTab = tab;
    const metric = params.get("metric");
    if (metric && VALID_VAL_METRICS.has(metric)) {
      state.valMetric = metric;
      if (metric === "per" || metric === "pbr") state.matrixMetric = metric;
    }
    const mmetric = params.get("mmetric");
    if (mmetric === "per" || mmetric === "pbr") state.matrixMetric = mmetric;
    const base = params.get("baseline");
    if (base && VALID_BASELINES.has(base)) state.baseline = base;
    const krfwd = params.get("krfwd");
    if (krfwd && VALID_KR_FWD_MODES.has(krfwd)) state.krFwdMode = krfwd;
    const fmetric = params.get("fmetric");
    if (fmetric && VALID_FAIR_METRICS.has(fmetric)) state.fairMetric = fmetric;
    const chart = params.get("chart");
    if (chart && VALID_CHART_TYPES.has(chart)) state.chartType = chart;
    const scale = params.get("scale");
    if (scale === "zscore" || scale === "pct") state.matrixScale = scale;
    const zoom = params.get("zoom");
    if (zoom && VALID_ZOOMS.has(zoom)) state.zoomPreset = zoom;
    const stier = params.get("stier");
    if (stier === "gics" || stier === "theme" || stier === "all") state.sectorTier = stier;
    const sstyle = params.get("sstyle");
    if (sstyle === "all" || sstyle === "growth" || sstyle === "cyclical" || sstyle === "defensive") state.sectorStyle = sstyle;
    const smetric = params.get("smetric");
    if (smetric === "forward_per" || smetric === "ttm_per" || smetric === "pbr") state.sectorMetric = smetric;
    const swin = params.get("swin");
    if (swin === "10y" || swin === "5y") state.sectorWindow = swin;
    const srs = params.get("srs");
    if (srs === "1m" || srs === "3m" || srs === "ytd") state.sectorRsPeriod = srs;
    if (params.get("log") === "1") state.logScale = true;
    if (params.get("krw") === "1") state.krwMode = true;
    else if (params.get("krw") === "0") state.krwMode = false;
    if (params.get("mdd") === "1") state.showMdd = true;
    else if (params.get("mdd") === "0") state.showMdd = false;
    if (params.get("fair") === "0") state.showFairBand = false;
    if (params.get("bands") === "0") state.showBands = false;
    if (params.get("invvk") === "0") state.invertVkospi = false;
  }

  function buildStateUrl(includeExplicitDefaults = false) {
    const params = new URLSearchParams();
    params.set("symbols", state.selectedSymbols.join(","));
    const ovStr = state.overlayKeys.length ? state.overlayKeys.join(",") : "none";
    const defOvStr = DEFAULT_OVERLAY_KEYS.length ? DEFAULT_OVERLAY_KEYS.join(",") : "none";
    if (includeExplicitDefaults || ovStr !== defOvStr) params.set("overlay", ovStr);
    if (state.range !== "5Y") params.set("range", state.range);
    if (state.chartTab !== "overlay") params.set("tab", state.chartTab);
    if (state.valMetric !== "per") params.set("metric", state.valMetric);
    if (state.matrixMetric !== "per" || (state.valMetric !== "per" && state.matrixMetric === "per")) {
      params.set("mmetric", state.matrixMetric);
    }
    if (includeExplicitDefaults || state.baseline !== "ewma_10y") params.set("baseline", state.baseline);
    if (includeExplicitDefaults || state.krFwdMode !== "top_cap") params.set("krfwd", state.krFwdMode);
    if (includeExplicitDefaults || state.fairMetric !== "per") params.set("fmetric", state.fairMetric);
    if (includeExplicitDefaults || state.chartType !== "line") params.set("chart", state.chartType);
    if (state.matrixScale !== "zscore") params.set("scale", state.matrixScale);
    if (state.zoomPreset !== "all") params.set("zoom", state.zoomPreset);
    if (state.chartTab === "sectors") {
      if (state.sectorTier !== "gics") params.set("stier", state.sectorTier);
      if (state.sectorStyle !== "all") params.set("sstyle", state.sectorStyle);
      if (state.sectorMetric !== "forward_per") params.set("smetric", state.sectorMetric);
      if (state.sectorWindow !== "10y") params.set("swin", state.sectorWindow);
      if (state.sectorRsPeriod !== "3m") params.set("srs", state.sectorRsPeriod);
    }
    if (state.logScale) params.set("log", "1");
    if (state.krwMode) params.set("krw", "1");
    if (state.showMdd) params.set("mdd", "1");
    if (!state.showFairBand) params.set("fair", "0");
    if (!state.showBands) params.set("bands", "0");
    if (!state.invertVkospi) params.set("invvk", "0");
    const qs = params.toString();
    return qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  }

  function syncUrlFromState() {
    window.history.replaceState(null, "", buildStateUrl(false));
  }

  function computeZoomWindow(dates) {
    if (state.zoomPreset === "recent6m" && dates && dates.length) {
      const lastDt = new Date(dates[dates.length - 1]);
      const startDt = new Date(lastDt.getTime() - 183 * 86400 * 1000);
      return { start: startDt.toISOString().slice(0, 10), end: dates[dates.length - 1] };
    }
    return null;
  }

  function primarySymbol() {
    return state.selectedSymbols[0] || "SPX";
  }

  function fmtNum(val, dec) {
    if (val === null || val === undefined) return "—";
    return Number(val).toLocaleString("en-US", {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec
    });
  }

  function fmtSigned(val, suffix, dec = 1) {
    if (val === null || val === undefined) return "—";
    const sign = val > 0 ? "+" : "";
    return `${sign}${Number(val).toFixed(dec)}${suffix}`;
  }

  function showError(msg) {
    const el = document.getElementById("error-banner");
    if (!msg) {
      el.classList.add("hidden");
      return;
    }
    el.classList.remove("hidden");
    document.getElementById("error-text").textContent = msg;
  }

  async function apiGet(path) {
    const r = await fetch(path);
    if (!r.ok) {
      throw new Error(`API ${path} failed (${r.status})`);
    }
    return r.json();
  }

  function applyTheme() {
    const autoInfo = computeAutoTheme();
    state.theme = state.themePref === "auto" ? autoInfo.resolved : state.themePref;
    document.documentElement.setAttribute("data-theme", state.theme);
    const metaTheme = document.getElementById("meta-theme-color");
    if (metaTheme) metaTheme.setAttribute("content", state.theme === "dark" ? "#151816" : "#F2EFE7");
    localStorage.setItem("valuetemp_theme_pref", state.themePref);

    const autoBtn = document.getElementById("theme-auto-btn");
    autoBtn.setAttribute("aria-pressed", String(state.themePref === "auto"));
    autoBtn.title = `일출 ${autoInfo.sunriseStr} ~ 일몰 ${autoInfo.sunsetStr} (${autoInfo.month}월 기준) · 현재 자동 ${autoInfo.resolved === "dark" ? "다크" : "라이트"}`;
    document.getElementById("theme-light-btn").setAttribute("aria-pressed", String(state.themePref === "light"));
    document.getElementById("theme-dark-btn").setAttribute("aria-pressed", String(state.themePref === "dark"));
    document.getElementById("conv-kr-btn").setAttribute("aria-pressed", String(state.priceConvention === "KR"));
    document.getElementById("conv-us-btn").setAttribute("aria-pressed", String(state.priceConvention === "US"));
  }

  function computeJustifiedPbr(idx) {
    const refPbr = getBaselineRef(idx.pbr);
    const refPer = getBaselineRef(idx.per);
    const livePbr = idx.pbr ? idx.pbr.live : null;
    const livePer = idx.per ? idx.per.live : null;
    if (!refPbr || !livePbr || livePbr <= 0) {
      return { refPbr, justifiedPbr: refPbr, roeRefPct: null, roeLivePct: null, roeFactor: 1 };
    }
    if (!refPer || refPer <= 0 || !livePer || livePer <= 0) {
      return { refPbr, justifiedPbr: refPbr, roeRefPct: null, roeLivePct: null, roeFactor: 1 };
    }
    const roeRef = refPbr / refPer;
    const roeLive = livePbr / livePer;
    const rawFactor = roeRef > 0 && roeLive > 0 ? Math.sqrt(roeLive / roeRef) : 1;
    const roeFactor = Math.max(0.75, Math.min(1.45, rawFactor));
    const justifiedPbr = Number((refPbr * roeFactor).toFixed(2));
    return {
      refPbr,
      justifiedPbr,
      roeRefPct: Number((roeRef * 100).toFixed(1)),
      roeLivePct: Number((roeLive * 100).toFixed(1)),
      roeFactor: Number(roeFactor.toFixed(3))
    };
  }

  function computeForwardTarget(idx, px, refPer, ttmPer, fwd) {
    const fairTtm = refPer && ttmPer && ttmPer > 0 ? px * (refPer / ttmPer) : null;
    if (!fwd || !fwd.value || fwd.value <= 0) {
      return { fairTtm, fairFwd: null, fwdRange: null, fwdGap: null, mode: "none", note: "", gEffPct: null, rawGPct: null };
    }
    if (idx.symbol === "KOSPI" && state.krFwdMode !== "ex_semi") {
      const spec = KOSPI_BROKERAGE_BANDS[`KOSPI_${state.krFwdMode}`];
      const mults = spec.mults;
      const low = px * (mults[0] / fwd.value);
      const mid = px * (mults[1] / fwd.value);
      const high = px * (mults[2] / fwd.value);
      return {
        fairTtm,
        fairFwd: mid,
        fwdRange: {
          low: Number(low.toFixed(1)),
          mid: Number(mid.toFixed(1)),
          high: Number(high.toFixed(1)),
          lowMult: mults[0].toFixed(1),
          midMult: mults[1].toFixed(1),
          highMult: mults[2].toFixed(1)
        },
        fwdGap: Number((((px - mid) / mid) * 100).toFixed(1)),
        mode: "brokerage",
        note: spec.note,
        gEffPct: fairTtm ? Number((((mid / fairTtm) - 1) * 100).toFixed(1)) : null,
        rawGPct: null
      };
    }
    const cfgKey = idx.symbol === "KOSPI" ? "KOSPI_ex_semi" : idx.symbol;
    const cfg = FWD_GROWTH_CFG[cfgKey] || { haircut: 0.45, cap: 0.14, note: "기준선 연동 선행 보정" };
    if (!fairTtm || !ttmPer || ttmPer <= 0) {
      return { fairTtm, fairFwd: null, fwdRange: null, fwdGap: null, mode: "none", note: cfg.note, gEffPct: null, rawGPct: null };
    }
    const rawG = ttmPer / fwd.value - 1;
    const gEff = Math.max(-0.15, Math.min(cfg.cap, rawG * cfg.haircut));
    const mid = fairTtm * (1 + gEff);
    const low = mid * 0.92;
    const high = mid * 1.08;
    const lowMult = (low / px) * fwd.value;
    const midMult = (mid / px) * fwd.value;
    const highMult = (high / px) * fwd.value;
    return {
      fairTtm,
      fairFwd: mid,
      fwdRange: {
        low: Number(low.toFixed(1)),
        mid: Number(mid.toFixed(1)),
        high: Number(high.toFixed(1)),
        lowMult: lowMult.toFixed(1),
        midMult: midMult.toFixed(1),
        highMult: highMult.toFixed(1)
      },
      fwdGap: Number((((px - mid) / mid) * 100).toFixed(1)),
      mode: "linked",
      note: cfg.note,
      haircutPct: Math.round(cfg.haircut * 100),
      capPct: Math.round(cfg.cap * 100),
      rawGPct: Number((rawG * 100).toFixed(1)),
      gEffPct: Number((gEff * 100).toFixed(1))
    };
  }

  function positionPopover(pop, anchorEl, pinned, asModal = false, isWide = false) {
    const useSheet = window.innerWidth <= 780;
    const useModal = Boolean(asModal && !useSheet);
    const backdrop = document.getElementById("macro-popover-backdrop");
    state.popoverPinned = Boolean(pinned || useSheet || useModal);
    if (pinned || useModal) state.lastPopoverTrigger = document.activeElement;
    pop.classList.toggle("is-sheet", useSheet);
    pop.classList.toggle("is-modal", useModal);
    pop.classList.toggle("is-wide", Boolean(useModal && isWide));
    pop.classList.toggle("is-pinned", !useSheet && !useModal && Boolean(pinned));
    pop.classList.toggle("has-rich-body", Boolean(asModal));
    pop.setAttribute("role", state.popoverPinned ? "dialog" : "tooltip");
    if (backdrop) backdrop.classList.toggle("hidden", !(useSheet || useModal));
    pop.classList.add("visible");

    if (useModal || useSheet) {
      pop.style.left = "";
      pop.style.top = "";
    } else if (anchorEl) {
      const rect = anchorEl.getBoundingClientRect();
      const popW = pop.offsetWidth || 340;
      const popH = pop.offsetHeight || 180;
      const margin = 12;

      let left = rect.left + rect.width / 2 - popW / 2;
      left = Math.max(margin, Math.min(window.innerWidth - popW - margin, left));

      let top = rect.bottom + 10;
      if (top + popH > window.innerHeight - margin) {
        top = Math.max(margin, rect.top - popH - 10);
      }

      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
    }

    if (state.popoverPinned) {
      const closeBtn = document.getElementById("pop-close-btn");
      if (closeBtn) closeBtn.focus({ preventScroll: true });
    }
  }

  function hidePopExtras() {
    const wrap = document.getElementById("pop-spark-wrap");
    if (wrap) wrap.classList.add("hidden");
    const metaBar = document.getElementById("pop-meta-bar");
    if (metaBar) {
      metaBar.classList.add("hidden");
      metaBar.innerHTML = "";
    }
  }

  function showMacroPopover(macroKey, anchorEl, pinned = false) {
    const info = MACRO_TEACH[macroKey];
    const pop = document.getElementById("macro-popover");
    if (!info || !pop) return;

    hidePopExtras();
    document.getElementById("pop-title").textContent = info.title;
    document.getElementById("pop-unit").textContent = info.unit;
    document.getElementById("pop-plain").textContent = info.plain;
    document.getElementById("pop-example").innerHTML = `<strong>예시</strong> ${esc(info.example)}`;
    positionPopover(pop, anchorEl, pinned, false);
  }

  function showIndexPopover(symbol, anchorEl, pinned = false) {
    if (!state.overview) return;
    const idx = state.overview.indices.find((i) => i.symbol === symbol);
    const pop = document.getElementById("macro-popover");
    if (!idx || !pop) return;

    const bInfo = baselineInfo();
    const ttmObj = resolveTrailingPer(idx);
    const perLive = ttmObj.value !== null ? `${ttmObj.value.toFixed(1)}x` : "—";
    const perRef = getBaselineRef(idx.per);
    const perRefStr = perRef !== null ? `${perRef.toFixed(1)}x` : "—";
    const perGap = ttmObj.gapPct;
    const perDir = perGap === null ? "비교 불가" : perGap < 0 ? `${Math.abs(perGap).toFixed(1)}% 하회(저평가)` : `${perGap.toFixed(1)}% 상회(고평가)`;

    const pbrLive = idx.pbr.live !== null ? `${idx.pbr.live.toFixed(2)}x` : "—";
    const pbrRef = getBaselineRef(idx.pbr);
    const pbrRefStr = pbrRef !== null ? `${pbrRef.toFixed(2)}x` : "—";
    const pbrGap = getBaselineGap(idx.pbr);
    const pbrDir = pbrGap === null ? "비교 불가" : pbrGap < 0 ? `${Math.abs(pbrGap).toFixed(1)}% 하회(저평가)` : `${pbrGap.toFixed(1)}% 상회(고평가)`;

    const fwd = resolveForwardPer(idx);
    let fwdNote = "";
    if (fwd.value !== null) {
      const fwdDir =
        fwd.gapPct === null
          ? ""
          : fwd.gapPct < 0
            ? `${fwd.fwdBenchLabel} 대비 ${Math.abs(fwd.gapPct).toFixed(1)}% 저평가`
            : `${fwd.fwdBenchLabel} 대비 ${fwd.gapPct.toFixed(1)}% 고평가`;
      const ygTxt =
        fwd.yieldGapPct !== null ? ` · 선행 일드갭 ${fmtSigned(fwd.yieldGapPct, "%p", 2)}` : "";
      if (idx.symbol === "KOSPI" && idx.per_forward_meta) {
        const m = idx.per_forward_meta;
        fwdNote = ` 12개월 선행 PER(${fwd.tag})은 ${fwd.value.toFixed(2)}x로 ${fwdDir}${ygTxt}입니다. (시총상위 ${m.top_cap_count}개사 확정 ${m.top_cap_ttm_per ?? "—"}x / 선행 ${m.top_cap_per}x · 삼전·하닉 확정 ${m.semi_ttm_per ?? "—"}x / 선행 ${m.semi_per}x · 반도체 제외 확정 ${m.ex_semi_ttm_per ?? "—"}x / 선행 ${m.ex_semi_per}x)`;
      } else if (idx.symbol === "KOSDAQ" && idx.per_forward_meta) {
        const m = idx.per_forward_meta;
        fwdNote = ` 12개월 선행 PER(흑자 상위 ${m.top_cap_count}개사)은 ${fwd.value.toFixed(2)}x로 ${fwdDir}${ygTxt}입니다.`;
      } else {
        fwdNote = ` 12개월 선행 PER(${idx.etf_proxy})은 ${fwd.value.toFixed(2)}x로 ${fwdDir}${ygTxt}입니다.`;
      }
    }

    const src = idx.valuation_source || "";
    const isImplied = src.includes("implied");
    const isNaverExSemi = src === "naver_ex_semi_ttm";
    const isNaverTop60 = src === "naver_top60_ttm";
    let estNote = "";
    if (isNaverExSemi) {
      estNote = ` 상단 'KOSPI 집계 기준'에 따라 확정·선행 PER이 동일 모집단으로 함께 전환되며, 차트의 금색 현행 적정가 곡선은 반도체 피크 착시를 막기 위해 비반도체 체력(${idx.per.live ? idx.per.live.toFixed(1) : "—"}x)을 유지합니다. PBR은 직전 연말 KRX 공식치에 경과 유보이익을 반영한 추정값입니다.`;
    } else if (isNaverTop60) {
      estNote = ` 확정 PER은 네이버 금융 코스닥 시총 상위 60개 흑자 실측(${perLive})을 반영했고, PBR은 직전 연말 KRX 공식치에 경과 유보이익을 반영한 추정값입니다.`;
    } else if (isImplied) {
      estNote = ` 확정 PER·PBR은 KRX 로그인 전까지 ${extractAnchorYear(src)} 공식치 기준 추정값입니다.`;
    }

    hidePopExtras();
    document.getElementById("pop-title").textContent = `${formatIndexTitle(idx.name, idx.symbol)} 밸류에이션`;
    document.getElementById("pop-unit").textContent = `${bInfo.label} · 선행 기준 비교`;
    document.getElementById("pop-plain").textContent =
      `확정 PER은 최근 12개월 실적(TTM)을 과거 ${bInfo.label}과, 선행 PER은 향후 12개월 예상 실적을 각 지수의 선행 적정 기준(${fwd.fwdBenchLabel})과 비교합니다. 음수(-)는 저평가, 양수(+)는 고평가를 뜻합니다.`;
    document.getElementById("pop-example").innerHTML =
      `<strong>${esc(idx.symbol)} 현재 위치</strong> 확정 PER${ttmObj.tag ? `(${esc(ttmObj.tag)})` : ""} ${esc(perLive)}(${esc(bInfo.label)} ${esc(perRefStr)} 대비 ${esc(perDir)}), PBR ${esc(pbrLive)}(${esc(bInfo.label)} ${esc(pbrRefStr)} 대비 ${esc(pbrDir)}).${esc(fwdNote)}${esc(estNote)}`;
    positionPopover(pop, anchorEl, pinned, false);
  }

  function showFairGuidePopover(anchorEl) {
    if (!state.overview || !state.overlayData || state.overlayData.isMulti) return;
    const idx = state.overview.indices.find((i) => i.symbol === state.overlayData.symbol);
    const pop = document.getElementById("macro-popover");
    if (!idx || !pop) return;

    const px = idx.latest_close || 0;
    const fmtPx = (v) => (v >= 100 ? Math.round(v).toLocaleString("en-US") : Number(v).toFixed(1));
    const fwd = resolveForwardPer(idx);
    const bInfo = baselineInfo();
    const refPer = getBaselineRef(idx.per);
    const pbrInfo = computeJustifiedPbr(idx);
    const pbrFloor = pbrInfo.justifiedPbr && idx.pbr.live ? px * (pbrInfo.justifiedPbr / idx.pbr.live) : null;
    const fwdCalc = computeForwardTarget(idx, px, refPer, idx.per.live, fwd);

    let cardsHtml = "";
    if (idx.symbol === "KOSPI") {
      const r = fwdCalc.fwdRange;
      const reratePbr = idx.pbr.live ? px * (1.5 / idx.pbr.live) : null;
      const step2Title =
        state.krFwdMode === "semi"
          ? `2. 반도체 2강 목표 범위(${r ? `${fmtPx(r.low)}~${fmtPx(r.high)}` : "—"}) 산출 근거`
          : state.krFwdMode === "ex_semi"
            ? `2. 반도체 제외 목표 범위(${r ? `${fmtPx(r.low)}~${fmtPx(r.high)}` : "—"}) 산출 근거`
            : `2. 증권가 목표가(${r ? `${fmtPx(r.low)}~${fmtPx(r.high)}` : "—"})는 어떻게 나오나요?`;
      const step2Body =
        state.krFwdMode === "semi"
          ? `삼성전자·SK하이닉스 기준 선행 PER은 <strong>${fwd.value ? fwd.value.toFixed(2) : "—"}배</strong>예요. 반도체 호황 정점 할인을 적용해 <strong>보수 5.0배(${r ? fmtPx(r.low) : "—"}) · 중립 6.0배(${r ? fmtPx(r.mid) : "—"}) · 강세 7.0배(${r ? fmtPx(r.high) : "—"})</strong>로 계산해요.`
          : state.krFwdMode === "ex_semi"
            ? `반도체 2강을 뺀 비반도체 26개 대형주(선행 <strong>${fwd.value ? fwd.value.toFixed(1) : "—"}배</strong>)는 ${esc(bInfo.label)} 기준 현행 적정가 <strong>${fwdCalc.fairTtm ? fmtPx(fwdCalc.fairTtm) : "—"}</strong>에 내년 성장 보정(<strong>${fmtSigned(fwdCalc.gEffPct, "%")}</strong>)을 더해 <strong>보수 ${r ? fmtPx(r.low) : "—"} · 중립 ${r ? fmtPx(r.mid) : "—"} · 강세 ${r ? fmtPx(r.high) : "—"}</strong>로 계산해요.`
            : `지금 코스피(${fmtPx(px)})는 내년 예상 이익 대비 <strong>${fwd.value ? fwd.value.toFixed(2) : "—"}배</strong>예요. 반도체 호황 이익에 과거 평균 13~15배를 그대로 곱하면 과장되므로, 증권사 리서치처럼 <strong>보수 6.0배(${r ? fmtPx(r.low) : "—"}) · 중립 7.0배(${r ? fmtPx(r.mid) : "—"}) · 강세 8.5배(${r ? fmtPx(r.high) : "—"})</strong>를 적용해요.`;
      cardsHtml = `
        <div class="guide-card-list">
          <div class="guide-step">
            <div class="guide-step-title">1. 왜 미국은 PER, 코스피는 PBR과 선행 PER을 같이 보나요?</div>
            <div class="guide-step-body">미국 빅테크는 공장보다 소프트웨어·이익이 중요해 <strong>이익(PER)</strong> 하나로 잘 맞아요. 반면 코스피는 반도체 등 제조업 비중이 커서 이익이 출렁여요. 그래서 <strong>ROE 보정 PBR(정당 ${pbrInfo.justifiedPbr ? pbrInfo.justifiedPbr.toFixed(2) : "—"}배 → ${pbrFloor ? fmtPx(pbrFloor) : "—"})</strong>로 바닥을 보고, <strong>1년 뒤 상단은 선행 PER</strong>로 나눠 봐요.</div>
          </div>
          <div class="guide-step">
            <div class="guide-step-title">${step2Title}</div>
            <div class="guide-step-body">${step2Body}</div>
          </div>
          <div class="guide-step">
            <div class="guide-step-title">3. 시총상위 · 반도체 제외 · PBR 전환 활용법</div>
            <div class="guide-step-body">상단 <strong>KOSPI 선행 PER</strong>에서 <strong>반도체 제외</strong>를 누르면 비반도체 26개 대형주 기준(${idx.per_forward_ex_semi ? idx.per_forward_ex_semi.toFixed(1) : "—"}배)으로 기준선 연동 목표가를 볼 수 있고, <strong>PBR</strong>을 누르면 유보이익·ROE 보정 바닥(${pbrFloor ? fmtPx(pbrFloor) : "—"})과 밸류업 1.5배(${reratePbr ? fmtPx(reratePbr) : "—"})를 함께 확인해요.</div>
          </div>
        </div>
      `;
    } else if (idx.market === "US") {
      const r = fwdCalc.fwdRange;
      cardsHtml = `
        <div class="guide-card-list">
          <div class="guide-step">
            <div class="guide-step-title">1. 현행 적정가와 +12M 선행 목표를 한 기준선으로 이었어요</div>
            <div class="guide-step-body">현재 확정 PER(${idx.per.live ? idx.per.live.toFixed(1) : "—"}배)과 선행 PER(${fwd.value ? fwd.value.toFixed(1) : "—"}배)을 <strong>동일 소스(StockAnalysis)</strong>로 맞췄어요. 선택한 <strong>${esc(bInfo.label)}(${refPer ? refPer.toFixed(1) : "—"}배)</strong> 기준 현행 적정가 <strong>${fwdCalc.fairTtm ? fmtPx(fwdCalc.fairTtm) : "—"}</strong>에서 내년 이익 성장(${fmtSigned(fwdCalc.rawGPct, "%")})의 ${fwdCalc.haircutPct ?? 45}%만 보수 반영(${fmtSigned(fwdCalc.gEffPct, "%")}, 상한 +${fwdCalc.capPct ?? 14}%)해 1년 목표를 계산해요.</div>
          </div>
          <div class="guide-step">
            <div class="guide-step-title">2. 우측 +12M 보수 · 중립 · 강세(±8%) 범위 읽는 법</div>
            <div class="guide-step-body"><strong>보수 ${r ? fmtPx(r.low) : "—"} · 중립 ${r ? fmtPx(r.mid) : "—"} · 강세 ${r ? fmtPx(r.high) : "—"}</strong>로 표시돼요. 과거처럼 기준선을 바꿔도 선행 목표가 역전되거나 과도하게 튀지 않고, 4개 비교 기준과 일관되게 움직여요.</div>
          </div>
          <div class="guide-step">
            <div class="guide-step-title">3. PBR 전환 시 ROE 보정이 왜 들어가나요?</div>
            <div class="guide-step-body">미국 지수는 자사주 매입과 AI 수익성 개선으로 ROE가 <strong>${pbrInfo.roeRefPct ?? "—"}% → ${pbrInfo.roeLivePct ?? "—"}%</strong>로 크게 높아졌어요. 단순 10년 PBR 평균 대신 ROE 변화를 반영한 정당 PBR(<strong>${pbrInfo.justifiedPbr ? pbrInfo.justifiedPbr.toFixed(2) : "—"}배 → ${pbrFloor ? fmtPx(pbrFloor) : "—"}</strong>)로 왜곡을 줄였어요.</div>
          </div>
        </div>
      `;
    } else {
      const r = fwdCalc.fwdRange;
      const kdMeta = idx.per_forward_meta || {};
      const kdPbrVerdict =
        idx.pbr.live && pbrInfo.justifiedPbr
          ? idx.pbr.live < pbrInfo.justifiedPbr * 0.95
            ? "저평가 구간이에요"
            : idx.pbr.live > pbrInfo.justifiedPbr * 1.05
              ? "고평가 구간이에요"
              : "적정 구간이에요"
          : "비교 참고 구간이에요";
      cardsHtml = `
        <div class="guide-card-list">
          <div class="guide-step">
            <div class="guide-step-title">1. 코스닥 현행 · +12M 선행 적정가는 어떻게 계산하나요?</div>
            <div class="guide-step-body">KRX 공식 코스닥 PER과 똑같이 <strong>흑자 기업 기준</strong>(시총 상위 60개 중 컨센서스 보유 ${kdMeta.top_cap_count || 24}개사, 선행 <strong>${fwd.value ? fwd.value.toFixed(1) : "—"}배</strong>)을 써요. 현행 적정가(<strong>${fwdCalc.fairTtm ? fmtPx(fwdCalc.fairTtm) : "—"}</strong>)에 내년 이익 성장 보정(${fmtSigned(fwdCalc.gEffPct, "%")})을 더해 <strong>보수 ${r ? fmtPx(r.low) : "—"} · 중립 ${r ? fmtPx(r.mid) : "—"} · 강세 ${r ? fmtPx(r.high) : "—"}</strong>를 계산해요.</div>
          </div>
          <div class="guide-step">
            <div class="guide-step-title">2. ROE 보정 PBR 바닥(${pbrFloor ? fmtPx(pbrFloor) : "—"})과 함께 보세요</div>
            <div class="guide-step-body">당기 유보이익을 반영한 코스닥 PBR(<strong>${idx.pbr.live ? idx.pbr.live.toFixed(2) : "—"}배</strong>)은 정당 PBR(<strong>${pbrInfo.justifiedPbr ? pbrInfo.justifiedPbr.toFixed(2) : "—"}배</strong>) 대비 ${kdPbrVerdict}. 상단 <strong>PBR</strong> 버튼으로 순자산 기준 적정가와 나란히 비교할 수 있어요.</div>
          </div>
        </div>
      `;
    }

    hidePopExtras();
    document.getElementById("pop-title").textContent = `${idx.symbol} 적정가 쉽게 이해하기`;
    document.getElementById("pop-unit").textContent = state.fairMetric === "pbr" ? "ROE 보정 PBR 기준" : "PER 기준";
    document.getElementById("pop-plain").textContent =
      "어려운 증권가 밸류에이션 공식을 현재 숫자와 함께 쉽게 풀어 정리했습니다.";
    document.getElementById("pop-example").innerHTML = cardsHtml;
    positionPopover(pop, anchorEl, true, true, false);
  }

  function showCriteriaModal(anchorEl) {
    const pop = document.getElementById("macro-popover");
    if (!pop) return;
    const bInfo = baselineInfo();
    const macroRows = Object.values(Charts.MACRO_RISK_ZONES || {})
      .map(
        (z) => `
          <tr>
            <td><strong>${esc(z.name)}</strong></td>
            <td class="tabular is-safe-cell">${esc(z.safeText)}</td>
            <td class="tabular is-risk-cell">${esc(z.riskText)}</td>
            <td>${esc(z.rationale)}</td>
          </tr>
        `
      )
      .join("");

    const bodyHtml = `
      <div class="guide-card-list">
        <div class="guide-step">
          <div class="guide-step-title">1. 현행 PER 적정가 (금색 점선 곡선)</div>
          <div class="guide-step-body">
            <strong>공식:</strong> <code>현재가 × (선택 기준선 PER ÷ 현재 확정 TTM PER)</code><br/>
            기본 기준선은 최근 연도 비중이 높은 <strong>최근 가중(EWMA 10Y, 감쇠 0.75)</strong>이며 상단 바에서 5년·10년 중앙값, 10년 평균으로 바꿀 수 있습니다. 미국 ETF 4종(SPY·QQQ·SOXX·SCHD)은 확정·선행 PER을 <strong>동일 소스(StockAnalysis)</strong>로 통일해 데이터 불일치를 제거했습니다.
          </div>
        </div>
        <div class="guide-step">
          <div class="guide-step-title">2. 선행 PER 적정 기준 &amp; +12M 목표 레인지 (우측 청록색)</div>
          <div class="guide-step-body">
            <strong>선행 PER 괴리율(%) 기준:</strong> 선행 PER을 과거 확정 평균과 비교하면 저평가 착시가 생기므로, 각 지수의 <strong>선행 적정 기준</strong> 대비 괴리율을 표시합니다.<br/>
            • 미국: SPX <strong>19.5x</strong>(FactSet 5~10Y) · NDX <strong>23.5x</strong> · SOX <strong>18.5x</strong> · SCHD <strong>15.5x</strong><br/>
            • 한국: KOSPI 시총상위 <strong>7.0x</strong> · 비반도체 <strong>10.0x</strong> · 삼전·하닉 <strong>6.0x</strong> · KOSDAQ <strong>24.0x</strong><br/>
            <strong>+12M 차트 목표가:</strong> 미국 4종·코스닥·코스피 비반도체는 <code>현행 적정가 × (1 + clamp(이익성장률 × 보수계수, -15%, 상한))</code> 기준 <code>±8%</code>(보수·강세), 코스피 시총상위(<strong>6.0~8.5배</strong>)와 삼전·하닉(<strong>5.0~7.0배</strong>)은 증권가 피크아웃 타깃을 적용합니다. (코스피 현행 적정가 곡선은 반도체 착시를 막기 위해 비반도체 체력 기준 유지)
          </div>
        </div>
        <div class="guide-step">
          <div class="guide-step-title">3. ROE 보정 정당 PBR 적정가 &amp; 한국 유보이익 BPS</div>
          <div class="guide-step-body">
            <strong>공식:</strong> <code>정당 PBR = 기준 PBR × clamp(√(현재 ROE ÷ 과거 기준 ROE), 0.75, 1.45)</code><br/>
            고ROE 체제로 올라선 미국 지수나 수익성이 개선된 지수에 과거 저ROE 시절 PBR 평균을 그대로 대입하면 적정가가 지나치게 낮게 나오는 왜곡을 보정합니다. 한국 지수는 2025년 말 BPS에 경과 기간 유보이익(코스피 75%, 코스닥 80% 유보 가정)을 반영해 PBR 과대 추정을 줄였습니다.
          </div>
        </div>
        <div class="guide-step">
          <div class="guide-step-title">4. 매크로 7종 위험 · 안전 구간 기준 (단일 선택 시 음영 표시)</div>
          <div class="guide-step-body">
            <table class="criteria-table">
              <thead>
                <tr>
                  <th>지표</th>
                  <th>안전 (초록)</th>
                  <th>위험 (주황/빨강)</th>
                  <th>판단 근거</th>
                </tr>
              </thead>
              <tbody>${macroRows}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    hidePopExtras();
    document.getElementById("pop-title").textContent = "ValueTemp 적정가 · 매크로 판단 기준";
    document.getElementById("pop-unit").textContent = `현재 비교 기준: ${bInfo.label}`;
    document.getElementById("pop-plain").textContent =
      "모든 지수 적정가 곡선, +12M 선행 목표, ROE 보정 PBR, 매크로 위험·안전 음영은 아래 공개 기준으로 일관되게 산출됩니다.";
    document.getElementById("pop-example").innerHTML = bodyHtml;
    positionPopover(pop, anchorEl, true, true, true);
  }

  async function showChangelogModal(anchorEl) {
    const pop = document.getElementById("macro-popover");
    if (!pop) return;
    hidePopExtras();
    document.getElementById("pop-title").textContent = "ValueTemp 변경사항";
    document.getElementById("pop-unit").textContent = "changes.md";
    document.getElementById("pop-plain").textContent = "최근 업데이트 이력을 불러오는 중입니다...";
    document.getElementById("pop-example").innerHTML = "";
    positionPopover(pop, anchorEl, true, true, true);

    try {
      const data = await apiGet("/api/changelog");
      const entries = Array.isArray(data.entries) ? data.entries : [];
      document.getElementById("pop-plain").textContent =
        `총 ${entries.length}개 버전의 주요 기능 추가·데이터 보정·UI 개선 기록입니다. 모든 업데이트는 changes.md에 자동 기록됩니다.`;
      if (!entries.length) {
        document.getElementById("pop-example").innerHTML = `<div class="pop-detail-note">기록된 변경사항이 아직 없습니다.</div>`;
        return;
      }
      const PAGE_SIZE = 10;
      const totalPages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
      let currentPage = 1;

      const renderChangelogPage = (pageNum) => {
        currentPage = Math.max(1, Math.min(totalPages, pageNum));
        const startIdx = (currentPage - 1) * PAGE_SIZE;
        const pageEntries = entries.slice(startIdx, startIdx + PAGE_SIZE);
        const endIdx = startIdx + pageEntries.length;
        const pageButtons = Array.from({ length: totalPages }, (_, idx) => {
          const p = idx + 1;
          const activeAttr = p === currentPage ? ` aria-current="page" class="btn compact is-active"` : ` class="btn compact"`;
          return `<button type="button" data-changelog-page="${p}"${activeAttr}>${p}</button>`;
        }).join("");
        const pagerHtml =
          totalPages > 1
            ? `
              <nav class="changelog-pager" aria-label="변경사항 페이지 이동">
                <span class="changelog-pager-info tabular">${startIdx + 1}–${endIdx} / 총 ${entries.length}개</span>
                <div class="changelog-pager-btns">
                  <button type="button" class="btn compact" data-changelog-page="${currentPage - 1}" ${currentPage <= 1 ? "disabled" : ""}>이전</button>
                  ${pageButtons}
                  <button type="button" class="btn compact" data-changelog-page="${currentPage + 1}" ${currentPage >= totalPages ? "disabled" : ""}>다음</button>
                </div>
              </nav>
            `
            : "";

        const exampleEl = document.getElementById("pop-example");
        exampleEl.innerHTML = `
          <div class="changelog-list">
            ${pageEntries
              .map(
                (entry) => `
                  <article class="changelog-entry">
                    <div class="changelog-head">
                      <span class="changelog-ver-wrap">
                        <span class="changelog-ver">${esc(entry.version)}</span>
                        <span class="changelog-title">${esc(entry.title)}</span>
                      </span>
                      <span class="changelog-date tabular">${esc(entry.date)}</span>
                    </div>
                    <ul class="changelog-items">
                      ${(entry.items || [])
                        .map((line) => {
                          if (line && typeof line === "object") {
                            const leadHtml = line.lead ? `<strong>${esc(line.lead)}</strong> ` : "";
                            return `<li>${leadHtml}${esc(line.body || "")}</li>`;
                          }
                          return `<li>${esc(line)}</li>`;
                        })
                        .join("")}
                    </ul>
                  </article>
                `
              )
              .join("")}
          </div>
          ${pagerHtml}
        `;
        exampleEl.querySelectorAll("[data-changelog-page]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const target = Number(btn.dataset.changelogPage);
            if (!Number.isFinite(target) || target === currentPage) return;
            renderChangelogPage(target);
            pop.scrollTop = 0;
          });
        });
      };

      renderChangelogPage(1);
    } catch (err) {
      document.getElementById("pop-plain").textContent = `변경사항을 불러오지 못했습니다 (${err.message}).`;
    }
  }

  function hideMacroPopover(restoreFocus = false) {
    const wasPinned = state.popoverPinned;
    state.popoverPinned = false;
    const pop = document.getElementById("macro-popover");
    const backdrop = document.getElementById("macro-popover-backdrop");
    if (pop) {
      pop.classList.remove("visible");
      pop.classList.remove("is-sheet");
      pop.classList.remove("is-modal");
      pop.classList.remove("is-wide");
      pop.classList.remove("is-pinned");
      pop.classList.remove("has-rich-body");
      pop.setAttribute("role", "tooltip");
    }
    if (backdrop) backdrop.classList.add("hidden");
    hidePopExtras();
    if (restoreFocus && wasPinned && state.lastPopoverTrigger && typeof state.lastPopoverTrigger.focus === "function") {
      state.lastPopoverTrigger.focus({ preventScroll: true });
      state.lastPopoverTrigger = null;
    }
  }

  function evaluateWatchHits() {
    const ov = state.overview;
    const r = state.watchRules;
    const hits = { fg: false, vk: false, symbols: new Set() };
    if (!ov) return hits;
    if (ov.sentiment.CNN_FG && ov.sentiment.CNN_FG.value <= r.fgMax) hits.fg = true;
    if (ov.sentiment.VKOSPI && ov.sentiment.VKOSPI.value >= r.vkMin) hits.vk = true;
    ov.indices.forEach((idx) => {
      const perGap = getBaselineGap(idx.per);
      const pbrGap = getBaselineGap(idx.pbr);
      const perHit = perGap !== null && perGap <= r.perGapMax;
      const pbrHit = pbrGap !== null && pbrGap <= r.pbrGapMax;
      if (perHit || pbrHit) hits.symbols.add(idx.symbol);
    });
    return hits;
  }

  function renderDailyBrief() {
    const ov = state.overview;
    if (!ov) return;
    const fg = ov.sentiment.CNN_FG;
    const vk = ov.sentiment.VKOSPI;
    const bInfo = baselineInfo();
    const parts = [];

    if (fg && vk) {
      const usFear = fg.value <= 25;
      const krFear = vk.value >= 28;
      if (usFear && krFear) {
        parts.push(`US(F&G ${fg.value.toFixed(1)})와 KR(VKOSPI ${vk.value.toFixed(1)}) 모두 공포 구간입니다.`);
      } else if (usFear) {
        parts.push(`US는 공포(F&G ${fg.value.toFixed(1)}), KR은 보통(VKOSPI ${vk.value.toFixed(1)}) 구간입니다.`);
      } else if (krFear) {
        parts.push(`KR은 공포 경계(VKOSPI ${vk.value.toFixed(1)}), US는 F&G ${fg.value.toFixed(1)}입니다.`);
      } else {
        parts.push(`심리 지표는 US F&G ${fg.value.toFixed(1)}, KR VKOSPI ${vk.value.toFixed(1)}입니다.`);
      }
    }

    const cheapIndices = ov.indices
      .map((i) => ({ symbol: i.symbol, gap: getBaselineGap(i.per) }))
      .filter((x) => x.gap !== null && x.gap <= state.watchRules.perGapMax)
      .sort((a, b) => a.gap - b.gap);
    if (cheapIndices.length) {
      const listStr = cheapIndices
        .slice(0, 4)
        .map((i) => `${i.symbol}(${i.gap.toFixed(1)}%)`)
        .join(", ");
      parts.push(`${bInfo.label} PER 하회 지수는 ${listStr}입니다.`);
    }

    const highMacros = ov.macro.filter(
      (m) => MACRO_STRIP_KEYS.has(m.key) && m.sample_years >= 8.5 && m.percentile !== null && m.percentile >= 85
    );
    if (highMacros.length) {
      const mStr = highMacros
        .slice(0, 3)
        .map((m) => `${m.korean_name} P${m.percentile}`)
        .join(", ");
      parts.push(`10년 기준 매크로 고점 경계는 ${mStr}입니다.`);
    }

    document.getElementById("daily-brief-text").textContent = parts.join(" ");

    const hits = evaluateWatchHits();
    const totalHits = (hits.fg ? 1 : 0) + (hits.vk ? 1 : 0) + hits.symbols.size;
    document.getElementById("watch-hit-count").textContent = `기준 충족 ${totalHits}건`;
  }

  function syncWatchInputs() {
    const bInfo = baselineInfo();
    document.getElementById("rule-fg-max").value = state.watchRules.fgMax;
    document.getElementById("rule-vk-min").value = state.watchRules.vkMin;
    document.getElementById("rule-per-gap").value = state.watchRules.perGapMax;
    document.getElementById("rule-pbr-gap").value = state.watchRules.pbrGapMax;
    const perLbl = document.getElementById("rule-per-label");
    const pbrLbl = document.getElementById("rule-pbr-label");
    if (perLbl) perLbl.textContent = `${bInfo.label} PER 괴리율 이하 (%)`;
    if (pbrLbl) pbrLbl.textContent = `${bInfo.label} PBR 괴리율 이하 (%)`;
  }

  function renderSentimentStrip() {
    const ov = state.overview;
    if (!ov) return;
    const fg = ov.sentiment.CNN_FG;
    const vk = ov.sentiment.VKOSPI;
    const hits = evaluateWatchHits();

    const isOverlayTab = state.chartTab === "overlay";
    const primInst = ov.indices.find((i) => i.symbol === primarySymbol());
    const fgActive =
      isOverlayTab &&
      (state.overlayKeys.includes("CNN_FG") ||
        (state.overlayKeys.includes("sentiment") && (!primInst || primInst.sentiment_key === "CNN_FG")));
    const vkActive =
      isOverlayTab &&
      (state.overlayKeys.includes("VKOSPI") ||
        (state.overlayKeys.includes("sentiment") && primInst && primInst.sentiment_key === "VKOSPI"));

    const fgPanel = document.getElementById("fg-panel");
    const fgPill = document.getElementById("fg-overlay-pill");
    if (fgPanel) {
      fgPanel.setAttribute("aria-pressed", String(fgActive));
      const c = Charts.macroColor("CNN_FG");
      fgPanel.style.borderColor = fgActive ? c : "";
      if (fgPill) {
        fgPill.innerHTML = fgActive
          ? `<span class="macro-active-dot" style="background:currentColor" aria-hidden="true"></span>중첩 중`
          : "클릭 중첩";
      }
    }

    const vkPanel = document.getElementById("vk-panel");
    const vkPill = document.getElementById("vk-overlay-pill");
    if (vkPanel) {
      vkPanel.setAttribute("aria-pressed", String(vkActive));
      const c = Charts.macroColor("VKOSPI");
      vkPanel.style.borderColor = vkActive ? c : "";
      if (vkPill) {
        vkPill.innerHTML = vkActive
          ? `<span class="macro-active-dot" style="background:currentColor" aria-hidden="true"></span>중첩 중`
          : "클릭 중첩";
      }
    }

    if (fg) {
      document.getElementById("fg-value").textContent = fg.value.toFixed(1);
      const badge = document.getElementById("fg-badge");
      badge.textContent = fg.label || "—";
      badge.className = `badge ${fg.value <= 25 ? "cheap" : fg.value >= 75 ? "expensive" : "neutral"}`;
      document.getElementById("fg-watch-badge").classList.toggle("hidden", !hits.fg);
      document.getElementById("fg-marker").style.left = `${Math.max(2, Math.min(98, fg.value))}%`;
      document.getElementById("fg-date").textContent = `기준일 ${fg.trade_date}`;
    }

    if (vk) {
      document.getElementById("vk-value").textContent = vk.value.toFixed(2);
      const badge = document.getElementById("vk-badge");
      badge.textContent = vk.label || "—";
      badge.className = `badge ${vk.value >= 28 ? "cheap" : vk.value <= 14 ? "expensive" : "neutral"}`;
      document.getElementById("vk-watch-badge").classList.toggle("hidden", !hits.vk);
      const pos = vk.standardized !== null ? vk.standardized : 50;
      document.getElementById("vk-marker").style.left = `${Math.max(2, Math.min(98, pos))}%`;
      document.getElementById("vk-date").textContent = `기준일 ${vk.trade_date}`;
    }
  }

  function renderMacroStrip() {
    const ov = state.overview;
    if (!ov) return;
    const grid = document.getElementById("macro-grid");
    const rootStyle = getComputedStyle(document.documentElement);
    const upCol = state.priceConvention === "KR" ? rootStyle.getPropertyValue("--kr-up") : rootStyle.getPropertyValue("--us-up");
    const dnCol = state.priceConvention === "KR" ? rootStyle.getPropertyValue("--kr-down") : rootStyle.getPropertyValue("--us-down");

    const fedObj = ov.macro.find((m) => m.key === "FEDFUNDS");
    const fedBtn = document.getElementById("toggle-fedfunds");
    if (fedBtn) {
      fedBtn.textContent =
        fedObj && fedObj.latest_value !== null
          ? `미국 기준금리 ${fedObj.latest_value.toFixed(2)}%`
          : "미국 기준금리";
    }

    const stripMacros = ov.macro.filter((m) => MACRO_STRIP_KEYS.has(m.key));
    const activeMacroKeys = state.overlayKeys.filter((k) => k !== "sentiment" && k !== "CNN_FG" && k !== "VKOSPI");
    grid.innerHTML = stripMacros
      .map((m) => {
        const active = state.chartTab === "overlay" && state.overlayKeys.includes(m.key);
        const dec = m.key === "USDKRW" ? 1 : 2;
        const deltaVal = m.change_1d;
        const isUp = deltaVal !== null && deltaVal >= 0;
        const deltaStr =
          deltaVal === null
            ? "—"
            : m.unit.includes("%")
              ? `${deltaVal >= 0 ? "+" : ""}${deltaVal.toFixed(2)}`
              : `${deltaVal >= 0 ? "▲" : "▼"} ${Math.abs(m.change_1d_pct || 0).toFixed(2)}%`;
        const pct = m.percentile !== null && m.percentile !== undefined ? m.percentile : 50;
        const winLabel = m.window_label || "10Y";
        const icon = MACRO_ICONS[m.key] || "";
        const mCol = Charts.macroColor(m.key);
        const activeDot = active
          ? `<span class="macro-active-dot" style="background:${mCol}" aria-hidden="true"></span>`
          : icon;
        const rightFoot =
          m.key === "US10Y" && fedObj && fedObj.latest_value !== null
            ? `기준 ${fedObj.latest_value.toFixed(2)}%`
            : m.as_of_date
              ? m.as_of_date.slice(5)
              : "—";
        const riskState = Charts.classifyMacroRisk ? Charts.classifyMacroRisk(m.key, m.latest_value) : "neutral";
        const riskZone = Charts.macroRiskZone ? Charts.macroRiskZone(m.key) : null;
        const riskBadge =
          riskState === "risk"
            ? `<span class="macro-risk-pill is-risk" title="${esc(riskZone ? riskZone.note : "")}">위험</span>`
            : riskState === "safe"
              ? `<span class="macro-risk-pill is-safe" title="${esc(riskZone ? riskZone.note : "")}">안전</span>`
              : "";
        return `
          <div class="macro-tile" role="button" tabindex="0" data-macro-key="${esc(m.key)}" aria-pressed="${active}" style="${active ? `border-color:${mCol}` : ""}">
            <div class="macro-top">
              <span class="macro-label-wrap">${activeDot}<span class="macro-name">${esc(m.korean_name)}</span></span>
              <span class="macro-right-head">
                ${riskBadge}
                <span class="macro-unit">${esc(m.unit)}</span>
                <button type="button" class="macro-info-btn" data-macro-info="${esc(m.key)}" aria-label="${esc(m.korean_name)} 쉬운 설명 보기">?</button>
              </span>
            </div>
            <div class="macro-val-row">
              <span class="macro-val tabular">${fmtNum(m.latest_value, dec)}</span>
              <span class="macro-delta tabular" style="color:${isUp ? upCol : dnCol}">${esc(deltaStr)}</span>
            </div>
            <div class="macro-pct-bar">
              <div class="macro-pct-fill" style="width:${pct}%"></div>
            </div>
            <div class="macro-foot">
              <span>${esc(winLabel)} 백분위 P${pct}</span>
              <span class="tabular">${esc(rightFoot)}</span>
            </div>
          </div>
        `;
      })
      .join("");

    const mHint = document.getElementById("macro-selected-hint");
    const mReset = document.getElementById("reset-macro-overlay");
    const primInstForHint = ov.indices.find((i) => i.symbol === primarySymbol());
    const primSentKey = primInstForHint ? primInstForHint.sentiment_key : "CNN_FG";
    const resolvedOverlayKeys = Array.from(
      new Set(state.overlayKeys.map((k) => (k === "sentiment" ? primSentKey : k)))
    );
    const SENT_NAMES = { CNN_FG: "CNN F&G", VKOSPI: "VKOSPI" };
    if (mHint) {
      if (state.chartTab === "overlay" && resolvedOverlayKeys.length > 0) {
        const names = resolvedOverlayKeys
          .map((k) => {
            if (SENT_NAMES[k]) return SENT_NAMES[k];
            const obj = ov.macro.find((x) => x.key === k);
            return obj ? obj.korean_name : k;
          })
          .join(" · ");
        mHint.textContent = `${resolvedOverlayKeys.length}개 우측 점선 중첩 중 (${names})`;
      } else {
        mHint.textContent = "선택 안 함 (0개) · 클릭해 매크로·심리지표를 자유롭게 중첩 · ?로 쉬운 설명";
      }
    }
    if (mReset) {
      mReset.classList.toggle("hidden", !(state.chartTab === "overlay" && state.overlayKeys.length > 0));
    }
  }

  function renderIndexGrid() {
    const ov = state.overview;
    if (!ov) return;
    const grid = document.getElementById("index-grid");
    const rootStyle = getComputedStyle(document.documentElement);
    const upCol = state.priceConvention === "KR" ? rootStyle.getPropertyValue("--kr-up") : rootStyle.getPropertyValue("--us-up");
    const dnCol = state.priceConvention === "KR" ? rootStyle.getPropertyValue("--kr-down") : rootStyle.getPropertyValue("--us-down");
    const bInfo = baselineInfo();
    const hits = evaluateWatchHits();

    grid.innerHTML = ov.indices
      .map((idx) => {
        const selected = state.selectedSymbols.includes(idx.symbol);
        const symColor = Charts.symbolColor(idx.symbol);
        const isUp = (idx.change_1d_pct || 0) >= 0;
        const dec = idx.symbol === "SCHD" ? 2 : idx.market === "KR" ? 2 : 1;
        const ttm = resolveTrailingPer(idx);
        const perGap = ttm.gapPct;
        const pbrGap = getBaselineGap(idx.pbr);
        const perCls = perGap !== null && perGap <= -5 ? "delta-cheap" : perGap !== null && perGap >= 5 ? "delta-expensive" : "delta-neutral";
        const pbrCls = pbrGap !== null && pbrGap <= -5 ? "delta-cheap" : pbrGap !== null && pbrGap >= 5 ? "delta-expensive" : "delta-neutral";
        const srcStr = idx.valuation_source || "";
        const isImplied = srcStr.includes("implied");
        const isWatch = hits.symbols.has(idx.symbol);
        const icon = INDEX_ICONS[idx.symbol] || "";
        const ddVal = idx.drawdown_52w_pct;
        const perScopeTag = ttm.tag ? ` <span class="metric-fwd-tag">(${esc(ttm.tag)})</span>` : "";
        const pbrTooltip =
          isImplied || srcStr === "naver_ex_semi_ttm" || srcStr === "naver_top60_ttm"
            ? `직전 연말 KRX 공식치 + 당기 유보이익 반영 추정 PBR · ${bInfo.label} 대비 괴리율`
            : `${bInfo.label} 대비 PBR 괴리율`;
        const fwd = resolveForwardPer(idx);
        const fwdCls =
          fwd.gapPct !== null && fwd.gapPct <= -5
            ? "delta-cheap"
            : fwd.gapPct !== null && fwd.gapPct >= 5
              ? "delta-expensive"
              : "delta-neutral";
        const fwdHtml =
          fwd.value !== null
            ? `<div class="metric-line metric-fwd-line" title="12개월 선행 PER (${esc(fwd.tag)}) · ${esc(fwd.fwdBenchLabel)} 대비 괴리율">
                <span class="metric-label">선행 PER <strong class="tabular" style="color:var(--text)">${fwd.value.toFixed(1)}x</strong> <span class="metric-fwd-tag">(${esc(fwd.tag)})</span></span>
                <span class="tabular ${fwdCls}">${fmtSigned(fwd.gapPct, "%")}</span>
              </div>`
            : "";

        return `
          <div class="index-tile" role="button" tabindex="0" data-symbol="${esc(idx.symbol)}" aria-pressed="${selected}" style="--tile-color:${symColor}">
            <div class="tile-top">
              <span class="tile-symbol-wrap">
                ${selected ? `<span class="series-dot" style="background:${symColor}" aria-hidden="true"></span>` : icon}
                <span class="tile-symbol">${esc(idx.symbol)}</span>
              </span>
              <span class="tile-tags">
                ${isWatch ? `<span class="badge cheap" title="${esc(bInfo.label)} 기준 저평가 조건 충족"><span class="hide-xs">저평가 기준</span><span class="show-xs">저평가</span></span>` : `<span class="tile-market">${esc(idx.market)}</span>`}
                <button type="button" class="macro-info-btn" data-index-info="${esc(idx.symbol)}" aria-label="${esc(idx.symbol)} PER·PBR 도움말 보기">?</button>
              </span>
            </div>
            <div class="tile-name">${esc(idx.name)}</div>
            <div class="tile-price-row">
              <span class="tile-price tabular">${fmtNum(idx.latest_close, dec)}</span>
              <span class="tile-chg tabular" style="color:${isUp ? upCol : dnCol}">
                ${idx.change_1d_pct === null ? "—" : `${isUp ? "▲" : "▼"} ${Math.abs(idx.change_1d_pct).toFixed(2)}%`}
              </span>
            </div>
            <div class="tile-dd">
              <span>52주 고점 대비</span>
              <span class="tabular ${ddVal !== null && ddVal <= -20 ? "delta-expensive" : ""}">${ddVal !== null && ddVal !== undefined ? `${ddVal.toFixed(1)}%` : "—"}</span>
            </div>
            <div class="tile-metrics">
              <div class="metric-line" title="${esc(ttm.tooltip)}">
                <span class="metric-label">확정 PER <strong class="tabular" style="color:var(--text)">${ttm.value !== null ? `${ttm.value.toFixed(1)}x` : "—"}</strong>${perScopeTag}</span>
                <span class="tabular ${perCls}">${fmtSigned(perGap, "%")}</span>
              </div>
              ${fwdHtml}
              <div class="metric-line" title="${esc(pbrTooltip)}">
                <span class="metric-label">PBR <strong class="tabular" style="color:var(--text)">${idx.pbr.live !== null ? `${idx.pbr.live.toFixed(2)}x` : "—"}</strong></span>
                <span class="tabular ${pbrCls}">${fmtSigned(pbrGap, "%")}</span>
              </div>
            </div>
          </div>
        `;
      })
      .join("");

    const countBadge = document.getElementById("selected-count-hint");
    if (countBadge) {
      countBadge.textContent =
        state.chartTab === "sectors"
          ? "섹터 분석 보는 중 · 대표 지수 클릭 시 중첩 차트로 이동"
          : `${state.selectedSymbols.length}개 선택됨 · 클릭해 여러 지수를 다른 색으로 중첩 비교`;
    }
  }

  function fmtKst(isoStr, includeSeconds = false) {
    if (!isoStr) return "—";
    const s = String(isoStr).trim();
    const normalized = /([zZ]|[+-]\d{2}:?\d{2})$/.test(s) ? s : `${s.replace(" ", "T")}Z`;
    const ms = Date.parse(normalized);
    if (!Number.isFinite(ms)) return s.replace("T", " ").slice(0, includeSeconds ? 19 : 16);
    const kst = new Date(ms + 9 * 3600 * 1000);
    const p = (n) => String(n).padStart(2, "0");
    const base = `${kst.getUTCFullYear()}-${p(kst.getUTCMonth() + 1)}-${p(kst.getUTCDate())} ${p(kst.getUTCHours())}:${p(kst.getUTCMinutes())}`;
    return includeSeconds ? `${base}:${p(kst.getUTCSeconds())}` : base;
  }

  function renderSyncStatus() {
    const ov = state.overview;
    if (!ov) return;
    const runs = Object.values(ov.last_syncs || {});
    const latest = runs.sort((a, b) => (b.id || 0) - (a.id || 0))[0];
    const label = document.getElementById("sync-status-label");
    const dot = document.getElementById("sync-status-dot");
    if (!latest) {
      label.textContent = "동기화 기록 없음";
      dot.className = "status-dot warn";
      return;
    }
    const ts = fmtKst(latest.finished_at || latest.started_at, false);
    label.textContent = `최근 동기화 ${ts} KST (${latest.status})`;
    dot.className = `status-dot ${latest.status === "success" ? "" : latest.status === "failed" ? "error" : "warn"}`;
  }

  function renderToolbarState() {
    const bInfo = baselineInfo();

    document.querySelectorAll("[data-baseline]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.baseline === state.baseline));
    });
    document.querySelectorAll("[data-kr-fwd]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.krFwd === state.krFwdMode));
    });
    document.querySelectorAll("[data-chart-type]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.chartType === state.chartType));
    });

    document.querySelectorAll("[data-chart-tab]").forEach((btn) => {
      btn.setAttribute("aria-selected", String(btn.dataset.chartTab === state.chartTab));
    });
    document.getElementById("pane-overlay").classList.toggle("hidden", state.chartTab !== "overlay");
    document.getElementById("pane-valuations").classList.toggle("hidden", state.chartTab !== "valuations");
    document.getElementById("pane-compare").classList.toggle("hidden", state.chartTab !== "compare");
    const paneSec = document.getElementById("pane-sectors");
    if (paneSec) paneSec.classList.toggle("hidden", state.chartTab !== "sectors");

    document.getElementById("controls-overlay").classList.toggle("hidden", state.chartTab !== "overlay");
    document.getElementById("controls-valuations").classList.toggle("hidden", state.chartTab !== "valuations");
    document.getElementById("controls-compare").classList.toggle("hidden", state.chartTab !== "compare");
    const ctrlSec = document.getElementById("controls-sectors");
    if (ctrlSec) ctrlSec.classList.toggle("hidden", state.chartTab !== "sectors");

    document.querySelectorAll("[data-sector-tier]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.sectorTier === state.sectorTier));
    });
    document.querySelectorAll("[data-sector-style]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.sectorStyle === state.sectorStyle));
    });
    document.querySelectorAll("[data-sector-metric]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.sectorMetric === state.sectorMetric));
    });
    document.querySelectorAll("[data-sector-window]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.sectorWindow === state.sectorWindow));
    });
    document.querySelectorAll("[data-sector-rs]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.sectorRs === state.sectorRsPeriod));
    });

    const countBadge = document.getElementById("selected-count-hint");
    if (countBadge) {
      countBadge.textContent =
        state.chartTab === "sectors"
          ? "섹터 분석 보는 중 · 대표 지수 클릭 시 중첩 차트로 이동"
          : `${state.selectedSymbols.length}개 선택됨 · 클릭해 여러 지수를 다른 색으로 중첩 비교`;
    }

    document.querySelectorAll("[data-range]").forEach((btn) => {
      const isEventActive = Boolean(HISTORICAL_EVENTS[state.zoomPreset]);
      btn.setAttribute("aria-pressed", String(!isEventActive && btn.dataset.range === state.range));
    });
    document.querySelectorAll("[data-zoom]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.zoom === state.zoomPreset));
    });
    const evSel = document.getElementById("event-select");
    if (evSel) {
      const isEv = Boolean(HISTORICAL_EVENTS[state.zoomPreset]);
      evSel.value = isEv ? state.zoomPreset : "none";
      evSel.classList.toggle("is-active", isEv);
    }
    const ovSel = document.getElementById("overlay-select");
    if (ovSel) {
      const multiOpt = ovSel.querySelector('option[value="__multi__"]');
      if (state.overlayKeys.length > 1) {
        if (multiOpt) multiOpt.textContent = `다중 중첩 중 (${state.overlayKeys.length}개)`;
        ovSel.value = "__multi__";
      } else if (state.overlayKeys.length === 1) {
        ovSel.value = state.overlayKeys[0];
      } else {
        ovSel.value = "none";
      }
    }
    const fairBtn = document.getElementById("toggle-fair-band");
    const fairBasisGroup = document.getElementById("fair-basis-group");
    const canShowFair = state.selectedSymbols.length === 1 && !isPreValuationEvent();
    if (fairBtn) {
      fairBtn.classList.toggle("hidden", !canShowFair);
      fairBtn.setAttribute("aria-pressed", String(state.showFairBand));
    }
    if (fairBasisGroup) {
      fairBasisGroup.classList.toggle("hidden", !(canShowFair && state.showFairBand));
    }
    document.querySelectorAll("[data-fair-metric]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.fairMetric === state.fairMetric));
    });
    const fedBtn = document.getElementById("toggle-fedfunds");
    if (fedBtn) fedBtn.setAttribute("aria-pressed", String(state.overlayKeys.includes("FEDFUNDS")));
    document.getElementById("toggle-log").setAttribute("aria-pressed", String(state.logScale));

    const loadedOverlays =
      state.chartTab === "overlay" && state.overlayData && Array.isArray(state.overlayData.overlays)
        ? state.overlayData.overlays.filter(
            (o) => o && o.has_data !== false && Array.isArray(o.values) && o.values.some((v) => v !== null && v !== undefined)
          )
        : null;
    const effectiveKeys = loadedOverlays
      ? loadedOverlays.map((o) => o.key)
      : state.overlayKeys;
    const isSingleOv = effectiveKeys.length === 1;
    const isSingleSent =
      isSingleOv &&
      (effectiveKeys[0] === "sentiment" || effectiveKeys[0] === "CNN_FG" || effectiveKeys[0] === "VKOSPI");
    const isSingleMacroWithZone =
      isSingleOv && !isSingleSent && Boolean(Charts.macroRiskZone && Charts.macroRiskZone(effectiveKeys[0]));
    const primInst = state.overview ? state.overview.indices.find((i) => i.symbol === primarySymbol()) : null;
    const resolvedIsVk =
      isSingleSent &&
      (effectiveKeys[0] === "VKOSPI" || (effectiveKeys[0] === "sentiment" && primInst && primInst.sentiment_key === "VKOSPI"));

    const US_SYMBOLS = new Set(["SPX", "NDX", "SOX", "SCHD"]);
    const hasUsSelected = state.selectedSymbols.some((s) => US_SYMBOLS.has(s));
    const krwBtn = document.getElementById("toggle-krw");
    if (krwBtn) {
      krwBtn.classList.toggle("hidden", !hasUsSelected);
      krwBtn.setAttribute("aria-pressed", String(state.krwMode && hasUsSelected));
    }
    const mddBtn = document.getElementById("toggle-mdd");
    if (mddBtn) {
      mddBtn.setAttribute("aria-pressed", String(state.showMdd));
    }

    const bandsBtn = document.getElementById("toggle-bands");
    bandsBtn.classList.toggle("hidden", !(isSingleSent || isSingleMacroWithZone));
    bandsBtn.textContent = isSingleSent ? "공포·탐욕 음영" : "위험·안전 음영";
    bandsBtn.setAttribute("aria-pressed", String(state.showBands));
    document.getElementById("toggle-invert-vkospi").classList.toggle("hidden", !resolvedIsVk);
    document.getElementById("toggle-invert-vkospi").setAttribute("aria-pressed", String(state.invertVkospi));

    document.getElementById("metric-per-btn").setAttribute("aria-pressed", String(state.valMetric === "per"));
    document.getElementById("metric-pbr-btn").setAttribute("aria-pressed", String(state.valMetric === "pbr"));
    document.getElementById("metric-yg-btn").setAttribute("aria-pressed", String(state.valMetric === "yield_gap"));

    document.getElementById("matrix-per-btn").setAttribute("aria-pressed", String(state.matrixMetric === "per"));
    document.getElementById("matrix-pbr-btn").setAttribute("aria-pressed", String(state.matrixMetric === "pbr"));
    document.getElementById("matrix-zscore-btn").setAttribute("aria-pressed", String(state.matrixScale === "zscore"));
    document.getElementById("matrix-pct-btn").setAttribute("aria-pressed", String(state.matrixScale === "pct"));

    const valPill = document.getElementById("val-baseline-pill");
    if (valPill) valPill.textContent = `기준선 · ${bInfo.label}`;
    const matPill = document.getElementById("matrix-baseline-pill");
    if (matPill) {
      matPill.textContent =
        state.matrixScale === "zscore"
          ? "X축 · 10년 평균 기준 Z-Score (σ)"
          : `X축 · ${bInfo.label} 대비 괴리율 (%)`;
    }

    const thRef = document.getElementById("th-baseline-ref");
    const thGap = document.getElementById("th-baseline-gap");
    if (thRef) thRef.textContent = `기준값 (${bInfo.short})`;
    if (thGap) thGap.textContent = `${bInfo.short} 괴리`;

    const thScPer = document.getElementById("th-sc-per");
    const thScPbr = document.getElementById("th-sc-pbr");
    if (thScPer) thScPer.textContent = `PER (${bInfo.short})`;
    if (thScPbr) thScPbr.textContent = `PBR (${bInfo.short})`;
  }

  let activeTabReqSeq = 0;

  async function loadAndRenderActiveTab() {
    const reqId = ++activeTabReqSeq;
    try {
      showError(null);
      const syms = state.selectedSymbols;
      if (state.chartTab === "overlay") {
        const ev = HISTORICAL_EVENTS[state.zoomPreset] || null;
        const dateQs = ev ? `&start=${ev.start}${ev.end ? `&end=${ev.end}` : ""}` : "";
        const ovParam = encodeURIComponent(state.overlayKeys.length ? state.overlayKeys.join(",") : "none");
        const curParam = state.krwMode ? "&currency=KRW" : "";
        let data;
        if (syms.length === 1) {
          data = await apiGet(`/api/indices/${syms[0]}/overlay?range=${state.range}&overlay=${ovParam}${curParam}${dateQs}`);
          data.isMulti = false;
        } else {
          data = await apiGet(
            `/api/compare?symbols=${encodeURIComponent(syms.join(","))}&range=${state.range}&overlay=${ovParam}${curParam}${dateQs}`
          );
          data.isMulti = true;
        }
        if (reqId !== activeTabReqSeq) return;
        state.overlayData = data;
        renderOverlaySection();
      } else if (state.chartTab === "valuations") {
        const list = await Promise.all(syms.map((s) => apiGet(`/api/indices/${s}/valuations`)));
        if (reqId !== activeTabReqSeq) return;
        state.valuationDataList = list;
        renderValuationSection();
      } else if (state.chartTab === "sectors") {
        const sData = await apiGet(
          `/api/sectors?tier=${encodeURIComponent(state.sectorTier)}&style=${encodeURIComponent(state.sectorStyle)}&metric=${encodeURIComponent(state.sectorMetric)}&window=${encodeURIComponent(state.sectorWindow)}`
        );
        if (reqId !== activeTabReqSeq) return;
        state.sectorData = sData;
        renderSectorSection();
      } else {
        const mData = await apiGet(`/api/matrix?metric=${state.matrixMetric}&baseline=${state.baseline}`);
        if (reqId !== activeTabReqSeq) return;
        state.matrixData = mData;
        renderCompareSection();
      }
    } catch (err) {
      if (reqId !== activeTabReqSeq) return;
      showError(`데이터를 불러오지 못했습니다: ${err.message}`);
    }
  }

  function renderOverlaySection(renderOpts = {}) {
    const data = state.overlayData;
    if (!data) return;
    const titleEl = document.getElementById("overlay-title");
    const ovItems = Array.isArray(data.overlays) && data.overlays.length ? data.overlays : (data.overlay ? [data.overlay] : []);
    const ovNamesText = ovItems.map((o) => o.name).join(" · ");
    const isKrwMode = data.currency_mode === "KRW";
    const krwTag = isKrwMode ? " (원화 환산)" : "";
    if (data.isMulti) {
      const names = data.series.map((s) => s.symbol).join(" · ");
      const baseLbl = isKrwMode ? "Base = 100 · 원화 환산" : "Base = 100";
      titleEl.textContent = ovNamesText ? `${names} (${baseLbl}) × ${ovNamesText}` : `${names} (${baseLbl})`;
    } else {
      titleEl.textContent = ovNamesText
        ? `${formatIndexTitle(data.name, data.symbol)}${krwTag} × ${ovNamesText}`
        : `${formatIndexTitle(data.name, data.symbol)}${krwTag}`;
    }
    let corrNote = "";
    if (!data.isMulti && data.correlation && data.correlation.r !== undefined) {
      corrNote = ` · 상관계수 r = ${data.correlation.r > 0 ? "+" : ""}${data.correlation.r.toFixed(2)} (${data.correlation.n}일)`;
    } else if (data.isMulti && data.correlations) {
      const pairs = Object.entries(data.correlations)
        .slice(0, 3)
        .map(([sym, c]) => `${sym} ${c.r > 0 ? "+" : ""}${c.r.toFixed(2)}`);
      if (pairs.length) corrNote = ` · 상관계수 r(${pairs.join(", ")})`;
    }
    const ev = HISTORICAL_EVENTS[state.zoomPreset] || null;
    const evPill = document.getElementById("event-context-pill");
    if (evPill) {
      if (ev) {
        let ddText = "";
        if (!data.isMulti && data.period_drawdown_pct !== null && data.period_drawdown_pct !== undefined) {
          ddText = ` · 구간 최대 낙폭 <strong>${data.period_drawdown_pct.toFixed(1)}%</strong>`;
        } else if (data.isMulti && data.period_drawdowns) {
          const parts = Object.entries(data.period_drawdowns)
            .slice(0, 3)
            .map(([sym, dd]) => `${esc(sym)} <strong>${dd.toFixed(1)}%</strong>`);
          if (parts.length) ddText = ` · 최대 낙폭 ${parts.join(", ")}`;
        }
        evPill.innerHTML = `${esc(ev.note)}${ddText}`;
        evPill.classList.remove("hidden");
      } else {
        evPill.classList.add("hidden");
      }
    }

    // Dynamic Fair-Value River (1안 + US/KR differentiated model + PER/PBR toggle + Toss-style hint)
    let fairBand = null;
    let plainHintHtml = "";
    const fmtPxHint = (v) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return "—";
      if (isKrwMode && Math.abs(n) >= 1000000) return `${Math.round(n / 10000).toLocaleString("en-US")}만원`;
      return Math.abs(n) >= 100 ? Math.round(n).toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 1 });
    };

    if (!data.isMulti && state.showFairBand && !isPreValuationEvent() && state.overview) {
      const idx = state.overview.indices.find((i) => i.symbol === data.symbol);
      if (idx && idx.latest_close && idx.per && idx.pbr) {
        const bInfo = baselineInfo();
        const fxScale = isKrwMode && data.fx_latest && Number(data.fx_latest) > 0 ? Number(data.fx_latest) : 1;
        const px = idx.latest_close * fxScale;
        const includeFuture = !isPastFixedEvent();

        if (state.fairMetric === "pbr") {
          const pbrInfo = computeJustifiedPbr(idx);
          const refPbr = pbrInfo.refPbr;
          const justifiedPbr = pbrInfo.justifiedPbr;
          const livePbr = idx.pbr.live;
          const fairPbrNow = justifiedPbr && livePbr && livePbr > 0 ? px * (justifiedPbr / livePbr) : null;
          const pbrGapAdj = fairPbrNow && fairPbrNow > 0 ? Number((((px - fairPbrNow) / fairPbrNow) * 100).toFixed(1)) : getBaselineGap(idx.pbr);
          const roeText =
            pbrInfo.roeRefPct !== null && pbrInfo.roeLivePct !== null
              ? `ROE ${pbrInfo.roeRefPct}% → ${pbrInfo.roeLivePct}% 반영, 정당 PBR ${justifiedPbr.toFixed(2)}배`
              : `정당 PBR ${justifiedPbr ? justifiedPbr.toFixed(2) : "—"}배`;
          let rerateTarget = null;
          let futurePillLabel = null;
          let futureSeriesName = null;
          let futureTooltipTitle = null;
          let futureTooltipMetric = null;
          let futureTooltipFoot = null;
          let pocketLabel = null;

          if (idx.symbol === "KOSPI" && includeFuture && livePbr && livePbr > 0) {
            rerateTarget = px * (1.5 / livePbr);
            const rerateUp = ((rerateTarget - px) / px) * 100;
            futurePillLabel = `밸류업 ${fmtPxHint(rerateTarget)} (1.5x)`;
            futureSeriesName = "밸류업 리레이팅 (PBR 1.5x)";
            futureTooltipTitle = "코스피 PBR 리레이팅 참고 (+12M)";
            futureTooltipMetric = "밸류업 PBR 1.50배";
            futureTooltipFoot = `현재가 ${fmtPxHint(px)} (유보이익 반영 PBR ${livePbr.toFixed(2)}x) · 리레이팅 시 ${rerateUp >= 0 ? "+" : ""}${rerateUp.toFixed(1)}%`;
            pocketLabel = "리레이팅";
          }

          fairBand = {
            metric: "pbr",
            curveName: "ROE 보정 PBR 적정가",
            anchors: data.bps_anchors || [],
            refMult: justifiedPbr,
            baselineLabel: bInfo.short,
            fairTtm: fairPbrNow,
            fairFwd: rerateTarget,
            ttmGap: pbrGapAdj,
            fwdGap: rerateTarget ? Number((((px - rerateTarget) / rerateTarget) * 100).toFixed(1)) : null,
            isLiveView: includeFuture,
            includeFuture: Boolean(rerateTarget),
            futurePillLabel,
            futureSeriesName,
            futureTooltipTitle,
            futureTooltipMetric,
            futureTooltipFoot,
            pocketLabel
          };

          if (idx.symbol === "KOSPI") {
            plainHintHtml = `코스피는 당기 유보이익 반영 PBR(<strong>${livePbr ? livePbr.toFixed(2) : "—"}배</strong>)과 <strong>ROE 보정 정당 PBR(${justifiedPbr ? justifiedPbr.toFixed(2) : "—"}배 · ${roeText})</strong> 기준 바닥이 <strong>${fairPbrNow ? fmtPxHint(fairPbrNow) : "—"}</strong>, 밸류업 1.5배는 <strong>${rerateTarget ? fmtPxHint(rerateTarget) : "—"}</strong>예요.`;
          } else if (idx.market === "US") {
            plainHintHtml = `미국 지수는 자사주·수익성 상승(${roeText})을 반영한 <strong>ROE 보정 PBR 적정가</strong>가 <strong>${fairPbrNow ? fmtPxHint(fairPbrNow) : "—"}</strong>예요. 핵심 판단은 이익(PER)과 함께 보세요.`;
          } else {
            plainHintHtml = `코스닥은 유보이익 반영 PBR(<strong>${livePbr ? livePbr.toFixed(2) : "—"}배</strong>)과 ${roeText} 기준 적정가가 <strong>${fairPbrNow ? fmtPxHint(fairPbrNow) : "—"}</strong>이에요.`;
          }
        } else {
          const refPer = getBaselineRef(idx.per);
          const ttmPer = idx.per.live;
          const fwd = resolveForwardPer(idx);
          const fwdCalc = computeForwardTarget(idx, px, refPer, ttmPer, fwd);
          const fairTtm = fwdCalc.fairTtm;
          const fairFwd = fwdCalc.fairFwd;
          const fwdRange = fwdCalc.fwdRange;
          const fwdGap = fwdCalc.fwdGap;
          const pbrInfo = computeJustifiedPbr(idx);
          const pbrFloor = pbrInfo.justifiedPbr && idx.pbr.live ? px * (pbrInfo.justifiedPbr / idx.pbr.live) : null;

          let futureTooltipTitle = null;
          let futureTooltipFoot = null;
          if (fwdRange) {
            futureTooltipTitle =
              idx.symbol === "KOSPI"
                ? state.krFwdMode === "semi"
                  ? "반도체 2강 사이클 목표 레인지 (+12M)"
                  : state.krFwdMode === "ex_semi"
                    ? "비반도체 26종목 기준선 연동 목표 (+12M)"
                    : "증권가 선행 목표 레인지 (+12M)"
                : idx.market === "US"
                  ? "기준선 연동 선행 목표 레인지 (+12M)"
                  : "코스닥 선행 목표 레인지 (+12M)";
            futureTooltipFoot = `${fwdCalc.note} · 선행 PER ${fwd.value.toFixed(2)}x · 현재가 ${fmtPxHint(px)}`;

            if (idx.symbol === "KOSPI") {
              if (state.krFwdMode === "semi") {
                plainHintHtml = `삼전·하닉 2강(선행 <strong>${fwd.value.toFixed(2)}배</strong>)은 호황 정점 할인 <strong>5~7배(${fmtPxHint(fwdRange.low)} ~ ${fmtPxHint(fwdRange.high)})</strong> 기준이에요. 금색 현행 곡선은 반도체 착시 방지를 위해 비반도체 체력(<strong>${ttmPer.toFixed(1)}배 → ${fmtPxHint(fairTtm)}</strong>)을 유지해요.`;
              } else if (state.krFwdMode === "ex_semi") {
                plainHintHtml = `반도체 제외 26개 대형주(선행 <strong>${fwd.value.toFixed(1)}배</strong> · 비반도체 선행 평균 10배 대비 <strong>${fmtSigned(fwd.gapPct, "%")}</strong>) 기준 현행 적정가 <strong>${fmtPxHint(fairTtm)}</strong>, +12M 목표는 <strong>보수 ${fmtPxHint(fwdRange.low)} · 중립 ${fmtPxHint(fwdRange.mid)} · 강세 ${fmtPxHint(fwdRange.high)}</strong>예요.`;
              } else {
                plainHintHtml = `코스피 시총상위 전체(선행 <strong>${fwd.value.toFixed(2)}배</strong>) 1년 목표는 증권가 <strong>6~8.5배(${fmtPxHint(fwdRange.low)} · ${fmtPxHint(fwdRange.mid)} · ${fmtPxHint(fwdRange.high)})</strong>, 금색 현행 곡선은 반도체 착시 방지를 위해 비반도체 체력(<strong>${ttmPer.toFixed(1)}배 → ${fmtPxHint(fairTtm)}</strong>)을 기준으로 유지해요.`;
              }
            } else if (idx.market === "US") {
              plainHintHtml = `${esc(bInfo.label)} 기준 현행 적정가 <strong>${fmtPxHint(fairTtm)}</strong>에서 1년 이익 성장 보정(<strong>${fmtSigned(fwdCalc.gEffPct, "%")}</strong>)을 반영한 +12M 목표는 <strong>보수 ${fmtPxHint(fwdRange.low)} · 중립 ${fmtPxHint(fwdRange.mid)} · 강세 ${fmtPxHint(fwdRange.high)}</strong>예요.`;
            } else {
              plainHintHtml = `코스닥 흑자 기준 현행 적정가 <strong>${fmtPxHint(fairTtm)}</strong>에서 선행 컨센서스 성장 보정(<strong>${fmtSigned(fwdCalc.gEffPct, "%")}</strong>)을 더해 <strong>보수 ${fmtPxHint(fwdRange.low)} · 중립 ${fmtPxHint(fwdRange.mid)} · 강세 ${fmtPxHint(fwdRange.high)}</strong>로 보여드려요.`;
            }
          }

          fairBand = {
            metric: "per",
            anchors: data.eps_anchors || [],
            refMult: refPer,
            baselineLabel: bInfo.short,
            fairTtm,
            fairFwd,
            fwdRange,
            ttmGap: getBaselineGap(idx.per),
            fwdGap,
            isLiveView: includeFuture,
            includeFuture,
            futureSeriesName:
              idx.symbol === "KOSPI" && state.krFwdMode !== "ex_semi"
                ? "증권가 선행 목표 (+12M)"
                : "기준선 연동 선행 목표 (+12M)",
            futureTooltipTitle,
            futureTooltipFoot
          };
        }
      }
    }

    const hintBar = document.getElementById("fair-plain-hint");
    const hintText = document.getElementById("fair-plain-text");
    if (hintBar && hintText) {
      if (plainHintHtml && !isPastFixedEvent()) {
        hintText.innerHTML = plainHintHtml;
        hintBar.classList.remove("hidden");
      } else {
        hintBar.classList.add("hidden");
      }
    }

    const isEmpty = !data.dates || data.dates.length === 0;
    const missingMultiSyms = data.isMulti
      ? data.series.filter((s) => !s.values || !s.values.some((v) => v !== null && v !== undefined)).map((s) => s.symbol)
      : [];

    const krwNotePrefix =
      isKrwMode && data.fx_start && data.fx_end
        ? `원화 환산 (환율 ${Math.round(data.fx_start).toLocaleString("en-US")}→${Math.round(data.fx_end).toLocaleString("en-US")}원, ${data.fx_change_pct >= 0 ? "+" : ""}${Number(data.fx_change_pct).toFixed(1)}%) · `
        : "";
    const modeLabel = `${krwNotePrefix}${state.chartType === "scatter" ? "점도표 · " : state.chartType === "dot-trend" ? "점도표+20일 추세 · " : ""}`;
    const visibleOvItems = ovItems.filter(
      (o) => o && o.has_data !== false && Array.isArray(o.values) && o.values.some((v) => v !== null && v !== undefined)
    );
    const missingOvItems = ovItems.filter((o) => !visibleOvItems.includes(o));
    const isMultiOv = visibleOvItems.length > 1;
    let note;
    if (ovItems.length === 0) {
      note = `${modeLabel}지수 단독 보기 (매크로·심리 0개) · 위 매크로·심리 카드를 클릭해 자유롭게 중첩`;
    } else if (visibleOvItems.length === 0) {
      const firstOv = ovItems[0];
      if (firstOv && firstOv.kind === "sentiment") {
        note = `${modeLabel}2016년 이전 구간은 심리 지표 데이터가 없어 주가만 표시됩니다 · 미국 기준금리·WTI·환율 중첩 권장`;
      } else if (firstOv && firstOv.key === "HY_OAS") {
        note = `${modeLabel}HY_OAS는 FRED 라이선스 제약으로 최근 3년(2023-12~)만 제공됩니다 · 주가만 표시 중`;
      } else {
        note = `${modeLabel}선택한 중첩 지표의 해당 구간 데이터가 없어 주가만 표시됩니다`;
      }
    } else if (isMultiOv) {
      const hasSent = visibleOvItems.some((o) => o.kind === "sentiment");
      const axisNote = data.overlays_same_unit
        ? `동일 단위(${visibleOvItems[0].unit || "%"}) 우측 축 직접 비교`
        : "단위가 다른 중첩 지표 우측 축 구간 정규화(0~100) · 호버 시 실제 원단위 수치 표시";
      note = `${modeLabel}${hasSent ? "매크로·심리" : "다중 매크로"} ${visibleOvItems.length}종 점선 중첩 · ${axisNote}`;
    } else {
      const singleOv = visibleOvItems[0];
      const mZone = singleOv && singleOv.kind === "macro" && Charts.macroRiskZone ? Charts.macroRiskZone(singleOv.key) : null;
      note =
        singleOv && singleOv.kind === "sentiment"
          ? singleOv.key === "VKOSPI"
            ? `${modeLabel}VKOSPI 공포 경계 ≥ 28${state.invertVkospi ? " · 축 반전" : ""}${corrNote}`
            : `${modeLabel}CNN Fear & Greed 공포 ≤ 25 · 탐욕 ≥ 75${corrNote}`
          : mZone
            ? `${modeLabel}${mZone.note}${corrNote}`
            : `${modeLabel}매크로 지표 중첩 (${singleOv ? singleOv.unit : ""})${corrNote}`;
    }
    if (isEmpty) {
      note = "선택한 지수는 해당 사건 시점에 상장 전(예: SCHD 2011년 10월 상장)이라 데이터가 없습니다";
    } else if (visibleOvItems.length > 0 && missingOvItems.length > 0) {
      note += ` · ${missingOvItems.map((o) => o.name).join(", ")} 해당 구간 데이터 없음`;
    }
    if (!isEmpty && missingMultiSyms.length) {
      note += ` · ${missingMultiSyms.join(", ")}은 해당 구간 데이터 없음`;
    }
    document.getElementById("overlay-caption").textContent = note;
    renderToolbarState();

    const emptyBox = document.getElementById("overlay-empty-state");
    const emptyText = document.getElementById("overlay-empty-text");
    if (emptyBox && emptyText) {
      emptyBox.classList.toggle("hidden", !isEmpty);
      if (isEmpty) {
        emptyText.textContent = `${formatIndexTitle(data.name || state.selectedSymbols.join(", "), data.symbol || "")}는 선택한 사건 구간(${ev ? ev.label : ""}) 시점에 상장 전이라 표시할 주가 데이터가 없습니다.`;
      }
    }

    const stageWrap = document.querySelector(".chart-stage-wrap");
    if (stageWrap) stageWrap.classList.toggle("is-mark-mode", Boolean(state.markMode));

    const activeMarks = getMarksForActiveView();
    const avgCostLine = !data.isMulti
      ? computeBuyAverageCost(data.symbol, isKrwMode, data.fx_latest || null, data)
      : null;
    if (state.pickedPoint && !state.selectedSymbols.includes(state.pickedPoint.symbol)) {
      state.pickedPoint = null;
    }
    renderMarksPanel();
    const zoomWin = computeZoomWindow(data.dates);
    Charts.renderOverlay("chart-overlay", data, {
      chartType: state.chartType,
      logScale: state.logScale,
      showBands: state.showBands,
      invertVkospi: state.invertVkospi,
      fairBand,
      avgCostLine,
      zoomWindow: zoomWin,
      preserveZoom: Boolean(renderOpts.preserveZoom),
      userMarks: activeMarks,
      showMarks: state.showMarks,
      markMode: state.markMode,
      onZoomChange: ({ startIdx, endIdx }) => {
        if (state.showMdd && !isEmpty) {
          updateMddSummaryText(data, startIdx, endIdx);
        }
      },
      onChartPointClick: ({ symbol, date, price }) => {
        dropQuickTargetMark(symbol, date, price);
      },
      onChartPointPick: ({ symbol, date, price }) => {
        state.pickedPoint = { symbol, date, price };
        renderMarksPanel();
      },
      onMarkClick: (mark) => {
        if (mark) openMarkModal(mark);
      }
    });

    const mddWrap = document.getElementById("mdd-panel-wrap");
    if (mddWrap) {
      if (state.showMdd && !isEmpty) {
        mddWrap.classList.remove("hidden");
        Charts.renderMddUnderwater("chart-mdd", data, {
          userMarks: activeMarks,
          showMarks: state.showMarks,
          zoomWindow: zoomWin
        });
        updateMddSummaryText(data, 0, data.dates.length - 1);
      } else {
        mddWrap.classList.add("hidden");
        Charts.disposeMdd();
      }
    }
    syncUrlFromState();
  }

  function updateMddSummaryText(data, startIdx, endIdx) {
    const el = document.getElementById("mdd-summary-text");
    if (!el || !data || !Array.isArray(data.dates) || !data.dates.length) return;
    const krwTag = data.currency_mode === "KRW" ? " (원화)" : "";
    if (!data.isMulti) {
      const uw = Charts.computeUnderwaterSeries(data.dates, data.prices, startIdx, endIdx);
      if (uw.mddPct === null) {
        el.textContent = "";
        return;
      }
      const recText =
        uw.recoveryDate && uw.recoveryDays !== null
          ? `고점→회복 ${uw.recoveryDays.toLocaleString("en-US")}일 (${uw.recoveryDate})`
          : `전고점 미회복 · 현재 고점 대비 ${uw.currentDdPct !== null ? `${uw.currentDdPct.toFixed(1)}%` : "—"}`;
      el.innerHTML = `${esc(data.symbol)}${krwTag} 구간 MDD <strong>${uw.mddPct.toFixed(1)}%</strong> (${esc(uw.peakDate)} 고점 → ${esc(uw.troughDate)} 저점 · ${esc(recText)})`;
    } else {
      const parts = data.series.map((s) => {
        const uw = Charts.computeUnderwaterSeries(data.dates, s.values, startIdx, endIdx);
        const recTxt = uw.recoveryDays !== null ? `회복 ${uw.recoveryDays}일` : "미회복";
        return `${esc(s.symbol)} <strong>${uw.mddPct !== null ? `${uw.mddPct.toFixed(1)}%` : "—"}</strong> (${recTxt})`;
      });
      el.innerHTML = `구간 MDD${krwTag} · ${parts.join(" · ")}`;
    }
  }

  // ---- Chart Target Markings & Notes (localStorage persisted + JSON backup/restore) ----
  const CHART_MARKS_KEY = "valuetemp_chart_marks_v1";
  const VALID_MARK_SYMS = new Set(["SPX", "NDX", "SOX", "SCHD", "KOSPI", "KOSDAQ"]);
  const VALID_MARK_TYPES = new Set(["buy", "sell", "memo"]);
  const MARK_TYPE_LABELS = { buy: "▲ 매수", sell: "▼ 매도", memo: "● 타점" };
  let markHintTimer = null;
  const snapshotCache = new Map();
  let modalSnapshotSeq = 0;

  function dropQuickTargetMark(symbol, date, price) {
    const existing = state.chartMarks.find((m) => m.symbol === symbol && m.date === date);
    if (existing) {
      openMarkModal(existing);
      return;
    }
    const nowIso = new Date().toISOString();
    const created = normalizeMarkItem({
      id: `mk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      symbol,
      date,
      price,
      weight: 1,
      type: "memo",
      memo: "",
      snapshot: null,
      createdAt: nowIso,
      updatedAt: nowIso
    });
    if (!created) return;
    state.chartMarks.push(created);
    state.pickedPoint = null;
    saveChartMarks();
    if (!state.showMarks) {
      state.showMarks = true;
      try { localStorage.setItem("valuetemp_show_marks", "1"); } catch (_e) {}
    }
    flashMarkClickHint(`${symbol} ${date} 타점 저장됨 · 마커 클릭해 메모 편집`);
    renderMarksPanel();
    if (state.chartTab === "overlay" && state.overlayData) {
      renderOverlaySection({ preserveZoom: true });
    }
    fetchAndAttachMarkSnapshot(created.id, created.symbol, created.date);
  }

  function flashMarkClickHint(msg) {
    const el = document.getElementById("marks-click-hint");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    el.classList.add("is-flash");
    if (markHintTimer) clearTimeout(markHintTimer);
    markHintTimer = setTimeout(() => {
      el.classList.remove("is-flash");
      el.classList.add("hidden");
      el.textContent = "";
    }, 2800);
  }

  function normalizeSnapshot(raw) {
    if (!raw || typeof raw !== "object") return null;
    const numOrNull = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null);
    const out = {
      sentiment_key: raw.sentiment_key ? String(raw.sentiment_key) : null,
      sentiment_value: numOrNull(raw.sentiment_value),
      sentiment_label: raw.sentiment_label ? String(raw.sentiment_label) : null,
      us10y: numOrNull(raw.us10y),
      wti: numOrNull(raw.wti),
      usdkrw: numOrNull(raw.usdkrw),
      implied_per: numOrNull(raw.implied_per)
    };
    const hasAny =
      out.sentiment_value !== null ||
      out.us10y !== null ||
      out.wti !== null ||
      out.usdkrw !== null ||
      out.implied_per !== null;
    return hasAny ? out : null;
  }

  function normalizeMarkItem(raw) {
    if (!raw || typeof raw !== "object") return null;
    const sym = String(raw.symbol || "").toUpperCase();
    const dt = String(raw.date || "").slice(0, 10);
    if (!VALID_MARK_SYMS.has(sym) || !/^\d{4}-\d{2}-\d{2}$/.test(dt)) return null;
    const type = VALID_MARK_TYPES.has(raw.type) ? raw.type : "memo";
    const numPrice = raw.price !== null && raw.price !== undefined && raw.price !== "" ? Number(raw.price) : null;
    const price = numPrice !== null && Number.isFinite(numPrice) && numPrice > 0 ? Number(numPrice.toFixed(4)) : null;
    const numWeight = raw.weight !== null && raw.weight !== undefined && raw.weight !== "" ? Number(raw.weight) : 1;
    const weight = Number.isFinite(numWeight) && numWeight > 0 ? Number(numWeight.toFixed(4)) : 1;
    return {
      id: String(raw.id || `mk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`),
      symbol: sym,
      date: dt,
      price,
      weight,
      type,
      memo: String(raw.memo || "").trim().slice(0, 300),
      snapshot: normalizeSnapshot(raw.snapshot),
      createdAt: raw.createdAt || new Date().toISOString(),
      updatedAt: raw.updatedAt || new Date().toISOString()
    };
  }

  async function fetchPointSnapshot(symbol, date) {
    const key = `${symbol}:${date}`;
    if (snapshotCache.has(key)) return snapshotCache.get(key);
    try {
      const res = await apiGet(`/api/snapshot?symbol=${encodeURIComponent(symbol)}&date=${encodeURIComponent(date)}`);
      const snap = normalizeSnapshot(res);
      snapshotCache.set(key, snap);
      return snap;
    } catch (_err) {
      return null;
    }
  }

  async function fetchAndAttachMarkSnapshot(markId, symbol, date) {
    const snap = await fetchPointSnapshot(symbol, date);
    if (!snap) return;
    const target = state.chartMarks.find((m) => m.id === markId);
    if (!target || target.symbol !== symbol || target.date !== date) return;
    target.snapshot = snap;
    saveChartMarks();
    renderMarksPanel();
    if (state.chartTab === "overlay" && state.overlayData) {
      renderOverlaySection({ preserveZoom: true });
    }
  }

  function formatSnapshotChipsHtml(snap) {
    if (!snap) return "";
    const parts = [];
    if (snap.sentiment_value !== null && snap.sentiment_value !== undefined) {
      const sLbl = snap.sentiment_key === "VKOSPI" ? "VKOSPI" : "F&G";
      parts.push(`${sLbl} ${snap.sentiment_value}`);
    }
    if (snap.implied_per !== null && snap.implied_per !== undefined) {
      parts.push(`PER ${snap.implied_per}x`);
    }
    if (snap.us10y !== null && snap.us10y !== undefined) {
      parts.push(`10Y ${snap.us10y}%`);
    }
    if (snap.wti !== null && snap.wti !== undefined) {
      parts.push(`WTI $${snap.wti}`);
    }
    if (snap.usdkrw !== null && snap.usdkrw !== undefined) {
      parts.push(`환율 ${Math.round(snap.usdkrw).toLocaleString("en-US")}원`);
    }
    if (!parts.length) return "";
    return `<div class="mark-item-snap tabular">${parts.map((p) => `<span class="mark-snap-chip">${esc(p)}</span>`).join("")}</div>`;
  }

  function lookupLatestFx() {
    if (state.overlayData && state.overlayData.fx_latest > 0) return Number(state.overlayData.fx_latest);
    if (state.overview && Array.isArray(state.overview.macros)) {
      const fx = state.overview.macros.find((m) => m.key === "USDKRW");
      if (fx && fx.latest_value > 0) return Number(fx.latest_value);
    }
    return null;
  }

  function computeAccountMddForMarks(symbol, entryMarks, useKrw, latestFx, overlayData) {
    if (!overlayData || !Array.isArray(overlayData.dates) || !overlayData.dates.length || !entryMarks.length) {
      return { myMddPct: null, indexMddPct: null };
    }
    const dates = overlayData.dates;
    let seriesPrices = null;
    if (!overlayData.isMulti && overlayData.symbol === symbol) {
      seriesPrices = overlayData.prices;
    } else if (overlayData.isMulti && Array.isArray(overlayData.series)) {
      const ser = overlayData.series.find((s) => s.symbol === symbol);
      if (ser) {
        seriesPrices = useKrw && Array.isArray(ser.krw_values) ? ser.krw_values : ser.raw_values;
      }
    }
    if (!Array.isArray(seriesPrices) || seriesPrices.length !== dates.length) {
      return { myMddPct: null, indexMddPct: null };
    }

    const dtIdxMap = new Map();
    dates.forEach((d, i) => dtIdxMap.set(d, i));

    const sorted = entryMarks
      .map((mk) => {
        const w = mk.weight && mk.weight > 0 ? Number(mk.weight) : 1;
        let unitPrice = Number(mk.price);
        if (useKrw) {
          let fxAt = mk.snapshot && mk.snapshot.usdkrw > 0 ? Number(mk.snapshot.usdkrw) : null;
          if (!fxAt && Array.isArray(overlayData.fx_values) && dtIdxMap.has(mk.date)) {
            const fv = overlayData.fx_values[dtIdxMap.get(mk.date)];
            if (fv > 0) fxAt = Number(fv);
          }
          if (!fxAt) fxAt = latestFx;
          if (!fxAt) return null;
          unitPrice = unitPrice * fxAt;
        }
        return { date: mk.date, unitPrice, w };
      })
      .filter(Boolean)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    if (!sorted.length) return { myMddPct: null, indexMddPct: null };

    const firstDate = sorted[0].date;
    let startIdx = dates.findIndex((d) => d >= firstDate);
    if (startIdx < 0) return { myMddPct: null, indexMddPct: null };

    let ptr = 0;
    let cumCost = 0;
    let cumWeight = 0;
    let peakEquity = 1.0;
    let myMdd = 0;
    let idxPeak = -Infinity;
    let idxMdd = 0;

    for (let i = startIdx; i < dates.length; i++) {
      const d = dates[i];
      while (ptr < sorted.length && sorted[ptr].date <= d) {
        cumCost += sorted[ptr].unitPrice * sorted[ptr].w;
        cumWeight += sorted[ptr].w;
        ptr++;
      }
      const px = seriesPrices[i];
      if (cumWeight <= 0 || cumCost <= 0 || px === null || px === undefined || !Number.isFinite(Number(px)) || Number(px) <= 0) {
        continue;
      }
      const pVal = Number(px);
      const avgC = cumCost / cumWeight;
      const equity = pVal / avgC;
      if (equity > peakEquity) peakEquity = equity;
      const dd = ((equity - peakEquity) / peakEquity) * 100;
      if (dd < myMdd) myMdd = dd;

      if (pVal > idxPeak) idxPeak = pVal;
      const idd = idxPeak > 0 ? ((pVal - idxPeak) / idxPeak) * 100 : 0;
      if (idd < idxMdd) idxMdd = idd;
    }

    return {
      myMddPct: Number(myMdd.toFixed(1)),
      indexMddPct: idxPeak > 0 ? Number(idxMdd.toFixed(1)) : null
    };
  }

  function computeBuyAverageCost(symbol, asKrw = false, fxLatestOverride = null, overlayData = null) {
    const buys = state.chartMarks.filter((m) => m.symbol === symbol && m.type === "buy" && m.price && m.price > 0);
    const allTargets = state.chartMarks.filter(
      (m) => m.symbol === symbol && (m.type === "buy" || m.type === "memo") && m.price && m.price > 0
    );
    const cohort = buys.length >= 2 ? buys : allTargets.length >= 2 ? allTargets : [];
    if (cohort.length < 2) return null;

    const mode = buys.length >= 2 ? "buy" : "target";
    const label = mode === "buy" ? "매수 평단" : "타점 평단";
    const isUs = symbol !== "KOSPI" && symbol !== "KOSDAQ";
    const useKrw = Boolean(asKrw && isUs);
    const latestFx = fxLatestOverride || lookupLatestFx();
    const dateIdxMap = new Map();
    if (overlayData && Array.isArray(overlayData.dates)) {
      overlayData.dates.forEach((d, i) => dateIdxMap.set(d, i));
    }

    let totalCost = 0;
    let totalWeight = 0;
    for (const mk of cohort) {
      const w = mk.weight && mk.weight > 0 ? Number(mk.weight) : 1;
      let unitPrice = Number(mk.price);
      if (useKrw) {
        let fxAt = mk.snapshot && mk.snapshot.usdkrw > 0 ? Number(mk.snapshot.usdkrw) : null;
        if (!fxAt && overlayData && Array.isArray(overlayData.fx_values) && dateIdxMap.has(mk.date)) {
          const fv = overlayData.fx_values[dateIdxMap.get(mk.date)];
          if (fv > 0) fxAt = Number(fv);
        }
        if (!fxAt) fxAt = latestFx;
        if (!fxAt) return null;
        unitPrice = unitPrice * fxAt;
      }
      totalCost += unitPrice * w;
      totalWeight += w;
    }
    if (totalWeight <= 0) return null;
    const avgCost = totalCost / totalWeight;
    const latestClose = lookupLatestClose(symbol);
    let latestVal = latestClose;
    if (useKrw && latestClose && latestFx) latestVal = latestClose * latestFx;
    const returnPct = latestVal && avgCost > 0 ? ((latestVal - avgCost) / avgCost) * 100 : null;
    const mddStats = computeAccountMddForMarks(symbol, cohort, useKrw, latestFx, overlayData);
    return {
      symbol,
      mode,
      label,
      value: Number(avgCost.toFixed(2)),
      count: cohort.length,
      totalWeight: Number(totalWeight.toFixed(2)),
      returnPct: returnPct !== null ? Number(returnPct.toFixed(1)) : null,
      myMddPct: mddStats.myMddPct,
      indexMddPct: mddStats.indexMddPct,
      isKrw: useKrw
    };
  }

  function loadChartMarks() {
    try {
      const raw = localStorage.getItem(CHART_MARKS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map(normalizeMarkItem).filter(Boolean);
    } catch (_err) {
      return [];
    }
  }

  function saveChartMarks() {
    try {
      localStorage.setItem(CHART_MARKS_KEY, JSON.stringify(state.chartMarks));
    } catch (_err) {
      showError("브라우저 저장소(localStorage)에 타점 메모를 저장하지 못했습니다.");
    }
  }

  function getMarksForActiveView() {
    const activeSet = new Set(state.selectedSymbols || []);
    return state.chartMarks
      .filter((m) => activeSet.has(m.symbol))
      .sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : (b.updatedAt || "").localeCompare(a.updatedAt || "")));
  }

  function lookupLatestClose(symbol) {
    if (!state.overview || !Array.isArray(state.overview.indices)) return null;
    const found = state.overview.indices.find((i) => i.symbol === symbol);
    return found && found.latest_close !== null && found.latest_close !== undefined ? Number(found.latest_close) : null;
  }

  function lookupPriceInOverlay(symbol, date) {
    const d = state.overlayData;
    if (!d || !Array.isArray(d.dates)) return null;
    const idx = d.dates.indexOf(date);
    if (idx < 0) return null;
    if (!d.isMulti && d.symbol === symbol) {
      const v = d.currency_mode === "KRW" && Array.isArray(d.native_prices) ? d.native_prices[idx] : d.prices && d.prices[idx];
      return v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null;
    }
    if (d.isMulti && Array.isArray(d.series)) {
      const ser = d.series.find((s) => s.symbol === symbol);
      const v = ser && ser.raw_values && ser.raw_values[idx];
      return v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null;
    }
    return null;
  }

  function renderMarksPanel() {
    const activeMarks = getMarksForActiveView();
    const allSorted = state.chartMarks
      .slice()
      .sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : (b.updatedAt || "").localeCompare(a.updatedAt || "")));
    const shown = state.marksScopeAll ? allSorted : activeMarks;

    const badge = document.getElementById("marks-count-badge");
    if (badge) {
      badge.textContent = String(state.marksScopeAll ? allSorted.length : activeMarks.length);
    }
    const pinsBtn = document.getElementById("toggle-marks-pins");
    if (pinsBtn) pinsBtn.setAttribute("aria-pressed", String(state.showMarks));
    const modeBtn = document.getElementById("toggle-mark-mode");
    if (modeBtn) {
      modeBtn.setAttribute("aria-pressed", String(state.markMode));
      modeBtn.textContent = state.markMode ? "타점 찍기 중 (완료)" : "+ 타점 찍기";
    }
    const pickedBtn = document.getElementById("picked-mark-btn");
    if (pickedBtn) {
      if (!state.markMode && state.pickedPoint && state.pickedPoint.date) {
        const pk = state.pickedPoint;
        const shortDt = pk.date.slice(2); // YY-MM-DD
        const symPrefix = state.selectedSymbols.length > 1 ? `${pk.symbol} ` : "";
        const dec = pk.symbol === "SCHD" ? 2 : pk.symbol === "KOSPI" || pk.symbol === "KOSDAQ" ? 2 : 1;
        const pxNote = pk.price ? ` (${fmtNum(pk.price, dec)})` : "";
        pickedBtn.textContent = `+ ${symPrefix}${shortDt} 찍기`;
        pickedBtn.title = `${pk.symbol} ${pk.date}${pxNote}에 타점 마커를 바로 저장합니다`;
        pickedBtn.classList.remove("hidden");
      } else {
        pickedBtn.classList.add("hidden");
      }
    }
    const toggleBtn = document.getElementById("toggle-marks-panel");
    if (toggleBtn) toggleBtn.setAttribute("aria-pressed", String(state.marksPanelOpen));
    const scopeBtn = document.getElementById("marks-scope-btn");
    if (scopeBtn) {
      scopeBtn.setAttribute("aria-pressed", String(state.marksScopeAll));
      scopeBtn.textContent = state.marksScopeAll ? `현재 지수만 (${activeMarks.length})` : `전체 지수 보기 (${allSorted.length})`;
    }

    // Always update the inline average cost pill above the chart (even while drawer is collapsed!)
    const activeAvgCards = state.selectedSymbols
      .map((sym) => computeBuyAverageCost(sym, Boolean(state.krwMode), null, state.overlayData))
      .filter(Boolean);
    const avgPillEl = document.getElementById("marks-avg-pill");
    if (avgPillEl) {
      if (activeAvgCards.length) {
        const first = activeAvgCards[0];
        const dec = first.isKrw ? 0 : first.symbol === "SCHD" ? 2 : first.symbol === "KOSPI" || first.symbol === "KOSDAQ" ? 2 : 1;
        const pxFmt =
          first.isKrw && first.value >= 1000000
            ? `${Math.round(first.value / 10000).toLocaleString("en-US")}만원`
            : `${fmtNum(first.value, dec)}${first.isKrw ? "원" : ""}`;
        const retPart =
          first.returnPct !== null ? ` (${first.returnPct >= 0 ? "+" : ""}${first.returnPct.toFixed(1)}%)` : "";
        const symPrefix = state.selectedSymbols.length > 1 ? `${first.symbol} ` : "";
        const extraSuffix = activeAvgCards.length > 1 ? ` 외 ${activeAvgCards.length - 1}` : "";
        avgPillEl.textContent = `${symPrefix}${first.label} ${pxFmt}${retPart}${extraSuffix}`;
        avgPillEl.classList.remove("hidden");
      } else {
        avgPillEl.classList.add("hidden");
      }
    }

    const panel = document.getElementById("chart-marks-panel");
    const listEl = document.getElementById("chart-marks-list");
    const avgEl = document.getElementById("marks-avg-summary");
    if (!panel || !listEl) return;
    panel.classList.toggle("hidden", !state.marksPanelOpen);
    if (!state.marksPanelOpen) return;

    // Show weighted buy/target average cost + My Account MDD summary for any displayed symbol with >= 2 marks
    if (avgEl) {
      const symsForAvg = state.marksScopeAll
        ? Array.from(new Set(allSorted.map((m) => m.symbol)))
        : state.selectedSymbols;
      const isKrwActive = Boolean(state.krwMode);
      const avgCards = symsForAvg
        .map((sym) => computeBuyAverageCost(sym, isKrwActive, null, state.overlayData))
        .filter(Boolean);
      if (avgCards.length) {
        avgEl.innerHTML = avgCards
          .map((a) => {
            const dec = a.isKrw ? 0 : a.symbol === "SCHD" ? 2 : a.symbol === "KOSPI" || a.symbol === "KOSDAQ" ? 2 : 1;
            const unit = a.isKrw ? "원" : "";
            const retCls = a.returnPct !== null ? (a.returnPct > 0.05 ? "delta-cheap" : a.returnPct < -0.05 ? "delta-expensive" : "delta-neutral") : "";
            const retTxt = a.returnPct !== null ? `<strong class="${retCls}">${a.returnPct >= 0 ? "+" : ""}${a.returnPct.toFixed(1)}%</strong>` : "";
            const wtTxt = a.totalWeight !== a.count ? ` · 총 비중 ${a.totalWeight}` : "";
            let mddTxt = "";
            if (a.myMddPct !== null && a.myMddPct !== undefined) {
              const defPart =
                a.indexMddPct !== null && a.indexMddPct !== undefined && a.myMddPct > a.indexMddPct + 0.5
                  ? ` (지수 ${a.indexMddPct.toFixed(1)}% 대비 +${(a.myMddPct - a.indexMddPct).toFixed(1)}%p 방어)`
                  : a.indexMddPct !== null && a.indexMddPct !== undefined
                    ? ` (동기간 지수 ${a.indexMddPct.toFixed(1)}%)`
                    : "";
              mddTxt = ` · 내 계좌 MDD <strong class="delta-expensive">${a.myMddPct.toFixed(1)}%</strong>${esc(defPart)}`;
            }
            return `<span><strong>${esc(a.symbol)}</strong> ${esc(a.label)} ${a.count}회${wtTxt} · 가중 평단가 <strong class="tabular">${fmtNum(a.value, dec)}${unit}</strong>${a.isKrw ? " (원화)" : ""} · 현재 대비 ${retTxt}${mddTxt}</span>`;
          })
          .join("");
        avgEl.classList.remove("hidden");
      } else {
        avgEl.classList.add("hidden");
      }
    }

    if (!shown.length) {
      const scopeHint = state.marksScopeAll
        ? "저장된 타점 마킹이 없습니다."
        : `${state.selectedSymbols.join(" · ")}에 저장된 타점 마킹이 없습니다.`;
      listEl.innerHTML = `<div class="marks-empty">${esc(scopeHint)} 차트 위 원하는 날짜를 클릭해 매수·매도 타점과 메모를 남겨보세요.</div>`;
      return;
    }

    // Lazily backfill missing historical market snapshots for older marks
    shown.forEach((mk) => {
      if (!mk.snapshot && !snapshotCache.has(`${mk.symbol}:${mk.date}`)) {
        fetchAndAttachMarkSnapshot(mk.id, mk.symbol, mk.date);
      }
    });

    listEl.innerHTML = shown
      .map((mk) => {
        const badgeCls = mk.type === "buy" ? "is-buy" : mk.type === "sell" ? "is-sell" : "is-memo";
        const typeTxt = MARK_TYPE_LABELS[mk.type] || MARK_TYPE_LABELS.memo;
        const dec = mk.symbol === "SCHD" ? 2 : mk.symbol === "KOSPI" || mk.symbol === "KOSDAQ" ? 2 : 1;
        const pxStr = mk.price !== null ? fmtNum(mk.price, dec) : "—";
        const wtBadge = mk.type === "buy" && mk.weight && Number(mk.weight) !== 1 ? `<span class="mark-item-date tabular">×${Number(mk.weight)}</span>` : "";
        const latest = lookupLatestClose(mk.symbol);
        let retHtml = "";
        if (mk.price && mk.price > 0 && latest && latest > 0) {
          const isUs = mk.symbol !== "KOSPI" && mk.symbol !== "KOSDAQ";
          const latestFx = state.krwMode && isUs ? lookupLatestFx() : null;
          const entryFx = state.krwMode && isUs && mk.snapshot && mk.snapshot.usdkrw > 0 ? Number(mk.snapshot.usdkrw) : null;
          let retPct = ((latest - mk.price) / mk.price) * 100;
          let retTitle = `현재가(${fmtNum(latest, dec)}) 대비 변화율`;
          let krwSuffix = "";
          if (state.krwMode && isUs && latestFx && entryFx) {
            retPct = ((latest * latestFx - mk.price * entryFx) / (mk.price * entryFx)) * 100;
            retTitle = `원화 환산 수익률 (진입 환율 ${Math.round(entryFx)}원 → 현재 ${Math.round(latestFx)}원)`;
            krwSuffix = " (원화)";
          }
          const retCls = retPct > 0.05 ? "delta-cheap" : retPct < -0.05 ? "delta-expensive" : "delta-neutral";
          retHtml = `<span class="mark-item-ret tabular ${retCls}" title="${esc(retTitle)}">현재 대비 ${retPct >= 0 ? "+" : ""}${retPct.toFixed(1)}%${krwSuffix}</span>`;
        }
        const memoHtml = mk.memo ? `<p class="mark-item-memo">${esc(mk.memo)}</p>` : "";
        const snapHtml = formatSnapshotChipsHtml(mk.snapshot);
        const inActive = state.selectedSymbols.includes(mk.symbol);
        const jumpBtn = !inActive
          ? `<button type="button" class="btn compact" data-mark-jump="${esc(mk.symbol)}">차트</button>`
          : "";
        return `
          <div class="mark-item" data-mark-id="${esc(mk.id)}">
            <div class="mark-item-main">
              <div class="mark-item-top">
                <span class="mark-badge ${badgeCls}">${esc(typeTxt)}</span>
                <span class="mark-item-sym">${esc(mk.symbol)}</span>
                <span class="mark-item-date tabular">${esc(mk.date)}</span>
                <span class="mark-item-price tabular">${esc(pxStr)}</span>
                ${wtBadge}
                ${retHtml}
              </div>
              ${memoHtml}
              ${snapHtml}
            </div>
            <div class="mark-item-actions">
              ${jumpBtn}
              <button type="button" class="btn compact" data-mark-edit="${esc(mk.id)}">수정</button>
              <button type="button" class="btn compact mark-delete-btn" data-mark-del="${esc(mk.id)}">삭제</button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderModalSnapshotBox(snap, loading = false) {
    const box = document.getElementById("mark-snapshot-box");
    if (!box) return;
    if (loading) {
      box.innerHTML = "당시 시장 환경 스냅샷을 조회하는 중입니다...";
      box.classList.remove("hidden");
      return;
    }
    if (!snap) {
      box.classList.add("hidden");
      return;
    }
    const items = [];
    if (snap.sentiment_value !== null && snap.sentiment_value !== undefined) {
      const sName = snap.sentiment_key === "VKOSPI" ? "VKOSPI" : "CNN F&G";
      items.push(`${sName} <strong>${snap.sentiment_value}</strong>`);
    }
    if (snap.implied_per !== null && snap.implied_per !== undefined) {
      items.push(`당시 추정 PER <strong>${snap.implied_per}x</strong>`);
    }
    if (snap.us10y !== null && snap.us10y !== undefined) {
      items.push(`미 10년물 <strong>${snap.us10y}%</strong>`);
    }
    if (snap.wti !== null && snap.wti !== undefined) {
      items.push(`WTI <strong>$${snap.wti}</strong>`);
    }
    if (snap.usdkrw !== null && snap.usdkrw !== undefined) {
      items.push(`원/달러 <strong>${Math.round(snap.usdkrw).toLocaleString("en-US")}원</strong>`);
    }
    if (!items.length) {
      box.classList.add("hidden");
      return;
    }
    box.innerHTML = `<div><strong>진입 당시 시장 스냅샷</strong> · ${items.join(" · ")}</div>`;
    box.classList.remove("hidden");
  }

  async function refreshModalSnapshot(symbol, date, existingSnap = null) {
    const seq = ++modalSnapshotSeq;
    if (existingSnap) {
      renderModalSnapshotBox(existingSnap, false);
      return;
    }
    renderModalSnapshotBox(null, true);
    const snap = await fetchPointSnapshot(symbol, date);
    if (seq !== modalSnapshotSeq) return;
    renderModalSnapshotBox(snap, false);
  }

  function setModalMarkType(type) {
    const t = VALID_MARK_TYPES.has(type) ? type : "buy";
    document.querySelectorAll("[data-mark-type]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.markType === t));
    });
  }

  function getModalMarkType() {
    const active = document.querySelector("[data-mark-type][aria-pressed='true']");
    return active ? active.dataset.markType : "buy";
  }

  function openMarkModal(seed) {
    const modal = document.getElementById("mark-modal");
    const backdrop = document.getElementById("mark-modal-backdrop");
    if (!modal || !backdrop) return;
    hideMacroPopover(true);

    const isEdit = Boolean(seed && seed.id);
    state.editingMarkId = isEdit ? seed.id : null;

    document.getElementById("mark-modal-title").textContent = isEdit ? "타점 마킹 · 메모 수정" : "새 타점 마킹 & 메모";
    document.getElementById("mark-modal-sub").textContent = isEdit
      ? "저장된 타점 정보와 메모를 수정하거나 삭제할 수 있습니다."
      : "클릭한 시점의 타점과 메모를 브라우저(localStorage)에 영구 저장합니다.";

    const symEl = document.getElementById("mark-symbol");
    const dtEl = document.getElementById("mark-date");
    const pxEl = document.getElementById("mark-price");
    const wtEl = document.getElementById("mark-weight");
    const memoEl = document.getElementById("mark-memo");
    const delBtn = document.getElementById("mark-delete-btn");

    const sym = (seed && seed.symbol) || state.selectedSymbols[0] || "SPX";
    const dt = (seed && seed.date) || new Date().toISOString().slice(0, 10);
    symEl.value = VALID_MARK_SYMS.has(sym) ? sym : "SPX";
    dtEl.value = dt;
    pxEl.value = seed && seed.price !== null && seed.price !== undefined && Number(seed.price) > 0
      ? String(Number(Number(seed.price).toFixed(2)))
      : "";
    if (wtEl) wtEl.value = seed && seed.weight > 0 ? String(Number(seed.weight)) : "1";
    setModalMarkType((seed && seed.type) || "memo");
    memoEl.value = (seed && seed.memo) || "";
    delBtn.classList.toggle("hidden", !isEdit);

    backdrop.classList.remove("hidden");
    backdrop.setAttribute("aria-hidden", "false");
    modal.classList.remove("hidden");
    refreshModalSnapshot(symEl.value, dtEl.value, seed && seed.snapshot ? seed.snapshot : null);
    setTimeout(() => memoEl.focus(), 20);
  }

  function closeMarkModal() {
    const modal = document.getElementById("mark-modal");
    const backdrop = document.getElementById("mark-modal-backdrop");
    if (modal) modal.classList.add("hidden");
    if (backdrop) {
      backdrop.classList.add("hidden");
      backdrop.setAttribute("aria-hidden", "true");
    }
    state.editingMarkId = null;
  }

  function deleteChartMark(id) {
    state.chartMarks = state.chartMarks.filter((m) => m.id !== id);
    saveChartMarks();
    renderMarksPanel();
    if (state.chartTab === "overlay" && state.overlayData) renderOverlaySection({ preserveZoom: true });
  }

  function exportMarksJson() {
    const payload = {
      app: "ValueTemp",
      version: 1,
      exportedAt: new Date().toISOString(),
      marks: state.chartMarks
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `valuetemp-marks-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function importMarksJsonFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ""));
        const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.marks) ? parsed.marks : null;
        if (!arr) throw new Error("올바른 ValueTemp 타점 JSON 형식이 아닙니다.");
        const validIncoming = arr.map(normalizeMarkItem).filter(Boolean);
        const byId = new Map(state.chartMarks.map((m) => [m.id, m]));
        validIncoming.forEach((m) => byId.set(m.id, m));
        state.chartMarks = Array.from(byId.values());
        saveChartMarks();
        renderMarksPanel();
        if (state.chartTab === "overlay" && state.overlayData) renderOverlaySection();
      } catch (err) {
        showError(`타점 JSON 복원 실패: ${err.message}`);
      }
    };
    reader.readAsText(file);
  }

  function renderForwardPerStrip(data, container) {
    const fwd = resolveForwardPer(data);
    if (fwd.value === null) {
      container.classList.add("hidden");
      return;
    }
    container.classList.remove("hidden");
    const bInfo = baselineInfo();
    const gapPct = fwd.gapPct;
    const gapCls =
      gapPct !== null && gapPct <= -5
        ? "delta-cheap"
        : gapPct !== null && gapPct >= 5
          ? "delta-expensive"
          : "delta-neutral";
    const verdict =
      gapPct === null ? "" : gapPct <= -5 ? " 저평가" : gapPct >= 5 ? " 고평가" : " 적정";
    const ygHtml =
      fwd.yieldGapPct !== null
        ? `<span>선행 일드갭 <strong class="${fwd.yieldGapPct >= 0 ? "delta-cheap" : "delta-expensive"}">${fmtSigned(fwd.yieldGapPct, "%p", 2)}</strong></span>`
        : "";

    if (data.symbol === "KOSPI" && data.per_forward_meta) {
      const m = data.per_forward_meta;
      const activeModeLabel =
        state.krFwdMode === "semi"
          ? "삼전·하닉 2강"
          : state.krFwdMode === "ex_semi"
            ? "반도체 제외 비반도체 대형주"
            : `시총상위 ${m.top_cap_count}개사 전체`;
      container.innerHTML = `
        <strong>${data.symbol} 12개월 선행 PER (${activeModeLabel})</strong>
        <div class="yield-gap-metrics tabular">
          <span>선행 PER <strong>${fwd.value.toFixed(2)}x</strong> <strong class="${gapCls}">(${esc(fwd.fwdBenchLabel)} 대비 ${fmtSigned(gapPct, "%")}${verdict})</strong></span>
          <span>전체 <strong>${m.top_cap_per}x</strong> (확정 ${m.top_cap_ttm_per ?? "—"}x) · 2강(${m.semi_weight_pct}%) <strong>${m.semi_per}x</strong> (확정 ${m.semi_ttm_per ?? "—"}x) · 비반도체 <strong>${m.ex_semi_per}x</strong> (확정 ${m.ex_semi_ttm_per ?? "—"}x)</span>
          ${ygHtml}
        </div>
      `;
    } else {
      const srcLabel =
        data.symbol === "KOSDAQ" && data.per_forward_meta
          ? `네이버 금융 시총상위 흑자 ${data.per_forward_meta.top_cap_count}개사`
          : `${data.etf_proxy || fwd.tag} ETF (StockAnalysis)`;
      container.innerHTML = `
        <strong>${data.symbol} 12개월 선행 PER (${srcLabel})</strong>
        <div class="yield-gap-metrics tabular">
          <span>선행 PER <strong>${fwd.value.toFixed(2)}x</strong></span>
          <span>${esc(fwd.fwdBenchLabel)} 대비 <strong class="${gapCls}">${fmtSigned(gapPct, "%")}${verdict}</strong></span>
          <span>확정 대비 <strong>${fmtSigned(fwd.vsTtmPct, "%")}</strong></span>
          ${ygHtml}
        </div>
      `;
    }
  }

  function renderValuationSection() {
    const list = state.valuationDataList;
    if (!list || !list.length) return;
    const isPer = state.valMetric === "per";
    const isYg = state.valMetric === "yield_gap";
    const bInfo = baselineInfo();
    const label = isYg ? "일드갭 (이익수익률 − 미국 10년물 금리)" : isPer ? "PER (Trailing TTM)" : "PBR";
    const tbody = document.getElementById("val-stats-tbody");
    const fwdWrap = document.getElementById("forward-per-strip");
    const ygWrap = document.getElementById("yield-gap-strip");
    const btWrap = document.getElementById("fear-backtest-strip");

    if (list.length === 1) {
      const data = list[0];
      const stats = isYg
        ? (data.annual_yield_gap ? data.annual_yield_gap.stats : data.per)
        : isPer
          ? data.per
          : data.pbr;
      const refVal = getBaselineRef(stats);
      const unit = isYg ? "%p" : "x";
      const dec = isPer ? 1 : 2;
      const deltaText = isYg
        ? fmtSigned(getBaselineDiff(stats), "%p", 2)
        : fmtSigned(getBaselineGap(stats), "%", 1);

      document.getElementById("val-title").textContent = `${formatIndexTitle(data.name, data.symbol)} 연말 10년 ${label}`;
      document.getElementById("val-caption").textContent = `${bInfo.label} ${refVal !== null ? `${refVal.toFixed(dec)}${unit}` : "—"} 대비 현재 ${stats.live !== null ? `${stats.live.toFixed(dec)}${unit}` : "—"} (${deltaText}, 10Y Z=${fmtSigned(stats.z_score_10y, "σ", 2)})`;

      Charts.renderValuationsSingle("chart-valuations", data, state.valMetric, state.baseline);
      renderForwardPerStrip(data, fwdWrap);

      if (data.fear_backtest) {
        const bt = data.fear_backtest;
        const btStart = bt.sample_start_date ? `${bt.sample_start_date.slice(0, 4)}~ ` : "";
        btWrap.classList.remove("hidden");
        btWrap.innerHTML = `
          <strong>과거 공포 구간(${esc(btStart)}${esc(bt.rule)}, 20영업일 간격) 진입 후 ${esc(data.symbol)} 실제 성과</strong>
          <div class="yield-gap-metrics tabular">
            <span>6개월 평균 <strong class="${bt.avg_return_6m_pct >= 0 ? "delta-cheap" : "delta-expensive"}">${fmtSigned(bt.avg_return_6m_pct, "%")}</strong> (승률 ${bt.win_rate_6m_pct ?? "—"}%, ${bt.count_6m}회)</span>
            <span>12개월 평균 <strong class="${bt.avg_return_12m_pct >= 0 ? "delta-cheap" : "delta-expensive"}">${fmtSigned(bt.avg_return_12m_pct, "%")}</strong> (승률 ${bt.win_rate_12m_pct ?? "—"}%, ${bt.count_12m}회)</span>
          </div>
        `;
      } else {
        btWrap.classList.add("hidden");
      }

      const statRows = [
        { label: "PER (확정 TTM)", s: data.per, d: 1, unit: "x", isYgRow: false },
        { label: "PBR", s: data.pbr, d: 2, unit: "x", isYgRow: false }
      ];
      if (data.annual_yield_gap && data.annual_yield_gap.stats) {
        statRows.push({ label: "일드갭 (금리보정)", s: data.annual_yield_gap.stats, d: 2, unit: "%p", isYgRow: true });
      }

      tbody.innerHTML = statRows
        .map((row) => {
          const ref = getBaselineRef(row.s);
          const gapVal = row.isYgRow ? getBaselineDiff(row.s) : getBaselineGap(row.s);
          const cls = row.isYgRow
            ? (gapVal !== null && gapVal >= 0.3 ? "delta-cheap" : gapVal !== null && gapVal <= -0.3 ? "delta-expensive" : "delta-neutral")
            : (gapVal !== null && gapVal <= -5 ? "delta-cheap" : gapVal !== null && gapVal >= 5 ? "delta-expensive" : "delta-neutral");
          const zCls = zScoreClass(row.s.z_score_10y, row.isYgRow);
          const gapFmt = row.isYgRow ? fmtSigned(gapVal, "%p", 2) : fmtSigned(gapVal, "%", 1);
          const fmtCell = (v) => (v !== null && v !== undefined ? `${v.toFixed(row.d)}${row.unit}` : "—");
          return `
            <tr>
              <td><strong>${esc(row.label)}</strong></td>
              <td class="tabular"><strong>${fmtCell(row.s.live)}</strong></td>
              <td class="tabular"><strong>${fmtCell(ref)}</strong></td>
              <td class="tabular ${cls}"><strong>${gapFmt}</strong></td>
              <td class="tabular">${fmtCell(row.s.avg_10y)}</td>
              <td class="tabular">${fmtCell(row.s.median_5y)}</td>
              <td class="tabular">${fmtCell(row.s.ewma_10y)}</td>
              <td class="tabular ${zCls}">${fmtSigned(row.s.z_score_10y, "σ", 2)}</td>
              <td class="tabular">${row.s.percentile_10y !== null ? `P${row.s.percentile_10y}` : "—"}</td>
              <td class="tabular">${row.s.min_10y !== null ? `${row.s.min_10y.toFixed(row.d)} ~ ${row.s.max_10y.toFixed(row.d)}` : "—"}</td>
            </tr>
          `;
        })
        .join("");

      if (data.annual_yield_gap && data.annual_yield_gap.live_earnings_yield_pct !== null) {
        ygWrap.classList.remove("hidden");
        const ayg = data.annual_yield_gap;
        const ygLive = ayg.stats.live;
        const cls = ygLive >= 0 ? "delta-cheap" : "delta-expensive";
        ygWrap.innerHTML = `
          <strong>${esc(data.symbol)} 금리보정 일드갭 (이익수익률 100/PER − 미국 10년물 국채금리)</strong>
          <div class="yield-gap-metrics tabular">
            <span>이익수익률 <strong>${ayg.live_earnings_yield_pct.toFixed(2)}%</strong></span>
            <span>미국 10년물 <strong>${ayg.live_us10y_pct.toFixed(2)}%</strong></span>
            <span class="${cls}">현재 일드갭 <strong>${fmtSigned(ygLive, "%p", 2)}</strong></span>
          </div>
        `;
      } else {
        ygWrap.classList.add("hidden");
      }

      document.getElementById("val-footnote-left").textContent = `산출 기준: ${data.per_methodology} · 최근 가중 EWMA(감쇠 0.75) · 표본 표준편차(ddof=1)`;
      document.getElementById("val-footnote-right").textContent = `가격 기준일 ${data.price_as_of_date || "—"} · 밸류에이션 기준일 ${data.valuation_as_of_date || "—"} (${data.valuation_source || "—"})`;
    } else {
      const symsText = list.map((d) => d.symbol).join(" · ");
      const yrs = list.flatMap((d) => (d.annual || []).map((r) => r.year));
      const spanText = yrs.length ? `${Math.min(...yrs)}말~${Math.max(...yrs)}말` : "연말 10년";
      document.getElementById("val-title").textContent = `${symsText} 연말 10년 ${label} 다중 비교`;
      document.getElementById("val-caption").textContent = `선택한 ${list.length}개 지수의 ${spanText} 확정치와 현재(Live) ${label}을 색상별로 중첩 비교합니다`;

      Charts.renderValuationsMulti("chart-valuations", list, state.valMetric);
      fwdWrap.classList.add("hidden");
      btWrap.classList.add("hidden");
      ygWrap.classList.add("hidden");

      const d = isPer ? 1 : 2;
      const unit = isYg ? "%p" : "x";
      tbody.innerHTML = list
        .map((item) => {
          const s = isYg && item.annual_yield_gap ? item.annual_yield_gap.stats : isPer ? item.per : item.pbr;
          const ref = getBaselineRef(s);
          const gapVal = isYg ? getBaselineDiff(s) : getBaselineGap(s);
          const cls = isYg
            ? (gapVal !== null && gapVal >= 0.3 ? "delta-cheap" : gapVal !== null && gapVal <= -0.3 ? "delta-expensive" : "delta-neutral")
            : (gapVal !== null && gapVal <= -5 ? "delta-cheap" : gapVal !== null && gapVal >= 5 ? "delta-expensive" : "delta-neutral");
          const zCls = zScoreClass(s.z_score_10y, isYg);
          const gapFmt = isYg ? fmtSigned(gapVal, "%p", 2) : fmtSigned(gapVal, "%", 1);
          const col = Charts.symbolColor(item.symbol);
          const fmtCell = (v) => (v !== null && v !== undefined ? `${v.toFixed(d)}${unit}` : "—");
          return `
            <tr>
              <td>
                <span style="display:inline-flex;align-items:center;gap:6px">
                  <span class="series-dot" style="background:${col}"></span>
                  <strong>${esc(item.symbol)}</strong>
                  <span style="color:var(--text-muted)">${esc(item.name)}</span>
                </span>
              </td>
              <td class="tabular"><strong>${fmtCell(s.live)}</strong></td>
              <td class="tabular"><strong>${fmtCell(ref)}</strong></td>
              <td class="tabular ${cls}"><strong>${gapFmt}</strong></td>
              <td class="tabular">${fmtCell(s.avg_10y)}</td>
              <td class="tabular">${fmtCell(s.median_5y)}</td>
              <td class="tabular">${fmtCell(s.ewma_10y)}</td>
              <td class="tabular ${zCls}">${fmtSigned(s.z_score_10y, "σ", 2)}</td>
              <td class="tabular">${s.percentile_10y !== null ? `P${s.percentile_10y}` : "—"}</td>
              <td class="tabular">${s.min_10y !== null ? `${s.min_10y.toFixed(d)} ~ ${s.max_10y.toFixed(d)}` : "—"}</td>
            </tr>
          `;
        })
        .join("");

      document.getElementById("val-footnote-left").textContent = "최근 가중 EWMA(감쇠 0.75) · 표본 표준편차(ddof=1) · US ETF 가중조화평균 / KR KRX 산식";
      document.getElementById("val-footnote-right").textContent = "단일 지수만 선택하면 선택한 비교 기준선과 ±1σ 밴드 막대 차트·선행 PER 요약이 표시됩니다";
    }
    syncUrlFromState();
  }

  function renderCompareSection() {
    const bInfo = baselineInfo();
    if (state.matrixData) Charts.renderMatrix("chart-matrix", state.matrixData, state.matrixScale, bInfo.label);

    if (state.overview) {
      const dbCaption = document.getElementById("dumbbell-caption");
      if (dbCaption) {
        dbCaption.textContent = `확정 PER은 ${bInfo.label} 대비, 선행 PER은 각 지수 선행 적정 기준 대비 괴리율입니다. 좌측이 할인, 우측이 할증 구간입니다.`;
      }
      const dumbbellItems = state.overview.indices.map((idx) => {
        const ttm = resolveTrailingPer(idx);
        const fwd = resolveForwardPer(idx);
        return {
          symbol: idx.symbol,
          name: idx.name,
          refPer: getBaselineRef(idx.per),
          ttmPer: ttm.value,
          ttmGap: ttm.gapPct,
          fwdPer: fwd.value,
          fwdGap: fwd.gapPct,
          fwdTag: fwd.tag
        };
      });
      Charts.renderDiscountDumbbell("chart-dumbbell", dumbbellItems, bInfo.label, async (sym) => {
        state.selectedSymbols = [sym];
        if (sym === "SCHD" && (state.zoomPreset === "dotcom2000" || state.zoomPreset === "gfc2008")) {
          state.zoomPreset = "all";
        }
        state.chartTab = "overlay";
        renderIndexGrid();
        renderToolbarState();
        await loadAndRenderActiveTab();
      });
    }

    const tbody = document.getElementById("scorecard-tbody");
    if (tbody && state.overview) {
      tbody.innerHTML = state.overview.indices
        .map((idx) => {
          const dec = idx.symbol === "SCHD" ? 2 : idx.market === "KR" ? 2 : 1;
          const col = Charts.symbolColor(idx.symbol);
          const ttm = resolveTrailingPer(idx);
          const perGap = ttm.gapPct;
          const pbrGap = getBaselineGap(idx.pbr);
          const perCls = perGap !== null && perGap <= -5 ? "delta-cheap" : perGap !== null && perGap >= 5 ? "delta-expensive" : "delta-neutral";
          const pbrCls = pbrGap !== null && pbrGap <= -5 ? "delta-cheap" : pbrGap !== null && pbrGap >= 5 ? "delta-expensive" : "delta-neutral";
          const zCls = zScoreClass(idx.per.z_score_10y, false);
          const dd = idx.drawdown_52w_pct;
          const fwd = resolveForwardPer(idx);
          const fwdCls =
            fwd.gapPct !== null && fwd.gapPct <= -5
              ? "delta-cheap"
              : fwd.gapPct !== null && fwd.gapPct >= 5
                ? "delta-expensive"
                : "delta-neutral";
          return `
            <tr data-scorecard-sym="${esc(idx.symbol)}" tabindex="0" role="button" aria-label="${esc(idx.symbol)} 중첩 차트로 이동">
              <td>
                <span style="display:inline-flex;align-items:center;gap:6px">
                  <span class="series-dot" style="background:${col}"></span>
                  <strong>${esc(idx.symbol)}</strong>
                </span>
              </td>
              <td class="tabular">${fmtNum(idx.latest_close, dec)}</td>
              <td class="tabular ${dd !== null && dd <= -20 ? "delta-expensive" : ""}">${dd !== null && dd !== undefined ? `${dd.toFixed(1)}%` : "—"}</td>
              <td class="tabular" title="${esc(ttm.tooltip)}">${ttm.value !== null ? `${ttm.value.toFixed(1)}x` : "—"} <span class="${perCls}">(${fmtSigned(perGap, "%")})</span></td>
              <td class="tabular" title="${esc(fwd.fwdBenchLabel)} 대비"><strong>${fwd.value !== null ? `${fwd.value.toFixed(1)}x` : "—"}</strong> <span class="${fwdCls}">(${fmtSigned(fwd.gapPct, "%")})</span></td>
              <td class="tabular">${idx.pbr.live !== null ? `${idx.pbr.live.toFixed(2)}x` : "—"} <span class="${pbrCls}">(${fmtSigned(pbrGap, "%")})</span></td>
              <td class="tabular ${zCls}">${fmtSigned(idx.per.z_score_10y, "σ", 2)}</td>
            </tr>
          `;
        })
        .join("");
    }
    syncUrlFromState();
  }

  async function loadSyncHistory() {
    const data = await apiGet("/api/sync/runs?limit=10");
    const tbody = document.getElementById("sync-runs-tbody");
    tbody.innerHTML = data.runs
      .map(
        (r) => `
          <tr>
            <td class="tabular">#${esc(r.id)}</td>
            <td>${esc(r.job_name)} (${esc(r.market)})</td>
            <td>${esc(r.trigger_source)}</td>
            <td class="tabular">${esc(fmtKst(r.started_at, true))}</td>
            <td class="tabular">${esc(r.rows_upserted ?? 0)}</td>
            <td><span class="badge ${r.status === "success" ? "cheap" : r.status === "failed" ? "expensive" : "warn"}">${esc(r.status)}</span></td>
          </tr>
        `
      )
      .join("");
  }

  async function triggerManualSync() {
    if (state.syncing) return;
    state.syncing = true;
    const btn = document.getElementById("sync-now-btn");
    btn.disabled = true;
    btn.textContent = "동기화 요청 중...";
    try {
      const res = await fetch("/api/sync?market=all", { method: "POST" });
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          const body = await res.json();
          if (body && body.detail) msg = body.detail;
        } catch (_e) {}
        throw new Error(msg);
      }
      const { run_id } = await res.json();
      btn.textContent = `동기화 중 (#${run_id})...`;

      for (let i = 0; i < 45; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const run = await apiGet(`/api/sync/runs/${run_id}`);
        if (run.status !== "running") {
          await bootstrap();
          if (state.syncDrawerOpen) await loadSyncHistory();
          break;
        }
      }
    } catch (err) {
      showError(`수동 동기화 실패: ${err.message}`);
    } finally {
      state.syncing = false;
      btn.disabled = false;
      btn.textContent = "지금 동기화";
    }
  }

  async function bootstrap() {
    try {
      showError(null);
      state.overview = await apiGet("/api/overview");
      renderDailyBrief();
      syncWatchInputs();
      renderSentimentStrip();
      renderMacroStrip();
      renderIndexGrid();
      renderSyncStatus();
      renderToolbarState();
      await loadAndRenderActiveTab();
      // Silently reveal Admin console link only when a valid HttpOnly admin session cookie exists
      fetch("/api/admin/me", { credentials: "same-origin" })
        .then((r) => {
          const link = document.getElementById("admin-nav-link");
          if (link) link.classList.toggle("hidden", !r.ok);
        })
        .catch(() => {});
    } catch (err) {
      showError(`초기 데이터를 불러오지 못했습니다: ${err.message}`);
    }
  }

  function rerenderThemeSensitive() {
    applyTheme();
    renderSentimentStrip();
    renderMacroStrip();
    renderIndexGrid();
    renderToolbarState();
    if (state.chartTab === "overlay") renderOverlaySection();
    else if (state.chartTab === "valuations") renderValuationSection();
    else if (state.chartTab === "sectors") renderSectorSection();
    else renderCompareSection();
  }

  const STYLE_LABELS = {
    growth: "성장",
    cyclical: "경기민감",
    defensive: "경기방어"
  };

  function highlightSectorRow(ticker, source = "table") {
    const tbody = document.getElementById("sector-scorecard-tbody");
    if (tbody) {
      tbody.querySelectorAll("[data-sector-row]").forEach((tr) => {
        tr.classList.toggle("is-highlighted", Boolean(ticker) && tr.dataset.sectorRow === ticker);
      });
    }
    Charts.highlightSector(ticker, source);
  }

  function showSectorPopover(ticker, anchorEl) {
    if (!state.sectorData || !Array.isArray(state.sectorData.sectors)) return;
    const s = state.sectorData.sectors.find((x) => x.ticker === ticker);
    const pop = document.getElementById("macro-popover");
    if (!s || !pop) return;

    const winLbl = state.sectorWindow === "5y" ? "5년 평균" : "10년 평균";
    const mLbl = state.sectorMetric === "pbr" ? "PBR" : state.sectorMetric === "ttm_per" ? "확정 PER" : "선행 PER";
    const dec = state.sectorMetric === "pbr" ? 2 : 1;
    const curValTxt = s.active_value !== null && s.active_value !== undefined ? `${Number(s.active_value).toFixed(dec)}x` : "—";
    const benchTxt = s.active_benchmark !== null && s.active_benchmark !== undefined ? `${Number(s.active_benchmark).toFixed(dec)}x` : "—";
    const gapValTxt = s.gap_pct !== null && s.gap_pct !== undefined ? `${s.gap_pct > 0 ? "+" : ""}${s.gap_pct.toFixed(1)}%` : "—";
    const gapVerdict = s.gap_pct === null || s.gap_pct === undefined ? "" : s.gap_pct <= -5 ? " 저평가" : s.gap_pct >= 5 ? " 고평가" : " 적정";
    const gapCls = s.gap_pct !== null && s.gap_pct <= -5 ? "delta-cheap" : s.gap_pct !== null && s.gap_pct >= 5 ? "delta-expensive" : "";
    const primaryTip =
      s.primary_metric === "pbr"
        ? "이 섹터는 이익 변동성이나 감가상각 영향이 커서 PER과 함께 PBR(순자산 배수)을 꼭 같이 보는 게 정확해요."
        : "이익 성장성이 주가를 이끄는 섹터라 선행 12개월 PER을 역사적 평균과 비교하는 게 가장 깔끔해요.";

    const popIcon = sectorIconSvg(s.ticker, 15, "sector-pop-icon");
    document.getElementById("pop-title").innerHTML = `<span class="sector-pop-title-wrap"><span class="sector-icon-chip style-${esc(s.style)} is-sm">${popIcon}</span><span>${esc(s.korean_name)} (${esc(s.ticker)})</span></span>`;
    // Keep header right side uncluttered (only Close button); put metadata pills neatly in #pop-meta-bar
    document.getElementById("pop-unit").textContent = "";

    const metaBar = document.getElementById("pop-meta-bar");
    if (metaBar) {
      const chips = [
        `<span class="style-pill style-${esc(s.style)}">${esc(STYLE_LABELS[s.style] || s.style)}</span>`,
        `<span class="pop-meta-chip tabular">AUM ${s.aum_b ? `$${s.aum_b.toFixed(1)}B` : "—"}</span>`
      ];
      if (s.dividend_yield_pct !== null && s.dividend_yield_pct !== undefined) {
        chips.push(`<span class="pop-meta-chip tabular">배당 ${s.dividend_yield_pct.toFixed(2)}%</span>`);
      }
      if (s.macro_fit === "tailwind") {
        chips.push(`<span class="macro-fit-pill is-tailwind">매크로 우호 · ${esc(s.macro_fit_reason)}</span>`);
      } else if (s.macro_fit === "headwind") {
        chips.push(`<span class="macro-fit-pill is-headwind">거시 부담 · ${esc(s.macro_fit_reason)}</span>`);
      }
      metaBar.innerHTML = chips.join("");
      metaBar.classList.remove("hidden");
    }

    document.getElementById("pop-plain").textContent = s.teach_plain;
    document.getElementById("pop-example").innerHTML = `
      <div class="pop-kpi-grid">
        <div class="pop-kpi-box">
          <div class="pop-kpi-label">현재 ${esc(mLbl)}</div>
          <div class="pop-kpi-val tabular">${esc(curValTxt)}</div>
        </div>
        <div class="pop-kpi-box">
          <div class="pop-kpi-label">${esc(winLbl)}</div>
          <div class="pop-kpi-val tabular">${esc(benchTxt)}</div>
        </div>
        <div class="pop-kpi-box">
          <div class="pop-kpi-label">평균 대비 괴리</div>
          <div class="pop-kpi-val tabular ${gapCls}">${esc(gapValTxt)}${esc(gapVerdict)}</div>
        </div>
      </div>
      <div class="pop-detail-note">
        <div class="pop-detail-holdings">대표 구성 종목 · <strong>${esc(s.top_holdings)}</strong></div>
        <div>${esc(primaryTip)}</div>
      </div>
    `;

    const sparkWrap = document.getElementById("pop-spark-wrap");
    const sparkLbl = document.getElementById("pop-spark-label");
    const hasSpark = Boolean(s.sparkline && Array.isArray(s.sparkline.dates) && s.sparkline.dates.length >= 5);
    if (sparkWrap) sparkWrap.classList.toggle("hidden", !hasSpark);
    if (sparkLbl && hasSpark) {
      const lastSec = s.sparkline.sector[s.sparkline.sector.length - 1];
      const lastSpy = s.sparkline.spy[s.sparkline.spy.length - 1];
      const sec1y = lastSec !== null ? `${lastSec - 100 >= 0 ? "+" : ""}${(lastSec - 100).toFixed(1)}%` : "—";
      const spy1y = lastSpy !== null ? `${lastSpy - 100 >= 0 ? "+" : ""}${(lastSpy - 100).toFixed(1)}%` : "—";
      sparkLbl.innerHTML = `<span>최근 1년 상대 추이 (Base=100)</span><span class="tabular">${esc(s.ticker)} <strong>${esc(sec1y)}</strong> vs SPY <strong>${esc(spy1y)}</strong></span>`;
    }

    positionPopover(pop, anchorEl || document.getElementById("tab-sectors"), true, true);
    if (hasSpark) {
      Charts.renderSectorSparkline("pop-sector-spark", s);
    }
  }

  function renderSectorSection() {
    const data = state.sectorData;
    if (!data) return;

    const sum = data.summary || {};
    const winLbl = data.window === "5y" ? "5년 평균" : "10년 평균";
    const mLbl = data.metric === "pbr" ? "PBR" : data.metric === "ttm_per" ? "확정 PER" : "선행 PER";
    const rsPer = state.sectorRsPeriod || "3m";
    const retKey = rsPer === "1m" ? "ret_1m_pct" : rsPer === "ytd" ? "ret_ytd_pct" : "ret_3m_pct";
    const spyRefVal = rsPer === "1m" ? data.spy_ret_1m_pct : rsPer === "ytd" ? data.spy_ret_ytd_pct : data.spy_ret_3m_pct;
    const rsLabelShort = rsPer === "1m" ? "1M" : rsPer === "ytd" ? "YTD" : "3M";
    const rsLabelKr = rsPer === "1m" ? "1개월" : rsPer === "ytd" ? "YTD" : "3개월";

    const sumText = document.getElementById("sector-summary-text");
    if (sumText) {
      const ch = sum.cheapest;
      const pr = sum.priciest;
      const parts = [];
      if (ch) {
        parts.push(`가장 저평가 <span class="sector-inline-tag">${sectorIconSvg(ch.ticker, 13, "sector-inline-icon")}<strong>${esc(ch.korean_name.split(" (")[0])} (${esc(ch.ticker)}, ${ch.gap_pct > 0 ? "+" : ""}${ch.gap_pct.toFixed(1)}%)</strong></span>`);
      }
      if (pr) {
        parts.push(`가장 고평가 <span class="sector-inline-tag">${sectorIconSvg(pr.ticker, 13, "sector-inline-icon")}<strong>${esc(pr.korean_name.split(" (")[0])} (${esc(pr.ticker)}, ${pr.gap_pct > 0 ? "+" : ""}${pr.gap_pct.toFixed(1)}%)</strong></span>`);
      }
      parts.push(`${winLbl} ${mLbl} 대비 저평가 ${sum.undervalued_count || 0}개 · 고평가 ${sum.overvalued_count || 0}개`);
      sumText.innerHTML = parts.join(" · ");
    }
    const asOfEl = document.getElementById("sector-as-of");
    if (asOfEl) {
      const spyTxt = spyRefVal !== null && spyRefVal !== undefined
        ? ` · S&P 500 ${rsLabelShort} ${spyRefVal > 0 ? "+" : ""}${Number(spyRefVal).toFixed(1)}%`
        : "";
      asOfEl.textContent = `기준일 ${data.as_of_date || "—"}${spyTxt}`;
    }

    // #1 Macro-Regime Strip connecting top Macro indicators to Sectors
    const macroStrip = document.getElementById("sector-macro-strip");
    const macroText = document.getElementById("sector-macro-text");
    const reg = data.macro_regime || {};
    if (macroStrip && macroText) {
      const sigs = Array.isArray(reg.signals) ? reg.signals : [];
      const tw = Array.isArray(reg.tailwind_tickers) ? reg.tailwind_tickers : [];
      if (sigs.length && tw.length) {
        macroText.innerHTML = `<strong>현재 매크로 환경</strong> (${esc(sigs.join(" · "))}) → 상대 우호 섹터 <strong class="delta-cheap">${esc(tw.join(" · "))}</strong>`;
        macroStrip.classList.remove("hidden");
      } else {
        macroStrip.classList.add("hidden");
      }
    }

    const rotTitle = document.getElementById("sector-rot-title");
    if (rotTitle) rotTitle.textContent = `섹터 로테이션 매트릭스 (밸류에이션 × ${rsLabelKr} 상대강도)`;

    const onSelect = (tk) => showSectorPopover(tk, document.getElementById("chart-sector-rotation"));
    const onHover = (tk, src) => highlightSectorRow(tk, src);
    Charts.renderSectorValuation("chart-sector-valuation", data, onSelect, onHover);
    Charts.renderSectorRotation("chart-sector-rotation", data, onSelect, {
      rsPeriod: rsPer,
      onHoverSector: onHover
    });

    // Update sortable header labels + arrows
    const sortLabels = {
      aum_b: "운용자산",
      per_forward: "선행 PER",
      gap_pct: `${data.window === "5y" ? "5Y" : "10Y"} 평균 괴리`,
      per_ttm: "확정 PER",
      pbr: "PBR",
      dividend_yield_pct: "배당",
      drawdown_52w_pct: "52주 고점",
      ret_active: `${rsLabelKr} 수익`
    };
    document.querySelectorAll("[data-sector-sort]").forEach((btn) => {
      const k = btn.dataset.sectorSort;
      const isAct = state.sectorSortKey === k;
      btn.classList.toggle("is-active", isAct);
      const arrow = isAct ? (state.sectorSortDir === "asc" ? " ▲" : " ▼") : "";
      btn.textContent = `${sortLabels[k] || k}${arrow}`;
    });

    // Sort scorecard rows cleanly (nulls always at bottom)
    const rowsSorted = (data.sectors || []).slice().sort((a, b) => {
      const key = state.sectorSortKey === "ret_active" ? retKey : state.sectorSortKey;
      const va = a[key];
      const vb = b[key];
      const aNull = va === null || va === undefined;
      const bNull = vb === null || vb === undefined;
      if (aNull && bNull) return 0;
      if (aNull) return 1;
      if (bNull) return -1;
      const diff = Number(va) - Number(vb);
      return state.sectorSortDir === "asc" ? diff : -diff;
    });

    const tbody = document.getElementById("sector-scorecard-tbody");
    if (tbody) {
      const winShort = data.window === "5y" ? "5Y" : "10Y";
      tbody.innerHTML = rowsSorted
        .map((s) => {
          const gCls =
            s.gap_pct !== null && s.gap_pct <= -5
              ? "delta-cheap"
              : s.gap_pct !== null && s.gap_pct >= 5
                ? "delta-expensive"
                : "delta-neutral";
          const retVal = s[retKey];
          const rCls =
            retVal !== null && retVal !== undefined && retVal > 0
              ? "delta-cheap"
              : retVal !== null && retVal !== undefined && retVal < 0
                ? "delta-expensive"
                : "delta-neutral";
          const ddCls = s.drawdown_52w_pct !== null && s.drawdown_52w_pct <= -15 ? "delta-expensive" : "";
          const pbrTag =
            s.primary_metric === "pbr"
              ? `<button type="button" class="pbr-hint-badge" data-jump-pbr title="클릭 시 PBR 비교 모드로 바로 전환">PBR권장</button>`
              : "";
          const fitPill =
            s.macro_fit === "tailwind"
              ? `<span class="macro-fit-pill is-tailwind" title="${esc(s.macro_fit_reason)}">우호</span>`
              : s.macro_fit === "headwind"
                ? `<span class="macro-fit-pill is-headwind" title="${esc(s.macro_fit_reason)}">부담</span>`
                : "";
          const fwdBench = data.window === "5y" ? s.bench_fwd_5y : s.bench_fwd_10y;
          const fwdSub = fwdBench ? `<span class="sector-bench-sub">${winShort} ${fwdBench.toFixed(1)}x</span>` : "";
          const pbrSub = s.bench_pbr_10y ? `<span class="sector-bench-sub">10Y ${s.bench_pbr_10y.toFixed(2)}x</span>` : "";
          const divTxt = s.dividend_yield_pct !== null && s.dividend_yield_pct !== undefined ? `${s.dividend_yield_pct.toFixed(2)}%` : "—";

          return `
            <tr data-sector-row="${esc(s.ticker)}" tabindex="0" role="button" aria-label="${esc(s.korean_name)} 상세 설명 보기">
              <td>
                <div class="sector-name-cell">
                  <span class="sector-icon-chip style-${esc(s.style)}">${sectorIconSvg(s.ticker, 15, "sector-chip-svg")}</span>
                  <div class="sector-name-meta">
                    <div><strong>${esc(s.ticker)}</strong> ${esc(s.korean_name)}${pbrTag}</div>
                    <span class="sector-sub-holdings">${esc(s.top_holdings)}</span>
                  </div>
                </div>
              </td>
              <td class="sector-style-cell"><span class="style-pill style-${esc(s.style)}">${esc(STYLE_LABELS[s.style] || s.style)}</span>${fitPill}</td>
              <td class="tabular">${s.aum_b !== null && s.aum_b !== undefined ? `$${s.aum_b.toFixed(1)}B` : "—"}</td>
              <td class="tabular"><strong>${s.per_forward !== null && s.per_forward !== undefined ? `${s.per_forward.toFixed(1)}x` : "—"}</strong>${fwdSub}</td>
              <td class="tabular ${gCls}"><strong>${s.gap_pct !== null && s.gap_pct !== undefined ? `${s.gap_pct > 0 ? "+" : ""}${s.gap_pct.toFixed(1)}%` : "—"}</strong></td>
              <td class="tabular">${s.per_ttm !== null && s.per_ttm !== undefined ? `${s.per_ttm.toFixed(1)}x` : "—"}</td>
              <td class="tabular">${s.pbr !== null && s.pbr !== undefined ? `${s.pbr.toFixed(2)}x` : "—"}${pbrSub}</td>
              <td class="tabular">${divTxt}</td>
              <td class="tabular ${ddCls}">${s.drawdown_52w_pct !== null && s.drawdown_52w_pct !== undefined ? `${s.drawdown_52w_pct.toFixed(1)}%` : "—"}</td>
              <td class="tabular ${rCls}">${retVal !== null && retVal !== undefined ? `${retVal > 0 ? "+" : ""}${Number(retVal).toFixed(1)}%` : "—"}</td>
            </tr>
          `;
        })
        .join("");

      tbody.querySelectorAll("[data-jump-pbr]").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          state.sectorMetric = "pbr";
          renderToolbarState();
          await loadAndRenderActiveTab();
        });
      });

      tbody.querySelectorAll("[data-sector-row]").forEach((tr) => {
        const tk = tr.dataset.sectorRow;
        const openRow = () => showSectorPopover(tk, tr);
        tr.addEventListener("click", (e) => {
          e.stopPropagation();
          openRow();
        });
        tr.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openRow();
          }
        });
        tr.addEventListener("mouseenter", () => highlightSectorRow(tk, "table"));
        tr.addEventListener("mouseleave", () => highlightSectorRow(null, "table"));
      });
    }
    syncUrlFromState();
  }

  async function toggleSymbol(sym) {
    // #6 When browsing S&P 500 Sectors, clicking a top equity index card jumps cleanly to Tab 1 focusing it
    if (state.chartTab === "sectors") {
      state.selectedSymbols = [sym];
      state.chartTab = "overlay";
      renderMacroStrip();
      renderIndexGrid();
      renderToolbarState();
      await loadAndRenderActiveTab();
      return;
    }
    if (state.selectedSymbols.includes(sym)) {
      if (state.selectedSymbols.length > 1) {
        state.selectedSymbols = state.selectedSymbols.filter((s) => s !== sym);
      }
    } else {
      state.selectedSymbols = [...state.selectedSymbols, sym];
    }
    renderIndexGrid();
    renderToolbarState();
    await loadAndRenderActiveTab();
  }

  function bindEvents() {
    document.getElementById("theme-auto-btn").addEventListener("click", () => {
      state.themePref = "auto";
      rerenderThemeSensitive();
    });

    document.getElementById("theme-light-btn").addEventListener("click", () => {
      state.themePref = "light";
      rerenderThemeSensitive();
    });

    document.getElementById("theme-dark-btn").addEventListener("click", () => {
      state.themePref = "dark";
      rerenderThemeSensitive();
    });

    document.getElementById("conv-kr-btn").addEventListener("click", () => {
      state.priceConvention = "KR";
      localStorage.setItem("valuetemp_conv", "KR");
      applyTheme();
      renderMacroStrip();
      renderIndexGrid();
    });

    document.getElementById("conv-us-btn").addEventListener("click", () => {
      state.priceConvention = "US";
      localStorage.setItem("valuetemp_conv", "US");
      applyTheme();
      renderMacroStrip();
      renderIndexGrid();
    });

    // Baseline selector
    document.querySelectorAll("[data-baseline]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.baseline = btn.dataset.baseline;
        localStorage.setItem("valuetemp_baseline_v2", state.baseline);
        syncWatchInputs();
        renderDailyBrief();
        renderSentimentStrip();
        renderIndexGrid();
        renderToolbarState();
        if (state.chartTab === "valuations") {
          renderValuationSection();
        } else if (state.chartTab === "compare") {
          await loadAndRenderActiveTab();
        } else if (state.chartTab === "overlay") {
          renderOverlaySection();
        }
      });
    });

    // KR Forward PER mode selector (top_cap | ex_semi | semi)
    document.querySelectorAll("[data-kr-fwd]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.krFwdMode = btn.dataset.krFwd;
        localStorage.setItem("valuetemp_kr_fwd", state.krFwdMode);
        renderIndexGrid();
        renderToolbarState();
        if (state.chartTab === "valuations") renderValuationSection();
        else if (state.chartTab === "compare") renderCompareSection();
        else if (state.chartTab === "overlay") renderOverlaySection();
      });
    });

    // Fair-value PER / PBR basis selector
    document.querySelectorAll("[data-fair-metric]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.fairMetric = btn.dataset.fairMetric;
        localStorage.setItem("valuetemp_fair_metric", state.fairMetric);
        renderToolbarState();
        renderOverlaySection();
      });
    });

    const fairGuideBtn = document.getElementById("fair-guide-btn");
    if (fairGuideBtn) {
      fairGuideBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        showFairGuidePopover(fairGuideBtn);
      });
    }

    const criteriaBtn = document.getElementById("criteria-btn");
    if (criteriaBtn) {
      criteriaBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        showCriteriaModal(criteriaBtn);
      });
    }

    const changelogBtn = document.getElementById("changelog-btn");
    if (changelogBtn) {
      changelogBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        showChangelogModal(changelogBtn);
      });
    }

    // Chart type selector (1. line, 3. scatter, 4. dot-trend)
    document.querySelectorAll("[data-chart-type]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.chartType = btn.dataset.chartType;
        localStorage.setItem("valuetemp_chart_type", state.chartType);
        renderToolbarState();
        renderOverlaySection();
      });
    });

    document.getElementById("watch-rules-btn").addEventListener("click", () => {
      state.watchPanelOpen = !state.watchPanelOpen;
      document.getElementById("watch-rules-panel").classList.toggle("hidden", !state.watchPanelOpen);
      document.getElementById("watch-rules-btn").setAttribute("aria-expanded", String(state.watchPanelOpen));
    });

    const applyWatchRuleInputs = () => {
      state.watchRules = {
        fgMax: Number(document.getElementById("rule-fg-max").value || DEFAULT_WATCH_RULES.fgMax),
        vkMin: Number(document.getElementById("rule-vk-min").value || DEFAULT_WATCH_RULES.vkMin),
        perGapMax: Number(document.getElementById("rule-per-gap").value || DEFAULT_WATCH_RULES.perGapMax),
        pbrGapMax: Number(document.getElementById("rule-pbr-gap").value || DEFAULT_WATCH_RULES.pbrGapMax)
      };
      localStorage.setItem("valuetemp_watch_rules", JSON.stringify(state.watchRules));
      renderDailyBrief();
      renderSentimentStrip();
      renderIndexGrid();
    };

    ["rule-fg-max", "rule-vk-min", "rule-per-gap", "rule-pbr-gap"].forEach((id) => {
      document.getElementById(id).addEventListener("input", applyWatchRuleInputs);
    });

    document.getElementById("watch-reset-btn").addEventListener("click", () => {
      state.watchRules = { ...DEFAULT_WATCH_RULES };
      localStorage.setItem("valuetemp_watch_rules", JSON.stringify(state.watchRules));
      syncWatchInputs();
      renderDailyBrief();
      renderSentimentStrip();
      renderIndexGrid();
    });

    document.getElementById("watch-close-btn").addEventListener("click", () => {
      applyWatchRuleInputs();
      state.watchPanelOpen = false;
      document.getElementById("watch-rules-panel").classList.add("hidden");
      document.getElementById("watch-rules-btn").setAttribute("aria-expanded", "false");
    });

    document.getElementById("copy-link-btn").addEventListener("click", async () => {
      const sharePath = buildStateUrl(true);
      window.history.replaceState(null, "", sharePath);
      const shareUrl = `${window.location.origin}${sharePath}`;
      const btn = document.getElementById("copy-link-btn");
      try {
        await navigator.clipboard.writeText(shareUrl);
        btn.textContent = "복사됨";
      } catch (_e) {
        btn.textContent = "주소 반영됨";
      }
      setTimeout(() => {
        btn.textContent = "링크 복사";
      }, 1500);
    });

    const emptyResetBtn = document.getElementById("overlay-empty-reset");
    if (emptyResetBtn) {
      emptyResetBtn.addEventListener("click", async () => {
        state.zoomPreset = "all";
        renderToolbarState();
        await loadAndRenderActiveTab();
      });
    }

    document.querySelectorAll("[data-zoom]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const wasEvent = Boolean(HISTORICAL_EVENTS[state.zoomPreset]);
        state.zoomPreset = btn.dataset.zoom;
        renderToolbarState();
        if (wasEvent) {
          await loadAndRenderActiveTab();
        } else {
          renderOverlaySection();
        }
      });
    });

    const evSelect = document.getElementById("event-select");
    if (evSelect) {
      evSelect.addEventListener("change", async (e) => {
        const val = e.target.value;
        state.zoomPreset = val === "none" ? "all" : val;
        renderToolbarState();
        await loadAndRenderActiveTab();
      });
    }

    document.getElementById("sync-now-btn").addEventListener("click", triggerManualSync);

    document.getElementById("sync-status-btn").addEventListener("click", async () => {
      state.syncDrawerOpen = !state.syncDrawerOpen;
      const drawer = document.getElementById("sync-drawer");
      drawer.classList.toggle("hidden", !state.syncDrawerOpen);
      document.getElementById("sync-status-btn").setAttribute("aria-expanded", String(state.syncDrawerOpen));
      if (state.syncDrawerOpen) {
        await loadSyncHistory();
        drawer.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });

    document.getElementById("close-sync-drawer").addEventListener("click", () => {
      state.syncDrawerOpen = false;
      document.getElementById("sync-drawer").classList.add("hidden");
      document.getElementById("sync-status-btn").setAttribute("aria-expanded", "false");
    });

    async function toggleOverlayKey(key) {
      state.chartTab = "overlay";
      const primInst = state.overview ? state.overview.indices.find((i) => i.symbol === primarySymbol()) : null;
      const primSentKey = primInst ? primInst.sentiment_key : "CNN_FG";
      const expanded = Array.from(
        new Set(state.overlayKeys.map((k) => (k === "sentiment" ? primSentKey : k)))
      );
      if (expanded.includes(key)) {
        state.overlayKeys = expanded.filter((k) => k !== key);
      } else {
        state.overlayKeys = [...expanded, key];
      }
      state.overlayKey = state.overlayKeys.length ? state.overlayKeys[0] : "none";
      renderSentimentStrip();
      renderMacroStrip();
      renderToolbarState();
      await loadAndRenderActiveTab();
    }

    document.querySelectorAll("[data-sentiment-key]").forEach((panel) => {
      const toggleSent = () => toggleOverlayKey(panel.dataset.sentimentKey);
      panel.addEventListener("click", toggleSent);
      panel.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggleSent();
        }
      });
    });

    const macroGrid = document.getElementById("macro-grid");
    macroGrid.addEventListener("click", async (e) => {
      const infoBtn = e.target.closest("[data-macro-info]");
      if (infoBtn) {
        e.stopPropagation();
        showMacroPopover(infoBtn.dataset.macroInfo, infoBtn.closest("[data-macro-key]"), true);
        return;
      }
      const btn = e.target.closest("[data-macro-key]");
      if (!btn) return;
      await toggleOverlayKey(btn.dataset.macroKey);
    });

    const resetMacroBtn = document.getElementById("reset-macro-overlay");
    if (resetMacroBtn) {
      resetMacroBtn.addEventListener("click", async () => {
        state.overlayKeys = [];
        state.overlayKey = "none";
        renderSentimentStrip();
        renderMacroStrip();
        renderToolbarState();
        await loadAndRenderActiveTab();
      });
    }

    macroGrid.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (e.target.closest("[data-macro-info]")) return;
      const btn = e.target.closest("[data-macro-key]");
      if (!btn) return;
      e.preventDefault();
      btn.click();
    });

    macroGrid.addEventListener("mouseover", (e) => {
      if (state.popoverPinned || window.innerWidth <= 780 || window.matchMedia("(hover: none)").matches) return;
      const btn = e.target.closest("[data-macro-key]");
      if (btn) showMacroPopover(btn.dataset.macroKey, btn, false);
    });
    macroGrid.addEventListener("mouseout", (e) => {
      if (state.popoverPinned) return;
      const btn = e.target.closest("[data-macro-key]");
      if (btn && !btn.contains(e.relatedTarget)) hideMacroPopover(false);
    });
    macroGrid.addEventListener("focusin", (e) => {
      if (state.popoverPinned || window.innerWidth <= 780 || window.matchMedia("(hover: none)").matches) return;
      const btn = e.target.closest("[data-macro-key]");
      if (btn) showMacroPopover(btn.dataset.macroKey, btn, false);
    });
    macroGrid.addEventListener("focusout", (e) => {
      if (state.popoverPinned) return;
      const btn = e.target.closest("[data-macro-key]");
      if (btn) hideMacroPopover(false);
    });

    document.getElementById("pop-close-btn").addEventListener("click", () => hideMacroPopover(true));
    document.getElementById("macro-popover-backdrop").addEventListener("click", () => hideMacroPopover(true));

    const indexGrid = document.getElementById("index-grid");
    indexGrid.addEventListener("click", async (e) => {
      const infoBtn = e.target.closest("[data-index-info]");
      if (infoBtn) {
        e.stopPropagation();
        showIndexPopover(infoBtn.dataset.indexInfo, infoBtn.closest("[data-symbol]"), true);
        return;
      }
      const btn = e.target.closest("[data-symbol]");
      if (!btn) return;
      await toggleSymbol(btn.dataset.symbol);
    });

    indexGrid.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (e.target.closest("[data-index-info]")) return;
      const btn = e.target.closest("[data-symbol]");
      if (!btn) return;
      e.preventDefault();
      await toggleSymbol(btn.dataset.symbol);
    });

    indexGrid.addEventListener("mouseover", (e) => {
      if (state.popoverPinned || window.innerWidth <= 780 || window.matchMedia("(hover: none)").matches) return;
      const btn = e.target.closest("[data-symbol]");
      if (btn) showIndexPopover(btn.dataset.symbol, btn, false);
    });
    indexGrid.addEventListener("mouseout", (e) => {
      if (state.popoverPinned) return;
      const btn = e.target.closest("[data-symbol]");
      if (btn && !btn.contains(e.relatedTarget)) hideMacroPopover(false);
    });
    indexGrid.addEventListener("focusin", (e) => {
      if (state.popoverPinned || window.innerWidth <= 780 || window.matchMedia("(hover: none)").matches) return;
      const btn = e.target.closest("[data-symbol]");
      if (btn) showIndexPopover(btn.dataset.symbol, btn, false);
    });
    indexGrid.addEventListener("focusout", (e) => {
      if (state.popoverPinned) return;
      const btn = e.target.closest("[data-symbol]");
      if (btn) hideMacroPopover(false);
    });

    document.addEventListener("click", (e) => {
      if (!state.popoverPinned) return;
      const pop = document.getElementById("macro-popover");
      if (
        pop &&
        !pop.contains(e.target) &&
        !e.target.closest("[data-macro-info]") &&
        !e.target.closest("[data-index-info]") &&
        !e.target.closest("[data-sector-row]") &&
        !e.target.closest(".sector-canvas") &&
        !e.target.closest("#criteria-btn") &&
        !e.target.closest("#changelog-btn") &&
        !e.target.closest("#fair-guide-btn")
      ) {
        hideMacroPopover(false);
      }
    });

    document.getElementById("select-all-indices").addEventListener("click", async () => {
      if (!state.overview) return;
      state.selectedSymbols = state.overview.indices.map((i) => i.symbol);
      renderIndexGrid();
      renderToolbarState();
      await loadAndRenderActiveTab();
    });

    document.getElementById("reset-ndx-only").addEventListener("click", async () => {
      state.selectedSymbols = [...DEFAULT_SELECTED_SYMBOLS];
      renderIndexGrid();
      renderToolbarState();
      await loadAndRenderActiveTab();
    });

    const tabBtns = Array.from(document.querySelectorAll("[data-chart-tab]"));
    tabBtns.forEach((btn, idx) => {
      btn.addEventListener("click", async () => {
        state.chartTab = btn.dataset.chartTab;
        renderSentimentStrip();
        renderMacroStrip();
        renderToolbarState();
        await loadAndRenderActiveTab();
      });
      btn.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        const nextIdx = (idx + (e.key === "ArrowRight" ? 1 : -1) + tabBtns.length) % tabBtns.length;
        tabBtns[nextIdx].focus();
        tabBtns[nextIdx].click();
      });
    });

    document.getElementById("overlay-select").addEventListener("change", async (e) => {
      const val = e.target.value;
      if (val === "__multi__") return;
      if (val === "none") {
        state.overlayKeys = [];
        state.overlayKey = "none";
      } else {
        state.overlayKeys = [val];
        state.overlayKey = val;
      }
      renderSentimentStrip();
      renderMacroStrip();
      renderToolbarState();
      await loadAndRenderActiveTab();
    });

    document.getElementById("toggle-fedfunds").addEventListener("click", async () => {
      await toggleOverlayKey("FEDFUNDS");
    });

    document.querySelectorAll("[data-range]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.range = btn.dataset.range;
        state.zoomPreset = "all";
        renderToolbarState();
        await loadAndRenderActiveTab();
      });
    });

    document.getElementById("toggle-fair-band").addEventListener("click", () => {
      state.showFairBand = !state.showFairBand;
      renderToolbarState();
      renderOverlaySection();
    });

    document.getElementById("toggle-log").addEventListener("click", () => {
      state.logScale = !state.logScale;
      renderToolbarState();
      renderOverlaySection();
    });

    document.getElementById("toggle-bands").addEventListener("click", () => {
      state.showBands = !state.showBands;
      renderToolbarState();
      renderOverlaySection();
    });

    document.getElementById("toggle-invert-vkospi").addEventListener("click", () => {
      state.invertVkospi = !state.invertVkospi;
      renderToolbarState();
      renderOverlaySection();
    });

    const toggleKrwBtn = document.getElementById("toggle-krw");
    if (toggleKrwBtn) {
      toggleKrwBtn.addEventListener("click", async () => {
        state.krwMode = !state.krwMode;
        try { localStorage.setItem("valuetemp_krw_mode", state.krwMode ? "1" : "0"); } catch (_e) {}
        renderToolbarState();
        renderMarksPanel();
        await loadAndRenderActiveTab();
      });
    }

    const toggleMddBtn = document.getElementById("toggle-mdd");
    if (toggleMddBtn) {
      toggleMddBtn.addEventListener("click", () => {
        state.showMdd = !state.showMdd;
        try { localStorage.setItem("valuetemp_show_mdd", state.showMdd ? "1" : "0"); } catch (_e) {}
        renderToolbarState();
        if (state.chartTab === "overlay" && state.overlayData) renderOverlaySection({ preserveZoom: true });
      });
    }

    const marksAvgPillBtn = document.getElementById("marks-avg-pill");
    if (marksAvgPillBtn) {
      marksAvgPillBtn.addEventListener("click", () => {
        state.marksPanelOpen = !state.marksPanelOpen;
        renderMarksPanel();
      });
    }

    document.getElementById("metric-per-btn").addEventListener("click", () => {
      state.valMetric = "per";
      state.matrixMetric = "per";
      renderToolbarState();
      renderValuationSection();
    });

    document.getElementById("metric-pbr-btn").addEventListener("click", () => {
      state.valMetric = "pbr";
      state.matrixMetric = "pbr";
      renderToolbarState();
      renderValuationSection();
    });

    document.getElementById("metric-yg-btn").addEventListener("click", () => {
      state.valMetric = "yield_gap";
      renderToolbarState();
      renderValuationSection();
    });

    document.getElementById("matrix-per-btn").addEventListener("click", async () => {
      state.matrixMetric = "per";
      renderToolbarState();
      await loadAndRenderActiveTab();
    });

    document.getElementById("matrix-pbr-btn").addEventListener("click", async () => {
      state.matrixMetric = "pbr";
      renderToolbarState();
      await loadAndRenderActiveTab();
    });

    document.getElementById("matrix-zscore-btn").addEventListener("click", () => {
      state.matrixScale = "zscore";
      renderToolbarState();
      renderCompareSection();
    });

    document.getElementById("matrix-pct-btn").addEventListener("click", () => {
      state.matrixScale = "pct";
      renderToolbarState();
      renderCompareSection();
    });

    // S&P 500 Sector & Major Theme controls
    document.querySelectorAll("[data-sector-tier]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.sectorTier = btn.dataset.sectorTier;
        renderToolbarState();
        await loadAndRenderActiveTab();
      });
    });

    document.querySelectorAll("[data-sector-style]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.sectorStyle = btn.dataset.sectorStyle;
        renderToolbarState();
        await loadAndRenderActiveTab();
      });
    });

    document.querySelectorAll("[data-sector-metric]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.sectorMetric = btn.dataset.sectorMetric;
        renderToolbarState();
        await loadAndRenderActiveTab();
      });
    });

    document.querySelectorAll("[data-sector-window]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.sectorWindow = btn.dataset.sectorWindow;
        renderToolbarState();
        await loadAndRenderActiveTab();
      });
    });

    document.querySelectorAll("[data-sector-rs]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sectorRsPeriod = btn.dataset.sectorRs;
        renderToolbarState();
        renderSectorSection();
      });
    });

    document.querySelectorAll("[data-sector-sort]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.sectorSort;
        if (state.sectorSortKey === key) {
          state.sectorSortDir = state.sectorSortDir === "asc" ? "desc" : "asc";
        } else {
          state.sectorSortKey = key;
          // Default descending for AUM/dividend/returns, ascending for PER/PBR/gap/drawdown
          state.sectorSortDir =
            key === "aum_b" || key === "dividend_yield_pct" || key === "ret_active" ? "desc" : "asc";
        }
        renderSectorSection();
      });
    });

    const drilldownFromScorecard = async (tr) => {
      if (!tr) return;
      const sym = tr.dataset.scorecardSym;
      state.selectedSymbols = [sym];
      if (sym === "SCHD" && (state.zoomPreset === "dotcom2000" || state.zoomPreset === "gfc2008")) {
        state.zoomPreset = "all";
      }
      state.chartTab = "overlay";
      renderIndexGrid();
      renderToolbarState();
      await loadAndRenderActiveTab();
    };

    document.getElementById("scorecard-tbody").addEventListener("click", async (e) => {
      await drilldownFromScorecard(e.target.closest("[data-scorecard-sym]"));
    });

    document.getElementById("scorecard-tbody").addEventListener("keydown", async (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const tr = e.target.closest("[data-scorecard-sym]");
      if (!tr) return;
      e.preventDefault();
      await drilldownFromScorecard(tr);
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const markModal = document.getElementById("mark-modal");
        if (markModal && !markModal.classList.contains("hidden")) {
          closeMarkModal();
          return;
        }
        if (state.markMode) {
          state.markMode = false;
          renderMarksPanel();
          if (state.chartTab === "overlay" && state.overlayData) renderOverlaySection({ preserveZoom: true });
          return;
        }
        hideMacroPopover(true);
        return;
      }
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
      if (e.key === "d" || e.key === "D") {
        state.themePref = state.theme === "light" ? "dark" : "light";
        rerenderThemeSensitive();
      }
    });

    // Target Markings & Notes modal + drawer bindings
    const toggleMarkModeBtn = document.getElementById("toggle-mark-mode");
    if (toggleMarkModeBtn) {
      toggleMarkModeBtn.addEventListener("click", () => {
        state.markMode = !state.markMode;
        if (state.markMode) state.pickedPoint = null;
        renderMarksPanel();
        if (state.chartTab === "overlay" && state.overlayData) renderOverlaySection({ preserveZoom: true });
      });
    }

    const pickedMarkBtn = document.getElementById("picked-mark-btn");
    if (pickedMarkBtn) {
      pickedMarkBtn.addEventListener("click", () => {
        if (!state.pickedPoint) return;
        const { symbol, date, price } = state.pickedPoint;
        dropQuickTargetMark(symbol, date, price);
      });
    }

    const toggleMarksPinsBtn = document.getElementById("toggle-marks-pins");
    if (toggleMarksPinsBtn) {
      toggleMarksPinsBtn.addEventListener("click", () => {
        state.showMarks = !state.showMarks;
        try { localStorage.setItem("valuetemp_show_marks", state.showMarks ? "1" : "0"); } catch (_e) {}
        renderMarksPanel();
        if (state.chartTab === "overlay" && state.overlayData) renderOverlaySection();
      });
    }

    const toggleMarksPanelBtn = document.getElementById("toggle-marks-panel");
    if (toggleMarksPanelBtn) {
      toggleMarksPanelBtn.addEventListener("click", () => {
        state.marksPanelOpen = !state.marksPanelOpen;
        renderMarksPanel();
      });
    }

    const marksScopeBtn = document.getElementById("marks-scope-btn");
    if (marksScopeBtn) {
      marksScopeBtn.addEventListener("click", () => {
        state.marksScopeAll = !state.marksScopeAll;
        renderMarksPanel();
      });
    }

    const marksExportBtn = document.getElementById("marks-export-btn");
    if (marksExportBtn) marksExportBtn.addEventListener("click", exportMarksJson);

    const marksClearBtn = document.getElementById("marks-clear-btn");
    if (marksClearBtn) {
      marksClearBtn.addEventListener("click", () => {
        const total = state.chartMarks.length;
        if (!total) {
          flashMarkClickHint("초기화할 저장 타점이 없습니다");
          return;
        }
        const ok = window.confirm(
          `저장된 내 타점·메모 ${total}건을 모두 삭제할까요?\n(필요하면 먼저 'JSON 백업'으로 저장해 두세요.)`
        );
        if (!ok) return;
        state.chartMarks = [];
        try { localStorage.removeItem(CHART_MARKS_KEY); } catch (_e) {}
        renderMarksPanel();
        if (state.chartTab === "overlay" && state.overlayData) renderOverlaySection({ preserveZoom: true });
        flashMarkClickHint(`내 타점 ${total}건 초기화 완료`);
      });
    }

    const resetUserDataBtn = document.getElementById("reset-user-data-btn");
    if (resetUserDataBtn) {
      resetUserDataBtn.addEventListener("click", () => {
        const markCnt = state.chartMarks.length;
        const ok = window.confirm(
          `이 브라우저에 저장된 개인 데이터를 모두 초기화할까요?\n\n` +
          `• 내 타점·메모 (${markCnt}건)\n` +
          `• 개인 관심 기준 설정\n` +
          `• 화면 표시 설정 (테마·원화 환산·MDD·비교 기준 등)\n\n` +
          `※ 서버의 시장 데이터는 그대로 유지됩니다.`
        );
        if (!ok) return;
        try {
          const toRemove = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith("valuetemp_")) toRemove.push(k);
          }
          toRemove.forEach((k) => localStorage.removeItem(k));
        } catch (_e) {}
        window.location.replace(window.location.pathname);
      });
    }

    const marksImportBtn = document.getElementById("marks-import-btn");
    const marksImportInput = document.getElementById("marks-import-input");
    if (marksImportBtn && marksImportInput) {
      marksImportBtn.addEventListener("click", () => {
        marksImportInput.value = "";
        marksImportInput.click();
      });
      marksImportInput.addEventListener("change", () => {
        const f = marksImportInput.files && marksImportInput.files[0];
        if (f) importMarksJsonFile(f);
      });
    }

    const marksListEl = document.getElementById("chart-marks-list");
    if (marksListEl) {
      marksListEl.addEventListener("click", async (e) => {
        const editBtn = e.target.closest("[data-mark-edit]");
        if (editBtn) {
          const mk = state.chartMarks.find((m) => m.id === editBtn.dataset.markEdit);
          if (mk) openMarkModal(mk);
          return;
        }
        const delBtn = e.target.closest("[data-mark-del]");
        if (delBtn) {
          deleteChartMark(delBtn.dataset.markDel);
          return;
        }
        const jumpBtn = e.target.closest("[data-mark-jump]");
        if (jumpBtn) {
          const sym = jumpBtn.dataset.markJump;
          if (VALID_MARK_SYMS.has(sym)) {
            state.selectedSymbols = [sym];
            renderIndexGrid();
            renderToolbarState();
            await loadAndRenderActiveTab();
          }
        }
      });
    }

    document.querySelectorAll("[data-mark-type]").forEach((btn) => {
      btn.addEventListener("click", () => setModalMarkType(btn.dataset.markType));
    });

    const markSymbolEl = document.getElementById("mark-symbol");
    const markDateEl = document.getElementById("mark-date");
    const refreshModalAutoPrice = () => {
      if (!state.editingMarkId) {
        const p = lookupPriceInOverlay(markSymbolEl.value, markDateEl.value);
        if (p !== null) {
          document.getElementById("mark-price").value = String(Number(p.toFixed(2)));
        }
      }
      refreshModalSnapshot(markSymbolEl.value, markDateEl.value, null);
    };
    if (markSymbolEl) markSymbolEl.addEventListener("change", refreshModalAutoPrice);
    if (markDateEl) markDateEl.addEventListener("change", refreshModalAutoPrice);

    const markCloseBtn = document.getElementById("mark-modal-close");
    const markCancelBtn = document.getElementById("mark-cancel-btn");
    const markBackdrop = document.getElementById("mark-modal-backdrop");
    if (markCloseBtn) markCloseBtn.addEventListener("click", closeMarkModal);
    if (markCancelBtn) markCancelBtn.addEventListener("click", closeMarkModal);
    if (markBackdrop) markBackdrop.addEventListener("click", closeMarkModal);

    const markDeleteBtn = document.getElementById("mark-delete-btn");
    if (markDeleteBtn) {
      markDeleteBtn.addEventListener("click", () => {
        if (state.editingMarkId) {
          const id = state.editingMarkId;
          closeMarkModal();
          deleteChartMark(id);
        }
      });
    }

    const markMemoEl = document.getElementById("mark-memo");
    const markForm = document.getElementById("mark-modal-form");
    if (markMemoEl && markForm) {
      markMemoEl.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          markForm.requestSubmit();
        }
      });
    }

    if (markForm) {
      markForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const nowIso = new Date().toISOString();
        const symVal = document.getElementById("mark-symbol").value;
        const dtVal = document.getElementById("mark-date").value;
        const wtEl = document.getElementById("mark-weight");
        const existingObj = state.editingMarkId ? state.chartMarks.find((m) => m.id === state.editingMarkId) : null;
        const sameKey = existingObj && existingObj.symbol === symVal && existingObj.date === dtVal;
        const cachedSnap = snapshotCache.get(`${symVal}:${dtVal}`) || (sameKey ? existingObj.snapshot : null);

        const rawEntry = {
          id: state.editingMarkId || `mk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          symbol: symVal,
          date: dtVal,
          price: document.getElementById("mark-price").value,
          weight: wtEl ? wtEl.value : 1,
          type: getModalMarkType(),
          memo: document.getElementById("mark-memo").value,
          snapshot: cachedSnap,
          updatedAt: nowIso
        };
        const normalized = normalizeMarkItem(rawEntry);
        if (!normalized) {
          showError("올바른 지수와 날짜를 입력해주세요.");
          return;
        }
        const existingIdx = state.chartMarks.findIndex((m) => m.id === normalized.id);
        if (existingIdx >= 0) {
          normalized.createdAt = state.chartMarks[existingIdx].createdAt || nowIso;
          state.chartMarks[existingIdx] = normalized;
        } else {
          normalized.createdAt = nowIso;
          state.chartMarks.push(normalized);
        }
        saveChartMarks();
        if (!state.showMarks) {
          state.showMarks = true;
          try { localStorage.setItem("valuetemp_show_marks", "1"); } catch (_e) {}
        }
        closeMarkModal();
        renderMarksPanel();
        if (state.chartTab === "overlay" && state.overlayData) renderOverlaySection({ preserveZoom: true });
        if (!normalized.snapshot) {
          fetchAndAttachMarkSnapshot(normalized.id, normalized.symbol, normalized.date);
        }
      });
    }

    setInterval(() => {
      if (state.themePref !== "auto") return;
      const next = computeAutoTheme().resolved;
      if (next !== state.theme) rerenderThemeSensitive();
    }, 5 * 60 * 1000);

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.themePref === "auto") {
        const next = computeAutoTheme().resolved;
        if (next !== state.theme) rerenderThemeSensitive();
      }
    });

    window.addEventListener("scroll", () => {
      if (!state.popoverPinned) hideMacroPopover(false);
    }, { passive: true });

    let resizeTimer = null;
    window.addEventListener("resize", () => {
      if (!state.popoverPinned) hideMacroPopover(false);
      Charts.resizeAll();
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const nowCompact = window.innerWidth <= 640;
        if (nowCompact !== state.lastCompact) {
          state.lastCompact = nowCompact;
          if (state.chartTab === "overlay") renderOverlaySection();
          else if (state.chartTab === "valuations") renderValuationSection();
          else if (state.chartTab === "sectors") renderSectorSection();
          else renderCompareSection();
        } else {
          Charts.resizeAll();
        }
      }, 150);
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    state.chartMarks = loadChartMarks();
    hydrateStateFromUrl();
    applyTheme();
    bindEvents();
    renderMarksPanel();
    bootstrap();
  });
})();
