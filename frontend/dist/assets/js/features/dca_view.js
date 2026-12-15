/* ValueTemp DCA & fear/valuation-boosted backtest simulator view */

import { renderDcaChart } from "../charts/dca.js";
import { esc, fmtKrwMan, fmtSigned, formatIndexTitle } from "../core/format.js";

export function renderDcaView(data) {
  const summaryEl = document.getElementById("dca-summary-cards");
  const titleEl = document.getElementById("dca-chart-title");
  const subEl = document.getElementById("dca-chart-sub");
  const eventsEl = document.getElementById("dca-events-tbody");
  if (!data || !data.flat || !data.boosted || !summaryEl) return;

  const trigMap = {
    either: "공포 또는 저평가(-5% 이하)",
    fear: data.sentiment_key === "VKOSPI" ? "공포 (VKOSPI ≥ 28)" : "공포 (CNN F&G ≤ 25)",
    valuation: "저평가 (PER 적정가 -5% 이하)"
  };
  const trigLabel = trigMap[data.trigger] || trigMap.either;
  const curTag = data.currency_mode === "KRW" ? "원화 환산(USDKRW)" : data.unit_label === "KRW" ? "원화(KRW)" : "달러(USD)";

  if (titleEl) {
    titleEl.textContent = `${formatIndexTitle(data.name, data.symbol)} ${data.range} 적립식 백테스트`;
  }
  if (subEl) {
    subEl.textContent = `${data.start_date} ~ ${data.end_date} (${data.months}개월 · ${curTag}) · 가중 조건: ${trigLabel} (${data.boost_months}개월 발동, ${data.boost_ratio_pct}%)`;
  }

  const fl = data.flat;
  const bo = data.boosted;
  const eq = data.equal_budget_flat;
  const alphaCls = data.alpha_return_pp >= 0 ? "delta-cheap" : "delta-expensive";
  const profitCls = data.alpha_profit_vs_equal >= 0 ? "delta-cheap" : "delta-expensive";

  summaryEl.innerHTML = `
    <div class="dca-kpi-card">
      <div class="dca-kpi-label">전략 A · 매월 정액 적립 (월 <span class="nowrap-metric">${fmtKrwMan(data.monthly_amount)}</span>)</div>
      <div class="dca-kpi-main tabular"><span class="nowrap-metric">${fmtKrwMan(fl.final_value)}</span> <span class="${fl.return_pct >= 0 ? "delta-cheap" : "delta-expensive"} nowrap-metric">${fmtSigned(fl.return_pct, "%")}</span></div>
      <div class="dca-kpi-sub tabular"><span class="nowrap-metric">총 투자 ${fmtKrwMan(fl.total_invested)}</span> · <span class="nowrap-metric">손익 ${fmtKrwMan(fl.total_profit, true)}</span> · <span class="nowrap-metric">계좌 MDD <strong>${fl.max_drawdown_pct.toFixed(1)}%</strong></span></div>
    </div>
    <div class="dca-kpi-card is-accent">
      <div class="dca-kpi-label">전략 B · 공포·저평가 ${data.boost_mult}배 가중 (${data.boost_months}/${data.months}개월 발동)</div>
      <div class="dca-kpi-main tabular"><span class="nowrap-metric">${fmtKrwMan(bo.final_value)}</span> <span class="${bo.return_pct >= 0 ? "delta-cheap" : "delta-expensive"} nowrap-metric">${fmtSigned(bo.return_pct, "%")}</span></div>
      <div class="dca-kpi-sub tabular"><span class="nowrap-metric">총 투자 ${fmtKrwMan(bo.total_invested)}</span> · <span class="nowrap-metric">손익 ${fmtKrwMan(bo.total_profit, true)}</span> · <span class="nowrap-metric">계좌 MDD <strong>${bo.max_drawdown_pct.toFixed(1)}%</strong></span></div>
    </div>
    <div class="dca-kpi-card">
      <div class="dca-kpi-label">동일 총원금 정액(월 <span class="nowrap-metric">${fmtKrwMan(data.equal_monthly_amount)}</span>) 대비 초과성과</div>
      <div class="dca-kpi-main tabular"><span class="${alphaCls} nowrap-metric">${fmtSigned(data.alpha_return_pp, "%p")}</span> <span class="${profitCls} nowrap-metric" style="font-size:15px">(${fmtKrwMan(data.alpha_profit_vs_equal, true)})</span></div>
      <div class="dca-kpi-sub tabular"><span class="nowrap-metric">평단가 절감 ${fmtSigned(data.avg_cost_diff_pct, "%")}</span> · <span class="nowrap-metric">동일원금 정액 ${fmtKrwMan(eq.final_value)}</span></div>
    </div>
  `;

  renderDcaChart("chart-dca", data);

  if (eventsEl) {
    const evs = (data.boost_events || []).slice().reverse().slice(0, 18);
    if (!evs.length) {
      eventsEl.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--text-muted)">선택한 기간에 가중 매수 조건이 발동된 달이 없습니다.</td></tr>`;
    } else {
      eventsEl.innerHTML = evs
        .map(
          (ev) => `
            <tr>
              <td class="tabular" style="text-align:left">${esc(ev.date)}</td>
              <td class="tabular">${Number(ev.price).toLocaleString("en-US", { maximumFractionDigits: 1 })}</td>
              <td class="tabular">${ev.sentiment !== null && ev.sentiment !== undefined ? ev.sentiment : "—"}</td>
              <td class="tabular ${ev.val_gap_pct !== null && ev.val_gap_pct <= -5 ? "delta-cheap" : ""}">${ev.val_gap_pct !== null && ev.val_gap_pct !== undefined ? fmtSigned(ev.val_gap_pct, "%") : "—"}</td>
              <td style="text-align:left">${esc(ev.reason)}</td>
            </tr>
          `
        )
        .join("");
    }
  }
}

export const Dca = { render: renderDcaView };
