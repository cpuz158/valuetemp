/* ValueTemp static domain metadata, SVG icons, risk zones, and benchmark tables */

export const MACRO_DASHES = {
  WTI: [6, 3],
  USDKRW: [3, 2],
  US10Y: [8, 3, 2, 3],
  HY_OAS: [2, 2],
  DXY: [5, 2, 2, 2],
  US10Y2Y: [4, 4],
  FEDFUNDS: "solid",
  CNN_FG: [4, 3],
  VKOSPI: [2, 3]
};

// Single source of truth for macro safe/risk zone shading and tile status pills
export const MACRO_RISK_ZONES = {
  WTI: {
    name: "WTI 국제유가",
    unit: "USD/bbl",
    safe: [45, 70],
    risk: [85, null],
    safeText: "45 ~ 70",
    riskText: "≥ 85",
    note: "안전 45~70 · 위험 ≥ 85 USD/bbl",
    rationale: "70달러 이하는 원가·물가 안정, 85달러 이상은 한국 수출·물가 부담"
  },
  USDKRW: {
    name: "원/달러 환율",
    unit: "KRW",
    safe: [null, 1250],
    risk: [1400, null],
    safeText: "≤ 1,250",
    riskText: "≥ 1,400",
    note: "안전 ≤ 1,250 · 위험 ≥ 1,400 KRW",
    rationale: "1,250원 이하는 외국인 자금이 들어오기 좋은 구간, 1,400원 이상은 외환 경계·이탈 구간"
  },
  US10Y: {
    name: "미국 10년물 국채금리",
    unit: "%",
    safe: [2.0, 3.8],
    risk: [4.5, null],
    safeText: "2.0 ~ 3.8%",
    riskText: "≥ 4.5%",
    note: "안전 2.0~3.8% · 위험 ≥ 4.5%",
    rationale: "3.8% 이하는 성장주 할인율 완화, 4.5% 이상은 주식 멀티플 압박"
  },
  HY_OAS: {
    name: "하이일드 스프레드",
    unit: "%p",
    safe: [null, 3.5],
    risk: [5.0, null],
    safeText: "≤ 3.5%p",
    riskText: "≥ 5.0%p",
    note: "안전 ≤ 3.5%p · 위험 ≥ 5.0%p",
    rationale: "3.5%p 이하는 신용시장 안정, 5.0%p 이상은 부도·유동성 경색 경고"
  },
  DXY: {
    name: "달러 인덱스",
    unit: "pt",
    safe: [null, 98],
    risk: [105, null],
    safeText: "≤ 98",
    riskText: "≥ 105",
    note: "안전 ≤ 98 · 위험 ≥ 105 pt",
    rationale: "98 이하는 달러 약세·위험자산 우호, 105 이상은 강달러로 신흥국 자금 압박"
  },
  US10Y2Y: {
    name: "장단기 금리차 (10Y-2Y)",
    unit: "%p",
    safe: [0.5, null],
    risk: [null, 0.0],
    safeText: "≥ +0.5%p",
    riskText: "≤ 0.0%p",
    note: "안전 ≥ +0.5%p · 위험 ≤ 0.0%p (역전)",
    rationale: "+0.5%p 이상은 정상 경기 흐름, 0%p 이하 역전은 경기 침체 경고 신호"
  },
  FEDFUNDS: {
    name: "미국 기준금리",
    unit: "%",
    safe: [null, 3.0],
    risk: [4.5, null],
    safeText: "≤ 3.0%",
    riskText: "≥ 4.5%",
    note: "안전 ≤ 3.0% · 위험 ≥ 4.5%",
    rationale: "3.0% 이하는 완화·중립 금리, 4.5% 이상은 고금리 긴축 부담 구간"
  }
};

export function macroRiskZone(key) {
  return MACRO_RISK_ZONES[key] || null;
}

