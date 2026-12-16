"""SQLite upsert helpers for prices, valuations, sentiment, macro, and sectors."""

from __future__ import annotations

from pathlib import Path
import json
import sqlite3

from ...config import DB_PATH, SEEDS_DIR
from ...db import get_connection, utc_now_iso, write_transaction
from ...providers import AnnualValuationRow, MacroRow, PriceRow, SentimentRow, ValuationRow
from ...providers.sectors import SectorSnapshotRow
from ...providers.seeds import load_annual_seed_csv


def _upsert_prices(conn: sqlite3.Connection, rows: list[PriceRow]) -> int:
    if not rows:
        return 0
    now = utc_now_iso()
    with write_transaction(conn):
        conn.executemany(
            """
            INSERT INTO daily_prices (symbol, trade_date, open, high, low, close, volume, source, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(symbol, trade_date) DO UPDATE SET
                open = COALESCE(excluded.open, daily_prices.open),
                high = COALESCE(excluded.high, daily_prices.high),
                low = COALESCE(excluded.low, daily_prices.low),
                close = excluded.close,
                volume = COALESCE(excluded.volume, daily_prices.volume),
                source = excluded.source,
                updated_at = excluded.updated_at
            """,
            [(r.symbol, r.trade_date, r.open, r.high, r.low, r.close, r.volume, r.source, now) for r in rows],
        )
    return len(rows)


def _upsert_daily_valuations(conn: sqlite3.Connection, rows: list[ValuationRow]) -> int:
    if not rows:
        return 0
    now = utc_now_iso()
    with write_transaction(conn):
        conn.executemany(
            """
            INSERT INTO daily_valuations (
                symbol, trade_date, per_ttm, pbr,
                per_forward, per_forward_alt, per_forward_meta,
                source, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(symbol, trade_date) DO UPDATE SET
                per_ttm = CASE
                    WHEN daily_valuations.source = 'krx_official' AND excluded.source != 'krx_official'
                        THEN daily_valuations.per_ttm
                    ELSE COALESCE(excluded.per_ttm, daily_valuations.per_ttm)
                END,
                pbr = CASE
                    WHEN daily_valuations.source = 'krx_official' AND excluded.source != 'krx_official'
                        THEN daily_valuations.pbr
                    ELSE COALESCE(excluded.pbr, daily_valuations.pbr)
                END,
                per_forward = COALESCE(excluded.per_forward, daily_valuations.per_forward),
                per_forward_alt = CASE
                    WHEN excluded.per_forward_meta IS NOT NULL THEN excluded.per_forward_alt
                    ELSE COALESCE(excluded.per_forward_alt, daily_valuations.per_forward_alt)
                END,
                per_forward_meta = COALESCE(excluded.per_forward_meta, daily_valuations.per_forward_meta),
                source = CASE
                    WHEN daily_valuations.source = 'krx_official' AND excluded.source != 'krx_official'
                        THEN daily_valuations.source
                    WHEN excluded.per_ttm IS NOT NULL OR excluded.pbr IS NOT NULL THEN excluded.source
                    ELSE daily_valuations.source
                END,
                updated_at = excluded.updated_at
            """,
            [
                (
                    r.symbol,
                    r.trade_date,
                    r.per_ttm,
                    r.pbr,
                    r.per_forward,
                    r.per_forward_alt,
                    r.per_forward_meta,
                    r.source,
                    now,
                )
                for r in rows
            ],
        )
    return len(rows)


