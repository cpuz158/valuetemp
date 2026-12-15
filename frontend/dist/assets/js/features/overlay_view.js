/* Main overlay chart controller, MDD summary, and target markings panel/modal */

import { Charts } from "../charts/index.js";
import { fetchPointSnapshot, showError } from "../core/api.js";
import { HISTORICAL_EVENTS, MACRO_TEACH } from "../core/constants.js";
import { esc, fmtNum, fmtSigned, formatIndexTitle } from "../core/format.js";
import { Marks } from "../state/marks.js";
import {
  actions,
  baselineInfo,
  computeBuyAverageCost,
  computeForwardTarget,
  computeJustifiedPbr,
  computeZoomWindow,
  getBaselineGap,
  getBaselineRef,
  getMarksForActiveView,
  isPastFixedEvent,
  isPreValuationEvent,
  lookupLatestClose,
  lookupLatestFx,
  lookupPriceInOverlay,
  primarySymbol,
  resolveForwardPer,
  resolveTrailingPer,
  saveChartMarks,
  state,
  syncUrlFromState
} from "../state/store.js";
import { hideMacroPopover, showFairGuidePopover } from "./modals.js";

export function renderOverlaySection(renderOpts = {}) {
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
  actions.renderToolbarState();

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

export function updateMddSummaryText(data, startIdx, endIdx) {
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

export function dropQuickTargetMark(symbol, date, price) {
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

export function flashMarkClickHint(msg) {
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

const normalizeSnapshot = (raw) => Marks.normalizeSnapshot(raw);
const normalizeMarkItem = (raw) => Marks.normalizeItem(raw);
const formatSnapshotChipsHtml = (snap) => Marks.formatSnapshotChipsHtml(snap);

export async function fetchAndAttachMarkSnapshot(markId, symbol, date) {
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

export function renderMarksPanel() {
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

export function renderModalSnapshotBox(snap, loading = false) {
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

export async function refreshModalSnapshot(symbol, date, existingSnap = null) {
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

export function setModalMarkType(type) {
  const t = VALID_MARK_TYPES.has(type) ? type : "buy";
  document.querySelectorAll("[data-mark-type]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.markType === t));
  });
}

export function getModalMarkType() {
  const active = document.querySelector("[data-mark-type][aria-pressed='true']");
  return active ? active.dataset.markType : "buy";
}

export function openMarkModal(seed) {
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

export function closeMarkModal() {
  const modal = document.getElementById("mark-modal");
  const backdrop = document.getElementById("mark-modal-backdrop");
  if (modal) modal.classList.add("hidden");
  if (backdrop) {
    backdrop.classList.add("hidden");
    backdrop.setAttribute("aria-hidden", "true");
  }
  state.editingMarkId = null;
}

export function deleteChartMark(id) {
  state.chartMarks = state.chartMarks.filter((m) => m.id !== id);
  saveChartMarks();
  renderMarksPanel();
  if (state.chartTab === "overlay" && state.overlayData) renderOverlaySection({ preserveZoom: true });
}

export function exportMarksJson() {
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

export function importMarksJsonFile(file) {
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
