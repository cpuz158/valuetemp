/* Popovers, plain-language valuation guides, criteria/changelog modals, and sync drawer */

import { Charts } from "../charts/index.js";
import { apiGet, showError } from "../core/api.js";
import { MACRO_TEACH } from "../core/constants.js";
import { esc, extractAnchorYear, fmtKst, fmtNum, fmtSigned, formatIndexTitle } from "../core/format.js";
import {
  actions,
  baselineInfo,
  computeForwardTarget,
  computeJustifiedPbr,
  getBaselineGap,
  getBaselineRef,
  resolveForwardPer,
  resolveTrailingPer,
  state
} from "../state/store.js";

let popoverSeq = 0;

function fmtInlineMd(str) {
  return esc(str || "")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

export function positionPopover(pop, anchorEl, pinned, asModal = false, isWide = false) {
  popoverSeq++;
  if (typeof Charts.hideAllTooltips === "function") Charts.hideAllTooltips();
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
  if (useModal || useSheet) {
    pop.setAttribute("aria-modal", "true");
    pop.setAttribute("aria-labelledby", "pop-title");
  } else {
    pop.removeAttribute("aria-modal");
    pop.removeAttribute("aria-labelledby");
  }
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

export function hidePopExtras() {
  if (typeof Charts.disposeSectorSpark === "function") {
    Charts.disposeSectorSpark();
  }
  const wrap = document.getElementById("pop-spark-wrap");
  if (wrap) wrap.classList.add("hidden");
  const metaBar = document.getElementById("pop-meta-bar");
  if (metaBar) {
    metaBar.classList.add("hidden");
    metaBar.innerHTML = "";
  }
}

export function showMacroPopover(macroKey, anchorEl, pinned = false) {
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

export function showIndexPopover(symbol, anchorEl, pinned = false) {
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

export function showFairGuidePopover(anchorEl) {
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

export function showCriteriaModal(anchorEl) {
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

export async function showChangelogModal(anchorEl) {
  const pop = document.getElementById("macro-popover");
  if (!pop) return;
  hidePopExtras();
  document.getElementById("pop-title").textContent = "ValueTemp 변경사항";
  document.getElementById("pop-unit").textContent = "changes.md";
  document.getElementById("pop-plain").textContent = "최근 업데이트 이력을 불러오는 중입니다...";
  document.getElementById("pop-example").innerHTML = "";
  positionPopover(pop, anchorEl, true, true, true);
  const reqSeq = popoverSeq;

  try {
    const data = await apiGet("/api/changelog");
    if (reqSeq !== popoverSeq) return;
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
                          const leadHtml = line.lead ? `<strong>${fmtInlineMd(line.lead)}</strong> ` : "";
                          return `<li>${leadHtml}${fmtInlineMd(line.body || "")}</li>`;
                        }
                        return `<li>${fmtInlineMd(line)}</li>`;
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
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const target = Number(btn.dataset.changelogPage);
          if (!Number.isFinite(target) || target === currentPage) return;
          renderChangelogPage(target);
          pop.scrollTop = 0;
        });
      });
    };

    renderChangelogPage(1);
  } catch (err) {
    if (reqSeq !== popoverSeq) return;
    document.getElementById("pop-plain").textContent = `변경사항을 불러오지 못했습니다 (${err.message}).`;
  }
}

export function hideMacroPopover(restoreFocus = false) {
  popoverSeq++;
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
    pop.removeAttribute("aria-modal");
    pop.removeAttribute("aria-labelledby");
  }
  if (backdrop) backdrop.classList.add("hidden");
  hidePopExtras();
  if (restoreFocus && wasPinned && state.lastPopoverTrigger && typeof state.lastPopoverTrigger.focus === "function") {
    state.lastPopoverTrigger.focus({ preventScroll: true });
    state.lastPopoverTrigger = null;
  }
}

export async function loadSyncHistory() {
  const tbody = document.getElementById("sync-runs-tbody");
  try {
    const data = await apiGet("/api/sync/runs?limit=10");
    if (!tbody) return;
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
  } catch (err) {
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--expensive)">동기화 이력을 불러오지 못했습니다 (${esc(err.message)}).</td></tr>`;
    }
  }
}

export async function triggerManualSync() {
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
        await actions.bootstrap();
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
