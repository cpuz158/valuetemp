/* Main price x sentiment/macro overlay, fair-value river, and magnetic target-mark renderer */

import { MACRO_DASHES, MACRO_RISK_ZONES, macroRiskZone } from "../core/constants.js";
import { esc } from "../core/format.js";
import { isDark, macroColor, palette, symbolColor } from "../core/theme.js";
import {
  attachNonEmptyLegendGuard,
  buildDataZoom,
  chartSync,
  ensure,
  formatXAxisDate,
  instances,
  interpolateFairSeries,
  isCompactViewport,
  movingAverage,
  niceLinearBounds
} from "./registry.js";

function buildRightAxisAndBand(ov, overlayValues, opts, p) {
  const isSent = ov.kind === "sentiment";
  const isVk = ov.key === "VKOSPI";
  const invert = isVk && opts.invertVkospi;

  let vkMax = 60;
  if (isVk && Array.isArray(overlayValues)) {
    const nums = overlayValues.filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
    if (nums.length) {
      const peak = Math.max(...nums);
      vkMax = Math.max(60, Math.ceil((peak + 6) / 10) * 10);
    }
  }

  const markAreaData = [];
  const compact = isCompactViewport();
  const isFedFunds = ov.key === "FEDFUNDS";
  let macroAxisMin = undefined;
  let macroAxisMax = undefined;

  if (isSent && opts.showBands) {
    if (isVk) {
      markAreaData.push([{ yAxis: 28, itemStyle: { color: p.fearBand } }, { yAxis: vkMax }]);
      markAreaData.push([{ yAxis: 10, itemStyle: { color: p.greedBand } }, { yAxis: 14 }]);
    } else {
      markAreaData.push([{ yAxis: 0, itemStyle: { color: p.fearBand } }, { yAxis: 25 }]);
      markAreaData.push([{ yAxis: 75, itemStyle: { color: p.greedBand } }, { yAxis: 100 }]);
    }
  } else if (!isSent && opts.showBands && MACRO_RISK_ZONES[ov.key] && Array.isArray(overlayValues)) {
    const nums = overlayValues
      .filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v)))
      .map(Number);
    if (nums.length) {
      const z = MACRO_RISK_ZONES[ov.key];
      const dMin = Math.min(...nums);
      const dMax = Math.max(...nums);
      const rawSpan = Math.max(dMax - dMin, Math.abs(dMax) * 0.08, 0.4);
      const pad = rawSpan * 0.1;
      let rMin = isFedFunds ? 0 : dMin - pad;
      let rMax = dMax + pad;
      // Gently round bounds to clean numbers so right-axis ticks stay readable
      const dec = rawSpan >= 20 ? 0 : rawSpan >= 3 ? 1 : 2;
      const factor = Math.pow(10, dec);
      rMin = isFedFunds ? 0 : Math.floor(rMin * factor) / factor;
      rMax = Math.ceil(rMax * factor) / factor;
      macroAxisMin = rMin;
      macroAxisMax = rMax;

      const pushZoneBand = (band, color, labelText, labelPos) => {
        if (!band) return;
        const lo = band[0] === null ? rMin : Math.max(band[0], rMin);
        const hi = band[1] === null ? rMax : Math.min(band[1], rMax);
        if (hi <= lo) return;
        markAreaData.push([
          {
            yAxis: lo,
            itemStyle: { color },
            label: {
              show: !compact,
              position: labelPos,
              distance: 5,
              formatter: labelText,
              color: p.textMuted,
              fontFamily: p.mono,
              fontSize: 9.5
            }
          },
          { yAxis: hi }
        ]);
      };

      pushZoneBand(z.safe, p.fearBand, `안전 ${z.safeText}`, z.safe[1] === null ? "insideTopRight" : "insideBottomRight");
      pushZoneBand(z.risk, p.greedBand, `위험 ${z.riskText}`, z.risk[0] === null ? "insideBottomRight" : "insideTopRight");
    }
  }

  const COMPACT_OV_NAMES = {
    CNN_FG: "F&G",
    VKOSPI: "VKOSPI",
    FEDFUNDS: "기준(%)",
    US10Y: "10Y(%)",
    US10Y2Y: "장단기",
    WTI: "WTI",
    USDKRW: "환율",
    HY_OAS: "HY",
    DXY: "DXY"
  };
  const rightAxis = {
    type: "value",
    name: compact ? (COMPACT_OV_NAMES[ov.key] || ov.key) : `${ov.name} (${ov.unit})`,
    nameLocation: invert ? "start" : "end",
    nameGap: compact ? 10 : 14,
    scale: !isSent && !isFedFunds,
    nameTextStyle: { color: p.textMuted, fontSize: compact ? 10 : 11, align: "right" },
    axisLabel: {
      color: p.textMuted,
      fontSize: compact ? 10 : 11,
      formatter: ov.unit === "%" ? "{value}%" : undefined
    },
    splitLine: { show: false }
  };
  if (macroAxisMin !== undefined && macroAxisMax !== undefined) {
    rightAxis.min = macroAxisMin;
    rightAxis.max = macroAxisMax;
  } else if (isFedFunds) {
    rightAxis.min = 0;
  }
  if (isSent) {
    rightAxis.min = isVk ? 10 : 0;
    rightAxis.max = isVk ? vkMax : 100;
    rightAxis.interval = isVk ? (vkMax > 70 ? 20 : 10) : 25;
    rightAxis.inverse = invert;
  }

  return { rightAxis, markAreaData, rightColor: isSent ? p.sent : p.macro };
}