def ensure_annual_seeds_loaded(db_path: Path | None = None, seeds_dir: Path | None = None) -> int:
    """Idempotently insert any missing annual seed years (e.g. 2006..2015) without overwriting existing rows."""
    base_seeds = seeds_dir or SEEDS_DIR
    seed_rows: list[AnnualValuationRow] = []
    for fname in ("us_annual_valuations.csv", "kr_annual_valuations.csv"):
        seed_rows.extend(load_annual_seed_csv(base_seeds / fname))
    if not seed_rows:
        return 0

    conn = get_connection(db_path or DB_PATH)
    try:
        existing_keys = {
            (r["symbol"], int(r["year"]))
            for r in conn.execute("SELECT symbol, year FROM annual_valuations").fetchall()
        }
        missing_rows = [r for r in seed_rows if (r.symbol, int(r.year)) not in existing_keys]
        if not missing_rows:
            return 0
        now = utc_now_iso()
        before = len(existing_keys)
        with write_transaction(conn):
            conn.executemany(
                """
                INSERT OR IGNORE INTO annual_valuations (
                    symbol, year, as_of_date, close_price, per_ttm, pbr, source, source_url, is_verified, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        r.symbol,
                        r.year,
                        r.as_of_date,
                        r.close_price,
                        r.per_ttm,
                        r.pbr,
                        r.source,
                        r.source_url,
                        r.is_verified,
                        now,
                    )
                    for r in missing_rows
                ],
            )
        after = conn.execute("SELECT COUNT(*) FROM annual_valuations").fetchone()[0]
        inserted = max(0, int(after) - int(before))
        if inserted > 0:
            _backfill_annual_close_prices(conn)
        return inserted
    finally:
        conn.close()


def _upsert_annual_valuations(conn: sqlite3.Connection, rows: list[AnnualValuationRow]) -> int:
    if not rows:
        return 0
    now = utc_now_iso()
    with write_transaction(conn):
        conn.executemany(
            """
            INSERT INTO annual_valuations (
                symbol, year, as_of_date, close_price, per_ttm, pbr,
                source, source_url, is_verified, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(symbol, year) DO UPDATE SET
                as_of_date = excluded.as_of_date,
                close_price = COALESCE(excluded.close_price, annual_valuations.close_price),
                per_ttm = COALESCE(excluded.per_ttm, annual_valuations.per_ttm),
                pbr = COALESCE(excluded.pbr, annual_valuations.pbr),
                source = excluded.source,
                source_url = COALESCE(excluded.source_url, annual_valuations.source_url),
                is_verified = excluded.is_verified,
                updated_at = excluded.updated_at
            """,
            [
                (
                    r.symbol,
                    r.year,
                    r.as_of_date,
                    r.close_price,
                    r.per_ttm,
                    r.pbr,
                    r.source,
                    r.source_url,
                    r.is_verified,
                    now,
                )
                for r in rows
            ],
        )
    return len(rows)


def _upsert_sentiment(conn: sqlite3.Connection, rows: list[SentimentRow]) -> int:
    if not rows:
        return 0
    now = utc_now_iso()
    with write_transaction(conn):
        conn.executemany(
            """
            INSERT INTO sentiment_series (indicator, trade_date, value, label, source, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(indicator, trade_date) DO UPDATE SET
                value = excluded.value,
                label = COALESCE(NULLIF(excluded.label, ''), sentiment_series.label),
                source = excluded.source,
                updated_at = excluded.updated_at
            """,
            [(r.indicator, r.trade_date, r.value, r.label, r.source, now) for r in rows],
        )
    return len(rows)


def _upsert_macro(conn: sqlite3.Connection, rows: list[MacroRow]) -> int:
    if not rows:
        return 0
    now = utc_now_iso()
    with write_transaction(conn):
        conn.executemany(
            """
            INSERT INTO macro_series (indicator_key, trade_date, value, source, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(indicator_key, trade_date) DO UPDATE SET
                value = excluded.value,
                source = excluded.source,
                updated_at = excluded.updated_at
            """,
            [(r.indicator_key, r.trade_date, r.value, r.source, now) for r in rows],
        )
    return len(rows)


def _backfill_annual_close_prices(conn: sqlite3.Connection) -> None:
    """Attach the matching year-end close price from daily_prices onto annual_valuations."""
    with write_transaction(conn):
        conn.execute(
            """
            UPDATE annual_valuations
            SET close_price = (
                SELECT dp.close
                FROM daily_prices dp
                WHERE dp.symbol = annual_valuations.symbol
                  AND substr(dp.trade_date, 1, 4) = CAST(annual_valuations.year AS TEXT)
                ORDER BY dp.trade_date DESC
                LIMIT 1
            )
            WHERE close_price IS NULL
            """
        )


def _upsert_sector_snapshots(conn: sqlite3.Connection, rows: list[SectorSnapshotRow]) -> int:
    if not rows:
        return 0
    now = utc_now_iso()
    with write_transaction(conn):
        conn.executemany(
            """
            INSERT INTO sector_snapshots (
                ticker, trade_date, close, change_1d_pct, ret_1m_pct, ret_3m_pct,
                ret_ytd_pct, drawdown_52w_pct, per_ttm, per_forward, pbr, aum_b,
                dividend_yield_pct, sparkline_json, source, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(ticker, trade_date) DO UPDATE SET
                close = COALESCE(excluded.close, sector_snapshots.close),
                change_1d_pct = COALESCE(excluded.change_1d_pct, sector_snapshots.change_1d_pct),
                ret_1m_pct = COALESCE(excluded.ret_1m_pct, sector_snapshots.ret_1m_pct),
                ret_3m_pct = COALESCE(excluded.ret_3m_pct, sector_snapshots.ret_3m_pct),
                ret_ytd_pct = COALESCE(excluded.ret_ytd_pct, sector_snapshots.ret_ytd_pct),
                drawdown_52w_pct = COALESCE(excluded.drawdown_52w_pct, sector_snapshots.drawdown_52w_pct),
                per_ttm = COALESCE(excluded.per_ttm, sector_snapshots.per_ttm),
                per_forward = COALESCE(excluded.per_forward, sector_snapshots.per_forward),
                pbr = COALESCE(excluded.pbr, sector_snapshots.pbr),
                aum_b = COALESCE(excluded.aum_b, sector_snapshots.aum_b),
                dividend_yield_pct = COALESCE(excluded.dividend_yield_pct, sector_snapshots.dividend_yield_pct),
                sparkline_json = COALESCE(excluded.sparkline_json, sector_snapshots.sparkline_json),
                source = excluded.source,
                updated_at = excluded.updated_at
            """,
            [
                (
                    r.ticker,
                    r.trade_date,
                    r.close,
                    r.change_1d_pct,
                    r.ret_1m_pct,
                    r.ret_3m_pct,
                    r.ret_ytd_pct,
                    r.drawdown_52w_pct,
                    r.per_ttm,
                    r.per_forward,
                    r.pbr,
                    r.aum_b,
                    r.dividend_yield_pct,
                    r.sparkline_json,
                    r.source,
                    now,
                )
                for r in rows
            ],
        )
    return len(rows)


def _upsert_econ_series(conn: sqlite3.Connection, rows: list[tuple[str, str, float, str]]) -> int:
    if not rows:
        return 0
    now = utc_now_iso()
    with write_transaction(conn):
        conn.executemany(
            """
            INSERT INTO econ_series (series_id, obs_date, value, source, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(series_id, obs_date) DO UPDATE SET
                value = excluded.value,
                source = excluded.source,
                updated_at = excluded.updated_at
            """,
            [(sid, dt, val, src, now) for sid, dt, val, src in rows],
        )
    return len(rows)


def _upsert_fed_communications(conn: sqlite3.Connection, rows: list[dict]) -> int:
    if not rows:
        return 0
    now = utc_now_iso()
    with write_transaction(conn):
        conn.executemany(
            """
            INSERT INTO fed_communications (
                guid, kind, published_at, speaker_en, speaker_ko, role_ko,
                stance, stance_ko, title_en, title_ko, summary_ko,
                stock_positive_ko, stock_negative_ko, tone, is_policy_relevant,
                diff_from_prev_json, url, model_used, fetched_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(guid) DO UPDATE SET
                title_ko = excluded.title_ko,
                summary_ko = excluded.summary_ko,
                stock_positive_ko = excluded.stock_positive_ko,
                stock_negative_ko = excluded.stock_negative_ko,
                tone = excluded.tone,
                is_policy_relevant = excluded.is_policy_relevant,
                diff_from_prev_json = COALESCE(excluded.diff_from_prev_json, fed_communications.diff_from_prev_json),
                model_used = excluded.model_used,
                fetched_at = excluded.fetched_at
            """,
            [
                (
                    r["guid"],
                    r["kind"],
                    r["published_at"],
                    r["speaker_en"],
                    r["speaker_ko"],
                    r["role_ko"],
                    r["stance"],
                    r["stance_ko"],
                    r["title_en"],
                    r["title_ko"],
                    r["summary_ko"],
                    r["stock_positive_ko"],
                    r["stock_negative_ko"],
                    r["tone"],
                    int(r.get("is_policy_relevant", 1)),
                    json.dumps(r["diff_from_prev"], ensure_ascii=False) if r.get("diff_from_prev") else None,
                    r["url"],
                    r["model_used"],
                    now,
                )
                for r in rows
            ],
        )
    return len(rows)


def _upsert_econ_calendar(conn: sqlite3.Connection, rows: list[dict]) -> int:
    if not rows:
        return 0
    now = utc_now_iso()
    with write_transaction(conn):
        conn.executemany(
            """
            INSERT INTO econ_calendar (
                event_key, category, region, us_date, kst_date, kst_label,
                title_ko, note, has_sep, source_url, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(event_key) DO UPDATE SET
                kst_date = excluded.kst_date,
                kst_label = excluded.kst_label,
                title_ko = excluded.title_ko,
                note = excluded.note,
                has_sep = excluded.has_sep,
                source_url = excluded.source_url,
                updated_at = excluded.updated_at
            """,
            [
                (
                    r["event_key"],
                    r["category"],
                    r["region"],
                    r["us_date"],
                    r["kst_date"],
                    r["kst_label"],
                    r["title_ko"],
                    r["note"],
                    int(r.get("has_sep", 0)),
                    r["source_url"],
                    now,
                )
                for r in rows
            ],
        )
    return len(rows)


