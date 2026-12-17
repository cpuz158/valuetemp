/* ValueTemp SPA entrypoint — wires state, feature views, toolbar, and DOM events */

import { Charts } from "./charts/index.js";
import { apiGet, showError, snapshotCache } from "./core/api.js";
import {
  DEFAULT_SELECTED_SYMBOLS,
  DEFAULT_WATCH_RULES,
  HISTORICAL_EVENTS
} from "./core/constants.js";
import { computeAutoTheme } from "./core/theme.js";
import { Dca } from "./features/dca_view.js";
import { Export } from "./features/export.js";
import {
  applyLiveToOverlayData,
  refreshActiveStockLive,
  refreshLiveQuotes,
  renderLiveStatusBadge,
  startLivePolling
} from "./features/live.js";
import {
  hideMacroPopover,
  loadSyncHistory,
  showChangelogModal,
  showCriteriaModal,
  showFairGuidePopover,
  showIndexPopover,
  showMacroPopover,
  triggerManualSync
} from "./features/modals.js";
import {
  closeMarkModal,
  deleteChartMark,
  dropQuickTargetMark,
  exportMarksJson,
  fetchAndAttachMarkSnapshot,
  flashMarkClickHint,
  getModalMarkType,
  importMarksJsonFile,
  openMarkModal,
  refreshModalSnapshot,
  renderMarksPanel,
  renderOverlaySection,
  setModalMarkType
} from "./features/overlay_view.js";
import { renderSectorSection } from "./features/sector_view.js";
import {
  bindStockAutocomplete,
  closeQuickStockModal,
  loadActiveStock,
  openQuickStockModal,
  renderRecentStockChips,
  renderStockBenchBar,
  renderStockSection,
  selectAndLoadStock
} from "./features/stocks_view.js";
import {
  applyTheme,
  renderDailyBrief,
  renderIndexGrid,
  renderMacroStrip,
  renderSentimentStrip,
  renderSyncStatus,
  syncWatchInputs,
  updateIndexCollapseBar
} from "./features/summary.js";
import { renderCompareSection, renderValuationSection } from "./features/valuation_view.js";
import { Marks } from "./state/marks.js";
import {
  actions,
  baselineInfo,
  buildStateUrl,
  hydrateStateFromUrl,
  isPreValuationEvent,
  loadChartMarks,
  lookupPriceInOverlay,
  primarySymbol,
  saveChartMarks,
  state,
  syncUrlFromState
} from "./state/store.js";

