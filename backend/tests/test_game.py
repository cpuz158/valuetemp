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
