/* Individual stock real-time search view, recent chips, and quick-search modal */

import { Charts } from "../charts/index.js";
import { apiGet, showError } from "../core/api.js";
import { esc, fmtSigned } from "../core/format.js";
import { actions, state, syncUrlFromState } from "../state/store.js";
import { refreshActiveStockLive } from "./live.js";

const RECENT_STOCKS_KEY = "valuetemp_recent_stocks_v1";
const DEFAULT_RECENT_STOCKS = [
  { ticker: "NVDA", name: "NVIDIA", market: "US" },
  { ticker: "AAPL", name: "Apple", market: "US" },
  { ticker: "005930", name: "삼성전자", market: "KR" },
  { ticker: "000660", name: "SK하이닉스", market: "KR" },
  { ticker: "TSLA", name: "Tesla", market: "US" }
];

export function loadRecentStocks() {
  try {
    const raw = localStorage.getItem(RECENT_STOCKS_KEY);
    if (!raw) return [...DEFAULT_RECENT_STOCKS];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || !arr.length) return [...DEFAULT_RECENT_STOCKS];
    return arr.filter((x) => x && x.ticker && x.name).slice(0, 12);
  } catch (_e) {
    return [...DEFAULT_RECENT_STOCKS];
  }
}

export function pushRecentStock(ticker, name, market) {
  const cleanTicker = String(ticker || "").trim().toUpperCase();
  if (!cleanTicker) return;
  const list = loadRecentStocks().filter((x) => x.ticker !== cleanTicker);
  list.unshift({ ticker: cleanTicker, name: String(name || cleanTicker), market: market || "US" });
  try {
    localStorage.setItem(RECENT_STOCKS_KEY, JSON.stringify(list.slice(0, 12)));
  } catch (_e) {}
}

