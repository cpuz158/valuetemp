/* Central client state, URL query sync, valuation target math, and mark selectors */

import { showError } from "../core/api.js";
import { VALID_PALETTES } from "../core/theme.js";
import {
  BASELINE_META,
  DEFAULT_OVERLAY_KEYS,
  DEFAULT_SELECTED_SYMBOLS,
  DEFAULT_WATCH_RULES,
  FWD_BENCHMARK_PER,
  FWD_GROWTH_CFG,
  HISTORICAL_EVENTS,
  KOSPI_BROKERAGE_BANDS,
  VALID_BASELINES,
  VALID_CHART_TYPES,
  VALID_FAIR_METRICS,
  VALID_KR_FWD_MODES,
  VALID_OVERLAYS,
  VALID_RANGES,
  VALID_SYMBOLS,
  VALID_TABS,
  VALID_VAL_METRICS,
  VALID_VAL_YEARS,
  VALID_ZOOMS
} from "../core/constants.js";
import { Marks } from "./marks.js";

// Controller action hooks populated by main.js to avoid circular imports
export const actions = {};

export function safeGetStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch (_e) {
    return null;
  }
}

export function loadWatchRules() {
  try {
    const raw = safeGetStorage("valuetemp_watch_rules");
    if (!raw) return { ...DEFAULT_WATCH_RULES };
    return { ...DEFAULT_WATCH_RULES, ...JSON.parse(raw) };
  } catch (_e) {
    return { ...DEFAULT_WATCH_RULES };
  }
}

export function storedEnum(key, validSet, fallback) {
  const val = safeGetStorage(key);
  return val && validSet.has(val) ? val : fallback;
}

export const state = {
  themePref: safeGetStorage("valuetemp_theme_pref") || "auto",
  theme: "light",
  palette: storedEnum("valuetemp_palette", VALID_PALETTES, "kyoto"),
  priceConvention: safeGetStorage("valuetemp_conv") || "KR",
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
  krwMode: safeGetStorage("valuetemp_krw_mode") === "1",
  showMdd: safeGetStorage("valuetemp_show_mdd") === "1",
  logScale: false,
  showBands: true,
  showFairBand: true,
  invertVkospi: true,
  valMetric: "per", // per | pbr | yield_gap
  valYears: Number(storedEnum("valuetemp_val_years", VALID_VAL_YEARS, "20")), // 10 | 20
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
  dcaSymbol: "NDX",
  dcaRange: "5Y",
  dcaMonthly: 100,
  dcaMult: 2,
  dcaTrigger: "either",
  dcaKrw: true,
  dcaData: null,
  stockTicker: "NVDA",
  stockRange: "5Y",
  stockBenchmarks: [],
  stockShowTarget: true,
  stockKrw: false,
  stockShowMdd: true,
  stockValMetric: "per",
  stockData: null,
  indexExpandedInStocks: false,
  stripsCollapsed: safeGetStorage("valuetemp_strips_collapsed") === "1",
  watchRules: loadWatchRules(),
  watchPanelOpen: false,
  chartMarks: [],
  showMarks: safeGetStorage("valuetemp_show_marks") !== "0",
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
  matrixData: null,
  liveQuotes: null,
  liveAuto: safeGetStorage("valuetemp_live_auto") !== "0",
  liveStatus: "idle",
  liveError: false
};

export function isPreValuationEvent() {
  return state.zoomPreset === "dotcom2000" || state.zoomPreset === "gfc2008";
}

export function isPastFixedEvent() {
  const ev = HISTORICAL_EVENTS[state.zoomPreset];
  return Boolean(ev && ev.end);
}

export function baselineInfo() {
  return BASELINE_META[state.baseline] || BASELINE_META.ewma_10y;
}

export function getBaselineRef(stats) {
  if (!stats) return null;
  const val = stats[baselineInfo().refKey];
  return val !== undefined ? val : null;
}

export function getBaselineGap(stats) {
  if (!stats) return null;
  const val = stats[baselineInfo().gapKey];
  return val !== undefined ? val : null;
}

export function getBaselineDiff(stats) {
  if (!stats) return null;
  const val = stats[baselineInfo().diffKey];
  return val !== undefined ? val : null;
}