export function renderOverlay(elId, data, opts) {
  let preservedZoom = null;
  let preservedLegend = null;
  if (opts && opts.preserveZoom && instances.overlay && !instances.overlay.isDisposed()) {
    try {
      const curOpt = instances.overlay.getOption();
      const dz = curOpt && Array.isArray(curOpt.dataZoom) ? curOpt.dataZoom[0] : null;
      if (dz && (dz.start !== undefined || dz.startValue !== undefined)) {
        preservedZoom = { start: dz.start, end: dz.end, startValue: dz.startValue, endValue: dz.endValue };
      }
      const lg = curOpt && Array.isArray(curOpt.legend) ? curOpt.legend[0] : null;
      if (lg && lg.selected && typeof lg.selected === "object") {
        preservedLegend = { ...lg.selected };
      }
    } catch (_e) {}
  }
  // Recreate canvas cleanly on every overlay render so ECharts 5.6 never leaves ghost layers on log/baseline switches
  const chart = ensure("overlay", elId, true);
  if (!chart) return;
  if (!data || !Array.isArray(data.dates) || data.dates.length === 0) {
    chart.resize();
    return;
  }
  const p = palette();
  const isMulti = Boolean(data.isMulti);
  const chartType = opts.chartType || "line"; // line | scatter | dot-trend
  const ovListRaw = Array.isArray(data.overlays) && data.overlays.length
    ? data.overlays
    : (data.overlay ? [{ ...data.overlay, values: data.overlay_values, carried_forward: data.overlay_carried_forward, has_data: data.overlay_has_data }] : []);
  const activeOverlays = ovListRaw.filter((o) => o && Array.isArray(o.values) && o.values.some((v) => v !== null && v !== undefined));
  const isMultiOverlay = activeOverlays.length > 1;
  const overlaysSameUnit = data.overlays_same_unit !== undefined ? Boolean(data.overlays_same_unit) : true;
  const needsMacroNorm = isMultiOverlay && !overlaysSameUnit;
  const hasOverlayData = activeOverlays.length > 0;

  let rightAxis;
  let markAreaData = [];
  let rightColor = p.macro;
  let useMinMaxNorm = false;

  if (!isMultiOverlay) {
    const ovSingle = activeOverlays[0] || data.overlay || { key: "CNN_FG", kind: "sentiment", name: "심리", unit: "pt" };
    const built = buildRightAxisAndBand(ovSingle, ovSingle.values || data.overlay_values, opts, p);
    rightAxis = built.rightAxis;
    markAreaData = built.markAreaData;
    rightColor = ovSingle.kind === "sentiment" ? p.sent : macroColor(ovSingle.key);
  } else {
    const compactAxis = isCompactViewport();
    if (needsMacroNorm) {
      // Use clean 0..100 visible-window min-max normalization so mixed units (WTI $, US10Y %, CNN F&G, VKOSPI)
      // never squash each other while hover tooltips always show exact raw native values
      useMinMaxNorm = true;
      rightAxis = {
        type: "value",
        name: compactAxis ? "정규화(0~100)" : "중첩 지표 구간 정규화 (0=최저 · 100=최고)",
        nameGap: compactAxis ? 10 : 14,
        min: 0,
        max: 100,
        interval: 25,
        nameTextStyle: { color: p.textMuted, fontSize: compactAxis ? 10 : 11, align: "right" },
        axisLabel: { color: p.textMuted, fontSize: compactAxis ? 10 : 11 },
        splitLine: { show: false }
      };
    } else {
      const sharedUnit = activeOverlays[0].unit || "%";
      const isPctFamily = sharedUnit === "%" || sharedUnit === "%p";
      rightAxis = {
        type: "value",
        name: compactAxis ? sharedUnit : `금리·스프레드 (${sharedUnit})`,
        nameGap: compactAxis ? 10 : 14,
        scale: true,
        nameTextStyle: { color: p.textMuted, fontSize: compactAxis ? 10 : 11, align: "right" },
        axisLabel: {
          color: p.textMuted,
          fontSize: compactAxis ? 10 : 11,
          formatter: isPctFamily ? "{value}%" : undefined
        },
        splitLine: { show: false }
      };
    }
  }
  if (!hasOverlayData) {
    rightAxis.show = false;
  }

  const baseSeriesInput = isMulti
    ? data.series.map((s) => ({ name: s.symbol, values: s.values, color: symbolColor(s.symbol) }))
    : [{ name: data.symbol, values: data.prices, color: symbolColor(data.symbol) }];

  const compact = isCompactViewport();
  const nReal = data.dates.length;
  const dotStep = nReal > 1500 ? 5 : nReal > 700 ? 3 : nReal > 260 ? 2 : 1;

  // Determine visible real slice when zoomWindow is active
  let visStartIdx = 0;
  let visEndIdx = nReal - 1;
  if (opts.zoomWindow && opts.zoomWindow.start) {
    const idx = data.dates.findIndex((d) => d >= opts.zoomWindow.start);
    if (idx >= 0) visStartIdx = idx;
  }
  if (opts.zoomWindow && opts.zoomWindow.end) {
    for (let i = nReal - 1; i >= 0; i--) {
      if (data.dates[i] <= opts.zoomWindow.end) {
        visEndIdx = i;
        break;
      }
    }
  }

  // Dynamic Valuation River (1안): year-by-year interpolated fair curve + right-side +12M forward target / range
  const fb = !isMulti && opts.fairBand ? opts.fairBand : null;
  const fbMetric = fb && fb.metric === "pbr" ? "pbr" : "per";
  const fbMetricTag = fbMetric === "pbr" ? "PBR" : "PER";
  const anchorKey = fbMetric === "pbr" ? "implied_bps" : "implied_eps";
  const fairCurveRaw = fb ? interpolateFairSeries(data.dates, fb.anchors, fb.refMult, anchorKey) : [];
  const hasFairCurve = fairCurveRaw.some((v) => v !== null);
  const hasFwdRange = Boolean(fb && fb.fwdRange && fb.fwdRange.low > 0 && fb.fwdRange.mid > 0 && fb.fwdRange.high > 0);
  const showFuture = Boolean(
    fb &&
    fb.includeFuture &&
    hasFairCurve &&
    (hasFwdRange || (fb.fairFwd && fb.fairFwd > 0))
  );
  const visibleSpan = Math.max(20, visEndIdx - visStartIdx + 1);
  const futureSlots = showFuture ? Math.max(12, Math.min(Math.max(20, Math.round(nReal * 0.11)), Math.round(visibleSpan * 0.12))) : 0;

  const plotDates = data.dates.slice();
  for (let k = 1; k <= futureSlots; k++) {
    plotDates.push(k === futureSlots ? "+12M" : `__fut_${k}`);
  }
  const padNulls = futureSlots > 0 ? Array(futureSlots).fill(null) : [];
  const lastRealIdx = nReal - 1;

  const isKrwMode = data.currency_mode === "KRW";
  const fmtP = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return "—";
    if (isKrwMode && Math.abs(n) >= 1000000) {
      return `${Math.round(n / 10000).toLocaleString("en-US")}만`;
    }
    return Math.abs(n) >= 100
      ? Math.round(n).toLocaleString("en-US")
      : n.toLocaleString("en-US", { maximumFractionDigits: 1 });
  };
  const fmtG = (g) => (g === null || g === undefined ? "" : `${g > 0 ? "+" : ""}${Number(g).toFixed(1)}%`);

  const avgCostLine = !isMulti && opts.avgCostLine && Number(opts.avgCostLine.value) > 0 ? opts.avgCostLine : null;

  let leftMin = undefined;
  let leftMax = undefined;
  if (fb && hasFairCurve) {
    const refVals = [];
    for (let i = visStartIdx; i <= visEndIdx; i++) {
      const pv = data.prices[i];
      const fv = fairCurveRaw[i];
      if (pv !== null && pv !== undefined && Number.isFinite(Number(pv)) && Number(pv) > 0) refVals.push(Number(pv));
      if (fv !== null && fv !== undefined && Number.isFinite(Number(fv)) && Number(fv) > 0) refVals.push(Number(fv));
    }
    if (avgCostLine && Number(avgCostLine.value) > 0) {
      refVals.push(Number(avgCostLine.value));
    }
    if (showFuture) {
      if (hasFwdRange) {
        refVals.push(Number(fb.fwdRange.low), Number(fb.fwdRange.mid), Number(fb.fwdRange.high));
      } else if (fb.fairFwd > 0) {
        refVals.push(Number(fb.fairFwd));
      }
    }

    if (refVals.length) {
      const spanMin = Math.min(...refVals);
      const spanMax = Math.max(...refVals);
      if (opts.logScale) {
        leftMin = Math.max(1, Number((spanMin * 0.88).toFixed(spanMin >= 100 ? 0 : 1)));
        leftMax = Number((spanMax * (showFuture ? 1.2 : 1.12)).toFixed(spanMax >= 100 ? 0 : 1));
      } else {
        const bounds = niceLinearBounds(spanMin, spanMax, showFuture ? 0.16 : 0.1, hasFwdRange ? 0.35 : 0.12);
        leftMin = bounds.min;
        leftMax = bounds.max;
      }
    }
  }

  const seriesList = [];
  baseSeriesInput.forEach((item) => {
    const paddedVals = futureSlots > 0 ? item.values.concat(padNulls) : item.values;
    if (chartType === "scatter") {
      const sampled = item.values.map((v, i) => (i % dotStep === 0 || i === item.values.length - 1 ? v : null)).concat(padNulls);
      seriesList.push({
        name: item.name,
        type: "scatter",
        yAxisIndex: 0,
        progressive: 0,
        data: sampled,
        symbolSize: isMulti ? 1.9 : compact ? 2.0 : 2.3,
        itemStyle: { color: item.color, opacity: 0.72 }
      });
    } else if (chartType === "dot-trend") {
      const sampled = item.values.map((v, i) => (i % dotStep === 0 || i === item.values.length - 1 ? v : null)).concat(padNulls);
      const maVals = movingAverage(item.values, 20).concat(padNulls);
      seriesList.push({
        name: `${item.name} (일간)`,
        type: "scatter",
        yAxisIndex: 0,
        progressive: 0,
        data: sampled,
        symbolSize: isMulti ? 1.7 : compact ? 1.8 : 2.0,
        itemStyle: { color: item.color, opacity: isMulti ? 0.28 : 0.34 }
      });
      seriesList.push({
        name: `${item.name} (20일 추세)`,
        type: "line",
        yAxisIndex: 0,
        progressive: 0,
        data: maVals,
        showSymbol: false,
        connectNulls: false,
        smooth: 0.15,
        lineStyle: { color: item.color, width: 1.35 },
        itemStyle: { color: item.color }
      });
    } else {
      seriesList.push({
        name: item.name,
        type: "line",
        yAxisIndex: 0,
        progressive: 0,
        data: paddedVals,
        showSymbol: false,
        connectNulls: false,
        smooth: 0.08,
        lineStyle: { color: item.color, width: isMulti ? 1.35 : 1.45 },
        itemStyle: { color: item.color }
      });
    }
  });

  // Distinct emerald-teal accent for +12M forward target (separate from macro cyan & gold fair curve)
  const fwdColor = isDark() ? "#5CD3B2" : "#187A67";

  // Attach dynamic Fair-Value Curve (현행 적정가 곡선) + +12M Forward Projection / Brokerage Range
  let fairSeriesName = null;
  let futureSeriesName = null;
  let legendSelected = {};

  if (fb && hasFairCurve) {
    const startFairVal = fairCurveRaw[lastRealIdx] ?? fb.fairTtm ?? data.prices[lastRealIdx];
    const endFairVal = showFuture ? Number(hasFwdRange ? fb.fwdRange.mid : fb.fairFwd) : null;
    const compareEndVal = showFuture ? Number(hasFwdRange ? fb.fwdRange.low : fb.fairFwd) : null;
    let vSepRatio = 1;
    if (
      showFuture &&
      startFairVal > 0 &&
      compareEndVal > 0 &&
      leftMin !== undefined &&
      leftMax !== undefined &&
      leftMax > leftMin
    ) {
      if (opts.logScale) {
        const logSpan = Math.log(Math.max(leftMax, 1)) - Math.log(Math.max(leftMin, 1));
        vSepRatio = logSpan > 0 ? Math.abs(Math.log(compareEndVal) - Math.log(startFairVal)) / logSpan : 1;
      } else {
        vSepRatio = Math.abs(compareEndVal - startFairVal) / (leftMax - leftMin);
      }
    }
    const tightFairPair = showFuture && (vSepRatio < 0.24 || compact);
    const currLabelPos = tightFairPair
      ? compareEndVal >= startFairVal
        ? "bottom"
        : "top"
      : "left";

    fairSeriesName = fb.curveName || (fbMetric === "pbr" ? "ROE 보정 PBR 적정가" : "적정가 곡선");
    futureSeriesName = fb.futureSeriesName || (hasFwdRange ? "증권가 선행 목표 (+12M)" : "선행 적정가 (+12M)");
    const fairEndpointMarkers = [];
    const futureEndpointMarkers = [];

    const lastFairVal = fairCurveRaw[lastRealIdx];
    if (lastFairVal !== null && lastFairVal !== undefined) {
      const isLiveView = fb.isLiveView !== undefined ? Boolean(fb.isLiveView) : Boolean(fb.includeFuture);
      const histGap =
        !isLiveView && data.prices[lastRealIdx] && lastFairVal > 0
          ? ((data.prices[lastRealIdx] - lastFairVal) / lastFairVal) * 100
          : null;
      const displayGap = isLiveView ? fb.ttmGap : histGap;
      const gapText = displayGap !== null && displayGap !== undefined && !(compact && hasFwdRange) ? ` (${fmtG(displayGap)})` : "";
      const prefixLive = fbMetric === "pbr" ? (compact ? "ROE-PBR" : "ROE-PBR 적정가") : (compact ? "현행" : "현행 적정가");
      const prefixHist = fbMetric === "pbr" ? (compact ? "PBR" : "당시 PBR 적정가") : (compact ? "적정" : "당시 적정가");
      const pillText = isLiveView ? `${prefixLive} ${fmtP(lastFairVal)}${gapText}` : `${prefixHist} ${fmtP(lastFairVal)}${gapText}`;
      fairEndpointMarkers.push({
        value: [data.dates[lastRealIdx], lastFairVal],
        symbol: "circle",
        symbolSize: compact ? 6 : 7,
        itemStyle: { color: p.avg5, borderColor: p.surface, borderWidth: 1.5 },
        label: {
          show: true,
          position: currLabelPos,
          align: tightFairPair ? "right" : undefined,
          distance: tightFairPair ? 9 : 8,
          color: p.avg5,
          backgroundColor: p.surface,
          borderColor: p.avg5,
          borderWidth: 1,
          padding: [2, 6],
          borderRadius: 3,
          fontFamily: p.mono,
          fontSize: compact ? 9 : 10,
          formatter: pillText
        }
      });
    }

    // Plain numeric line series with showSymbol: false & progressive: 0 prevents ECharts 5.6 incremental canvas smear on dataZoom drag
    seriesList.push({
      name: fairSeriesName,
      type: "line",
      yAxisIndex: 0,
      z: 4,
      progressive: 0,
      data: fairCurveRaw.concat(padNulls),
      showSymbol: false,
      connectNulls: false,
      smooth: 0.15,
      lineStyle: { color: p.avg5, width: 1.35, type: [5, 4], opacity: 0.92 },
      itemStyle: { color: p.avg5 }
    });

    if (showFuture) {
      const startFair = startFairVal;
      const endFair = endFairVal;
      const fwdData = Array(plotDates.length).fill(null);
      fwdData[lastRealIdx] = startFair;
      for (let k = 1; k <= futureSlots; k++) {
        fwdData[lastRealIdx + k] = Number((startFair + ((endFair - startFair) * k) / futureSlots).toFixed(2));
      }

      const futurePill = hasFwdRange
        ? `중립 ${fmtP(fb.fwdRange.mid)}`
        : fb.futurePillLabel
          ? fb.futurePillLabel
          : compact
            ? `선행 ${fmtP(endFair)} (${fmtG(fb.fwdGap)})`
            : `선행 적정가 ${fmtP(endFair)} (${fmtG(fb.fwdGap)})`;
      futureEndpointMarkers.push({
        value: [plotDates[plotDates.length - 1], endFair],
        symbol: "diamond",
        symbolSize: compact ? 7 : 8.5,
        itemStyle: { color: fwdColor, borderColor: p.surface, borderWidth: 1.5 },
        label: {
          show: true,
          position: hasFwdRange ? "left" : (endFair >= startFair ? "top" : "bottom"),
          align: hasFwdRange ? undefined : "right",
          distance: hasFwdRange ? 10 : (tightFairPair ? 9 : 8),
          color: fwdColor,
          backgroundColor: p.surface,
          borderColor: fwdColor,
          borderWidth: 1,
          padding: [2, 6],
          borderRadius: 3,
          fontFamily: p.mono,
          fontSize: compact ? 9 : 10,
          formatter: futurePill
        }
      });

      seriesList.push({
        name: futureSeriesName,
        type: "line",
        yAxisIndex: 0,
        z: 5,
        progressive: 0,
        data: fwdData,
        showSymbol: false,
        connectNulls: false,
        lineStyle: { color: fwdColor, width: 1.45, type: [3, 3] },
        itemStyle: { color: fwdColor },
        markArea: {
          silent: true,
          z: 0,
          itemStyle: { color: p.sigma, opacity: 0.5 },
          label: {
            show: true,
            position: "insideBottom",
            distance: 6,
            formatter: fb.pocketLabel || (compact ? "+12M" : "현재 → +12M"),
            color: p.textMuted,
            fontFamily: p.mono,
            fontSize: compact ? 8.5 : 9.5
          },
          data: [[{ xAxis: data.dates[lastRealIdx] }, { xAxis: plotDates[plotDates.length - 1] }]]
        },
        markLine: {
          silent: true,
          symbol: "none",
          z: 2,
          lineStyle: { color: p.borderStrong, width: 1, type: "dashed" },
          label: { show: false },
          data: [{ xAxis: data.dates[lastRealIdx] }]
        }
      });

      // 3-tier brokerage range pillar (보수 ~ 중립 ~ 강세) right at +12M — shares futureSeriesName so legend toggle hides it cleanly
      if (hasFwdRange) {
        const endCat = plotDates[plotDates.length - 1];
        seriesList.push({
          name: futureSeriesName,
          type: "custom",
          yAxisIndex: 0,
          silent: true,
          z: 4,
          progressive: 0,
          clip: true,
          tooltip: { show: false },
          renderItem: (_params, api) => {
            const xIdx = api.value(0);
            const lo = api.value(1);
            const hi = api.value(2);
            const pLo = api.coord([xIdx, lo]);
            const pHi = api.coord([xIdx, hi]);
            const halfW = compact ? 3.5 : 4.5;
            return {
              type: "group",
              children: [
                {
                  type: "rect",
                  shape: { x: pHi[0] - halfW, y: pHi[1], width: halfW * 2, height: Math.max(2, pLo[1] - pHi[1]), r: 3 },
                  style: { fill: fwdColor, opacity: 0.2, stroke: fwdColor, lineWidth: 1 }
                },
                {
                  type: "line",
                  shape: { x1: pHi[0] - halfW - 2, y1: pHi[1], x2: pHi[0] + halfW + 2, y2: pHi[1] },
                  style: { stroke: fwdColor, lineWidth: 1.5 }
                },
                {
                  type: "line",
                  shape: { x1: pLo[0] - halfW - 2, y1: pLo[1], x2: pLo[0] + halfW + 2, y2: pLo[1] },
                  style: { stroke: fwdColor, lineWidth: 1.5 }
                }
              ]
            };
          },
          data: [[endCat, fb.fwdRange.low, fb.fwdRange.high]]
        });

        seriesList.push({
          name: futureSeriesName,
          type: "scatter",
          yAxisIndex: 0,
          silent: true,
          z: 6,
          progressive: 0,
          clip: true,
          tooltip: { show: false },
          labelLayout: { hideOverlap: false, moveOverlap: "shiftY" },
          data: [
            {
              value: [endCat, fb.fwdRange.high],
              symbol: "circle",
              symbolSize: compact ? 4.5 : 5.5,
              itemStyle: { color: fwdColor },
              label: {
                show: true,
                position: "top",
                align: "right",
                distance: 6,
                color: fwdColor,
                backgroundColor: p.surface,
                borderColor: p.borderStrong,
                borderWidth: 1,
                padding: [1, 5],
                borderRadius: 3,
                fontFamily: p.mono,
                fontSize: compact ? 8.5 : 9.5,
                formatter: `강세 ${fmtP(fb.fwdRange.high)}`
              }
            },
            {
              value: [endCat, fb.fwdRange.low],
              symbol: "circle",
              symbolSize: compact ? 4.5 : 5.5,
              itemStyle: { color: fwdColor },
              label: {
                show: true,
                position: "bottom",
                align: "right",
                distance: 6,
                color: p.textMuted,
                backgroundColor: p.surface,
                borderColor: p.borderStrong,
                borderWidth: 1,
                padding: [1, 5],
                borderRadius: 3,
                fontFamily: p.mono,
                fontSize: compact ? 8.5 : 9.5,
                formatter: `보수 ${fmtP(fb.fwdRange.low)}`
              }
            }
          ]
        });
      }
    }

    if (fairEndpointMarkers.length) {
      seriesList.push({
        name: fairSeriesName,
        type: "scatter",
        yAxisIndex: 0,
        silent: true,
        z: 6,
        progressive: 0,
        clip: true,
        tooltip: { show: false },
        labelLayout: { hideOverlap: false, moveOverlap: "shiftY" },
        data: fairEndpointMarkers
      });
    }

    if (futureEndpointMarkers.length) {
      seriesList.push({
        name: futureSeriesName,
        type: "scatter",
        yAxisIndex: 0,
        silent: true,
        z: 6,
        progressive: 0,
        clip: true,
        tooltip: { show: false },
        labelLayout: { hideOverlap: false, moveOverlap: "shiftY" },
        data: futureEndpointMarkers
      });
    }
  }

  const overlayRenderMeta = [];
  if (hasOverlayData) {
    activeOverlays.forEach((ovItem, ovIdx) => {
      const isFedStep = ovItem.key === "FEDFUNDS";
      const col = isMultiOverlay
        ? macroColor(ovItem.key)
        : ovItem.kind === "sentiment"
          ? p.sent
          : rightColor;
      const dashType = isFedStep
        ? "solid"
        : (MACRO_DASHES[ovItem.key] || (ovItem.kind === "sentiment" ? [4, 3] : [6, 3]));

      let plottedVals = ovItem.values;
      if (needsMacroNorm) {
        const validNums = ovItem.values
          .slice(visStartIdx, visEndIdx + 1)
          .filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v)))
          .map(Number);
        const fallbackNums = validNums.length
          ? validNums
          : ovItem.values.filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);
        if (useMinMaxNorm && fallbackNums.length) {
          const mn = Math.min(...fallbackNums);
          const mx = Math.max(...fallbackNums);
          const span = mx - mn;
          plottedVals = ovItem.values.map((v) =>
            v === null || v === undefined ? null : span > 0 ? Number((((Number(v) - mn) / span) * 100).toFixed(2)) : 50
          );
        } else if (fallbackNums.length && fallbackNums[0] > 0) {
          const baseV = fallbackNums[0];
          plottedVals = ovItem.values.map((v) =>
            v === null || v === undefined ? null : Number(((Number(v) / baseV) * 100).toFixed(2))
          );
        }
      }

      overlayRenderMeta.push({ ov: ovItem, color: col });
      const ovPadded = futureSlots > 0 ? plottedVals.concat(padNulls) : plottedVals;
      if (chartType === "scatter" && !isFedStep && !isMultiOverlay) {
        const sampledOv = plottedVals
          .map((v, i) => (i % dotStep === 0 || i === plottedVals.length - 1 ? v : null))
          .concat(padNulls);
        seriesList.push({
          name: ovItem.name,
          type: "scatter",
          yAxisIndex: 1,
          progressive: 0,
          data: sampledOv,
          symbol: "diamond",
          symbolSize: compact ? 2.4 : 2.8,
          itemStyle: { color: col, opacity: 0.66 },
          markArea: ovIdx === 0 ? { silent: true, data: markAreaData } : undefined
        });
      } else {
        seriesList.push({
          name: ovItem.name,
          type: "line",
          yAxisIndex: 1,
          progressive: 0,
          data: ovPadded,
          showSymbol: false,
          connectNulls: false,
          step: isFedStep ? "end" : false,
          smooth: isFedStep ? false : 0.15,
          lineStyle: {
            color: col,
            width: isFedStep ? 1.45 : isMultiOverlay ? 1.25 : 1.15,
            opacity: isFedStep ? 0.86 : isMultiOverlay ? 0.82 : 0.72,
            type: dashType
          },
          itemStyle: { color: col },
          markArea: ovIdx === 0 && markAreaData.length ? { silent: true, data: markAreaData } : undefined
        });
      }
    });
  }

  // User Target Markings (_userMarks) — 1st click drops clean marker, clicking within 24px edits memo
  const MARK_STYLES = {
    buy: { label: "매수", color: p.cheap, symbol: "triangle", rotate: 0, size: compact ? 11 : 12, pos: "bottom" },
    sell: { label: "매도", color: p.expensive, symbol: "triangle", rotate: 180, size: compact ? 11 : 12, pos: "top" },
    memo: { label: "", color: p.avg5, symbol: "circle", rotate: 0, size: compact ? 11 : 10, pos: "top" }
  };
  const showMarks = opts.showMarks !== false;
  const rawMarks = showMarks && Array.isArray(opts.userMarks) ? opts.userMarks : [];
  const marksByDate = new Map();
  const userMarkPoints = [];

  if (rawMarks.length && data.dates.length) {
    const dateIndexMap = new Map();
    data.dates.forEach((dt, i) => dateIndexMap.set(dt, i));
    const firstDate = data.dates[0];
    const lastDate = data.dates[lastRealIdx];
    const findNearestDateIdx = (targetDate) => {
      if (dateIndexMap.has(targetDate)) return dateIndexMap.get(targetDate);
      if (targetDate < firstDate || targetDate > lastDate) return -1;
      const targetMs = Date.parse(targetDate);
      if (!Number.isFinite(targetMs)) return -1;
      let bestIdx = -1;
      let bestDiff = Infinity;
      for (let i = 0; i <= lastRealIdx; i++) {
        const diff = Math.abs(Date.parse(data.dates[i]) - targetMs);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      return bestDiff <= 4 * 86400 * 1000 ? bestIdx : -1;
    };

    rawMarks.forEach((mk) => {
      if (!mk || !mk.date || !mk.symbol) return;
      const dIdx = findNearestDateIdx(mk.date);
      if (dIdx < 0) return;
      const plottedDate = data.dates[dIdx];
      let yVal = null;
      if (!isMulti) {
        if (mk.symbol !== data.symbol) return;
        const customP = mk.price !== null && mk.price !== undefined && Number(mk.price) > 0 ? Number(mk.price) : null;
        if (isKrwMode && customP !== null) {
          const fxAtDate =
            (Array.isArray(data.fx_values) && data.fx_values[dIdx] > 0 ? Number(data.fx_values[dIdx]) : null) ||
            (mk.snapshot && mk.snapshot.usdkrw > 0 ? Number(mk.snapshot.usdkrw) : null) ||
            (data.fx_latest > 0 ? Number(data.fx_latest) : null);
          yVal = fxAtDate ? Number((customP * fxAtDate).toFixed(2)) : data.prices[dIdx];
        } else {
          yVal = customP !== null ? customP : data.prices[dIdx];
        }
      } else {
        const ser = data.series.find((s) => s.symbol === mk.symbol);
        if (!ser || ser.values[dIdx] === null || ser.values[dIdx] === undefined) return;
        const normV = Number(ser.values[dIdx]);
        const rawV = ser.raw_values && ser.raw_values[dIdx] !== null && ser.raw_values[dIdx] !== undefined ? Number(ser.raw_values[dIdx]) : null;
        const customP = mk.price !== null && mk.price !== undefined && Number(mk.price) > 0 ? Number(mk.price) : null;
        yVal = customP !== null && rawV && rawV > 0 ? Number(((normV * customP) / rawV).toFixed(2)) : normV;
      }
      if (yVal === null || yVal === undefined || !Number.isFinite(Number(yVal))) return;
      if (opts.logScale && Number(yVal) <= 0) return;

      const st = MARK_STYLES[mk.type] || MARK_STYLES.memo;
      const memoTrim = (mk.memo || "").trim();
      const shortMemo = memoTrim.length > 10 ? `${memoTrim.slice(0, 10)}…` : memoTrim;
      let badgeText = "";
      if (mk.type === "buy" || mk.type === "sell") {
        const baseTag = isMulti ? `${mk.symbol} ${st.label}` : st.label;
        badgeText = !compact && shortMemo ? `${baseTag} · ${shortMemo}` : baseTag;
      } else if (shortMemo) {
        badgeText = isMulti && !compact ? `${mk.symbol} · ${shortMemo}` : shortMemo;
      }
      const showLabel = Boolean(badgeText);

      if (!marksByDate.has(plottedDate)) marksByDate.set(plottedDate, []);
      marksByDate.get(plottedDate).push(mk);

      userMarkPoints.push({
        value: [plottedDate, Number(yVal)],
        _mark: mk,
        _dateIdx: dIdx,
        _color: st.color,
        symbol: st.symbol,
        symbolRotate: st.rotate,
        symbolSize: st.size,
        itemStyle: {
          color: st.color,
          borderColor: p.surface,
          borderWidth: 2,
          shadowBlur: 5,
          shadowColor: isDark() ? "rgba(0,0,0,0.5)" : "rgba(31,26,22,0.24)"
        },
        emphasis: {
          scale: 1.35
        },
        label: {
          show: showLabel,
          position: st.pos,
          distance: 7,
          formatter: badgeText,
          color: st.color,
          backgroundColor: p.surface,
          borderColor: st.color,
          borderWidth: 1,
          borderRadius: 3,
          padding: [2, 5],
          fontFamily: p.mono,
          fontSize: compact ? 8.5 : 9.5,
          fontWeight: 600
        }
      });
    });

    if (userMarkPoints.length) {
      seriesList.push({
        name: "_userMarks",
        type: "scatter",
        yAxisIndex: 0,
        z: 9,
        progressive: 0,
        clip: true,
        cursor: "pointer",
        labelLayout: { hideOverlap: true, moveOverlap: "shiftY" },
        data: userMarkPoints
      });
    }
  }

  // Weighted average buy/target cost horizontal reference line (when >= 2 marks exist for single index)
  if (showMarks && avgCostLine && (!opts.logScale || Number(avgCostLine.value) > 0)) {
    const avgCol = avgCostLine.mode === "buy" ? p.cheap : p.avg5;
    const prefix = avgCostLine.label || "매수 평단";
    const retTxt =
      avgCostLine.returnPct !== null && avgCostLine.returnPct !== undefined
        ? ` (${avgCostLine.returnPct >= 0 ? "+" : ""}${Number(avgCostLine.returnPct).toFixed(1)}%)`
        : "";
    const avgPill = compact
      ? `${prefix} ${fmtP(avgCostLine.value)}${retTxt}`
      : `${prefix} ${fmtP(avgCostLine.value)} · ${avgCostLine.count}회${retTxt}`;
    seriesList.push({
      name: "_avgCostLine",
      type: "line",
      yAxisIndex: 0,
      z: 7,
      silent: true,
      progressive: 0,
      tooltip: { show: false },
      data: [],
      markLine: {
        silent: true,
        symbol: ["none", "none"],
        lineStyle: { color: avgCol, width: 1.35, type: [6, 4], opacity: 0.92 },
        label: {
          show: true,
          position: "insideStartTop",
          distance: 6,
          formatter: avgPill,
          color: avgCol,
          backgroundColor: p.surface,
          borderColor: avgCol,
          borderWidth: 1,
          borderRadius: 3,
          padding: [2, 6],
          fontFamily: p.mono,
          fontSize: compact ? 9 : 10,
          fontWeight: 700
        },
        data: [{ yAxis: Number(avgCostLine.value) }]
      }
    });
  }

  const leftAxisName = isMulti
    ? (isKrwMode ? "Base=100·KRW" : "Base=100")
    : isKrwMode
      ? "KRW (환산)"
      : data.symbol === "KOSPI" || data.symbol === "KOSDAQ"
        ? "pt"
        : data.currency;

  const gridLeft = compact ? 50 : 68;
  const gridRight = compact ? (hasOverlayData ? 44 : 16) : (hasOverlayData ? 66 : 24);
  const builtDataZoom = (() => {
    const dzList = buildDataZoom(plotDates, opts.zoomWindow, p, compact, showFuture);
    if (preservedZoom) {
      dzList.forEach((dz) => {
        delete dz.startValue;
        delete dz.endValue;
        if (preservedZoom.start !== undefined && preservedZoom.end !== undefined) {
          dz.start = preservedZoom.start;
          dz.end = preservedZoom.end;
        }
      });
    }
    return dzList;
  })();
  chartSync.lastOverlayMeta = {
    plotDates,
    lastRealIdx,
    futureSlots,
    gridLeft,
    gridRight,
    dataZoom: builtDataZoom[0] || {}
  };

  // Shared hover lock state so tooltip smoothly displays locked mark without fighting ECharts position
  let lockedHit = null;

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
          const rawIdx = params[0].dataIndex;
          const hasLock = Boolean(lockedHit && lockedHit.dateIdx !== undefined && lockedHit.dateIdx >= 0 && lockedHit.dateIdx <= lastRealIdx);
          const idx = hasLock ? lockedHit.dateIdx : rawIdx;
          if (!hasLock && idx > lastRealIdx && showFuture) {
            if (futureSeriesName && legendSelected[futureSeriesName] === false) return "";
            const curPx = data.prices[lastRealIdx];
            const dot = `<span style="display:inline-block;margin-right:5px;border-radius:2px;width:8px;height:8px;background:${fwdColor}"></span>`;
            if (hasFwdRange) {
              const upPct = (target) => (curPx > 0 ? fmtG(((target - curPx) / curPx) * 100) : "");
              return [
                `<strong>${esc(fb.futureTooltipTitle || "증권가 선행 목표 레인지 (+12M)")}</strong>`,
                `${dot}강세 (${fb.fwdRange.highMult}x): <strong>${fmtP(fb.fwdRange.high)}</strong> (현재 대비 ${upPct(fb.fwdRange.high)})`,
                `${dot}중립 (${fb.fwdRange.midMult}x): <strong>${fmtP(fb.fwdRange.mid)}</strong> (현재 대비 ${upPct(fb.fwdRange.mid)})`,
                `${dot}보수 (${fb.fwdRange.lowMult}x): <strong>${fmtP(fb.fwdRange.low)}</strong> (현재 대비 ${upPct(fb.fwdRange.low)})`,
                esc(fb.futureTooltipFoot || `현재가 ${fmtP(curPx)}`)
              ].join("<br/>");
            }
            const fwdGapTxt = fb.fwdGap !== null && fb.fwdGap !== undefined
              ? `${fmtG(fb.fwdGap)} ${fb.fwdGap <= 0 ? "할인" : "할증"}`
              : "";
            return [
              `<strong>${esc(fb.futureTooltipTitle || "향후 12개월 선행 적정가 (+12M)")}</strong>`,
              `${dot}${esc(fb.futureTooltipMetric || "선행 적정가")}: <strong>${fmtP(fb.fairFwd)}</strong>${fwdGapTxt ? ` (${esc(fwdGapTxt)})` : ""}`,
              esc(fb.futureTooltipFoot || `기준: ${fb.baselineLabel || "최근 가중"} ${fb.refMult}x · 현재가 ${fmtP(curPx)}`)
            ].join("<br/>");
          }

          const dt = esc(data.dates[idx]);
          const lines = [`<strong>${dt}</strong>`];

          baseSeriesInput.forEach((item, bIdx) => {
            if (legendSelected[item.name] === false) return;
            const rawVal = item.values[idx];
            if (rawVal === null || rawVal === undefined) return;
            const dot = `<span style="display:inline-block;margin-right:5px;border-radius:50%;width:8px;height:8px;background:${item.color}"></span>`;
            if (isKrwMode && !isMulti) {
              const krwStr = Math.round(Number(rawVal)).toLocaleString("en-US");
              const natP = Array.isArray(data.native_prices) ? data.native_prices[idx] : null;
              const fxP = Array.isArray(data.fx_values) ? data.fx_values[idx] : null;
              lines.push(`${dot}${esc(item.name)} (원화 환산): <strong>${krwStr}원</strong>`);
              if (natP !== null && natP !== undefined && fxP !== null && fxP !== undefined) {
                lines.push(
                  `<span style="color:${p.textMuted};font-size:11px;padding-left:13px">원가 ${Number(natP).toLocaleString("en-US", { maximumFractionDigits: 2 })} USD × 환율 ${Number(fxP).toLocaleString("en-US", { maximumFractionDigits: 1 })}원</span>`
                );
              }
            } else if (isKrwMode && isMulti) {
              const valStr = Number(rawVal).toLocaleString("en-US", { maximumFractionDigits: 1 });
              const serObj = data.series[bIdx];
              const isUsdSer = serObj && serObj.currency === "USD";
              const fxP = Array.isArray(data.fx_values) ? data.fx_values[idx] : null;
              const natP = serObj && Array.isArray(serObj.raw_values) ? serObj.raw_values[idx] : null;
              const fxSuffix =
                isUsdSer && natP !== null && natP !== undefined && fxP !== null && fxP !== undefined
                  ? ` <span style="color:${p.textMuted};font-size:10.5px">(${Number(natP).toLocaleString("en-US", { maximumFractionDigits: 1 })} USD × ${Math.round(Number(fxP)).toLocaleString("en-US")}원)</span>`
                  : "";
              lines.push(`${dot}${esc(item.name)} (KRW): <strong>${valStr}</strong>${fxSuffix}`);
            } else {
              const valStr = Number(rawVal).toLocaleString("en-US", { maximumFractionDigits: 2 });
              lines.push(`${dot}${esc(item.name)}: <strong>${valStr}</strong>`);
            }
          });
          if (chartType === "dot-trend") {
            params.forEach((pt) => {
              if (pt.seriesName && pt.seriesName.includes("20일 추세") && pt.value !== null && pt.value !== undefined) {
                const valStr = Number(pt.value).toLocaleString("en-US", { maximumFractionDigits: 2 });
                lines.push(`${pt.marker} ${esc(pt.seriesName)}: <strong>${valStr}</strong>`);
              }
            });
          }
          if (
            fb &&
            hasFairCurve &&
            (!fairSeriesName || legendSelected[fairSeriesName] !== false) &&
            fairCurveRaw[idx] !== null &&
            fairCurveRaw[idx] !== undefined
          ) {
            const fairAtDt = fairCurveRaw[idx];
            const priceAtDt = data.prices[idx];
            const dtGap = priceAtDt && fairAtDt > 0 ? ((priceAtDt - fairAtDt) / fairAtDt) * 100 : null;
            const gapLabel = dtGap === null ? "" : ` (${fmtG(dtGap)} ${dtGap <= 0 ? "할인" : "할증"})`;
            const dot = `<span style="display:inline-block;margin-right:5px;border-radius:50%;width:8px;height:8px;background:${p.avg5}"></span>`;
            const metricLbl = fbMetric === "pbr" ? "ROE-PBR" : fbMetricTag;
            lines.push(`${dot}당시 ${metricLbl} 적정가: <strong>${fmtP(fairAtDt)}</strong>${gapLabel}`);
          }
          if (hasOverlayData) {
            overlayRenderMeta.forEach(({ ov: ovItem, color: ovCol }) => {
              if (legendSelected[ovItem.name] === false) return;
              const rawOv = ovItem.values[idx];
              if (rawOv === null || rawOv === undefined) return;
              const ovStr = Number(rawOv).toLocaleString("en-US", { maximumFractionDigits: 2 });
              const unitSuffix = ovItem.unit === "%" ? "%" : ovItem.unit ? ` ${ovItem.unit}` : "";
              const isCarried = ovItem.carried_forward && ovItem.carried_forward[idx];
              const dirHint = isMultiOverlay && ovItem.key === "VKOSPI"
                ? " (높을수록 공포)"
                : isMultiOverlay && ovItem.key === "CNN_FG"
                  ? " (낮을수록 공포)"
                  : "";
              const note = isCarried && !isMultiOverlay ? " (직전 거래일 이월)" : dirHint;
              const dot = `<span style="display:inline-block;margin-right:5px;border-radius:50%;width:8px;height:8px;background:${ovCol}"></span>`;
              lines.push(`${dot}${esc(ovItem.name)}: <strong>${ovStr}${esc(unitSuffix)}</strong>${note}`);
            });
          }
          const dateMarks = marksByDate.get(data.dates[idx]);
          if (dateMarks && dateMarks.length) {
            lines.push(`<div style="margin-top:5px;padding-top:4px;border-top:1px dashed ${p.borderStrong}">`);
            dateMarks.forEach((mk) => {
              const st = MARK_STYLES[mk.type] || MARK_STYLES.memo;
              const badgeLbl = st.label || "메모";
              const pxTxt = mk.price !== null && mk.price !== undefined && Number(mk.price) > 0
                ? ` @ ${Number(mk.price).toLocaleString("en-US", { maximumFractionDigits: 2 })}`
                : "";
              const wtTxt = mk.type === "buy" && mk.weight && Number(mk.weight) !== 1 ? ` ×${Number(mk.weight)}` : "";
              const memoTxt = (mk.memo || "").trim();
              const memoLine = memoTxt
                ? `<div style="color:${p.textMuted};font-size:11px;margin-top:1px">${esc(memoTxt)}</div>`
                : `<div style="color:${p.textMuted};font-size:10.5px;margin-top:1px">클릭 시 메모·구분 편집</div>`;
              const sn = mk.snapshot || null;
              const snParts = [];
              if (sn) {
                if (sn.sentiment_value !== null && sn.sentiment_value !== undefined) {
                  snParts.push(`${sn.sentiment_key === "VKOSPI" ? "VKOSPI" : "F&G"} ${sn.sentiment_value}`);
                }
                if (sn.implied_per !== null && sn.implied_per !== undefined) snParts.push(`PER ${sn.implied_per}x`);
                if (sn.us10y !== null && sn.us10y !== undefined) snParts.push(`10Y ${sn.us10y}%`);
                if (sn.usdkrw !== null && sn.usdkrw !== undefined) snParts.push(`환율 ${Math.round(sn.usdkrw).toLocaleString("en-US")}원`);
              }
              const snLine = snParts.length
                ? `<div style="color:${p.textMuted};font-size:10px;margin-top:2px;opacity:0.9">당시 · ${esc(snParts.join(" · "))}</div>`
                : "";
              lines.push(
                `<div style="max-width:270px;white-space:normal;line-height:1.35;margin-top:2px">` +
                `<span style="display:inline-block;padding:0 4px;border-radius:3px;font-size:10px;font-weight:700;color:${p.surface};background:${st.color};margin-right:4px">${esc(badgeLbl)}</span>` +
                `<strong>${esc(mk.symbol)}</strong>${esc(pxTxt)}${esc(wtTxt)}` +
                memoLine +
                snLine +
                `</div>`
              );
            });
            lines.push(`</div>`);
          }
          return lines.join("<br/>");
        }
      },
      legend: (() => {
        const legendNames = Array.from(new Set(seriesList.map((s) => s.name).filter((n) => n && !n.startsWith("_"))));
        const canToggle = legendNames.length > 1;
        let selectedMap = undefined;
        if (canToggle && preservedLegend) {
          const next = {};
          let anyVis = false;
          legendNames.forEach((n) => {
            const vis = preservedLegend[n] !== false;
            next[n] = vis;
            if (vis) anyVis = true;
          });
          if (anyVis) {
            selectedMap = next;
            legendSelected = next;
          }
        }
        return {
          type: "scroll",
          top: 0,
          left: "center",
          selectedMode: canToggle,
          selected: selectedMap,
          data: legendNames,
          itemWidth: compact ? 14 : 20,
          pageIconColor: p.text,
          pageIconInactiveColor: p.border,
          pageTextStyle: { color: p.textMuted, fontSize: 10 },
          textStyle: { color: p.textMuted, fontSize: compact ? 10.5 : 12 }
        };
      })(),
      grid: compact
        ? { left: gridLeft, right: gridRight, top: 54, bottom: 56 }
        : { left: gridLeft, right: gridRight, top: 56, bottom: 64 },
      dataZoom: builtDataZoom,
      xAxis: {
        type: "category",
        data: plotDates,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: {
          color: p.textMuted,
          fontSize: compact ? 10 : 11,
          hideOverlap: true,
          showMaxLabel: showFuture ? true : undefined,
          formatter: (v) => formatXAxisDate(v, data.range, Boolean(opts.zoomWindow))
        }
      },
      yAxis: [
        {
          type: opts.logScale ? "log" : "value",
          name: leftAxisName,
          nameGap: compact ? 10 : 14,
          scale: leftMin === undefined,
          min: leftMin,
          max: leftMax,
          logBase: 10,
          minorTick: opts.logScale ? { show: true } : undefined,
          minorSplitLine: opts.logScale ? { show: true, lineStyle: { color: p.grid, opacity: 0.45, type: "dotted" } } : undefined,
          nameTextStyle: { color: p.textMuted, fontSize: compact ? 10 : 11, align: "left", padding: [0, 0, 0, -24] },
          axisLabel: {
            color: p.textMuted,
            fontSize: compact ? 10 : 11,
            formatter: (v) => {
              const n = Number(v);
              if (isKrwMode && Math.abs(n) >= 1000000) {
                return `${(n / 10000).toLocaleString("en-US", { maximumFractionDigits: 0 })}만`;
              }
              return compact && Math.abs(n) >= 1000
                ? `${(n / 1000).toFixed(1)}k`
                : n.toLocaleString("en-US", { maximumFractionDigits: 1 });
            }
          },
          splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
        },
        rightAxis
      ],
      series: seriesList
    },
    true
  );
  attachNonEmptyLegendGuard(chart, (sel) => {
    legendSelected = sel;
  });
  chart.on("datazoom", () => {
    if (chart && !chart.isDisposed()) {
      const zr = chart.getZr && chart.getZr();
      if (zr && typeof zr.refreshImmediately === "function") {
        zr.refreshImmediately();
      }
      try {
        const curOpt = chart.getOption();
        const dz = curOpt && Array.isArray(curOpt.dataZoom) ? curOpt.dataZoom[0] : null;
        if (dz && !chartSync.syncingZoomGuard && instances.mdd && !instances.mdd.isDisposed()) {
          chartSync.syncingZoomGuard = true;
          instances.mdd.dispatchAction({
            type: "dataZoom",
            dataZoomIndex: 0,
            start: dz.start,
            end: dz.end,
            startValue: dz.start === undefined ? dz.startValue : undefined,
            endValue: dz.end === undefined ? dz.endValue : undefined
          });
          setTimeout(() => { chartSync.syncingZoomGuard = false; }, 0);
        }
        if (dz && typeof opts.onZoomChange === "function") {
          const sPct = dz.start !== undefined ? Number(dz.start) : 0;
          const ePct = dz.end !== undefined ? Number(dz.end) : 100;
          const sIdx = Math.max(0, Math.min(lastRealIdx, Math.floor((sPct / 100) * Math.max(1, plotDates.length - 1))));
          const eIdx = Math.max(sIdx, Math.min(lastRealIdx, Math.ceil((ePct / 100) * Math.max(1, plotDates.length - 1))));
          opts.onZoomChange({ startIdx: sIdx, endIdx: eIdx, startPct: sPct, endPct: ePct });
        }
      } catch (_e) {}
    }
  });

  // Click-to-mark (in markMode or Shift+Click), pick-date (in explore mode), & click-pin-to-edit handlers
  if (
    typeof opts.onChartPointClick === "function" ||
    typeof opts.onChartPointPick === "function" ||
    typeof opts.onMarkClick === "function"
  ) {
    const isMarkMode = Boolean(opts.markMode);
    let pinClickConsumed = false;
    let pointerDown = null;

    chart.on("click", (params) => {
      if (params && params.seriesName === "_userMarks" && params.data && params.data._mark) {
        pinClickConsumed = true;
        setTimeout(() => { pinClickConsumed = false; }, 60);
        if (typeof opts.onMarkClick === "function") {
          opts.onMarkClick(params.data._mark);
        }
      }
    });

    const zr = chart.getZr && chart.getZr();
    if (zr) {
      const hitRadius = compact ? 34 : 28;
      const defaultAccent = p.avg5 || (isDark() ? "#E5A94E" : "#B57214");
      const hexToRgba = (hex, alpha) => {
        const clean = String(hex || "").replace("#", "");
        if (clean.length !== 6) return `rgba(181,114,20,${alpha})`;
        const r = parseInt(clean.slice(0, 2), 16);
        const g = parseInt(clean.slice(2, 4), 16);
        const b = parseInt(clean.slice(4, 6), 16);
        return `rgba(${r},${g},${b},${alpha})`;
      };

      // 60fps ZRender magnetic focus overlay (no setOption or showTip tug-of-war on mousemove)
      const magRing = window.echarts && window.echarts.graphic
        ? new window.echarts.graphic.Circle({
            silent: true,
            invisible: true,
            z: 100,
            shape: { cx: 0, cy: 0, r: 16 },
            style: { fill: "transparent", stroke: defaultAccent, lineWidth: 2, opacity: 0.9 }
          })
        : null;
      const magCore = window.echarts && window.echarts.graphic
        ? new window.echarts.graphic.Circle({
            silent: true,
            invisible: true,
            z: 101,
            shape: { cx: 0, cy: 0, r: 6 },
            style: { fill: defaultAccent, stroke: p.surface, lineWidth: 2, opacity: 1 }
          })
        : null;
      if (magRing) zr.add(magRing);
      if (magCore) zr.add(magCore);

      const hideMagneticOverlay = () => {
        lockedHit = null;
        if (magRing) magRing.attr({ invisible: true });
        if (magCore) magCore.attr({ invisible: true });
        const dom = chart.getDom && chart.getDom();
        if (dom) dom.style.cursor = "";
      };

      const findNearestVisibleMark = (clickX, clickY) => {
        if (!userMarkPoints.length) return null;
        let bestHit = null;
        let bestDist = Infinity;
        for (let i = 0; i < userMarkPoints.length; i++) {
          const mp = userMarkPoints[i];
          const px = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, mp.value);
          if (!Array.isArray(px) || !Number.isFinite(px[0]) || !Number.isFinite(px[1])) continue;
          const dist = Math.hypot(clickX - px[0], clickY - px[1]);
          if (dist <= hitRadius && dist < bestDist) {
            bestDist = dist;
            bestHit = { mark: mp._mark, x: px[0], y: px[1], dateIdx: mp._dateIdx, color: mp._color || defaultAccent };
          }
        }
        return bestHit;
      };

      const resolveSnapPoint = (pt) => {
        const coord = chart.convertFromPixel({ xAxisIndex: 0, yAxisIndex: 0 }, pt);
        if (!Array.isArray(coord) || !Number.isFinite(coord[0])) return null;
        const dIdx = Math.round(coord[0]);
        if (dIdx < 0 || dIdx > lastRealIdx) return null;
        const clickedDate = data.dates[dIdx];
        if (!clickedDate || clickedDate === "+12M" || clickedDate.startsWith("__fut_")) return null;

        let clickedSymbol = data.symbol;
        let clickedPrice = null;
        let plotY = null;
        if (!isMulti) {
          const rawP = isKrwMode && Array.isArray(data.native_prices) ? data.native_prices[dIdx] : data.prices[dIdx];
          const plottedP = data.prices[dIdx];
          clickedPrice = rawP !== null && rawP !== undefined && Number.isFinite(Number(rawP)) ? Number(rawP) : null;
          plotY = plottedP !== null && plottedP !== undefined && Number.isFinite(Number(plottedP)) ? Number(plottedP) : null;
        } else if (Array.isArray(data.series) && data.series.length) {
          const yVal = Number(coord[1]);
          let bestSer = data.series[0];
          let bestDist = Infinity;
          data.series.forEach((s) => {
            const sv = s.values && s.values[dIdx];
            if (sv === null || sv === undefined || !Number.isFinite(Number(sv))) return;
            const dist = Math.abs(Number(sv) - yVal);
            if (dist < bestDist) {
              bestDist = dist;
              bestSer = s;
            }
          });
          clickedSymbol = bestSer.symbol;
          plotY = bestSer.values && bestSer.values[dIdx] !== null && bestSer.values[dIdx] !== undefined ? Number(bestSer.values[dIdx]) : null;
          const rawP = bestSer.raw_values && bestSer.raw_values[dIdx];
          clickedPrice = rawP !== null && rawP !== undefined && Number.isFinite(Number(rawP)) ? Number(rawP) : null;
        }
        const px = plotY !== null ? chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [clickedDate, plotY]) : null;
        return {
          symbol: clickedSymbol,
          date: clickedDate,
          price: clickedPrice,
          x: Array.isArray(px) && Number.isFinite(px[0]) ? px[0] : null,
          y: Array.isArray(px) && Number.isFinite(px[1]) ? px[1] : null
        };
      };

      chart.on("datazoom", hideMagneticOverlay);
      zr.on("globalout", hideMagneticOverlay);

      zr.on("mousedown", (ev) => {
        pointerDown = { x: ev.offsetX, y: ev.offsetY };
      });

      zr.on("mousemove", (ev) => {
        const pt = [ev.offsetX, ev.offsetY];
        if (!chart.containPixel("grid", pt)) {
          hideMagneticOverlay();
          return;
        }
        const dom = chart.getDom && chart.getDom();
        const hit = findNearestVisibleMark(ev.offsetX, ev.offsetY);
        if (hit) {
          lockedHit = hit;
          if (dom) dom.style.cursor = "pointer";
          if (magRing) {
            magRing.attr({
              invisible: false,
              shape: { cx: hit.x, cy: hit.y, r: 16 },
              style: {
                fill: hexToRgba(hit.color, 0.2),
                stroke: hit.color,
                lineWidth: 2,
                lineDash: null,
                opacity: 0.95
              }
            });
          }
          if (magCore) {
            magCore.attr({
              invisible: false,
              shape: { cx: hit.x, cy: hit.y, r: 6.5 },
              style: { fill: hit.color, stroke: p.surface, lineWidth: 2, opacity: 1 }
            });
          }
          return;
        }

        // Free chart space: show subtle magnetic snap ring ONLY when markMode is active (or Shift held)
        lockedHit = null;
        const shiftHeld = Boolean(ev && ev.event && ev.event.shiftKey);
        if (!isMarkMode && !shiftHeld) {
          if (magRing) magRing.attr({ invisible: true });
          if (magCore) magCore.attr({ invisible: true });
          if (dom) dom.style.cursor = "";
          return;
        }
        const snap = resolveSnapPoint(pt);
        if (snap && snap.x !== null && snap.y !== null) {
          if (dom) dom.style.cursor = "crosshair";
          if (magRing) {
            magRing.attr({
              invisible: false,
              shape: { cx: snap.x, cy: snap.y, r: 8.5 },
              style: {
                fill: hexToRgba(defaultAccent, 0.12),
                stroke: defaultAccent,
                lineWidth: 1.4,
                lineDash: [3, 2],
                opacity: 0.82
              }
            });
          }
          if (magCore) {
            magCore.attr({
              invisible: false,
              shape: { cx: snap.x, cy: snap.y, r: 3.2 },
              style: { fill: defaultAccent, stroke: p.surface, lineWidth: 1.4, opacity: 0.9 }
            });
          }
        } else {
          hideMagneticOverlay();
        }
      });

      zr.on("click", (ev) => {
        if (pinClickConsumed) return;
        if (pointerDown && Math.hypot(ev.offsetX - pointerDown.x, ev.offsetY - pointerDown.y) > 6) {
          return;
        }
        const pt = [ev.offsetX, ev.offsetY];
        if (!chart.containPixel("grid", pt)) return;

        // Magnetic lock-on takes priority (28px desktop / 34px mobile) — always opens existing mark for edit
        const nearestHit = lockedHit || findNearestVisibleMark(ev.offsetX, ev.offsetY);
        if (nearestHit && nearestHit.mark && typeof opts.onMarkClick === "function") {
          opts.onMarkClick(nearestHit.mark);
          return;
        }

        const snap = resolveSnapPoint(pt);
        if (!snap) return;
        const shiftHeld = Boolean(ev && ev.event && ev.event.shiftKey);
        if (isMarkMode || shiftHeld) {
          if (typeof opts.onChartPointClick === "function") {
            opts.onChartPointClick({ symbol: snap.symbol, date: snap.date, price: snap.price });
          }
        } else if (typeof opts.onChartPointPick === "function") {
          opts.onChartPointPick({ symbol: snap.symbol, date: snap.date, price: snap.price });
        }
      });
    }
  }
  chart.resize();
}

