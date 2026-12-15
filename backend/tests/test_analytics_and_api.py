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
from backend.app.services.sync_service import (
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


def test_coalesce_upsert_preserves_existing_pbr_and_finalize_is_idempotent(tmp_path):
    db_file = tmp_path / "test.db"
    init_db(db_file)
    conn = get_connection(db_file)
    try:
        _upsert_daily_valuations(
            conn,
            [ValuationRow("SPX", "2025-12-31", per_ttm=26.5, pbr=4.9, source="yfinance_funds_data")],
        )
        # Subsequent run where PBR is missing must NOT wipe existing 4.9
        _upsert_daily_valuations(
            conn,
            [ValuationRow("SPX", "2025-12-31", per_ttm=26.8, pbr=None, source="stockanalysis")],
        )
        row = conn.execute(
            "SELECT per_ttm, pbr FROM daily_valuations WHERE symbol = 'SPX' AND trade_date = '2025-12-31'"
        ).fetchone()
        assert row["per_ttm"] == pytest.approx(26.8)
        assert row["pbr"] == pytest.approx(4.9)

        first = finalize_completed_years(conn, current_year=2026)
        second = finalize_completed_years(conn, current_year=2026)
        assert first == 1
        assert second == 0
    finally:
        conn.close()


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


def test_sync_lock_blocks_overlapping_scopes_and_finalize_requires_december_ttm(tmp_path):
    with acquire_sync_lock("all"):
        with pytest.raises(SyncLockedError):
            with acquire_sync_lock("us"):
                pass

    db_file = tmp_path / "strict.db"
    init_db(db_file)
    conn = get_connection(db_file)
    try:
        # Mid-year row and forward-only row must NOT be promoted to annual_valuations
        _upsert_daily_valuations(
            conn,
            [
                ValuationRow("KOSPI", "2025-02-03", per_ttm=14.0, pbr=0.95, source="krx_official"),
                ValuationRow("KOSDAQ", "2025-12-30", per_ttm=None, pbr=None, per_forward=20.0, source="naver_consensus"),
            ],
        )
        assert finalize_completed_years(conn, current_year=2026) == 0

        # Updating per_forward_meta with per_forward_alt=None must clear stale per_forward_alt
        _upsert_daily_valuations(
            conn,
            [
                ValuationRow(
                    "KOSPI",
                    "2025-12-30",
                    per_ttm=15.0,
                    pbr=1.0,
                    per_forward=4.5,
                    per_forward_alt=3.7,
                    per_forward_meta='{"semi_per":3.7}',
                    source="krx_official",
                )
            ],
        )
        _upsert_daily_valuations(
            conn,
            [
                ValuationRow(
                    "KOSPI",
                    "2025-12-30",
                    per_ttm=None,
                    pbr=None,
                    per_forward=8.0,
                    per_forward_alt=None,
                    per_forward_meta='{"semi_per":null}',
                    source="naver_consensus",
                )
            ],
        )
        row = conn.execute(
            "SELECT per_forward, per_forward_alt FROM daily_valuations WHERE symbol='KOSPI' AND trade_date='2025-12-30'"
        ).fetchone()
        assert row["per_forward"] == pytest.approx(8.0)
        assert row["per_forward_alt"] is None
        assert finalize_completed_years(conn, current_year=2026) == 1
    finally:
        conn.close()


def test_annual_yield_gap_single_rounding_and_null_pct_gaps():
    yg_single = compute_yield_gap(23.0, 4.344)
    yg_ann = compute_annual_yield_gaps([], {}, 23.0, 4.344)
    assert yg_single["yield_gap_pct"] == yg_ann["stats"]["live"]
    assert yg_ann["stats"]["gap_median_5y_pct"] is None
    assert yg_ann["stats"]["gap_ewma_10y_pct"] is None


def test_api_security_and_validation():
    from fastapi.testclient import TestClient
    from backend.app.main import app

    client = TestClient(app)
    # Path traversal blocked
    assert client.get("/..%2f..%2fDESIGN.md").status_code == 404
    assert client.get("/..%2f..%2fdata%2fmarket_tracker.db").status_code == 404
    assert client.get("/api").status_code == 404
    # Invalid calendar date / reversed range / invalid window / unknown compare symbol
    assert client.get("/api/indices/SPX/overlay?start=2025-99-99").status_code == 422
    assert client.get("/api/indices/SPX/overlay?start=2025-12-31&end=2024-01-01").status_code == 422
    assert client.get("/api/indices/SPX/overlay?overlay=SENTIMENT&range=1Y").status_code == 200
    assert client.get("/api/compare?symbols=SPX,FAKE&range=1Y").status_code == 400
    assert client.get("/api/matrix?window=7").status_code == 422
    # Multi-index compare works cleanly with common overlap Base=100 anchor
    r_cmp = client.get("/api/compare?symbols=SPX,NDX,KOSPI&range=5Y&overlay=sentiment")
    assert r_cmp.status_code == 200
    body = r_cmp.json()
    assert len(body["series"]) == 3
    assert body["series"][0]["values"][0] == pytest.approx(100.0)
    r_all = client.get("/api/compare?symbols=SPX,SCHD&range=ALL&overlay=FEDFUNDS")
    assert r_all.status_code == 200
    all_body = r_all.json()
    assert all_body["series"][0]["values"][0] == pytest.approx(100.0)
    assert all_body["series"][1]["values"][0] == pytest.approx(100.0)


def test_compute_eps_anchors_and_overlay_api():
    annual = [
        {"year": 2024, "as_of_date": "2024-12-31", "close_price": 20000.0, "per_ttm": 25.0},
        {"year": 2025, "as_of_date": "2025-12-31", "close_price": 25000.0, "per_ttm": 25.0},
        {"year": 2023, "as_of_date": "2023-12-29", "close_price": None, "per_ttm": 20.0},  # skipped
    ]
    anchors = compute_eps_anchors(
        annual,
        latest_price_date="2026-12-11",
        latest_close=26000.0,
        live_per=20.0,
    )
    assert len(anchors) == 3
    assert anchors[0] == {"date": "2024-12-31", "year": 2024, "implied_eps": 800.0, "close": 20000.0, "per_ttm": 25.0}
    assert anchors[1] == {"date": "2025-12-31", "year": 2025, "implied_eps": 1000.0, "close": 25000.0, "per_ttm": 25.0}
    assert anchors[2] == {"date": "2026-12-11", "year": 2026, "implied_eps": 1300.0, "close": 26000.0, "per_ttm": 20.0, "is_live": True}

    from fastapi.testclient import TestClient
    from backend.app.main import app

    client = TestClient(app)
    r_ndx = client.get("/api/indices/NDX/overlay?range=5Y")
    assert r_ndx.status_code == 200
    ndx_anchors = r_ndx.json()["eps_anchors"]
    assert len(ndx_anchors) >= 10
    assert ndx_anchors[-1]["is_live"] is True
    assert ndx_anchors[-1]["implied_eps"] > 0

    r_kr = client.get("/api/indices/KOSPI/overlay?range=5Y")
    assert r_kr.status_code == 200
    kr_body = r_kr.json()
    kr_anchors = kr_body["eps_anchors"]
    assert len(kr_anchors) >= 10
    assert kr_anchors[-1]["is_live"] is True
    kr_bps = kr_body["bps_anchors"]
    assert len(kr_bps) >= 10
    assert kr_bps[-1]["is_live"] is True
    assert kr_bps[-1]["implied_bps"] > 0

    bps_unit = compute_bps_anchors(
        [{"year": 2025, "as_of_date": "2025-12-30", "close_price": 4200.0, "pbr": 1.05}],
        latest_price_date="2026-12-11",
        latest_close=5040.0,
        live_pbr=1.26,
    )
    assert len(bps_unit) == 2
    assert bps_unit[0]["implied_bps"] == 4000.0
    assert bps_unit[1]["implied_bps"] == 4000.0

    r_ov = client.get("/api/overview")
    assert r_ov.status_code == 200
    kospi_ov = next(i for i in r_ov.json()["indices"] if i["symbol"] == "KOSPI")
    assert kospi_ov["per_forward_ex_semi"] is not None
    assert kospi_ov["per_forward_ex_semi"] > kospi_ov["per_forward"]


def test_admin_magic_link_auth_schedules_and_health_check():
    from fastapi.testclient import TestClient
    from backend.app.main import app
    from backend.app.services.cloud_ops import build_cron_expr, get_or_create_admin_token

    assert build_cron_expr([2, 3, 4, 5, 6], "07:40") == "40 7 * * 2-6"
    assert build_cron_expr([1, 2, 3, 4, 5], "16:15") == "15 16 * * 1-5"

    client = TestClient(app)
    # Unauthenticated access must be blocked (including direct admin.html bypass attempt)
    assert client.get("/admin").status_code == 401
    assert client.get("/admin.html").status_code == 404
    assert client.get("/api/admin/status").status_code == 401
    assert client.get("/api/admin/health-check").status_code == 401
    assert client.get("/admin/enter?token=wrong_token").status_code == 401

    # Valid magic link sets HttpOnly cookie and redirects cleanly to /admin
    tok = get_or_create_admin_token()
    r_enter = client.get(f"/admin/enter?token={tok}", follow_redirects=False)
    assert r_enter.status_code == 303
    assert r_enter.headers["location"] == "/admin"
    assert "vt_admin_session=" in r_enter.headers.get("set-cookie", "")

    # Authenticated session accesses /admin, status, health-check, runs, and schedule update
    assert client.get("/admin").status_code == 200
    r_st = client.get("/api/admin/status")
    assert r_st.status_code == 200
    st = r_st.json()
    assert st["schedule_mode"] in ("once", "twice")
    assert len(st["schedules"]) >= 4

    r_hc = client.get("/api/admin/health-check")
    assert r_hc.status_code == 200
    hc = r_hc.json()
    assert len(hc["checks"]) == 5
    assert hc["checks"][0]["key"] == "sqlite_integrity"
    assert hc["checks"][0]["status"] == "ok"

    r_runs = client.get("/api/admin/runs?limit=5")
    assert r_runs.status_code == 200
    assert len(r_runs.json()["runs"]) >= 1
    assert len(r_runs.json()["runs"][0]["logs"]) >= 1

    # Bearer token and X-Admin-Token header both work for Cloud Scheduler (OIDC + X-Admin-Token)
    fresh_client = TestClient(app)
    assert fresh_client.get("/api/admin/status", headers={"Authorization": f"Bearer {tok}"}).status_code == 200
    assert fresh_client.get("/api/admin/status", headers={"X-Admin-Token": tok}).status_code == 200

    # Logout clears cookie
    assert client.post("/api/admin/logout").status_code == 200
    assert client.get("/api/admin/status").status_code == 401


def test_sectors_api_and_benchmarks():
    from fastapi.testclient import TestClient
    from backend.app.main import app

    client = TestClient(app)

    # Tier 1: Official 11 GICS Select Sector SPDRs
    r_gics = client.get("/api/sectors?tier=gics&metric=forward_per&window=10y")
    assert r_gics.status_code == 200
    gics = r_gics.json()
    assert gics["summary"]["total"] == 11
    assert len(gics["sectors"]) == 11
    assert gics["tier"] == "gics"
    assert gics["spy_ret_3m_pct"] is not None
    tickers = {s["ticker"] for s in gics["sectors"]}
    assert tickers == {"XLK", "XLF", "XLV", "XLE", "XLI", "XLU", "XLY", "XLC", "XLP", "XLRE", "XLB"}
    # Every GICS ETF should have real live valuation, benchmark, AUM, dividend, sparkline, and macro_fit
    assert gics["macro_regime"]["signals"]
    assert gics["spy_ret_1m_pct"] is not None
    assert gics["spy_ret_ytd_pct"] is not None
    for s in gics["sectors"]:
        assert s["per_forward"] is not None and s["per_forward"] > 0
        assert s["pbr"] is not None and s["pbr"] > 0
        assert s["aum_b"] is not None and s["aum_b"] > 5.0
        assert s["gap_pct"] is not None
        assert s["macro_fit"] in ("tailwind", "headwind", "neutral")
        assert s["sparkline"] is not None and len(s["sparkline"]["dates"]) >= 20
        assert s["rs_1m_vs_spy_pct"] is not None
        assert s["rs_ytd_vs_spy_pct"] is not None
    xlre = next(s for s in gics["sectors"] if s["ticker"] == "XLRE")
    assert xlre["dividend_yield_pct"] is not None and xlre["dividend_yield_pct"] > 1.0
    # Sorted cheapest-first by gap_pct
    gaps = [s["gap_pct"] for s in gics["sectors"]]
    assert gaps == sorted(gaps)
    assert gics["summary"]["cheapest"]["ticker"] == gics["sectors"][0]["ticker"]
    assert gics["summary"]["priciest"]["ticker"] == gics["sectors"][-1]["ticker"]

    # Tier 2: 8 largest-AUM Major Sub-Industry Themes
    r_theme = client.get("/api/sectors?tier=theme&metric=forward_per&window=5y")
    assert r_theme.status_code == 200
    theme = r_theme.json()
    assert theme["summary"]["total"] == 8
    assert len(theme["sectors"]) == 8
    theme_tickers = {s["ticker"] for s in theme["sectors"]}
    assert theme_tickers == {"SMH", "CIBR", "IGV", "ITA", "IBB", "AIQ", "KRE", "ITB"}
    smh = next(s for s in theme["sectors"] if s["ticker"] == "SMH")
    assert smh["aum_b"] > 40.0

    # Style filter + PBR metric
    r_def = client.get("/api/sectors?tier=all&style=defensive&metric=pbr&window=10y")
    assert r_def.status_code == 200
    def_body = r_def.json()
    assert def_body["summary"]["total"] >= 3
    assert all(s["style"] == "defensive" for s in def_body["sectors"])
    assert all(s["active_value"] == s["pbr"] for s in def_body["sectors"])

    # Validation rejects unknown parameters
    assert client.get("/api/sectors?tier=invalid").status_code == 422
    assert client.get("/api/sectors?metric=ev_ebitda").status_code == 422


def test_multi_macro_overlay_and_kosdaq_forward_normalization():
    from fastapi.testclient import TestClient
    from backend.app.main import app

    client = TestClient(app)
    # Mixed-unit multi-macro overlay (WTI + USDKRW)
    r_mix = client.get("/api/indices/NDX/overlay?overlay=WTI,USDKRW&range=3Y")
    assert r_mix.status_code == 200
    mix = r_mix.json()
    assert len(mix["overlays"]) == 2
    assert [o["key"] for o in mix["overlays"]] == ["WTI", "USDKRW"]
    assert mix["overlays_same_unit"] is False
    assert all(o["has_data"] for o in mix["overlays"])

    # Same-unit multi-macro overlay (US10Y + FEDFUNDS both in %)
    r_same = client.get("/api/indices/NDX/overlay?overlay=US10Y,FEDFUNDS&range=3Y")
    assert r_same.status_code == 200
    same = r_same.json()
    assert len(same["overlays"]) == 2
    assert same["overlays_same_unit"] is True

    # Mixed macro + sentiment overlay (WTI + US10Y + CNN_FG + VKOSPI simultaneously)
    r_ms = client.get("/api/indices/NDX/overlay?overlay=WTI,US10Y,CNN_FG,VKOSPI&range=3Y")
    assert r_ms.status_code == 200
    ms = r_ms.json()
    assert [o["key"] for o in ms["overlays"]] == ["WTI", "US10Y", "CNN_FG", "VKOSPI"]
    assert ms["overlays_same_unit"] is False
    assert all(o["has_data"] for o in ms["overlays"])

    # Short ranges 3M & 6M work cleanly on both overlay and compare endpoints
    r_3m = client.get("/api/indices/NDX/overlay?range=3M")
    r_6m = client.get("/api/indices/NDX/overlay?range=6M")
    r_cmp_3m = client.get("/api/compare?symbols=NDX,SPX&range=3M&overlay=WTI")
    assert r_3m.status_code == 200 and r_6m.status_code == 200 and r_cmp_3m.status_code == 200
    assert 40 <= len(r_3m.json()["dates"]) < len(r_6m.json()["dates"]) <= 150

    # Multi-index + multi-macro compare
    r_cmp = client.get("/api/compare?symbols=NDX,KOSPI&overlay=WTI,US10Y&range=3Y")
    assert r_cmp.status_code == 200
    cmp_body = r_cmp.json()
    assert len(cmp_body["series"]) == 2
    assert len(cmp_body["overlays"]) == 2
    assert cmp_body["overlays_same_unit"] is False

    # KOSPI live TTM PER uses balanced Naver non-semi TTM (~12.5x) instead of stale 2025-frozen 16.1x
    r_ov = client.get("/api/overview")
    assert r_ov.status_code == 200
    kp = next(i for i in r_ov.json()["indices"] if i["symbol"] == "KOSPI")
    assert kp["valuation_source"] == "naver_ex_semi_ttm"
    assert kp["per"]["live"] is not None and 9.0 < kp["per"]["live"] < 15.0

    # KOSDAQ forward PER uses expanded top-60 profitable-only basis & live TTM PER uses Naver top-60
    kd = next(i for i in r_ov.json()["indices"] if i["symbol"] == "KOSDAQ")
    assert kd["valuation_source"] == "naver_top60_ttm"
    assert kd["per_forward"] is not None and 12.0 < kd["per_forward"] < 23.5
    assert kd["per_forward_meta"]["profitable_only"] is True
    assert kd["per_forward_meta"]["top_cap_count"] >= 20


def test_v19_changelog_retained_pbr_and_same_source_us_ttm():
    from fastapi.testclient import TestClient
    from backend.app.main import app
    from backend.app.services.sync_service import _compute_kr_retained_pbr

    # 1. KR elapsed-year retained-earnings BPS growth lowers stale-BPS PBR accurately
    pbr_kospi = _compute_kr_retained_pbr(
        symbol="KOSPI",
        latest_close=5064.32,
        latest_date="2026-12-11",
        anchor_close=4214.17,
        anchor_pbr=1.05,
        anchor_per=13.4,
        anchor_date="2025-12-30",
        live_per_ttm=12.52,
    )
    assert pbr_kospi is not None
    assert 1.10 <= pbr_kospi <= 1.22  # lower than naive 1.26x

    pbr_kosdaq = _compute_kr_retained_pbr(
        symbol="KOSDAQ",
        latest_close=707.88,
        latest_date="2026-12-11",
        anchor_close=925.47,
        anchor_pbr=1.85,
        anchor_per=31.2,
        anchor_date="2025-12-30",
        live_per_ttm=21.93,
    )
    assert pbr_kosdaq is not None
    assert 1.30 <= pbr_kosdaq <= 1.40  # lower than naive 1.42x

    # 2. /api/changelog returns structured v1.9+ release history from changes.md
    client = TestClient(app)
    r_ch = client.get("/api/changelog")
    assert r_ch.status_code == 200
    ch = r_ch.json()
    assert ch["count"] >= 6
    assert ch["entries"][0]["version"].startswith("v1.")
    assert len(ch["entries"][0]["items"]) >= 1

    # 3. Live overview verifies sane US ETF TTM, KOSPI 3-cohort TTM/Forward metadata, and retained-BPS KR PBR
    r_ov = client.get("/api/overview")
    assert r_ov.status_code == 200
    by_sym = {i["symbol"]: i for i in r_ov.json()["indices"]}
    assert by_sym["SCHD"]["per"]["live"] is not None and 8.0 < by_sym["SCHD"]["per"]["live"] < 24.0
    assert by_sym["SPX"]["per"]["live"] is not None and 10.0 < by_sym["SPX"]["per"]["live"] < 30.0
    assert by_sym["KOSPI"]["pbr"]["live"] is not None and 0.5 < by_sym["KOSPI"]["pbr"]["live"] < 1.8
    kospi_meta = by_sym["KOSPI"]["per_forward_meta"]
    assert kospi_meta["semi_ttm_per"] is not None and kospi_meta["semi_ttm_per"] > 0
    assert kospi_meta["top_cap_ttm_per"] is not None and kospi_meta["top_cap_ttm_per"] > 0
    assert kospi_meta["ex_semi_ttm_per"] is not None and kospi_meta["ex_semi_ttm_per"] > 0
    assert by_sym["KOSDAQ"]["pbr"]["live"] is not None and 0.6 < by_sym["KOSDAQ"]["pbr"]["live"] < 2.2

    # 4. Zero-overlay mode (overlay=none) works on both single-index and multi-index compare endpoints
    r_none_single = client.get("/api/indices/SPX/overlay?range=1Y&overlay=none")
    assert r_none_single.status_code == 200
    ns = r_none_single.json()
    assert ns["overlays"] == []
    assert ns["overlay"] is None
    assert ns["overlay_has_data"] is False

    r_none_cmp = client.get("/api/compare?symbols=SPX,NDX&range=5Y&overlay=none")
    assert r_none_cmp.status_code == 200
    nc = r_none_cmp.json()
    assert len(nc["series"]) == 2
    assert nc["overlays"] == []
    assert nc["overlay_has_data"] is False
    for s in nc["series"]:
        assert "raw_values" in s and len(s["raw_values"]) == len(nc["dates"])
        assert any(v is not None and v > 0 for v in s["raw_values"])


def test_v192_interrogate_security_validation_and_math_fixes(monkeypatch):
    import math
    from fastapi.testclient import TestClient
    from backend.app.main import app
    from backend.app.routers.changelog import parse_changelog_markdown
    from backend.app.services.analytics import compute_forward_valuation, compute_metric_stats, compute_yield_gap
    from backend.app.services.sync_service import _compute_kr_retained_pbr

    client = TestClient(app)

    # 1. Resolved path check blocks /./admin.html and /%2e/admin.html
    assert client.get("/admin.html").status_code == 404
    assert client.get("/./admin.html").status_code == 404
    assert client.get("/%2e/admin.html").status_code == 404

    # 2. Pre-1970 dates return clean 422 instead of 500 OverflowError
    assert client.get("/api/indices/SPX/overlay?start=0001-01-01").status_code == 422
    assert client.get("/api/compare?symbols=SPX,NDX&start=0001-01-01").status_code == 422
    assert client.get("/api/macro/WTI?start=0001-01-01").status_code == 422

    # 3. Empty/comma-only overlay does not silently activate CNN_FG
    r_commas = client.get("/api/compare?symbols=SPX,NDX&range=1Y&overlay=,,,")
    assert r_commas.status_code == 200
    assert r_commas.json()["overlays"] == []

    # 4. Cloud mode blocks unauthenticated POST /api/sync with 401
    monkeypatch.setenv("VALUETEMP_GCS_BUCKET", "test-bucket")
    assert client.post("/api/sync?market=all").status_code == 401
    monkeypatch.delenv("VALUETEMP_GCS_BUCKET", raising=False)

    # 5. KOSPI /valuations exposes per_forward_ex_semi & analysis for Tab 2 ex_semi mode
    r_kp_val = client.get("/api/indices/KOSPI/valuations")
    assert r_kp_val.status_code == 200
    kp_val = r_kp_val.json()
    assert kp_val["per_forward_ex_semi"] is not None
    assert kp_val["per_forward_ex_semi_analysis"] is not None

    # 6. Single-rounding consistency in compute_forward_valuation
    per_stats = compute_metric_stats([20.0, 22.0, 24.0], live=23.0)
    yg_single = compute_yield_gap(23.0, 4.344)["yield_gap_pct"]
    yg_fwd = compute_forward_valuation(23.0, per_stats, us10y_pct=4.344)["yield_gap_pct"]
    assert yg_fwd == yg_single

    # 7. NaN live guard & zero-division guard in _compute_kr_retained_pbr
    nan_stats = compute_metric_stats([15.0, 20.0], live=math.nan)
    assert nan_stats["live"] is None
    assert _compute_kr_retained_pbr("KOSPI", 5000.0, "2026-12-11", 4000.0, 0.0, 12.0, "2025-12-30") is None
    assert _compute_kr_retained_pbr("KOSPI", 5000.0, "2026-12-11", 4000.0, 1.0, 0.0, "2025-12-30") is not None

    # 8. Changelog parser skips fenced code blocks and preserves mid-sentence bold
    md = "## v2.0 · 2026-12-15\n- **Alpha**: body\n- **Bold phrase** continues here\n```\n## Fake · 2099-01-01 · No\n```\n"
    parsed = parse_changelog_markdown(md)
    assert len(parsed) == 1
    assert parsed[0]["title"] == ""
    assert parsed[0]["items"][0] == {"lead": "Alpha", "body": "body"}
    assert parsed[0]["items"][1]["lead"] == ""

    # 9. /api/sectors reports window='10y' when metric='pbr' even if window='5y' passed
    r_sec_pbr = client.get("/api/sectors?tier=gics&metric=pbr&window=5y")
    assert r_sec_pbr.status_code == 200
    assert r_sec_pbr.json()["window"] == "10y"


def test_v112_point_snapshot_and_krw_conversion():
    from fastapi.testclient import TestClient
    from backend.app.main import app

    client = TestClient(app)

    # 1. /api/snapshot returns historical context at a target mark date
    r_snap = client.get("/api/snapshot?symbol=NDX&date=2024-04-10")
    assert r_snap.status_code == 200
    snap = r_snap.json()
    assert snap["symbol"] == "NDX"
    assert snap["close_price"] is not None and snap["close_price"] > 10000
    assert snap["sentiment_key"] == "CNN_FG"
    assert snap["sentiment_value"] is not None
    assert snap["us10y"] is not None and snap["usdkrw"] is not None and snap["wti"] is not None
    assert snap["implied_per"] is not None and snap["implied_per"] > 5
    assert client.get("/api/snapshot?symbol=NOPE&date=2024-04-10").status_code == 404
    assert client.get("/api/snapshot?symbol=NDX&date=1960-01-01").status_code == 422

    # 2. Single-index /overlay?currency=KRW converts USD index prices and anchors by USDKRW
    r_nat = client.get("/api/indices/NDX/overlay?range=5Y&overlay=none")
    r_krw = client.get("/api/indices/NDX/overlay?range=5Y&overlay=none&currency=KRW")
    assert r_nat.status_code == 200 and r_krw.status_code == 200
    d_nat = r_nat.json()
    d_krw = r_krw.json()
    assert d_krw["currency_mode"] == "KRW"
    assert d_krw["currency"] == "KRW"
    assert d_krw["fx_start"] is not None and d_krw["fx_end"] is not None
    assert d_krw["fx_latest"] is not None and d_krw["fx_latest"] > 900
    last_i = len(d_krw["dates"]) - 1
    assert abs(d_krw["prices"][last_i] - round(d_krw["native_prices"][last_i] * d_krw["fx_values"][last_i], 2)) < 0.05
    # KRW fair-value anchors scale cleanly by FX so ratio stays valuation-consistent
    assert d_krw["eps_anchors"][-1]["implied_eps"] > d_nat["eps_anchors"][-1]["implied_eps"] * 900

    # KR index stays native KRW even if currency=KRW is passed
    r_kp = client.get("/api/indices/KOSPI/overlay?range=1Y&overlay=none&currency=KRW")
    assert r_kp.status_code == 200
    assert r_kp.json()["currency_mode"] == "NATIVE"

    # 3. Multi-index /compare?currency=KRW converts only USD indices before Base=100 normalization
    r_cmp = client.get("/api/compare?symbols=NDX,KOSPI&range=5Y&overlay=none&currency=KRW")
    assert r_cmp.status_code == 200
    dc = r_cmp.json()
    assert dc["currency_mode"] == "KRW"
    by_s = {s["symbol"]: s for s in dc["series"]}
    assert by_s["NDX"]["krw_values"] is not None
    assert by_s["KOSPI"]["krw_values"] is None
    assert any(v is not None and v > 0 for v in by_s["NDX"]["raw_values"])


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
