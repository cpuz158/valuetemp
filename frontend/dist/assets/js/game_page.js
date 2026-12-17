/* ValueTemp Blind Market Card Game (/game) client state machine & self-diagnosis engine */

import { esc } from "./core/format.js";
import { attachMobileScrollGuard } from "./charts/registry.js";

const HISTORY_KEY = "valuetemp_game_history_v1";
const SEED_OPTIONS = [10_000_000, 30_000_000, 50_000_000, 100_000_000, 300_000_000];

const SCENARIO_DESCS = {
  balanced: "1999~2026년 전 구간에서 하락·위기 구간(55%)과 상승·혼조 구간(45%)을 균형 있게 출제합니다.",
  bear: "최대 낙폭 -28% 이상이거나 하락·침체를 겪는 고난도 생존 구간만 블라인드로 출제합니다.",
  dotcom: "2000년 닷컴버블 붕괴 시기를 배경으로 합니다. 종목명은 끝까지 비공개입니다.",
  gfc2008: "2008년 리먼 브라더스·글로벌 금융위기 폭락장을 배경으로 합니다. 종목명은 비공개입니다.",
  covid2020: "2020년 코로나 팬데믹 급락과 유동성 급반등 장세를 배경으로 합니다.",
  hike2022: "2022년 연준 급격한 금리 인상(0%→5.5%) 하락장을 배경으로 합니다.",
  tariff2025: "2025~2026년 관세전쟁·지정학 충격과 고유가 변동성 구간을 배경으로 합니다."
};

const cfg = {
  pool: "ALL",
  scenario: "balanced",
  years: 2,
  seedMode: "random", // "random" | "custom"
  rolledSeed: 100_000_000,
  customSeed: 100_000_000,
  salaryOn: false,
  salaryMonthly: 1_000_000,
  feeOn: true,
  feeRate: 0.001
};

let roundData = null;
let playState = null;
let liveChartMode = "price"; // "price" | "equity"
let liveChartInitMode = null;
let resultChartMode = "aftermath"; // "aftermath" | "price" | "equity"
let liveChart = null;
let revealChart = null;
let hoveredAction = null;
let hoveredHoldMonths = 0;
let calloutTimerId = null;
let clueToastTimerId = null;
let dealRequestSeq = 0;
let dealAbortCtrl = null;
let ffState = { active: false, timerId: null, remaining: 0, total: 0, done: 0 };

function isBuyAction(a) {
  return a === "buy100" || a === "buy50" || a === "buy25";
}

function isSellAction(a) {
  return a === "sell30" || a === "sell100";
}

function resetLiveChartInstance() {
  if (liveChart) {
    liveChart.dispose();
    liveChart = null;
  }
  liveChartInitMode = null;
}

function stopFastForward(shouldRender = true) {
  if (ffState.timerId) {
    clearTimeout(ffState.timerId);
    ffState.timerId = null;
  }
  const wasActive = ffState.active;
  ffState.active = false;
  ffState.remaining = 0;
  ffState.total = 0;
  ffState.done = 0;
  const stopBtn = document.getElementById("stop-ff-btn");
  if (stopBtn) stopBtn.classList.add("hidden");
  if (wasActive && shouldRender && roundData && playState) {
    renderActiveTurn(false);
  }
}

function triggerChartFx(kind, text, isShock = false) {
  const stage = document.getElementById("game-chart-stage");
  const callout = document.getElementById("chart-fx-callout");
  if (stage) {
    stage.classList.remove("fx-buy", "fx-sell", "fx-hold", "fx-shock");
    void stage.offsetWidth;
    if (isShock) stage.classList.add("fx-shock");
    else if (kind === "buy") stage.classList.add("fx-buy");
    else if (kind === "sell") stage.classList.add("fx-sell");
    else stage.classList.add("fx-hold");
  }
  if (callout && text) {
    if (calloutTimerId) {
      clearTimeout(calloutTimerId);
      calloutTimerId = null;
    }
    callout.className = "chart-fx-callout";
    if (kind === "buy") callout.classList.add("is-buy");
    else if (kind === "sell") callout.classList.add("is-sell");
    else if (kind === "hold-up") callout.classList.add("is-hold-up");
    else if (kind === "hold-down") callout.classList.add("is-hold-down");
    callout.textContent = text;
    void callout.offsetWidth;
    callout.classList.add("is-popping");
    calloutTimerId = setTimeout(() => {
      callout.classList.add("hidden");
      callout.classList.remove("is-popping");
      calloutTimerId = null;
    }, 1580);
  }
}

function clearChartOverlays() {
  if (calloutTimerId) {
    clearTimeout(calloutTimerId);
    calloutTimerId = null;
  }
  if (clueToastTimerId) {
    clearTimeout(clueToastTimerId);
    clueToastTimerId = null;
  }
  const callout = document.getElementById("chart-fx-callout");
  if (callout) {
    callout.className = "chart-fx-callout hidden";
    callout.textContent = "";
  }
  const clue = document.getElementById("chart-clue-toast");
  if (clue) {
    clue.className = "chart-clue-toast hidden";
    clue.textContent = "";
  }
  const stage = document.getElementById("game-chart-stage");
  if (stage) stage.classList.remove("fx-buy", "fx-sell", "fx-hold", "fx-shock");
}

function showChartClueToast(turn, quarterMsg, isFastForward = false) {
  const el = document.getElementById("chart-clue-toast");
  if (!el || !turn) return;
  if (clueToastTimerId) {
    clearTimeout(clueToastTimerId);
    clueToastTimerId = null;
  }

  const isRoutine = (turn.clue_ko || "").includes("큰 거시 충격 없이");
  // During fast-forward, only pop toast for notable events (shock / quarterly checkpoint)
  if (isFastForward && !turn.vol_shock && !quarterMsg) {
    return;
  }
  // Suppress repetitive routine neutral clue after turn 1 so the chart stays super clean
  if (!turn.vol_shock && !quarterMsg && isRoutine && turn.turn > 1) {
    el.classList.add("hidden");
    return;
  }

  let cls = "chart-clue-toast";
  let tag = "시장 단서";
  let msg = turn.clue_ko || "";
  let durMs = 3650;
  let animCls = "is-floating";

  if (turn.vol_shock && quarterMsg) {
    cls += " is-shock";
    tag = "변동성 경보";
    msg = `${turn.clue_ko || ""} · ${quarterMsg}`;
    durMs = 4850;
    animCls = "is-floating-long";
  } else if (turn.vol_shock) {
    cls += " is-shock";
    tag = "변동성 경보";
    durMs = 4850;
    animCls = "is-floating-long";
  } else if (quarterMsg) {
    cls += " is-quarter";
    tag = "중간 결산";
    msg = quarterMsg;
    durMs = 4850;
    animCls = "is-floating-long";
  }

  el.className = cls;
  el.innerHTML = `<span class="clue-toast-tag">${esc(tag)}</span><span>${esc(msg)}</span>`;
  void el.offsetWidth;
  el.classList.add(animCls);

  clueToastTimerId = setTimeout(() => {
    el.classList.add("hidden");
    el.classList.remove("is-floating", "is-floating-long");
    clueToastTimerId = null;
  }, durMs);
}

function pulseMoneyStacks() {
  ["stack-cash", "stack-stock"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove("is-stack-pop");
    void el.offsetWidth;
    el.classList.add("is-stack-pop");
  });
}

function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function getColors() {
  const dark = document.documentElement.dataset.theme === "dark";
  return {
    dark,
    surface: cssVar("--surface", dark ? "#1E2229" : "#FFFFFF"),
    text: cssVar("--text", dark ? "#ECEFF4" : "#222428"),
    textMuted: cssVar("--text-muted", dark ? "#9DA5B4" : "#666B75"),
    border: cssVar("--border", dark ? "#323844" : "#E2DDD4"),
    grid: dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)",
    accent: cssVar("--accent", "#2F6B4F"),
    cheap: cssVar("--cheap", "#2F6B4F"),
    expensive: cssVar("--expensive", "#B8472A"),
    warn: cssVar("--warn", "#B57214"),
    mono: cssVar("--font-mono", "Fira Code, monospace")
  };
}

function fmtKrw(amount) {
  const n = Math.round(Number(amount) || 0);
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  const man = Math.round(abs / 10000);
  if (man >= 10000) {
    const eok = Math.floor(man / 10000);
    const rem = man % 10000;
    return rem === 0 ? `${sign}${eok}억원` : `${sign}${eok}억 ${rem.toLocaleString("en-US")}만원`;
  }
  if (man >= 1) return `${sign}${man.toLocaleString("en-US")}만원`;
  return `${sign}${abs.toLocaleString("en-US")}원`;
}

function fmtPct(v, dec = 1) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "-";
  const n = Number(v);
  return `${n > 0 ? "+" : ""}${n.toFixed(dec)}%`;
}

