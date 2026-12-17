/* Top summary strips: theme sync, daily brief, watch rules, sentiment, macro, 6-index grid, sync status */

import { Charts } from "../charts/index.js";
import { INDEX_ICONS, MACRO_ICONS, MACRO_STRIP_KEYS, MACRO_TEACH } from "../core/constants.js";
import { esc, fmtKst, fmtNum, fmtSigned, zScoreClass } from "../core/format.js";
import { THEME_PALETTES, computeAutoTheme, cssVar, getPaletteMeta } from "../core/theme.js";
import {
  actions,
  baselineInfo,
  getBaselineGap,
  getBaselineRef,
  primarySymbol,
  resolveForwardPer,
  resolveTrailingPer,
  state
} from "../state/store.js";
import { hideMacroPopover, showIndexPopover, showMacroPopover } from "./modals.js";

export function renderPaletteMenu() {
  const mount = document.getElementById("palette-presets-mount") || document.getElementById("palette-menu-popover");
  const curName = document.getElementById("palette-active-name");
  const curSwatch = document.getElementById("palette-active-swatch");
  const meta = getPaletteMeta(state.palette);
  const modeKey = state.theme === "dark" ? "dark" : "light";

  if (curName) curName.textContent = meta.name;
  if (curSwatch) {
    const sw = meta[modeKey];
    curSwatch.style.background = sw[1];
    curSwatch.style.boxShadow = `0 0 0 2px ${sw[0]}`;
  }

  if (!mount) return;
  mount.innerHTML = `
    <div class="palette-menu-head">
      <strong>색상 테마 프리셋</strong>
      <span class="palette-mode-pill">${state.theme === "dark" ? "다크" : "라이트"} 모드 적용 중</span>
    </div>
    <div class="palette-grid">
      ${THEME_PALETTES.map((p) => {
        const sw = p[modeKey];
        const active = p.id === state.palette;
        return `
          <button type="button" class="palette-opt${active ? " is-active" : ""}" role="menuitemradio" aria-checked="${active}" data-palette-id="${esc(p.id)}">
            <span class="palette-swatches" aria-hidden="true">
              <span class="pal-dot" style="background:${sw[0]};border-color:var(--border-strong)"></span>
              <span class="pal-dot" style="background:${sw[1]}"></span>
              <span class="pal-dot" style="background:${sw[2]}"></span>
            </span>
            <span class="palette-opt-text">
              <span class="palette-opt-name">${esc(p.name)}</span>
              <span class="palette-opt-tag">${esc(p.tag)}</span>
            </span>
          </button>
        `;
      }).join("")}
    </div>
  `;
}

export function applyTheme() {
  const autoInfo = computeAutoTheme();
  state.theme = state.themePref === "auto" ? autoInfo.resolved : state.themePref;
  document.documentElement.setAttribute("data-palette", state.palette || "kyoto");
  document.documentElement.setAttribute("data-theme", state.theme);
  const metaTheme = document.getElementById("meta-theme-color");
  const resolvedBg = cssVar("--bg") || (state.theme === "dark" ? "#151816" : "#F2EFE7");
  if (metaTheme) metaTheme.setAttribute("content", resolvedBg);
  try {
    localStorage.setItem("valuetemp_theme_pref", state.themePref);
    localStorage.setItem("valuetemp_palette", state.palette || "kyoto");
  } catch (_e) {}

  const autoBtn = document.getElementById("theme-auto-btn");
  autoBtn.setAttribute("aria-pressed", String(state.themePref === "auto"));
  autoBtn.title = `일출 ${autoInfo.sunriseStr} ~ 일몰 ${autoInfo.sunsetStr} (${autoInfo.month}월 기준) · 현재 자동 ${autoInfo.resolved === "dark" ? "다크" : "라이트"}`;
  document.getElementById("theme-light-btn").setAttribute("aria-pressed", String(state.themePref === "light"));
  document.getElementById("theme-dark-btn").setAttribute("aria-pressed", String(state.themePref === "dark"));
  document.getElementById("conv-kr-btn").setAttribute("aria-pressed", String(state.priceConvention === "KR"));
  document.getElementById("conv-us-btn").setAttribute("aria-pressed", String(state.priceConvention === "US"));
  renderPaletteMenu();
}

