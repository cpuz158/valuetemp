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
    assert len(hc["checks"]) == 6
    assert any(c["key"] == "macro_fed_briefing" for c in hc["checks"])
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