export function classifyMacroRisk(key, value) {
  const z = MACRO_RISK_ZONES[key];
  if (!z || value === null || value === undefined || !Number.isFinite(Number(value))) return "neutral";
  const v = Number(value);
  const inBand = (band) => {
    if (!band) return false;
    const [lo, hi] = band;
    return (lo === null || v >= lo) && (hi === null || v <= hi);
  };
  if (inBand(z.risk)) return "risk";
  if (inBand(z.safe)) return "safe";
  return "neutral";
}

// Consistent 15px stroke-1.75 authored SVG icons (zero emoji)
export const MACRO_ICONS = {
  WTI: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>`,
  USDKRW: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3l4 4-4 4"/><path d="M3 7h18"/><path d="M7 21l-4-4 4-4"/><path d="M21 17H3"/></svg>`,
  US10Y: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21h18"/><path d="M4 10h16"/><path d="M12 3l8 7H4l8-7z"/><path d="M6 10v11M12 10v11M18 10v11"/></svg>`,
  HY_OAS: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2l7 4v6c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-4z"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>`,
  DXY: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v10"/><path d="M14.5 9.5a2.5 2.5 0 0 0-5 0c0 2.5 5 1.5 5 4a2.5 2.5 0 0 1-5 0"/></svg>`,
  US10Y2Y: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8"/><path d="M3 12h18" stroke-dasharray="2 3"/></svg>`
};

export const INDEX_ICONS = {
  SPX: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>`,
  NDX: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
  SOX: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1"/><path d="M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>`,
  SCHD: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.66 3.13 3 7 3s7-1.34 7-3V6"/><path d="M5 12v6c0 1.66 3.13 3 7 3s7-1.34 7-3v-6"/></svg>`,
  KOSPI: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h16"/><path d="M7 20V11"/><path d="M12 20V5"/><path d="M17 20V8"/></svg>`,
  KOSDAQ: `<svg class="tile-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 20h10"/><path d="M12 20v-9"/><path d="M12 11c0-4 3-7 7-7 0 4-3 7-7 7z"/><path d="M12 13c0-3-2.5-5.5-6-5.5 0 3 2.5 5.5 6 5.5z"/></svg>`
};