function fmtPrice(val, currency) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return "—";
  const n = Number(val);
  if (currency === "KRW") return `${Math.round(n).toLocaleString("en-US")}원`;
  if (currency === "JPY") return `¥${Math.round(n).toLocaleString("en-US")}`;
  if (currency === "EUR") return `€${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (currency === "GBP") return `£${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (currency === "GBp" || currency === "GBX") return `${n.toLocaleString("en-US", { maximumFractionDigits: 1 })}p`;
  if (currency === "HKD") return `HK$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (currency && currency !== "USD") return `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function setStockInlineError(msg) {
  const pane = document.getElementById("pane-stocks");
  if (!pane) return;
  let box = document.getElementById("stock-inline-error");
  if (!msg) {
    if (box) box.remove();
    return;
  }
  if (!box) {
    box = document.createElement("div");
    box.id = "stock-inline-error";
    box.className = "stock-inline-error";
    box.setAttribute("role", "alert");
    const hero = document.getElementById("stock-hero");
    if (hero && hero.parentNode) hero.parentNode.insertBefore(box, hero);
    else pane.prepend(box);
  }
  box.innerHTML = `<strong>종목 조회 실패</strong> · ${esc(msg)} <span style="color:var(--text-muted)">(예: NVDA, AAPL, MSFT, 005930, 000660)</span>`;
}

export function renderRecentStockChips() {
  const wrap = document.getElementById("stock-recent-chips");
  if (!wrap) return;
  const list = loadRecentStocks();
  wrap.innerHTML =
    `<span class="stock-recent-label">최근·빠른 검색</span>` +
    list
      .map(
        (item) => `
          <button type="button" class="recent-chip${item.ticker === state.stockTicker ? " is-active" : ""}" data-stock-pick="${esc(item.ticker)}">
            ${esc(item.ticker)} · ${esc(item.name)}
          </button>
        `
      )
      .join("");
}

export function renderStockBenchBar() {
  const bar = document.getElementById("stock-bench-bar");
  if (!bar) return;
  const activeSet = new Set(state.stockBenchmarks || []);
  const itemsBySym = new Map();
  if (state.stockData && state.stockData.benchmarks && Array.isArray(state.stockData.benchmarks.items)) {
    state.stockData.benchmarks.items.forEach((it) => itemsBySym.set(it.symbol, it));
  }
  bar.querySelectorAll("[data-stock-bench]").forEach((btn) => {
    const sym = btn.dataset.stockBench;
    const isActive = activeSet.has(sym);
    const col = Charts.symbolColor ? Charts.symbolColor(sym) : "";
    btn.style.setProperty("--bench-color", col);
    btn.setAttribute("aria-pressed", String(isActive));
    const alphaEl = btn.querySelector(".bench-alpha");
    if (alphaEl) {
      const info = isActive ? itemsBySym.get(sym) : null;
      if (info && info.alpha_pp !== null && info.alpha_pp !== undefined) {
        alphaEl.textContent = `${info.alpha_pp >= 0 ? "+" : ""}${info.alpha_pp.toFixed(1)}%p`;
        alphaEl.className = `bench-alpha tabular ${info.alpha_pp >= 0 ? "delta-cheap" : "delta-expensive"}`;
      } else {
        alphaEl.textContent = "";
        alphaEl.className = "bench-alpha tabular";
      }
    }
  });
  const clearBtn = document.getElementById("stock-bench-clear");
  if (clearBtn) clearBtn.classList.toggle("hidden", activeSet.size === 0);
}

export function renderStockSection(renderOpts = {}) {
  const data = state.stockData;
  const heroEl = document.getElementById("stock-hero");
  const titleEl = document.getElementById("stock-chart-title");
  const subEl = document.getElementById("stock-chart-sub");
  const cacheEl = document.getElementById("stock-cache-pill");
  const mddWrap = document.getElementById("stock-mdd-wrap");
  const mddText = document.getElementById("stock-mdd-text");
  const finTbody = document.getElementById("stock-fin-tbody");
  const krwBtn = document.getElementById("stock-krw-toggle");
  const targetBtn = document.getElementById("stock-target-toggle");
  const mddBtn = document.getElementById("stock-mdd-toggle");

  renderRecentStockChips();
  renderStockBenchBar();

  if (!data || !heroEl) return;

  const US_BENCHES = new Set(["SPX", "NDX", "SOX", "SCHD"]);
  const activeBenches = state.stockBenchmarks || [];
  const hasBench = activeBenches.length > 0;
  const isUs = data.native_currency === "USD";
  const hasUsBench = activeBenches.some((b) => US_BENCHES.has(b));
  const canUseKrw = isUs || hasUsBench;
  const useKrw = data.currency_mode === "KRW" && isUs;
  if (krwBtn) {
    krwBtn.classList.toggle("hidden", !canUseKrw);
    krwBtn.setAttribute("aria-pressed", String(state.stockKrw && canUseKrw));
    krwBtn.title = !isUs && hasUsBench
      ? "비교 중인 미국 지수에 당일 원/달러 환율(USDKRW)을 적용해 동일 원화 수익률로 비교"
      : "미국 종목·비교 지수에 당일 원/달러 환율(USDKRW) 적용";
  }
  if (targetBtn) {
    targetBtn.classList.toggle("hidden", hasBench || !data.target_price);
    targetBtn.setAttribute("aria-pressed", String(state.stockShowTarget));
  }
  if (mddBtn) mddBtn.setAttribute("aria-pressed", String(state.stockShowMdd));
  document.querySelectorAll("[data-stock-vmetric]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.stockVmetric === state.stockValMetric));
  });

  if (cacheEl) {
    const cacheText = data.cached
      ? `메모리 캐시 응답 (${data.cache_age_sec}초 전 · TTL 15분 · DB 미저장)`
      : `실시간 조회 완료 · 메모리 캐시 15분 TTL (DB 미저장)`;
    cacheEl.innerHTML = `<span class="source-dot${data.cached ? " is-cached" : ""}"></span>${esc(cacheText)}`;
  }

  const chgStyle =
    data.change_1d_pct === null || data.change_1d_pct === undefined
      ? "color:var(--text-muted)"
      : state.priceConvention === "KR"
        ? (data.change_1d_pct >= 0 ? "color:var(--kr-up)" : "color:var(--kr-down)")
        : (data.change_1d_pct >= 0 ? "color:var(--us-up)" : "color:var(--us-down)");
  const upCls =
    data.target_upside_pct === null || data.target_upside_pct === undefined
      ? "delta-neutral"
      : data.target_upside_pct >= 0
        ? "delta-cheap"
        : "delta-expensive";
  const perDiff =
    data.per_forward && data.per_ttm && data.per_ttm > 0
      ? Number((((data.per_forward - data.per_ttm) / data.per_ttm) * 100).toFixed(1))
      : null;

  const fxSub =
    useKrw && data.fx_latest
      ? ` ($${Number(data.native_price).toFixed(2)} · 환율 ${Math.round(data.fx_latest).toLocaleString("en-US")}원)`
      : "";

  const liveInfo = data._live && data._live.is_live ? data._live : null;
  const liveHhmm = liveInfo && liveInfo.traded_at ? (liveInfo.traded_at.match(/T(\d{2}:\d{2})/) || [])[1] || "" : "";
  const stockLiveBadge = liveInfo
    ? `<span class="live-chip ${liveInfo.session === "REGULAR" ? "is-live" : "is-ext"}" style="margin-left:6px" title="${esc(liveInfo.session_label || "실시간")} 시세 (${esc(liveHhmm)} KST · ${esc(liveInfo.source)})">${liveInfo.session === "REGULAR" ? `<span class="live-pulse" aria-hidden="true"></span>` : ""}${esc(liveInfo.session_label || "실시간")} ${esc(liveHhmm)}</span>`
    : "";

  const etfBadge = data.is_etf ? `<span class="badge neutral" style="margin-left:6px">ETF</span>` : "";

  heroEl.innerHTML = `
    <div class="stock-kpi is-main">
      <div class="stock-title-row">
        <h3 class="stock-name">${esc(data.name)}${etfBadge}</h3>
        <span class="stock-code">${esc(data.ticker)} · ${esc(data.exchange)}</span>
      </div>
      <div class="stock-price-big tabular">
        ${fmtPrice(data.price, data.currency)}
        <span style="font-size:14px;margin-left:6px;${chgStyle}">${fmtSigned(data.change_1d_pct, "%", 2)}</span>
        ${stockLiveBadge}
      </div>
      <div class="stock-kpi-sub">${esc(data.sector || data.exchange)} · 시총 <strong>${esc(data.market_cap_text || "—")}</strong>${esc(fxSub)}</div>
    </div>
    <div class="stock-kpi">
      <div class="stock-kpi-label"><span>확정 PER (TTM)</span><span>과거 12M</span></div>
      <div class="stock-kpi-val tabular">${data.per_ttm !== null ? `${data.per_ttm.toFixed(2)}x` : "적자/—"}</div>
      <div class="stock-kpi-sub">최근 확정 순이익 기준</div>
    </div>
    <div class="stock-kpi">
      <div class="stock-kpi-label"><span>선행 PER (12M Fwd)</span><span>컨센서스</span></div>
      <div class="stock-kpi-val tabular">${data.per_forward !== null ? `${data.per_forward.toFixed(2)}x` : "—"}</div>
      <div class="stock-kpi-sub tabular">${
        perDiff !== null
          ? `확정 대비 <strong class="${perDiff <= 0 ? "delta-cheap" : "delta-expensive"}">${fmtSigned(perDiff, "%")}</strong> (${perDiff <= 0 ? "이익 성장 기대" : "감익 반영"})`
          : "증권사 예상 실적 기준"
      }</div>
    </div>
    <div class="stock-kpi">
      <div class="stock-kpi-label"><span>PBR · 배당수익률</span><span>순자산</span></div>
      <div class="stock-kpi-val tabular">${data.pbr !== null ? `${data.pbr.toFixed(2)}x` : "—"}</div>
      <div class="stock-kpi-sub tabular">연 배당수익률 <strong>${data.dividend_yield_pct !== null ? `${data.dividend_yield_pct.toFixed(2)}%` : "—"}</strong></div>
    </div>
    <div class="stock-kpi">
      <div class="stock-kpi-label"><span>증권사 컨센서스 목표가</span><span>${data.analyst_count ? `${data.analyst_count}명 평균` : "컨센서스"}</span></div>
      <div class="stock-kpi-val tabular">${data.target_price !== null ? fmtPrice(data.target_price, data.currency) : "—"}</div>
      <div class="stock-kpi-sub tabular">${
        data.target_upside_pct !== null
          ? `현재가 대비 <strong class="${upCls}">${fmtSigned(data.target_upside_pct, "%")}</strong>`
          : "목표가 미집계"
      }</div>
    </div>
  `;

  if (titleEl) {
    let modeTag = "";
    if (hasBench && data.benchmarks && Array.isArray(data.benchmarks.items) && data.benchmarks.items.length) {
      const bSummary = data.benchmarks.items
        .map((it) => `${it.symbol} (${fmtSigned(it.alpha_pp, "%p")})`)
        .join(" · ");
      const krwSuffix = data.benchmarks.krw_applied ? " · 원화 환산" : "";
      modeTag = ` vs ${bSummary}${krwSuffix}`;
    } else if (useKrw) {
      modeTag = " · 원화 환산";
    }
    titleEl.textContent = `${data.name} (${data.ticker}) ${data.range}${modeTag}`;
  }
  if (subEl) {
    const ovNames = (data.overlays || []).map((o) => o.name).join(" · ");
    const ovTag = ovNames ? ` · 중첩: ${ovNames}` : " · 상단 매크로·심리 타일 클릭 시 즉시 중첩";
    const baseNote =
      hasBench && data.benchmarks && data.benchmarks.base_date
        ? ` · 공통 기준일 ${data.benchmarks.base_date} (Base=100)`
        : "";
    subEl.textContent = `소스: ${data.source_label}${baseNote}${ovTag}`;
  }

  Charts.renderStockMainChart("chart-stock-main", data, {
    benchmark: hasBench,
    showTarget: state.stockShowTarget,
    preserveZoom: Boolean(renderOpts.preserveZoom)
  });

  if (mddWrap) {
    mddWrap.classList.toggle("hidden", !state.stockShowMdd);
    if (state.stockShowMdd) {
      const uw = Charts.renderStockMddChart("chart-stock-mdd", data);
      if (uw && mddText) {
        const curDd = uw.currentDdPct !== null && uw.currentDdPct !== undefined ? uw.currentDdPct : null;
        const mddVal = uw.mddPct !== null && uw.mddPct !== undefined ? uw.mddPct : null;
        mddText.textContent = `${data.range} 최대 낙폭 ${mddVal !== null ? `${mddVal.toFixed(1)}%` : "—"} (${uw.peakDate || "—"} → ${uw.troughDate || "—"}) · 현재 고점 대비 ${curDd !== null ? `${curDd.toFixed(1)}%` : "—"}`;
      }
    }
  }

  Charts.renderStockAnnualChart("chart-stock-annual", data, state.stockValMetric);

  if (finTbody) {
    const rows = data.annual || [];
    if (!rows.length) {
      const emptyMsg = data.is_etf
        ? "ETF 종목은 개별 기업 연간 재무제표 대신 가격 추이와 지수 대비 비교를 제공합니다."
        : "연간 실적 데이터가 제공되지 않는 종목입니다.";
      finTbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--text-muted)">${esc(emptyMsg)}</td></tr>`;
    } else {
      finTbody.innerHTML = rows
        .map(
          (r) => `
            <tr>
              <td><strong>${esc(r.label)}</strong></td>
              <td class="tabular">${esc(r.revenue_text || "—")}</td>
              <td class="tabular">${esc(r.op_income_text || "—")}</td>
              <td class="tabular">${esc(r.eps_text || "—")}</td>
              <td class="tabular">${r.per !== null && r.per !== undefined ? `${r.per.toFixed(2)}x` : "적자/—"}</td>
              <td class="tabular">${r.pbr !== null && r.pbr !== undefined ? `${r.pbr.toFixed(2)}x` : "—"}</td>
            </tr>
          `
        )
        .join("");
    }
  }

  syncUrlFromState();
}

