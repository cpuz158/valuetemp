/* S&P 500 GICS & Theme sector valuation bar, rotation scatter, and 1Y sparkline charts */

import { esc } from "../core/format.js";
import { isDark, palette } from "../core/theme.js";
import { ensure, instances, isCompactViewport, isTouchViewport } from "./registry.js";

function styleColor(style, p) {
  if (style === "growth") return p.cheap;
  if (style === "cyclical") return p.avg5;
  return p.macro;
}

let sectorValIndexMap = {};
let sectorRotIndexMap = {};

export function renderSectorValuation(elId, data, onSelectSector, onHoverSector) {
  const p = palette();
  const compact = isCompactViewport();
  const touch = isTouchViewport();
  const list = (data && Array.isArray(data.sectors) ? data.sectors : []).filter(
    (s) => s.gap_pct !== null && s.gap_pct !== undefined
  );
  const el = document.getElementById(elId);
  if (el) {
    const targetH = list.length > 12
      ? (compact ? Math.max(400, list.length * 26 + 50) : Math.max(460, list.length * 29 + 64))
      : (compact ? 360 : 410);
    el.style.height = `${targetH}px`;
  }
  const chart = ensure("sectorVal", elId, true);
  if (!chart) return;
  sectorValIndexMap = {};
  if (!list.length) {
    chart.resize();
    return;
  }

  // Reverse so cheapest (most negative gap) sits cleanly at the TOP of horizontal bar chart
  const ordered = list.slice().reverse();
  ordered.forEach((s, idx) => {
    sectorValIndexMap[s.ticker] = idx;
  });
  const labels = ordered.map((s) => (compact ? s.ticker : `${s.ticker} ${s.korean_name.split(" (")[0]}`));
  const metricUnit = "x";
  const dec = data.metric === "pbr" ? 2 : 1;

  const gaps = ordered.map((s) => Number(s.gap_pct));
  const minG = Math.min(-30, Math.floor((Math.min(...gaps) - 24) / 10) * 10);
  const maxG = Math.max(30, Math.ceil((Math.max(...gaps) + 18) / 10) * 10);

  const bars = ordered.map((s) => {
    const g = Number(s.gap_pct);
    const isCheap = g <= -5;
    const isExp = g >= 5;
    return {
      value: g,
      itemStyle: {
        color: isCheap ? p.cheap : isExp ? p.expensive : p.textMuted,
        opacity: isCheap || isExp ? 0.86 : 0.55,
        borderRadius: g < 0 ? [3, 0, 0, 3] : [0, 3, 3, 0]
      },
      label: {
        position: g < 0 ? "left" : "right"
      },
      emphasis: {
        itemStyle: { opacity: 1, borderColor: p.text, borderWidth: 1.5 }
      }
    };
  });

  chart.setOption(
    {
      animation: false,
      backgroundColor: p.surface,
      tooltip: {
        show: !touch,
        trigger: "axis",
        triggerOn: "mousemove",
        axisPointer: { type: "shadow" },
        confine: true,
        extraCssText: "z-index: 40 !important;",
        backgroundColor: p.surface,
        borderColor: p.border,
        borderWidth: 1,
        textStyle: { color: p.text, fontSize: compact ? 11 : 12, fontFamily: p.mono },
        formatter: (params) => {
          if (!params || !params.length) return "";
          const s = ordered[params[0].dataIndex];
          if (!s) return "";
          const winLbl = data.window === "5y" ? "5년 평균" : "10년 평균";
          const mLbl = data.metric === "pbr" ? "PBR" : data.metric === "ttm_per" ? "확정 PER" : "선행 PER";
          const gStr = `${s.gap_pct > 0 ? "+" : ""}${s.gap_pct.toFixed(1)}%`;
          const divStr = s.dividend_yield_pct !== null && s.dividend_yield_pct !== undefined ? ` · 배당 ${s.dividend_yield_pct.toFixed(2)}%` : "";
          return [
            `<strong>${esc(s.korean_name)} (${esc(s.ticker)})</strong>`,
            `대표 종목: ${esc(s.top_holdings)}`,
            `현재 ${mLbl}: <strong>${Number(s.active_value).toFixed(dec)}${metricUnit}</strong> · ${winLbl}: ${Number(s.active_benchmark).toFixed(dec)}${metricUnit}`,
            `평균 대비 괴리: <strong>${gStr}</strong> (${s.gap_pct <= -5 ? "저평가" : s.gap_pct >= 5 ? "고평가" : "적정"})`,
            `운용자산(AUM): ${s.aum_b ? `$${s.aum_b.toFixed(1)}B` : "—"}${divStr}`
          ].join("<br/>");
        }
      },
      grid: compact
        ? { left: 56, right: 56, top: 14, bottom: 30 }
        : { left: 156, right: 92, top: 16, bottom: 32 },
      xAxis: {
        type: "value",
        min: minG,
        max: maxG,
        axisLabel: { color: p.textMuted, fontSize: compact ? 10 : 11, formatter: "{value}%" },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      yAxis: {
        type: "category",
        data: labels,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: { color: p.text, fontSize: compact ? 10 : 11, fontFamily: p.mono }
      },
      series: [
        {
          name: "평균 대비 괴리율",
          type: "bar",
          barMaxWidth: 16,
          data: bars,
          label: {
            show: true,
            position: "right",
            distance: 5,
            color: p.textMuted,
            fontFamily: p.mono,
            fontSize: compact ? 9 : 10,
            formatter: (pt) => {
              const s = ordered[pt.dataIndex];
              if (!s) return "";
              const g = `${s.gap_pct > 0 ? "+" : ""}${s.gap_pct.toFixed(0)}%`;
              return compact ? g : `${Number(s.active_value).toFixed(dec)}x (${g})`;
            }
          },
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: p.borderStrong, width: 1.2, type: "solid" },
            label: { show: false },
            data: [{ xAxis: 0 }]
          }
        }
      ]
    },
    true
  );

  chart.off("click");
  if (typeof onSelectSector === "function") {
    chart.on("click", (params) => {
      if (params && typeof params.dataIndex === "number" && ordered[params.dataIndex]) {
        try { chart.dispatchAction({ type: "hideTip" }); } catch (_e) {}
        onSelectSector(ordered[params.dataIndex].ticker);
      }
    });
  }
  chart.off("mouseover");
  chart.off("globalout");
  if (typeof onHoverSector === "function") {
    chart.on("mouseover", (params) => {
      if (params && typeof params.dataIndex === "number" && ordered[params.dataIndex]) {
        onHoverSector(ordered[params.dataIndex].ticker, "val");
      }
    });
    chart.on("globalout", () => onHoverSector(null, "val"));
  }
  chart.resize();
}

