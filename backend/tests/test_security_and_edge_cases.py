"""Regression tests for v1.20 /interrogate + polish security, correctness, and edge-case fixes."""

from __future__ import annotations

import math
from datetime import date, timedelta

from fastapi.testclient import TestClient

from backend.app.db import get_connection, init_db, utc_now_iso
from backend.app.main import app
from backend.app.providers import ValuationRow
from backend.app.providers.stocks import (
    INFLIGHT_LOCK_STRIPES,
    _INFLIGHT_LOCKS,
    _get_inflight_lock,
    _parse_float,
    clear_stock_caches,
    normalize_ticker,
)
from backend.app.routers import admin as admin_router
from backend.app.services.dca import run_dca_simulation
from backend.app.services.sync import _upsert_daily_valuations


def test_inflight_locks_bounded_striped_pool():
    seen = {id(_get_inflight_lock(f"FAKE{i}")) for i in range(500)}
    assert len(seen) <= INFLIGHT_LOCK_STRIPES
    assert len(_INFLIGHT_LOCKS) == INFLIGHT_LOCK_STRIPES


def test_ticker_regex_and_parse_float_edge_cases():
    assert normalize_ticker("nvda") == "NVDA"
    assert normalize_ticker("BRK.B") == "BRK.B"
    assert normalize_ticker("BRK-B") == "BRK-B"
    assert normalize_ticker("005930.KS") == "005930"
    assert normalize_ticker("^GSPC") == "^GSPC"
    for bad in ("..", "---", "^^^", ".A", "A.", "-NVDA", ""):
        try:
            normalize_ticker(bad)
            assert False, f"Expected ValueError for {bad!r}"
        except ValueError:
            pass

    assert _parse_float(True) is None
    assert _parse_float(False) is None
    assert math.isclose(_parse_float("1.5e-3"), 0.0015)
    assert math.isclose(_parse_float("1,234.56"), 1234.56)
    assert _parse_float("NaN") is None


def test_security_headers_and_admin_no_store(monkeypatch, tmp_path):
    db_file = tmp_path / "sec.db"
    init_db(db_file)
    monkeypatch.setattr("backend.app.db.DB_PATH", db_file)
    monkeypatch.setattr("backend.app.routers.admin.DB_PATH", db_file)
    monkeypatch.setattr("backend.app.routers.overview.get_connection", lambda: get_connection(db_file))

    client = TestClient(app)
    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    assert r_health.headers.get("x-content-type-options") == "nosniff"
    assert r_health.headers.get("x-frame-options") == "DENY"
    assert r_health.headers.get("referrer-policy") == "strict-origin-when-cross-origin"

    r_admin = client.get("/admin")
    assert r_admin.status_code == 401
    assert r_admin.headers.get("cache-control") == "no-store"
    assert r_admin.headers.get("referrer-policy") == "no-referrer"


def test_header_token_brute_force_rate_limited(monkeypatch, tmp_path):
    db_file = tmp_path / "rate.db"
    init_db(db_file)
    monkeypatch.setattr("backend.app.db.DB_PATH", db_file)
    monkeypatch.setattr("backend.app.routers.admin.DB_PATH", db_file)
    monkeypatch.setenv("VALUETEMP_ADMIN_TOKEN", "valid-super-secret-token-123456")
    with admin_router._FAILED_LOGINS_LOCK:
        admin_router._FAILED_LOGINS.clear()

    client = TestClient(app)
    statuses = []
    for i in range(8):
        r = client.get("/api/admin/status", headers={"Authorization": f"Bearer wrong-{i}"})
        statuses.append(r.status_code)
    assert statuses[:6] == [401] * 6
    assert 429 in statuses[6:]
    with admin_router._FAILED_LOGINS_LOCK:
        admin_router._FAILED_LOGINS.clear()


def test_overview_redacts_sync_error_in_public_cloud_mode(monkeypatch, tmp_path):
    db_file = tmp_path / "redact.db"
    init_db(db_file)
    conn = get_connection(db_file)
    try:
        conn.execute(
            """
            INSERT INTO sync_runs (job_name, market, trigger_source, started_at, finished_at, status, rows_upserted, error_message)
            VALUES ('sync', 'all', 'cli', ?, ?, 'partial_success', 5, 'INTERNAL_SECRET_TRACEBACK')
            """,
            (utc_now_iso(), utc_now_iso()),
        )
    finally:
        conn.close()

    monkeypatch.setattr("backend.app.routers.overview.get_connection", lambda: get_connection(db_file))
    monkeypatch.setenv("K_SERVICE", "valuetemp")
    client = TestClient(app)
    r = client.get("/api/overview")
    assert r.status_code == 200
    err = r.json()["last_syncs"]["all"]["error_message"]
    assert "INTERNAL_SECRET_TRACEBACK" not in err
    assert "/admin" in err