export async function selectAndLoadStock(ticker) {
  const clean = String(ticker || "").trim().toUpperCase();
  if (!clean) return;
  state.stockTicker = clean;
  state.chartTab = "stocks";
  state.indexExpandedInStocks = false;
  actions.renderToolbarState();
  await actions.loadAndRenderActiveTab();
}

export function bindStockAutocomplete(inputEl, dropdownEl, onPick) {
  if (!inputEl || !dropdownEl) return;
  let timer = null;
  let seq = 0;

  const hide = () => {
    dropdownEl.classList.add("hidden");
    dropdownEl.innerHTML = "";
  };

  const runSearch = async (rawQ) => {
    const q = (rawQ || "").trim();
    if (!q) {
      hide();
      return;
    }
    const mySeq = ++seq;
    try {
      const res = await apiGet(`/api/stocks/search?q=${encodeURIComponent(q)}&limit=8`);
      if (mySeq !== seq) return;
      const items = res.results || [];
      if (!items.length) {
        dropdownEl.innerHTML = `
          <button type="button" class="stock-ac-item" data-ac-direct="${esc(q.toUpperCase())}">
            <span><span class="stock-ac-sym">${esc(q.toUpperCase())}</span>직접 티커로 조회 시도</span>
            <span class="stock-ac-mkt">Enter</span>
          </button>
        `;
      } else {
        dropdownEl.innerHTML = items
          .map(
            (it) => `
              <button type="button" class="stock-ac-item" data-ac-ticker="${esc(it.ticker)}">
                <span><span class="stock-ac-sym">${esc(it.ticker)}</span>${esc(it.name)}</span>
                <span class="stock-ac-mkt">${esc(it.exchange)}</span>
              </button>
            `
          )
          .join("");
      }
      dropdownEl.classList.remove("hidden");
      dropdownEl.querySelectorAll("[data-ac-ticker], [data-ac-direct]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const sym = btn.dataset.acTicker || btn.dataset.acDirect;
          inputEl.value = "";
          hide();
          onPick(sym);
        });
      });
    } catch (_err) {
      if (mySeq !== seq) return;
      hide();
    }
  };

  inputEl.addEventListener("input", () => {
    clearTimeout(timer);
    hide();
    timer = setTimeout(() => runSearch(inputEl.value), 220);
  });

  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const firstBtn = dropdownEl.querySelector("[data-ac-ticker]");
      const sym = firstBtn ? firstBtn.dataset.acTicker : inputEl.value.trim().toUpperCase();
      if (sym) {
        inputEl.value = "";
        hide();
        onPick(sym);
      }
    } else if (e.key === "Escape") {
      hide();
    }
  });

  document.addEventListener("click", (e) => {
    if (!inputEl.contains(e.target) && !dropdownEl.contains(e.target)) hide();
  });
}