export function renderSectorRotation(elId, data, onSelectSector, opts = {}) {
  const rsPeriod = opts.rsPeriod || "3m";
  const onHoverSector = opts.onHoverSector || null;
  const rsKey = rsPeriod === "1m" ? "rs_1m_vs_spy_pct" : rsPeriod === "ytd" ? "rs_ytd_vs_spy_pct" : "rs_3m_vs_spy_pct";
  const retKey = rsPeriod === "1m" ? "ret_1m_pct" : rsPeriod === "ytd" ? "ret_ytd_pct" : "ret_3m_pct";
  const periodLabel = rsPeriod === "1m" ? "1M" : rsPeriod === "ytd" ? "YTD" : "3M";
  const periodKr = rsPeriod === "1m" ? "1개월" : rsPeriod === "ytd" ? "연초 대비(YTD)" : "3개월";

  const chart = ensure("sectorRot", elId, true);
  if (!chart) return;
  sectorRotIndexMap = {};
  const p = palette();
  const compact = isCompactViewport();
  const touch = isTouchViewport();
  const list = (data && Array.isArray(data.sectors) ? data.sectors : []).filter(
    (s) =>
      s.gap_pct !== null &&
      s.gap_pct !== undefined &&
      (s[rsKey] !== null || s[retKey] !== null)
  );
  if (!list.length) {
    chart.resize();
    return;
  }

  const useRs = list.some((s) => s[rsKey] !== null && s[rsKey] !== undefined);
  const yVals = list.map((s) => Number(useRs ? s[rsKey] : s[retKey]));
  const xVals = list.map((s) => Number(s.gap_pct));

  const xMin = Math.min(-25, Math.floor((Math.min(...xVals) - 10) / 10) * 10);
  const xMax = Math.max(25, Math.ceil((Math.max(...xVals) + 10) / 10) * 10);
  const yAbs = Math.max(12, Math.ceil((Math.max(...yVals.map(Math.abs)) + 7) / 5) * 5);
  const yMin = -yAbs;
  const yMax = yAbs;

  // Deterministic label placement to avoid overlap when two bubbles sit close
  const xSpan = Math.max(1, xMax - xMin);
  const ySpan = Math.max(1, yMax - yMin);
  const placed = list.map((s) => ({
    ticker: s.ticker,
    x: Number(s.gap_pct),
    y: Number(useRs ? s[rsKey] : s[retKey]),
    pos: "top"
  }));
  const sortedPlaced = placed.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  for (let i = 0; i < sortedPlaced.length; i++) {
    for (let j = i + 1; j < sortedPlaced.length; j++) {
      const a = sortedPlaced[i];
      const b = sortedPlaced[j];
      const nx = Math.abs(a.x - b.x) / xSpan;
      const ny = Math.abs(a.y - b.y) / ySpan;
      if (nx < 0.085 && ny < 0.13) {
        if (a.y <= b.y) {
          a.pos = a.x < b.x && ny < 0.045 ? "left" : "bottom";
          b.pos = b.y > yMax * 0.78 ? "right" : "top";
        } else {
          b.pos = b.x > a.x && ny < 0.045 ? "right" : "bottom";
          a.pos = a.y > yMax * 0.78 ? "left" : "top";
        }
      }
    }
  }
  const labelPosMap = {};
  sortedPlaced.forEach((item) => {
    if (item.pos === "top" && item.y > yMax * 0.82) item.pos = "bottom";
    if (item.pos === "bottom" && item.y < yMin * 0.78) item.pos = "top";
    if (item.pos === "left" && item.x < xMin * 0.8) item.pos = "right";
    if (item.pos === "right" && item.x > xMax * 0.8) item.pos = "left";
    labelPosMap[item.ticker] = item.pos;
  });

  const groups = [
    { key: "growth", label: "성장" },
    { key: "cyclical", label: "경기민감" },
    { key: "defensive", label: "경기방어" }
  ].filter((grp) => list.some((s) => s.style === grp.key));

  const series = groups.map((grp, gIdx) => {
    const col = styleColor(grp.key, p);
    const pts = list
      .filter((s) => s.style === grp.key)
      .map((s, dIdx) => {
        sectorRotIndexMap[s.ticker] = { seriesIndex: gIdx, dataIndex: dIdx };
        const yv = Number(useRs ? s[rsKey] : s[retKey]);
        const aum = Number(s.aum_b || 8);
        const sz = Math.max(compact ? 10 : 12, Math.min(compact ? 22 : 28, Math.round(9 + Math.sqrt(aum) * 1.9)));
        return {
          value: [Number(s.gap_pct), yv],
          symbolSize: sz,
          label: { position: labelPosMap[s.ticker] || "top" },
          sector: s
        };
      });

    const base = {
      name: grp.label,
      type: "scatter",
      z: 4,
      data: pts,
      itemStyle: { color: col, opacity: 0.84, borderColor: p.surface, borderWidth: 1.2 },
      emphasis: {
        scale: 1.32,
        itemStyle: { opacity: 1, borderColor: p.text, borderWidth: 2 }
      },
      label: {
        show: true,
        position: "top",
        distance: 5,
        color: p.text,
        backgroundColor: p.surface,
        padding: [1, 3],
        borderRadius: 2,
        fontFamily: p.mono,
        fontSize: compact ? 9.5 : 10.5,
        fontWeight: 600,
        formatter: (pt) => (pt.data && pt.data.sector ? pt.data.sector.ticker : "")
      },
      labelLayout: { hideOverlap: false, moveOverlap: "shiftY" }
    };

    if (gIdx === 0) {
      base.markArea = {
        silent: true,
        z: 0,
        data: [
          [
            {
              xAxis: xMin,
              yAxis: 0,
              itemStyle: { color: p.fearBand },
              label: {
                show: true,
                position: "insideTopLeft",
                formatter: compact ? "저평가·반등" : "저평가 + 반등 (로테이션 관심)",
                color: p.cheap,
                fontSize: compact ? 9.5 : 10.5,
                fontWeight: 600
              }
            },
            { xAxis: 0, yAxis: yMax }
          ],
          [
            {
              xAxis: 0,
              yAxis: 0,
              itemStyle: { color: p.greedBand },
              label: {
                show: true,
                position: "insideTopRight",
                formatter: compact ? "고평가·과열" : "고평가 + 과열 (추격 주의)",
                color: p.expensive,
                fontSize: compact ? 9.5 : 10.5,
                fontWeight: 600
              }
            },
            { xAxis: xMax, yAxis: yMax }
          ],
          [
            {
              xAxis: xMin,
              yAxis: yMin,
              itemStyle: { color: "transparent" },
              label: {
                show: true,
                position: "insideBottomLeft",
                formatter: compact ? "저평가·약세" : "저평가 + 약세 (바닥 탐색)",
                color: p.textMuted,
                fontSize: compact ? 9 : 10,
                fontWeight: 600
              }
            },
            { xAxis: 0, yAxis: 0 }
          ],
          [
            {
              xAxis: 0,
              yAxis: yMin,
              itemStyle: { color: "transparent" },
              label: {
                show: true,
                position: "insideBottomRight",
                formatter: compact ? "고평가·둔화" : "고평가 + 둔화 (추세 이탈)",
                color: p.textMuted,
                fontSize: compact ? 9 : 10,
                fontWeight: 600
              }
            },
            { xAxis: xMax, yAxis: 0 }
          ]
        ]
      };
      base.markLine = {
        silent: true,
        symbol: "none",
        lineStyle: { color: p.borderStrong, width: 1.1, type: "dashed" },
        label: { show: false },
        data: [{ xAxis: 0 }, { yAxis: 0 }]
      };
    }
    return base;
  });

  chart.setOption(
    {
      animation: false,
      backgroundColor: p.surface,
      legend: {
        top: 2,
        left: "center",
        textStyle: { color: p.textMuted, fontSize: compact ? 10.5 : 11.5 }
      },
      tooltip: {
        show: !touch,
        trigger: "item",
        triggerOn: "mousemove",
        confine: true,
        extraCssText: "z-index: 40 !important;",
        backgroundColor: p.surface,
        borderColor: p.border,
        borderWidth: 1,
        textStyle: { color: p.text, fontSize: compact ? 11 : 12, fontFamily: p.mono },
        formatter: (pt) => {
          const s = pt.data && pt.data.sector;
          if (!s) return "";
          const gStr = `${s.gap_pct > 0 ? "+" : ""}${s.gap_pct.toFixed(1)}%`;
          const rsVal = s[rsKey];
          const retVal = s[retKey];
          const rsStr = rsVal !== null && rsVal !== undefined ? `${rsVal > 0 ? "+" : ""}${Number(rsVal).toFixed(1)}%p` : "—";
          const rStr = retVal !== null && retVal !== undefined ? `${retVal > 0 ? "+" : ""}${Number(retVal).toFixed(1)}%` : "—";
          const fitNote = s.macro_fit_reason ? ` · ${esc(s.macro_fit_reason)}` : "";
          return [
            `<strong>${esc(s.korean_name)} (${esc(s.ticker)})</strong>`,
            `대표 종목: ${esc(s.top_holdings)}`,
            `평균 대비 괴리: <strong>${gStr}</strong> (선행 ${s.per_forward ?? "—"}x · PBR ${s.pbr ?? "—"}x)`,
            `${periodKr} 수익률: ${rStr} · vs S&P 500: <strong>${rsStr}</strong>${fitNote}`,
            `클릭 시 1년 차트 · 쉬운 설명 보기`
          ].join("<br/>");
        }
      },
      grid: compact
        ? { left: 48, right: 18, top: 38, bottom: 40 }
        : { left: 60, right: 26, top: 40, bottom: 44 },
      xAxis: {
        type: "value",
        name: "평균 대비 괴리율 (%)",
        nameLocation: "middle",
        nameGap: 25,
        nameTextStyle: { color: p.textMuted, fontSize: compact ? 10 : 11 },
        min: xMin,
        max: xMax,
        axisLine: { onZero: false, lineStyle: { color: p.grid } },
        axisLabel: { color: p.textMuted, fontSize: compact ? 10 : 11, formatter: "{value}%" },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      yAxis: {
        type: "value",
        name: useRs ? `vs SPY ${periodLabel} (%p)` : `${periodLabel} 수익률 (%)`,
        nameLocation: "middle",
        nameGap: compact ? 32 : 42,
        nameRotate: 90,
        nameTextStyle: { color: p.textMuted, fontSize: compact ? 10 : 11 },
        min: yMin,
        max: yMax,
        axisLine: { onZero: false, lineStyle: { color: p.grid } },
        axisLabel: { color: p.textMuted, fontSize: compact ? 10 : 11, formatter: "{value}" },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      series
    },
    true
  );

  chart.off("click");
  if (typeof onSelectSector === "function") {
    chart.on("click", (params) => {
      const s = params && params.data && params.data.sector;
      if (s) {
        try { chart.dispatchAction({ type: "hideTip" }); } catch (_e) {}
        onSelectSector(s.ticker);
      }
    });
  }
  chart.off("mouseover");
  chart.off("globalout");
  if (typeof onHoverSector === "function") {
    chart.on("mouseover", (params) => {
      const s = params && params.data && params.data.sector;
      if (s) onHoverSector(s.ticker, "rot");
    });
    chart.on("globalout", () => onHoverSector(null, "rot"));
  }
  chart.resize();
}

export function highlightSector(ticker, source = "table") {
  const valChart = instances.sectorVal;
  const rotChart = instances.sectorRot;
  if (valChart && !valChart.isDisposed() && source !== "val") {
    valChart.dispatchAction({ type: "downplay", seriesIndex: 0 });
    if (ticker && sectorValIndexMap[ticker] !== undefined) {
      valChart.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: sectorValIndexMap[ticker] });
    }
  }
  if (rotChart && !rotChart.isDisposed() && source !== "rot") {
    rotChart.dispatchAction({ type: "downplay" });
    if (ticker && sectorRotIndexMap[ticker]) {
      const loc = sectorRotIndexMap[ticker];
      rotChart.dispatchAction({ type: "highlight", seriesIndex: loc.seriesIndex, dataIndex: loc.dataIndex });
    }
  }
}

