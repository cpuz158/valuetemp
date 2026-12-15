/* ValueTemp target markings domain logic (localStorage, weighted avg cost, account MDD, JSON backup) */

import { esc } from "../core/format.js";

export const STORAGE_KEY = "valuetemp_chart_marks_v1";
export const VALID_SYMS = new Set(["SPX", "NDX", "SOX", "SCHD", "KOSPI", "KOSDAQ"]);
export const VALID_TYPES = new Set(["buy", "sell", "memo"]);
export const TYPE_LABELS = { buy: "▲ 매수", sell: "▼ 매도", memo: "● 타점" };

export function normalizeSnapshot(raw) {
  if (!raw || typeof raw !== "object") return null;
  const numOrNull = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null);
  const out = {
    sentiment_key: raw.sentiment_key ? String(raw.sentiment_key) : null,
    sentiment_value: numOrNull(raw.sentiment_value),
    sentiment_label: raw.sentiment_label ? String(raw.sentiment_label) : null,
    us10y: numOrNull(raw.us10y),
    wti: numOrNull(raw.wti),
    usdkrw: numOrNull(raw.usdkrw),
    implied_per: numOrNull(raw.implied_per)
  };
  const hasAny =
    out.sentiment_value !== null ||
    out.us10y !== null ||
    out.wti !== null ||
    out.usdkrw !== null ||
    out.implied_per !== null;
  return hasAny ? out : null;
}

export function normalizeItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const sym = String(raw.symbol || "").toUpperCase();
  const dt = String(raw.date || "").slice(0, 10);
  if (!VALID_SYMS.has(sym) || !/^\d{4}-\d{2}-\d{2}$/.test(dt)) return null;
  const type = VALID_TYPES.has(raw.type) ? raw.type : "memo";
  const numPrice = raw.price !== null && raw.price !== undefined && raw.price !== "" ? Number(raw.price) : null;
  const price = numPrice !== null && Number.isFinite(numPrice) && numPrice > 0 ? Number(numPrice.toFixed(4)) : null;
  const numWeight = raw.weight !== null && raw.weight !== undefined && raw.weight !== "" ? Number(raw.weight) : 1;
  const weight = Number.isFinite(numWeight) && numWeight > 0 ? Number(numWeight.toFixed(4)) : 1;
  return {
    id: String(raw.id || `mk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`),
    symbol: sym,
    date: dt,
    price,
    weight,
    type,
    memo: String(raw.memo || "").trim().slice(0, 300),
    snapshot: normalizeSnapshot(raw.snapshot),
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString()
  };
}

export function loadAll() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeItem).filter(Boolean);
  } catch (_err) {
    return [];
  }
}

export function saveAll(marks) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(marks));
}

export function clearAll() {
  localStorage.removeItem(STORAGE_KEY);
}

export function formatSnapshotChipsHtml(snap) {
  if (!snap) return "";
  const parts = [];
  if (snap.sentiment_value !== null && snap.sentiment_value !== undefined) {
    const sLbl = snap.sentiment_key === "VKOSPI" ? "VKOSPI" : "F&G";
    parts.push(`${sLbl} ${snap.sentiment_value}`);
  }
  if (snap.implied_per !== null && snap.implied_per !== undefined) parts.push(`PER ${snap.implied_per}x`);
  if (snap.us10y !== null && snap.us10y !== undefined) parts.push(`10Y ${snap.us10y}%`);
  if (snap.wti !== null && snap.wti !== undefined) parts.push(`WTI $${snap.wti}`);
  if (snap.usdkrw !== null && snap.usdkrw !== undefined) parts.push(`환율 ${Math.round(snap.usdkrw).toLocaleString("en-US")}원`);
  if (!parts.length) return "";
  return `<div class="mark-item-snap tabular">${parts.map((p) => `<span class="mark-snap-chip">${esc(p)}</span>`).join("")}</div>`;
}

export function computeAccountMdd(symbol, entryMarks, useKrw, latestFx, overlayData) {
  if (!overlayData || !Array.isArray(overlayData.dates) || !overlayData.dates.length || !entryMarks.length) {
    return { myMddPct: null, indexMddPct: null };
  }
  const dates = overlayData.dates;
  let seriesPrices = null;
  if (!overlayData.isMulti && overlayData.symbol === symbol) {
    seriesPrices = overlayData.prices;
  } else if (overlayData.isMulti && Array.isArray(overlayData.series)) {
    const ser = overlayData.series.find((s) => s.symbol === symbol);
    if (ser) {
      seriesPrices = useKrw && Array.isArray(ser.krw_values) ? ser.krw_values : ser.raw_values;
    }
  }
  if (!Array.isArray(seriesPrices) || seriesPrices.length !== dates.length) {
    return { myMddPct: null, indexMddPct: null };
  }

  const dtIdxMap = new Map();
  dates.forEach((d, i) => dtIdxMap.set(d, i));

  const sorted = entryMarks
    .map((mk) => {
      const w = mk.weight && mk.weight > 0 ? Number(mk.weight) : 1;
      let unitPrice = Number(mk.price);
      if (useKrw) {
        let fxAt = mk.snapshot && mk.snapshot.usdkrw > 0 ? Number(mk.snapshot.usdkrw) : null;
        if (!fxAt && Array.isArray(overlayData.fx_values) && dtIdxMap.has(mk.date)) {
          const fv = overlayData.fx_values[dtIdxMap.get(mk.date)];
          if (fv > 0) fxAt = Number(fv);
        }
        if (!fxAt) fxAt = latestFx;
        if (!fxAt) return null;
        unitPrice = unitPrice * fxAt;
      }
      return { date: mk.date, unitPrice, w };
    })
    .filter(Boolean)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  if (!sorted.length) return { myMddPct: null, indexMddPct: null };
  const startIdx = dates.findIndex((d) => d >= sorted[0].date);
  if (startIdx < 0) return { myMddPct: null, indexMddPct: null };

  let ptr = 0;
  let cumCost = 0;
  let cumWeight = 0;
  let peakEquity = 1.0;
  let myMdd = 0;
  let idxPeak = -Infinity;
  let idxMdd = 0;

  for (let i = startIdx; i < dates.length; i++) {
    const d = dates[i];
    while (ptr < sorted.length && sorted[ptr].date <= d) {
      cumCost += sorted[ptr].unitPrice * sorted[ptr].w;
      cumWeight += sorted[ptr].w;
      ptr++;
    }
    const px = seriesPrices[i];
    if (cumWeight <= 0 || cumCost <= 0 || px === null || px === undefined || !Number.isFinite(Number(px)) || Number(px) <= 0) {
      continue;
    }
    const pVal = Number(px);
    const equity = pVal / (cumCost / cumWeight);
    if (equity > peakEquity) peakEquity = equity;
    const dd = ((equity - peakEquity) / peakEquity) * 100;
    if (dd < myMdd) myMdd = dd;

    if (pVal > idxPeak) idxPeak = pVal;
    const idd = idxPeak > 0 ? ((pVal - idxPeak) / idxPeak) * 100 : 0;
    if (idd < idxMdd) idxMdd = idd;
  }

  return {
    myMddPct: Number(myMdd.toFixed(1)),
    indexMddPct: idxPeak > 0 ? Number(idxMdd.toFixed(1)) : null
  };
}

