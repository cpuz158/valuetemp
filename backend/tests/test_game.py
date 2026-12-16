"""Unit and API tests for the Blind Market Card Game (/game and /api/game/*)."""

from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.providers.game_pool import GAME_STOCK_POOL


def test_game_pool_integrity_and_endpoint():
    tickers = [s.ticker for s in GAME_STOCK_POOL]
    assert len(tickers) == len(set(tickers))
    assert len(GAME_STOCK_POOL) == 135
    client = TestClient(app)
    r = client.get("/api/game/pool")
    assert r.status_code == 200
    d = r.json()
    assert d["counts"] == {"ALL": 135, "NDX": 45, "SPX": 45, "KOSPI": 45}
    assert 100_000_000 in d["seed_choices_krw"]


def test_game_deal_endpoint_and_html_route(monkeypatch):
    # Deterministic synthetic 60-month series (2019-01 .. 2023-12) so aftermath >= 12M is guaranteed
    fake_series = []
    px = 100.0
    for yr in range(2019, 2024):
        for mo in range(1, 13):
            px = round(px * (0.85 if (yr == 2022 and mo == 6) else 1.03), 2)
            fake_series.append((f"{yr}-{mo:02d}-01", px))

    monkeypatch.setattr("backend.app.routers.game.fetch_monthly_closes", lambda _t: fake_series)

    client = TestClient(app)
    assert client.get("/game").status_code == 200

    r = client.get("/api/game/deal?pool=NDX&years=2&seed_krw=50000000&ticker=NVDA")
    assert r.status_code == 200
    body = r.json()
    assert body["pool"] == "NDX"
    assert body["years"] == 2
    assert body["total_turns"] == 24
    assert body["seed_krw"] == 50_000_000
    assert len(body["warmup_prices"]) == 12
    assert len(body["turns"]) == 24
    assert body["reveal"]["ticker"] == "NVDA"
    assert len(body["reveal"]["dates"]) == 24
    af = body["reveal"]["aftermath"]
    assert af["months"] >= 12
    assert len(af["dates"]) == af["months"]
    assert len(af["prices"]) == af["months"]
    assert af["latest_pct"] is not None
    assert len(af["milestones"]) >= 1
    assert body["turns"][0]["label"] == "1년차 1월"
    assert body["turns"][12]["label"] == "2년차 1월"

    # Invalid ticker, pool/ticker mismatch, trailing slash & invalid pool validation
    assert client.get("/game/").status_code == 200
    assert "블라인드 마켓 카드게임" in client.get("/game/").text
    assert r.headers.get("cache-control") == "no-store"
    assert client.get("/api/game/deal?pool=KOSPI&ticker=NVDA").status_code == 400
    assert client.get("/api/game/deal?ticker=UNKNOWN_TICKER").status_code == 404
    assert client.get("/api/game/deal?pool=BADPOOL").status_code == 422


def test_game_locf_staleness_and_clue_consistency():
    from backend.app.routers.game import _build_anonymous_clue, _lookup_locf

    assert _lookup_locf(["2024-01-01"], [10.0], "2024-12") is None
    assert _lookup_locf(["2023-01-01"], [10.0], "2024-12") is None
    assert _lookup_locf(["2024-02-20"], [25.0], "2024-02") == 25.0

    clue_13, shock_13 = _build_anonymous_clue(13.0, -5.0, "CNN_FG", 50.0, 2.0, 2.0, 70.0)
    assert shock_13 is True and "보통 장세" not in clue_13
    _, shock_wti = _build_anonymous_clue(13.0, -5.0, "CNN_FG", 50.0, 2.0, 2.0, 95.0)
    assert shock_wti is True


def test_game_crisis_scenarios(monkeypatch):
    # Synthetic 1999-01 .. 2026-11 series with deep drawdowns during 2000 dotcom, 2008 GFC, 2020 COVID, 2022 hike, 2025 tariff
    fake_series = []
    px = 100.0
    for yr in range(1999, 2027):
        for mo in range(1, 13):
            if yr == 2026 and mo == 12:
                break
            if (yr == 2000 and mo >= 4) or (yr == 2008 and mo <= 11) or (yr == 2022 and mo <= 9):
                px = max(10.0, round(px * 0.91, 4))
            elif yr == 2020 and mo in (2, 3):
                px = max(10.0, round(px * 0.84, 4))
            elif yr == 2025 and mo in (3, 4):
                px = max(10.0, round(px * 0.88, 4))
            else:
                px = round(px * 1.025, 4)
            fake_series.append((f"{yr}-{mo:02d}-01", px))

    monkeypatch.setattr("backend.app.routers.game.fetch_monthly_closes", lambda _t: fake_series)
    client = TestClient(app)

    for scen, lo_yr, hi_yr in (
        ("dotcom", "1999", "2001"),
        ("gfc2008", "2007", "2008"),
        ("covid2020", "2019", "2020"),
        ("hike2022", "2021", "2022"),
        ("tariff2025", "2024", "2025"),
    ):
        r = client.get(f"/api/game/deal?pool=NDX&years=2&scenario={scen}&ticker=MSFT")
        assert r.status_code == 200, f"scenario={scen} failed: {r.text}"
        d = r.json()
        assert d["scenario"] == scen
        assert lo_yr <= d["reveal"]["start_date"][:4] <= hi_yr
        assert d["reveal"]["era_ko"]

    r_bear = client.get("/api/game/deal?pool=NDX&years=2&scenario=bear&ticker=MSFT")
    assert r_bear.status_code == 200
    d_bear = r_bear.json()
    assert d_bear["reveal"]["round_mdd_pct"] <= -25.0 or (d_bear["turns"][-1]["price"] < d_bear["turns"][0]["price"])
    assert client.get("/api/game/deal?scenario=invalid_mode").status_code == 422
