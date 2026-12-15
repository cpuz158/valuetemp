/* ValueTemp DCA & fear/valuation-boosted backtest simulator UI + chart */

window.ValueTempDca = (function () {
  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtMan(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return "—";
    return `${Math.round(Number(val)).toLocaleString("en-US")}만원`;
  }

  function fmtSignedMan(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return "—";
    const n = Math.round(Number(val));
    return `${n >= 0 ? "+" : ""}${n.toLocaleString("en-US")}만원`;
  }

  function fmtSignedPct(val, suffix = "%") {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return "—";
    const n = Number(val);
    return `${n >= 0 ? "+" : ""}${n.toFixed(1)}${suffix}`;
  }

  function render(data) {
    const Charts = window.ValueTempCharts;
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
      titleEl.textContent = `${data.name} (${data.symbol}) ${data.range} 적립식 백테스트`;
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
        <div class="dca-kpi-label">전략 A · 매월 정액 적립 (월 ${fmtMan(data.monthly_amount)})</div>
        <div class="dca-kpi-main tabular">${fmtMan(fl.final_value)} <span class="${fl.return_pct >= 0 ? "delta-cheap" : "delta-expensive"}">${fmtSignedPct(fl.return_pct)}</span></div>
        <div class="dca-kpi-sub tabular">총 투자 ${fmtMan(fl.total_invested)} · 손익 ${fmtSignedMan(fl.total_profit)} · 계좌 MDD <strong>${fl.max_drawdown_pct.toFixed(1)}%</strong></div>
      </div>
      <div class="dca-kpi-card is-accent">
        <div class="dca-kpi-label">전략 B · 공포·저평가 ${data.boost_mult}배 가중 (${data.boost_months}/${data.months}개월 발동)</div>
        <div class="dca-kpi-main tabular">${fmtMan(bo.final_value)} <span class="${bo.return_pct >= 0 ? "delta-cheap" : "delta-expensive"}">${fmtSignedPct(bo.return_pct)}</span></div>
        <div class="dca-kpi-sub tabular">총 투자 ${fmtMan(bo.total_invested)} · 손익 ${fmtSignedMan(bo.total_profit)} · 계좌 MDD <strong>${bo.max_drawdown_pct.toFixed(1)}%</strong></div>
      </div>
      <div class="dca-kpi-card">
        <div class="dca-kpi-label">동일 총원금 정액(월 ${fmtMan(data.equal_monthly_amount)}) 대비 초과성과</div>
        <div class="dca-kpi-main tabular"><span class="${alphaCls}">${fmtSignedPct(data.alpha_return_pp, "%p")}</span> <span class="${profitCls}" style="font-size:15px">(${fmtSignedMan(data.alpha_profit_vs_equal)})</span></div>
        <div class="dca-kpi-sub tabular">평단가 절감 ${fmtSignedPct(data.avg_cost_diff_pct)} · 동일원금 정액 평가액 ${fmtMan(eq.final_value)}</div>
      </div>
    `;

    if (Charts && typeof Charts.renderDcaChart === "function") {
      Charts.renderDcaChart("chart-dca", data);
    }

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
                <td class="tabular ${ev.val_gap_pct !== null && ev.val_gap_pct <= -5 ? "delta-cheap" : ""}">${ev.val_gap_pct !== null && ev.val_gap_pct !== undefined ? fmtSignedPct(ev.val_gap_pct) : "—"}</td>
                <td style="text-align:left">${esc(ev.reason)}</td>
              </tr>
            `
          )
          .join("");
      }
    }
  }

  return { render };
})();