export function openQuickStockModal() {
  const modal = document.getElementById("quick-stock-modal");
  const backdrop = document.getElementById("quick-stock-backdrop");
  const input = document.getElementById("quick-stock-input");
  const chipsWrap = document.getElementById("quick-stock-recent");
  if (!modal || !backdrop) return;

  if (chipsWrap) {
    const list = loadRecentStocks().slice(0, 8);
    chipsWrap.innerHTML = list
      .map(
        (it) => `
          <button type="button" class="recent-chip" data-quick-pick="${esc(it.ticker)}">
            ${esc(it.ticker)} · ${esc(it.name)}
          </button>
        `
      )
      .join("");
    chipsWrap.querySelectorAll("[data-quick-pick]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeQuickStockModal();
        selectAndLoadStock(btn.dataset.quickPick);
      });
    });
  }

  backdrop.classList.remove("hidden");
  modal.classList.remove("hidden");
  if (input) {
    input.value = "";
    setTimeout(() => input.focus(), 20);
  }
}

export function closeQuickStockModal() {
  const modal = document.getElementById("quick-stock-modal");
  const backdrop = document.getElementById("quick-stock-backdrop");
  const ac = document.getElementById("quick-stock-ac");
  if (modal) modal.classList.add("hidden");
  if (backdrop) backdrop.classList.add("hidden");
  if (ac) {
    ac.classList.add("hidden");
    ac.innerHTML = "";
  }
}

