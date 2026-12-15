/* Annual 10Y PER/PBR/Yield-Gap bars, 4-quadrant matrix, and discount dumbbell charts */

import { BASELINE_LABELS } from "../core/constants.js";
import { esc } from "../core/format.js";
import { isDark, palette, symbolColor } from "../core/theme.js";
import { ensure, isCompactViewport } from "./registry.js";

export function renderValuationsSingle(elId, data, metric, baseline = "ewma_10y") {
  const chart = ensure("valuations", elId);
  if (!chart) return;
  chart.clear();
  const p = palette();
  const isPer = metric === "per";
  const isYg = metric === "yield_gap";
  const stats = isYg
    ? (data.annual_yield_gap ? data.annual_yield_gap.stats : data.per)
    : isPer
      ? data.per
      : data.pbr;
  const rows = isYg && data.annual_yield_gap ? data.annual_yield_gap.annual : data.annual;
  const col = isYg ? "yield_gap_pct" : isPer ? "per_ttm" : "pbr";
  const unit = isYg ? "%p" : "x";
  const dec = isPer ? 1 : 2;
  const symCol = symbolColor(data.symbol);
  const compact = isCompactViewport();
  const winY = Number(data.actual_years || rows.length || 10);
  const isLongSpan = rows.length > 12;
  const labels = [
    ...rows.map((r) => (compact || isLongSpan ? `'${String(r.year).slice(2)}` : `${r.year}말`)),
    compact || isLongSpan ? "현재" : "현재(Live)"
  ];
  const showAllBarLabels = !compact && !isLongSpan;
  const bars = rows
    .map((r) => {
      const unverified = r.is_verified === 0;
      const val = r[col];
      return {
        value: val,
        isVerified: r.is_verified !== 0,
        meta: r,
        label: {
          show: showAllBarLabels,
          position: val !== null && val < 0 ? "bottom" : "top"
        },
        itemStyle: {
          color: unverified ? p.grid : p.bar,
          borderColor: unverified ? p.avg5 : "transparent",
          borderWidth: unverified ? 1.5 : 0,
          borderType: unverified ? "dashed" : "solid",
          borderRadius: val !== null && val < 0 ? [0, 0, 4, 4] : [4, 4, 0, 0]
        }
      };
    })
    .concat([
      {
        value: stats.live,
        isVerified: true,
        meta: isYg && data.annual_yield_gap
          ? {
              earnings_yield_pct: data.annual_yield_gap.live_earnings_yield_pct,
              us10y_pct: data.annual_yield_gap.live_us10y_pct,
              yield_gap_pct: stats.live
            }
          : null,
        label: {
          show: true,
          position: stats.live !== null && stats.live < 0 ? "bottom" : "top",
          fontWeight: 700
        },
        itemStyle: {
          color: symCol,
          borderRadius: stats.live !== null && stats.live < 0 ? [0, 0, 4, 4] : [4, 4, 0, 0]
        }
      }
    ]);

  const bInfoRaw = BASELINE_LABELS[baseline] || BASELINE_LABELS.ewma_10y;
  const dynShort =
    baseline === "median_10y"
      ? `${winY}Y 중앙`
      : baseline === "mean_10y"
        ? `${winY}Y 평균`
        : bInfoRaw.short;
  const primaryRef = stats[bInfoRaw.key];
  const secondaryKey = baseline === "mean_10y" ? "median_5y" : baseline === "median_10y" ? "avg_10y" : "median_10y";
  const secondaryLabel =
    secondaryKey === "median_5y" ? "5Y 중앙" : secondaryKey === "median_10y" ? `${winY}Y 중앙` : `${winY}Y 평균`;
  const secondaryRef = stats[secondaryKey];

  const markLines = [];
  const closeRefs =
    primaryRef !== null &&
    primaryRef !== undefined &&
    secondaryRef !== null &&
    secondaryRef !== undefined &&
    Math.abs(primaryRef - secondaryRef) / Math.max(Math.abs(primaryRef), 0.5) < 0.08;

  if (primaryRef !== null && primaryRef !== undefined) {
    markLines.push({
      yAxis: primaryRef,
      name: dynShort,
      lineStyle: { color: p.avg10, width: 2, type: "solid" },
      label: {
        position: "end",
        formatter: compact ? `${dynShort.split(" ")[0]} ${primaryRef.toFixed(dec)}` : `${dynShort} ${primaryRef.toFixed(dec)}`
      }
    });
  }
  if (secondaryRef !== null && secondaryRef !== undefined) {
    const compactFar =
      primaryRef === null ||
      primaryRef === undefined ||
      Math.abs(primaryRef - secondaryRef) / Math.max(Math.abs(primaryRef), 0.5) >= 0.18;
    if (!compact || compactFar) {
      markLines.push({
        yAxis: secondaryRef,
        name: secondaryLabel,
        lineStyle: { color: p.avg5, width: 1.5, type: "dashed" },
        label: compact
          ? { position: "end", formatter: `${secondaryLabel.split(" ")[0]} ${secondaryRef.toFixed(dec)}` }
          : closeRefs
            ? { position: "insideStartTop", formatter: `${secondaryLabel} ${secondaryRef.toFixed(dec)}` }
            : { position: "end", formatter: `${secondaryLabel} ${secondaryRef.toFixed(dec)}` }
      });
    }
  }
  if (isYg) {
    markLines.push({
      yAxis: 0,
      name: "0%p",
      lineStyle: { color: p.textMuted, width: 1, type: "dotted" },
      label: { show: false }
    });
  }

  const markAreas = [];
  if (primaryRef !== null && primaryRef !== undefined && stats.std_10y !== null) {
    markAreas.push([
      { yAxis: Number((primaryRef - stats.std_10y).toFixed(2)) },
      { yAxis: Number((primaryRef + stats.std_10y).toFixed(2)) }
    ]);
  }

  const seriesTitle = isYg
    ? `${data.symbol} 일드갭 (이익수익률−US10Y)`
    : `${data.symbol} ${isPer ? "PER (TTM)" : "PBR"}`;

  chart.setOption(
    {
      animation: false,
      backgroundColor: p.surface,
      tooltip: {
        trigger: "axis",
        confine: true,
        axisPointer: { type: "shadow" },
        backgroundColor: p.surface,
        borderColor: p.border,
        borderWidth: 1,
        textStyle: { color: p.text, fontSize: compact ? 11 : 12, fontFamily: p.mono },
        formatter: (params) => {
          if (!params || !params.length) return "";
          const pt = params[0];
          const note = pt.data && pt.data.isVerified === false ? " (미검증 연말 시드)" : "";
          if (isYg && pt.data && pt.data.meta) {
            const m = pt.data.meta;
            const sign = pt.value > 0 ? "+" : "";
            return [
              `<strong>${pt.axisValue}</strong>${note}`,
              `일드갭: <strong>${sign}${Number(pt.value).toFixed(2)}%p</strong>`,
              `이익수익률(100/PER): ${m.earnings_yield_pct !== null && m.earnings_yield_pct !== undefined ? `${Number(m.earnings_yield_pct).toFixed(2)}%` : "—"}`,
              `미국 10년물 금리: ${m.us10y_pct !== null && m.us10y_pct !== undefined ? `${Number(m.us10y_pct).toFixed(2)}%` : "—"}`
            ].join("<br/>");
          }
          return `<strong>${esc(pt.axisValue)}</strong><br/>${esc(pt.seriesName)}: <strong>${esc(pt.value)}${unit}</strong>${note}`;
        }
      },
      grid: compact
        ? { left: 44, right: 64, top: 36, bottom: 28 }
        : { left: 58, right: 102, top: 38, bottom: 32 },
      xAxis: {
        type: "category",
        data: labels,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: { color: p.textMuted, fontSize: compact ? 10 : 11, hideOverlap: true }
      },
      yAxis: {
        type: "value",
        scale: !isYg,
        axisLabel: { color: p.textMuted, fontSize: compact ? 10 : 11, formatter: `{value}${unit}` },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      series: [
        {
          name: seriesTitle,
          type: "bar",
          z: 4,
          barMaxWidth: compact ? 22 : 38,
          data: bars,
          label: {
            show: true,
            position: "top",
            distance: compact ? 3 : 5,
            color: p.text,
            backgroundColor: p.surface,
            padding: [1, 2],
            borderRadius: 2,
            fontSize: compact ? 9 : 10,
            fontFamily: p.mono,
            formatter: (params) => {
              if (params.value === null || params.value === undefined) return "";
              const n = Number(params.value);
              if (isYg) return `${n > 0 ? "+" : ""}${n.toFixed(1)}`;
              return n.toFixed(isPer ? 1 : 2);
            }
          },
          markArea: {
            z: 1,
            silent: true,
            itemStyle: { color: p.sigma },
            data: markAreas
          },
          markLine: {
            z: 2,
            symbol: "none",
            label: { color: p.text, fontSize: compact ? 10 : 11, fontFamily: p.mono },
            data: markLines
          }
        }
      ]
    },
    true
  );
  chart.resize();
}

export function renderValuationsMulti(elId, dataList, metric) {
  const chart = ensure("valuations", elId);
  if (!chart) return;
  chart.clear();
  const p = palette();
  const isPer = metric === "per";
  const isYg = metric === "yield_gap";
  const col = isYg ? "yield_gap_pct" : isPer ? "per_ttm" : "pbr";
  const unit = isYg ? "%p" : "x";

  const yearSet = new Set();
  dataList.forEach((d) => {
    const rows = isYg && d.annual_yield_gap ? d.annual_yield_gap.annual : d.annual;
    rows.forEach((r) => yearSet.add(r.year));
  });
  const compact = isCompactViewport();
  const years = Array.from(yearSet).sort((a, b) => a - b);
  const isLongMulti = years.length > 12;
  const labels = [
    ...years.map((y) => (compact || isLongMulti ? `'${String(y).slice(2)}` : `${y}말`)),
    compact || isLongMulti ? "현재" : "현재(Live)"
  ];

  const series = dataList.map((d) => {
    const rows = isYg && d.annual_yield_gap ? d.annual_yield_gap.annual : d.annual;
    const byYr = {};
    rows.forEach((r) => {
      byYr[r.year] = r[col];
    });
    const stats = isYg && d.annual_yield_gap ? d.annual_yield_gap.stats : isPer ? d.per : d.pbr;
    const vals = years.map((y) => (byYr[y] !== undefined ? byYr[y] : null)).concat([stats.live]);
    const colHex = symbolColor(d.symbol);
    return {
      name: d.symbol,
      type: "line",
      data: vals,
      symbol: "circle",
      symbolSize: 7,
      smooth: 0.12,
      lineStyle: { color: colHex, width: 2.3 },
      itemStyle: { color: colHex }
    };
  });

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
        textStyle: { color: p.text, fontSize: isCompactViewport() ? 11 : 12, fontFamily: p.mono }
      },
      legend: {
        type: "scroll",
        top: 0,
        left: "center",
        pageIconColor: p.text,
        pageIconInactiveColor: p.border,
        pageTextStyle: { color: p.textMuted, fontSize: 10 },
        textStyle: { color: p.textMuted, fontSize: isCompactViewport() ? 10.5 : 12 }
      },
      grid: isCompactViewport()
        ? { left: 46, right: 16, top: 48, bottom: 28 }
        : { left: 58, right: 32, top: 46, bottom: 32 },
      xAxis: {
        type: "category",
        data: labels,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: { color: p.textMuted, fontSize: compact ? 10 : 11, hideOverlap: true }
      },
      yAxis: {
        type: "value",
        scale: !isYg,
        axisLabel: { color: p.textMuted, fontSize: 11, formatter: `{value}${unit}` },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      series
    },
    true
  );
  chart.resize();
}

