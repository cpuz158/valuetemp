/* ValueTemp theme tokens, palettes, and seasonal sunrise/sunset auto-theme */

import { fmtMins } from "./format.js";

// 6 maximally separated hue families (zero overlap with Sentiment ink/bone or Macro cyan)
export const SYMBOL_COLORS = {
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

// Distinct high-contrast colors for multi-macro & sentiment right-axis overlays (dashed / stepped)
export const MACRO_COLORS = {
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

// Approximate seasonal sunrise/sunset minutes from midnight (mid-latitude ~37.5N, Jan..Dec)
export const SUN_SCHEDULE = [
  [465, 1055], [440, 1090], [400, 1120], [355, 1145],
  [325, 1175], [310, 1195], [325, 1190], [350, 1160],
  [375, 1115], [400, 1070], [430, 1040], [460, 1035]
];

export function cssVar(name, fallback = "") {
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

export function isDark() {
  return document.documentElement.getAttribute("data-theme") === "dark";
}

export function macroColor(key) {
  const map = isDark() ? MACRO_COLORS.dark : MACRO_COLORS.light;
  return map[key] || cssVar("--chart-macro");
}

export function symbolColor(sym) {
  const map = isDark() ? SYMBOL_COLORS.dark : SYMBOL_COLORS.light;
  return map[sym] || cssVar("--accent");
}

export function palette() {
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

export function computeAutoTheme() {
  const now = new Date();
  const monthIdx = now.getMonth();
  const [sunrise, sunset] = SUN_SCHEDULE[monthIdx];
  const mins = now.getHours() * 60 + now.getMinutes();
  const resolved = mins < sunrise || mins >= sunset ? "dark" : "light";
  return {
    resolved,
    month: monthIdx + 1,
    sunriseStr: fmtMins(sunrise),
    sunsetStr: fmtMins(sunset)
  };
}
