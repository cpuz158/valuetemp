/* Annual 10Y valuations, Forward PER strip, 4-quadrant matrix, and discount dumbbell views */

import { Charts } from "../charts/index.js";
import { esc, fmtNum, fmtSigned, formatIndexTitle, zScoreClass } from "../core/format.js";
import {
  actions,
  baselineInfo,
  getBaselineDiff,
  getBaselineGap,
  getBaselineRef,
  primarySymbol,
  resolveForwardPer,
  resolveTrailingPer,
  state,
  syncUrlFromState
} from "../state/store.js";
import { renderIndexGrid } from "./summary.js";

export function renderForwardPerStrip(data, container) {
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
        : data.etf_proxy
          ? `${data.etf_proxy} ETF (StockAnalysis)`
          : "ETF (StockAnalysis)";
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

export function renderValuationSection() {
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

  const reqYears = state.valYears || 20;
  const thAvg = document.getElementById("th-val-avg");
  const thRange = document.getElementById("th-val-range");
  const singleActYears = list.length === 1 ? Number(list[0].actual_years || (list[0].annual || []).length || reqYears) : reqYears;
  if (thAvg) thAvg.textContent = `${singleActYears}년 평균`;
  if (thRange) thRange.textContent = `${singleActYears}년 범위`;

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
    const actY = Number(data.actual_years || (data.annual || []).length || reqYears);
    const shortSpan = actY < reqYears;
    const spanHeading = shortSpan ? `연말 ${actY}년(상장 이후)` : `연말 ${actY}년`;
    const dynBaseLabel =
      state.baseline === "median_10y"
        ? `${actY}년 중앙값`
        : state.baseline === "mean_10y"
          ? `${actY}년 평균`
          : bInfo.label;

    document.getElementById("val-title").textContent = `${formatIndexTitle(data.name, data.symbol)} ${spanHeading} ${label}`;
    document.getElementById("val-caption").textContent = `${dynBaseLabel} ${refVal !== null ? `${refVal.toFixed(dec)}${unit}` : "—"} 대비 현재 ${stats.live !== null ? `${stats.live.toFixed(dec)}${unit}` : "—"} (${deltaText}, ${actY}Y Z=${fmtSigned(stats.z_score_10y, "σ", 2)})`;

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

    const schdHint = data.symbol === "SCHD" && reqYears > actY ? " · SCHD는 2011-10 상장 이후 2012~2025(14개년) 반영" : "";
    const gfcHint = data.symbol === "SPX" && actY >= 18 ? " · 2008년 금융위기 일시적 적자 왜곡으로 중앙값·최근 가중 비교 권장" : "";
    document.getElementById("val-footnote-left").textContent = `산출 기준: ${data.per_methodology} · 최근 가중 EWMA(감쇠 0.75) · 점선 막대는 과거 참고 시드${schdHint}${gfcHint}`;
    document.getElementById("val-footnote-right").textContent = `가격 기준일 ${data.price_as_of_date || "—"} · 밸류에이션 기준일 ${data.valuation_as_of_date || "—"} (${data.valuation_source || "—"})`;
  } else {
    const symsText = list.map((d) => d.symbol).join(" · ");
    const yrs = list.flatMap((d) => (d.annual || []).map((r) => r.year));
    const spanText = yrs.length ? `${Math.min(...yrs)}말~${Math.max(...yrs)}말` : `연말 ${reqYears}년`;
    document.getElementById("val-title").textContent = `${symsText} 연말 ${reqYears}년 ${label} 다중 비교`;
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

export function renderCompareSection() {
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
      actions.renderToolbarState();
      await actions.loadAndRenderActiveTab();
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