export async function loadActiveStock(reqSeqCheck) {
  const ticker = state.stockTicker || "NVDA";
  const cacheEl = document.getElementById("stock-cache-pill");
  setStockInlineError(null);
  if (cacheEl) {
    cacheEl.innerHTML = `<span class="source-dot"></span>${esc(ticker)} 실시간 데이터 조회 중...`;
  }
  const ovParam = state.overlayKeys.length ? state.overlayKeys.join(",") : "none";
  const benchParam = (state.stockBenchmarks || []).join(",");
  const curParam = state.stockKrw ? "KRW" : "NATIVE";
  try {
    const data = await apiGet(
      `/api/stocks/${encodeURIComponent(ticker)}?range=${encodeURIComponent(state.stockRange)}&overlay=${encodeURIComponent(ovParam)}&benchmarks=${encodeURIComponent(benchParam)}&currency=${curParam}`
    );
    if (reqSeqCheck && !reqSeqCheck()) return;
    showError(null);
    setStockInlineError(null);
    state.stockData = data;
    pushRecentStock(data.ticker, data.name, data.market);
    renderStockSection();
    refreshActiveStockLive({
      onApplied: () => {
        if (state.chartTab === "stocks" && state.stockData && state.stockData.ticker === data.ticker) {
          renderStockSection({ preserveZoom: true });
        }
      }
    });
  } catch (err) {
    if (reqSeqCheck && !reqSeqCheck()) return;
    if (cacheEl) {
      cacheEl.innerHTML = `<span class="source-dot" style="background:var(--expensive)"></span>${esc(ticker)} 조회 실패 · 티커를 확인해 주세요`;
    }
    setStockInlineError(err.message || `종목 '${ticker}'을(를) 찾을 수 없습니다.`);
  }
}