def test_krx_official_not_overwritten_by_naver_fallback(tmp_path):
    db_file = tmp_path / "krx.db"
    init_db(db_file)
    conn = get_connection(db_file)
    try:
        _upsert_daily_valuations(
            conn,
            [
                ValuationRow(
                    symbol="KOSPI",
                    trade_date="2026-12-10",
                    per_ttm=11.2,
                    pbr=0.95,
                    per_forward=None,
                    source="krx_official",
                )
            ],
        )
        _upsert_daily_valuations(
            conn,
            [
                ValuationRow(
                    symbol="KOSPI",
                    trade_date="2026-12-10",
                    per_ttm=14.8,
                    pbr=1.12,
                    per_forward=8.7,
                    source="naver_consensus",
                )
            ],
        )
        row = conn.execute(
            "SELECT per_ttm, pbr, per_forward, source FROM daily_valuations WHERE symbol='KOSPI' AND trade_date='2026-12-10'"
        ).fetchone()
        assert row["per_ttm"] == 11.2
        assert row["pbr"] == 0.95
        assert row["per_forward"] == 8.7
        assert row["source"] == "krx_official"
    finally:
        conn.close()


def test_stocks_krw_does_not_corrupt_price_on_fx_lag(monkeypatch, tmp_path):
    db_file = tmp_path / "stocks_fx.db"
    init_db(db_file)
    conn = get_connection(db_file)
    try:
        # FX stops 25 days before the latest stock date (> max_carry_days=14)
        now = utc_now_iso()
        conn.execute(
            "INSERT INTO macro_series (indicator_key, trade_date, value, source, updated_at) VALUES ('USDKRW', '2026-11-01', 1400.0, 'test', ?)",
            (now,),
        )
    finally:
        conn.close()

    clear_stock_caches()
    fake_raw = {
        "ticker": "NVDA",
        "name": "NVIDIA Corp.",
        "market": "US",
        "exchange": "NASDAQ",
        "currency": "USD",
        "sector": "Tech",
        "benchmark_symbol": "NDX",
        "sentiment_key": "CNN_FG",
        "source_label": "test",
        "price": 150.0,
        "change_1d_pct": 1.0,
        "market_cap_text": "$3.5T",
        "per_ttm": 40.0,
        "per_forward": 30.0,
        "pbr": 25.0,
        "target_price": 180.0,
        "analyst_count": 40,
        "dividend_yield_pct": 0.03,
        "history": [
            {"date": "2026-11-02", "close": 140.0},
            {"date": "2026-12-10", "close": 150.0},
        ],
        "annual": [],
    }
    monkeypatch.setattr("backend.app.routers.stocks.fetch_stock_raw", lambda _t: (fake_raw, True, 5))
    monkeypatch.setattr("backend.app.routers.stocks.get_connection", lambda: get_connection(db_file))

    client = TestClient(app)
    r = client.get("/api/stocks/NVDA?range=1Y&currency=KRW")
    assert r.status_code == 200
    prices = r.json()["prices"]
    # Neither point should fall back to raw USD (~150) when converted to KRW (~210,000)
    assert all(p is not None and p > 100000 for p in prices)


def test_dca_trailing_none_effective_price_does_not_crash():
    pts = [
        {"date": "2026-01-02", "native_price": 100.0, "effective_price": 140000.0, "fx": 1400.0, "sentiment": 50.0},
        {"date": "2026-02-02", "native_price": 110.0, "effective_price": 154000.0, "fx": 1400.0, "sentiment": 45.0},
        {"date": "2026-03-02", "native_price": 115.0, "effective_price": None, "fx": None, "sentiment": 40.0},
    ]
    res = run_dca_simulation(
        daily_points=pts,
        sentiment_key="CNN_FG",
        eps_anchors=[],
        ref_per_mult=None,
        monthly_amount=100.0,
    )
    assert res["months"] == 2
    assert res["final_price"] == 154000.0
    assert res["end_date"] == "2026-02-02"
