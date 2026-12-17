"""Behavior tests for live quote boundary parsers, 30s cache, and /api/live endpoints."""

from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.providers import live_quotes as lq


def test_parse_naver_poll_indices_handles_scaling_and_falling_sign():
    payload = {
        "resultCode": "success",
        "result": {
            "time": 1797478539254,
            "areas": [
                {
                    "name": "SERVICE_INDEX",
                    "datas": [
                        {"cd": "KOSPI", "ms": "OPEN", "nv": 510849, "cv": 6880, "cr": 1.37, "rf": "2"},
                        {"cd": "KOSDAQ", "ms": "OPEN", "nv": 73653, "cv": 401, "cr": 0.55, "rf": "5"},
                    ],
                }
            ],
        },
    }
    quotes = lq.parse_naver_poll_indices(payload)
    assert set(quotes.keys()) == {"KOSPI", "KOSDAQ"}

    kp = quotes["KOSPI"]
    assert kp.price == 5108.49
    assert kp.change == 68.80
    assert kp.change_pct == 1.37
    assert kp.prev_close == 5039.69
    assert kp.session == "REGULAR"
    assert kp.is_live is True

    kq = quotes["KOSDAQ"]
    assert kq.price == 736.53
    assert kq.change == -4.01
    assert kq.change_pct == -0.55
    assert kq.prev_close == 740.54
    assert kq.is_live is True


def test_parse_naver_poll_stock_handles_falling_and_nxt_extended():
    falling_payload = {
        "result": {
            "time": 1797478539254,
            "areas": [
                {
                    "name": "SERVICE_ITEM",
                    "datas": [
                        {"cd": "005380", "ms": "OPEN", "nv": 261500, "sv": 266000, "cv": 4500, "cr": 1.69, "rf": "5"}
                    ],
                }
            ],
        }
    }
    q = lq.parse_naver_poll_stock(falling_payload, "005380")
    assert q is not None
    assert q.price == 261500.0
    assert q.change == -4500.0
    assert q.change_pct == -1.69
    assert q.prev_close == 266000.0
    assert q.session == "REGULAR"

    nxt_payload = {
        "result": {
            "time": 1797498539254,
            "areas": [
                {
                    "name": "SERVICE_ITEM",
                    "datas": [
                        {
                            "cd": "005930",
                            "ms": "CLOSE",
                            "nv": 174000,
                            "sv": 172000,
                            "cv": 2000,
                            "cr": 1.16,
                            "rf": "2",
                            "nxtOverMarketPriceInfo": {
                                "tradingSessionType": "AFTER_MARKET",
                                "overMarketStatus": "OPEN",
                                "overPrice": "175,500",
                                "compareToPreviousClosePrice": "3,500",
                                "fluctuationsRatio": "2.03",
                                "compareToPreviousPrice": {"code": "2"},
                                "localTradedAt": "2026-12-17T18:10:00+09:00",
                            },
                        }
                    ],
                }
            ],
        }
    }
    q_nxt = lq.parse_naver_poll_stock(nxt_payload, "005930")
    assert q_nxt is not None
    assert q_nxt.price == 175500.0
    assert q_nxt.regular_price == 174000.0
    assert q_nxt.session == "POST"
    assert q_nxt.is_live is True