function fmtNativePrice(px, currency) {
  if (px === null || px === undefined) return "-";
  if (currency === "KRW") return `${Math.round(px).toLocaleString("en-US")}원`;
  return `$${Number(px).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function turnPriceKrw(turn) {
  if (!roundData) return turn.price;
  return roundData.currency === "USD" ? turn.price * (turn.fx || 1300) : turn.price;
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (_e) {
    return [];
  }
}

function saveHistoryItem(item) {
  try {
    const cur = loadHistory();
    cur.unshift(item);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(cur.slice(0, 20)));
  } catch (_e) {}
}

function renderHistoryPanel() {
  const list = loadHistory();
  const body = document.getElementById("history-tbody");
  const summary = document.getElementById("history-summary");
  const wrap = document.getElementById("history-section");
  if (!wrap || !body) return;
  if (!list.length) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  const avgRet = list.reduce((a, b) => a + Number(b.myRet || 0), 0) / list.length;
  const beatBnH = list.filter((x) => Number(x.myRet) >= Number(x.bnhRet)).length;
  if (summary) {
    summary.textContent = `누적 ${list.length}판 · 평균 수익률 ${fmtPct(avgRet)} · 존버 대비 승률 ${Math.round((beatBnH / list.length) * 100)}%`;
  }
  body.innerHTML = list
    .map(
      (h) => `
        <tr>
          <td>${esc(h.playedAt)}</td>
          <td><strong>${esc(h.nameKo)}</strong> <span style="color:var(--text-muted)">(${esc(h.pool)})</span></td>
          <td>${esc(h.period)}</td>
          <td>${esc(h.persona)}</td>
          <td class="num">${h.seedKrw != null ? esc(fmtKrw(h.seedKrw)) : "-"}</td>
          <td class="num">${h.totalInvestedKrw != null ? esc(fmtKrw(h.totalInvestedKrw)) : "-"}</td>
          <td class="num" style="font-weight:700">${h.finalKrw != null ? esc(fmtKrw(h.finalKrw)) : "-"}</td>
          <td class="num" style="color:${h.myRet >= 0 ? "var(--cheap)" : "var(--expensive)"};font-weight:700">${esc(fmtPct(h.myRet))}</td>
          <td class="num">${esc(fmtPct(h.bnhRet))}</td>
          <td class="num">${esc(fmtPct(h.myMdd))}</td>
        </tr>
      `
    )
    .join("");
}

function setScreen(screen) {
  document.getElementById("screen-lobby").classList.toggle("hidden", screen !== "lobby");
  document.getElementById("screen-play").classList.toggle("hidden", screen !== "play");
  document.getElementById("screen-result").classList.toggle("hidden", screen !== "result");
  document.body.classList.toggle("is-game-playing", screen === "play");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function activeSeedKrw() {
  return cfg.seedMode === "custom" ? cfg.customSeed : cfg.rolledSeed;
}

function syncSeedUI() {
  const isCustom = cfg.seedMode === "custom";
  const readout = document.getElementById("seed-readout");
  if (readout) readout.textContent = fmtKrw(activeSeedKrw());
  const randEl = document.getElementById("seed-random-controls");
  const custEl = document.getElementById("seed-custom-controls");
  if (randEl) randEl.classList.toggle("hidden", isCustom);
  if (custEl) custEl.classList.toggle("hidden", !isCustom);
  document.querySelectorAll("[data-seed-mode]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.seedMode === cfg.seedMode));
  });
  const manVal = Math.round(cfg.customSeed / 10000);
  const inp = document.getElementById("seed-custom-input");
  if (inp && document.activeElement !== inp) inp.value = String(manVal);
  document.querySelectorAll("[data-seed-preset]").forEach((b) => {
    b.classList.toggle("is-active", Number(b.dataset.seedPreset) === manVal);
  });
}

function setCustomSeedMan(man) {
  const clamped = Math.max(100, Math.min(100_000, Math.round(Number(man) || 100)));
  cfg.seedMode = "custom";
  cfg.customSeed = clamped * 10000;
  syncSeedUI();
}

function syncExtraInvestUI() {
  const toggleBtn = document.getElementById("toggle-salary");
  const panel = document.getElementById("extra-invest-panel");
  const readout = document.getElementById("extra-invest-readout");
  const manVal = Math.round(cfg.salaryMonthly / 10000);
  if (toggleBtn) {
    toggleBtn.setAttribute("aria-pressed", String(cfg.salaryOn));
    toggleBtn.textContent = cfg.salaryOn
      ? `매달 추가 투자금 (+${fmtKrw(cfg.salaryMonthly)})`
      : "매달 추가 투자금 입금";
  }
  if (panel) panel.classList.toggle("hidden", !cfg.salaryOn);
  if (readout) readout.textContent = `매달 +${fmtKrw(cfg.salaryMonthly)}`;
  const inp = document.getElementById("extra-invest-input");
  if (inp && document.activeElement !== inp) inp.value = String(manVal);
  document.querySelectorAll("[data-extra-preset]").forEach((b) => {
    b.classList.toggle("is-active", Number(b.dataset.extraPreset) === manVal);
  });
}

function setExtraInvestMan(man) {
  const clamped = Math.max(10, Math.min(10_000, Math.round(Number(man) || 100)));
  cfg.salaryMonthly = clamped * 10000;
  syncExtraInvestUI();
}

function rollSeed() {
  cfg.rolledSeed = SEED_OPTIONS[Math.floor(Math.random() * SEED_OPTIONS.length)];
  syncSeedUI();
}

function initPlayState(deal) {
  const seed = deal.seed_krw;
  return {
    turnIdx: 0, // 0..total_turns-1
    cash: seed,
    shares: 0,
    costBasisKrw: 0,
    costBasisNative: 0,
    totalInvestedSeed: seed,
    peakEquity: seed,
    maxMdd: 0,
    equityCurve: [],
    seedCurve: [],
    stockWeightCurve: [],
    trades: [], // { turnIdx, action, amountKrw, priceNative, priceKrw, turn, hadCash, stockWeightAfter }
    lastQuarterMsg: "",
    lastMoveSummary: null, // { action, amountKrw, prevLabel, equityDeltaKrw }
    prevEquityBeforeTurn: seed
  };
}

function currentEquityKrw(st, turn) {
  const pxKrw = turnPriceKrw(turn);
  return st.cash + st.shares * pxKrw;
}

function isFearTurn(turn) {
  const s = turn.sentiment || {};
  if (s.key === "CNN_FG" && s.value != null && s.value <= 30) return true;
  if (s.key === "VKOSPI" && s.value != null && s.value >= 28) return true;
  if (turn.dd_52w_pct != null && turn.dd_52w_pct <= -18) return true;
  return false;
}

function applyAction(actionKey, opts = {}) {
  if (!roundData || !playState) return false;
  if (ffState.active && !opts.fromFastForward) return false;
  const idx = playState.turnIdx;
  const turn = roundData.turns[idx];
  if (!turn) return false;

  const pxKrw = turnPriceKrw(turn);
  const fx = roundData.currency === "USD" ? (turn.fx || 1300) : 1;
  const fee = cfg.feeOn ? cfg.feeRate : 0;
  const hadCashBefore = playState.cash >= 10000;
  let tradeAmount = 0;

  if (actionKey === "buy100" && playState.cash > 1000) {
    const gross = playState.cash;
    const net = gross * (1 - fee);
    playState.cash = 0;
    playState.shares += net / pxKrw;
    playState.costBasisKrw += gross;
    playState.costBasisNative += gross / fx;
    tradeAmount = gross;
  } else if (actionKey === "buy50" && playState.cash > 1000) {
    const gross = playState.cash * 0.5;
    const net = gross * (1 - fee);
    playState.cash -= gross;
    playState.shares += net / pxKrw;
    playState.costBasisKrw += gross;
    playState.costBasisNative += gross / fx;
    tradeAmount = gross;
  } else if (actionKey === "buy25" && playState.cash > 1000) {
    const gross = playState.cash * 0.25;
    const net = gross * (1 - fee);
    playState.cash -= gross;
    playState.shares += net / pxKrw;
    playState.costBasisKrw += gross;
    playState.costBasisNative += gross / fx;
    tradeAmount = gross;
  } else if (actionKey === "sell30" && playState.shares > 1e-8) {
    const sellShares = playState.shares * 0.3;
    const gross = sellShares * pxKrw;
    const net = gross * (1 - fee);
    playState.shares -= sellShares;
    playState.costBasisKrw *= 0.7;
    playState.costBasisNative *= 0.7;
    playState.cash += net;
    tradeAmount = gross;
  } else if (actionKey === "sell100" && playState.shares > 1e-8) {
    const gross = playState.shares * pxKrw;
    const net = gross * (1 - fee);
    playState.shares = 0;
    playState.costBasisKrw = 0;
    playState.costBasisNative = 0;
    playState.cash += net;
    tradeAmount = gross;
  }

  const eqAfter = currentEquityKrw(playState, turn);
  const stockWeightAfter = eqAfter > 0 ? (playState.shares * pxKrw) / eqAfter : 0;

  playState.trades.push({
    turnIdx: idx,
    action: actionKey,
    amountKrw: tradeAmount,
    priceNative: turn.price,
    priceKrw: pxKrw,
    turn,
    hadCashBefore,
    stockWeightAfter
  });

  if (eqAfter > playState.peakEquity) playState.peakEquity = eqAfter;
  const dd = playState.peakEquity > 0 ? ((eqAfter - playState.peakEquity) / playState.peakEquity) * 100 : 0;
  if (dd < playState.maxMdd) playState.maxMdd = dd;
  playState.equityCurve.push(Math.round(eqAfter));
  playState.seedCurve.push(Math.round(playState.totalInvestedSeed));
  playState.stockWeightCurve.push(stockWeightAfter);

  // Advance to next turn or finish
  if (idx + 1 >= roundData.total_turns) {
    stopFastForward(false);
    finishRound();
    return false;
  }

  playState.turnIdx = idx + 1;
  const nextTurn = roundData.turns[playState.turnIdx];
  // Optional monthly salary injection at start of new month
  if (cfg.salaryOn) {
    playState.cash += cfg.salaryMonthly;
    playState.totalInvestedSeed += cfg.salaryMonthly;
  }
  const eqAtNextStart = currentEquityKrw(playState, nextTurn);
  const marketDeltaKrw = eqAtNextStart - eqAfter - (cfg.salaryOn ? cfg.salaryMonthly : 0);
  playState.lastMoveSummary = {
    action: actionKey,
    amountKrw: tradeAmount,
    prevLabel: turn.label,
    nextLabel: nextTurn.label,
    nextMomPct: nextTurn.mom_pct,
    marketDeltaKrw
  };
  hoveredAction = null;
  hoveredHoldMonths = 0;

  // Quarterly checkpoint message every 3 completed turns (evaluated cleanly on nextTurn using shared B&H model)
  if ((idx + 1) % 3 === 0) {
    const qNo = (idx + 1) / 3;
    const myRetLive = ((eqAtNextStart - playState.totalInvestedSeed) / Math.max(1, playState.totalInvestedSeed)) * 100;
    const bnhPrefix = simulateBenchmarks(playState.turnIdx + 1).bnh;
    const diff = myRetLive - bnhPrefix.returnPct;
    playState.lastQuarterMsg = `${qNo}분기 중간 결산 · 현재 ${fmtPct(myRetLive)} (존버 대비 ${diff >= 0 ? "+" : ""}${diff.toFixed(1)}%p ${diff >= 0 ? "앞서는 중" : "뒤처지는 중"})`;
  } else {
    playState.lastQuarterMsg = "";
  }

  // On final fast-forward tick, unlock controls before rendering so ECharts renders only once
  if (opts.finalFastForwardStep) {
    ffState.active = false;
    ffState.remaining = 0;
    ffState.total = 0;
    ffState.done = 0;
    const stopBtn = document.getElementById("stop-ff-btn");
    if (stopBtn) stopBtn.classList.add("hidden");
  }

  renderActiveTurn(true);

  // Trigger eye-catching chart FX & money-stack pop
  const momArrow = nextTurn.mom_pct >= 0 ? "▲" : "▼";
  if (isBuyAction(actionKey) && tradeAmount > 0) {
    const tag = actionKey === "buy100" ? "몰빵 매수" : actionKey === "buy50" ? "강력 매수" : "분할 매수";
    triggerChartFx("buy", `▲ ${tag} +${fmtKrw(tradeAmount)} · 다음 달 ${fmtPct(nextTurn.mom_pct)} ${momArrow}`, Boolean(nextTurn.vol_shock));
    pulseMoneyStacks();
  } else if (isSellAction(actionKey) && tradeAmount > 0) {
    const tag = actionKey === "sell100" ? "전량 매도" : "부분 매도";
    triggerChartFx("sell", `▼ ${tag} +${fmtKrw(tradeAmount)} 회수 · 다음 달 ${fmtPct(nextTurn.mom_pct)} ${momArrow}`, Boolean(nextTurn.vol_shock));
    pulseMoneyStacks();
  } else if (opts.fromFastForward) {
    const kind = nextTurn.mom_pct >= 0 ? "hold-up" : "hold-down";
    triggerChartFx(
      kind,
      `▶▶ 장기 관망 (${opts.ffStep}/${opts.ffTotal}M) · ${nextTurn.label} ${fmtPct(nextTurn.mom_pct)} ${momArrow}`,
      Boolean(nextTurn.vol_shock)
    );
  } else {
    const kind = nextTurn.mom_pct >= 0 ? "hold-up" : "hold-down";
    triggerChartFx(kind, `관망 이동 · ${nextTurn.label} ${fmtPct(nextTurn.mom_pct)} ${momArrow}`, Boolean(nextTurn.vol_shock));
  }
  return true;
}

function startFastForwardHold(requestedMonths) {
  if (!roundData || !playState || ffState.active) return;
  const remainingToEnd = roundData.total_turns - playState.turnIdx;
  if (remainingToEnd <= 0) return;
  const steps = requestedMonths >= 999 ? remainingToEnd : Math.min(requestedMonths, remainingToEnd);
  if (steps <= 1) {
    applyAction("hold");
    return;
  }

  ffState.active = true;
  ffState.total = steps;
  ffState.remaining = steps;
  ffState.done = 0;
  hoveredAction = null;
  hoveredHoldMonths = 0;

  const stopBtn = document.getElementById("stop-ff-btn");
  if (stopBtn) stopBtn.classList.remove("hidden");

  const stepDelay = steps >= 10 ? 150 : 210;

  const tick = () => {
    if (!ffState.active || !roundData || !playState) return;
    ffState.done += 1;
    ffState.remaining -= 1;
    const isFinalStep = ffState.remaining <= 0;
    const stillGoing = applyAction("hold", {
      fromFastForward: true,
      ffStep: ffState.done,
      ffTotal: ffState.total,
      finalFastForwardStep: isFinalStep
    });
    if (!stillGoing || !ffState.active || isFinalStep) {
      if (ffState.active) stopFastForward(true);
      return;
    }
    ffState.timerId = setTimeout(tick, stepDelay);
  };

  tick();
}

function pctToBills(pct, hasNonZero) {
  const n = Math.max(0, Math.min(10, Math.round(pct / 10)));
  if (n === 0 && hasNonZero && pct > 0.2) return 1;
  return n;
}

function renderMoneyStack(elId, fillClass, baseCount, deltaCount, deltaMode, capText, capClass = "") {
  const el = document.getElementById(elId);
  if (!el) return;
  const totalLayers = 10;
  const clampedBase = Math.max(0, Math.min(totalLayers, baseCount));
  const clampedDelta = Math.max(0, Math.min(totalLayers, deltaCount));
  let html = "";
  for (let i = 0; i < totalLayers; i++) {
    let cls = "money-bill";
    if (deltaMode === "leaving") {
      const keepCount = Math.max(0, clampedBase - clampedDelta);
      if (i < keepCount) cls += ` ${fillClass}`;
      else if (i < clampedBase) cls += " is-leaving";
    } else if (deltaMode === "incoming") {
      const nextCount = Math.min(totalLayers, clampedBase + clampedDelta);
      if (i < clampedBase) cls += ` ${fillClass}`;
      else if (i < nextCount) cls += " is-incoming";
    } else {
      if (i < clampedBase) cls += ` ${fillClass}`;
    }
    html += `<div class="${cls}"></div>`;
  }
  const capCls = capClass ? `money-stack-cap ${capClass}` : "money-stack-cap";
  html += `<span class="${capCls}">${esc(capText)}</span>`;
  el.innerHTML = html;
}

function renderFlowPreview(actionKey) {
  if (!roundData || !playState) return;
  const turn = roundData.turns[playState.turnIdx];
  const pxKrw = turnPriceKrw(turn);
  const stockVal = playState.shares * pxKrw;
  const cash = playState.cash;
  const totalEq = Math.max(1, cash + stockVal);
  const baseCashPct = (cash / totalEq) * 100;
  const baseStockPct = (stockVal / totalEq) * 100;
  const cashBills = pctToBills(baseCashPct, cash >= 10000);
  const stockBills = pctToBills(baseStockPct, stockVal >= 1000);

  const tankCash = document.getElementById("tank-cash");
  const tankStock = document.getElementById("tank-stock");
  const bridge = document.getElementById("flow-bridge");
  const arrowEl = document.getElementById("flow-arrow");
  const amtEl = document.getElementById("flow-amt");
  const capEl = document.getElementById("flow-caption");

  tankCash.classList.remove("is-glow-in", "is-glow-out");
  tankStock.classList.remove("is-glow-in", "is-glow-out");
  bridge.classList.remove("flow-buy", "flow-sell");

  if (ffState.active) {
    renderMoneyStack("stack-cash", "is-cash-fill", cashBills, 0, "none", `${Math.round(baseCashPct)}%`);
    renderMoneyStack("stack-stock", "is-stock-fill", stockBills, 0, "none", `${Math.round(baseStockPct)}%`);
    arrowEl.textContent = `▶▶ 장기 관망 (${ffState.done}/${ffState.total}M)`;
    amtEl.textContent = "자동 진행 중";
    capEl.textContent = "중간에 매매하려면 아래 관망 중단 또는 Space 키를 누르세요";
    return;
  }

  if (hoveredHoldMonths > 0) {
    renderMoneyStack("stack-cash", "is-cash-fill", cashBills, 0, "none", `${Math.round(baseCashPct)}%`);
    renderMoneyStack("stack-stock", "is-stock-fill", stockBills, 0, "none", `${Math.round(baseStockPct)}%`);
    const rem = roundData.total_turns - playState.turnIdx;
    const steps = hoveredHoldMonths >= 999 ? rem : Math.min(hoveredHoldMonths, rem);
    const targetIdx = playState.turnIdx + steps;
    if (targetIdx >= roundData.total_turns) {
      arrowEl.textContent = `▶▶ ${steps}개월 장기 관망`;
      amtEl.textContent = "최종 결산까지 이동";
      capEl.textContent = `${turn.label}부터 남은 기간을 보유 상태로 자동 재생합니다`;
    } else {
      const targetTurn = roundData.turns[targetIdx];
      arrowEl.textContent = `▶▶ ${steps}개월 장기 관망`;
      amtEl.textContent = `${turn.label} → ${targetTurn.label}`;
      capEl.textContent = "한 달씩 차트가 이어지며 진행되고 언제든 중단할 수 있습니다";
    }
    return;
  }

  if (!actionKey || actionKey === "hold") {
    renderMoneyStack("stack-cash", "is-cash-fill", cashBills, 0, "none", `${Math.round(baseCashPct)}%`);
    renderMoneyStack("stack-stock", "is-stock-fill", stockBills, 0, "none", `${Math.round(baseStockPct)}%`);

    if (actionKey === "hold") {
      arrowEl.textContent = "❚❚ 1개월 관망";
      amtEl.textContent = "자금 이동 없음";
      capEl.textContent = "현금과 주식 스택을 유지하고 다음 달 카드를 엽니다";
    } else if (playState.lastMoveSummary && playState.lastMoveSummary.amountKrw > 0) {
      const lm = playState.lastMoveSummary;
      const isB = isBuyAction(lm.action);
      bridge.classList.add(isB ? "flow-buy" : "flow-sell");
      arrowEl.textContent = isB ? "현금 ━━▶ 주식" : "현금 ◀━━ 주식";
      amtEl.textContent = `${isB ? "+" : "-"}${fmtKrw(lm.amountKrw)}`;
      capEl.textContent = `${lm.prevLabel} ${lm.action === "buy100" ? "몰빵 매수" : isB ? "매수 투입" : "매도 회수"} 완료`;
    } else {
      arrowEl.textContent = "현금 ⇄ 주식";
      amtEl.textContent = "선택 대기";
      capEl.textContent = "카드를 올리거나 선택하면 지폐 스택 이동이 표시됩니다";
    }
    return;
  }

  if (isBuyAction(actionKey) && cash >= 10000) {
    const ratio = actionKey === "buy100" ? 1.0 : actionKey === "buy50" ? 0.5 : 0.25;
    const moveKrw = cash * ratio;
    const movePct = (moveKrw / totalEq) * 100;
    const nextCashPct = Math.max(0, baseCashPct - movePct);
    const nextStockPct = Math.min(100, baseStockPct + movePct);
    const moveBills =
      actionKey === "buy100"
        ? Math.max(1, cashBills)
        : Math.max(1, Math.min(cashBills || 1, Math.round(movePct / 10)));

    tankCash.classList.add("is-glow-out");
    tankStock.classList.add("is-glow-in");
    bridge.classList.add("flow-buy");
    arrowEl.textContent = "현금 ━━▶ 주식";
    amtEl.textContent = actionKey === "buy100" ? `+${fmtKrw(moveKrw)} 몰빵` : `+${fmtKrw(moveKrw)} 투입`;
    capEl.textContent = `주식 비중 ${Math.round(baseStockPct)}% → ${Math.round(nextStockPct)}%`;

    renderMoneyStack("stack-cash", "is-cash-fill", cashBills, moveBills, "leaving", `→${Math.round(nextCashPct)}%`, "is-down");
    renderMoneyStack("stack-stock", "is-stock-fill", stockBills, moveBills, "incoming", `→${Math.round(nextStockPct)}%`, "is-up");
    return;
  }

  if ((actionKey === "sell30" || actionKey === "sell100") && stockVal >= 1000) {
    const ratio = actionKey === "sell30" ? 0.3 : 1.0;
    const moveKrw = stockVal * ratio;
    const movePct = (moveKrw / totalEq) * 100;
    const nextStockPct = Math.max(0, baseStockPct - movePct);
    const nextCashPct = Math.min(100, baseCashPct + movePct);
    const moveBills =
      actionKey === "sell100"
        ? Math.max(1, stockBills)
        : Math.max(1, Math.min(stockBills || 1, Math.round(movePct / 10)));

    tankCash.classList.add("is-glow-in");
    tankStock.classList.add("is-glow-out");
    bridge.classList.add("flow-sell");
    arrowEl.textContent = "현금 ◀━━ 주식";
    amtEl.textContent = `+${fmtKrw(moveKrw)} 회수`;
    capEl.textContent = `현금 비중 ${Math.round(baseCashPct)}% → ${Math.round(nextCashPct)}%`;

    renderMoneyStack("stack-cash", "is-cash-fill", cashBills, moveBills, "incoming", `→${Math.round(nextCashPct)}%`, "is-up");
    renderMoneyStack("stack-stock", "is-stock-fill", stockBills, moveBills, "leaving", `→${Math.round(nextStockPct)}%`, "is-down");
    return;
  }

  renderFlowPreview(null);
}

function renderTradeLogStrip() {
  const wrap = document.getElementById("trade-log-strip");
  const pills = document.getElementById("trade-log-pills");
  const cnt = document.getElementById("trade-log-count");
  if (!wrap || !pills) return;
  if (!playState || !playState.trades.length) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  cnt.textContent = `${playState.trades.length}개월 기록`;
  // Collapse consecutive hold turns into compact range pills
  const items = [];
  playState.trades.forEach((tr) => {
    if (tr.action === "hold" && items.length && items[items.length - 1].kind === "hold") {
      const prev = items[items.length - 1];
      prev.endTurn = tr.turn.turn;
      prev.count += 1;
    } else if (tr.action === "hold") {
      items.push({ kind: "hold", startTurn: tr.turn.turn, endTurn: tr.turn.turn, count: 1 });
    } else {
      items.push({ kind: "trade", tr });
    }
  });
  pills.innerHTML = items
    .map((it) => {
      if (it.kind === "hold") {
        const label =
          it.count > 1 ? `${it.startTurn}~${it.endTurn}월 관망 (${it.count}M)` : `${it.startTurn}월 관망`;
        return `<span class="trade-pill">${esc(label)}</span>`;
      }
      const tr = it.tr;
      const mo = `${tr.turn.turn}월`;
      if (tr.action === "buy100") {
        return `<span class="trade-pill is-buy">${mo} ⚡ 몰빵 +${esc(fmtKrw(tr.amountKrw))}</span>`;
      }
      if (isBuyAction(tr.action)) {
        return `<span class="trade-pill is-buy">${mo} ▲ +${esc(fmtKrw(tr.amountKrw))}</span>`;
      }
      if (isSellAction(tr.action)) {
        return `<span class="trade-pill is-sell">${mo} ▼ -${esc(fmtKrw(tr.amountKrw))}</span>`;
      }
      return `<span class="trade-pill">${mo} 관망</span>`;
    })
    .join("");
  pills.scrollLeft = pills.scrollWidth;
}

function renderActiveTurn(animate = false) {
  const idx = playState.turnIdx;
  const turn = roundData.turns[idx];
  const pxKrw = turnPriceKrw(turn);
  const stockVal = playState.shares * pxKrw;
  const totalEq = playState.cash + stockVal;
  const retPct = ((totalEq - playState.totalInvestedSeed) / playState.totalInvestedSeed) * 100;
  const stockWeight = totalEq > 0 ? Math.round((stockVal / totalEq) * 100) : 0;
  const cashWeight = 100 - stockWeight;

  // Update peak & live MDD for current price
  const livePeak = Math.max(playState.peakEquity, totalEq);
  const liveDd = livePeak > 0 ? ((totalEq - livePeak) / livePeak) * 100 : 0;
  const shownMdd = Math.min(playState.maxMdd, liveDd);

  // Top HUD Bar
  document.getElementById("card-code").textContent = `블라인드 ${roundData.blind_code}`;
  document.getElementById("card-hint").textContent = roundData.blind_hint;
  document.getElementById("hud-turn").textContent = turn.label;
  document.getElementById("hud-turn-sub").textContent = `${turn.turn} / ${roundData.total_turns}턴`;
  document.getElementById("hud-progress-fill").style.width = `${Math.round((turn.turn / roundData.total_turns) * 100)}%`;
  const mddEl = document.getElementById("hud-mdd-inline");
  mddEl.textContent = `MDD ${fmtPct(shownMdd)}`;
  mddEl.style.color = shownMdd <= -15 ? "var(--expensive)" : "var(--text-muted)";

  document.getElementById("hud-equity").textContent = fmtKrw(totalEq);
  const retBadge = document.getElementById("hud-return-badge");
  retBadge.textContent = `${fmtPct(retPct)}`;
  retBadge.className = `stage-delta-badge ${retPct >= 0 ? "is-up" : "is-down"}`;

  // Last month P&L delta pop badge
  const momDeltaBadge = document.getElementById("hud-mom-delta");
  const lm = playState.lastMoveSummary;
  if (lm && Math.abs(lm.marketDeltaKrw) >= 10000) {
    const up = lm.marketDeltaKrw >= 0;
    momDeltaBadge.textContent = `이달 ${up ? "+" : ""}${fmtKrw(lm.marketDeltaKrw)} ${up ? "▲" : "▼"}`;
    momDeltaBadge.className = `stage-delta-badge ${up ? "is-up" : "is-down"}`;
    if (animate) {
      void momDeltaBadge.offsetWidth;
      momDeltaBadge.classList.add("is-pop");
    }
    momDeltaBadge.classList.remove("hidden");
  } else {
    momDeltaBadge.classList.add("hidden");
  }

  // Dual Money Tanks (inside Unified Trading Cockpit below chart)
  document.getElementById("tank-cash-amt").textContent = fmtKrw(playState.cash);
  document.getElementById("tank-cash-sub").textContent =
    cfg.salaryOn && idx > 0
      ? `원금 ${fmtKrw(playState.totalInvestedSeed)} (추가 투자금 +${fmtKrw(cfg.salaryMonthly)} 반영)`
      : `투입 원금 ${fmtKrw(playState.totalInvestedSeed)}`;

  const unrealKrw = stockVal - playState.costBasisKrw;
  const unrealPct = playState.costBasisKrw > 0 ? (unrealKrw / playState.costBasisKrw) * 100 : 0;
  document.getElementById("tank-stock-amt").textContent = fmtKrw(stockVal);
  const stockSubEl = document.getElementById("tank-stock-sub");
  if (playState.shares > 1e-8) {
    stockSubEl.innerHTML = `원화 평가손익 <strong style="color:${unrealKrw >= 0 ? "var(--cheap)" : "var(--expensive)"}">${unrealKrw >= 0 ? "+" : ""}${esc(fmtKrw(unrealKrw))} (${esc(fmtPct(unrealPct))})</strong>`;
  } else {
    stockSubEl.textContent = "아직 보유한 주식이 없습니다";
  }

  renderFlowPreview(hoveredAction);
  renderTradeLogStrip();

  const avgNative =
    playState.shares > 1e-8 && playState.costBasisNative > 0
      ? playState.costBasisNative / playState.shares
      : null;

  // Hero Chart Card (fixed height, zero layout shift)
  const cardEl = document.getElementById("turn-card");
  cardEl.classList.toggle("is-shock", Boolean(turn.vol_shock));

  const pxPill = document.getElementById("card-price-pill");
  pxPill.textContent = `현재가 ${fmtNativePrice(turn.price, roundData.currency)}`;

  const momPill = document.getElementById("card-mom-pill");
  momPill.textContent = `전월 대비 ${fmtPct(turn.mom_pct)}`;
  momPill.className = `turn-stat-pill ${turn.mom_pct >= 0 ? "is-up" : "is-down"}`;

  const ddPill = document.getElementById("card-dd-pill");
  ddPill.textContent = `1년 고점 대비 ${fmtPct(turn.dd_52w_pct)}`;
  ddPill.className = `turn-stat-pill ${turn.dd_52w_pct <= -15 ? "is-down" : ""}`;

  // Floating market clue / shock / quarter toast inside chart (never shifts layout!)
  if (animate) {
    showChartClueToast(turn, playState.lastQuarterMsg, ffState.active);
  }

  // 3 Compact Inline Macro & Sentiment Chips
  const sent = turn.sentiment || {};
  let sentStr = turn.dd_52w_pct <= -25 ? `집계 전 (침체 ${fmtPct(turn.dd_52w_pct)})` : `집계 전 (고점 대비 ${fmtPct(turn.dd_52w_pct)})`;
  if (sent.value != null) {
    if (sent.key === "CNN_FG") {
      const tag = sent.value <= 25 ? "극단 공포" : sent.value <= 45 ? "공포" : sent.value >= 75 ? "극단 탐욕" : sent.value >= 55 ? "탐욕" : "중립";
      sentStr = `공포·탐욕 ${Math.round(sent.value)} (${tag})`;
    } else {
      const tag = sent.value >= 30 ? "극단 공포" : sent.value >= 22 ? "경계" : "안정";
      sentStr = `VKOSPI ${sent.value.toFixed(1)} (${tag})`;
    }
  }
  const mac = turn.macro || {};
  const ratesStr = `${mac.fedfunds != null ? `기준 ${mac.fedfunds.toFixed(2)}%` : "기준 -"} · ${mac.us10y != null ? `10Y ${mac.us10y.toFixed(2)}%` : "10Y -"}`;
  const commStr = `${mac.wti != null ? `$${mac.wti.toFixed(0)}` : "-"} · ${mac.usdkrw != null ? `${Math.round(mac.usdkrw).toLocaleString("en-US")}원` : "-"}`;

  document.getElementById("clue-sent").textContent = sentStr;
  document.getElementById("clue-rates").textContent = ratesStr;
  document.getElementById("clue-comm").textContent = commStr;

  // Action Deck Previews & Disabled states
  const hasCash = playState.cash >= 10000;
  const hasShares = playState.shares > 1e-8;
  const locked = ffState.active;
  const remainingTurns = roundData.total_turns - playState.turnIdx;

  document.getElementById("act-buy100").disabled = locked || !hasCash;
  document.getElementById("act-buy50").disabled = locked || !hasCash;
  document.getElementById("act-buy25").disabled = locked || !hasCash;
  document.getElementById("act-hold").disabled = locked;
  document.getElementById("act-sell30").disabled = locked || !hasShares;
  document.getElementById("act-sell100").disabled = locked || !hasShares;

  document.querySelectorAll(".hold-skip-btn").forEach((btn) => {
    const m = Number(btn.dataset.holdMonths || 0);
    if (locked || remainingTurns <= 1) {
      btn.disabled = true;
    } else if (m >= 999) {
      btn.disabled = false;
    } else {
      btn.disabled = remainingTurns < m;
    }
  });

  document.getElementById("act-buy100-pv").textContent = hasCash ? `+${fmtKrw(playState.cash)}` : "현금 부족";
  document.getElementById("act-buy50-pv").textContent = hasCash ? `+${fmtKrw(playState.cash * 0.5)}` : "현금 부족";
  document.getElementById("act-buy25-pv").textContent = hasCash ? `+${fmtKrw(playState.cash * 0.25)}` : "현금 부족";
  document.getElementById("act-hold-pv").textContent = locked ? `관망 중 (${ffState.done}/${ffState.total}M)` : "1개월 이동";
  document.getElementById("act-sell30-pv").textContent = hasShares ? `-${fmtKrw(stockVal * 0.3)}` : "보유 없음";
  document.getElementById("act-sell100-pv").textContent = hasShares ? `-${fmtKrw(stockVal)}` : "보유 없음";

  renderLiveChart(avgNative);
}

function renderLiveChart(avgNative) {
  if (!window.echarts || !roundData || !playState) return;
  const el = document.getElementById("game-live-chart");
  attachMobileScrollGuard(el, "gameLive");

  const needInit = !liveChart || liveChartInitMode !== liveChartMode;
  if (needInit) {
    resetLiveChartInstance();
    liveChart = window.echarts.init(el, null, { renderer: "canvas", useDirtyRect: false });
    liveChartInitMode = liveChartMode;
  }

  const p = getColors();
  const warm = roundData.warmup_prices || [];
  const revealed = roundData.turns.slice(0, playState.turnIdx + 1);
  const latestTurn = revealed[revealed.length - 1];
  const animMs = ffState.active ? 160 : 420;

  if (liveChartMode === "equity") {
    const eqLabels = revealed.map((t) => t.label);
    const liveEqVal = Math.round(currentEquityKrw(playState, latestTurn));
    const eqData = playState.equityCurve.concat([liveEqVal]);
    const seedData = playState.seedCurve.concat([Math.round(playState.totalInvestedSeed)]);
    const eqBeaconColor = liveEqVal >= playState.totalInvestedSeed ? p.cheap : p.expensive;
    liveChart.setOption(
      {
        animation: true,
        animationDuration: animMs,
        animationDurationUpdate: animMs,
        animationEasing: "cubicOut",
        animationEasingUpdate: "cubicOut",
        backgroundColor: p.surface,
        tooltip: {
          trigger: "axis",
          confine: true,
          backgroundColor: p.surface,
          borderColor: p.border,
          borderWidth: 1,
          textStyle: { color: p.text, fontSize: 11.5, fontFamily: p.mono },
          valueFormatter: (v) => fmtKrw(v)
        },
        legend: { top: 0, left: "center", textStyle: { color: p.textMuted, fontSize: 11 } },
        grid: { left: 66, right: 20, top: 34, bottom: 26 },
        xAxis: { type: "category", data: eqLabels, axisLabel: { color: p.textMuted, fontSize: 10, hideOverlap: true } },
        yAxis: {
          type: "value",
          scale: true,
          axisLabel: { color: p.textMuted, fontSize: 10, formatter: (v) => fmtKrw(v).replace("원", "") },
          splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
        },
        series: [
          {
            id: "eq-line",
            name: "내 총 평가자산",
            type: "line",
            data: eqData,
            showSymbol: true,
            symbolSize: 5,
            smooth: 0.14,
            lineStyle: { color: p.accent, width: 2.3 },
            itemStyle: { color: p.accent },
            areaStyle: { color: p.accent, opacity: p.dark ? 0.15 : 0.1 }
          },
          {
            id: "seed-line",
            name: "투입 원금",
            type: "line",
            data: seedData,
            showSymbol: false,
            lineStyle: { color: p.textMuted, width: 1.4, type: "dashed" },
            itemStyle: { color: p.textMuted }
          },
          {
            id: "eq-beacon",
            name: "현재 자산",
            type: "effectScatter",
            silent: true,
            tooltip: { show: false },
            z: 8,
            symbolSize: 9,
            showEffectOn: "render",
            rippleEffect: { scale: 4.2, number: 2, period: 1.8, brushType: "stroke" },
            itemStyle: { color: eqBeaconColor, shadowBlur: 8, shadowColor: eqBeaconColor },
            data: [[eqLabels.length - 1, liveEqVal]]
          }
        ]
      },
      { notMerge: needInit }
    );
    return;
  }

  const labels = warm.map((_, i) => `-${warm.length - i}M`).concat(revealed.map((t) => t.label));
  const prices = warm.concat(revealed.map((t) => t.price));

  const buyPts = [];
  const sellPts = [];
  playState.trades.forEach((tr) => {
    const xIdx = warm.length + tr.turnIdx;
    if (isBuyAction(tr.action)) {
      buyPts.push({
        value: [xIdx, tr.priceNative],
        symbolSize: tr.action === "buy100" ? 14 : 11
      });
    } else if (isSellAction(tr.action)) {
      sellPts.push({
        value: [xIdx, tr.priceNative],
        symbolSize: tr.action === "sell100" ? 14 : 11
      });
    }
  });

  // Dynamic shockwave ripple on the most recent executed Buy/Sell trade
  const lastTrade = playState.trades.length ? playState.trades[playState.trades.length - 1] : null;
  const ripplePts = [];
  let rippleColor = p.accent;
  if (lastTrade && (isBuyAction(lastTrade.action) || isSellAction(lastTrade.action)) && lastTrade.amountKrw > 0) {
    rippleColor = isBuyAction(lastTrade.action) ? p.cheap : p.expensive;
    ripplePts.push([warm.length + lastTrade.turnIdx, lastTrade.priceNative]);
  }

  // Always-live pulsing leading-edge beacon on the newest price point
  const headX = labels.length - 1;
  const headY = prices[prices.length - 1];
  const headColor = latestTurn.mom_pct > 0 ? p.cheap : latestTurn.mom_pct < 0 ? p.expensive : p.accent;

  const markLines = [
    {
      xAxis: warm.length,
      lineStyle: { color: p.border, type: "dashed", width: 1 },
      label: {
        formatter: "게임 시작",
        position: "insideStartBottom",
        distance: [0, 4],
        color: p.textMuted,
        backgroundColor: p.surface,
        padding: [1, 4],
        borderRadius: 3,
        fontSize: 10
      }
    }
  ];
  if (avgNative != null && Number.isFinite(avgNative)) {
    markLines.push({
      yAxis: Number(avgNative.toFixed(4)),
      lineStyle: { color: p.warn, type: "dashed", width: 1.4 },
      label: {
        formatter: `내 평단 ${fmtNativePrice(avgNative, roundData.currency)}`,
        position: "insideStartTop",
        color: p.warn,
        backgroundColor: p.surface,
        padding: [1, 5],
        borderRadius: 3,
        fontSize: 10,
        fontFamily: p.mono
      }
    });
  }

  liveChart.setOption(
    {
      animation: true,
      animationDuration: animMs,
      animationDurationUpdate: animMs,
      animationEasing: "cubicOut",
      animationEasingUpdate: "cubicOut",
      backgroundColor: p.surface,
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: p.surface,
        borderColor: p.border,
        borderWidth: 1,
        textStyle: { color: p.text, fontSize: 11.5, fontFamily: p.mono },
        valueFormatter: (v) => fmtNativePrice(v, roundData.currency)
      },
      grid: window.innerWidth <= 640
        ? { left: 42, right: 12, top: 28, bottom: 22 }
        : { left: 54, right: 22, top: 38, bottom: 26 },
      xAxis: {
        type: "category",
        data: labels,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: { color: p.textMuted, fontSize: 10, hideOverlap: true }
      },
      yAxis: {
        type: "value",
        scale: true,
        axisLabel: {
          color: p.textMuted,
          fontSize: 10,
          formatter: (v) => (roundData.currency === "KRW" ? `${Math.round(v / 1000)}k` : `$${v}`)
        },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      series: [
        {
          id: "price-line",
          name: "주가",
          type: "line",
          data: prices,
          showSymbol: false,
          smooth: 0.12,
          lineStyle: { color: p.accent, width: 2.2 },
          itemStyle: { color: p.accent },
          areaStyle: { color: p.accent, opacity: p.dark ? 0.13 : 0.09 },
          markLine: { silent: true, symbol: "none", animation: true, data: markLines }
        },
        {
          id: "buy-marks",
          name: "매수",
          type: "scatter",
          z: 6,
          symbol: "triangle",
          symbolSize: 11,
          itemStyle: { color: p.cheap, borderColor: p.surface, borderWidth: 1.2 },
          data: buyPts
        },
        {
          id: "sell-marks",
          name: "매도",
          type: "scatter",
          z: 6,
          symbol: "triangle",
          symbolRotate: 180,
          symbolSize: 11,
          itemStyle: { color: p.expensive, borderColor: p.surface, borderWidth: 1.2 },
          data: sellPts
        },
        {
          id: "trade-ripple",
          name: "최근 체결 파동",
          type: "effectScatter",
          silent: true,
          tooltip: { show: false },
          z: 7,
          symbolSize: 11,
          showEffectOn: "render",
          rippleEffect: { scale: 5.5, number: 3, period: 1.5, brushType: "stroke" },
          itemStyle: { color: rippleColor, shadowBlur: 10, shadowColor: rippleColor },
          data: ripplePts
        },
        {
          id: "head-beacon",
          name: "현재 시점",
          type: "effectScatter",
          silent: true,
          tooltip: { show: false },
          z: 8,
          symbolSize: 8.5,
          showEffectOn: "render",
          rippleEffect: { scale: 3.6, number: 2, period: 1.9, brushType: "fill" },
          itemStyle: { color: headColor, borderColor: p.surface, borderWidth: 1.5, shadowBlur: 8, shadowColor: headColor },
          data: [[headX, headY]]
        }
      ]
    },
    { notMerge: needInit }
  );
}

function simulateBenchmarks(limitTurns = null) {
  const allTurns = roundData.turns;
  const fullN = allTurns.length;
  const n = limitTurns != null ? Math.max(1, Math.min(fullN, limitTurns)) : fullN;
  const turns = allTurns.slice(0, n);
  const seed = roundData.seed_krw;
  const fee = cfg.feeOn ? cfg.feeRate : 0;
  const sal = cfg.salaryOn ? cfg.salaryMonthly : 0;
  const totalIn = seed + sal * (n - 1);

  const runSim = (mode) => {
    let cash = seed;
    let shares = 0;
    let peak = seed;
    let mdd = 0;
    const curve = [];
    const baseSlice = seed / fullN;

    for (let i = 0; i < n; i++) {
      if (i > 0 && sal > 0) cash += sal;
      const pxKrw = turnPriceKrw(turns[i]);
      let invest = 0;
      if (mode === "bnh") {
        invest = cash;
      } else if (mode === "dca") {
        invest = Math.min(cash, i === fullN - 1 ? cash : baseSlice + (i > 0 ? sal : 0));
      } else if (mode === "fear2x") {
        const mult = isFearTurn(turns[i]) ? 2.0 : 0.85;
        invest = Math.min(cash, i === fullN - 1 ? cash : baseSlice * mult + (i > 0 ? sal : 0));
      }
      if (invest > 0) {
        cash -= invest;
        shares += (invest * (1 - fee)) / pxKrw;
      }
      const eq = cash + shares * pxKrw;
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? ((eq - peak) / peak) * 100 : 0;
      if (dd < mdd) mdd = dd;
      curve.push(Math.round(eq));
    }
    const finalEq = curve[curve.length - 1];
    return {
      finalKrw: finalEq,
      returnPct: ((finalEq - totalIn) / totalIn) * 100,
      mddPct: mdd,
      curve
    };
  };

  return {
    bnh: runSim("bnh"),
    dca: runSim("dca"),
    fear2x: runSim("fear2x")
  };
}

function computeStrategyRanks(cards) {
  const sorted = cards.slice().sort((a, b) => b.st.returnPct - a.st.returnPct);
  let prevRet = null;
  let prevRank = 1;
  sorted.forEach((c, idx) => {
    if (prevRet !== null && Math.abs(c.st.returnPct - prevRet) < 0.05) {
      c.rank = prevRank;
    } else {
      c.rank = idx + 1;
      prevRank = c.rank;
      prevRet = c.st.returnPct;
    }
  });
  return sorted;
}

function diagnoseHabits(myStats, benches) {
  const trades = playState.trades;
  const buys = trades.filter((t) => isBuyAction(t.action));
  const sells = trades.filter((t) => isSellAction(t.action));
  const activeCount = buys.length + sells.length;
  const weights = playState.stockWeightCurve || [];
  const avgStockWeight = weights.length
    ? weights.reduce((acc, w) => acc + w, 0) / weights.length
    : 0;
  const noMeaningfulExposure = buys.length === 0 || avgStockWeight < 0.15;

  // 1. Fear response (credits buying in fear OR holding >=80% stock without panic-selling when cash is already deployed)
  const fearTurns = trades.filter((t) => isFearTurn(t.turn));
  const fearBuys = fearTurns.filter((t) => isBuyAction(t.action)).length;
  const fearHeldFull = fearTurns.filter((t) => t.action === "hold" && !t.hadCashBefore && t.stockWeightAfter >= 0.8).length;
  const fearSells = fearTurns.filter((t) => isSellAction(t.action)).length;
  let fearScore = 65;
  let fearText = "이번 기간에는 뚜렷한 극단 공포 구간이 적어 중립 점수를 부여했습니다.";
  if (noMeaningfulExposure) {
    fearScore = 45;
    fearText = "주식 비중이 거의 없어 공포 구간 대응을 평가하기 어려웠습니다.";
  } else if (fearTurns.length > 0) {
    const positiveMoves = fearBuys + fearHeldFull * 0.7;
    fearScore = Math.max(15, Math.min(100, Math.round(60 + (positiveMoves / fearTurns.length) * 42 - (fearSells / fearTurns.length) * 52)));
    fearText =
      fearHeldFull > 0 && fearBuys === 0
        ? `공포·급락 구간 ${fearTurns.length}번 중 매도 없이 ${fearHeldFull}번 만기 보유로 버텼습니다(매도 ${fearSells}번).`
        : `공포·급락 구간 ${fearTurns.length}번 중 ${fearBuys}번 매수, ${fearSells}번 매도했습니다.`;
  }

  // 2. Anti-FOMO (resist chasing +10% spike months)
  const spikeBuys = buys.filter((t) => t.turn.mom_pct >= 10).length;
  let fomoScore = 50;
  let fomoText = "매수를 실행하지 않아 추격 매수 여부를 평가할 수 없습니다.";
  if (buys.length > 0) {
    fomoScore = Math.max(15, Math.round(100 - (spikeBuys / buys.length) * 95));
    fomoText = `총 ${buys.length}번 매수 중 전월 +10% 이상 급등한 달 추격 매수는 ${spikeBuys}번이었습니다.`;
  }

  // 3. Discipline / Low overtrading
  const turnRatio = activeCount / roundData.total_turns;
  let discScore = noMeaningfulExposure
    ? 50
    : Math.max(20, Math.min(100, Math.round(100 - Math.max(0, turnRatio - 0.35) * 120)));
  const discText = noMeaningfulExposure
    ? `전체 ${roundData.total_turns}개월 동안 평균 주식 비중이 ${Math.round(avgStockWeight * 100)}%에 머물렀습니다.`
    : `전체 ${roundData.total_turns}개월 동안 총 ${activeCount}번(매수 ${buys.length} · 매도 ${sells.length}), 평균 주식 비중 ${Math.round(avgStockWeight * 100)}%로 운용했습니다.`;

  // 4. Drawdown endurance (real exposure required to earn endurance credit)
  const panicCut = sells.filter((t) => t.turn.dd_52w_pct <= -18).length;
  let endurScore = 35;
  let endurText = "주식을 거의 보유하지 않아 하락장 인내 테스트가 이뤄지지 않았습니다.";
  if (!noMeaningfulExposure) {
    endurScore = Math.max(20, Math.min(100, Math.round(85 - panicCut * 25 + (myStats.mddPct > benches.bnh.mddPct + 5 ? 12 : 0))));
    endurText =
      panicCut > 0
        ? `고점 대비 -18% 이상 하락한 구간에서 ${panicCut}번 매도했습니다. 내 최대 낙폭은 ${fmtPct(myStats.mddPct)}였습니다.`
        : `큰 하락 구간에서 공포 투매 없이 버텼습니다. 내 최대 낙폭은 ${fmtPct(myStats.mddPct)}였습니다.`;
  }

  // Persona classification (based on true average stock exposure, not ending-turn cash)
  let persona = "균형 잡힌 분할 투자자";
  let personaDesc = "과도한 매매와 추격 매수를 피하면서 안정적으로 비중을 조절했습니다.";
  const neverBought = buys.length === 0 || avgStockWeight < 0.25;
  if (neverBought) {
    persona = "현금 수호자";
    personaDesc = `기간 평균 주식 비중이 ${Math.round(avgStockWeight * 100)}%로 현금을 주로 쥐고 있었습니다. 분할 매수 규칙을 정해 두면 진입 부담이 줄어듭니다.`;
  } else if (fearScore >= 80 && myStats.returnPct >= benches.bnh.returnPct) {
    persona = "강철 멘탈 역발상 투자자";
    personaDesc = "공포·급락 구간에서 과감히 모아 첫날 몰빵 보유 전략마저 이겼습니다. 흔들리지 않는 기준을 잘 지켰습니다.";
  } else if (myStats.mddPct > benches.bnh.mddPct + 8 && myStats.returnPct >= benches.dca.returnPct) {
    persona = "분할 타이밍 스나이퍼";
    personaDesc = "종목 변동성 대비 계좌 최대 낙폭을 크게 줄이면서도 탄탄한 수익을 거뒀습니다. 리스크 관리 감각이 돋보입니다.";
  } else if (fomoScore <= 55 && spikeBuys >= 2) {
    persona = "고점 추격자 (FOMO 주의)";
    personaDesc = "주가가 크게 오른 직후 따라 사는 경향이 나타났습니다. 급등 달에는 관망하고 눌림목·공포 구간을 기다리는 연습이 효과적입니다.";
  } else if (turnRatio >= 0.65 && myStats.returnPct < benches.dca.returnPct) {
    persona = "과속 단타 운전자";
    personaDesc = "잦은 매매가 오히려 수익률을 깎아 먹어 기계적 정액 적립보다 낮은 성적이 나왔습니다. 매매 횟수를 절반으로 줄여 보세요.";
  } else if (sells.length === 0 && buys.length >= 1) {
    persona = "우직한 장기 보유가";
    personaDesc = "한 번 담은 주식을 흔들리지 않고 끝까지 들고 갔습니다. 분할 매수 타이밍만 공포 구간에 맞추면 더 강해집니다.";
  }

  return {
    persona,
    personaDesc,
    pillars: [
      { title: "공포 대응력", score: fearScore, detail: fearText },
      { title: "추격 매수 자제 (반 FOMO)", score: fomoScore, detail: fomoText },
      { title: "매매 절제력", score: discScore, detail: discText },
      { title: "하락 인내력", score: endurScore, detail: endurText }
    ]
  };
}

function buildAftermathNote(af, myStats) {
  if (!af || !af.months || af.latest_pct === null || af.latest_pct === undefined) {
    return "방금 마친 구간이 가장 최근 달이라 종료 이후 추가 주가 데이터가 없습니다.";
  }
  const yrs = (af.months / 12).toFixed(1).replace(/\.0$/, "");
  const lastTurn = roundData.turns[roundData.turns.length - 1];
  const endStockKrw = playState.shares * turnPriceKrw(lastTurn);
  const priceRatio = 1 + af.latest_pct / 100;
  const fxFactor =
    roundData.currency === "USD" && af.latest_fx && lastTurn.fx
      ? af.latest_fx / lastTurn.fx
      : 1;
  const totalKrwRatio = priceRatio * fxFactor;
  const fxTag = roundData.currency === "USD" ? "(환율 변동 반영)" : "";
  const rangeStr =
    af.peak_pct != null && af.trough_pct != null
      ? ` (이후 최고 ${fmtPct(af.peak_pct)} · 최저 ${fmtPct(af.trough_pct)})`
      : "";
  if (endStockKrw >= 100000) {
    const projected = Math.round(endStockKrw * totalKrwRatio);
    return `종료 후 ${yrs}년(${af.months}개월) 동안 주가가 ${fmtPct(af.latest_pct)} 움직였습니다${rangeStr}. 종료 시점 보유 주식(${fmtKrw(endStockKrw)})을 ${af.latest_date}까지 계속 들고 있었다면 약 ${fmtKrw(projected)}${fxTag}이 되었을 흐름입니다.`;
  }
  const projectedAll = Math.round(myStats.finalKrw * totalKrwRatio);
  return `종료 후 ${yrs}년(${af.months}개월) 동안 주가가 ${fmtPct(af.latest_pct)} 움직였습니다${rangeStr}. 종료 자산(${fmtKrw(myStats.finalKrw)})을 이 종목에 그대로 두었다면 ${af.latest_date} 기준 약 ${fmtKrw(projectedAll)}${fxTag} 수준입니다.`;
}

function renderAftermathPillsHtml(af) {
  if (!af || !af.milestones || !af.milestones.length) return "";
  return af.milestones
    .map(
      (m) => `
        <div class="aftermath-pill">
          <span class="aftermath-pill-lbl">${esc(m.label)}</span>
          <strong class="aftermath-pill-pct ${m.pct >= 0 ? "pos" : "neg"}">${esc(fmtPct(m.pct))}</strong>
          <span class="aftermath-pill-sub">${esc(fmtNativePrice(m.price, roundData.currency))} · ${esc(m.date)}</span>
        </div>
      `
    )
    .join("");
}

function renderAftermathStrip(myStats) {
  const strip = document.getElementById("aftermath-strip");
  if (!strip || !roundData) return;
  const af = roundData.reveal && roundData.reveal.aftermath;
  if (!af) {
    strip.classList.add("hidden");
    return;
  }
  strip.classList.remove("hidden");
  if (!af.months) {
    strip.innerHTML = `
      <div class="aftermath-strip-head">
        <span>시즌 종료 이후 장기 주가</span>
        <span class="season-aftermath-badge">최신 구간 완주</span>
      </div>
      <div class="aftermath-note">${esc(buildAftermathNote(af, myStats))}</div>
    `;
    return;
  }
  const badgeCls = af.latest_pct >= 0 ? "pos" : "neg";
  strip.innerHTML = `
    <div class="aftermath-strip-head">
      <span>시즌 종료(${esc(roundData.reveal.end_date)}) 이후 장기 주가 흐름</span>
      <span class="season-aftermath-badge ${badgeCls}">${esc(af.latest_date)} 기준 ${esc(fmtPct(af.latest_pct))} (${esc(fmtNativePrice(af.latest_price, roundData.currency))})</span>
    </div>
    <div class="aftermath-milestones">${renderAftermathPillsHtml(af)}</div>
    <div class="aftermath-note">${esc(buildAftermathNote(af, myStats))}</div>
  `;
}

function openSeasonSummaryModal(myStats, benches, diag, sortedCards) {
  const modal = document.getElementById("season-summary-modal");
  if (!modal || !roundData || !playState) return;
  const rev = roundData.reveal;

  const myCard = sortedCards.find((c) => c.mine);
  const myRank = myCard ? myCard.rank : 1;
  const pnlKrw = myStats.finalKrw - playState.totalInvestedSeed;
  const vsBnh = myStats.returnPct - benches.bnh.returnPct;

  const buysCnt = playState.trades.filter((t) => isBuyAction(t.action)).length;
  const sellsCnt = playState.trades.filter((t) => isSellAction(t.action)).length;
  const holdCnt = playState.trades.length - buysCnt - sellsCnt;
  const avgHabit = Math.round(diag.pillars.reduce((acc, pl) => acc + pl.score, 0) / Math.max(1, diag.pillars.length));

  const eraTag = rev.era_ko ? ` · ${rev.era_ko}` : "";
  document.getElementById("sum-modal-kicker").textContent = `시즌 결산 요약 · ${roundData.years}년 (${roundData.total_turns}개월) 완주`;
  document.getElementById("sum-modal-stock").textContent = `${rev.name_ko} (${rev.ticker})`;
  document.getElementById("sum-modal-period").textContent = `${rev.start_date} ~ ${rev.end_date} · ${rev.pool} · ${rev.sector_ko}${eraTag}`;
  document.getElementById("sum-modal-persona").textContent = diag.persona;
  document.getElementById("sum-modal-persona-desc").textContent = diag.personaDesc;

  const rankBadge = document.getElementById("sum-modal-rank-badge");
  rankBadge.textContent = `4개 전략 중 ${myRank}위`;
  rankBadge.className = `season-rank-badge${myRank === 1 ? " is-first" : ""}`;

  document.getElementById("sum-kpi-final").textContent = fmtKrw(myStats.finalKrw);
  document.getElementById("sum-kpi-seed").textContent = `투입 원금 ${fmtKrw(playState.totalInvestedSeed)}`;

  const retEl = document.getElementById("sum-kpi-ret");
  retEl.textContent = fmtPct(myStats.returnPct);
  retEl.className = `season-kpi-val ${myStats.returnPct >= 0 ? "pos" : "neg"}`;
  document.getElementById("sum-kpi-pnl").textContent = `순손익 ${pnlKrw >= 0 ? "+" : ""}${fmtKrw(pnlKrw)}`;

  const vsEl = document.getElementById("sum-kpi-vs-bnh");
  vsEl.textContent = `${vsBnh >= 0 ? "+" : ""}${vsBnh.toFixed(1)}%p`;
  vsEl.className = `season-kpi-val ${vsBnh >= 0 ? "pos" : "neg"}`;
  document.getElementById("sum-kpi-bnh-sub").textContent = `존버 ${fmtPct(benches.bnh.returnPct)}`;

  const mddEl = document.getElementById("sum-kpi-mdd");
  mddEl.textContent = fmtPct(myStats.mddPct);
  mddEl.className = `season-kpi-val ${myStats.mddPct <= -20 ? "neg" : ""}`;
  document.getElementById("sum-kpi-trades").textContent = `매수 ${buysCnt} · 매도 ${sellsCnt} · 관망 ${holdCnt}`;

  document.getElementById("sum-modal-avg-score").textContent = `종합 습관 점수 ${avgHabit}점`;
  document.getElementById("sum-modal-ranks").innerHTML = sortedCards
    .map((c) => {
      const rank = c.rank;
      return `
        <div class="season-rank-row${c.mine ? " is-mine" : ""}${rank === 1 ? " is-first" : ""}">
          <span class="season-rank-num">${rank}위</span>
          <span>${esc(c.name)}${c.mine ? " (나)" : ""}</span>
          <span class="season-rank-krw">${esc(fmtKrw(c.st.finalKrw))}</span>
          <span class="season-rank-ret ${c.st.returnPct >= 0 ? "pos" : "neg"}">${esc(fmtPct(c.st.returnPct))}</span>
        </div>
      `;
    })
    .join("");

  document.getElementById("sum-modal-pillars").innerHTML = diag.pillars
    .map((pl) => {
      const cls = pl.score >= 75 ? "high" : pl.score <= 45 ? "low" : "";
      const shortName = pl.title.replace(" (반 FOMO)", "");
      return `
        <div class="season-pillar-chip">
          <span class="season-pillar-name">${esc(shortName)}</span>
          <span class="season-pillar-score ${cls}">${pl.score}점</span>
        </div>
      `;
    })
    .join("");

  const af = rev.aftermath;
  const afWrap = document.getElementById("sum-modal-aftermath-wrap");
  if (afWrap && af) {
    afWrap.classList.remove("hidden");
    const afBadge = document.getElementById("sum-modal-aftermath-badge");
    const afPills = document.getElementById("sum-modal-aftermath-pills");
    const afNote = document.getElementById("sum-modal-aftermath-note");
    if (af.months > 0 && af.latest_pct != null) {
      afBadge.textContent = `${af.latest_date} 기준 ${fmtPct(af.latest_pct)}`;
      afBadge.className = `season-aftermath-badge ${af.latest_pct >= 0 ? "pos" : "neg"}`;
      afPills.innerHTML = renderAftermathPillsHtml(af);
      afPills.classList.remove("hidden");
      afWrap.classList.add("is-clickable");
      const ctaHint = document.getElementById("sum-modal-aftermath-cta");
      if (ctaHint) ctaHint.textContent = `닫기를 누르면 ${af.latest_date}까지 이어진 장기 주가 차트로 바로 이동합니다 ↓`;
    } else {
      afBadge.textContent = "최신 구간 완주";
      afBadge.className = "season-aftermath-badge";
      afPills.innerHTML = "";
      afPills.classList.add("hidden");
      afWrap.classList.remove("is-clickable");
      const ctaHint = document.getElementById("sum-modal-aftermath-cta");
      if (ctaHint) ctaHint.textContent = "닫기를 누르면 전체 매매 복기 차트로 바로 이동합니다 ↓";
    }
    afNote.textContent = buildAftermathNote(af, myStats);
  } else if (afWrap) {
    afWrap.classList.add("hidden");
  }

  const detailBtn = document.getElementById("sum-modal-detail-btn");
  if (detailBtn) {
    detailBtn.textContent =
      af && af.months > 0 ? "이후 장기 차트 보기 ↓" : "상세 복기 차트 보기 ↓";
  }

  modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function focusAftermathChart() {
  const card = document.getElementById("reveal-aftermath-card");
  if (!card || !roundData || !playState) return;
  const hasAfter = Boolean(roundData.reveal && roundData.reveal.aftermath && roundData.reveal.aftermath.months > 0);
  if (hasAfter && resultChartMode !== "aftermath") {
    resultChartMode = "aftermath";
    document.querySelectorAll("[data-res-chart]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.resChart === "aftermath"));
    });
  }
  card.scrollIntoView({ behavior: "smooth", block: "start" });
  card.classList.remove("is-spotlight");
  void card.offsetWidth;
  card.classList.add("is-spotlight");
  // Replay the reveal chart line animation right as the user lands on the long-term chart
  setTimeout(() => {
    if (!document.getElementById("screen-result").classList.contains("hidden")) {
      renderRevealChart();
    }
  }, 180);
}

function closeSeasonSummaryModal(opts = {}) {
  const modal = document.getElementById("season-summary-modal");
  if (!modal) return;
  const wasOpen = !modal.classList.contains("hidden");
  modal.classList.add("hidden");
  document.body.style.overflow = "";
  if (wasOpen && opts.scrollToAftermath) {
    focusAftermathChart();
  }
}

function finishRound() {
  const lastTurn = roundData.turns[roundData.turns.length - 1];
  const finalKrw = Math.round(currentEquityKrw(playState, lastTurn));
  const myRet = ((finalKrw - playState.totalInvestedSeed) / playState.totalInvestedSeed) * 100;
  const myStats = {
    finalKrw,
    returnPct: myRet,
    mddPct: playState.maxMdd,
    curve: playState.equityCurve
  };
  const benches = simulateBenchmarks();
  const diag = diagnoseHabits(myStats, benches);
  const rev = roundData.reveal;

  const eraSuffix = rev.era_ko ? ` · ${rev.era_ko}` : "";
  document.getElementById("reveal-stock-name").textContent = `${rev.name_ko} (${rev.ticker})`;
  document.getElementById("reveal-period").textContent =
    `${rev.start_date} ~ ${rev.end_date} (${roundData.years}년 · ${rev.sector_ko} · ${rev.pool}${eraSuffix})`;
  document.getElementById("persona-name").textContent = diag.persona;
  document.getElementById("persona-desc").textContent = diag.personaDesc;

  const cards = [
    { name: "내 최종 성적", st: myStats, mine: true },
    { name: "첫날 몰빵 존버", st: benches.bnh, mine: false },
    { name: "매달 정액 적립 (DCA)", st: benches.dca, mine: false },
    { name: "공포 2배 적립", st: benches.fear2x, mine: false }
  ];
  const sortedCards = computeStrategyRanks(cards);

  document.getElementById("bench-grid").innerHTML = cards
    .map((c) => {
      const isWin = c.rank === 1;
      return `
        <div class="bench-card${c.mine ? " is-mine" : ""}${isWin ? " is-winner" : ""}">
          <div class="bench-name">
            <span>${esc(c.name)}</span>
            ${isWin ? '<span style="color:var(--cheap)">1위</span>' : `<span style="color:var(--text-muted)">${c.rank}위</span>`}
          </div>
          <div class="bench-ret ${c.st.returnPct >= 0 ? "pos" : "neg"}">${esc(fmtPct(c.st.returnPct))}</div>
          <div class="bench-meta">${esc(fmtKrw(c.st.finalKrw))}</div>
          <div class="bench-meta">최대 낙폭 ${esc(fmtPct(c.st.mddPct))}</div>
        </div>
      `;
    })
    .join("");

  document.getElementById("diag-grid").innerHTML = diag.pillars
    .map((pl) => {
      const cls = pl.score >= 75 ? "high" : pl.score <= 45 ? "low" : "";
      return `
        <div class="diag-item">
          <div class="diag-head">
            <span class="diag-title">${esc(pl.title)}</span>
            <span class="diag-score">${pl.score}점</span>
          </div>
          <div class="diag-bar"><div class="diag-bar-fill ${cls}" style="width:${pl.score}%"></div></div>
          <div class="diag-detail">${esc(pl.detail)}</div>
        </div>
      `;
    })
    .join("");

  // Save to localStorage history
  const now = new Date();
  const playedAt = `${now.getMonth() + 1}/${now.getDate()} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  saveHistoryItem({
    playedAt,
    ticker: rev.ticker,
    nameKo: rev.name_ko,
    pool: rev.pool,
    period: `${rev.start_date}~${rev.end_date}`,
    persona: diag.persona,
    seedKrw: Math.round(roundData.seed_krw),
    totalInvestedKrw: Math.round(playState.totalInvestedSeed),
    finalKrw: Math.round(myStats.finalKrw),
    myRet: Number(myStats.returnPct.toFixed(1)),
    bnhRet: Number(benches.bnh.returnPct.toFixed(1)),
    myMdd: Number(myStats.mddPct.toFixed(1))
  });
  renderHistoryPanel();

  playState._benches = benches;
  playState._myStats = myStats;
  playState._diag = diag;
  playState._cards = sortedCards;
  const hasAfter = Boolean(rev.aftermath && rev.aftermath.months > 0);
  resultChartMode = hasAfter ? "aftermath" : "price";
  document.querySelectorAll("[data-res-chart]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.resChart === resultChartMode));
  });

  setScreen("result");
  renderAftermathStrip(myStats);
  renderRevealChart();
  openSeasonSummaryModal(myStats, benches, diag, sortedCards);
}

