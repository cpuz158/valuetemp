/* Unified Charts barrel module */

import { MACRO_RISK_ZONES, classifyMacroRisk, macroRiskZone } from "../core/constants.js";
import { macroColor, symbolColor } from "../core/theme.js";
import { renderDcaChart } from "./dca.js";
import { computeUnderwaterSeries, disposeMdd, renderMddUnderwater } from "./mdd.js";
import { renderOverlay } from "./overlay.js";
import { getInstance, hideAllTooltips, isTouchViewport, resizeAll } from "./registry.js";
import { disposeSectorSpark, highlightSector, renderSectorRotation, renderSectorSparkline, renderSectorValuation } from "./sector.js";
import {
  disposeStockCharts,
  renderStockAnnualChart,
  renderStockMainChart,
  renderStockMddChart
} from "./stocks.js";
import {
  renderDiscountDumbbell,
  renderMatrix,
  renderValuationsMulti,
  renderValuationsSingle
} from "./valuation.js";

export const Charts = {
  symbolColor,
  macroColor,
  MACRO_RISK_ZONES,
  macroRiskZone,
  classifyMacroRisk,
  computeUnderwaterSeries,
  getInstance,
  hideAllTooltips,
  isTouchViewport,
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
  disposeSectorSpark,
  renderStockMainChart,
  renderStockMddChart,
  renderStockAnnualChart,
  disposeStockCharts,
  resizeAll
};

export {
  symbolColor,
  macroColor,
  MACRO_RISK_ZONES,
  macroRiskZone,
  classifyMacroRisk,
  computeUnderwaterSeries,
  getInstance,
  hideAllTooltips,
  isTouchViewport,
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
  disposeSectorSpark,
  renderStockMainChart,
  renderStockMddChart,
  renderStockAnnualChart,
  disposeStockCharts,
  resizeAll
};
