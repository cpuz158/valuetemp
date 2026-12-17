/* Synchronized Underwater Drawdown (MDD) chart panel */

import { esc } from "../core/format.js";
import { isDark, palette, symbolColor } from "../core/theme.js";
import { chartSync, ensure, formatXAxisDate, instances, isCompactViewport, isTouchViewport } from "./registry.js";

export function computeUnderwaterSeries(dates, values, startIdx = 0, endIdx = null) {
  if (!Array.isArray(dates) || !Array.isArray(values) || !dates.length) {
    return { series: [], mddPct: null, peakDate: null, troughDate: null, recoveryDate: null, recoveryDays: null, currentDdPct: null };
  }
  const lastIdx = endIdx !== null && endIdx !== undefined ? Math.min(dates.length - 1, endIdx) : dates.length - 1;
  const firstIdx = Math.max(0, Math.min(lastIdx, startIdx));
  const series = Array(dates.length).fill(null);

  let runningPeak = -Infinity;
  let runningPeakIdx = firstIdx;
  let mddPct = 0;
  let mddPeakIdx = -1;
  let mddTroughIdx = -1;
  let currentDdPct = null;

  for (let i = firstIdx; i <= lastIdx; i++) {
    const raw = values[i];
    if (raw === null || raw === undefined || !Number.isFinite(Number(raw)) || Number(raw) <= 0) continue;
    const v = Number(raw);
    if (v > runningPeak) {
      runningPeak = v;
      runningPeakIdx = i;
    }
    const dd = runningPeak > 0 ? Math.min(0, ((v - runningPeak) / runningPeak) * 100) : 0;
    series[i] = Number(dd.toFixed(2));
    currentDdPct = Number(dd.toFixed(1));
    if (dd < mddPct) {
      mddPct = dd;
      mddPeakIdx = runningPeakIdx;
      mddTroughIdx = i;
    }
  }

  if (mddTroughIdx < 0) {
    return { series, mddPct: 0, peakDate: dates[firstIdx], troughDate: dates[firstIdx], recoveryDate: dates[firstIdx], recoveryDays: 0, currentDdPct };
  }

  const peakVal = Number(values[mddPeakIdx]);
  let recoveryIdx = -1;
  for (let j = mddTroughIdx + 1; j <= lastIdx; j++) {
    const raw = values[j];
    if (raw !== null && raw !== undefined && Number(raw) >= peakVal) {
      recoveryIdx = j;
      break;
    }
  }
  const peakDate = dates[mddPeakIdx];
  const troughDate = dates[mddTroughIdx];
  const recoveryDate = recoveryIdx >= 0 ? dates[recoveryIdx] : null;
  const recoveryDays =
    recoveryDate && peakDate
      ? Math.max(1, Math.round((Date.parse(recoveryDate) - Date.parse(peakDate)) / 86400000))
      : null;

  return {
    series,
    mddPct: Number(mddPct.toFixed(1)),
    peakDate,
    troughDate,
    recoveryDate,
    recoveryDays,
    currentDdPct
  };
}

export function disposeMdd() {
  if (window.echarts && typeof window.echarts.disconnect === "function") {
    try { window.echarts.disconnect("vt-overlay-mdd"); } catch (_e) {}
  }
  if (instances.mdd && !instances.mdd.isDisposed()) {
    instances.mdd.dispose();
  }
  delete instances.mdd;
}