function renderRevealChart() {
  if (!window.echarts || !roundData || !playState) return;
  const el = document.getElementById("game-reveal-chart");
  attachMobileScrollGuard(el, "gameReveal");
  if (revealChart) revealChart.dispose();
  revealChart = window.echarts.init(el, null, { renderer: "canvas", useDirtyRect: false });

  const p = getColors();
  const dates = roundData.reveal.dates;
  const isMobile = window.innerWidth <= 640;

  if (resultChartMode === "equity") {
    const b = playState._benches;
    revealChart.setOption({
      animation: false,
      backgroundColor: p.surface,
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: p.surface,
        borderColor: p.border,
        borderWidth: 1,
        textStyle: { color: p.text, fontSize: 11.5, fontFamily: p.mono },
        valueFormatter: (v) => fmtKrw(v)
      },
      legend: {
        top: 2,
        left: "center",
        itemWidth: isMobile ? 14 : 18,
        itemHeight: isMobile ? 9 : 11,
        itemGap: isMobile ? 10 : 14,
        textStyle: { color: p.textMuted, fontSize: isMobile ? 10.5 : 11.5 }
      },
      grid: isMobile
        ? { left: 52, right: 12, top: 46, bottom: 24 }
        : { left: 66, right: 18, top: 38, bottom: 26 },
      dataZoom: [
        {
          type: "inside",
          xAxisIndex: 0,
          disabled: isMobile,
          zoomOnMouseWheel: isMobile ? false : "ctrl",
          moveOnMouseMove: !isMobile,
          moveOnMouseWheel: false,
          preventDefaultMouseMove: !isMobile,
          filterMode: "none"
        }
      ],
      xAxis: { type: "category", data: dates, axisLabel: { color: p.textMuted, fontSize: 10, hideOverlap: true } },
      yAxis: {
        type: "value",
        scale: true,
        axisLabel: { color: p.textMuted, fontSize: 10, formatter: (v) => fmtKrw(v).replace("원", "") },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      series: [
        { name: "내 평가자산", type: "line", data: playState.equityCurve, showSymbol: false, lineStyle: { color: p.accent, width: 2.2 }, itemStyle: { color: p.accent } },
        { name: "첫날 몰빵 존버", type: "line", data: b.bnh.curve, showSymbol: false, lineStyle: { color: p.warn, width: 1.5, type: "dashed" }, itemStyle: { color: p.warn } },
        { name: "공포 2배 적립", type: "line", data: b.fear2x.curve, showSymbol: false, lineStyle: { color: p.cheap, width: 1.5, type: [3, 3] }, itemStyle: { color: p.cheap } }
      ]
    });
    return;
  }

  const prices = roundData.turns.map((t) => t.price);
  const buyPts = [];
  const sellPts = [];
  playState.trades.forEach((tr) => {
    if (isBuyAction(tr.action)) {
      buyPts.push({ value: [tr.turnIdx, tr.priceNative], symbolSize: tr.action === "buy100" ? 14 : 11 });
    } else if (isSellAction(tr.action)) {
      sellPts.push({ value: [tr.turnIdx, tr.priceNative], symbolSize: tr.action === "sell100" ? 14 : 11 });
    }
  });

  const af = roundData.reveal && roundData.reveal.aftermath;
  const showAftermath = resultChartMode === "aftermath" && af && af.months > 0;
  const endIdx = dates.length - 1;
  const allDates = showAftermath ? dates.concat(af.dates) : dates;
  const playLineData = showAftermath ? prices.concat(new Array(af.months).fill(null)) : prices;
  const afterLineData = showAftermath
    ? new Array(endIdx).fill(null).concat([prices[endIdx]], af.prices)
    : [];
  const afterColor = showAftermath && af.latest_pct != null && af.latest_pct >= 0 ? p.warn : p.expensive;

  const playSeriesName = isMobile ? "플레이 구간" : `${roundData.reveal.name_ko} (플레이 구간)`;
  const afterSeriesName = showAftermath
    ? isMobile
      ? `이후 장기 (${fmtPct(af.latest_pct)})`
      : `종료 이후 장기 (${fmtPct(af.latest_pct)})`
    : "";

  const legendData = [playSeriesName];
  if (showAftermath) legendData.push(afterSeriesName);
  legendData.push("내 매수", "내 매도");

  const series = [
    {
      name: playSeriesName,
      type: "line",
      data: playLineData,
      showSymbol: false,
      smooth: 0.1,
      lineStyle: { color: p.accent, width: 2.2 },
      itemStyle: { color: p.accent },
      areaStyle: { color: p.accent, opacity: p.dark ? 0.13 : 0.08 },
      markLine: showAftermath
        ? {
            silent: true,
            symbol: "none",
            data: [
              {
                xAxis: endIdx,
                lineStyle: { color: p.warn, type: "dashed", width: 1.6 },
                label: {
                  formatter: `시즌 종료 (${dates[endIdx]})`,
                  position: "insideStartBottom",
                  distance: [0, 4],
                  color: p.warn,
                  backgroundColor: p.surface,
                  padding: [2, 5],
                  borderRadius: 4,
                  fontSize: 10,
                  fontFamily: p.mono
                }
              }
            ]
          }
        : undefined
    }
  ];

  if (showAftermath) {
    series.push({
      name: afterSeriesName,
      type: "line",
      data: afterLineData,
      showSymbol: false,
      smooth: 0.12,
      lineStyle: { color: afterColor, width: 2.2, type: [6, 4] },
      itemStyle: { color: afterColor },
      areaStyle: { color: afterColor, opacity: p.dark ? 0.11 : 0.07 },
      markArea: {
        silent: true,
        itemStyle: { color: afterColor, opacity: p.dark ? 0.06 : 0.05 },
        data: [[{ xAxis: endIdx }, { xAxis: allDates.length - 1 }]]
      }
    });
    series.push({
      name: "최신 시점",
      type: "effectScatter",
      silent: true,
      tooltip: { show: false },
      z: 8,
      symbolSize: 8.5,
      showEffectOn: "render",
      rippleEffect: { scale: 3.6, number: 2, period: 1.9, brushType: "stroke" },
      itemStyle: { color: afterColor, borderColor: p.surface, borderWidth: 1.4 },
      data: [[allDates.length - 1, af.latest_price]]
    });
  }

  series.push(
    { name: "내 매수", type: "scatter", z: 7, symbol: "triangle", symbolSize: 11, itemStyle: { color: p.cheap, borderColor: p.surface, borderWidth: 1 }, data: buyPts },
    { name: "내 매도", type: "scatter", z: 7, symbol: "triangle", symbolRotate: 180, symbolSize: 11, itemStyle: { color: p.expensive, borderColor: p.surface, borderWidth: 1 }, data: sellPts }
  );

  revealChart.setOption({
    animation: true,
    animationDuration: 520,
    backgroundColor: p.surface,
    tooltip: {
      trigger: "axis",
      confine: true,
      backgroundColor: p.surface,
      borderColor: p.border,
      borderWidth: 1,
      textStyle: { color: p.text, fontSize: 11.5, fontFamily: p.mono },
      valueFormatter: (v) => (v == null ? "-" : fmtNativePrice(v, roundData.currency))
    },
    legend: {
      top: 2,
      left: "center",
      data: legendData,
      itemWidth: isMobile ? 14 : 18,
      itemHeight: isMobile ? 9 : 11,
      itemGap: isMobile ? 10 : 14,
      textStyle: { color: p.textMuted, fontSize: isMobile ? 10.5 : 11.5 }
    },
    grid: isMobile
      ? { left: 46, right: 12, top: 54, bottom: 24 }
      : { left: 56, right: 20, top: 42, bottom: 26 },
    dataZoom: [
      {
        type: "inside",
        xAxisIndex: 0,
        disabled: isMobile,
        zoomOnMouseWheel: isMobile ? false : "ctrl",
        moveOnMouseMove: !isMobile,
        moveOnMouseWheel: false,
        preventDefaultMouseMove: !isMobile,
        filterMode: "none"
      }
    ],
    xAxis: { type: "category", data: allDates, axisLabel: { color: p.textMuted, fontSize: 10, hideOverlap: true } },
    yAxis: {
      type: "value",
      scale: true,
      axisLabel: { color: p.textMuted, fontSize: 10, formatter: (v) => (roundData.currency === "KRW" ? `${Math.round(v / 1000)}k` : `$${v}`) },
      splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
    },
    series
  });
}

