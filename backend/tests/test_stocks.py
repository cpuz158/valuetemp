"""Tests for on-demand individual stock search, Korean global lookup, TTL cache, and KRW/overlay joins."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.providers import stocks as stocks_provider


def _sample_us_raw() -> dict:
    return {
        "ticker": "NVDA",
        "name": "NVIDIA Corporation",
        "market": "US",
        "exchange": "NASDAQ",
        "currency": "USD",
        "is_etf": False,
        "sector": "Technology · Semiconductors",
        "benchmark_symbol": "NDX",
        "sentiment_key": "CNN_FG",
        "source_label": "Yahoo Finance",
        "price": 180.0,
        "change_1d_pct": 2.1,
        "market_cap_text": "$4.40T",
        "per_ttm": 45.0,
        "per_forward": 30.0,
        "pbr": 35.0,
        "target_price": 225.0,
        "analyst_count": 50,
        "dividend_yield_pct": 0.03,
        "history": [
            {"date": "2024-01-03", "close": 100.0},
            {"date": "2025-01-03", "close": 140.0},
            {"date": "2026-06-01", "close": 195.0},
            {"date": "2026-12-10", "close": 180.0},
        ],
        "annual": [
            {"label": "2024", "is_estimate": False, "revenue_text": "$130.5B", "op_income_text": "$81.4B", "eps_text": "$2.95", "per": 44.0, "pbr": 40.0},
            {"label": "현재", "is_estimate": False, "is_live": True, "revenue_text": "TTM", "op_income_text": "실시간", "eps_text": "$4.00", "per": 45.0, "pbr": 35.0},
        ],
    }


def _sample_kr_raw() -> dict:
    return {
        "ticker": "005930",
        "name": "삼성전자",
        "market": "KR",
        "exchange": "KOSPI",
        "currency": "KRW",
        "is_etf": False,
        "sector": "KOSPI",
        "benchmark_symbol": "KOSPI",
        "sentiment_key": "VKOSPI",
        "source_label": "네이버 금융 + Yahoo 일봉",
        "price": 172000.0,
        "change_1d_pct": -1.5,
        "market_cap_text": "1,005조",
        "per_ttm": 5.41,
        "per_forward": 3.79,
        "pbr": 1.85,
        "target_price": 460000.0,
        "analyst_count": None,
        "dividend_yield_pct": 3.37,
        "history": [
            {"date": "2025-01-03", "close": 55000.0},
            {"date": "2026-06-01", "close": 240000.0},
            {"date": "2026-12-10", "close": 172000.0},
        ],
        "annual": [
            {"label": "2025", "is_estimate": False, "revenue_text": "333.6조", "op_income_text": "43.6조", "eps_text": "6,564원", "per": 18.27, "pbr": 1.87},
            {"label": "현재", "is_estimate": False, "is_live": True, "revenue_text": "TTM", "op_income_text": "실시간", "eps_text": "31,809원", "per": 5.41, "pbr": 1.85},
        ],
    }


def test_stock_ticker_normalization_and_validation():
    assert stocks_provider.normalize_ticker(" nvda ") == "NVDA"
    assert stocks_provider.normalize_ticker("005930.KS") == "005930"
    assert stocks_provider.normalize_ticker("247540.kq") == "247540"
    assert stocks_provider.normalize_ticker("0015b0.ks") == "0015B0"
    assert stocks_provider.normalize_ticker("0163Y0") == "0163Y0"
    assert stocks_provider.normalize_ticker("BRK-B") == "BRK-B"
    with pytest.raises(ValueError):
        stocks_provider.normalize_ticker("BAD/TICKER")
    with pytest.raises(ValueError):
        stocks_provider.normalize_ticker("SELECT*FROM")


def test_stock_api_ttl_cache_krw_and_overlay(monkeypatch):
    stocks_provider.clear_stock_caches()
    calls = {"us": 0, "kr": 0}

    def fake_us(ticker: str) -> dict:
        calls["us"] += 1
        return _sample_us_raw()

    def fake_kr(code: str) -> dict:
        calls["kr"] += 1
        return _sample_kr_raw()

    monkeypatch.setattr(stocks_provider, "_fetch_us_stock", fake_us)
    monkeypatch.setattr(stocks_provider, "_fetch_kr_stock", fake_kr)

    client = TestClient(app)

    # 1. Invalid ticker returns 422
    assert client.get("/api/stocks/BAD$TICKER").status_code == 422

    # 2. First US fetch misses cache, joins US10Y overlay & KRW conversion
    r1 = client.get("/api/stocks/NVDA?range=5Y&overlay=US10Y&currency=KRW")
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["ticker"] == "NVDA"
    assert d1["cached"] is False
    assert d1["currency_mode"] == "KRW"
    assert d1["currency"] == "KRW"
    assert d1["fx_latest"] is not None and d1["fx_latest"] > 900
    assert d1["price"] > d1["native_price"] * 900
    assert d1["target_upside_pct"] == pytest.approx(25.0)
    assert len(d1["overlays"]) == 1 and d1["overlays"][0]["key"] == "US10Y"
    assert calls["us"] == 1

    # 3. Second US fetch hits in-memory TTL cache (zero upstream calls)
    r2 = client.get("/api/stocks/nvda?range=1Y&overlay=none&currency=NATIVE")
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["cached"] is True
    assert d2["currency_mode"] == "NATIVE"
    assert d2["price"] == pytest.approx(180.0)
    assert calls["us"] == 1

    # 4. KR stock stays native KRW even when currency=KRW
    r3 = client.get("/api/stocks/005930.KS?range=5Y&overlay=WTI&currency=KRW")
    assert r3.status_code == 200
    d3 = r3.json()
    assert d3["ticker"] == "005930"
    assert d3["market"] == "KR"
    assert d3["currency_mode"] == "NATIVE"
    assert d3["currency"] == "KRW"
    assert len(d3["overlays"]) == 1 and d3["overlays"][0]["key"] == "WTI"
    assert calls["kr"] == 1

    stocks_provider.clear_stock_caches()


def test_search_merges_english_kr_etf_and_us_results(monkeypatch):
    stocks_provider.clear_stock_caches()
    monkeypatch.setattr(
        stocks_provider,
        "_search_naver",
        lambda q, lim: [
            {"ticker": "0015B0", "name": "KoAct 미국나스닥성장기업액티브", "exchange": "KOSPI", "market": "KR"},
            {"ticker": "0163Y0", "name": "KoAct 코스닥액티브", "exchange": "KOSPI", "market": "KR"},
        ],
    )
    monkeypatch.setattr(
        stocks_provider,
        "_search_yahoo",
        lambda q, lim: [{"ticker": "KO", "name": "Coca-Cola", "exchange": "NYSE", "market": "US"}],
    )
    res = stocks_provider.search_stocks("KoAct", limit=5)
    tickers = [x["ticker"] for x in res["results"]]
    assert tickers[:2] == ["0015B0", "0163Y0"]
    assert "KO" in tickers
    stocks_provider.clear_stock_caches()


def test_search_naver_includes_global_stocks_for_korean_queries(monkeypatch):
    class _FakeResp:
        status_code = 200

        def json(self):
            return {
                "items": [
                    {"code": "PFE", "reutersCode": "PFE", "name": "화이자", "typeCode": "NYSE", "nationCode": "USA"},
                    {"code": "BRK B", "reutersCode": "BRKb", "name": "버크셔 해서웨이 Class B", "typeCode": "NYSE", "nationCode": "USA"},
                    {"code": "7203", "reutersCode": "7203.T", "name": "토요타자동차", "typeCode": "TOKYO", "nationCode": "JPN"},
                    {"code": "00700", "reutersCode": "0700.HK", "name": "텐센트", "typeCode": "HONG_KONG", "nationCode": "HKG"},
                    {"code": "0015B0", "reutersCode": "0015B0", "name": "KoAct 미국나스닥성장기업액티브", "typeCode": "KOSPI", "nationCode": "KOR"},
                ]
            }

    class _FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, *args, **kwargs):
            return _FakeResp()

    monkeypatch.setattr(stocks_provider.httpx, "Client", _FakeClient)
    items = stocks_provider._search_naver("화이자", limit=10)
    assert [(it["ticker"], it["market"]) for it in items] == [
        ("PFE", "US"),
        ("BRK-B", "US"),
        ("7203.T", "JPN"),
        ("0700.HK", "HKG"),
        ("0015B0", "KR"),
    ]


def test_stock_alphanumeric_kr_etf_expanded_ranges(monkeypatch):
    stocks_provider.clear_stock_caches()

    def fake_kr(code: str) -> dict:
        return {
            "ticker": code,
            "name": "KoAct 미국나스닥성장기업액티브",
            "market": "KR",
            "exchange": "KOSPI",
            "currency": "KRW",
            "is_etf": True,
            "sector": "ETF",
            "benchmark_symbol": "KOSPI",
            "sentiment_key": "VKOSPI",
            "source_label": "네이버 금융 + Yahoo 일봉",
            "price": 14000.0,
            "change_1d_pct": 2.5,
            "market_cap_text": "1,200억",
            "per_ttm": None,
            "per_forward": None,
            "pbr": None,
            "target_price": None,
            "analyst_count": None,
            "dividend_yield_pct": None,
            "history": [
                {"date": "2010-01-04", "close": 5000.0},
                {"date": "2016-01-04", "close": 7000.0},
                {"date": "2025-02-25", "close": 10000.0},
                {"date": "2026-12-10", "close": 14000.0},
            ],
            "annual": [],
        }

    monkeypatch.setattr(stocks_provider, "_fetch_kr_stock", fake_kr)
    client = TestClient(app)

    r_all = client.get("/api/stocks/0015B0?range=ALL")
    assert r_all.status_code == 200
    d_all = r_all.json()
    assert d_all["is_etf"] is True
    assert d_all["dates"][0] == "2010-01-04"
    assert "benchmarks" not in d_all

    r_10y = client.get("/api/stocks/0015B0?range=10Y")
    assert r_10y.status_code == 200
    assert r_10y.json()["dates"][0] >= "2016-12-10"

    stocks_provider.clear_stock_caches()
