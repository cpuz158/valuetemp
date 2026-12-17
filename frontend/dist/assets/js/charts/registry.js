/* Shared ECharts instance registry, viewport helpers, and series math */

export const instances = {};

export const chartSync = {
  lastOverlayMeta: null,
  syncingZoomGuard: false
};

export function isTouchViewport() {
  if (typeof window === "undefined") return false;
  return Boolean(
    window.innerWidth <= 780 ||
    (window.matchMedia && window.matchMedia("(hover: none), (pointer: coarse)").matches)
  );
}

export function hideAllTooltips(exceptKey = null) {
  Object.entries(instances).forEach(([k, inst]) => {
    if (k === exceptKey || !inst || inst.isDisposed()) return;
    try {
      inst.dispatchAction({ type: "hideTip" });
    } catch (_e) {}
  });
}

export function attachMobileScrollGuard(el, key) {
  if (!el || el.dataset.scrollGuardBound === "1") return;
  el.dataset.scrollGuardBound = "1";
  let startX = 0;
  let startY = 0;
  let gesture = "idle"; // "idle" | "undecided" | "scroll" | "scrub" | "slider"

  el.addEventListener(
    "touchstart",
    (e) => {
      if (!e.touches || e.touches.length !== 1) {
        gesture = "idle";
        return;
      }
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      const rect = el.getBoundingClientRect();
      // Keep bottom dataZoom slider strip directly draggable with a thumb on Tab 1
      if (key === "overlay" && rect.height > 80 && t.clientY >= rect.bottom - 38) {
        gesture = "slider";
        return;
      }
      gesture = "undecided";
    },
    { capture: true, passive: true }
  );

  el.addEventListener(
    "touchmove",
    (e) => {
      if (gesture === "slider" || gesture === "idle" || !e.touches || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = Math.abs(t.clientX - startX);
      const dy = Math.abs(t.clientY - startY);
      if (gesture === "undecided") {
        if (dy >= 6 && dy >= dx * 0.75) {
          gesture = "scroll";
          const inst = instances[key];
          if (inst && !inst.isDisposed()) {
            try { inst.dispatchAction({ type: "hideTip" }); } catch (_e) {}
          }
        } else if (dx >= 12 && dx > dy * 1.4) {
          gesture = "scrub";
        }
      }
      if (gesture === "undecided" || gesture === "scroll") {
        // Stop ECharts/ZRender inner listeners from receiving vertical drags or calling preventDefault()
        e.stopPropagation();
      }
    },
    { capture: true, passive: true }
  );

  const finishTouch = (e) => {
    if (gesture === "scroll") {
      // Prevent lifting finger after a vertical scroll from firing a phantom tap on a bar/point
      e.stopPropagation();
    }
    gesture = "idle";
  };
  el.addEventListener("touchend", finishTouch, { capture: true, passive: true });
  el.addEventListener("touchcancel", finishTouch, { capture: true, passive: true });
}

export function attachCtrlWheelZoomGuard(el) {
  if (!el || el.dataset.ctrlWheelGuardBound === "1") return;
  el.dataset.ctrlWheelGuardBound = "1";
  el.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey) {
        // Block browser page zoom while letting ECharts handle Ctrl+Wheel chart zoom
        e.preventDefault();
      } else {
        // Stop plain wheel in capture phase before ECharts 5.6 RoamController calls preventDefault()
        e.stopPropagation();
      }
    },
    { capture: true, passive: false }
  );
}

export function buildCtrlWheelInsideZoom(extra = {}) {
  const touch = isTouchViewport();
  return {
    type: "inside",
    xAxisIndex: 0,
    disabled: false,
    zoomOnMouseWheel: "ctrl",
    moveOnMouseMove: !touch,
    moveOnMouseWheel: false,
    preventDefaultMouseMove: !touch,
    filterMode: "none",
    ...extra
  };
}