async function startNewDeal(overrideSeed = null) {
  const reqSeq = ++dealRequestSeq;
  if (dealAbortCtrl) {
    try { dealAbortCtrl.abort(); } catch (_e) {}
  }
  dealAbortCtrl = new AbortController();

  const btn = document.getElementById("start-game-btn");
  const nextBtn = document.getElementById("play-next-btn");
  const modalNextBtn = document.getElementById("sum-modal-next-btn");
  const errEl = document.getElementById("lobby-error");
  if (errEl) errEl.classList.add("hidden");
  [btn, nextBtn, modalNextBtn].forEach((b) => {
    if (b) b.disabled = true;
  });
  if (btn) btn.textContent = "종목 카드를 섞는 중...";
  if (nextBtn) nextBtn.textContent = "새 종목 불러오는 중...";

  try {
    const seedParam = overrideSeed || activeSeedKrw();
    const url = `/api/game/deal?pool=${encodeURIComponent(cfg.pool)}&years=${cfg.years}&seed_krw=${seedParam}&scenario=${encodeURIComponent(cfg.scenario)}`;
    const resp = await fetch(url, { signal: dealAbortCtrl.signal });
    if (reqSeq !== dealRequestSeq) return;
    if (!resp.ok) {
      const detail = await resp.json().catch(() => ({}));
      throw new Error(detail.detail || `HTTP ${resp.status}`);
    }
    const payload = await resp.json();
    if (reqSeq !== dealRequestSeq) return;
    roundData = payload;
    stopFastForward(false);
    clearChartOverlays();
    resetLiveChartInstance();
    playState = initPlayState(roundData);
    liveChartMode = "price";
    hoveredAction = null;
    hoveredHoldMonths = 0;
    document.querySelectorAll("[data-live-chart]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.liveChart === "price"));
    });
    setScreen("play");
    renderActiveTurn(true);
  } catch (err) {
    if (err && err.name === "AbortError") return;
    if (reqSeq !== dealRequestSeq) return;
    setScreen("lobby");
    if (errEl) {
      errEl.textContent = `카드를 불러오지 못했습니다 (${err.message}). 다시 시도해 주세요.`;
      errEl.classList.remove("hidden");
    }
  } finally {
    if (reqSeq === dealRequestSeq) {
      [btn, nextBtn, modalNextBtn].forEach((b) => {
        if (b) b.disabled = false;
      });
      if (btn) btn.textContent = "블라인드 게임 시작";
      if (nextBtn) nextBtn.textContent = "새 종목 바로 도전";
    }
  }
}