def test_parse_naver_world_overnight_and_closed_preserve_exchange_date():
    overnight_payload = {
        "closePrice": "123.28",
        "compareToPreviousClosePrice": "4.06",
        "fluctuationsRatio": "3.41",
        "compareToPreviousPrice": {"code": "2"},
        "marketStatus": "CLOSE",
        "localTradedAt": "2026-12-16T16:00:00-05:00",
        "overMarketPriceInfo": {
            "tradingSessionType": "OVERNIGHT",
            "overMarketStatus": "OPEN",
            "overPrice": "125.78",
            "compareToPreviousClosePrice": "2.50",
            "fluctuationsRatio": "2.03",
            "compareToPreviousPrice": {"code": "2"},
            "localTradedAt": "2026-12-16T22:31:24-05:00",
        },
    }
    q = lq.parse_naver_world_quote(overnight_payload, "NVDA", kind="stock")
    assert q is not None
    assert q.price == 125.78
    assert q.regular_price == 123.28
    assert q.change_pct == 2.03
    assert q.session == "OVERNIGHT"
    assert q.is_live is True
    assert q.trade_date == "2026-12-16"

    closed_payload = {
        "closePrice": "6,974.08",
        "compareToPreviousClosePrice": "-10.50",
        "fluctuationsRatio": "-0.15",
        "compareToPreviousPrice": {"code": "5"},
        "marketStatus": "CLOSE",
        "localTradedAt": "2026-12-16T16:36:38-05:00",
    }
    q_closed = lq.parse_naver_world_quote(closed_payload, "SPX", kind="index")
    assert q_closed is not None
    assert q_closed.price == 6974.08
    assert q_closed.change == -10.5
    assert q_closed.change_pct == -0.15
    assert q_closed.session == "CLOSED"
    assert q_closed.is_live is False
    assert q_closed.trade_date == "2026-12-16"


def test_parse_yahoo_chart_quote_converts_timezone_cleanly():
    payload = {
        "chart": {
            "result": [
                {
                    "meta": {
                        "regularMarketPrice": 79.87,
                        "chartPreviousClose": 78.34,
                        "regularMarketTime": 1797478056,
                        "exchangeTimezoneName": "America/New_York",
                        "currentTradingPeriod": {
                            "regular": {"start": 1797400000, "end": 1797500000}
                        },
                    }
                }
            ]
        }
    }
    q = lq.parse_yahoo_chart_quote(payload, "WTI", kind="macro")
    assert q is not None
    assert q.price == 79.87
    assert q.prev_close == 78.34
    assert q.change == 1.53
    assert q.change_pct == 1.95
    assert q.trade_date == "2026-12-16"
    assert "+09:00" in q.traded_at


def test_api_live_endpoint_caches_within_ttl_and_sets_no_store(monkeypatch):
    lq.clear_live_cache()
    calls = {"count": 0}

    sample_idx = {
        "KOSPI": lq.LiveQuote(
            symbol="KOSPI",
            kind="index",
            price=5110.5,
            prev_close=5040.0,
            change=70.5,
            change_pct=1.40,
            trade_date="2026-12-17",
            traded_at="2026-12-17T12:35:00+09:00",
            session="REGULAR",
            is_live=True,
            source="naver_poll",
        )
    }
    sample_mac = {
        "USDKRW": lq.LiveQuote(
            symbol="USDKRW",
            kind="macro",
            price=1350.0,
            prev_close=1355.0,
            change=-5.0,
            change_pct=-0.37,
            trade_date="2026-12-17",
            traded_at="2026-12-17T12:35:00+09:00",
            session="REGULAR",
            is_live=True,
            source="naver_fx",
        )
    }

    def fake_fetch():
        calls["count"] += 1
        return sample_idx, sample_mac, ["WTI: TimeoutError"]

    monkeypatch.setattr(lq, "_fetch_fresh_bundle", fake_fetch)

    client = TestClient(app)
    r1 = client.get("/api/live")
    assert r1.status_code == 200
    assert r1.headers.get("cache-control") == "no-store"
    d1 = r1.json()
    assert d1["any_live"] is True
    assert d1["indices"]["KOSPI"]["price"] == 5110.5
    assert d1["indices"]["KOSPI"]["session_label"] == "실시간"
    assert d1["macros"]["USDKRW"]["price"] == 1350.0
    assert d1["partial_errors"] == ["WTI: TimeoutError"]
    assert calls["count"] == 1

    # Second call within 30s TTL hits memory cache without re-fetching
    r2 = client.get("/api/live")
    assert r2.status_code == 200
    assert calls["count"] == 1
    lq.clear_live_cache()


def test_api_live_stock_validation_and_503_on_failure(monkeypatch):
    lq.clear_live_cache()
    client = TestClient(app)

    bad = client.get("/api/live/stock/INVALID$$TICKER")
    assert bad.status_code == 422

    monkeypatch.setattr(lq, "_fetch_single_stock_live", lambda _tk: None)
    down = client.get("/api/live/stock/005930")
    assert down.status_code == 503
    lq.clear_live_cache()