export function ensure(key, elId, forceRecreate = false) {
  if (!window.echarts) return null;
  const el = document.getElementById(elId);
  if (!el) return null;
  attachMobileScrollGuard(el, key);
  attachCtrlWheelZoomGuard(el);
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

export function attachNonEmptyLegendGuard(chart, onChange = null) {
  if (!chart || chart.isDisposed()) return;
  chart.on("legendselectchanged", (ev) => {
    const sel = { ...((ev && ev.selected) || {}) };
    const values = Object.values(sel);
    if (values.length > 0 && values.every((v) => v === false) && ev && ev.name) {
      chart.dispatchAction({ type: "legendSelect", name: ev.name });
      sel[ev.name] = true;
    }
    if (typeof onChange === "function") onChange(sel, ev);
  });
}

export function getInstance(key) {
  const inst = instances[key];
  return inst && !inst.isDisposed() ? inst : null;
}

export function resizeAll() {
  Object.values(instances).forEach((inst) => {
    if (!inst || inst.isDisposed()) return;
    const dom = inst.getDom && inst.getDom();
    if (dom && dom.offsetWidth > 0 && dom.offsetHeight > 0) {
      inst.resize();
    }
  });
}

export function isCompactViewport() {
  return window.innerWidth <= 640;
}

export function formatXAxisDate(val, rangeCode, hasNarrowZoom) {
  if (!val) return "";
  if (val === "+12M") return "+12M";
  if (val.startsWith("__fut_")) return "";
  if (rangeCode === "3M" || rangeCode === "6M" || rangeCode === "1Y" || hasNarrowZoom) return val.slice(2, 10);
  return isCompactViewport() ? val.slice(2, 7) : val.slice(0, 7);
}

export function interpolateFairSeries(dates, anchors, refMult, valueKey = "implied_eps") {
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

export function buildDataZoom(dates, zoomWindow, p, compact, includeTail = false) {
  let startIdx = 0;
  let endIdx = Math.max(0, dates.length - 1);
  if (zoomWindow && dates.length) {
    const sIdx = dates.findIndex((d) => d >= zoomWindow.start);
    if (sIdx >= 0) startIdx = sIdx;
    if (zoomWindow.end && !includeTail) {
      let eIdx = dates.length - 1;
      for (let i = dates.length - 1; i >= 0; i--) {
        if (dates[i] <= zoomWindow.end) {
          eIdx = i;
          break;
        }
      }
      endIdx = Math.max(startIdx, eIdx);
    }
  }
  const span = Math.max(1, dates.length - 1);
  const startPct = zoomWindow ? Number(((startIdx / span) * 100).toFixed(2)) : 0;
  const endPct = zoomWindow && zoomWindow.end && !includeTail ? Number(((endIdx / span) * 100).toFixed(2)) : 100;
  return [
    buildCtrlWheelInsideZoom({ start: startPct, end: endPct }),
    {
      type: "slider",
      xAxisIndex: 0,
      start: startPct,
      end: endPct,
      filterMode: "none",
      height: compact ? 22 : 22,
      bottom: compact ? 2 : 4,
      borderColor: p.border,
      fillerColor: p.fearBand,
      handleStyle: { color: p.avg10, borderColor: p.surface },
      textStyle: { color: p.textMuted, fontSize: 10 },
      brushSelect: false,
      showDataShadow: true,
      labelFormatter: (_val, str) => (str && str.startsWith("__fut_") ? "" : str || "")
    }
  ];
}

export function niceLinearBounds(spanMin, spanMax, extraTopRatio = 0.16, extraBottomThreshold = 0.12) {
  if (!Number.isFinite(spanMin) || !Number.isFinite(spanMax) || spanMax <= 0) {
    return { min: undefined, max: undefined };
  }
  const paddedTop = spanMax + Math.max(spanMax - spanMin, spanMax * 0.1) * extraTopRatio;
  const paddedBottom = Math.max(0, spanMin - Math.max(spanMax - spanMin, spanMax * 0.08) * extraBottomThreshold);
  const range = Math.max(paddedTop - paddedBottom, 1);
  const rawStep = range / 5;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const niceMult = norm <= 1.2 ? 1 : norm <= 2.4 ? 2 : norm <= 5.5 ? 5 : 10;
  const step = niceMult * mag;
  return {
    min: Math.max(0, Math.floor(paddedBottom / step) * step),
    max: Math.ceil(paddedTop / step) * step
  };
}

export function movingAverage(vals, windowSize) {
  const out = [];
  for (let i = 0; i < vals.length; i++) {
    let sum = 0;
    let cnt = 0;
    const start = Math.max(0, i - windowSize + 1);
    for (let j = start; j <= i; j++) {
      if (vals[j] !== null && vals[j] !== undefined && Number.isFinite(Number(vals[j]))) {
        sum += Number(vals[j]);
        cnt++;
      }
    }
    out.push(cnt >= Math.min(3, windowSize) ? Number((sum / cnt).toFixed(2)) : null);
  }
  return out;
}
