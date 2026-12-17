/* Individual stock price x macro/sentiment/benchmark chart, synced MDD, and annual PER/PBR bar chart */

import { MACRO_DASHES } from "../core/constants.js";
import { esc } from "../core/format.js";
import { cssVar, isDark, macroColor, palette, symbolColor } from "../core/theme.js";
import { computeUnderwaterSeries } from "./mdd.js";
import { attachNonEmptyLegendGuard, ensure, formatXAxisDate, instances, isCompactViewport, isTouchViewport } from "./registry.js";

function fmtStockPx(val, currency) {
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

export function disposeStockCharts() {
  ["stockMain", "stockMdd", "stockAnnual"].forEach((k) => {
    if (instances[k] && !instances[k].isDisposed()) {
      instances[k].dispose();
    }
    delete instances[k];
  });
}

export function renderStockMainChart(elId, data, opts = {}) {
  if (!data || !Array.isArray(data.dates) || !data.dates.length) return;
  let prevZoom = null;
  let prevLegendSelected = null;
  if (opts.preserveZoom && instances.stockMain && !instances.stockMain.isDisposed()) {
    try {
      const curOpt = instances.stockMain.getOption();
      const dz = curOpt && Array.isArray(curOpt.dataZoom) ? curOpt.dataZoom[0] : null;
      if (dz && Number.isFinite(Number(dz.start)) && Number.isFinite(Number(dz.end))) {
        prevZoom = { start: Number(dz.start), end: Number(dz.end) };
      }
      const lg = curOpt && Array.isArray(curOpt.legend) ? curOpt.legend[0] : null;
      if (lg && lg.selected && typeof lg.selected === "object") {
        prevLegendSelected = { ...lg.selected };
      }
    } catch (_e) {}
  }
  const chart = ensure("stockMain", elId, true);
  if (!chart) return;
  const p = palette();
  const compact = isCompactViewport();
  const dark = isDark();
  const accentCol = cssVar("--accent") || (dark ? "#4CD49A" : "#1E6B4B");
  const benchCol = p.textMuted;
  const targetCol = p.avg5 || (dark ? "#FBBF24" : "#B45309");

  const benchGroup = data.benchmarks && Array.isArray(data.benchmarks.items) && data.benchmarks.items.length
    ? data.benchmarks
    : data.benchmark && Array.isArray(data.benchmark.stock_indexed)
      ? {
          stock_indexed: data.benchmark.stock_indexed,
          items: [
            {
              symbol: data.benchmark.symbol,
              name: data.benchmark.name,
              indexed: data.benchmark.bench_indexed,
              return_pct: data.benchmark.bench_return_pct,
              alpha_pp: data.benchmark.alpha_pp
            }
          ]
        }
      : null;
  const useBench = Boolean(opts.benchmark && benchGroup && benchGroup.items.length);
  const showTarget = Boolean(opts.showTarget && !useBench && data.target_price && data.target_price > 0);
  const overlays = (data.overlays || []).filter(
    (o) => o && o.has_data !== false && Array.isArray(o.values) && o.values.some((v) => v !== null && v !== undefined)
  );

  const series = [];
  const yAxes = [];

  if (useBench) {
    const b = benchGroup;
    yAxes.push({
      type: "value",
      scale: true,
      name: b.krw_applied ? "Base=100 (원화)" : "Base=100",
      nameGap: 10,
      nameTextStyle: { color: p.textMuted, fontSize: compact ? 10 : 11 },
      axisLabel: { color: p.textMuted, fontSize: compact ? 10 : 11 },
      splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
    });
    series.push({
      name: `${data.name} (${data.ticker})`,
      type: "line",
      progressive: 0,
      showSymbol: false,
      smooth: 0.08,
      data: b.stock_indexed,
      lineStyle: { color: accentCol, width: 2.2 },
      itemStyle: { color: accentCol },
      areaStyle: { color: accentCol, opacity: dark ? 0.12 : 0.08 },
      markLine: {
        symbol: "none",
        silent: true,
        lineStyle: { color: p.textMuted, type: "dotted", width: 1 },
        label: { show: false },
        data: [{ yAxis: 100 }]
      }
    });
    const dashPatterns = [[6, 3], [3, 3], [8, 3, 2, 3], [5, 4], [2, 2], [10, 3]];
    b.items.forEach((item, bi) => {
      const col = symbolColor(item.symbol) || benchCol;
      series.push({
        name: item.symbol,
        type: "line",
        progressive: 0,
        showSymbol: false,
        smooth: 0.08,
        data: item.indexed,
        lineStyle: { color: col, width: 1.55, type: dashPatterns[bi % dashPatterns.length] },
        itemStyle: { color: col }
      });
    });
  } else {
    const validPrices = (data.prices || []).filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
    const maxPx = validPrices.length ? Math.max(...validPrices) : 0;
    const minPx = validPrices.length ? Math.min(...validPrices) : 0;
    const targetNum = showTarget ? Number(data.target_price) : null;
    const yMax = showTarget ? Math.ceil(Math.max(maxPx, targetNum) * 1.07) : undefined;
    const yMin = showTarget && targetNum > 0 && targetNum < minPx ? Math.floor(targetNum * 0.93) : undefined;
    yAxes.push({
      type: "value",
      scale: true,
      min: yMin,
      max: yMax,
      name: data.currency || "USD",
      nameGap: 12,
      nameTextStyle: { color: p.textMuted, fontSize: compact ? 10 : 11, align: "left" },
      axisLabel: {
        color: p.textMuted,
        fontSize: compact ? 10 : 11,
        formatter: (v) => (data.currency === "KRW" ? Number(v).toLocaleString("en-US") : v)
      },
      splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
    });
    series.push({
      name: `${data.name} (${data.ticker})`,
      type: "line",
      progressive: 0,
      showSymbol: false,
      smooth: 0.1,
      data: data.prices,
      lineStyle: { color: accentCol, width: 2.0 },
      itemStyle: { color: accentCol },
      areaStyle: { color: accentCol, opacity: dark ? 0.12 : 0.08 },
      markLine: showTarget
        ? {
            symbol: "none",
            lineStyle: { color: targetCol, type: "dashed", width: 1.5 },
            label: {
              position: "insideEndTop",
              distance: 4,
              color: targetCol,
              backgroundColor: p.surface,
              padding: [2, 5],
              borderRadius: 3,
              fontSize: compact ? 10 : 11,
              fontFamily: p.mono,
              formatter: `목표가 ${fmtStockPx(data.target_price, data.currency)}`
            },
            data: [{ yAxis: Number(data.target_price) }]
          }
        : undefined
    });
  }

  // Right-axis macro / sentiment overlay(s)
  if (overlays.length === 1) {
    const ov = overlays[0];
    const col = macroColor(ov.key);
    const dash = MACRO_DASHES[ov.key] || [5, 3];
    const isVk = ov.key === "VKOSPI";
    yAxes.push({
      type: "value",
      scale: ov.key !== "CNN_FG",
      min: ov.key === "CNN_FG" ? 0 : undefined,
      max: ov.key === "CNN_FG" ? 100 : undefined,
      inverse: isVk,
      name: compact ? "" : `${ov.name} (${ov.unit || ""})`,
      nameGap: 10,
      nameTextStyle: { color: col, fontSize: 11 },
      axisLabel: { color: col, fontSize: compact ? 10 : 11 },
      splitLine: { show: false }
    });
    series.push({
      name: ov.name,
      type: "line",
      yAxisIndex: 1,
      progressive: 0,
      showSymbol: false,
      step: ov.key === "FEDFUNDS" ? "end" : false,
      data: ov.values,
      lineStyle: { color: col, width: 1.4, type: dash === "solid" ? "solid" : dash },
      itemStyle: { color: col }
    });
  } else if (overlays.length > 1) {
    // Normalize multiple overlays onto 0..100 scale on right axis
    yAxes.push({
      type: "value",
      min: 0,
      max: 100,
      name: compact ? "" : "중첩 지표 (상대위치)",
      nameGap: 10,
      nameTextStyle: { color: p.textMuted, fontSize: 10.5 },
      axisLabel: { color: p.textMuted, fontSize: 10, formatter: "{value}%" },
      splitLine: { show: false }
    });
    overlays.forEach((ov) => {
      const col = macroColor(ov.key);
      const dash = MACRO_DASHES[ov.key] || [5, 3];
      const nums = ov.values.filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);
      const lo = nums.length ? Math.min(...nums) : 0;
      const hi = nums.length ? Math.max(...nums) : 1;
      const span = hi - lo || 1;
      const norm = ov.values.map((v) => (v !== null && v !== undefined ? Number((((Number(v) - lo) / span) * 100).toFixed(1)) : null));
      series.push({
        name: ov.name,
        type: "line",
        yAxisIndex: 1,
        progressive: 0,
        showSymbol: false,
        step: ov.key === "FEDFUNDS" ? "end" : false,
        data: norm,
        lineStyle: { color: col, width: 1.35, type: dash === "solid" ? "solid" : dash },
        itemStyle: { color: col }
      });
    });
  }

  const legendNames = Array.from(new Set(series.map((s) => s.name).filter(Boolean)));
  const canToggleLegend = legendNames.length > 1;
  let restoredLegendSelected = undefined;
  if (canToggleLegend && prevLegendSelected) {
    const mapped = {};
    let anyVisible = false;
    legendNames.forEach((n) => {
      const isVis = prevLegendSelected[n] !== false;
      mapped[n] = isVis;
      if (isVis) anyVisible = true;
    });
    if (anyVisible) restoredLegendSelected = mapped;
  }

  chart.setOption(
    {
      animation: false,
      backgroundColor: p.surface,
      tooltip: {
        trigger: "axis",
        transitionDuration: 0,
        confine: true,
        backgroundColor: p.surface,
        borderColor: p.border,
        borderWidth: 1,
        textStyle: { color: p.text, fontSize: compact ? 11 : 12, fontFamily: p.mono },
        formatter: (params) => {
          if (!params || !params.length) return "";
          const idx = params[0].dataIndex;
          const dt = data.dates[idx];
          const lines = [`<strong>${esc(dt)}</strong>`];
          if (useBench) {
            const b = benchGroup;
            const sv = b.stock_indexed[idx];
            const sRet = sv !== null && sv !== undefined ? sv - 100 : null;
            lines.push(
              `<span style="display:inline-block;margin-right:5px;border-radius:50%;width:8px;height:8px;background:${accentCol}"></span>${esc(data.name)} (${esc(data.ticker)}): <strong>${sv !== null && sv !== undefined ? sv.toFixed(1) : "—"}</strong> (${sRet !== null ? `${sRet >= 0 ? "+" : ""}${sRet.toFixed(1)}%` : "—"})`
            );
            b.items.forEach((item) => {
              const bv = item.indexed[idx];
              const bRet = bv !== null && bv !== undefined ? bv - 100 : null;
              const col = symbolColor(item.symbol) || benchCol;
              const diff = sRet !== null && bRet !== null ? sRet - bRet : null;
              const diffTxt = diff !== null ? ` · 알파 ${diff >= 0 ? "+" : ""}${diff.toFixed(1)}%p` : "";
              lines.push(
                `<span style="display:inline-block;margin-right:5px;border-radius:50%;width:8px;height:8px;background:${col}"></span>${esc(item.symbol)}: <strong>${bv !== null && bv !== undefined ? bv.toFixed(1) : "—"}</strong> (${bRet !== null ? `${bRet >= 0 ? "+" : ""}${bRet.toFixed(1)}%` : "—"}${diffTxt})`
              );
            });
          } else {
            const px = data.prices[idx];
            let extra = "";
            if (data.currency_mode === "KRW" && data.native_prices && data.fx_values && data.fx_values[idx]) {
              extra = ` <span style="color:${p.textMuted}">($${Number(data.native_prices[idx]).toFixed(2)} × ${Math.round(data.fx_values[idx]).toLocaleString("en-US")})</span>`;
            }
            lines.push(
              `<span style="display:inline-block;margin-right:5px;border-radius:50%;width:8px;height:8px;background:${accentCol}"></span>${esc(data.name)}: <strong>${fmtStockPx(px, data.currency)}</strong>${extra}`
            );
          }
          overlays.forEach((ov) => {
            const v = ov.values[idx];
            const col = macroColor(ov.key);
            if (v !== null && v !== undefined) {
              lines.push(
                `<span style="display:inline-block;margin-right:5px;border-radius:50%;width:8px;height:8px;background:${col}"></span>${esc(ov.name)}: <strong>${Number(v).toFixed(ov.key === "USDKRW" ? 1 : 2)} ${esc(ov.unit || "")}</strong>`
              );
            }
          });
          return lines.join("<br/>");
        }
      },
      legend: {
        type: "scroll",
        top: 0,
        left: "center",
        selectedMode: canToggleLegend,
        selected: restoredLegendSelected,
        textStyle: { color: p.textMuted, fontSize: compact ? 10.5 : 12 }
      },
      grid: compact
        ? { left: 52, right: overlays.length ? 46 : 14, top: 54, bottom: 30 }
        : { left: 68, right: overlays.length ? 68 : 24, top: 48, bottom: 32 },
      dataZoom: [
        {
          type: "inside",
          xAxisIndex: 0,
          start: prevZoom ? prevZoom.start : 0,
          end: prevZoom ? prevZoom.end : 100,
          disabled: isTouchViewport(),
          zoomOnMouseWheel: isTouchViewport() ? false : "ctrl",
          moveOnMouseMove: !isTouchViewport(),
          moveOnMouseWheel: false,
          preventDefaultMouseMove: !isTouchViewport(),
          filterMode: "none"
        }
      ],
      xAxis: {
        type: "category",
        data: data.dates,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: {
          color: p.textMuted,
          fontSize: compact ? 10 : 11,
          hideOverlap: true,
          formatter: (v) => formatXAxisDate(v, data.range, false)
        }
      },
      yAxis: yAxes,
      series
    },
    true
  );
  if (canToggleLegend) attachNonEmptyLegendGuard(chart);
  chart.resize();
}

