"""Phase 1 Spike: verify real upstream responses for every ValueTemp data source."""

from __future__ import annotations

import json
import sys
import traceback
from datetime import date, timedelta

import httpx
import pandas as pd
import yfinance as yf


HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
}


def test_yfinance_prices_and_etf() -> dict:
    print("\n=== 1. yfinance: US Indices, Macro & ETF Valuations ===")
    tickers = ["^GSPC", "^NDX", "^SOX", "SCHD", "CL=F", "KRW=X", "^TNX", "DX-Y.NYB"]
    out = {"prices": {}, "etf_valuations": {}}
    for t in tickers:
        try:
            df = yf.download(t, period="1mo", progress=False, auto_adjust=False)
            if df is None or df.empty:
                out["prices"][t] = {"ok": False, "rows": 0}
            else:
                close_col = df["Close"]
                if isinstance(close_col, pd.DataFrame):
                    close_col = close_col.iloc[:, 0]
                last_dt = str(df.index[-1].date())
                last_val = float(close_col.dropna().iloc[-1])
                out["prices"][t] = {"ok": True, "rows": len(df), "last_date": last_dt, "last_close": round(last_val, 4)}
        except Exception as exc:
            out["prices"][t] = {"ok": False, "error": str(exc)}
        print(f"  price {t:10s} -> {out['prices'][t]}")

    for etf in ["SPY", "QQQ", "SOXX", "SCHD"]:
        try:
            info = yf.Ticker(etf).info or {}
            out["etf_valuations"][etf] = {
                "trailingPE": info.get("trailingPE"),
                "priceToBook": info.get("priceToBook"),
                "navPrice": info.get("navPrice"),
                "yield": info.get("yield"),
            }
        except Exception as exc:
            out["etf_valuations"][etf] = {"error": str(exc)}
        print(f"  etf   {etf:10s} -> {out['etf_valuations'][etf]}")
    return out


def test_fred_csv() -> dict:
    print("\n=== 2. FRED Public CSV Endpoints (No API Key) ===")
    series_ids = {
        "WTI": "DCOILWTICO",
        "USDKRW": "DEXKOUS",
        "US10Y": "DGS10",
        "HY_OAS": "BAMLH0A0HYM2",
        "US10Y2Y": "T10Y2Y",
        "DXY_BROAD": "DTWEXBGS",
    }
    out = {}
    with httpx.Client(timeout=20.0, headers=HEADERS, follow_redirects=True) as client:
        for key, sid in series_ids.items():
            url = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}"
            try:
                r = client.get(url)
                r.raise_for_status()
                lines = [ln for ln in r.text.strip().splitlines() if ln and not ln.endswith(",.")]
                out[key] = {
                    "ok": len(lines) > 10,
                    "status": r.status_code,
                    "rows": len(lines) - 1,
                    "first": lines[1] if len(lines) > 1 else None,
                    "last": lines[-1] if len(lines) > 1 else None,
                }
            except Exception as exc:
                out[key] = {"ok": False, "error": str(exc)}
            print(f"  FRED  {key:10s} ({sid:14s}) -> {out[key]}")
    return out


def test_cnn_fg() -> dict:
    print("\n=== 3. CNN Fear & Greed JSON API ===")
    url = "https://production.dataviz.cnn.io/index/fearandgreed/graphdata/2020-01-01"
    headers = {
        **HEADERS,
        "Referer": "https://edition.cnn.com/markets/fear-and-greed",
        "Origin": "https://edition.cnn.com",
    }
    try:
        with httpx.Client(timeout=20.0, headers=headers, follow_redirects=True) as client:
            r = client.get(url)
            status = r.status_code
            r.raise_for_status()
            payload = r.json()
            fg = payload.get("fear_and_greed", {})
            hist = payload.get("fear_and_greed_historical", {}).get("data", [])
            out = {
                "ok": True,
                "status": status,
                "score": fg.get("score"),
                "rating": fg.get("rating"),
                "timestamp": fg.get("timestamp"),
                "hist_count": len(hist),
                "hist_first": hist[0] if hist else None,
                "hist_last": hist[-1] if hist else None,
            }
    except Exception as exc:
        out = {"ok": False, "error": str(exc)}
    print(f"  CNN_FG -> {out}")
    return out