function renderToolbarState() {
  const bInfo = baselineInfo();

  const baseSel = document.getElementById("baseline-select");
  if (baseSel) baseSel.value = state.baseline;
  const krFwdSel = document.getElementById("kr-fwd-select");
  if (krFwdSel) krFwdSel.value = state.krFwdMode;
  document.querySelectorAll("[data-baseline]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.baseline === state.baseline));
  });
  document.querySelectorAll("[data-kr-fwd]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.krFwd === state.krFwdMode));
  });
  document.querySelectorAll("[data-chart-type]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.chartType === state.chartType));
  });

  const stripsBody = document.getElementById("market-strips-body");
  const stripsBtn = document.getElementById("toggle-strips-btn");
  if (stripsBody) stripsBody.classList.toggle("hidden", state.stripsCollapsed);
  if (stripsBtn) {
    stripsBtn.setAttribute("aria-expanded", String(!state.stripsCollapsed));
    stripsBtn.textContent = state.stripsCollapsed ? "심리·매크로 펼치기 ▾" : "심리·매크로 접기 ▴";
  }

  document.querySelectorAll("[data-chart-tab]").forEach((btn) => {
    btn.setAttribute("aria-selected", String(btn.dataset.chartTab === state.chartTab));
  });
  document.getElementById("pane-overlay").classList.toggle("hidden", state.chartTab !== "overlay");
  document.getElementById("pane-valuations").classList.toggle("hidden", state.chartTab !== "valuations");
  document.getElementById("pane-compare").classList.toggle("hidden", state.chartTab !== "compare");
  const paneSec = document.getElementById("pane-sectors");
  if (paneSec) paneSec.classList.toggle("hidden", state.chartTab !== "sectors");
  const paneDca = document.getElementById("pane-dca");
  if (paneDca) paneDca.classList.toggle("hidden", state.chartTab !== "dca");
  const paneStocks = document.getElementById("pane-stocks");
  if (paneStocks) paneStocks.classList.toggle("hidden", state.chartTab !== "stocks");

  document.getElementById("controls-overlay").classList.toggle("hidden", state.chartTab !== "overlay");
  document.getElementById("controls-valuations").classList.toggle("hidden", state.chartTab !== "valuations");
  document.getElementById("controls-compare").classList.toggle("hidden", state.chartTab !== "compare");
  const ctrlSec = document.getElementById("controls-sectors");
  if (ctrlSec) ctrlSec.classList.toggle("hidden", state.chartTab !== "sectors");
  const ctrlDca = document.getElementById("controls-dca");
  if (ctrlDca) ctrlDca.classList.toggle("hidden", state.chartTab !== "dca");
  const ctrlStocks = document.getElementById("controls-stocks");
  if (ctrlStocks) ctrlStocks.classList.toggle("hidden", state.chartTab !== "stocks");

  document.querySelectorAll("[data-stock-range]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.stockRange === state.stockRange));
  });
  renderStockBenchBar();
  updateIndexCollapseBar();

  const dcaSymEl = document.getElementById("dca-symbol-select");
  if (dcaSymEl) dcaSymEl.value = state.dcaSymbol;
  const dcaMonthlyInp = document.getElementById("dca-monthly-input");
  if (dcaMonthlyInp && document.activeElement !== dcaMonthlyInp) {
    dcaMonthlyInp.value = String(state.dcaMonthly);
  }
  document.querySelectorAll("[data-dca-range]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.dcaRange === state.dcaRange));
  });
  document.querySelectorAll("[data-dca-mult]").forEach((b) => {
    b.setAttribute("aria-pressed", String(Number(b.dataset.dcaMult) === Number(state.dcaMult)));
  });
  document.querySelectorAll("[data-dca-trigger]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.dcaTrigger === state.dcaTrigger));
  });
  const dcaKrwBtn = document.getElementById("dca-krw-toggle");
  if (dcaKrwBtn) {
    const isDcaUs = state.dcaSymbol !== "KOSPI" && state.dcaSymbol !== "KOSDAQ";
    dcaKrwBtn.classList.toggle("hidden", !isDcaUs);
    dcaKrwBtn.setAttribute("aria-pressed", String(state.dcaKrw && isDcaUs));
  }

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
        ? "섹터 보는 중 · 지수 클릭 시 차트 복귀"
        : state.chartTab === "stocks"
          ? "개별주 보는 중 · 지수 클릭 시 차트 복귀"
          : `${state.selectedSymbols.length}개 선택`;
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
  if (fedBtn) {
    const fedActive = (state.chartTab === "overlay" || state.chartTab === "stocks") && state.overlayKeys.includes("FEDFUNDS");
    fedBtn.setAttribute("aria-pressed", String(fedActive));
  }
  const logBtn = document.getElementById("toggle-log");
  if (logBtn) logBtn.setAttribute("aria-pressed", String(state.logScale));
  const optsDot = document.getElementById("chart-opts-badge");
  if (optsDot) {
    const hasCustomOpts = state.chartType !== "line" || state.logScale || !state.showBands;
    optsDot.classList.toggle("hidden", !hasCustomOpts);
  }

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
  document.querySelectorAll("[data-val-years]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(Number(btn.dataset.valYears) === state.valYears));
  });
  const valTabBtn = document.getElementById("tab-valuations");
  if (valTabBtn) valTabBtn.textContent = `${state.valYears}년 밸류`;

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
      if (state.liveQuotes) applyLiveToOverlayData(data, state.liveQuotes);
      state.overlayData = data;
      renderOverlaySection();
    } else if (state.chartTab === "valuations") {
      const list = await Promise.all(syms.map((s) => apiGet(`/api/indices/${s}/valuations?years=${state.valYears}`)));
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
    } else if (state.chartTab === "dca") {
      const dcaCur = state.dcaKrw ? "KRW" : "NATIVE";
      const dData = await apiGet(
        `/api/dca/simulate?symbol=${encodeURIComponent(state.dcaSymbol)}&range=${encodeURIComponent(state.dcaRange)}&monthly_amount=${encodeURIComponent(state.dcaMonthly)}&boost_mult=${encodeURIComponent(state.dcaMult)}&trigger=${encodeURIComponent(state.dcaTrigger)}&currency=${dcaCur}&baseline=${encodeURIComponent(state.baseline)}`
      );
      if (reqId !== activeTabReqSeq) return;
      state.dcaData = dData;
      if (Dca) Dca.render(dData);
      syncUrlFromState();
    } else if (state.chartTab === "stocks") {
      await loadActiveStock(() => reqId === activeTabReqSeq);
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

function applyLiveRefreshToUi() {
  renderDailyBrief();
  renderMacroStrip();
  renderIndexGrid();
  if (state.chartTab === "overlay" && state.overlayData) {
    renderOverlaySection({ preserveZoom: true });
  }
}

async function runLiveOverlayTick(force = false) {
  await refreshLiveQuotes({
    force,
    onApplied: () => applyLiveRefreshToUi()
  });
  if (state.chartTab === "stocks" && state.stockData) {
    await refreshActiveStockLive({
      force,
      onApplied: () => {
        if (state.chartTab === "stocks" && state.stockData) renderStockSection({ preserveZoom: true });
      }
    });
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
    renderLiveStatusBadge();
    await loadAndRenderActiveTab();
    // Non-blocking 30s live quote overlay (SQLite renders first; live intraday quotes patch on top)
    runLiveOverlayTick(false);
    startLivePolling(() => runLiveOverlayTick(false));
    // Silently reveal Admin-only controls (pipeline link & manual sync) when a valid HttpOnly admin session exists
    fetch("/api/admin/me", { credentials: "same-origin" })
      .then((r) => {
        const isAdmin = Boolean(r.ok);
        const link = document.getElementById("admin-nav-link");
        if (link) link.classList.toggle("hidden", !isAdmin);
        const syncBtn = document.getElementById("sync-now-btn");
        if (syncBtn) syncBtn.classList.toggle("hidden", !isAdmin);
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
  else if (state.chartTab === "dca") {
    if (state.dcaData && Dca) Dca.render(state.dcaData);
  } else if (state.chartTab === "stocks") {
    if (state.stockData) renderStockSection();
  } else renderCompareSection();
}

async function toggleSymbol(sym) {
  // When browsing Sectors or Stocks, clicking a top equity index card jumps cleanly to Tab 1 focusing it
  if (state.chartTab === "sectors" || state.chartTab === "stocks") {
    state.selectedSymbols = [sym];
    state.chartTab = "overlay";
    state.indexExpandedInStocks = false;
    renderSentimentStrip();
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
  const brandReloadLink = document.getElementById("brand-reload-link");
  if (brandReloadLink) {
    brandReloadLink.addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      window.location.reload();
    });
  }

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

  // IDE Color Theme, Display Settings, Tools & Chart Options Popovers
  const palBtn = document.getElementById("palette-menu-btn");
  const palPop = document.getElementById("palette-menu-popover");
  const toolsBtn = document.getElementById("tools-menu-btn");
  const toolsPop = document.getElementById("tools-menu-popover");
  const chartOptsBtn = document.getElementById("chart-opts-btn");
  const chartOptsPop = document.getElementById("chart-opts-popover");
  const closePaletteMenu = () => {
    if (palPop) palPop.classList.add("hidden");
    if (palBtn) palBtn.setAttribute("aria-expanded", "false");
  };
  const closeToolsMenu = () => {
    if (toolsPop) toolsPop.classList.add("hidden");
    if (toolsBtn) toolsBtn.setAttribute("aria-expanded", "false");
  };
  const closeChartOptsMenu = () => {
    if (chartOptsPop) chartOptsPop.classList.add("hidden");
    if (chartOptsBtn) chartOptsBtn.setAttribute("aria-expanded", "false");
  };
  if (palBtn && palPop) {
    palBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeToolsMenu();
      closeChartOptsMenu();
      const willOpen = palPop.classList.contains("hidden");
      palPop.classList.toggle("hidden", !willOpen);
      palBtn.setAttribute("aria-expanded", String(willOpen));
    });
    palPop.addEventListener("click", (e) => {
      const opt = e.target.closest("[data-palette-id]");
      if (!opt) return;
      e.stopPropagation();
      state.palette = opt.dataset.paletteId;
      closePaletteMenu();
      rerenderThemeSensitive();
    });
    document.addEventListener("click", (e) => {
      if (!palPop.classList.contains("hidden") && !palPop.contains(e.target) && !palBtn.contains(e.target)) {
        closePaletteMenu();
      }
    });
  }
  if (chartOptsBtn && chartOptsPop) {
    chartOptsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeToolsMenu();
      closePaletteMenu();
      const willOpen = chartOptsPop.classList.contains("hidden");
      chartOptsPop.classList.toggle("hidden", !willOpen);
      chartOptsBtn.setAttribute("aria-expanded", String(willOpen));
    });
    document.addEventListener("click", (e) => {
      if (!chartOptsPop.classList.contains("hidden") && !chartOptsPop.contains(e.target) && !chartOptsBtn.contains(e.target)) {
        closeChartOptsMenu();
      }
    });
  }

  const toggleStripsBtn = document.getElementById("toggle-strips-btn");
  if (toggleStripsBtn) {
    toggleStripsBtn.addEventListener("click", () => {
      state.stripsCollapsed = !state.stripsCollapsed;
      try { localStorage.setItem("valuetemp_strips_collapsed", state.stripsCollapsed ? "1" : "0"); } catch (_e) {}
      renderToolbarState();
    });
  }

  const fedToggleBtn = document.getElementById("toggle-fedfunds");
  if (fedToggleBtn) {
    fedToggleBtn.addEventListener("click", async () => {
      await toggleOverlayKey("FEDFUNDS");
    });
  }

  document.getElementById("conv-kr-btn").addEventListener("click", () => {
    state.priceConvention = "KR";
    try { localStorage.setItem("valuetemp_conv", "KR"); } catch (_e) {}
    applyTheme();
    renderMacroStrip();
    renderIndexGrid();
    if (state.chartTab === "stocks" && state.stockData) renderStockSection();
  });

  document.getElementById("conv-us-btn").addEventListener("click", () => {
    state.priceConvention = "US";
    try { localStorage.setItem("valuetemp_conv", "US"); } catch (_e) {}
    applyTheme();
    renderMacroStrip();
    renderIndexGrid();
    if (state.chartTab === "stocks" && state.stockData) renderStockSection();
  });

  // Baseline selector (inline select + legacy button compatibility)
  const applyBaselineChange = async (nextBase) => {
    state.baseline = nextBase;
    try { localStorage.setItem("valuetemp_baseline_v2", state.baseline); } catch (_e) {}
    syncWatchInputs();
    renderDailyBrief();
    renderSentimentStrip();
    renderIndexGrid();
    renderToolbarState();
    if (state.chartTab === "valuations") {
      renderValuationSection();
    } else if (state.chartTab === "compare" || state.chartTab === "dca") {
      await loadAndRenderActiveTab();
    } else if (state.chartTab === "overlay") {
      renderOverlaySection();
    }
  };
  const baseSelEl = document.getElementById("baseline-select");
  if (baseSelEl) {
    baseSelEl.addEventListener("change", () => applyBaselineChange(baseSelEl.value));
  }
  document.querySelectorAll("[data-baseline]").forEach((btn) => {
    btn.addEventListener("click", () => applyBaselineChange(btn.dataset.baseline));
  });

  // KR Forward PER mode selector (top_cap | ex_semi | semi)
  const applyKrFwdChange = (nextMode) => {
    state.krFwdMode = nextMode;
    try { localStorage.setItem("valuetemp_kr_fwd", state.krFwdMode); } catch (_e) {}
    renderIndexGrid();
    renderToolbarState();
    if (state.chartTab === "valuations") renderValuationSection();
    else if (state.chartTab === "compare") renderCompareSection();
    else if (state.chartTab === "overlay") renderOverlaySection();
  };
  const krFwdSelEl = document.getElementById("kr-fwd-select");
  if (krFwdSelEl) {
    krFwdSelEl.addEventListener("change", () => applyKrFwdChange(krFwdSelEl.value));
  }
  document.querySelectorAll("[data-kr-fwd]").forEach((btn) => {
    btn.addEventListener("click", () => applyKrFwdChange(btn.dataset.krFwd));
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
      closeToolsMenu();
      closePaletteMenu();
      showFairGuidePopover(fairGuideBtn);
    });
  }

  const criteriaBtn = document.getElementById("criteria-btn");
  if (criteriaBtn) {
    criteriaBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeToolsMenu();
      closePaletteMenu();
      showCriteriaModal(criteriaBtn);
    });
  }

  const changelogBtn = document.getElementById("changelog-btn");
  if (changelogBtn) {
    changelogBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeToolsMenu();
      closePaletteMenu();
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
    const origLabel = btn.dataset.origLabel || btn.textContent;
    btn.dataset.origLabel = origLabel;
    try {
      await navigator.clipboard.writeText(shareUrl);
      btn.textContent = "복사됨";
    } catch (_e) {
      btn.textContent = "주소 반영됨";
    }
    setTimeout(() => {
      btn.textContent = origLabel;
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

  const liveStatusBtn = document.getElementById("live-status-btn");
  if (liveStatusBtn) {
    liveStatusBtn.addEventListener("click", async () => {
      liveStatusBtn.disabled = true;
      try {
        await runLiveOverlayTick(true);
      } finally {
        liveStatusBtn.disabled = false;
      }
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
    if (state.chartTab !== "stocks") state.chartTab = "overlay";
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
    const path = typeof e.composedPath === "function" ? e.composedPath() : [];
    const insidePop = Boolean(pop && (pop.contains(e.target) || path.includes(pop)));
    if (
      pop &&
      !insidePop &&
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
      if (state.chartTab === "stocks") state.indexExpandedInStocks = false;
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

  const ovSelEl = document.getElementById("overlay-select");
  if (ovSelEl) {
    ovSelEl.addEventListener("change", async (e) => {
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
  }

  // Tools dropdown menu (consolidated utility controls)
  if (toolsBtn && toolsPop) {
    toolsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closePaletteMenu();
      closeChartOptsMenu();
      const willOpen = toolsPop.classList.contains("hidden");
      toolsPop.classList.toggle("hidden", !willOpen);
      toolsBtn.setAttribute("aria-expanded", String(willOpen));
    });
    toolsPop.addEventListener("click", () => closeToolsMenu());
    document.addEventListener("click", (e) => {
      if (!toolsPop.classList.contains("hidden") && !e.target.closest(".tools-menu-wrap")) {
        closeToolsMenu();
      }
    });
  }

  // High-DPI chart screenshot export (Clipboard copy & PNG file download)
  const flashBtnLabel = (btn, msg) => {
    const sp = btn.querySelector("span");
    const orig = sp ? sp.textContent : btn.textContent;
    if (sp) sp.textContent = msg;
    else btn.textContent = msg;
    setTimeout(() => {
      if (sp) sp.textContent = orig;
      else btn.textContent = orig;
    }, 1800);
  };
  const captureCopyBtn = document.getElementById("capture-copy-btn");
  if (captureCopyBtn && Export) {
    captureCopyBtn.addEventListener("click", async () => {
      try {
        const res = await Export.copyToClipboard(state.chartTab);
        flashBtnLabel(captureCopyBtn, res.mode === "clipboard" ? "복사됨" : "PNG 저장됨");
      } catch (err) {
        showError(`차트 복사 실패: ${err.message}`);
      }
    });
  }
  const capturePngBtn = document.getElementById("capture-png-btn");
  if (capturePngBtn && Export) {
    capturePngBtn.addEventListener("click", async () => {
      try {
        await Export.savePng(state.chartTab);
        flashBtnLabel(capturePngBtn, "저장됨");
      } catch (err) {
        showError(`PNG 저장 실패: ${err.message}`);
      }
    });
  }

  // DCA Simulator controls
  const dcaSymSel = document.getElementById("dca-symbol-select");
  if (dcaSymSel) {
    dcaSymSel.addEventListener("change", async () => {
      state.dcaSymbol = dcaSymSel.value;
      renderToolbarState();
      await loadAndRenderActiveTab();
    });
  }
  document.querySelectorAll("[data-dca-range]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.dcaRange = btn.dataset.dcaRange;
      renderToolbarState();
      await loadAndRenderActiveTab();
    });
  });
  document.querySelectorAll("[data-dca-mult]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.dcaMult = Number(btn.dataset.dcaMult) || 2;
      renderToolbarState();
      await loadAndRenderActiveTab();
    });
  });
  document.querySelectorAll("[data-dca-trigger]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.dcaTrigger = btn.dataset.dcaTrigger;
      renderToolbarState();
      await loadAndRenderActiveTab();
    });
  });
  const dcaMonthlyEl = document.getElementById("dca-monthly-input");
  if (dcaMonthlyEl) {
    let dcaTimer = null;
    dcaMonthlyEl.addEventListener("input", () => {
      clearTimeout(dcaTimer);
      dcaTimer = setTimeout(async () => {
        const v = Number(dcaMonthlyEl.value);
        if (Number.isFinite(v) && v >= 10 && v <= 100000) {
          state.dcaMonthly = v;
          await loadAndRenderActiveTab();
        }
      }, 280);
    });
  }
  const dcaKrwBtn = document.getElementById("dca-krw-toggle");
  if (dcaKrwBtn) {
    dcaKrwBtn.addEventListener("click", async () => {
      state.dcaKrw = !state.dcaKrw;
      renderToolbarState();
      await loadAndRenderActiveTab();
    });
  }

  document.querySelectorAll("[data-range]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.range = btn.dataset.range;
      state.zoomPreset = "all";
      renderToolbarState();
      await loadAndRenderActiveTab();
    });
  });

  document.querySelectorAll("[data-val-years]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const yrs = Number(btn.dataset.valYears);
      if (yrs !== 10 && yrs !== 20) return;
      state.valYears = yrs;
      try { localStorage.setItem("valuetemp_val_years", String(yrs)); } catch (_e) {}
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
      if (chartOptsPop && !chartOptsPop.classList.contains("hidden")) {
        closeChartOptsMenu();
        return;
      }
      if (toolsPop && !toolsPop.classList.contains("hidden")) {
        closeToolsMenu();
        return;
      }
      if (palPop && !palPop.classList.contains("hidden")) {
        closePaletteMenu();
        return;
      }
      const quickModal = document.getElementById("quick-stock-modal");
      if (quickModal && !quickModal.classList.contains("hidden")) {
        closeQuickStockModal();
        return;
      }
      const markModal = document.getElementById("mark-modal");
      if (markModal && !markModal.classList.contains("hidden")) {
        closeMarkModal();
        return;
      }
      if (state.watchPanelOpen) {
        state.watchPanelOpen = false;
        const wp = document.getElementById("watch-rules-panel");
        if (wp) wp.classList.add("hidden");
        const wb = document.getElementById("watch-rules-btn");
        if (wb) wb.setAttribute("aria-expanded", "false");
        return;
      }
      if (state.syncDrawerOpen) {
        state.syncDrawerOpen = false;
        const sd = document.getElementById("sync-drawer");
        if (sd) sd.classList.add("hidden");
        const sb = document.getElementById("sync-status-btn");
        if (sb) sb.setAttribute("aria-expanded", "false");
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
    if (e.key === "/") {
      e.preventDefault();
      openQuickStockModal();
      return;
    }
    if (e.key === "d" || e.key === "D") {
      state.themePref = state.theme === "light" ? "dark" : "light";
      rerenderThemeSensitive();
    }
  });

  // Individual Stock Real-Time Search & 6-Index Collapse Bar Bindings (v1.18)
  const quickSearchBtn = document.getElementById("quick-stock-search-btn");
  if (quickSearchBtn) quickSearchBtn.addEventListener("click", openQuickStockModal);
  const quickCloseBtn = document.getElementById("quick-stock-close");
  if (quickCloseBtn) quickCloseBtn.addEventListener("click", closeQuickStockModal);
  const quickBackdrop = document.getElementById("quick-stock-backdrop");
  if (quickBackdrop) quickBackdrop.addEventListener("click", closeQuickStockModal);

  bindStockAutocomplete(
    document.getElementById("quick-stock-input"),
    document.getElementById("quick-stock-ac"),
    (sym) => {
      closeQuickStockModal();
      selectAndLoadStock(sym);
    }
  );
  bindStockAutocomplete(
    document.getElementById("stock-search-input"),
    document.getElementById("stock-search-ac"),
    (sym) => selectAndLoadStock(sym)
  );

  const stockRecentWrap = document.getElementById("stock-recent-chips");
  if (stockRecentWrap) {
    stockRecentWrap.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-stock-pick]");
      if (chip) selectAndLoadStock(chip.dataset.stockPick);
    });
  }
  renderRecentStockChips();

  const indexExpandBtn = document.getElementById("index-expand-btn");
  if (indexExpandBtn) {
    indexExpandBtn.addEventListener("click", () => {
      state.indexExpandedInStocks = true;
      updateIndexCollapseBar();
    });
  }

  document.querySelectorAll("[data-stock-range]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.stockRange = btn.dataset.stockRange;
      renderToolbarState();
      await loadAndRenderActiveTab();
    });
  });

  document.querySelectorAll("[data-stock-bench]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sym = btn.dataset.stockBench;
      const cur = state.stockBenchmarks || [];
      if (cur.includes(sym)) {
        state.stockBenchmarks = cur.filter((s) => s !== sym);
      } else {
        state.stockBenchmarks = [...cur, sym];
      }
      renderStockBenchBar();
      await loadAndRenderActiveTab();
    });
  });

  const stockBenchClear = document.getElementById("stock-bench-clear");
  if (stockBenchClear) {
    stockBenchClear.addEventListener("click", async () => {
      if (!state.stockBenchmarks || !state.stockBenchmarks.length) return;
      state.stockBenchmarks = [];
      renderStockBenchBar();
      await loadAndRenderActiveTab();
    });
  }

  const stockTargetBtn = document.getElementById("stock-target-toggle");
  if (stockTargetBtn) {
    stockTargetBtn.addEventListener("click", () => {
      state.stockShowTarget = !state.stockShowTarget;
      renderStockSection();
    });
  }

  const stockKrwBtn = document.getElementById("stock-krw-toggle");
  if (stockKrwBtn) {
    stockKrwBtn.addEventListener("click", async () => {
      state.stockKrw = !state.stockKrw;
      await loadAndRenderActiveTab();
    });
  }

  const stockMddBtn = document.getElementById("stock-mdd-toggle");
  if (stockMddBtn) {
    stockMddBtn.addEventListener("click", () => {
      state.stockShowMdd = !state.stockShowMdd;
      renderStockSection();
    });
  }

  document.querySelectorAll("[data-stock-vmetric]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.stockValMetric = btn.dataset.stockVmetric;
      renderStockSection();
    });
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
      try { localStorage.removeItem(Marks.STORAGE_KEY); } catch (_e) {}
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
        if (Marks.VALID_SYMS.has(sym)) {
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
      const normalized = Marks.normalizeItem(rawEntry);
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
    if (!document.hidden) {
      if (state.themePref === "auto") {
        const next = computeAutoTheme().resolved;
        if (next !== state.theme) rerenderThemeSensitive();
      }
      if (state.liveAuto && state.overview) {
        runLiveOverlayTick(false);
      }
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
        else if (state.chartTab === "dca") {
          if (state.dcaData && Dca) Dca.render(state.dcaData);
        } else if (state.chartTab === "stocks") {
          if (state.stockData) renderStockSection();
        } else renderCompareSection();
      } else {
        Charts.resizeAll();
      }
    }, 150);
  });
}

Object.assign(actions, {
  renderToolbarState,
  loadAndRenderActiveTab,
  rerenderThemeSensitive,
  toggleSymbol,
  bootstrap
});

function initApp() {
  state.chartMarks = loadChartMarks();
  hydrateStateFromUrl();
  applyTheme();
  bindEvents();
  renderMarksPanel();
  bootstrap();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initApp);
} else {
  initApp();
}
