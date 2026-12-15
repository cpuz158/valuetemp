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


def test_v115_dca_simulator_engine_and_api():
    from fastapi.testclient import TestClient
    from backend.app.main import app
    from backend.app.services.dca import run_dca_simulation

    # 1. Pure engine deterministic check: buying 2x during cheap dip must lower avg cost & raise return %
    pts = [
        {"date": "2024-01-02", "native_price": 100.0, "effective_price": 100.0, "sentiment": 55.0},
        {"date": "2024-02-01", "native_price": 80.0, "effective_price": 80.0, "sentiment": 20.0},  # fear dip!
        {"date": "2024-03-01", "native_price": 120.0, "effective_price": 120.0, "sentiment": 60.0},
    ]
    res = run_dca_simulation(pts, "CNN_FG", [], None, monthly_amount=100.0, boost_mult=2.0, trigger="fear")
    assert res["months"] == 3
    assert res["boost_months"] == 1
    assert res["flat"]["total_invested"] == 300.0
    assert res["boosted"]["total_invested"] == 400.0
    assert res["equal_budget_flat"]["total_invested"] == 400.0
    assert res["boosted"]["avg_cost"] < res["flat"]["avg_cost"]
    assert res["boosted"]["return_pct"] > res["flat"]["return_pct"]
    assert res["alpha_profit_vs_equal"] > 0

    # 2. Live API check across US (KRW) and KR (KOSPI)
    client = TestClient(app)
    r_us = client.get("/api/dca/simulate?symbol=NDX&range=5Y&monthly_amount=100&boost_mult=2&trigger=either&currency=KRW")
    assert r_us.status_code == 200
    d_us = r_us.json()
    assert d_us["currency_mode"] == "KRW"
    assert d_us["months"] >= 50
    assert d_us["boost_months"] >= 1
    assert len(d_us["dates"]) == d_us["months"]
    assert len(d_us["flat"]["curve_return_pct"]) == d_us["months"]
    assert len(d_us["boosted"]["curve_return_pct"]) == d_us["months"]

    r_kr = client.get("/api/dca/simulate?symbol=KOSPI&range=5Y&monthly_amount=100&boost_mult=2&trigger=fear")
    assert r_kr.status_code == 200
    d_kr = r_kr.json()
    assert d_kr["symbol"] == "KOSPI"
    assert d_kr["months"] >= 50
    assert client.get("/api/dca/simulate?symbol=NOPE").status_code == 404

