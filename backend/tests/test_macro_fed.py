"""Unit and API tests for Macro & Fed Briefing (KST DST conversion, SQLite read-only API, smart alert, Gemini cache)."""

from __future__ import annotations

from datetime import date, timedelta

from fastapi.testclient import TestClient

from backend.app.db import get_connection, init_db
from backend.app.main import app
from backend.app.providers.macro_fed import format_kst_release, is_us_dst
from backend.app.routers.macro_fed import compute_yoy_mom_stats, get_macro_smart_alert
from backend.app.services.sync.upserts import (
    _upsert_econ_calendar,
    _upsert_econ_series,
    _upsert_fed_communications,
)


def test_kst_release_conversion_and_dst():
    assert is_us_dst(date(2026, 7, 15)) is True
    assert is_us_dst(date(2026, 12, 16)) is False

    # Winter standard time: FOMC shifts to next day 04:00 KST, CPI stays same day 22:30 KST
    fomc_d, fomc_lbl = format_kst_release("FOMC", "2027-01-27")
    assert fomc_d == "2027-01-28"
    assert "새벽 04:00 KST" in fomc_lbl

    cpi_d, cpi_lbl = format_kst_release("CPI", "2027-01-13")
    assert cpi_d == "2027-01-13"
    assert "밤 22:30 KST" in cpi_lbl

    # Summer DST: FOMC shifts to next day 03:00 KST, CPI stays same day 21:30 KST
    fomc_s, fomc_slbl = format_kst_release("FOMC", "2027-06-16")
    assert fomc_s == "2027-06-17"
    assert "새벽 03:00 KST" in fomc_slbl

    cpi_s, cpi_slbl = format_kst_release("CPI", "2027-07-14")
    assert cpi_s == "2027-07-14"
    assert "밤 21:30 KST" in cpi_slbl


def test_compute_yoy_mom_and_macro_fed_sqlite_api(tmp_path, monkeypatch):
    # Pure YoY/MoM math check
    rows = [
        ("2025-10-01", 100.0),
        ("2025-11-01", 100.0),
        ("2026-08-01", 102.0),
        ("2026-09-01", 102.5),
        ("2026-10-01", 103.0),
        ("2026-11-01", 103.5),
    ]
    st = compute_yoy_mom_stats(rows)
    assert st["latest_yoy"] == 3.5
    assert st["prev_yoy"] == 3.0
    assert st["latest_mom"] == round(((103.5 / 103.0) - 1.0) * 100.0, 2)

    # Isolated temp SQLite DB
    db_file = tmp_path / "test_mf.db"
    init_db(db_file)
    monkeypatch.setattr("backend.app.routers.macro_fed.get_connection", lambda: get_connection(db_file))
    monkeypatch.setattr("backend.app.routers.overview.get_connection", lambda: get_connection(db_file))

    conn = get_connection(db_file)
    try:
        _upsert_econ_series(
            conn,
            [
                ("CPIAUCSL", "2025-11-01", 320.0, "fred:CPIAUCSL"),
                ("CPIAUCSL", "2026-11-01", 332.0, "fred:CPIAUCSL"),
                ("PCEPILFE", "2025-11-01", 125.0, "fred:PCEPILFE"),
                ("PCEPILFE", "2026-11-01", 129.0, "fred:PCEPILFE"),
                ("CPIENGSL", "2025-11-01", 280.0, "fred:CPIENGSL"),
                ("CPIENGSL", "2026-11-01", 319.2, "fred:CPIENGSL"),
                ("UNRATE", "2026-10-01", 4.1, "fred:UNRATE"),
                ("UNRATE", "2026-11-01", 4.0, "fred:UNRATE"),
            ],
        )
        soon = date.today() + timedelta(days=3)
        kst_d, kst_lbl = format_kst_release("PCE", soon.isoformat())
        _upsert_econ_calendar(
            conn,
            [
                {
                    "event_key": f"PCE:{soon.isoformat()}",
                    "category": "PCE",
                    "region": "US",
                    "us_date": soon.isoformat(),
                    "kst_date": kst_d,
                    "kst_label": kst_lbl,
                    "title_ko": "연준 물가 PCE",
                    "note": "근원 PCE 물가",
                    "has_sep": 0,
                    "source_url": "https://www.bea.gov/news/schedule",
                }
            ],
        )
        _upsert_fed_communications(
            conn,
            [
                {
                    "guid": "https://www.federalreserve.gov/test-fomc",
                    "kind": "fomc",
                    "published_at": date.today().isoformat(),
                    "speaker_en": "FOMC",
                    "speaker_ko": "FOMC 위원회",
                    "role_ko": "공식 통화정책 발표",
                    "stance": "official",
                    "stance_ko": "공식 발표",
                    "title_en": "Federal Reserve issues FOMC statement",
                    "title_ko": "FOMC 기준금리 동결",
                    "summary_ko": "기준금리를 동결했습니다.",
                    "stock_positive_ko": "경기 확장세가 유지됩니다.",
                    "stock_negative_ko": "물가가 아직 높습니다.",
                    "tone": "hawkish",
                    "is_policy_relevant": 1,
                    "diff_from_prev": ["금리 문구가 완화되었습니다."],
                    "url": "https://www.federalreserve.gov/test-fomc",
                    "model_used": "gemini-4-hydrogen",
                }
            ],
        )

        alert = get_macro_smart_alert(conn, today_kst=date.today())
        assert alert is not None
        assert alert["category"] == "PCE"
        assert alert["label"] == "PCE D-3"
    finally:
        conn.close()

    client = TestClient(app)
    resp = client.get("/api/macro-fed")
    assert resp.status_code == 200
    body = resp.json()
    assert body["has_data"] is True
    assert body["gemini_model"] == "gemini-4-hydrogen"
    assert body["macro"]["cpi"]["latest_yoy"] == 3.75
    assert body["macro"]["core_pce"]["latest_yoy"] == 3.2
    assert len(body["fed_feed"]) == 1
    assert body["fed_feed"][0]["diff_from_prev"] == ["금리 문구가 완화되었습니다."]
    assert body["fed_feed"][0]["stock_positive_ko"] == "경기 확장세가 유지됩니다."
    assert len(body["calendar"]) == 1
    assert body["smart_alert"]["label"] == "PCE D-3"
