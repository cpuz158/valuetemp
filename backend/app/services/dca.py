"""Pure DCA (Dollar-Cost Averaging) and fear/valuation-boosted backtest engine."""

from __future__ import annotations

from datetime import date


def _interpolate_fair_value(target_date: str, eps_anchors: list[dict], ref_mult: float | None) -> float | None:
    if not eps_anchors or not ref_mult or ref_mult <= 0:
        return None
    parsed = sorted(
        [
            (date.fromisoformat(a["date"]).toordinal(), float(a["implied_eps"]))
            for a in eps_anchors
            if a.get("date") and a.get("implied_eps") is not None and float(a["implied_eps"]) > 0
        ],
        key=lambda x: x[0],
    )
    if not parsed:
        return None
    t_ord = date.fromisoformat(target_date).toordinal()
    if t_ord < parsed[0][0]:
        return None
    if t_ord >= parsed[-1][0]:
        return parsed[-1][1] * ref_mult
    for i in range(len(parsed) - 1):
        d0, e0 = parsed[i]
        d1, e1 = parsed[i + 1]
        if d0 <= t_ord <= d1:
            ratio = (t_ord - d0) / (d1 - d0) if d1 > d0 else 0.0
            return (e0 + (e1 - e0) * ratio) * ref_mult
    return None


def _simulate_schedule(
    monthly_rows: list[dict],
    amounts: list[float],
    final_price: float,
) -> dict:
    """Run one monthly DCA schedule and compute final value, return %, avg cost, and equity MDD."""
    cum_invested = 0.0
    cum_units = 0.0
    peak_equity_ratio = 1.0
    max_dd = 0.0
    curve_values: list[float] = []
    curve_invested: list[float] = []
    curve_return_pct: list[float] = []

    for row, amt in zip(monthly_rows, amounts):
        px = float(row["effective_price"])
        if px <= 0 or amt <= 0:
            curve_values.append(round(cum_units * px, 2))
            curve_invested.append(round(cum_invested, 2))
            ret = ((cum_units * px - cum_invested) / cum_invested) * 100.0 if cum_invested > 0 else 0.0
            curve_return_pct.append(round(ret, 1))
            continue

        cum_invested += amt
        cum_units += amt / px
        cur_val = cum_units * px
        equity_ratio = cur_val / cum_invested if cum_invested > 0 else 1.0
        if equity_ratio > peak_equity_ratio:
            peak_equity_ratio = equity_ratio
        dd = ((equity_ratio - peak_equity_ratio) / peak_equity_ratio) * 100.0
        if dd < max_dd:
            max_dd = dd

        curve_values.append(round(cur_val, 2))
        curve_invested.append(round(cum_invested, 2))
        curve_return_pct.append(round((equity_ratio - 1.0) * 100.0, 1))

    final_val = cum_units * final_price if cum_units > 0 and final_price > 0 else cum_invested
    if cum_invested > 0 and final_val > 0:
        end_ratio = final_val / cum_invested
        if end_ratio > peak_equity_ratio:
            peak_equity_ratio = end_ratio
        end_dd = ((end_ratio - peak_equity_ratio) / peak_equity_ratio) * 100.0
        if end_dd < max_dd:
            max_dd = end_dd

    total_profit = final_val - cum_invested
    return_pct = (total_profit / cum_invested) * 100.0 if cum_invested > 0 else 0.0
    avg_cost = cum_invested / cum_units if cum_units > 0 else 0.0

    return {
        "total_invested": round(cum_invested, 1),
        "final_value": round(final_val, 1),
        "total_profit": round(total_profit, 1),
        "return_pct": round(return_pct, 1),
        "avg_cost": round(avg_cost, 2),
        "max_drawdown_pct": round(max_dd, 1),
        "curve_values": curve_values,
        "curve_invested": curve_invested,
        "curve_return_pct": curve_return_pct,
    }


