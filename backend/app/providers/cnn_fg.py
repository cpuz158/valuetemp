"""CNN Fear & Greed JSON API provider."""

from __future__ import annotations

from datetime import date, datetime, timezone

import httpx

from . import SentimentRow

CNN_MIN_START = date(2020, 9, 19)

CNN_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Referer": "https://edition.cnn.com/markets/fear-and-greed",
    "Origin": "https://edition.cnn.com",
}


def classify_cnn_fg(score: float) -> str:
    if score <= 25:
        return "Extreme Fear"
    if score <= 45:
        return "Fear"
    if score < 55:
        return "Neutral"
    if score < 75:
        return "Greed"
    return "Extreme Greed"


def fetch_cnn_fg(start_date: date) -> list[SentimentRow]:
    effective_start = max(start_date, CNN_MIN_START)
    url = f"https://production.dataviz.cnn.io/index/fearandgreed/graphdata/{effective_start.isoformat()}"
    with httpx.Client(timeout=20.0, headers=CNN_HEADERS, follow_redirects=True) as client:
        r = client.get(url)
        r.raise_for_status()
        payload = r.json()

    by_date: dict[str, SentimentRow] = {}
    hist = payload.get("fear_and_greed_historical", {}).get("data", [])
    for pt in hist:
        ts = pt.get("x")
        val = pt.get("y")
        if ts is None or val is None:
            continue
        dt = datetime.fromtimestamp(float(ts) / 1000.0, tz=timezone.utc).date().isoformat()
        score = round(float(val), 2)
        rating = str(pt.get("rating") or "").strip().title() or classify_cnn_fg(score)
        by_date[dt] = SentimentRow(
            indicator="CNN_FG",
            trade_date=dt,
            value=score,
            label=rating,
            source="cnn_api",
        )

    latest = payload.get("fear_and_greed") or {}
    if latest.get("score") is not None and latest.get("timestamp"):
        ts_str = str(latest["timestamp"])
        dt_part = ts_str[:10]
        score = round(float(latest["score"]), 2)
        rating = str(latest.get("rating") or "").strip().title() or classify_cnn_fg(score)
        by_date[dt_part] = SentimentRow(
            indicator="CNN_FG",
            trade_date=dt_part,
            value=score,
            label=rating,
            source="cnn_api",
        )

    return [by_date[k] for k in sorted(by_date)]
