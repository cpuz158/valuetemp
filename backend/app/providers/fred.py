"""FRED public CSV provider via curl_cffi (no API key required)."""

from __future__ import annotations

from datetime import date

from curl_cffi import requests as cffi_req

from . import MacroRow


TARGET_RANGE_START = date(2008, 12, 16)


def _fetch_single_fred_csv(
    indicator_key: str,
    series_id: str,
    start_date: date,
) -> list[MacroRow]:
    url = (
        f"https://fred.stlouisfed.org/graph/fredgraph.csv"
        f"?id={series_id}&cosd={start_date.isoformat()}"
    )
    r = cffi_req.get(url, impersonate="chrome", timeout=20)
    r.raise_for_status()

    rows: list[MacroRow] = []
    lines = r.text.strip().splitlines()
    for line in lines[1:]:
        parts = line.split(",")
        if len(parts) < 2:
            continue
        dt_str, val_str = parts[0].strip(), parts[1].strip()
        if not dt_str or not val_str or val_str == ".":
            continue
        try:
            val = float(val_str)
        except ValueError:
            continue
        rows.append(
            MacroRow(
                indicator_key=indicator_key,
                trade_date=dt_str,
                value=round(val, 4),
                source=f"fred:{series_id}",
            )
        )
    return rows


def fetch_fred_series(
    indicator_key: str,
    series_id: str,
    start_date: date,
) -> list[MacroRow]:
    if series_id == "DFEDTARU" and start_date < TARGET_RANGE_START:
        pre = [
            row
            for row in _fetch_single_fred_csv(indicator_key, "DFEDTAR", start_date)
            if row.trade_date < TARGET_RANGE_START.isoformat()
        ]
        post = _fetch_single_fred_csv(indicator_key, "DFEDTARU", TARGET_RANGE_START)
        return pre + post
    return _fetch_single_fred_csv(indicator_key, series_id, start_date)
