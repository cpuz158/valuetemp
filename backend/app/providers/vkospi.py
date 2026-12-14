"""VKOSPI provider via Investing.com KSVKOSPI historical JSON API (pair_id=956761)."""

from __future__ import annotations

from datetime import date

from curl_cffi import requests as cffi_req

from . import SentimentRow

INVESTING_VKOSPI_PAIR_ID = "956761"


def classify_vkospi(value: float) -> str:
    if value >= 35:
        return "극단 공포"
    if value >= 28:
        return "공포 경계"
    if value <= 14:
        return "안도·저변동"
    return "보통"


def fetch_vkospi(start_date: date, end_date: date | None = None) -> list[SentimentRow]:
    end = end_date or date.today()
    url = (
        f"https://api.investing.com/api/financialdata/historical/{INVESTING_VKOSPI_PAIR_ID}"
        f"?start-date={start_date.isoformat()}&end-date={end.isoformat()}"
        f"&time-frame=Daily&add-missing-rows=false"
    )
    r = cffi_req.get(
        url,
        headers={
            "domain-id": "www",
            "Referer": "https://www.investing.com/indices/kospi-volatility-historical-data",
        },
        impersonate="chrome",
        timeout=25,
    )
    r.raise_for_status()
    payload = r.json()

    by_date: dict[str, SentimentRow] = {}
    for item in payload.get("data", []):
        ts = str(item.get("rowDateTimestamp") or "")
        close_str = str(item.get("last_close") or "").replace(",", "").strip()
        if len(ts) < 10 or not close_str:
            continue
        try:
            val = round(float(close_str), 2)
        except ValueError:
            continue
        if val <= 0:
            continue
        dt = ts[:10]
        by_date[dt] = SentimentRow(
            indicator="VKOSPI",
            trade_date=dt,
            value=val,
            label=classify_vkospi(val),
            source="investing_ksvkospi",
        )
    return [by_date[k] for k in sorted(by_date)]
