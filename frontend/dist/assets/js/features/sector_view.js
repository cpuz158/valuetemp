/* S&P 500 GICS & Theme sector valuation, rotation scatter, and detail popover view */

import { Charts } from "../charts/index.js";
import { STYLE_LABELS, sectorIconSvg } from "../core/constants.js";
import { esc, fmtNum, fmtSigned } from "../core/format.js";
import { actions, state, syncUrlFromState } from "../state/store.js";
import { hideMacroPopover, hidePopExtras, positionPopover } from "./modals.js";

export function highlightSectorRow(ticker, source = "table") {
  const tbody = document.getElementById("sector-scorecard-tbody");
  if (tbody) {
    tbody.querySelectorAll("[data-sector-row]").forEach((tr) => {
      tr.classList.toggle("is-highlighted", Boolean(ticker) && tr.dataset.sectorRow === ticker);
    });
  }
  Charts.highlightSector(ticker, source);
}

export function showSectorPopover(ticker, anchorEl) {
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

export function renderSectorSection() {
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
        actions.renderToolbarState();
        await actions.loadAndRenderActiveTab();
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