export function resolveTrailingPer(item) {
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

export function resolveForwardPer(item) {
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

export function hydrateStateFromUrl() {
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
  const tk = params.get("ticker");
  if (tk && /^[A-Za-z0-9.\-^]{1,12}$/.test(tk.trim())) state.stockTicker = tk.trim().toUpperCase();
  const srange = params.get("srange");
  if (srange && VALID_RANGES.has(srange.toUpperCase())) state.stockRange = srange.toUpperCase();
  const sbench = params.get("sbench");
  if (sbench) {
    if (sbench === "1") {
      state.stockBenchmarks = ["SPX"];
    } else {
      const parsed = sbench
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter((s) => VALID_SYMBOLS.has(s));
      if (parsed.length) state.stockBenchmarks = Array.from(new Set(parsed));
    }
  }
  if (params.get("skrw") === "1") state.stockKrw = true;
  if (params.get("smdd") === "0") state.stockShowMdd = false;
  const svmetric = params.get("svmetric");
  if (svmetric === "per" || svmetric === "pbr") state.stockValMetric = svmetric;

  const dsym = params.get("dsym");
  if (dsym && VALID_SYMBOLS.has(dsym.toUpperCase())) state.dcaSymbol = dsym.toUpperCase();
  const drange = params.get("drange");
  if (drange && (drange === "1Y" || drange === "3Y" || drange === "5Y" || drange === "10Y")) state.dcaRange = drange;
  const dmon = Number(params.get("dmon"));
  if (Number.isFinite(dmon) && dmon >= 10 && dmon <= 100000) state.dcaMonthly = dmon;
  const dmult = Number(params.get("dmult"));
  if (Number.isFinite(dmult) && dmult >= 1 && dmult <= 5) state.dcaMult = dmult;
  const dtrig = params.get("dtrig");
  if (dtrig === "either" || dtrig === "fear" || dtrig === "valuation") state.dcaTrigger = dtrig;
  if (params.get("dkrw") === "0") state.dcaKrw = false;
  else if (params.get("dkrw") === "1") state.dcaKrw = true;
  const metric = params.get("metric");
  if (metric && VALID_VAL_METRICS.has(metric)) {
    state.valMetric = metric;
    if (metric === "per" || metric === "pbr") state.matrixMetric = metric;
  }
  const vy = params.get("vy");
  if (vy && VALID_VAL_YEARS.has(vy)) state.valYears = Number(vy);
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

export function buildStateUrl(includeExplicitDefaults = false) {
  const params = new URLSearchParams();
  params.set("symbols", state.selectedSymbols.join(","));
  const ovStr = state.overlayKeys.length ? state.overlayKeys.join(",") : "none";
  const defOvStr = DEFAULT_OVERLAY_KEYS.length ? DEFAULT_OVERLAY_KEYS.join(",") : "none";
  if (includeExplicitDefaults || ovStr !== defOvStr) params.set("overlay", ovStr);
  if (state.range !== "5Y") params.set("range", state.range);
  if (state.chartTab !== "overlay") params.set("tab", state.chartTab);
  if (state.chartTab === "stocks") {
    if (state.stockTicker) params.set("ticker", state.stockTicker);
    if (state.stockRange !== "5Y") params.set("srange", state.stockRange);
    if (Array.isArray(state.stockBenchmarks) && state.stockBenchmarks.length) {
      params.set("sbench", state.stockBenchmarks.join(","));
    }
    if (state.stockKrw) params.set("skrw", "1");
    if (!state.stockShowMdd) params.set("smdd", "0");
    if (state.stockValMetric !== "per") params.set("svmetric", state.stockValMetric);
  }
  if (state.chartTab === "dca") {
    if (state.dcaSymbol !== "NDX") params.set("dsym", state.dcaSymbol);
    if (state.dcaRange !== "5Y") params.set("drange", state.dcaRange);
    if (state.dcaMonthly !== 100) params.set("dmon", String(state.dcaMonthly));
    if (state.dcaMult !== 2) params.set("dmult", String(state.dcaMult));
    if (state.dcaTrigger !== "either") params.set("dtrig", state.dcaTrigger);
    if (!state.dcaKrw) params.set("dkrw", "0");
  }
  if (state.valMetric !== "per") params.set("metric", state.valMetric);
  if (includeExplicitDefaults || state.valYears !== 20) params.set("vy", String(state.valYears));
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
  else if (includeExplicitDefaults) params.set("krw", "0");
  if (state.showMdd) params.set("mdd", "1");
  else if (includeExplicitDefaults) params.set("mdd", "0");
  if (!state.showFairBand) params.set("fair", "0");
  if (!state.showBands) params.set("bands", "0");
  if (!state.invertVkospi) params.set("invvk", "0");
  const qs = params.toString();
  return qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
}

export function syncUrlFromState() {
  window.history.replaceState(null, "", buildStateUrl(false));
}

export function computeZoomWindow(dates) {
  if (state.zoomPreset === "recent6m" && dates && dates.length) {
    const lastDt = new Date(dates[dates.length - 1]);
    const startDt = new Date(lastDt.getTime() - 183 * 86400 * 1000);
    return { start: startDt.toISOString().slice(0, 10), end: dates[dates.length - 1] };
  }
  return null;
}

export function primarySymbol() {
  return state.selectedSymbols[0] || "SPX";
}

export function computeJustifiedPbr(idx) {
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

export function computeForwardTarget(idx, px, refPer, ttmPer, fwd) {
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

export function lookupLatestFx() {
  if (state.overlayData && state.overlayData.fx_latest > 0) return Number(state.overlayData.fx_latest);
  if (state.overlayData && state.overlayData.fx_end > 0) return Number(state.overlayData.fx_end);
  if (state.overview && Array.isArray(state.overview.macro)) {
    const fx = state.overview.macro.find((m) => m.key === "USDKRW");
    if (fx && fx.latest_value > 0) return Number(fx.latest_value);
  }
  return null;
}

export function computeBuyAverageCost(symbol, asKrw = false, fxLatestOverride = null, overlayData = null) {
  return Marks.computeAverageCost(state.chartMarks, symbol, {
    asKrw,
    latestFx: fxLatestOverride || lookupLatestFx(),
    latestClose: lookupLatestClose(symbol),
    overlayData
  });
}

export function loadChartMarks() {
  return Marks.loadAll();
}

export function saveChartMarks() {
  try {
    localStorage.setItem(Marks.STORAGE_KEY, JSON.stringify(state.chartMarks));
  } catch (_err) {
    showError("브라우저 저장소(localStorage)에 타점 메모를 저장하지 못했습니다.");
  }
}

export function getMarksForActiveView() {
  const activeSet = new Set(state.selectedSymbols || []);
  return state.chartMarks
    .filter((m) => activeSet.has(m.symbol))
    .sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : (b.updatedAt || "").localeCompare(a.updatedAt || "")));
}

export function lookupLatestClose(symbol) {
  if (!state.overview || !Array.isArray(state.overview.indices)) return null;
  const found = state.overview.indices.find((i) => i.symbol === symbol);
  return found && found.latest_close !== null && found.latest_close !== undefined ? Number(found.latest_close) : null;
}

export function lookupPriceInOverlay(symbol, date) {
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