export function renderStockMddChart(elId, data) {
  if (!data || !Array.isArray(data.dates) || !data.dates.length) return null;
  const chart = ensure("stockMdd", elId, true);
  if (!chart) return null;
  const p = palette();
  const compact = isCompactViewport();
  const ddCol = p.expensive;
  const hasOverlay = (data.overlays || []).some(
    (o) => o && o.has_data !== false && Array.isArray(o.values) && o.values.some((v) => v !== null && v !== undefined)
  );
  const uw = computeUnderwaterSeries(data.dates, data.prices, 0, data.dates.length - 1);

  chart.setOption(
    {
      animation: false,
      backgroundColor: p.surface,
      tooltip: {
        trigger: "axis",
        transitionDuration: 0,
        confine: true,
        backgroundColor: p.surface,
        borderColor: p.border,
        borderWidth: 1,
        textStyle: { color: p.text, fontSize: compact ? 10.5 : 11.5, fontFamily: p.mono },
        formatter: (params) => {
          if (!params || !params.length) return "";
          const i = params[0].dataIndex;
          const dd = uw.series[i];
          return `<strong>${esc(data.dates[i])}</strong><br/>고점 대비 낙폭: <strong style="color:${ddCol}">${dd !== null ? `${dd.toFixed(1)}%` : "—"}</strong>`;
        }
      },
      grid: compact
        ? { left: 52, right: hasOverlay ? 46 : 14, top: 14, bottom: 24 }
        : { left: 68, right: hasOverlay ? 68 : 24, top: 14, bottom: 24 },
      xAxis: {
        type: "category",
        data: data.dates,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: {
          color: p.textMuted,
          fontSize: compact ? 9.5 : 10.5,
          hideOverlap: true,
          formatter: (v) => formatXAxisDate(v, data.range, false)
        }
      },
      yAxis: {
        type: "value",
        max: 0,
        axisLabel: { color: p.textMuted, fontSize: compact ? 9.5 : 10.5, formatter: "{value}%" },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      series: [
        {
          name: "MDD",
          type: "line",
          progressive: 0,
          showSymbol: false,
          data: uw.series,
          lineStyle: { color: ddCol, width: 1.4 },
          itemStyle: { color: ddCol },
          areaStyle: { color: ddCol, opacity: isDark() ? 0.2 : 0.14 }
        }
      ]
    },
    true
  );
  chart.resize();
  return uw;
}

export function renderStockAnnualChart(elId, data, metric = "per") {
  const rows = (data && Array.isArray(data.annual)) ? data.annual : [];
  if (!rows.length) {
    if (instances.stockAnnual && !instances.stockAnnual.isDisposed()) {
      instances.stockAnnual.dispose();
    }
    delete instances.stockAnnual;
    const el = document.getElementById(elId);
    if (el) el.innerHTML = "";
    return;
  }
  const chart = ensure("stockAnnual", elId, true);
  if (!chart) return;
  const p = palette();
  const compact = isCompactViewport();
  const accentCol = cssVar("--accent") || (isDark() ? "#4CD49A" : "#1E6B4B");
  const isPer = metric === "per";

  const labels = rows.map((r) => r.label);
  const bars = rows.map((r) => ({
    value: isPer ? r.per : r.pbr,
    itemStyle: {
      color: r.is_live ? accentCol : r.is_estimate ? p.grid : p.bar,
      borderColor: r.is_estimate ? p.avg5 : "transparent",
      borderWidth: r.is_estimate ? 1.5 : 0,
      borderType: r.is_estimate ? "dashed" : "solid",
      borderRadius: [4, 4, 0, 0]
    }
  }));

  chart.setOption(
    {
      animation: false,
      backgroundColor: p.surface,
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: p.surface,
        borderColor: p.border,
        borderWidth: 1,
        textStyle: { color: p.text, fontSize: compact ? 11 : 12, fontFamily: p.mono },
        formatter: (params) => {
          if (!params || !params.length) return "";
          const i = params[0].dataIndex;
          const r = rows[i];
          const val = isPer ? r.per : r.pbr;
          return `<strong>${esc(r.label)}</strong><br/>${isPer ? "PER" : "PBR"}: <strong>${val !== null && val !== undefined ? `${val.toFixed(2)}x` : "적자/미집계"}</strong><br/>매출 ${esc(r.revenue_text)} · EPS ${esc(r.eps_text)}`;
        }
      },
      grid: { left: 48, right: 16, top: 20, bottom: 28 },
      xAxis: {
        type: "category",
        data: labels,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: { color: p.textMuted, fontSize: compact ? 10.5 : 11.5 }
      },
      yAxis: {
        type: "value",
        axisLabel: { color: p.textMuted, fontSize: compact ? 10 : 11, formatter: "{value}x" },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      series: [
        {
          name: isPer ? "PER" : "PBR",
          type: "bar",
          barMaxWidth: 42,
          data: bars,
          label: {
            show: true,
            position: "top",
            color: p.textMuted,
            fontSize: 10.5,
            fontFamily: p.mono,
            formatter: (param) => (param.value !== null && param.value !== undefined ? `${Number(param.value).toFixed(1)}x` : "")
          }
        }
      ]
    },
    true
  );
  chart.resize();
}