// Dedicated monoline SVG icons for all 11 GICS sectors + 8 major sub-industry themes
export const SECTOR_ICON_PATHS = {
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

export function sectorIconSvg(ticker, size = 15, cls = "tile-icon") {
  const inner = SECTOR_ICON_PATHS[ticker];
  if (!inner) return "";
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

export const BASELINE_META = {
  median_5y: { label: "5년 중앙값", short: "5Y 중앙", refKey: "median_5y", gapKey: "gap_median_5y_pct", diffKey: "diff_median_5y" },
  median_10y: { label: "10년 중앙값", short: "10Y 중앙", refKey: "median_10y", gapKey: "gap_median_10y_pct", diffKey: "diff_median_10y" },
  ewma_10y: { label: "최근 가중", short: "최근 가중", refKey: "ewma_10y", gapKey: "gap_ewma_10y_pct", diffKey: "diff_ewma_10y" },
  mean_10y: { label: "10년 평균", short: "10Y 평균", refKey: "avg_10y", gapKey: "gap_10y_pct", diffKey: "diff_10y" }
};

export const BASELINE_LABELS = {
  median_5y: { key: "median_5y", short: "5Y 중앙", label: "5년 중앙값" },
  median_10y: { key: "median_10y", short: "10Y 중앙", label: "10년 중앙값" },
  ewma_10y: { key: "ewma_10y", short: "최근 가중", label: "최근 가중" },
  mean_10y: { key: "avg_10y", short: "10Y 평균", label: "10년 평균" }
};

export const MACRO_TEACH = {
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
    plain: "미국 연준(FOMC)이 발표하는 기준금리 목표 상단(2008년 12월 이전 단일 목표금리, 이후 목표 범위 상단)입니다. 시중 금리와 유동성 방향을 정하는 기준입니다.",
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

export const DEFAULT_WATCH_RULES = {
  fgMax: 25,
  vkMin: 28,
  perGapMax: -10,
  pbrGapMax: -10
};

export const VALID_SYMBOLS = new Set(["SPX", "NDX", "SOX", "SCHD", "KOSPI", "KOSDAQ"]);
export const VALID_OVERLAYS = new Set(["sentiment", "CNN_FG", "VKOSPI", "FEDFUNDS", "WTI", "USDKRW", "US10Y", "HY_OAS", "DXY", "US10Y2Y"]);
export const MACRO_STRIP_KEYS = new Set(["WTI", "USDKRW", "US10Y", "HY_OAS", "DXY", "US10Y2Y"]);
export const VALID_RANGES = new Set(["3M", "6M", "1Y", "3Y", "5Y", "10Y", "ALL"]);
export const VALID_TABS = new Set(["overlay", "valuations", "compare", "sectors", "dca", "stocks"]);
export const VALID_BASELINES = new Set(["median_5y", "median_10y", "ewma_10y", "mean_10y"]);
export const VALID_CHART_TYPES = new Set(["line", "scatter", "dot-trend"]);
export const VALID_VAL_METRICS = new Set(["per", "pbr", "yield_gap"]);
export const VALID_VAL_YEARS = new Set(["10", "20"]);
export const VALID_KR_FWD_MODES = new Set(["top_cap", "ex_semi", "semi"]);
export const VALID_FAIR_METRICS = new Set(["per", "pbr"]);

export const FWD_GROWTH_CFG = {
  SPX: { haircut: 0.45, cap: 0.14, note: "S&P 500 기준선 연동 (+12M 이익성장 45% 반영 · 상한 +14%)" },
  NDX: { haircut: 0.45, cap: 0.18, note: "나스닥 100 기준선 연동 (+12M 이익성장 45% 반영 · 상한 +18%)" },
  SOX: { haircut: 0.30, cap: 0.22, note: "반도체 사이클 보수 보정 (+12M 이익성장 30% 반영 · 상한 +22%)" },
  SCHD: { haircut: 0.35, cap: 0.10, note: "미국 배당가치주 기준선 연동 (+12M 이익성장 35% 반영 · 상한 +10%)" },
  KOSDAQ: { haircut: 0.70, cap: 0.15, note: "코스닥 흑자 컨센서스 연동 (+12M 이익성장 70% 반영 · 상한 +15%)" },
  KOSPI_ex_semi: { haircut: 0.50, cap: 0.14, note: "코스피 비반도체 26종목 연동 (+12M 이익성장 50% 반영 · 상한 +14%)" }
};

export const KOSPI_BROKERAGE_BANDS = {
  KOSPI_top_cap: { mults: [6.0, 7.0, 8.5], note: "증권가 코스피 선행 PER 타깃(6.0~8.5배)" },
  KOSPI_semi: { mults: [5.0, 6.0, 7.0], note: "반도체 2강 피크아웃 할인 타깃(5.0~7.0배)" }
};

export const FWD_BENCHMARK_PER = {
  SPX: { ref: 19.5, label: "FactSet 5~10Y 선행 평균 19.5x" },
  NDX: { ref: 23.5, label: "나스닥100 장기 선행 평균 23.5x" },
  SOX: { ref: 18.5, label: "반도체 사이클 선행 평균 18.5x" },
  SCHD: { ref: 15.5, label: "미국 배당가치 선행 평균 15.5x" },
  KOSPI_top_cap: { ref: 7.0, label: "증권가 코스피 선행 중립 7.0x" },
  KOSPI_ex_semi: { ref: 10.0, label: "비반도체 5Y 선행 평균 10.0x" },
  KOSPI_semi: { ref: 6.0, label: "반도체 2강 피크아웃 중립 6.0x" },
  KOSDAQ: { ref: 24.0, label: "코스닥 흑자 선행 평균 24.0x" }
};

export const HISTORICAL_EVENTS = {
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

export const VALID_ZOOMS = new Set(["all", "recent6m", ...Object.keys(HISTORICAL_EVENTS)]);

export const DEFAULT_SELECTED_SYMBOLS = ["SPX", "NDX"];
export const DEFAULT_OVERLAY_KEYS = [];

export const STYLE_LABELS = {
  growth: "성장",
  cyclical: "경기민감",
  defensive: "경기방어"
};
