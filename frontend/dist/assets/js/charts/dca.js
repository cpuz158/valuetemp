/* DCA Backtest cumulative return & boost-month scatter chart */

import { esc, fmtKrwMan } from "../core/format.js";
import { cssVar, isDark, palette } from "../core/theme.js";
import { buildCtrlWheelInsideZoom, ensure, isCompactViewport } from "./registry.js";

export function renderDcaChart(elId, data) {
  if (!data || !data.flat || !data.boosted || !Array.isArray(data.dates) || !data.dates.length) return;
  const chart = ensure("dca", elId, true);
  if (!chart) return;
  const p = palette();
  const compact = isCompactViewport();
  const flatCol = p.textMuted;
  const boostCol = cssVar("--accent") || (isDark() ? "#4ADE9F" : "#1F6B4E");
  const trigCol = p.avg5 || (isDark() ? "#E5A94E" : "#B57214");

  const boostPts = [];
  data.dates.forEach((dt, i) => {
    if (data.trigger_flags && data.trigger_flags[i]) {
      boostPts.push({
        value: [dt, data.boosted.curve_return_pct[i]],
        _reason: (data.trigger_reasons && data.trigger_reasons[i]) || ""
      });
    }
  });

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
          const fRet = data.flat.curve_return_pct[idx];
          const bRet = data.boosted.curve_return_pct[idx];
          const fVal = data.flat.curve_values[idx];
          const bVal = data.boosted.curve_values[idx];
          const bInv = data.boosted.curve_invested[idx];
          const isTrig = data.trigger_flags && data.trigger_flags[idx];
          const reason = data.trigger_reasons && data.trigger_reasons[idx];
          const lines = [
            `<strong>${esc(dt)}</strong>${isTrig ? ` <span style="color:${trigCol};font-weight:700">(${data.boost_mult}x 가중 매수)</span>` : ""}`,
            `<span style="display:inline-block;margin-right:5px;border-radius:50%;width:8px;height:8px;background:${boostCol}"></span>공포·저평가 가중: <strong>${bRet >= 0 ? "+" : ""}${bRet.toFixed(1)}%</strong> (${fmtKrwMan(bVal)} / 원금 ${fmtKrwMan(bInv)})`,
            `<span style="display:inline-block;margin-right:5px;border-radius:50%;width:8px;height:8px;background:${flatCol}"></span>매월 정액 적립: <strong>${fRet >= 0 ? "+" : ""}${fRet.toFixed(1)}%</strong> (${fmtKrwMan(fVal)})`
          ];
          if (isTrig && reason) {
            lines.push(`<span style="color:${p.textMuted};font-size:11px">발동 사유: ${esc(reason)}</span>`);
          }
          return lines.join("<br/>");
        }
      },
      legend: {
        type: compact ? "scroll" : "plain",
        top: 0,
        left: "center",
        itemWidth: compact ? 14 : 22,
        pageIconColor: p.text,
        pageIconInactiveColor: p.border,
        pageTextStyle: { color: p.textMuted, fontSize: 10 },
        textStyle: { color: p.textMuted, fontSize: compact ? 10 : 12 }
      },
      grid: compact
        ? { left: 48, right: 16, top: 56, bottom: 34 }
        : { left: 60, right: 24, top: 50, bottom: 36 },
      dataZoom: [buildCtrlWheelInsideZoom()],
      xAxis: {
        type: "category",
        data: data.dates,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: {
          color: p.textMuted,
          fontSize: compact ? 10 : 11,
          hideOverlap: true,
          formatter: (v) => (compact ? String(v).slice(2, 7) : String(v).slice(0, 7))
        }
      },
      yAxis: {
        type: "value",
        name: compact ? "수익률(%)" : "누적 수익률 (%)",
        nameGap: 14,
        nameTextStyle: { color: p.textMuted, fontSize: compact ? 10 : 11, align: "left", padding: [0, 0, 0, -24] },
        axisLabel: { color: p.textMuted, fontSize: compact ? 10 : 11, formatter: "{value}%" },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      series: [
        {
          name: `공포·저평가 ${data.boost_mult}배 가중`,
          type: "line",
          progressive: 0,
          showSymbol: false,
          smooth: 0.12,
          data: data.boosted.curve_return_pct,
          lineStyle: { color: boostCol, width: 1.8 },
          itemStyle: { color: boostCol },
          areaStyle: { color: boostCol, opacity: isDark() ? 0.14 : 0.11 }
        },
        {
          name: "매월 정액 적립",
          type: "line",
          progressive: 0,
          showSymbol: false,
          smooth: 0.12,
          data: data.flat.curve_return_pct,
          lineStyle: { color: flatCol, width: 1.4, type: [5, 4] },
          itemStyle: { color: flatCol }
        },
        {
          name: "가중 매수 발동월",
          type: "scatter",
          progressive: 0,
          z: 6,
          symbolSize: compact ? 5.5 : 7,
          itemStyle: { color: trigCol, borderColor: p.surface, borderWidth: 1.2 },
          data: boostPts
        }
      ]
    },
    true
  );
  chart.resize();
}
