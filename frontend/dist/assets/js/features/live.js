/* Non-blocking 30s live quote overlay for indices, core macros, charts, and individual stocks */

import { apiGet } from "../core/api.js";
import { isPastFixedEvent, state } from "../state/store.js";

const POLL_INTERVAL_MS = 30_000;
let pollTimer = null;
let liveReqSeq = 0;
let stockLiveReqSeq = 0;

function round2(v) {
  return Math.round(v * 100) / 100;
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function fmtHhmm(isoStr) {
  if (!isoStr || typeof isoStr !== "string") return "";
  const m = isoStr.match(/T(\d{2}:\d{2})/);
  return m ? m[1] : "";
}

function rescaleMetricStats(baseStats, ratio) {
  if (!baseStats || baseStats.live === null || baseStats.live === undefined) return baseStats;
  const nextLive = round2(baseStats.live * ratio);
  const gap = (ref) => (ref && ref > 0 ? round1(((nextLive - ref) / ref) * 100) : null);
  const diff = (ref) => (ref !== null && ref !== undefined ? round2(nextLive - ref) : null);
  const z10 =
    baseStats.avg_10y !== null && baseStats.std_10y && baseStats.std_10y > 0
      ? round2((nextLive - baseStats.avg_10y) / baseStats.std_10y)
      : baseStats.z_score_10y;
  return {
    ...baseStats,
    live: nextLive,
    gap_10y_pct: gap(baseStats.avg_10y),
    gap_5y_pct: gap(baseStats.avg_5y),
    gap_median_10y_pct: gap(baseStats.median_10y),
    gap_median_5y_pct: gap(baseStats.median_5y),
    gap_ewma_10y_pct: gap(baseStats.ewma_10y),
    diff_10y: diff(baseStats.avg_10y),
    diff_5y: diff(baseStats.avg_5y),
    diff_median_10y: diff(baseStats.median_10y),
    diff_median_5y: diff(baseStats.median_5y),
    diff_ewma_10y: diff(baseStats.ewma_10y),
    z_score_10y: z10
  };
}

function ensureOverviewBase(ov) {
  if (!ov) return;
  (ov.indices || []).forEach((idx) => {
    if (!idx._dbBase) {
      idx._dbBase = {
        latest_close: idx.latest_close,
        change_1d_pct: idx.change_1d_pct,
        price_as_of_date: idx.price_as_of_date,
        high_52w: idx.high_52w,
        drawdown_52w_pct: idx.drawdown_52w_pct,
        per: idx.per ? { ...idx.per } : null,
        pbr: idx.pbr ? { ...idx.pbr } : null,
        per_forward: idx.per_forward,
        per_forward_alt: idx.per_forward_alt,
        per_forward_ex_semi: idx.per_forward_ex_semi,
        per_forward_meta: idx.per_forward_meta ? { ...idx.per_forward_meta } : null
      };
    }
  });
  (ov.macro || []).forEach((m) => {
    if (!m._dbBase) {
      m._dbBase = {
        latest_value: m.latest_value,
        change_1d: m.change_1d,
        change_1d_pct: m.change_1d_pct,
        as_of_date: m.as_of_date
      };
    }
  });
}

export function applyLiveToOverview(ov, bundle) {
  if (!ov || !bundle) return false;
  ensureOverviewBase(ov);

  const idxQuotes = bundle.indices || {};
  const macQuotes = bundle.macros || {};
  let changed = false;

  (ov.indices || []).forEach((idx) => {
    const base = idx._dbBase;
    const q = idxQuotes[idx.symbol];
    if (!base || !q || !Number.isFinite(Number(q.price)) || q.price <= 0) {
      idx._live = null;
      return;
    }
    // Only apply live quote when its trade date is on or after SQLite's last bar
    if (base.price_as_of_date && q.trade_date && q.trade_date < base.price_as_of_date) {
      idx._live = null;
      return;
    }

    idx.latest_close = q.price;
    if (q.change_pct !== null && q.change_pct !== undefined) {
      idx.change_1d_pct = q.change_pct;
    }
    if (q.trade_date) idx.price_as_of_date = q.trade_date;
    idx._live = q;

    if (base.high_52w && base.high_52w > 0) {
      const effHigh = Math.max(base.high_52w, q.price);
      idx.drawdown_52w_pct = round1(((q.price - effHigh) / effHigh) * 100);
    }

    const ratio = base.latest_close && base.latest_close > 0 ? q.price / base.latest_close : 1;
    if (ratio >= 0.5 && ratio <= 2.0) {
      if (base.per) idx.per = rescaleMetricStats(base.per, ratio);
      if (base.pbr) idx.pbr = rescaleMetricStats(base.pbr, ratio);
      if (base.per_forward !== null && base.per_forward !== undefined) {
        idx.per_forward = round2(base.per_forward * ratio);
      }
      if (base.per_forward_alt !== null && base.per_forward_alt !== undefined) {
        idx.per_forward_alt = round2(base.per_forward_alt * ratio);
      }
      if (base.per_forward_ex_semi !== null && base.per_forward_ex_semi !== undefined) {
        idx.per_forward_ex_semi = round2(base.per_forward_ex_semi * ratio);
      }
      if (base.per_forward_meta) {
        const meta = { ...base.per_forward_meta };
        ["ttm_per", "ex_semi_ttm_per", "semi_ttm_per"].forEach((k) => {
          if (meta[k] !== null && meta[k] !== undefined && Number.isFinite(Number(meta[k]))) {
            meta[k] = round2(Number(meta[k]) * ratio);
          }
        });
        idx.per_forward_meta = meta;
      }
    }
    changed = true;
  });

  (ov.macro || []).forEach((m) => {
    const base = m._dbBase;
    const q = macQuotes[m.key];
    if (!base || !q || !Number.isFinite(Number(q.price))) {
      m._live = null;
      return;
    }
    if (base.as_of_date && q.trade_date && q.trade_date < base.as_of_date) {
      m._live = null;
      return;
    }
    m.latest_value = q.price;
    if (q.change !== null && q.change !== undefined) m.change_1d = q.change;
    if (q.change_pct !== null && q.change_pct !== undefined) m.change_1d_pct = q.change_pct;
    if (q.trade_date) m.as_of_date = q.trade_date;
    m._live = q;
    changed = true;
  });

  // Update SPX yield gap when SPX or US10Y updated
  const spx = (ov.indices || []).find((i) => i.symbol === "SPX");
  const us10y = (ov.macro || []).find((m) => m.key === "US10Y");
  if (ov.yield_gap && spx && spx.per && spx.per.live > 0 && us10y && us10y.latest_value !== null) {
    const ey = round2(100 / spx.per.live);
    ov.yield_gap = {
      ...ov.yield_gap,
      earnings_yield_pct: ey,
      us10y_pct: round2(us10y.latest_value),
      yield_gap_pp: round2(ey - us10y.latest_value)
    };
  }

  return changed;
}

function ensureOverlayBase(data) {
  if (!data || data._dbBase) return;
  data._dbBase = {
    dates: Array.isArray(data.dates) ? [...data.dates] : [],
    prices: Array.isArray(data.prices) ? [...data.prices] : null,
    native_prices: Array.isArray(data.native_prices) ? [...data.native_prices] : null,
    fx_values: Array.isArray(data.fx_values) ? [...data.fx_values] : null,
    fx_latest: data.fx_latest,
    fx_end: data.fx_end,
    fx_change_pct: data.fx_change_pct,
    overlay_values: Array.isArray(data.overlay_values) ? [...data.overlay_values] : null,
    overlay_carried_forward: Array.isArray(data.overlay_carried_forward) ? [...data.overlay_carried_forward] : null,
    overlays: Array.isArray(data.overlays)
      ? data.overlays.map((o) => ({
          ...o,
          values: Array.isArray(o.values) ? [...o.values] : [],
          carried_forward: Array.isArray(o.carried_forward) ? [...o.carried_forward] : []
        }))
      : null,
    series: Array.isArray(data.series)
      ? data.series.map((s) => ({
          ...s,
          values: Array.isArray(s.values) ? [...s.values] : [],
          raw_values: Array.isArray(s.raw_values) ? [...s.raw_values] : [],
          krw_values: Array.isArray(s.krw_values) ? [...s.krw_values] : null,
          carried_forward: Array.isArray(s.carried_forward) ? [...s.carried_forward] : []
        }))
      : null
  };
}

export function applyLiveToOverlayData(data, bundle) {
  if (!data || !bundle || isPastFixedEvent()) return false;
  ensureOverlayBase(data);
  const base = data._dbBase;
  if (!base || !base.dates.length) return false;

  const idxQuotes = bundle.indices || {};
  const macQuotes = bundle.macros || {};
  const lastDate = base.dates[base.dates.length - 1];
  const isKrw = data.currency_mode === "KRW";
  const fxQ = macQuotes.USDKRW || null;

  if (!data.isMulti) {
    const q = idxQuotes[data.symbol];
    if (!q || !q.trade_date || q.trade_date < lastDate) return false;

    const effFx = isKrw ? (fxQ && fxQ.price > 0 ? fxQ.price : base.fx_latest) : null;
    const effPrice = isKrw && effFx ? round2(q.price * effFx) : q.price;
    const isAppend = q.trade_date > lastDate;

    const nextDates = isAppend ? [...base.dates, q.trade_date] : [...base.dates];
    const nextPrices = [...base.prices];
    if (isAppend) nextPrices.push(effPrice);
    else nextPrices[nextPrices.length - 1] = effPrice;

    data.dates = nextDates;
    data.prices = nextPrices;
    if (base.native_prices) {
      const nextNative = [...base.native_prices];
      if (isAppend) nextNative.push(q.price);
      else nextNative[nextNative.length - 1] = q.price;
      data.native_prices = nextNative;
    }
    if (base.fx_values) {
      const nextFx = [...base.fx_values];
      if (isAppend) nextFx.push(effFx);
      else nextFx[nextFx.length - 1] = effFx;
      data.fx_values = nextFx;
      if (effFx) {
        data.fx_latest = effFx;
        data.fx_end = round1(effFx);
        if (data.fx_start && data.fx_start > 0) {
          data.fx_change_pct = round1(((effFx - data.fx_start) / data.fx_start) * 100);
        }
      }
    }
    if (base.overlays) {
      data.overlays = base.overlays.map((ov) => {
        const nextVals = [...ov.values];
        const nextCf = [...ov.carried_forward];
        const mq = macQuotes[ov.key];
        const liveVal = mq && Number.isFinite(Number(mq.price)) ? mq.price : null;
        if (isAppend) {
          if (liveVal !== null) {
            nextVals.push(liveVal);
            nextCf.push(false);
          } else {
            const lastV = nextVals.length ? nextVals[nextVals.length - 1] : null;
            nextVals.push(lastV);
            nextCf.push(true);
          }
        } else if (liveVal !== null && nextVals.length) {
          nextVals[nextVals.length - 1] = liveVal;
          nextCf[nextCf.length - 1] = false;
        }
        return { ...ov, values: nextVals, carried_forward: nextCf };
      });
      if (data.overlays.length) {
        data.overlay_values = data.overlays[0].values;
        data.overlay_carried_forward = data.overlays[0].carried_forward;
      }
    }
    data._livePoint = q;
    return true;
  }

  // Multi-index compare (Base = 100)
  if (!base.series || !base.series.length) return false;
  let targetDate = lastDate;
  let anyApplicable = false;
  base.series.forEach((s) => {
    const q = idxQuotes[s.symbol];
    if (q && q.trade_date && q.trade_date >= lastDate) {
      anyApplicable = true;
      if (q.trade_date > targetDate) targetDate = q.trade_date;
    }
  });
  if (!anyApplicable) return false;

  const isAppend = targetDate > lastDate;
  data.dates = isAppend ? [...base.dates, targetDate] : [...base.dates];

  let nextFxVals = null;
  if (base.fx_values) {
    nextFxVals = [...base.fx_values];
    const lastFx = fxQ && fxQ.price > 0 ? fxQ.price : nextFxVals[nextFxVals.length - 1];
    if (isAppend) nextFxVals.push(lastFx);
    else if (fxQ && fxQ.price > 0) nextFxVals[nextFxVals.length - 1] = fxQ.price;
    data.fx_values = nextFxVals;
    if (lastFx) {
      data.fx_end = round1(lastFx);
      if (data.fx_start && data.fx_start > 0) {
        data.fx_change_pct = round1(((lastFx - data.fx_start) / data.fx_start) * 100);
      }
    }
  }

  data.series = base.series.map((s) => {
    const q = idxQuotes[s.symbol];
    const nextRaw = [...s.raw_values];
    const nextCf = [...s.carried_forward];
    const hasQuote = Boolean(q && q.price > 0 && q.trade_date >= lastDate);
    if (isAppend) {
      if (hasQuote) {
        nextRaw.push(q.price);
        nextCf.push(q.trade_date < targetDate);
      } else {
        nextRaw.push(nextRaw.length ? nextRaw[nextRaw.length - 1] : null);
        nextCf.push(true);
      }
    } else if (hasQuote && nextRaw.length) {
      nextRaw[nextRaw.length - 1] = q.price;
      nextCf[nextCf.length - 1] = false;
    }

    let baseVals = nextRaw;
    let nextKrw = null;
    if (isKrw && s.currency === "USD" && nextFxVals) {
      nextKrw = nextRaw.map((v, i) => {
        const fx = nextFxVals[i];
        return v !== null && fx && fx > 0 ? round2(v * fx) : null;
      });
      baseVals = nextKrw;
    }
    const firstValid = baseVals.find((v) => v !== null && v > 0) || null;
    const nextNorm = baseVals.map((v) => (v !== null && firstValid ? round2((v / firstValid) * 100) : null));
    return {
      ...s,
      raw_values: nextRaw,
      krw_values: nextKrw,
      values: nextNorm,
      carried_forward: nextCf
    };
  });

  if (base.overlays) {
    data.overlays = base.overlays.map((ov) => {
      const nextVals = [...ov.values];
      const nextCf = [...ov.carried_forward];
      const mq = macQuotes[ov.key];
      const liveVal = mq && Number.isFinite(Number(mq.price)) ? mq.price : null;
      if (isAppend) {
        if (liveVal !== null) {
          nextVals.push(liveVal);
          nextCf.push(false);
        } else {
          nextVals.push(nextVals.length ? nextVals[nextVals.length - 1] : null);
          nextCf.push(true);
        }
      } else if (liveVal !== null && nextVals.length) {
        nextVals[nextVals.length - 1] = liveVal;
        nextCf[nextCf.length - 1] = false;
      }
      return { ...ov, values: nextVals, carried_forward: nextCf };
    });
    if (data.overlays.length) {
      data.overlay_values = data.overlays[0].values;
      data.overlay_carried_forward = data.overlays[0].carried_forward;
    }
  }
  return true;
}

export function applyLiveToStockData(stockData, liveQuote, liveBundle = null) {
  if (!stockData || !liveQuote || !Number.isFinite(Number(liveQuote.price)) || liveQuote.price <= 0) {
    return false;
  }
  if (!stockData._dbBase) {
    stockData._dbBase = {
      price: stockData.price,
      native_price: stockData.native_price,
      change_1d_pct: stockData.change_1d_pct,
      per_ttm: stockData.per_ttm,
      per_forward: stockData.per_forward,
      pbr: stockData.pbr,
      target_price: stockData.target_price,
      target_upside_pct: stockData.target_upside_pct,
      dates: Array.isArray(stockData.dates) ? [...stockData.dates] : [],
      prices: Array.isArray(stockData.prices) ? [...stockData.prices] : [],
      overlays: Array.isArray(stockData.overlays)
        ? stockData.overlays.map((o) => ({ ...o, values: Array.isArray(o.values) ? [...o.values] : [] }))
        : null,
      benchmark: stockData.benchmark
        ? {
            ...stockData.benchmark,
            stock_indexed: Array.isArray(stockData.benchmark.stock_indexed)
              ? [...stockData.benchmark.stock_indexed]
              : null,
            bench_indexed: Array.isArray(stockData.benchmark.bench_indexed)
              ? [...stockData.benchmark.bench_indexed]
              : null
          }
        : null,
      benchmarks: stockData.benchmarks
        ? {
            ...stockData.benchmarks,
            stock_indexed: Array.isArray(stockData.benchmarks.stock_indexed)
              ? [...stockData.benchmarks.stock_indexed]
              : null,
            items: Array.isArray(stockData.benchmarks.items)
              ? stockData.benchmarks.items.map((it) => ({
                  ...it,
                  indexed: Array.isArray(it.indexed) ? [...it.indexed] : []
                }))
              : []
          }
        : null,
      fx_latest: stockData.fx_latest
    };
  }
  const base = stockData._dbBase;
  const isKrw = stockData.currency_mode === "KRW" && stockData.native_currency === "USD";
  const fxQ = liveBundle && liveBundle.macros ? liveBundle.macros.USDKRW : null;
  const effFx = isKrw ? (fxQ && fxQ.price > 0 ? fxQ.price : base.fx_latest) : null;
  const effPrice = isKrw && effFx ? round2(liveQuote.price * effFx) : liveQuote.price;

  stockData.native_price = liveQuote.price;
  stockData.price = effPrice;
  if (effFx) stockData.fx_latest = effFx;
  if (liveQuote.change_pct !== null && liveQuote.change_pct !== undefined) {
    stockData.change_1d_pct = liveQuote.change_pct;
  }
  stockData._live = liveQuote;

  const ratio = base.native_price && base.native_price > 0 ? liveQuote.price / base.native_price : 1;
  if (ratio >= 0.5 && ratio <= 2.0) {
    if (base.per_ttm !== null && base.per_ttm !== undefined) stockData.per_ttm = round2(base.per_ttm * ratio);
    if (base.per_forward !== null && base.per_forward !== undefined) stockData.per_forward = round2(base.per_forward * ratio);
    if (base.pbr !== null && base.pbr !== undefined) stockData.pbr = round2(base.pbr * ratio);
  }
  if (stockData.target_price !== null && stockData.target_price !== undefined && effPrice > 0) {
    stockData.target_upside_pct = round1(((stockData.target_price - effPrice) / effPrice) * 100);
  }

  if (base.dates.length && liveQuote.trade_date) {
    const lastDate = base.dates[base.dates.length - 1];
    if (liveQuote.trade_date >= lastDate) {
      const isAppend = liveQuote.trade_date > lastDate;
      const nextDates = isAppend ? [...base.dates, liveQuote.trade_date] : [...base.dates];
      const nextPrices = [...base.prices];
      if (isAppend) nextPrices.push(effPrice);
      else nextPrices[nextPrices.length - 1] = effPrice;
      stockData.dates = nextDates;
      stockData.prices = nextPrices;

      const macQuotes = (liveBundle && liveBundle.macros) || {};
      if (base.overlays) {
        stockData.overlays = base.overlays.map((ov) => {
          const vals = [...ov.values];
          const mq = macQuotes[ov.key];
          const liveVal = mq && Number.isFinite(Number(mq.price)) ? mq.price : null;
          if (isAppend) {
            vals.push(liveVal !== null ? liveVal : vals.length ? vals[vals.length - 1] : null);
          } else if (liveVal !== null && vals.length) {
            vals[vals.length - 1] = liveVal;
          }
          return { ...ov, values: vals };
        });
      }
      if (base.benchmarks && base.benchmarks.stock_indexed && Array.isArray(base.benchmarks.items)) {
        const sIdx = [...base.benchmarks.stock_indexed];
        const s0 = base.benchmarks.stock_base_value || base.prices.find((v) => v !== null && v > 0);
        const liveStockNorm = s0 > 0 ? round2((effPrice / s0) * 100) : sIdx[sIdx.length - 1];
        if (isAppend) sIdx.push(liveStockNorm);
        else if (sIdx.length) sIdx[sIdx.length - 1] = liveStockNorm;
        const sRet = round1((liveStockNorm || 100) - 100);

        const idxQuotes = (liveBundle && liveBundle.indices) || {};
        const nextItems = base.benchmarks.items.map((it) => {
          const bArr = [...it.indexed];
          const bq = idxQuotes[it.symbol];
          let nextVal = bArr.length ? bArr[bArr.length - 1] : null;
          if (bq && bq.price > 0 && it.base_value > 0) {
            const needFx = Boolean(base.benchmarks.krw_applied && it.native_currency === "USD");
            const bFx = needFx ? (fxQ && fxQ.price > 0 ? fxQ.price : base.fx_latest) : 1;
            if (!needFx || (bFx && bFx > 0)) {
              nextVal = round2(((bq.price * bFx) / it.base_value) * 100);
            }
          }
          if (isAppend) bArr.push(nextVal);
          else if (bArr.length && nextVal !== null) bArr[bArr.length - 1] = nextVal;
          const bRet = nextVal !== null ? round1(nextVal - 100) : it.return_pct;
          return {
            ...it,
            indexed: bArr,
            return_pct: bRet,
            alpha_pp: round1(sRet - bRet)
          };
        });
        stockData.benchmarks = {
          ...base.benchmarks,
          stock_indexed: sIdx,
          stock_return_pct: sRet,
          items: nextItems
        };
      }
      if (base.benchmark && base.benchmark.stock_indexed && base.benchmark.bench_indexed) {
        const sIdx = [...base.benchmark.stock_indexed];
        const bIdx = [...base.benchmark.bench_indexed];
        const firstPx = base.prices.find((v) => v !== null && v > 0);
        const liveStockNorm = firstPx ? round2((effPrice / firstPx) * 100) : sIdx[sIdx.length - 1];
        const lastBenchNorm = bIdx.length ? bIdx[bIdx.length - 1] : null;
        if (isAppend) {
          sIdx.push(liveStockNorm);
          bIdx.push(lastBenchNorm);
        } else if (sIdx.length) {
          sIdx[sIdx.length - 1] = liveStockNorm;
        }
        stockData.benchmark = { ...base.benchmark, stock_indexed: sIdx, bench_indexed: bIdx };
      }
    }
  }
  return true;
}

export function renderLiveStatusBadge() {
  const btn = document.getElementById("live-status-btn");
  const dot = document.getElementById("live-status-dot");
  const lbl = document.getElementById("live-status-label");
  if (!btn || !dot || !lbl) return;

  const bundle = state.liveQuotes;
  if (state.liveStatus === "loading" && !bundle) {
    dot.className = "status-dot warn";
    lbl.textContent = "시세 조회중";
    btn.classList.remove("is-live-active");
    return;
  }
  if (!bundle || state.liveStatus === "fallback") {
    dot.className = "status-dot warn";
    lbl.textContent = "종가 기준";
    btn.classList.remove("is-live-active");
    btn.title = "실시간 시세 일시 불가 · SQLite 확정 종가 표시 중 (클릭해 재시도)";
    return;
  }

  const hhmm = fmtHhmm(bundle.fetched_at);
  const liveCount = Object.values(bundle.indices || {}).filter((q) => q.is_live).length;
  if (bundle.any_live) {
    dot.className = "status-dot is-pulsing";
    lbl.textContent = hhmm ? `실시간 · ${hhmm}` : "실시간";
    btn.classList.add("is-live-active");
    btn.title = `장중 실시간 시세 오버레이 (${liveCount}개 지수 거래중 · 30초 자동 갱신 · 클릭해 즉시 새로고침)`;
  } else {
    dot.className = "status-dot";
    lbl.textContent = hhmm ? `장마감 · ${hhmm}` : "장마감 시세";
    btn.classList.remove("is-live-active");
    btn.title = `현재 장마감 · 최신 시세 반영됨 (30초 주기 확인 · 클릭해 새로고침)`;
  }
}

export async function refreshLiveQuotes({ force = false, onApplied = null } = {}) {
  const seq = ++liveReqSeq;
  if (!state.liveQuotes) {
    state.liveStatus = "loading";
    renderLiveStatusBadge();
  }
  try {
    const qs = force ? "?refresh=1" : "";
    const bundle = await apiGet(`/api/live${qs}`);
    if (seq !== liveReqSeq) return null;
    state.liveQuotes = bundle;
    state.liveError = false;
    state.liveStatus = bundle && bundle.any_live ? "live" : "closed";
    renderLiveStatusBadge();

    if (state.overview) applyLiveToOverview(state.overview, bundle);
    if (state.overlayData) applyLiveToOverlayData(state.overlayData, bundle);
    if (typeof onApplied === "function") onApplied(bundle);
    return bundle;
  } catch (_err) {
    if (seq !== liveReqSeq) return null;
    state.liveError = true;
    if (!state.liveQuotes) {
      state.liveStatus = "fallback";
    }
    renderLiveStatusBadge();
    return null;
  }
}

export async function refreshActiveStockLive({ force = false, onApplied = null } = {}) {
  if (!state.stockData || !state.stockData.ticker) return null;
  const ticker = state.stockData.ticker;
  const seq = ++stockLiveReqSeq;
  try {
    const qs = force ? "?refresh=1" : "";
    const quote = await apiGet(`/api/live/stock/${encodeURIComponent(ticker)}${qs}`);
    if (seq !== stockLiveReqSeq) return null;
    if (!state.stockData || state.stockData.ticker !== ticker) return null;
    const changed = applyLiveToStockData(state.stockData, quote, state.liveQuotes);
    if (changed && typeof onApplied === "function") onApplied(quote);
    return quote;
  } catch (_err) {
    return null;
  }
}

export function startLivePolling(onTick) {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (document.visibilityState !== "visible") return;
    if (!state.liveAuto) return;
    if (typeof onTick === "function") onTick();
  }, POLL_INTERVAL_MS);
}

export function stopLivePolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}
