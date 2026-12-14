"""KRX provider (optional KRX_ID/KRX_PW official pykrx + zero-login Yahoo/proxy fallback)."""

from __future__ import annotations

import os
from datetime import date

from . import PriceRow, ValuationRow
from .yahoo import fetch_yahoo_prices

KRX_CODE_MAP = {
    "KOSPI": ("1001", "^KS11"),
    "KOSDAQ": ("2001", "^KQ11"),
}


def has_krx_credentials() -> bool:
    return bool(os.environ.get("KRX_ID") and os.environ.get("KRX_PW"))


def fetch_kr_prices(
    symbol: str,
    start_date: date,
    end_date: date | None = None,
) -> list[PriceRow]:
    code, yahoo_ticker = KRX_CODE_MAP[symbol]
    if has_krx_credentials():
        try:
            from pykrx import stock as krx_stock

            s_str = start_date.strftime("%Y%m%d")
            e_str = (end_date or date.today()).strftime("%Y%m%d")
            df = krx_stock.get_index_ohlcv(s_str, e_str, code)
            if df is not None and not df.empty:
                rows: list[PriceRow] = []
                for idx, rec in df.iterrows():
                    close_v = float(rec["종가"])
                    if close_v <= 0:
                        continue
                    rows.append(
                        PriceRow(
                            symbol=symbol,
                            trade_date=idx.date().isoformat(),
                            open=float(rec["시가"]) if "시가" in rec else None,
                            high=float(rec["고가"]) if "고가" in rec else None,
                            low=float(rec["저가"]) if "저가" in rec else None,
                            close=round(close_v, 2),
                            volume=float(rec["거래량"]) if "거래량" in rec else None,
                            source="krx_pykrx",
                        )
                    )
                if rows:
                    return rows
        except Exception:
            pass

    return fetch_yahoo_prices(symbol, yahoo_ticker, start_date, end_date)


def fetch_kr_official_valuations(
    symbol: str,
    start_date: date,
    end_date: date | None = None,
) -> list[ValuationRow]:
    """Return official KRX daily PER/PBR when KRX_ID/KRX_PW are set; empty otherwise."""
    if not has_krx_credentials():
        return []

    code, _ = KRX_CODE_MAP[symbol]
    try:
        from pykrx import stock as krx_stock

        s_str = start_date.strftime("%Y%m%d")
        e_str = (end_date or date.today()).strftime("%Y%m%d")
        df = krx_stock.get_index_fundamental(s_str, e_str, code)
        if df is None or df.empty:
            return []
        rows: list[ValuationRow] = []
        for idx, rec in df.iterrows():
            per_v = float(rec["PER"]) if "PER" in rec and rec["PER"] > 0 else None
            pbr_v = float(rec["PBR"]) if "PBR" in rec and rec["PBR"] > 0 else None
            if per_v is None and pbr_v is None:
                continue
            rows.append(
                ValuationRow(
                    symbol=symbol,
                    trade_date=idx.date().isoformat(),
                    per_ttm=round(per_v, 2) if per_v is not None else None,
                    pbr=round(pbr_v, 2) if pbr_v is not None else None,
                    source="krx_official",
                )
            )
        return rows
    except Exception:
        return []
