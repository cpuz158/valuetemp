"""KR retained-earnings PBR fallback and idempotent year-end valuation finalization."""

from __future__ import annotations

import sqlite3
from datetime import date

from ...config import INSTRUMENTS
from ...db import utc_now_iso
from ...providers import AnnualValuationRow, ValuationRow
from .upserts import _upsert_annual_valuations, _upsert_daily_valuations


def _compute_kr_retained_pbr(
    symbol: str,
    latest_close: float,
    latest_date: str,
    anchor_close: float,
    anchor_pbr: float,
    anchor_per: float,
    anchor_date: str,
    live_per_ttm: float | None = None,
) -> float | None:
    """Estimate current KR PBR accruing elapsed-year retained earnings onto prior year-end BPS."""
    if anchor_close <= 0 or anchor_pbr <= 0 or latest_close <= 0:
        return None
    bps_anchor = anchor_close / anchor_pbr
    try:
        dt_now = date.fromisoformat(latest_date)
        dt_anc = date.fromisoformat(anchor_date)
        elapsed_yr = max(0.0, min(1.25, (dt_now - dt_anc).days / 365.25))
    except ValueError:
        elapsed_yr = 0.0
    if live_per_ttm is not None and float(live_per_ttm) > 0:
        eps_annual = latest_close / float(live_per_ttm)
    elif anchor_per > 0:
        eps_annual = anchor_close / anchor_per
    else:
        eps_annual = 0.0
    retention = 0.75 if symbol.upper() == "KOSPI" else 0.80
    bps_live = bps_anchor + eps_annual * retention * elapsed_yr
    if bps_live <= 0:
        return round(anchor_pbr * (latest_close / anchor_close), 2)
    return round(latest_close / bps_live, 2)


def _ensure_kr_live_valuation_fallback(
    conn: sqlite3.Connection,
    symbol: str,
    live_per_override: float | None = None,
) -> int:
    """When KRX login is absent, estimate live KR PER/PBR with elapsed-year retained-earnings BPS growth."""
    latest_price = conn.execute(
        "SELECT trade_date, close FROM daily_prices WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1",
        (symbol,),
    ).fetchone()
    if not latest_price:
        return 0

    existing_live = conn.execute(
        """
        SELECT source, per_ttm FROM daily_valuations
        WHERE symbol = ? AND trade_date = ?
        """,
        (symbol, latest_price["trade_date"]),
    ).fetchone()
    if existing_live and existing_live["source"] == "krx_official":
        return 0
    keep_naver_ttm = bool(existing_live and existing_live["source"] in ("naver_ex_semi_ttm", "naver_top60_ttm"))

    anchor = conn.execute(
        """
        SELECT year, as_of_date, close_price, per_ttm, pbr
        FROM annual_valuations
        WHERE symbol = ? AND close_price IS NOT NULL AND per_ttm IS NOT NULL AND pbr IS NOT NULL
        ORDER BY year DESC
        LIMIT 1
        """,
        (symbol,),
    ).fetchone()
    if not anchor or not anchor["close_price"]:
        return 0

    latest_close = float(latest_price["close"])
    anchor_close = float(anchor["close_price"])
    ratio = latest_close / anchor_close
    est_per = None if keep_naver_ttm else round(float(anchor["per_ttm"]) * ratio, 2)
    eff_per_for_bps = (
        live_per_override
        if (live_per_override is not None and live_per_override > 0)
        else (float(existing_live["per_ttm"]) if (keep_naver_ttm and existing_live["per_ttm"]) else None)
    )
    est_pbr = _compute_kr_retained_pbr(
        symbol=symbol,
        latest_close=latest_close,
        latest_date=latest_price["trade_date"],
        anchor_close=anchor_close,
        anchor_pbr=float(anchor["pbr"]),
        anchor_per=float(anchor["per_ttm"]),
        anchor_date=str(anchor["as_of_date"]),
        live_per_ttm=eff_per_for_bps,
    )
    return _upsert_daily_valuations(
        conn,
        [
            ValuationRow(
                symbol=symbol,
                trade_date=latest_price["trade_date"],
                per_ttm=est_per,
                pbr=est_pbr,
                source=existing_live["source"] if keep_naver_ttm else f"kr_price_implied_from_{anchor['year']}_krx",
            )
        ],
    )


def finalize_completed_years(conn: sqlite3.Connection, current_year: int | None = None) -> int:
    """Idempotently promote any completed prior year's last December snapshot to annual_valuations."""
    target_cutoff = current_year or date.today().year
    promoted = 0
    for inst in INSTRUMENTS:
        candidate_years = conn.execute(
            """
            SELECT DISTINCT CAST(substr(trade_date, 1, 4) AS INTEGER) AS yr
            FROM daily_valuations
            WHERE symbol = ?
              AND CAST(substr(trade_date, 1, 4) AS INTEGER) < ?
            ORDER BY yr ASC
            """,
            (inst.symbol, target_cutoff),
        ).fetchall()

        for row in candidate_years:
            yr = int(row["yr"])
            exists = conn.execute(
                "SELECT 1 FROM annual_valuations WHERE symbol = ? AND year = ?",
                (inst.symbol, yr),
            ).fetchone()
            if exists:
                continue
            last_val = conn.execute(
                """
                SELECT trade_date, per_ttm, pbr, source
                FROM daily_valuations
                WHERE symbol = ?
                  AND substr(trade_date, 1, 4) = ?
                  AND substr(trade_date, 6, 2) = '12'
                  AND (per_ttm IS NOT NULL OR pbr IS NOT NULL)
                ORDER BY trade_date DESC
                LIMIT 1
                """,
                (inst.symbol, str(yr)),
            ).fetchone()
            if not last_val:
                continue
            last_price = conn.execute(
                """
                SELECT close FROM daily_prices
                WHERE symbol = ? AND substr(trade_date, 1, 4) = ?
                ORDER BY trade_date DESC
                LIMIT 1
                """,
                (inst.symbol, str(yr)),
            ).fetchone()
            src_str = str(last_val["source"] or "")
            is_official = (
                "implied" not in src_str
                and "naver_consensus" not in src_str
                and last_val["per_ttm"] is not None
                and last_val["pbr"] is not None
            )
            promoted += _upsert_annual_valuations(
                conn,
                [
                    AnnualValuationRow(
                        symbol=inst.symbol,
                        year=yr,
                        as_of_date=last_val["trade_date"],
                        close_price=float(last_price["close"]) if last_price else None,
                        per_ttm=last_val["per_ttm"],
                        pbr=last_val["pbr"],
                        source=f"finalized:{src_str}",
                        source_url=None,
                        is_verified=1 if is_official else 0,
                    )
                ],
            )
    return promoted

