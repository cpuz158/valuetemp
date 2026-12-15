/* ValueTemp ECharts renderers themed for Kyoto Cedar & Sumi (Light / Dark) */

window.ValueTempCharts = (function () {
  const instances = {};
  let lastOverlayMeta = null;
  let syncingZoomGuard = false;

  // 6 maximally separated hue families (zero overlap with Sentiment ink/bone or Macro cyan)
  const SYMBOL_COLORS = {
    light: {
      NDX: "#1E6B4B",    // Emerald green (155deg)
      SPX: "#1D56B8",    // Cobalt blue (218deg)
      KOSPI: "#C43B2B",  // Vermilion red (6deg)
      SOX: "#6E3CBC",    // Royal violet (263deg)
      SCHD: "#7C4A21",   // Deep cedar chestnut (distinct from gold fair curve)
      KOSDAQ: "#B82E72"  // Berry magenta (330deg)
    },
    dark: {
      NDX: "#4CD49A",    // Bright emerald (155deg)
      SPX: "#60A5FA",    // Luminous cobalt (218deg)
      KOSPI: "#F87161",  // Bright vermilion (6deg)
      SOX: "#B48CF8",    // Bright violet (263deg)
      SCHD: "#E89B6C",   // Warm terracotta peach (distinct from gold fair curve)
      KOSDAQ: "#F472B6"  // Bright magenta (330deg)
    }
  };

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function isDark() {
    return document.documentElement.getAttribute("data-theme") === "dark";
  }

  // Distinct high-contrast colors for multi-macro & sentiment right-axis overlays (dashed / stepped)
  const MACRO_COLORS = {
    light: {
      WTI: "#0D7C86",       // Deep teal cyan
      USDKRW: "#B45309",    // Warm amber bronze
      US10Y: "#4338CA",     // Indigo slate
      HY_OAS: "#9F1239",    // Deep rose crimson
      DXY: "#0F766E",       // Pine teal
      US10Y2Y: "#7E22CE",   // Deep plum
      FEDFUNDS: "#334155",  // Crisp charcoal step
      CNN_FG: "#4B5563",    // Deep slate gray
      VKOSPI: "#BE185D"     // Crimson berry
    },
    dark: {
      WTI: "#38BDF8",       // Sky cyan
      USDKRW: "#FBBF24",    // Warm gold
      US10Y: "#818CF8",     // Soft indigo
      HY_OAS: "#FB7185",    // Coral rose
      DXY: "#2DD4BF",       // Mint teal
      US10Y2Y: "#C084FC",   // Lavender
      FEDFUNDS: "#CBD5E1",  // Silver slate step
      CNN_FG: "#D1D5DB",    // Soft silver
      VKOSPI: "#F472B6"     // Rose pink
    }
  };

  const MACRO_DASHES = {
    WTI: [6, 3],
    USDKRW: [3, 2],
    US10Y: [8, 3, 2, 3],
    HY_OAS: [2, 2],
    DXY: [5, 2, 2, 2],
    US10Y2Y: [4, 4],
    FEDFUNDS: "solid",
    CNN_FG: [4, 3],
    VKOSPI: [2, 3]
  };

  // Single source of truth for macro safe/risk zone shading and tile status pills
  const MACRO_RISK_ZONES = {
    WTI: {
      name: "WTI 국제유가",
      unit: "USD/bbl",
      safe: [45, 70],
      risk: [85, null],
      safeText: "45 ~ 70",
      riskText: "≥ 85",
      note: "안전 45~70 · 위험 ≥ 85 USD/bbl",
      rationale: "70달러 이하는 원가·물가 안정, 85달러 이상은 한국 수출·물가 부담"
    },
    USDKRW: {
      name: "원/달러 환율",
      unit: "KRW",
      safe: [null, 1250],
      risk: [1400, null],
      safeText: "≤ 1,250",
      riskText: "≥ 1,400",
      note: "안전 ≤ 1,250 · 위험 ≥ 1,400 KRW",
      rationale: "1,250원 이하는 외국인 유입 우호, 1,400원 이상은 외환 경계·이탈 구간"
    },
    US10Y: {
      name: "미국 10년물 국채금리",
      unit: "%",
      safe: [2.0, 3.8],
      risk: [4.5, null],
      safeText: "2.0 ~ 3.8%",
      riskText: "≥ 4.5%",
      note: "안전 2.0~3.8% · 위험 ≥ 4.5%",
      rationale: "3.8% 이하는 성장주 할인율 완화, 4.5% 이상은 주식 멀티플 압박"
    },
    HY_OAS: {
      name: "하이일드 스프레드",
      unit: "%p",
      safe: [null, 3.5],
      risk: [5.0, null],
      safeText: "≤ 3.5%p",
      riskText: "≥ 5.0%p",
      note: "안전 ≤ 3.5%p · 위험 ≥ 5.0%p",
      rationale: "3.5%p 이하는 신용시장 안정, 5.0%p 이상은 부도·유동성 경색 경고"
    },
    DXY: {
      name: "달러 인덱스",
      unit: "pt",
      safe: [null, 98],
      risk: [105, null],
      safeText: "≤ 98",
      riskText: "≥ 105",
      note: "안전 ≤ 98 · 위험 ≥ 105 pt",
      rationale: "98 이하는 글로벌 위험선호, 105 이상은 강달러발 신흥국 자금 압박"
    },
    US10Y2Y: {
      name: "장단기 금리차 (10Y-2Y)",
      unit: "%p",
      safe: [0.5, null],
      risk: [null, 0.0],
      safeText: "≥ +0.5%p",
      riskText: "≤ 0.0%p",
      note: "안전 ≥ +0.5%p · 위험 ≤ 0.0%p (역전)",
      rationale: "+0.5%p 이상은 정상 경기 확장, 0%p 이하 역전은 경기 침체 선행 경고"
    },
    FEDFUNDS: {
      name: "미국 기준금리",
      unit: "%",
      safe: [null, 3.0],
      risk: [4.5, null],
      safeText: "≤ 3.0%",
      riskText: "≥ 4.5%",
      note: "안전 ≤ 3.0% · 위험 ≥ 4.5%",
      rationale: "3.0% 이하는 완화·중립 금리, 4.5% 이상은 고금리 긴축 부담 구간"
    }
  };

  function macroRiskZone(key) {
    return MACRO_RISK_ZONES[key] || null;
  }

  function classifyMacroRisk(key, value) {
    const z = MACRO_RISK_ZONES[key];
    if (!z || value === null || value === undefined || !Number.isFinite(Number(value))) return "neutral";
    const v = Number(value);
    const inBand = (band) => {
      if (!band) return false;
      const [lo, hi] = band;
      return (lo === null || v >= lo) && (hi === null || v <= hi);
    };
    if (inBand(z.risk)) return "risk";
    if (inBand(z.safe)) return "safe";
    return "neutral";
  }

  function macroColor(key) {
    const map = isDark() ? MACRO_COLORS.dark : MACRO_COLORS.light;
    return map[key] || cssVar("--chart-macro");
  }

  function symbolColor(sym) {
    const map = isDark() ? SYMBOL_COLORS.dark : SYMBOL_COLORS.light;
    return map[sym] || cssVar("--accent");
  }

  function escapeHtml(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function palette() {
    return {
      surface: cssVar("--surface"),
      border: cssVar("--border"),
      borderStrong: cssVar("--border-strong"),
      text: cssVar("--text"),
      textMuted: cssVar("--text-muted"),
      cheap: cssVar("--cheap"),
      expensive: cssVar("--expensive"),
      sent: cssVar("--chart-sent"),
      macro: cssVar("--chart-macro"),
      avg10: cssVar("--chart-avg10"),
      avg5: cssVar("--chart-avg5"),
      sigma: cssVar("--chart-sigma"),
      bar: cssVar("--chart-bar"),
      fearBand: cssVar("--chart-fear-band"),
      greedBand: cssVar("--chart-greed-band"),
      grid: cssVar("--chart-grid"),
      mono: cssVar("--font-mono")
    };
  }

  function ensure(key, elId, forceRecreate = false) {
    if (!window.echarts) return null;
    const el = document.getElementById(elId);
    if (!el) return null;
    if (forceRecreate) {
      if (instances[key] && !instances[key].isDisposed()) {
        instances[key].dispose();
      }
      const existingDom = window.echarts.getInstanceByDom(el);
      if (existingDom && !existingDom.isDisposed()) {
        existingDom.dispose();
      }
      el.innerHTML = "";
      instances[key] = window.echarts.init(el, null, { renderer: "canvas", useDirtyRect: false });
      return instances[key];
    }
    if (instances[key] && !instances[key].isDisposed()) return instances[key];
    instances[key] = window.echarts.init(el, null, { renderer: "canvas", useDirtyRect: false });
    return instances[key];
  }

  function resizeAll() {
    Object.values(instances).forEach((inst) => {
      if (inst && !inst.isDisposed()) inst.resize();
    });
  }

  function isCompactViewport() {
    return window.innerWidth <= 640;
  }

  function formatXAxisDate(val, rangeCode, hasNarrowZoom) {
    if (!val) return "";
    if (val === "+12M") return "+12M";
    if (val.startsWith("__fut_")) return "";
    if (rangeCode === "3M" || rangeCode === "6M" || rangeCode === "1Y" || hasNarrowZoom) return val.slice(2, 10);
    return isCompactViewport() ? val.slice(2, 7) : val.slice(0, 7);
  }

  function interpolateFairSeries(dates, anchors, refMult, valueKey = "implied_eps") {
    if (!Array.isArray(dates) || !Array.isArray(anchors) || !anchors.length || !refMult || refMult <= 0) {
      return dates ? dates.map(() => null) : [];
    }
    const parsed = anchors
      .map((a) => ({ ms: Date.parse(a.date), date: a.date, val: Number(a[valueKey]) }))
      .filter((a) => Number.isFinite(a.ms) && Number.isFinite(a.val) && a.val > 0)
      .sort((a, b) => a.ms - b.ms);
    if (!parsed.length) return dates.map(() => null);

    let segIdx = 0;
    const lastIdx = parsed.length - 1;
    return dates.map((d) => {
      const ms = Date.parse(d);
      if (!Number.isFinite(ms) || ms < parsed[0].ms) return null;
      if (ms >= parsed[lastIdx].ms) return Number((parsed[lastIdx].val * refMult).toFixed(2));
      while (segIdx < lastIdx - 1 && parsed[segIdx + 1].ms < ms) {
        segIdx++;
      }
      const a0 = parsed[segIdx];
      const a1 = parsed[segIdx + 1];
      const span = a1.ms - a0.ms;
      const ratio = span > 0 ? (ms - a0.ms) / span : 0;
      const interp = a0.val + (a1.val - a0.val) * ratio;
      return Number((interp * refMult).toFixed(2));
    });
  }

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

  function buildDataZoom(dates, zoomWindow, p, compact, includeTail = false) {
    const startVal = zoomWindow && zoomWindow.start ? zoomWindow.start : undefined;
    const endVal = zoomWindow && zoomWindow.end ? zoomWindow.end : undefined;
    const dzBase = {};
    if (startVal && dates && dates.length) {
      const sIdx = dates.findIndex((d) => d && !d.startsWith("__fut_") && d !== "+12M" && d >= startVal);
      if (sIdx >= 0) dzBase.startValue = sIdx;
    }
    if (endVal && dates && dates.length) {
      if (includeTail) {
        dzBase.endValue = dates.length - 1;
      } else {
        let eIdx = dates.length - 1;
        for (let i = dates.length - 1; i >= 0; i--) {
          if (dates[i] && !dates[i].startsWith("__fut_") && dates[i] !== "+12M" && dates[i] <= endVal) {
            eIdx = i;
            break;
          }
        }
        dzBase.endValue = eIdx;
      }
    }
    return [
      {
        type: "inside",
        xAxisIndex: 0,
        filterMode: "weakFilter",
        ...dzBase
      },
      {
        type: "slider",
        xAxisIndex: 0,
        filterMode: "weakFilter",
        height: compact ? 20 : 22,
        bottom: 4,
        borderColor: p.border,
        backgroundColor: "transparent",
        fillerColor: p.sigma,
        handleStyle: { color: p.avg10, borderColor: p.avg10 },
        moveHandleStyle: { color: p.avg10 },
        dataBackground: {
          lineStyle: { color: p.border, width: 1 },
          areaStyle: { color: p.grid, opacity: 0.35 }
        },
        textStyle: { color: p.textMuted, fontSize: 10, fontFamily: p.mono },
        ...dzBase
      }
    ];
  }

  function niceLinearBounds(spanMin, spanMax, extraTopRatio = 0.16, extraBottomThreshold = 0.12) {
    const rawSpan = Math.max(spanMax - spanMin, Math.abs(spanMax) * 0.08, 1);
    const roughStep = rawSpan / 6;
    const pow10 = Math.pow(10, Math.floor(Math.log10(roughStep)));
    const norm = roughStep / pow10;
    const niceMult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 6.5 ? 5 : 10;
    const step = niceMult * pow10;
    let lo = Math.floor(spanMin / step) * step;
    if (spanMin - lo < step * extraBottomThreshold && lo >= step) lo -= step;
    lo = Math.max(0, lo);
    const hi = Math.ceil((spanMax + rawSpan * extraTopRatio) / step) * step;
    return { min: Number(lo.toFixed(4)), max: Number(hi.toFixed(4)) };
  }

  function movingAverage(vals, windowSize) {
    return vals.map((_, idx) => {
      const start = Math.max(0, idx - windowSize + 1);
      let sum = 0;
      let cnt = 0;
      for (let i = start; i <= idx; i++) {
        if (vals[i] !== null && vals[i] !== undefined && Number.isFinite(Number(vals[i]))) {
          sum += Number(vals[i]);
          cnt++;
        }
      }
      return cnt ? Number((sum / cnt).toFixed(2)) : null;
    });
  }

  function renderOverlay(elId, data, opts) {
    let preservedZoom = null;
    if (opts && opts.preserveZoom && instances.overlay && !instances.overlay.isDisposed()) {
      try {
        const curOpt = instances.overlay.getOption();
        const dz = curOpt && Array.isArray(curOpt.dataZoom) ? curOpt.dataZoom[0] : null;
        if (dz && (dz.start !== undefined || dz.startValue !== undefined)) {
          preservedZoom = { start: dz.start, end: dz.end, startValue: dz.startValue, endValue: dz.endValue };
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

      const fairSeriesName = fb.curveName || (fbMetric === "pbr" ? "ROE 보정 PBR 적정가" : "적정가 곡선");
      const futureSeriesName = fb.futureSeriesName || (hasFwdRange ? "증권가 선행 목표 (+12M)" : "선행 적정가 (+12M)");
      const endpointMarkers = [];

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
        endpointMarkers.push({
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
        endpointMarkers.push({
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

        // 3-tier brokerage range pillar (보수 ~ 중립 ~ 강세) right at +12M
        if (hasFwdRange) {
          const endCat = plotDates[plotDates.length - 1];
          seriesList.push({
            name: "_fwdRangePillar",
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
            name: "_fwdRangeCaps",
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

      if (endpointMarkers.length) {
        seriesList.push({
          name: "_fairEndpoints",
          type: "scatter",
          yAxisIndex: 0,
          silent: true,
          z: 6,
          progressive: 0,
          clip: true,
          tooltip: { show: false },
          labelLayout: { hideOverlap: false, moveOverlap: "shiftY" },
          data: endpointMarkers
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
      buy: { label: "매수", color: isDark() ? "#4ADE9F" : "#1F6B4E", symbol: "triangle", rotate: 0, size: compact ? 11 : 12, pos: "bottom" },
      sell: { label: "매도", color: isDark() ? "#F87171" : "#B83B1E", symbol: "triangle", rotate: 180, size: compact ? 11 : 12, pos: "top" },
      memo: { label: "", color: isDark() ? "#E5A94E" : "#B57214", symbol: "circle", rotate: 0, size: compact ? 11 : 10, pos: "top" }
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
      const avgCol = avgCostLine.mode === "buy" ? (isDark() ? "#4ADE9F" : "#1F6B4E") : (isDark() ? "#E5A94E" : "#B57214");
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
      ? (isKrwMode ? "Base=100 (KRW)" : "Base=100")
      : isKrwMode
        ? "KRW (환산)"
        : data.symbol === "KOSPI" || data.symbol === "KOSDAQ"
          ? "pt"
          : data.currency;

    const gridLeft = compact ? 46 : 64;
    const gridRight = compact ? (hasOverlayData ? 42 : 16) : (hasOverlayData ? 66 : 24);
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
    lastOverlayMeta = {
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
              const curPx = data.prices[lastRealIdx];
              const dot = `<span style="display:inline-block;margin-right:5px;border-radius:2px;width:8px;height:8px;background:${fwdColor}"></span>`;
              if (hasFwdRange) {
                const upPct = (target) => (curPx > 0 ? fmtG(((target - curPx) / curPx) * 100) : "");
                return [
                  `<strong>${escapeHtml(fb.futureTooltipTitle || "증권가 선행 목표 레인지 (+12M)")}</strong>`,
                  `${dot}강세 (${fb.fwdRange.highMult}x): <strong>${fmtP(fb.fwdRange.high)}</strong> (현재 대비 ${upPct(fb.fwdRange.high)})`,
                  `${dot}중립 (${fb.fwdRange.midMult}x): <strong>${fmtP(fb.fwdRange.mid)}</strong> (현재 대비 ${upPct(fb.fwdRange.mid)})`,
                  `${dot}보수 (${fb.fwdRange.lowMult}x): <strong>${fmtP(fb.fwdRange.low)}</strong> (현재 대비 ${upPct(fb.fwdRange.low)})`,
                  escapeHtml(fb.futureTooltipFoot || `현재가 ${fmtP(curPx)}`)
                ].join("<br/>");
              }
              const fwdGapTxt = fb.fwdGap !== null && fb.fwdGap !== undefined
                ? `${fmtG(fb.fwdGap)} ${fb.fwdGap <= 0 ? "할인" : "할증"}`
                : "";
              return [
                `<strong>${escapeHtml(fb.futureTooltipTitle || "향후 12개월 선행 적정가 (+12M)")}</strong>`,
                `${dot}${escapeHtml(fb.futureTooltipMetric || "선행 적정가")}: <strong>${fmtP(fb.fairFwd)}</strong>${fwdGapTxt ? ` (${escapeHtml(fwdGapTxt)})` : ""}`,
                escapeHtml(fb.futureTooltipFoot || `기준: ${fb.baselineLabel || "최근 가중"} ${fb.refMult}x · 현재가 ${fmtP(curPx)}`)
              ].join("<br/>");
            }

            const dt = escapeHtml(data.dates[idx]);
            const lines = [`<strong>${dt}</strong>`];

            baseSeriesInput.forEach((item, bIdx) => {
              const rawVal = item.values[idx];
              if (rawVal === null || rawVal === undefined) return;
              const dot = `<span style="display:inline-block;margin-right:5px;border-radius:50%;width:8px;height:8px;background:${item.color}"></span>`;
              if (isKrwMode && !isMulti) {
                const krwStr = Math.round(Number(rawVal)).toLocaleString("en-US");
                const natP = Array.isArray(data.native_prices) ? data.native_prices[idx] : null;
                const fxP = Array.isArray(data.fx_values) ? data.fx_values[idx] : null;
                lines.push(`${dot}${escapeHtml(item.name)} (원화 환산): <strong>${krwStr}원</strong>`);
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
                lines.push(`${dot}${escapeHtml(item.name)} (KRW): <strong>${valStr}</strong>${fxSuffix}`);
              } else {
                const valStr = Number(rawVal).toLocaleString("en-US", { maximumFractionDigits: 2 });
                lines.push(`${dot}${escapeHtml(item.name)}: <strong>${valStr}</strong>`);
              }
            });
            if (chartType === "dot-trend") {
              params.forEach((pt) => {
                if (pt.seriesName && pt.seriesName.includes("20일 추세") && pt.value !== null && pt.value !== undefined) {
                  const valStr = Number(pt.value).toLocaleString("en-US", { maximumFractionDigits: 2 });
                  lines.push(`${pt.marker} ${escapeHtml(pt.seriesName)}: <strong>${valStr}</strong>`);
                }
              });
            }
            if (fb && hasFairCurve && fairCurveRaw[idx] !== null && fairCurveRaw[idx] !== undefined) {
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
                lines.push(`${dot}${escapeHtml(ovItem.name)}: <strong>${ovStr}${escapeHtml(unitSuffix)}</strong>${note}`);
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
                  ? `<div style="color:${p.textMuted};font-size:11px;margin-top:1px">${escapeHtml(memoTxt)}</div>`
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
                  ? `<div style="color:${p.textMuted};font-size:10px;margin-top:2px;opacity:0.9">당시 · ${escapeHtml(snParts.join(" · "))}</div>`
                  : "";
                lines.push(
                  `<div style="max-width:270px;white-space:normal;line-height:1.35;margin-top:2px">` +
                  `<span style="display:inline-block;padding:0 4px;border-radius:3px;font-size:10px;font-weight:700;color:${p.surface};background:${st.color};margin-right:4px">${escapeHtml(badgeLbl)}</span>` +
                  `<strong>${escapeHtml(mk.symbol)}</strong>${escapeHtml(pxTxt)}${escapeHtml(wtTxt)}` +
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
        legend: {
          type: "scroll",
          top: 0,
          left: "center",
          data: seriesList.map((s) => s.name).filter((n) => n && !n.startsWith("_")),
          itemWidth: compact ? 14 : 20,
          pageIconColor: p.text,
          pageIconInactiveColor: p.border,
          pageTextStyle: { color: p.textMuted, fontSize: 10 },
          textStyle: { color: p.textMuted, fontSize: compact ? 10.5 : 12 }
        },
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
            nameTextStyle: { color: p.textMuted, fontSize: compact ? 10 : 11, align: compact ? "left" : "right" },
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
    chart.on("datazoom", () => {
      if (chart && !chart.isDisposed()) {
        const zr = chart.getZr && chart.getZr();
        if (zr && typeof zr.refreshImmediately === "function") {
          zr.refreshImmediately();
        }
        try {
          const curOpt = chart.getOption();
          const dz = curOpt && Array.isArray(curOpt.dataZoom) ? curOpt.dataZoom[0] : null;
          if (dz && !syncingZoomGuard && instances.mdd && !instances.mdd.isDisposed()) {
            syncingZoomGuard = true;
            instances.mdd.dispatchAction({
              type: "dataZoom",
              dataZoomIndex: 0,
              start: dz.start,
              end: dz.end,
              startValue: dz.start === undefined ? dz.startValue : undefined,
              endValue: dz.end === undefined ? dz.endValue : undefined
            });
            setTimeout(() => { syncingZoomGuard = false; }, 0);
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
        const defaultAccent = isDark() ? "#E5A94E" : "#B57214";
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

  const BASELINE_LABELS = {
    median_5y: { short: "5Y 중앙", key: "median_5y" },
    median_10y: { short: "10Y 중앙", key: "median_10y" },
    ewma_10y: { short: "최근 가중", key: "ewma_10y" },
    mean_10y: { short: "10Y 평균", key: "avg_10y" }
  };

  function renderValuationsSingle(elId, data, metric, baseline = "ewma_10y") {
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
    const labels = [...rows.map((r) => (compact ? String(r.year).slice(2) : `${r.year}말`)), compact ? "현재" : "현재(Live)"];
    const bars = rows
      .map((r) => {
        const unverified = r.is_verified === 0;
        const val = r[col];
        return {
          value: val,
          isVerified: r.is_verified !== 0,
          meta: r,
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
          itemStyle: {
            color: symCol,
            borderRadius: stats.live !== null && stats.live < 0 ? [0, 0, 4, 4] : [4, 4, 0, 0]
          }
        }
      ]);

    const bInfo = BASELINE_LABELS[baseline] || BASELINE_LABELS.ewma_10y;
    const primaryRef = stats[bInfo.key];
    const secondaryKey = baseline === "mean_10y" ? "median_5y" : "avg_10y";
    const secondaryLabel = baseline === "mean_10y" ? "5Y 중앙" : "10Y 평균";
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
        name: bInfo.short,
        lineStyle: { color: p.avg10, width: 2, type: "solid" },
        label: {
          position: "end",
          formatter: compact ? `${bInfo.short.split(" ")[0]} ${primaryRef.toFixed(dec)}` : `${bInfo.short} ${primaryRef.toFixed(dec)}`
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
            return `<strong>${escapeHtml(pt.axisValue)}</strong><br/>${escapeHtml(pt.seriesName)}: <strong>${escapeHtml(pt.value)}${unit}</strong>${note}`;
          }
        },
        grid: compact
          ? { left: 42, right: 62, top: 34, bottom: 28 }
          : { left: 58, right: 98, top: 38, bottom: 32 },
        xAxis: {
          type: "category",
          data: labels,
          axisLine: { lineStyle: { color: p.grid } },
          axisLabel: { color: p.textMuted, fontSize: compact ? 10 : 11 }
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

  function renderValuationsMulti(elId, dataList, metric) {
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
    const labels = [...years.map((y) => (compact ? `${String(y).slice(2)}말` : `${y}말`)), compact ? "현재" : "현재(Live)"];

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

  function renderMatrix(elId, data, scaleMode, baselineLabel = "최근 가중") {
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
            return [
              `<strong>${escapeHtml(m.symbol)} (${escapeHtml(m.market)})</strong>`,
              `현재: ${m.live}x (${escapeHtml(baselineLabel)} ${m.ref ?? m.avg}x)`,
              `괴리율: ${m.gap_pct > 0 ? "+" : ""}${m.gap_pct}% · 10Y Z=${m.z_score > 0 ? "+" : ""}${m.z_score}σ`,
              `${escapeHtml(m.sentiment_key)}: ${m.sentiment_raw} (표준화 ${m.sentiment_standardized}/100)`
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
          min: -6,
          max: 106,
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

  function renderDiscountDumbbell(elId, items, baselineLabel = "최근 가중", onSelectSymbol = null) {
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
              `<strong>${escapeHtml(it.symbol)} (${escapeHtml(it.name)})</strong>`,
              `기준(${escapeHtml(baselineLabel)}): ${it.refPer !== null ? `${it.refPer.toFixed(1)}x` : "—"}`,
              `현행 PER ${it.ttmPer !== null ? `${it.ttmPer.toFixed(1)}x` : "—"} → <strong>${fmtS(it.ttmGap)}</strong>`,
              `선행 PER ${it.fwdPer !== null ? `${it.fwdPer.toFixed(1)}x` : "—"} (${escapeHtml(it.fwdTag)}) → <strong>${fmtS(it.fwdGap)}</strong>`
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
              if (x1 === null || x2 === null) return null;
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

  function styleColor(style, p) {
    if (style === "growth") return p.cheap;
    if (style === "cyclical") return p.avg5;
    return p.macro;
  }

  let sectorValIndexMap = {};
  let sectorRotIndexMap = {};

  function renderSectorValuation(elId, data, onSelectSector, onHoverSector) {
    const p = palette();
    const compact = isCompactViewport();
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
    const minG = Math.min(-30, Math.floor((Math.min(...gaps) - 18) / 10) * 10);
    const maxG = Math.max(30, Math.ceil((Math.max(...gaps) + 16) / 10) * 10);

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
          trigger: "axis",
          axisPointer: { type: "shadow" },
          confine: true,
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
              `<strong>${escapeHtml(s.korean_name)} (${escapeHtml(s.ticker)})</strong>`,
              `대표 종목: ${escapeHtml(s.top_holdings)}`,
              `현재 ${mLbl}: <strong>${Number(s.active_value).toFixed(dec)}${metricUnit}</strong> · ${winLbl}: ${Number(s.active_benchmark).toFixed(dec)}${metricUnit}`,
              `평균 대비 괴리: <strong>${gStr}</strong> (${s.gap_pct <= -5 ? "저평가" : s.gap_pct >= 5 ? "고평가" : "적정"})`,
              `운용자산(AUM): ${s.aum_b ? `$${s.aum_b.toFixed(1)}B` : "—"}${divStr}`
            ].join("<br/>");
          }
        },
        grid: compact
          ? { left: 54, right: 56, top: 14, bottom: 30 }
          : { left: 132, right: 86, top: 16, bottom: 32 },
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

  function renderSectorRotation(elId, data, onSelectSector, opts = {}) {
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
          trigger: "item",
          confine: true,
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
            const fitNote = s.macro_fit_reason ? ` · ${escapeHtml(s.macro_fit_reason)}` : "";
            return [
              `<strong>${escapeHtml(s.korean_name)} (${escapeHtml(s.ticker)})</strong>`,
              `대표 종목: ${escapeHtml(s.top_holdings)}`,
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
        if (s) onSelectSector(s.ticker);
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

  function highlightSector(ticker, source = "table") {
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

  function renderSectorSparkline(elId, sectorObj) {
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
            const dt = escapeHtml(pts[0].axisValue);
            const lines = [`<strong>${dt}</strong>`];
            pts.forEach((pt) => {
              if (pt.value === null || pt.value === undefined) return;
              const diff = Number(pt.value) - 100;
              lines.push(`${pt.marker} ${escapeHtml(pt.seriesName)}: <strong>${Number(pt.value).toFixed(1)}</strong> (${diff >= 0 ? "+" : ""}${diff.toFixed(1)}%)`);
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

  function computeUnderwaterSeries(dates, values, startIdx = 0, endIdx = null) {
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

  function disposeMdd() {
    if (instances.mdd && !instances.mdd.isDisposed()) {
      instances.mdd.dispose();
    }
    delete instances.mdd;
  }

  function renderMddUnderwater(elId, data, opts = {}) {
    if (!data || !Array.isArray(data.dates) || !data.dates.length) {
      disposeMdd();
      return null;
    }
    const chart = ensure("mdd", elId, true);
    if (!chart) return null;
    const p = palette();
    const compact = isCompactViewport();
    const isMulti = Boolean(data.isMulti);
    const meta = lastOverlayMeta || {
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
      : [{ symbol: data.symbol, values: data.prices, color: isDark() ? "#F87171" : "#B83B1E" }];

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
        buy: isDark() ? "#4ADE9F" : "#1F6B4E",
        sell: isDark() ? "#F87171" : "#B83B1E",
        memo: isDark() ? "#E5A94E" : "#B57214"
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
            const lines = [`<strong>${escapeHtml(data.dates[idx])}</strong>`];
            params.forEach((pt) => {
              if (!pt.seriesName || pt.seriesName.startsWith("_")) return;
              if (pt.value === null || pt.value === undefined) return;
              lines.push(`${pt.marker} ${escapeHtml(pt.seriesName)}: <strong>${Number(pt.value).toFixed(1)}%</strong>`);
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
        if (dz && !syncingZoomGuard && instances.overlay && !instances.overlay.isDisposed()) {
          syncingZoomGuard = true;
          instances.overlay.dispatchAction({
            type: "dataZoom",
            dataZoomIndex: 0,
            start: dz.start,
            end: dz.end
          });
          setTimeout(() => { syncingZoomGuard = false; }, 0);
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

  function getInstance(key) {
    const inst = instances[key];
    return inst && !inst.isDisposed() ? inst : null;
  }

  function renderDcaChart(elId, data) {
    if (!data || !data.flat || !data.boosted || !Array.isArray(data.dates) || !data.dates.length) return;
    const chart = ensure("dca", elId, true);
    if (!chart) return;
    const p = palette();
    const compact = isCompactViewport();
    const flatCol = p.textMuted;
    const boostCol = isDark() ? "#4ADE9F" : "#1F6B4E";
    const trigCol = isDark() ? "#E5A94E" : "#B57214";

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
              `<strong>${escapeHtml(dt)}</strong>${isTrig ? ` <span style="color:${trigCol};font-weight:700">(${data.boost_mult}x 가중 매수)</span>` : ""}`,
              `<span style="display:inline-block;margin-right:5px;border-radius:50%;width:8px;height:8px;background:${boostCol}"></span>공포·저평가 가중: <strong>${bRet >= 0 ? "+" : ""}${bRet.toFixed(1)}%</strong> (${Math.round(bVal).toLocaleString("en-US")}만원 / 원금 ${Math.round(bInv).toLocaleString("en-US")}만원)`,
              `<span style="display:inline-block;margin-right:5px;border-radius:50%;width:8px;height:8px;background:${flatCol}"></span>매월 정액 적립: <strong>${fRet >= 0 ? "+" : ""}${fRet.toFixed(1)}%</strong> (${Math.round(fVal).toLocaleString("en-US")}만원)`
            ];
            if (isTrig && reason) {
              lines.push(`<span style="color:${p.textMuted};font-size:11px">발동 사유: ${escapeHtml(reason)}</span>`);
            }
            return lines.join("<br/>");
          }
        },
        legend: {
          top: 0,
          left: "center",
          textStyle: { color: p.textMuted, fontSize: compact ? 10.5 : 12 }
        },
        grid: compact
          ? { left: 46, right: 16, top: 44, bottom: 34 }
          : { left: 58, right: 24, top: 46, bottom: 36 },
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
          name: "누적 수익률 (%)",
          nameGap: 12,
          nameTextStyle: { color: p.textMuted, fontSize: compact ? 10 : 11 },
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

  return {
    symbolColor,
    macroColor,
    MACRO_RISK_ZONES,
    macroRiskZone,
    classifyMacroRisk,
    computeUnderwaterSeries,
    getInstance,
    renderOverlay,
    renderMddUnderwater,
    renderDcaChart,
    disposeMdd,
    renderValuationsSingle,
    renderValuationsMulti,
    renderMatrix,
    renderDiscountDumbbell,
    renderSectorValuation,
    renderSectorRotation,
    highlightSector,
    renderSectorSparkline,
    resizeAll
  };
})();
