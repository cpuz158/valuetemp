"""Yahoo Finance provider for daily OHLCV, macro series, and ETF PER/PBR."""

from __future__ import annotations

import json
from datetime import date, timedelta

import pandas as pd
import yfinance as yf
from bs4 import BeautifulSoup
from curl_cffi import requests as cffi_req

from . import MacroRow, PriceRow, ValuationRow


def _extract_series(df: pd.DataFrame, col: str) -> pd.Series | None:
    if col not in df.columns:
        return None
    s = df[col]
    if isinstance(s, pd.DataFrame):
        return s.iloc[:, 0]
    return s


def _safe_float(val: object) -> float | None:
    if val is None or pd.isna(val):
        return None
    f = float(val)
    return f if f == f else None


def fetch_yahoo_prices(
    symbol: str,
    ticker: str,
    start_date: date,
    end_date: date | None = None,
) -> list[PriceRow]:
    end = (end_date or date.today()) + timedelta(days=1)
    df = yf.download(
        ticker,
        start=start_date.isoformat(),
        end=end.isoformat(),
        progress=False,
        auto_adjust=False,
    )
    if df is None or df.empty:
        return []

    s_open = _extract_series(df, "Open")
    s_high = _extract_series(df, "High")
    s_low = _extract_series(df, "Low")
    s_close = _extract_series(df, "Close")
    s_vol = _extract_series(df, "Volume")
    if s_close is None:
        return []

    rows: list[PriceRow] = []
    for idx in df.index:
        close_val = _safe_float(s_close.loc[idx])
        if close_val is None or close_val <= 0:
            continue
        trade_date = idx.date().isoformat()
        rows.append(
            PriceRow(
                symbol=symbol,
                trade_date=trade_date,
                open=_safe_float(s_open.loc[idx]) if s_open is not None else None,
                high=_safe_float(s_high.loc[idx]) if s_high is not None else None,
                low=_safe_float(s_low.loc[idx]) if s_low is not None else None,
                close=round(close_val, 4),
                volume=_safe_float(s_vol.loc[idx]) if s_vol is not None else None,
                source="yfinance",
            )
        )
    return rows


def fetch_yahoo_macro(
    indicator_key: str,
    ticker: str,
    start_date: date,
    end_date: date | None = None,
) -> list[MacroRow]:
    end = (end_date or date.today()) + timedelta(days=1)
    df = yf.download(
        ticker,
        start=start_date.isoformat(),
        end=end.isoformat(),
        progress=False,
        auto_adjust=False,
    )
    if df is None or df.empty:
        return []

    s_close = _extract_series(df, "Close")
    if s_close is None:
        return []

    rows: list[MacroRow] = []
    for idx in df.index:
        val = _safe_float(s_close.loc[idx])
        if val is None:
            continue
        rows.append(
            MacroRow(
                indicator_key=indicator_key,
                trade_date=idx.date().isoformat(),
                value=round(val, 4),
                source="yfinance",
            )
        )
    return rows


def _fetch_stockanalysis_ratios(etf_ticker: str) -> tuple[float | None, float | None]:
    """Fetch Trailing PE Ratio and 12M Forward PE from StockAnalysis ETF overview page."""
    pe_ttm: float | None = None
    pe_fwd: float | None = None
    try:
        r = cffi_req.get(
            f"https://stockanalysis.com/etf/{etf_ticker.lower()}/",
            impersonate="chrome",
            timeout=12,
        )
        if r.status_code != 200:
            return None, None
        soup = BeautifulSoup(r.text, "lxml")
        for tr in soup.find_all("tr"):
            tds = [td.get_text(strip=True) for td in tr.find_all(["th", "td"])]
            if len(tds) < 2:
                continue
            label = tds[0]
            raw = tds[1].replace(",", "").strip()
            if label in ("PE Ratio", "Forward PE"):
                try:
                    val = float(raw)
                except ValueError:
                    continue
                if 1.0 < val < 250.0:
                    if label == "PE Ratio":
                        pe_ttm = round(val, 2)
                    elif label == "Forward PE":
                        pe_fwd = round(val, 2)
    except Exception:
        return pe_ttm, pe_fwd
    return pe_ttm, pe_fwd


def fetch_etf_valuation(symbol: str, etf_ticker: str, as_of_date: str) -> ValuationRow | None:
    """Fetch same-source StockAnalysis TTM/Forward PER (yfinance fallback) plus yfinance PBR."""
    yf_per: float | None = None
    pbr_val: float | None = None
    per_fwd: float | None = None
    fwd_meta: dict | None = None
    source_parts: list[str] = []

    try:
        ticker_obj = yf.Ticker(etf_ticker)
        eh = ticker_obj.funds_data.equity_holdings
        if eh is not None and not eh.empty:
            if "Price/Earnings" in eh.index:
                raw_ep = _safe_float(eh.loc["Price/Earnings"].iloc[0])
                if raw_ep and 0.005 < raw_ep < 0.5:
                    yf_per = round(1.0 / raw_ep, 2)
            if "Price/Book" in eh.index:
                raw_bp = _safe_float(eh.loc["Price/Book"].iloc[0])
                if raw_bp and 0.02 < raw_bp < 2.0:
                    pbr_val = round(1.0 / raw_bp, 2)
                    source_parts.append("yfinance_pbr")
    except Exception:
        pass

    sa_pe, sa_fwd = _fetch_stockanalysis_ratios(etf_ticker)
    # Prefer StockAnalysis TTM so TTM and Forward PER share the exact same methodology/source
    if sa_pe is not None:
        per_val = sa_pe
        source_parts.insert(0, "stockanalysis")
    else:
        per_val = yf_per
        if yf_per is not None and "yfinance_funds_data" not in source_parts:
            source_parts.insert(0, "yfinance_funds_data")

    if sa_fwd is not None:
        per_fwd = sa_fwd
        if "stockanalysis" not in source_parts:
            source_parts.append("stockanalysis_fwd")
        fwd_meta = {
            "source": "stockanalysis",
            "mode": "etf_forward_pe",
            "etf": etf_ticker,
            "as_of_date": as_of_date,
            "ttm_same_source": sa_pe is not None,
        }

    if per_val is None and pbr_val is None and per_fwd is None:
        return None

    return ValuationRow(
        symbol=symbol,
        trade_date=as_of_date,
        per_ttm=per_val,
        pbr=pbr_val,
        per_forward=per_fwd,
        per_forward_alt=None,
        per_forward_meta=json.dumps(fwd_meta, ensure_ascii=False) if fwd_meta else None,
        source="+".join(source_parts) or "yfinance",
    )