export function renderMddUnderwater(elId, data, opts = {}) {
  if (!data || !Array.isArray(data.dates) || !data.dates.length) {
    disposeMdd();
    return null;
  }
  const chart = ensure("mdd", elId, true);
  if (!chart) return null;
  const p = palette();
  const compact = isCompactViewport();
  const isMulti = Boolean(data.isMulti);
  const meta = chartSync.lastOverlayMeta || {
    plotDates: data.dates,
    lastRealIdx: data.dates.length - 1,
    futureSlots: 0,
    gridLeft: compact ? 46 : 64,
    gridRight: compact ? 16 : 24,
    dataZoom: {}
  };
  const plotDates = meta.plotDates;
  const padNulls = meta.futureSlots > 0 ? Array(meta.futureSlots).fill(null) : [];
  const items = isMulti
    ? data.series.map((s) => ({ symbol: s.symbol, values: s.values, color: symbolColor(s.symbol) }))
    : [{ symbol: data.symbol, values: data.prices, color: p.expensive }];

  const statsBySymbol = {};
  const seriesList = [];
  let minDd = -10;
  const ddLookupBySym = {};

  items.forEach((it) => {
    const uw = computeUnderwaterSeries(data.dates, it.values, 0, meta.lastRealIdx);
    statsBySymbol[it.symbol] = uw;
    ddLookupBySym[it.symbol] = uw.series;
    if (uw.mddPct !== null && uw.mddPct < minDd) minDd = uw.mddPct;
    const padded = uw.series.concat(padNulls);
    seriesList.push({
      name: `${it.symbol} 낙폭`,
      type: "line",
      progressive: 0,
      showSymbol: false,
      connectNulls: false,
      smooth: 0.08,
      data: padded,
      lineStyle: { color: it.color, width: isMulti ? 1.3 : 1.4 },
      itemStyle: { color: it.color },
      areaStyle: !isMulti
        ? { color: it.color, opacity: isDark() ? 0.16 : 0.13, origin: "start" }
        : undefined,
      markPoint:
        !isMulti && uw.troughDate && uw.mddPct !== null && uw.mddPct < 0
          ? {
              symbol: "circle",
              symbolSize: 7,
              silent: true,
              itemStyle: { color: it.color, borderColor: p.surface, borderWidth: 1.5 },
              label: {
                show: true,
                position: "bottom",
                distance: 4,
                formatter: `MDD ${uw.mddPct.toFixed(1)}%`,
                color: it.color,
                backgroundColor: p.surface,
                borderColor: it.color,
                borderWidth: 1,
                borderRadius: 3,
                padding: [1, 5],
                fontFamily: p.mono,
                fontSize: compact ? 8.5 : 9.5,
                fontWeight: 700
              },
              data: [{ coord: [uw.troughDate, uw.mddPct] }]
            }
          : undefined
    });
  });

  // Project visible user marks onto the Underwater curve so users see entry drawdown depth
  const rawMarks = opts.showMarks !== false && Array.isArray(opts.userMarks) ? opts.userMarks : [];
  if (rawMarks.length) {
    const dtIdxMap = new Map();
    data.dates.forEach((d, i) => dtIdxMap.set(d, i));
    const markColorMap = {
      buy: p.cheap,
      sell: p.expensive,
      memo: p.avg5
    };
    const markPts = [];
    rawMarks.forEach((mk) => {
      const ddArr = ddLookupBySym[mk.symbol];
      if (!ddArr || !dtIdxMap.has(mk.date)) return;
      const idx = dtIdxMap.get(mk.date);
      const ddVal = ddArr[idx];
      if (ddVal === null || ddVal === undefined) return;
      markPts.push({
        value: [mk.date, ddVal],
        itemStyle: {
          color: markColorMap[mk.type] || markColorMap.memo,
          borderColor: p.surface,
          borderWidth: 1.5
        }
      });
    });
    if (markPts.length) {
      seriesList.push({
        name: "_mddMarks",
        type: "scatter",
        z: 8,
        silent: true,
        progressive: 0,
        symbolSize: 7,
        tooltip: { show: false },
        data: markPts
      });
    }
  }

  const yMin = Math.max(-95, Math.floor((minDd - 4) / 10) * 10);
  const dzInit = {};
  if (meta.dataZoom) {
    if (meta.dataZoom.start !== undefined) dzInit.start = meta.dataZoom.start;
    if (meta.dataZoom.end !== undefined) dzInit.end = meta.dataZoom.end;
    if (meta.dataZoom.start === undefined && meta.dataZoom.startValue !== undefined) dzInit.startValue = meta.dataZoom.startValue;
    if (meta.dataZoom.end === undefined && meta.dataZoom.endValue !== undefined) dzInit.endValue = meta.dataZoom.endValue;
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
        textStyle: { color: p.text, fontSize: compact ? 11 : 11.5, fontFamily: p.mono },
        formatter: (params) => {
          if (!params || !params.length) return "";
          const idx = params[0].dataIndex;
          if (idx > meta.lastRealIdx) return "";
          const lines = [`<strong>${esc(data.dates[idx])}</strong>`];
          params.forEach((pt) => {
            if (!pt.seriesName || pt.seriesName.startsWith("_")) return;
            if (pt.value === null || pt.value === undefined) return;
            lines.push(`${pt.marker} ${esc(pt.seriesName)}: <strong>${Number(pt.value).toFixed(1)}%</strong>`);
          });
          return lines.join("<br/>");
        }
      },
      grid: {
        left: meta.gridLeft,
        right: meta.gridRight,
        top: 12,
        bottom: 24
      },
      dataZoom: [
        {
          type: "inside",
          xAxisIndex: 0,
          disabled: isTouchViewport(),
          zoomOnMouseWheel: isTouchViewport() ? false : "ctrl",
          moveOnMouseMove: !isTouchViewport(),
          moveOnMouseWheel: false,
          preventDefaultMouseMove: !isTouchViewport(),
          filterMode: "weakFilter",
          ...dzInit
        }
      ],
      xAxis: {
        type: "category",
        data: plotDates,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: {
          color: p.textMuted,
          fontSize: compact ? 9.5 : 10.5,
          hideOverlap: true,
          formatter: (v) => formatXAxisDate(v, data.range, Boolean(opts.zoomWindow))
        }
      },
      yAxis: {
        type: "value",
        max: 0,
        min: yMin,
        splitNumber: 3,
        axisLabel: {
          color: p.textMuted,
          fontSize: compact ? 9.5 : 10.5,
          formatter: "{value}%"
        },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      series: seriesList
    },
    true
  );

  chart.on("datazoom", () => {
    try {
      const curOpt = chart.getOption();
      const dz = curOpt && Array.isArray(curOpt.dataZoom) ? curOpt.dataZoom[0] : null;
      if (dz && !chartSync.syncingZoomGuard && instances.overlay && !instances.overlay.isDisposed()) {
        chartSync.syncingZoomGuard = true;
        instances.overlay.dispatchAction({
          type: "dataZoom",
          dataZoomIndex: 0,
          start: dz.start,
          end: dz.end
        });
        setTimeout(() => { chartSync.syncingZoomGuard = false; }, 0);
      }
    } catch (_e) {}
  });

  if (instances.overlay && !instances.overlay.isDisposed() && window.echarts && typeof window.echarts.connect === "function") {
    instances.overlay.group = "vt-overlay-mdd";
    chart.group = "vt-overlay-mdd";
    window.echarts.connect("vt-overlay-mdd");
  }
  chart.resize();
  return { statsBySymbol };
}

