"""Unit and integration tests for ValueTemp analytics, SQLite idempotency, and FastAPI routes."""

from __future__ import annotations

import math

import pytest

from backend.app.db import get_connection, init_db
from backend.app.providers import ValuationRow
from backend.app.providers.kr_forward import compute_harmonic_forward_per
from backend.app.services.analytics import (
    align_series_locf,
    compute_annual_yield_gaps,
    compute_bps_anchors,
    compute_drawdown_52w,
    compute_eps_anchors,
    compute_fear_forward_returns,
    compute_forward_valuation,
    compute_macro_summary,
    compute_max_drawdown,
    compute_metric_stats,
    compute_pearson_correlation,
    compute_yield_gap,
    resolve_baseline_stat,
    select_completed_window,
    standardize_sentiment,
)
from backend.app.services.sync import (
    SyncLockedError,
    _upsert_daily_valuations,
    acquire_sync_lock,
    finalize_completed_years,
)


def test_compute_metric_stats_uses_sample_std_and_zscore():
    vals = [10.0, 12.0, 14.0, 16.0, 18.0]
    stats = compute_metric_stats(vals, live=10.0)
    assert stats["avg_10y"] == 14.0
    assert stats["avg_5y"] == 14.0
    expected_std = math.sqrt(sum((v - 14.0) ** 2 for v in vals) / 4.0)
    assert stats["std_10y"] == round(expected_std, 2)
    assert stats["z_score_10y"] == round((10.0 - 14.0) / expected_std, 2)
    assert stats["gap_10y_pct"] == round(((10.0 - 14.0) / 14.0) * 100.0, 1)
    assert stats["percentile_10y"] == 20
    assert stats["sample_years_10y"] == 5


def test_select_completed_window_rolls_over_dynamically():
    rows = [{"year": y, "per_ttm": float(y - 2000)} for y in range(2015, 2028)]
    win_2026 = select_completed_window(rows, current_year=2026, years=10)
    assert [r["year"] for r in win_2026] == list(range(2016, 2026))
    win_2027 = select_completed_window(rows, current_year=2027, years=10)
    assert [r["year"] for r in win_2027] == list(range(2017, 2027))


def test_compute_yield_gap():
    yg = compute_yield_gap(spx_per=25.0, us10y_pct=4.5)
    assert yg is not None
    assert yg["earnings_yield_pct"] == 4.0
    assert yg["yield_gap_pct"] == -0.5
    assert compute_yield_gap(None, 4.5) is None


def test_align_series_locf_respects_max_carry_days():
    targets = ["2026-01-02", "2026-01-05", "2026-01-12"]
    src = {"2026-01-02": 75.0}
    aligned = align_series_locf(targets, src, max_carry_days=5)
    assert aligned[0] == {"date": "2026-01-02", "value": 75.0, "is_carried_forward": False}
    assert aligned[1] == {"date": "2026-01-05", "value": 75.0, "is_carried_forward": True}
    assert aligned[2] == {"date": "2026-01-12", "value": None, "is_carried_forward": False}


def test_standardize_sentiment_aligns_vkospi_with_cnn_fg():
    assert standardize_sentiment("CNN_FG", 24.0) == 24.0
    assert standardize_sentiment("VKOSPI", 45.0) == 0.0
    assert standardize_sentiment("VKOSPI", 10.0) == 100.0


def test_compute_macro_summary():
    pts = [("2024-01-01", 70.0), ("2025-01-02", 80.0), ("2026-12-01", 76.0)]
    summary = compute_macro_summary(pts)
    assert summary["latest_value"] == 76.0
    assert summary["change_1d"] == -4.0
    assert summary["change_1d_pct"] == -5.0
    assert summary["min_10y"] == 70.0
    assert summary["max_10y"] == 80.0
    assert summary["window_label"] == "3Y"
    assert summary["sample_years"] == pytest.approx(2.9, abs=0.1)


def test_compute_drawdown_52w():
    pts = [
        ("2025-01-01", 1000.0),  # outside 52W window
        ("2026-06-01", 500.0),
        ("2026-12-11", 400.0),
    ]
    dd = compute_drawdown_52w(pts)
    assert dd["high_52w"] == 500.0
    assert dd["high_52w_date"] == "2026-06-01"
    assert dd["drawdown_52w_pct"] == -20.0


def test_compute_pearson_correlation():
    a = [float(i) for i in range(1, 25)]
    b = [float(-2 * i) for i in range(1, 25)]
    res = compute_pearson_correlation(a, b)
    assert res == {"r": -1.0, "n": 24}
    assert compute_pearson_correlation([1.0, 2.0], [2.0, 4.0], min_points=15) is None