def run_dca_simulation(
    daily_points: list[dict],
    sentiment_key: str,
    eps_anchors: list[dict],
    ref_per_mult: float | None,
    monthly_amount: float = 100.0,
    boost_mult: float = 2.0,
    trigger: str = "either",
    fear_threshold_fg: float = 25.0,
    fear_threshold_vk: float = 28.0,
    val_discount_pct: float = -5.0,
) -> dict:
    """Simulate flat DCA vs fear/valuation-boosted DCA vs equal-budget flat DCA on monthly first-trading-days."""
    if not daily_points:
        return {"months": 0, "dates": [], "flat": None, "boosted": None, "equal_budget_flat": None}

    # Pick first trading day of each YYYY-MM
    monthly_rows: list[dict] = []
    seen_months: set[str] = set()
    for pt in daily_points:
        dt = pt["date"]
        ym = dt[:7]
        if ym in seen_months:
            continue
        eff_px = pt.get("effective_price")
        if eff_px is None or eff_px <= 0:
            continue
        seen_months.add(ym)

        sent_val = pt.get("sentiment")
        is_fear = False
        if sent_val is not None:
            is_fear = (sent_val >= fear_threshold_vk) if sentiment_key == "VKOSPI" else (sent_val <= fear_threshold_fg)

        native_px = pt.get("native_price") or eff_px
        fair_native = _interpolate_fair_value(dt, eps_anchors, ref_per_mult)
        val_gap_pct = (
            round(((native_px - fair_native) / fair_native) * 100.0, 1)
            if (fair_native and fair_native > 0 and native_px > 0)
            else None
        )
        is_cheap = val_gap_pct is not None and val_gap_pct <= val_discount_pct

        if trigger == "fear":
            triggered = is_fear
        elif trigger == "valuation":
            triggered = is_cheap
        else:
            triggered = is_fear or is_cheap

        reasons: list[str] = []
        if is_fear and sent_val is not None:
            reasons.append(f"{'VKOSPI' if sentiment_key == 'VKOSPI' else 'F&G'} {round(sent_val, 1)}")
        if is_cheap and val_gap_pct is not None:
            reasons.append(f"적정가 {val_gap_pct:+.1f}%")

        monthly_rows.append(
            {
                "date": dt,
                "ym": ym,
                "effective_price": float(eff_px),
                "native_price": float(native_px),
                "fx": pt.get("fx"),
                "sentiment": round(float(sent_val), 1) if sent_val is not None else None,
                "val_gap_pct": val_gap_pct,
                "triggered": triggered,
                "reason": " · ".join(reasons),
            }
        )

    if not monthly_rows:
        return {"months": 0, "dates": [], "flat": None, "boosted": None, "equal_budget_flat": None}

    final_price = float(daily_points[-1]["effective_price"])
    final_date = daily_points[-1]["date"]
    n_months = len(monthly_rows)

    flat_amounts = [float(monthly_amount)] * n_months
    boosted_amounts = [
        float(monthly_amount) * float(boost_mult) if r["triggered"] else float(monthly_amount)
        for r in monthly_rows
    ]
    total_boosted_budget = sum(boosted_amounts)
    equal_monthly = total_boosted_budget / n_months if n_months > 0 else float(monthly_amount)
    equal_amounts = [equal_monthly] * n_months

    flat_res = _simulate_schedule(monthly_rows, flat_amounts, final_price)
    boosted_res = _simulate_schedule(monthly_rows, boosted_amounts, final_price)
    equal_res = _simulate_schedule(monthly_rows, equal_amounts, final_price)

    boost_months = sum(1 for r in monthly_rows if r["triggered"])
    alpha_return_pp = round(boosted_res["return_pct"] - flat_res["return_pct"], 1)
    alpha_profit_vs_equal = round(boosted_res["final_value"] - equal_res["final_value"], 1)
    avg_cost_diff_pct = (
        round(((boosted_res["avg_cost"] - flat_res["avg_cost"]) / flat_res["avg_cost"]) * 100.0, 2)
        if flat_res["avg_cost"] > 0
        else 0.0
    )

    return {
        "months": n_months,
        "boost_months": boost_months,
        "boost_ratio_pct": round((boost_months / n_months) * 100.0, 1) if n_months else 0.0,
        "start_date": monthly_rows[0]["date"],
        "end_date": final_date,
        "final_price": round(final_price, 2),
        "equal_monthly_amount": round(equal_monthly, 1),
        "alpha_return_pp": alpha_return_pp,
        "alpha_profit_vs_equal": alpha_profit_vs_equal,
        "avg_cost_diff_pct": avg_cost_diff_pct,
        "dates": [r["date"] for r in monthly_rows],
        "trigger_flags": [r["triggered"] for r in monthly_rows],
        "trigger_reasons": [r["reason"] for r in monthly_rows],
        "flat": flat_res,
        "boosted": boosted_res,
        "equal_budget_flat": equal_res,
        "boost_events": [
            {
                "date": r["date"],
                "price": round(r["effective_price"], 2),
                "sentiment": r["sentiment"],
                "val_gap_pct": r["val_gap_pct"],
                "reason": r["reason"],
            }
            for r in monthly_rows
            if r["triggered"]
        ],
    }