export function computeAverageCost(marks, symbol, opts) {
  const { asKrw = false, latestFx = null, latestClose = null, overlayData = null } = opts || {};
  const buys = marks.filter((m) => m.symbol === symbol && m.type === "buy" && m.price && m.price > 0);
  const allTargets = marks.filter(
    (m) => m.symbol === symbol && (m.type === "buy" || m.type === "memo") && m.price && m.price > 0
  );
  const cohort = buys.length >= 2 ? buys : allTargets.length >= 2 ? allTargets : [];
  if (cohort.length < 2) return null;

  const mode = buys.length >= 2 ? "buy" : "target";
  const label = mode === "buy" ? "매수 평단" : "타점 평단";
  const isUs = symbol !== "KOSPI" && symbol !== "KOSDAQ";
  const useKrw = Boolean(asKrw && isUs);
  const dateIdxMap = new Map();
  if (overlayData && Array.isArray(overlayData.dates)) {
    overlayData.dates.forEach((d, i) => dateIdxMap.set(d, i));
  }

  let effectiveLatestFx = latestFx && Number(latestFx) > 0 ? Number(latestFx) : null;
  if (!effectiveLatestFx && overlayData) {
    if (overlayData.fx_latest > 0) effectiveLatestFx = Number(overlayData.fx_latest);
    else if (overlayData.fx_end > 0) effectiveLatestFx = Number(overlayData.fx_end);
    else if (Array.isArray(overlayData.fx_values)) {
      for (let i = overlayData.fx_values.length - 1; i >= 0; i--) {
        if (overlayData.fx_values[i] > 0) {
          effectiveLatestFx = Number(overlayData.fx_values[i]);
          break;
        }
      }
    }
  }

  let totalCost = 0;
  let totalWeight = 0;
  for (const mk of cohort) {
    const w = mk.weight && mk.weight > 0 ? Number(mk.weight) : 1;
    let unitPrice = Number(mk.price);
    if (useKrw) {
      let fxAt = mk.snapshot && mk.snapshot.usdkrw > 0 ? Number(mk.snapshot.usdkrw) : null;
      if (!fxAt && overlayData && Array.isArray(overlayData.fx_values) && dateIdxMap.has(mk.date)) {
        const fv = overlayData.fx_values[dateIdxMap.get(mk.date)];
        if (fv > 0) fxAt = Number(fv);
      }
      if (!fxAt) fxAt = effectiveLatestFx;
      if (!fxAt) return null;
      unitPrice = unitPrice * fxAt;
    }
    totalCost += unitPrice * w;
    totalWeight += w;
  }
  if (totalWeight <= 0) return null;
  const avgCost = totalCost / totalWeight;
  let latestVal = latestClose;
  if (useKrw) {
    latestVal = latestClose && effectiveLatestFx ? latestClose * effectiveLatestFx : null;
  }
  const returnPct = latestVal && avgCost > 0 ? ((latestVal - avgCost) / avgCost) * 100 : null;
  const mddStats = computeAccountMdd(symbol, cohort, useKrw, effectiveLatestFx, overlayData);
  return {
    symbol,
    mode,
    label,
    value: Number(avgCost.toFixed(2)),
    count: cohort.length,
    totalWeight: Number(totalWeight.toFixed(2)),
    returnPct: returnPct !== null ? Number(returnPct.toFixed(1)) : null,
    myMddPct: mddStats.myMddPct,
    indexMddPct: mddStats.indexMddPct,
    isKrw: useKrw
  };
}

export function exportJson(marks) {
  const payload = {
    app: "ValueTemp",
    version: 1,
    exportedAt: new Date().toISOString(),
    marks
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

export const Marks = {
  STORAGE_KEY,
  VALID_SYMS,
  VALID_TYPES,
  TYPE_LABELS,
  normalizeSnapshot,
  normalizeItem,
  loadAll,
  saveAll,
  clearAll,
  formatSnapshotChipsHtml,
  computeAccountMdd,
  computeAverageCost,
  exportJson
};