def test_compute_fear_forward_returns_respects_cooldown():
    from datetime import date, timedelta

    start = date(2024, 1, 1)
    prices = [((start + timedelta(days=i)).isoformat(), 100.0 + i * 0.5) for i in range(320)]
    # Consecutive fear days at idx 0..10 should collapse to 1 trigger under 20-day cooldown
    sent = {prices[i][0]: 20.0 if i <= 10 else 55.0 for i in range(320)}
    bt = compute_fear_forward_returns(prices, sent, "CNN_FG", threshold=25.0, cooldown_trading_days=20)
    assert bt is not None
    assert bt["count_6m"] == 1
    assert bt["count_12m"] == 1
    assert bt["avg_return_6m_pct"] > 0
    assert bt["win_rate_12m_pct"] == 100


def test_compute_metric_stats_baselines_median_and_ewma():
    # Outlier in early years should pull mean up, while 5Y median and EWMA reflect recent regime
    vals = [100.0, 20.0, 20.0, 20.0, 20.0, 10.0, 12.0, 14.0, 16.0, 18.0]
    stats = compute_metric_stats(vals, live=15.0)
    assert stats["avg_10y"] == 25.0
    assert stats["median_10y"] == 19.0
    assert stats["median_5y"] == 14.0
    assert stats["ewma_10y"] < stats["avg_10y"]
    ref_med5, gap_med5 = resolve_baseline_stat(stats, "median_5y")
    assert ref_med5 == 14.0
    assert gap_med5 == round(((15.0 - 14.0) / 14.0) * 100.0, 1)


def test_compute_annual_yield_gaps():
    annual = [
        {"year": 2024, "as_of_date": "2024-12-31", "per_ttm": 25.0, "is_verified": 1},
        {"year": 2025, "as_of_date": "2025-12-31", "per_ttm": 20.0, "is_verified": 0},
    ]
    us10y = {"2024-12-31": 4.5, "2025-12-30": 4.0}
    res = compute_annual_yield_gaps(annual, us10y, live_per=20.0, live_us10y=4.2)
    assert res["annual"][0]["earnings_yield_pct"] == 4.0
    assert res["annual"][0]["yield_gap_pct"] == -0.5
    assert res["annual"][1]["earnings_yield_pct"] == 5.0
    assert res["annual"][1]["yield_gap_pct"] == 1.0
    assert res["stats"]["live"] == 0.8
    assert res["stats"]["median_5y"] == 0.25


def test_compute_harmonic_forward_per():
    # Stock A: mcap 100, PER 5 -> earnings 20; Stock B: mcap 100, PER 20 -> earnings 5
    # Total mcap = 200, total earnings = 25 -> harmonic PER = 8.0 (NOT arithmetic mean 12.5)
    per = compute_harmonic_forward_per([{"mcap": 100, "cns_per": 5.0}, {"mcap": 100, "cns_per": 20.0}])
    assert per == 8.0
    # Including loss-maker (mcap 100, PER -20 -> earnings -5): total mcap = 300, net earnings = 20 -> 15.0
    per_with_loss = compute_harmonic_forward_per(
        [
            {"mcap": 100, "cns_per": 5.0},
            {"mcap": 100, "cns_per": 20.0},
            {"mcap": 100, "cns_per": -20.0},
        ],
        include_losses=True,
    )
    assert per_with_loss == 15.0


def test_compute_forward_valuation_and_max_drawdown():
    per_stats = compute_metric_stats([20.0, 22.0, 24.0, 26.0, 28.0], live=25.0)
    fwd = compute_forward_valuation(18.0, per_stats, us10y_pct=4.5)
    assert fwd is not None
    assert fwd["gap_median_5y_pct"] == -25.0
    assert fwd["vs_ttm_pct"] == -28.0
    assert fwd["earnings_yield_pct"] == 5.56
    assert fwd["yield_gap_pct"] == 1.06

    dd = compute_max_drawdown([100.0, 120.0, 60.0, 90.0])
    assert dd == -50.0


def test_annual_yield_gap_single_rounding_and_null_pct_gaps():
    yg_single = compute_yield_gap(23.0, 4.344)
    yg_ann = compute_annual_yield_gaps([], {}, 23.0, 4.344)
    assert yg_single["yield_gap_pct"] == yg_ann["stats"]["live"]
    assert yg_ann["stats"]["gap_median_5y_pct"] is None
    assert yg_ann["stats"]["gap_ewma_10y_pct"] is None

