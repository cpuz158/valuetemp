/* ValueTemp theme tokens, palettes, and seasonal sunrise/sunset auto-theme */

import { fmtMins } from "./format.js";

// Default Kyoto Cedar + 10 Popular Developer IDE Color Themes (all supporting Light & Dark)
export const THEME_PALETTES = [
  { id: "kyoto", name: "Kyoto Cedar", tag: "기본", light: ["#F2EFE7", "#2A6049", "#A83E1C"], dark: ["#151816", "#6DC19B", "#E7825E"] },
  { id: "onedark", name: "One Dark Pro", tag: "IDE", light: ["#F3F4F6", "#4078F2", "#3D8B40"], dark: ["#282C34", "#61AFEF", "#98C379"] },
  { id: "dracula", name: "Dracula", tag: "IDE", light: ["#F4F3F8", "#7C3AED", "#D62849"], dark: ["#282A36", "#BD93F9", "#50FA7B"] },
  { id: "catppuccin", name: "Catppuccin", tag: "Latte·Mocha", light: ["#EFF1F5", "#8839EF", "#40A02B"], dark: ["#1E1E2E", "#CBA6F7", "#A6E3A1"] },
  { id: "tokyonight", name: "Tokyo Night", tag: "Day·Night", light: ["#E6E7ED", "#2E7DE9", "#D42254"], dark: ["#1A1B26", "#7AA2F7", "#9ECE6A"] },
  { id: "github", name: "GitHub Theme", tag: "IDE", light: ["#F6F8FA", "#0969DA", "#1A7F37"], dark: ["#0D1117", "#58A6FF", "#3FB950"] },
  { id: "nord", name: "Nord", tag: "Snow·Polar", light: ["#ECEFF4", "#4C6E96", "#4F7B4A"], dark: ["#2E3440", "#88C0D0", "#A3BE8C"] },
  { id: "gruvbox", name: "Gruvbox", tag: "Retro", light: ["#FBF1C7", "#AF3A03", "#427B58"], dark: ["#282828", "#FABD2F", "#B8BB26"] },
  { id: "monokai", name: "Monokai Pro", tag: "IDE", light: ["#FCFBF8", "#A8406E", "#54822B"], dark: ["#2D2A2E", "#FFD866", "#FF6188"] },
  { id: "solarized", name: "Solarized", tag: "Classic", light: ["#FDF6E3", "#268BD2", "#2AA198"], dark: ["#002B36", "#2AA198", "#9BB410"] },
  { id: "nightowl", name: "Night Owl", tag: "Owl", light: ["#FBFBFB", "#4876D6", "#0C969B"], dark: ["#011627", "#82AAFF", "#ADDB67"] }
];

export const VALID_PALETTES = new Set(THEME_PALETTES.map((p) => p.id));

export function getPaletteMeta(id) {
  return THEME_PALETTES.find((p) => p.id === id) || THEME_PALETTES[0];
}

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