export function disposeSectorSpark() {
  if (instances.sectorSpark && !instances.sectorSpark.isDisposed()) {
    instances.sectorSpark.dispose();
  }
  delete instances.sectorSpark;
}

export function renderSectorSparkline(elId, sectorObj) {
  const spark = sectorObj && sectorObj.sparkline;
  if (!spark || !Array.isArray(spark.dates) || !spark.dates.length) return false;
  const chart = ensure("sectorSpark", elId, true);
  if (!chart) return false;
  const p = palette();
  const col = styleColor(sectorObj.style, p);
  const allVals = [...(spark.sector || []), ...(spark.spy || [])].filter((v) => v !== null && v !== undefined);
  const mn = allVals.length ? Math.floor(Math.min(...allVals) - 4) : 80;
  const mx = allVals.length ? Math.ceil(Math.max(...allVals) + 4) : 120;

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
        textStyle: { color: p.text, fontSize: 10.5, fontFamily: p.mono },
        formatter: (pts) => {
          if (!pts || !pts.length) return "";
          const dt = esc(pts[0].axisValue);
          const lines = [`<strong>${dt}</strong>`];
          pts.forEach((pt) => {
            if (pt.value === null || pt.value === undefined) return;
            const diff = Number(pt.value) - 100;
            lines.push(`${pt.marker} ${esc(pt.seriesName)}: <strong>${Number(pt.value).toFixed(1)}</strong> (${diff >= 0 ? "+" : ""}${diff.toFixed(1)}%)`);
          });
          return lines.join("<br/>");
        }
      },
      legend: {
        top: 0,
        right: 4,
        itemWidth: 12,
        itemHeight: 6,
        textStyle: { color: p.textMuted, fontSize: 10 }
      },
      grid: { left: 34, right: 10, top: 22, bottom: 20 },
      xAxis: {
        type: "category",
        data: spark.dates,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: { color: p.textMuted, fontSize: 9.5, formatter: (v) => String(v).slice(2, 7) }
      },
      yAxis: {
        type: "value",
        min: mn,
        max: mx,
        splitNumber: 3,
        axisLabel: { color: p.textMuted, fontSize: 9.5 },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      series: [
        {
          name: sectorObj.ticker,
          type: "line",
          data: spark.sector,
          showSymbol: false,
          smooth: 0.12,
          lineStyle: { color: col, width: 1.8 },
          itemStyle: { color: col },
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: p.borderStrong, width: 1, type: "dotted" },
            label: { show: false },
            data: [{ yAxis: 100 }]
          }
        },
        {
          name: "SPY",
          type: "line",
          data: spark.spy,
          showSymbol: false,
          smooth: 0.12,
          lineStyle: { color: p.textMuted, width: 1.2, type: [4, 3], opacity: 0.78 },
          itemStyle: { color: p.textMuted }
        }
      ]
    },
    true
  );
  chart.resize();
  return true;
}