function replaySameRound() {
  if (!roundData) return;
  dealRequestSeq += 1;
  if (dealAbortCtrl) {
    try { dealAbortCtrl.abort(); } catch (_e) {}
    dealAbortCtrl = null;
  }
  stopFastForward(false);
  clearChartOverlays();
  resetLiveChartInstance();
  playState = initPlayState(roundData);
  hoveredAction = null;
  hoveredHoldMonths = 0;
  setScreen("play");
  renderActiveTurn(true);
}

function init() {
  const brandReload = document.getElementById("brand-reload-link");
  if (brandReload) {
    brandReload.addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      window.location.reload();
    });
  }

  rollSeed();
  syncExtraInvestUI();
  renderHistoryPanel();

  document.querySelectorAll("[data-pool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      cfg.pool = btn.dataset.pool;
      document.querySelectorAll("[data-pool]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.pool === cfg.pool)));
    });
  });

  document.querySelectorAll("[data-scenario]").forEach((btn) => {
    btn.addEventListener("click", () => {
      cfg.scenario = btn.dataset.scenario;
      document.querySelectorAll("[data-scenario]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.scenario === cfg.scenario)));
      const descEl = document.getElementById("scenario-desc");
      if (descEl) descEl.textContent = SCENARIO_DESCS[cfg.scenario] || SCENARIO_DESCS.balanced;
    });
  });

  document.querySelectorAll("[data-years]").forEach((btn) => {
    btn.addEventListener("click", () => {
      cfg.years = Number(btn.dataset.years);
      document.querySelectorAll("[data-years]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.years) === cfg.years)));
    });
  });

  document.querySelectorAll("[data-seed-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      cfg.seedMode = btn.dataset.seedMode;
      syncSeedUI();
      if (cfg.seedMode === "custom") {
        const inp = document.getElementById("seed-custom-input");
        if (inp) inp.focus();
      }
    });
  });

  document.getElementById("roll-seed-btn").addEventListener("click", () => {
    cfg.seedMode = "random";
    rollSeed();
  });

  const seedInput = document.getElementById("seed-custom-input");
  if (seedInput) {
    seedInput.addEventListener("input", () => {
      const v = Number(seedInput.value);
      if (Number.isFinite(v) && v >= 100) setCustomSeedMan(v);
    });
    seedInput.addEventListener("blur", () => setCustomSeedMan(seedInput.value));
  }

  document.querySelectorAll("[data-seed-preset]").forEach((btn) => {
    btn.addEventListener("click", () => setCustomSeedMan(Number(btn.dataset.seedPreset)));
  });

  document.getElementById("toggle-salary").addEventListener("click", () => {
    cfg.salaryOn = !cfg.salaryOn;
    syncExtraInvestUI();
  });

  const extraInput = document.getElementById("extra-invest-input");
  if (extraInput) {
    extraInput.addEventListener("input", () => {
      const v = Number(extraInput.value);
      if (Number.isFinite(v) && v >= 10) setExtraInvestMan(v);
    });
    extraInput.addEventListener("blur", () => setExtraInvestMan(extraInput.value));
  }

  document.querySelectorAll("[data-extra-preset]").forEach((btn) => {
    btn.addEventListener("click", () => setExtraInvestMan(Number(btn.dataset.extraPreset)));
  });

  document.getElementById("toggle-fee").addEventListener("click", (e) => {
    cfg.feeOn = !cfg.feeOn;
    e.currentTarget.setAttribute("aria-pressed", String(cfg.feeOn));
  });

  document.getElementById("start-game-btn").addEventListener("click", () => startNewDeal());
  document.getElementById("abort-round-btn").addEventListener("click", () => {
    dealRequestSeq += 1;
    if (dealAbortCtrl) {
      try { dealAbortCtrl.abort(); } catch (_e) {}
      dealAbortCtrl = null;
    }
    stopFastForward(false);
    clearChartOverlays();
    closeSeasonSummaryModal();
    setScreen("lobby");
  });
  document.getElementById("stop-ff-btn").addEventListener("click", () => stopFastForward(true));
  document.getElementById("replay-same-btn").addEventListener("click", () => {
    closeSeasonSummaryModal();
    replaySameRound();
  });
  document.getElementById("play-next-btn").addEventListener("click", () => {
    closeSeasonSummaryModal();
    if (cfg.seedMode === "random") rollSeed();
    startNewDeal();
  });
  document.getElementById("back-lobby-btn").addEventListener("click", () => {
    stopFastForward(false);
    closeSeasonSummaryModal();
    setScreen("lobby");
  });
  document.getElementById("open-summary-modal-btn").addEventListener("click", () => {
    if (playState && playState._myStats && playState._benches && playState._diag && playState._cards) {
      openSeasonSummaryModal(playState._myStats, playState._benches, playState._diag, playState._cards);
    }
  });

  const sumModal = document.getElementById("season-summary-modal");
  document.getElementById("sum-modal-close-x").addEventListener("click", () => closeSeasonSummaryModal({ scrollToAftermath: true }));
  document.getElementById("sum-modal-detail-btn").addEventListener("click", () => closeSeasonSummaryModal({ scrollToAftermath: true }));
  const afModalBox = document.getElementById("sum-modal-aftermath-wrap");
  if (afModalBox) {
    afModalBox.addEventListener("click", () => closeSeasonSummaryModal({ scrollToAftermath: true }));
  }
  document.getElementById("sum-modal-next-btn").addEventListener("click", () => {
    closeSeasonSummaryModal();
    if (cfg.seedMode === "random") rollSeed();
    startNewDeal();
  });
  document.getElementById("sum-modal-replay-btn").addEventListener("click", () => {
    closeSeasonSummaryModal();
    replaySameRound();
  });
  sumModal.addEventListener("click", (e) => {
    if (e.target === sumModal) closeSeasonSummaryModal({ scrollToAftermath: true });
  });

  document.getElementById("clear-history-btn").addEventListener("click", () => {
    if (!window.confirm("저장된 내 게임 전적 기록을 모두 삭제할까요?")) return;
    try { localStorage.removeItem(HISTORY_KEY); } catch (_e) {}
    renderHistoryPanel();
  });

  const actionMap = {
    "act-buy100": "buy100",
    "act-buy50": "buy50",
    "act-buy25": "buy25",
    "act-hold": "hold",
    "act-sell30": "sell30",
    "act-sell100": "sell100"
  };
  Object.entries(actionMap).forEach(([id, key]) => {
    const el = document.getElementById(id);
    el.addEventListener("click", () => applyAction(key));
    el.addEventListener("mouseenter", () => {
      if (el.disabled) return;
      hoveredHoldMonths = 0;
      hoveredAction = key;
      renderFlowPreview(key);
    });
    el.addEventListener("mouseleave", () => {
      hoveredAction = null;
      renderFlowPreview(null);
    });
    el.addEventListener("focus", () => {
      if (el.disabled) return;
      hoveredHoldMonths = 0;
      hoveredAction = key;
      renderFlowPreview(key);
    });
    el.addEventListener("blur", () => {
      hoveredAction = null;
      renderFlowPreview(null);
    });
  });

  document.querySelectorAll(".hold-skip-btn").forEach((btn) => {
    const months = Number(btn.dataset.holdMonths || 0);
    btn.addEventListener("click", () => {
      if (btn.disabled) return;
      startFastForwardHold(months);
    });
    btn.addEventListener("mouseenter", () => {
      if (btn.disabled) return;
      hoveredAction = null;
      hoveredHoldMonths = months;
      renderFlowPreview(null);
    });
    btn.addEventListener("mouseleave", () => {
      hoveredHoldMonths = 0;
      renderFlowPreview(null);
    });
    btn.addEventListener("focus", () => {
      if (btn.disabled) return;
      hoveredAction = null;
      hoveredHoldMonths = months;
      renderFlowPreview(null);
    });
    btn.addEventListener("blur", () => {
      hoveredHoldMonths = 0;
      renderFlowPreview(null);
    });
  });

  document.querySelectorAll("[data-live-chart]").forEach((btn) => {
    btn.addEventListener("click", () => {
      liveChartMode = btn.dataset.liveChart;
      document.querySelectorAll("[data-live-chart]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.liveChart === liveChartMode));
      });
      if (roundData && playState) renderActiveTurn(false);
    });
  });

  document.querySelectorAll("[data-res-chart]").forEach((btn) => {
    btn.addEventListener("click", () => {
      resultChartMode = btn.dataset.resChart;
      document.querySelectorAll("[data-res-chart]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.resChart === resultChartMode));
      });
      renderRevealChart();
    });
  });

  // Keyboard shortcuts 1..6 while playing, Space/Escape to stop fast-forward or close modal
  document.addEventListener("keydown", (e) => {
    const sumModalEl = document.getElementById("season-summary-modal");
    if (sumModalEl && !sumModalEl.classList.contains("hidden")) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeSeasonSummaryModal({ scrollToAftermath: true });
      }
      return;
    }
    if (document.getElementById("screen-play").classList.contains("hidden")) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
    if (ffState.active && (e.key === "Escape" || e.key === " ")) {
      e.preventDefault();
      stopFastForward(true);
      return;
    }
    const keyMap = {
      "1": "buy100",
      "2": "buy50",
      "3": "buy25",
      "4": "hold",
      "5": "sell30",
      "6": "sell100"
    };
    const act = keyMap[e.key];
    if (!act) return;
    const btnId = Object.keys(actionMap).find((k) => actionMap[k] === act);
    const btn = btnId && document.getElementById(btnId);
    if (btn && !btn.disabled) {
      e.preventDefault();
      applyAction(act);
    }
  });

  const themeBtn = document.getElementById("game-theme-btn");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem("valuetemp_theme_pref", next); } catch (_e) {}
      resetLiveChartInstance();
      if (!document.getElementById("screen-play").classList.contains("hidden")) renderActiveTurn(false);
      if (!document.getElementById("screen-result").classList.contains("hidden")) renderRevealChart();
    });
  }

  window.addEventListener("resize", () => {
    if (liveChart) liveChart.resize();
    if (revealChart) revealChart.resize();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