def test_krx_and_vkospi() -> dict:
    print("\n=== 4. KRX (KOSPI/KOSDAQ Price, PER/PBR & VKOSPI) ===")
    out = {}
    end_dt = date.today()
    start_dt = end_dt - timedelta(days=20)
    s_str = start_dt.strftime("%Y%m%d")
    e_str = end_dt.strftime("%Y%m%d")

    # 4a. pykrx check
    try:
        from pykrx import stock as krx_stock

        for sym, code in [("KOSPI", "1001"), ("KOSDAQ", "2001")]:
            ohlcv = krx_stock.get_index_ohlcv(s_str, e_str, code)
            fund = krx_stock.get_index_fundamental(s_str, e_str, code)
            out[f"pykrx_{sym}"] = {
                "ohlcv_rows": len(ohlcv) if ohlcv is not None else 0,
                "ohlcv_last": (
                    {str(ohlcv.index[-1].date()): float(ohlcv["종가"].iloc[-1])}
                    if ohlcv is not None and not ohlcv.empty
                    else None
                ),
                "fund_rows": len(fund) if fund is not None else 0,
                "fund_cols": list(fund.columns) if fund is not None else [],
                "fund_last": (
                    {str(fund.index[-1].date()): fund.iloc[-1].to_dict()}
                    if fund is not None and not fund.empty
                    else None
                ),
            }
            print(f"  pykrx {sym:8s} -> {out[f'pykrx_{sym}']}")
    except Exception as exc:
        out["pykrx_error"] = f"{exc}\n{traceback.format_exc(limit=2)}"
        print(f"  pykrx ERROR -> {exc}")

    # 4b. Direct KRX API (MDCSTAT01201 for VKOSPI + MDCSTAT00701 for index fundamental)
    krx_url = "https://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd"
    krx_headers = {
        **HEADERS,
        "Referer": "https://data.krx.co.kr/contents/MDC/MDI/mdiLoader/index.cmd?menuId=MDC0201010106",
        "Origin": "https://data.krx.co.kr",
        "X-Requested-With": "XMLHttpRequest",
    }
    try:
        with httpx.Client(timeout=20.0, headers=krx_headers, follow_redirects=True) as client:
            # First test VKOSPI (MDCSTAT01201 or MDCSTAT00301 with indIdx=504/indIdx2=300)
            payloads = [
                (
                    "vkospi_MDCSTAT01201",
                    {
                        "bld": "dbms/MDC/STAT/standard/MDCSTAT01201",
                        "locale": "ko_KR",
                        "indTpCd": "3",
                        "idxIndCd": "300",
                        "strtDd": s_str,
                        "endDd": e_str,
                        "share": "1",
                        "money": "1",
                        "csvxls_isNo": "false",
                    },
                ),
                (
                    "vkospi_MDCSTAT00301",
                    {
                        "bld": "dbms/MDC/STAT/standard/MDCSTAT00301",
                        "locale": "ko_KR",
                        "indIdx": "5",
                        "indIdx2": "300",
                        "strtDd": s_str,
                        "endDd": e_str,
                        "share": "1",
                        "money": "1",
                        "csvxls_isNo": "false",
                    },
                ),
                (
                    "kospi_fund_MDCSTAT00702",
                    {
                        "bld": "dbms/MDC/STAT/standard/MDCSTAT00702",
                        "locale": "ko_KR",
                        "searchType": "P",
                        "idxIndMidclssCd": "02",
                        "indTpCd": "1",
                        "indTpCd2": "001",
                        "strtDd": s_str,
                        "endDd": e_str,
                        "csvxls_isNo": "false",
                    },
                ),
            ]
            for name, form in payloads:
                r = client.post(krx_url, data=form)
                try:
                    j = r.json()
                    rows = j.get("output") or j.get("OutBlock_1") or []
                    out[name] = {
                        "status": r.status_code,
                        "keys": list(j.keys()),
                        "rows": len(rows),
                        "sample": rows[0] if rows else None,
                    }
                except Exception as exc:
                    out[name] = {"status": r.status_code, "text_head": r.text[:160], "error": str(exc)}
                print(f"  KRX   {name:24s} -> {out[name]}")
    except Exception as exc:
        out["krx_direct_error"] = str(exc)
        print(f"  KRX direct ERROR -> {exc}")

    # 4c. Naver / Yahoo fallback for KOSPI, KOSDAQ, VKOSPI
    for label, yt in [("KOSPI_yf", "^KS11"), ("KOSDAQ_yf", "^KQ11")]:
        try:
            df = yf.download(yt, period="1mo", progress=False, auto_adjust=False)
            close_col = df["Close"].iloc[:, 0] if isinstance(df["Close"], pd.DataFrame) else df["Close"]
            out[label] = {
                "ok": not df.empty,
                "rows": len(df),
                "last_date": str(df.index[-1].date()) if not df.empty else None,
                "last_close": round(float(close_col.dropna().iloc[-1]), 2) if not df.empty else None,
            }
        except Exception as exc:
            out[label] = {"ok": False, "error": str(exc)}
        print(f"  YF    {label:12s} -> {out[label]}")

    return out


def test_multpl_and_etf_fallbacks() -> dict:
    print("\n=== 5. Multpl (SPX PER/PBR) & ETF Valuation Fallback Probe ===")
    out = {}
    urls = {
        "multpl_spx_pe": "https://www.multpl.com/s-p-500-pe-ratio/table/by-year",
        "multpl_spx_pb": "https://www.multpl.com/s-p-500-price-to-book/table/by-year",
        "stockanalysis_spy": "https://stockanalysis.com/etf/spy/",
        "stockanalysis_qqq": "https://stockanalysis.com/etf/qqq/",
        "stockanalysis_soxx": "https://stockanalysis.com/etf/soxx/",
        "stockanalysis_schd": "https://stockanalysis.com/etf/schd/",
        "naver_vkospi": "https://finance.naver.com/sise/sise_index_day.naver?code=VKO&page=1",
    }
    with httpx.Client(timeout=20.0, headers=HEADERS, follow_redirects=True) as client:
        for name, url in urls.items():
            try:
                r = client.get(url)
                out[name] = {"status": r.status_code, "len": len(r.text)}
            except Exception as exc:
                out[name] = {"error": str(exc)}
            print(f"  HTTP  {name:20s} -> {out[name]}")
    return out


if __name__ == "__main__":
    results = {
        "yfinance": test_yfinance_prices_and_etf(),
        "fred": test_fred_csv(),
        "cnn_fg": test_cnn_fg(),
        "krx": test_krx_and_vkospi(),
        "fallbacks": test_multpl_and_etf_fallbacks(),
    }
    with open("scripts/spike_results.json", "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2, default=str)
    print("\nSaved scripts/spike_results.json")