export function renderMatrix(elId, data, scaleMode, baselineLabel = "최근 가중") {
  const chart = ensure("matrix", elId);
  if (!chart) return;
  chart.clear();
  const p = palette();
  const useZ = scaleMode === "zscore";
  const positions = ["top", "left", "bottom", "top", "top", "right"];

  const pts = data.points
    .filter((pt) => (useZ ? pt.z_score !== null : pt.gap_pct !== null) && pt.sentiment_standardized !== null)
    .map((pt, idx) => {
      const yVal = pt.sentiment_standardized;
      const pos = yVal < 14 ? "top" : positions[idx % positions.length];
      return {
        name: pt.symbol,
        value: [useZ ? pt.z_score : pt.gap_pct, yVal],
        itemStyle: { color: symbolColor(pt.symbol) },
        label: { position: pos },
        meta: pt
      };
    });

  const xVals = pts.map((pt) => pt.value[0]);
  const minXData = xVals.length ? Math.min(...xVals) : 0;
  const maxXData = xVals.length ? Math.max(...xVals) : 0;
  const xMin = useZ ? Math.min(-2.5, Math.floor((minXData - 0.4) * 2) / 2) : Math.min(-45, Math.floor((minXData - 8) / 10) * 10);
  const xMax = useZ ? Math.max(2.5, Math.ceil((maxXData + 0.4) * 2) / 2) : Math.max(45, Math.ceil((maxXData + 8) / 10) * 10);

  chart.setOption(
    {
      animation: false,
      backgroundColor: p.surface,
      tooltip: {
        confine: true,
        backgroundColor: p.surface,
        borderColor: p.border,
        borderWidth: 1,
        textStyle: { color: p.text, fontSize: isCompactViewport() ? 11 : 12, fontFamily: p.mono },
        formatter: (params) => {
          const m = params.data.meta;
          const gapTxt = m.gap_pct !== null && m.gap_pct !== undefined ? `${m.gap_pct > 0 ? "+" : ""}${m.gap_pct}%` : "—";
          const zTxt = m.z_score !== null && m.z_score !== undefined ? `${m.z_score > 0 ? "+" : ""}${m.z_score}σ` : "—";
          return [
            `<strong>${esc(m.symbol)} (${esc(m.market)})</strong>`,
            `현재: ${m.live}x (${esc(baselineLabel)} ${m.ref ?? m.avg}x)`,
            `괴리율: ${gapTxt} · 10Y Z=${zTxt}`,
            `${esc(m.sentiment_key)}: ${m.sentiment_raw} (표준화 ${m.sentiment_standardized}/100)`
          ].join("<br/>");
        }
      },
      grid: { left: 50, right: 24, top: 34, bottom: 44 },
      xAxis: {
        type: "value",
        name: useZ ? "10Y 평균 대비 Z-Score (σ)" : `${baselineLabel} 대비 괴리율 (%)`,
        nameLocation: "middle",
        nameGap: 26,
        min: xMin,
        max: xMax,
        interval: useZ ? (xMax - xMin > 6 ? 1 : 0.5) : 15,
        nameTextStyle: { color: p.textMuted, fontSize: 11 },
        axisLabel: { color: p.textMuted, fontSize: 11 },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      yAxis: {
        type: "value",
        name: "심리 (0 공포 → 100 탐욕)",
        min: -8,
        max: 108,
        interval: 25,
        nameTextStyle: { color: p.textMuted, fontSize: 11 },
        axisLabel: {
          color: p.textMuted,
          fontSize: 11,
          formatter: (v) => (v < 0 || v > 100 ? "" : String(v))
        },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      series: [
        {
          type: "scatter",
          symbolSize: 14,
          data: pts,
          labelLayout: { hideOverlap: false, moveOverlap: "shiftY" },
          label: {
            show: true,
            distance: 6,
            formatter: "{b}",
            color: p.text,
            backgroundColor: p.surface,
            padding: [1, 4],
            borderRadius: 2,
            fontSize: 11,
            fontWeight: 600,
            fontFamily: p.mono
          },
          markArea: {
            silent: true,
            data: [
              [
                {
                  name: "저평가 + 공포",
                  xAxis: xMin,
                  yAxis: 0,
                  itemStyle: { color: p.fearBand },
                  label: { position: "insideBottomLeft", color: p.cheap, fontSize: 11, fontWeight: 700 }
                },
                { xAxis: 0, yAxis: 50 }
              ],
              [
                {
                  name: "고평가 + 탐욕",
                  xAxis: 0,
                  yAxis: 50,
                  itemStyle: { color: p.greedBand },
                  label: { position: "insideTopRight", color: p.expensive, fontSize: 11, fontWeight: 700 }
                },
                { xAxis: xMax, yAxis: 100 }
              ]
            ]
          },
          markLine: {
            silent: true,
            symbol: "none",
            label: { show: false },
            lineStyle: { color: p.borderStrong, type: "dashed", width: 1 },
            data: [{ xAxis: 0 }, { yAxis: 50 }]
          }
        }
      ]
    },
    true
  );
  chart.resize();
}

export function renderDiscountDumbbell(elId, items, baselineLabel = "최근 가중", onSelectSymbol = null) {
  const chart = ensure("dumbbell", elId);
  if (!chart) return;
  chart.clear();
  const p = palette();
  const compact = isCompactViewport();
  const ordered = [...items].reverse();
  const labels = ordered.map((i) => i.symbol);
  const ttmPts = ordered.map((i) => i.ttmGap);
  const fwdPts = ordered.map((i) => i.fwdGap);

  const allGaps = [...ttmPts, ...fwdPts].filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
  const rawMin = allGaps.length ? Math.min(...allGaps) : -60;
  const rawMax = allGaps.length ? Math.max(...allGaps) : 30;
  const xMin = Math.min(-40, Math.floor((rawMin - 12) / 10) * 10);
  const xMax = Math.max(30, Math.ceil((rawMax + 10) / 10) * 10);

  const customData = ordered.map((i, idx) => [idx, i.ttmGap, i.fwdGap]);
  const fmtS = (v) => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${Number(v).toFixed(1)}%`);

  chart.setOption(
    {
      animation: false,
      backgroundColor: p.surface,
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        confine: true,
        backgroundColor: p.surface,
        borderColor: p.border,
        borderWidth: 1,
        textStyle: { color: p.text, fontSize: compact ? 11 : 12, fontFamily: p.mono },
        formatter: (params) => {
          if (!params || !params.length) return "";
          const it = ordered[params[0].dataIndex];
          if (!it) return "";
          return [
            `<strong>${esc(it.symbol)} (${esc(it.name)})</strong>`,
            `기준(${esc(baselineLabel)}): ${it.refPer !== null ? `${it.refPer.toFixed(1)}x` : "—"}`,
            `현행 PER ${it.ttmPer !== null ? `${it.ttmPer.toFixed(1)}x` : "—"} → <strong>${fmtS(it.ttmGap)}</strong>`,
            `선행 PER ${it.fwdPer !== null ? `${it.fwdPer.toFixed(1)}x` : "—"} (${esc(it.fwdTag)}) → <strong>${fmtS(it.fwdGap)}</strong>`
          ].join("<br/>");
        }
      },
      legend: {
        top: 0,
        left: "center",
        data: ["현행 PER (TTM)", "선행 PER (12M Fwd)"],
        textStyle: { color: p.textMuted, fontSize: compact ? 10.5 : 11.5 }
      },
      grid: compact
        ? { left: 56, right: 16, top: 32, bottom: 34 }
        : { left: 66, right: 24, top: 34, bottom: 36 },
      xAxis: {
        type: "value",
        min: xMin,
        max: xMax,
        interval: 20,
        axisLabel: { color: p.textMuted, fontSize: compact ? 10 : 11, formatter: "{value}%" },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      yAxis: {
        type: "category",
        data: labels,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: { color: p.text, fontSize: compact ? 10.5 : 11.5, fontFamily: p.mono, fontWeight: 600 }
      },
      series: [
        {
          name: "연결",
          type: "custom",
          silent: true,
          legendHoverLink: false,
          renderItem: (_params, api) => {
            const yIdx = api.value(0);
            const x1 = api.value(1);
            const x2 = api.value(2);
            if (!Number.isFinite(x1) || !Number.isFinite(x2)) return null;
            const pt1 = api.coord([x1, yIdx]);
            const pt2 = api.coord([x2, yIdx]);
            return {
              type: "line",
              shape: { x1: pt1[0], y1: pt1[1], x2: pt2[0], y2: pt2[1] },
              style: { stroke: p.textMuted, lineWidth: 2, opacity: 0.65 }
            };
          },
          data: customData
        },
        {
          name: "현행 PER (TTM)",
          type: "scatter",
          symbol: "circle",
          symbolSize: compact ? 10 : 12,
          z: 4,
          itemStyle: { color: p.avg5, borderColor: p.surface, borderWidth: 1.5 },
          data: ttmPts,
          markArea: {
            silent: true,
            data: [
              [
                {
                  xAxis: xMin,
                  itemStyle: { color: p.fearBand },
                  label: { show: true, position: "insideBottomLeft", formatter: "← 할인(저평가)", color: p.cheap, fontSize: 10.5, fontWeight: 600 }
                },
                { xAxis: 0 }
              ],
              [
                {
                  xAxis: 0,
                  itemStyle: { color: p.greedBand },
                  label: { show: true, position: "insideBottomRight", formatter: "할증(고평가) →", color: p.expensive, fontSize: 10.5, fontWeight: 600 }
                },
                { xAxis: xMax }
              ]
            ]
          },
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: p.borderStrong, width: 1.2, type: "dashed" },
            label: { show: false },
            data: [{ xAxis: 0 }]
          }
        },
        {
          name: "선행 PER (12M Fwd)",
          type: "scatter",
          symbol: "diamond",
          symbolSize: compact ? 11 : 13,
          z: 5,
          itemStyle: { color: p.cheap, borderColor: p.surface, borderWidth: 1.5 },
          label: {
            show: true,
            position: "top",
            distance: 5,
            color: p.cheap,
            fontFamily: p.mono,
            fontSize: compact ? 9.5 : 10,
            formatter: (pt) => fmtS(pt.value)
          },
          data: fwdPts
        }
      ]
    },
    true
  );

  chart.off("click");
  if (typeof onSelectSymbol === "function") {
    chart.on("click", (params) => {
      if (params && typeof params.dataIndex === "number" && ordered[params.dataIndex]) {
        onSelectSymbol(ordered[params.dataIndex].symbol);
      }
    });
  }
  chart.resize();
}