export function evaluateWatchHits() {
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

export function renderDailyBrief() {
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

export function syncWatchInputs() {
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

export function renderSentimentStrip() {
  const ov = state.overview;
  if (!ov) return;
  const fg = ov.sentiment.CNN_FG;
  const vk = ov.sentiment.VKOSPI;
  const hits = evaluateWatchHits();

  const isOverlayTab = state.chartTab === "overlay" || state.chartTab === "stocks";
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

export function renderMacroStrip() {
  const ov = state.overview;
  if (!ov) return;
  const grid = document.getElementById("macro-grid");
  const rootStyle = getComputedStyle(document.documentElement);
  const upCol = state.priceConvention === "KR" ? rootStyle.getPropertyValue("--kr-up") : rootStyle.getPropertyValue("--us-up");
  const dnCol = state.priceConvention === "KR" ? rootStyle.getPropertyValue("--kr-down") : rootStyle.getPropertyValue("--us-down");

  const fedObj = ov.macro.find((m) => m.key === "FEDFUNDS");
  const fedBtn = document.getElementById("toggle-fedfunds");
  if (fedBtn) {
    const fedActive = (state.chartTab === "overlay" || state.chartTab === "stocks") && state.overlayKeys.includes("FEDFUNDS");
    fedBtn.setAttribute("aria-pressed", String(fedActive));
    fedBtn.textContent =
      fedObj && fedObj.latest_value !== null
        ? `기준금리 ${fedObj.latest_value.toFixed(2)}%`
        : "미국 기준금리";
  }

  const stripMacros = ov.macro.filter((m) => MACRO_STRIP_KEYS.has(m.key));
  const activeMacroKeys = state.overlayKeys.filter((k) => k !== "sentiment" && k !== "CNN_FG" && k !== "VKOSPI");
  grid.innerHTML = stripMacros
    .map((m) => {
      const active = (state.chartTab === "overlay" || state.chartTab === "stocks") && state.overlayKeys.includes(m.key);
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
      const liveMacro = m._live && m._live.is_live ? m._live : null;
      const liveHhmm = liveMacro && liveMacro.traded_at ? (liveMacro.traded_at.match(/T(\d{2}:\d{2})/) || [])[1] || "" : "";
      const rightFoot =
        m.key === "US10Y" && fedObj && fedObj.latest_value !== null
          ? `기준 ${fedObj.latest_value.toFixed(2)}%`
          : liveHhmm
            ? `<span class="macro-live-dot" aria-hidden="true"></span>${esc(liveHhmm)}`
            : m.as_of_date
              ? esc(m.as_of_date.slice(5))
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
            <span class="tabular" title="${liveMacro ? `실시간 시세 (${esc(liveMacro.session_label || "실시간")} · ${esc(liveMacro.source)})` : ""}">${rightFoot}</span>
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
  const supportsOverlayStrip = state.chartTab === "overlay" || state.chartTab === "stocks";
  if (mHint) {
    if (supportsOverlayStrip && resolvedOverlayKeys.length > 0) {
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
    mReset.classList.toggle("hidden", !(supportsOverlayStrip && state.overlayKeys.length > 0));
  }
}

export function renderIndexGrid() {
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
      const liveInfo = idx._live && idx._live.is_live ? idx._live : null;
      const liveHhmm = liveInfo && liveInfo.traded_at ? (liveInfo.traded_at.match(/T(\d{2}:\d{2})/) || [])[1] || "" : "";
      const liveBadgeHtml = liveInfo
        ? `<span class="live-chip ${liveInfo.session === "REGULAR" ? "is-live" : "is-ext"}" title="${esc(liveInfo.session_label || "실시간")} 시세 (${esc(liveHhmm)} KST · ${esc(liveInfo.source)})">${liveInfo.session === "REGULAR" ? `<span class="live-pulse" aria-hidden="true"></span>` : ""}${esc(liveInfo.session_label || "실시간")}</span>`
        : "";
      const rightTagHtml = isWatch
        ? `<span class="badge cheap" title="${esc(bInfo.label)} 기준 저평가 조건 충족"><span class="hide-xs">저평가 기준</span><span class="show-xs">저평가</span></span>`
        : liveBadgeHtml || `<span class="tile-market">${esc(idx.market)}</span>`;
      const nameLiveBadge = isWatch ? liveBadgeHtml : "";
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
              ${rightTagHtml}
              <button type="button" class="macro-info-btn" data-index-info="${esc(idx.symbol)}" aria-label="${esc(idx.symbol)} PER·PBR 도움말 보기">?</button>
            </span>
          </div>
          <div class="tile-name-row">
            <span class="tile-name">${esc(idx.name)}</span>
            ${nameLiveBadge}
          </div>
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
        ? "섹터 보는 중 · 지수 클릭 시 차트 복귀"
        : state.chartTab === "stocks"
          ? "개별주 보는 중 · 지수 클릭 시 차트 복귀"
          : `${state.selectedSymbols.length}개 선택`;
  }
  updateIndexCollapseBar();
}

export function updateIndexCollapseBar() {
  const bar = document.getElementById("index-collapsed-bar");
  const body = document.getElementById("index-collapsible-body");
  const summaryEl = document.getElementById("index-collapsed-summary");
  if (!bar || !body) return;

  const shouldCollapse = state.chartTab === "stocks" && !state.indexExpandedInStocks;
  bar.classList.toggle("hidden", !shouldCollapse);
  body.classList.toggle("hidden", shouldCollapse);

  if (summaryEl && state.overview && Array.isArray(state.overview.indices)) {
    const picks = ["SPX", "NDX", "KOSPI", "KOSDAQ"]
      .map((sym) => state.overview.indices.find((x) => x.symbol === sym))
      .filter(Boolean)
      .map((idx) => {
        const px = fmtNum(idx.latest_close, idx.market === "KR" ? 0 : 1);
        const chg = fmtSigned(idx.change_1d_pct, "%", 1);
        return `<span><strong>${esc(idx.symbol)}</strong> ${px} <span class="tabular" style="opacity:0.8">(${chg})</span></span>`;
      })
      .join(`<span class="collapsed-sep">·</span>`);
    summaryEl.innerHTML = picks;
  }
}

export function renderSyncStatus() {
  const ov = state.overview;
  if (!ov) return;
  const macroBadge = document.getElementById("macro-smart-badge");
  const macroLink = document.getElementById("macro-nav-link");
  if (macroBadge) {
    const alert = ov.macro_alert || null;
    if (alert && alert.label) {
      macroBadge.textContent = alert.label;
      macroBadge.classList.remove("hidden");
      if (macroLink && alert.detail) macroLink.title = `거시·연준 브리핑 · ${alert.detail}`;
    } else {
      macroBadge.classList.add("hidden");
    }
  }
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
  label.textContent = `최근 동기화 ${ts} (${latest.status})`;
  dot.className = `status-dot ${latest.status === "success" ? "" : latest.status === "failed" ? "error" : "warn"}`;
}
