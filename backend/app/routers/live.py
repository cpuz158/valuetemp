"""Live quote overlay endpoints (in-memory 30s TTL cache, zero SQLite writes)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from ..providers.live_quotes import get_live_quotes, get_live_stock_quote

router = APIRouter(prefix="/api", tags=["live"])


@router.get("/live")
def api_live_quotes(refresh: bool = Query(default=False)) -> dict:
    """Return latest live intraday quotes for 6 indices + core macros (30s server TTL)."""
    bundle = get_live_quotes(force_refresh=refresh)
    return bundle.to_dict()


@router.get("/live/stock/{ticker}")
def api_live_stock_quote(ticker: str, refresh: bool = Query(default=False)) -> dict:
    """Return latest live intraday quote for an individual stock ticker (30s server TTL)."""
    try:
        quote = get_live_stock_quote(ticker, force_refresh=refresh)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if quote is None:
        raise HTTPException(status_code=503, detail="실시간 시세를 일시적으로 불러오지 못했습니다.")
    return quote
