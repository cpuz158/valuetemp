"""Idempotent ETL orchestration with unified fcntl.flock and SQLite WAL safety."""

from __future__ import annotations

import fcntl
import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path
from typing import Iterator

from ..config import DB_PATH, INSTRUMENTS, LOCKS_DIR, MACRO_INDICATORS, SEEDS_DIR
from ..db import get_connection, init_db, utc_now_iso, write_transaction
from .cloud_ops import backup_db_to_gcs
from ..providers import AnnualValuationRow, MacroRow, PriceRow, SentimentRow, ValuationRow
from ..providers.cnn_fg import fetch_cnn_fg
from ..providers.fred import fetch_fred_series
from ..providers.kr_forward import fetch_kr_forward_per
from ..providers.krx import fetch_kr_official_valuations, fetch_kr_prices
from ..providers.sectors import SectorSnapshotRow, fetch_all_sector_snapshots
from ..providers.seeds import load_annual_seed_csv, load_cnn_fg_archive
from ..providers.vkospi import fetch_vkospi
from ..providers.yahoo import fetch_etf_valuation, fetch_yahoo_macro, fetch_yahoo_prices


class SyncLockedError(RuntimeError):
    """Raised when another sync process holds the lock for the same market scope."""


@contextmanager
def acquire_sync_lock(scope: str) -> Iterator[None]:
    """Acquire a single writer lock so overlapping scopes (e.g. all vs us) never race."""
    LOCKS_DIR.mkdir(parents=True, exist_ok=True)
    lock_path = LOCKS_DIR / "sync_writer.lock"
    fh = lock_path.open("a+", encoding="utf-8")
    try:
        try:
            fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise SyncLockedError(f"Another sync is already running (requested scope '{scope}')") from exc
        fh.seek(0)
        fh.truncate()
        fh.write(f"{utc_now_iso()} scope={scope}\n")
        fh.flush()
        yield
    finally:
        try:
            fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
        finally:
            fh.close()


def is_sync_locked() -> bool:
    """Non-blocking probe to check whether sync_writer.lock is currently held."""
    lock_path = LOCKS_DIR / "sync_writer.lock"
    if not lock_path.exists():
        return False
    fh = lock_path.open("a+", encoding="utf-8")
    try:
        try:
            fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
            return False
        except BlockingIOError:
            return True
    finally:
        fh.close()


def append_run_log(conn: sqlite3.Connection, run_id: int, level: str, source: str, message: str) -> None:
    with write_transaction(conn):
        conn.execute(
            "INSERT INTO sync_run_logs (run_id, ts, level, source, message) VALUES (?, ?, ?, ?, ?)",
            (run_id, utc_now_iso(), level.upper(), source, message),
        )


def _prune_old_run_logs(conn: sqlite3.Connection, keep_runs: int = 200) -> None:
    with write_transaction(conn):
        conn.execute(
            """
            DELETE FROM sync_run_logs
            WHERE run_id NOT IN (
                SELECT id FROM sync_runs ORDER BY id DESC LIMIT ?
            )
            """,
            (keep_runs,),
        )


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
                per_ttm = COALESCE(excluded.per_ttm, daily_valuations.per_ttm),
                pbr = COALESCE(excluded.pbr, daily_valuations.pbr),
                per_forward = COALESCE(excluded.per_forward, daily_valuations.per_forward),
                per_forward_alt = CASE
                    WHEN excluded.per_forward_meta IS NOT NULL THEN excluded.per_forward_alt
                    ELSE COALESCE(excluded.per_forward_alt, daily_valuations.per_forward_alt)
                END,
                per_forward_meta = COALESCE(excluded.per_forward_meta, daily_valuations.per_forward_meta),
                source = CASE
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


def _start_run(conn: sqlite3.Connection, job_name: str, market: str, trigger_source: str) -> int:
    with write_transaction(conn):
        cur = conn.execute(
            """
            INSERT INTO sync_runs (job_name, market, trigger_source, started_at, status)
            VALUES (?, ?, ?, ?, 'running')
            """,
            (job_name, market, trigger_source, utc_now_iso()),
        )
        return int(cur.lastrowid)


def _finish_run(
    conn: sqlite3.Connection,
    run_id: int,
    status: str,
    rows_upserted: int,
    detail: dict,
    error_message: str | None = None,
) -> None:
    with write_transaction(conn):
        conn.execute(
            """
            UPDATE sync_runs
            SET finished_at = ?, status = ?, rows_upserted = ?, detail_json = ?, error_message = ?
            WHERE id = ?
            """,
            (
                utc_now_iso(),
                status,
                rows_upserted,
                json.dumps(detail, ensure_ascii=False),
                error_message,
                run_id,
            ),
        )


def _sync_us(conn: sqlite3.Connection, start_date: date, detail: dict, errors: list[str]) -> int:
    total = 0
    for inst in INSTRUMENTS:
        if inst.market != "US":
            continue
        try:
            p_rows = fetch_yahoo_prices(inst.symbol, inst.price_ticker, start_date)
            n = _upsert_prices(conn, p_rows)
            detail[f"price:{inst.symbol}"] = n
            total += n
            as_of = p_rows[-1].trade_date if p_rows else date.today().isoformat()
        except Exception as exc:
            errors.append(f"price:{inst.symbol}: {exc}")
            as_of = date.today().isoformat()

        try:
            v_row = fetch_etf_valuation(inst.symbol, inst.etf_proxy, as_of)
            if v_row:
                n = _upsert_daily_valuations(conn, [v_row])
                detail[f"valuation:{inst.symbol}"] = {
                    "rows": n,
                    "per": v_row.per_ttm,
                    "pbr": v_row.pbr,
                    "per_forward": v_row.per_forward,
                    "source": v_row.source,
                }
                total += n
            else:
                errors.append(f"valuation:{inst.symbol}: no PER/PBR returned")
        except Exception as exc:
            errors.append(f"valuation:{inst.symbol}: {exc}")

    try:
        fg_rows = fetch_cnn_fg(start_date)
        n = _upsert_sentiment(conn, fg_rows)
        detail["sentiment:CNN_FG"] = n
        total += n
    except Exception as exc:
        errors.append(f"sentiment:CNN_FG: {exc}")

    return total


def _sync_kr(conn: sqlite3.Connection, start_date: date, detail: dict, errors: list[str]) -> int:
    total = 0
    for inst in INSTRUMENTS:
        if inst.market != "KR":
            continue
        try:
            p_rows = fetch_kr_prices(inst.symbol, start_date)
            n = _upsert_prices(conn, p_rows)
            detail[f"price:{inst.symbol}"] = n
            total += n
        except Exception as exc:
            errors.append(f"price:{inst.symbol}: {exc}")

        has_krx_official = False
        try:
            v_rows = fetch_kr_official_valuations(inst.symbol, start_date)
            if v_rows:
                has_krx_official = True
                n = _upsert_daily_valuations(conn, v_rows)
                detail[f"valuation:{inst.symbol}"] = {"rows": n, "source": "krx_official"}
                total += n
            else:
                _backfill_annual_close_prices(conn)
                n = _ensure_kr_live_valuation_fallback(conn, inst.symbol)
                detail[f"valuation:{inst.symbol}"] = {"rows": n, "source": "kr_price_implied_fallback"}
                total += n
        except Exception as exc:
            errors.append(f"valuation:{inst.symbol}: {exc}")

        try:
            fwd = fetch_kr_forward_per(inst.symbol)
            if fwd:
                latest_dt_row = conn.execute(
                    "SELECT trade_date FROM daily_valuations WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1",
                    (inst.symbol,),
                ).fetchone()
                if not latest_dt_row:
                    latest_dt_row = conn.execute(
                        "SELECT trade_date FROM daily_prices WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1",
                        (inst.symbol,),
                    ).fetchone()
                fwd_date = latest_dt_row["trade_date"] if latest_dt_row else date.today().isoformat()
                use_live_ttm = (not has_krx_official) and (fwd.get("live_ttm_per") is not None)
                n_fwd = _upsert_daily_valuations(
                    conn,
                    [
                        ValuationRow(
                            symbol=inst.symbol,
                            trade_date=fwd_date,
                            per_ttm=fwd["live_ttm_per"] if use_live_ttm else None,
                            pbr=None,
                            per_forward=fwd["per_forward"],
                            per_forward_alt=fwd["per_forward_alt"],
                            per_forward_meta=fwd["per_forward_meta"],
                            source=(fwd.get("live_ttm_source") or "naver_consensus") if use_live_ttm else "naver_consensus",
                        )
                    ],
                )
                detail[f"forward_per:{inst.symbol}"] = {
                    "rows": n_fwd,
                    "top_cap": fwd["per_forward"],
                    "semi": fwd["per_forward_alt"],
                    "live_ttm": fwd.get("live_ttm_per") if use_live_ttm else None,
                }
                total += n_fwd
                if use_live_ttm:
                    # Recompute KR retained-earnings PBR using the freshly synced live_ttm_per
                    _ensure_kr_live_valuation_fallback(conn, inst.symbol, live_per_override=fwd.get("live_ttm_per"))
        except Exception as exc:
            errors.append(f"forward_per:{inst.symbol}: {exc}")

    try:
        vk_rows = fetch_vkospi(start_date)
        n = _upsert_sentiment(conn, vk_rows)
        detail["sentiment:VKOSPI"] = n
        total += n
    except Exception as exc:
        errors.append(f"sentiment:VKOSPI: {exc}")

    return total


def _sync_macro(conn: sqlite3.Connection, start_date: date, detail: dict, errors: list[str]) -> int:
    total = 0
    for spec in MACRO_INDICATORS:
        rows: list[MacroRow] = []
        try:
            if spec.primary_source == "yahoo":
                rows = fetch_yahoo_macro(spec.key, spec.ticker, start_date)
                if not rows and spec.fred_series:
                    rows = fetch_fred_series(spec.key, spec.fred_series, start_date)
            else:
                if spec.fred_series:
                    rows = fetch_fred_series(spec.key, spec.fred_series, start_date)
            n = _upsert_macro(conn, rows)
            detail[f"macro:{spec.key}"] = n
            total += n
        except Exception as exc:
            if spec.primary_source == "yahoo" and spec.fred_series:
                try:
                    rows = fetch_fred_series(spec.key, spec.fred_series, start_date)
                    n = _upsert_macro(conn, rows)
                    detail[f"macro:{spec.key}"] = f"{n} (fred fallback)"
                    total += n
                    continue
                except Exception as exc2:
                    errors.append(f"macro:{spec.key}: {exc} / fallback {exc2}")
                    continue
            errors.append(f"macro:{spec.key}: {exc}")
    return total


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


def _sync_sectors(conn: sqlite3.Connection, detail: dict, errors: list[str]) -> int:
    try:
        rows, errs = fetch_all_sector_snapshots()
        errors.extend(errs)
        n = _upsert_sector_snapshots(conn, rows)
        detail["sectors:etfs"] = n
        return n
    except Exception as exc:
        errors.append(f"sectors:etfs: {exc}")
        return 0


def _load_seeds(conn: sqlite3.Connection, detail: dict) -> int:
    total = 0
    for fname in ("us_annual_valuations.csv", "kr_annual_valuations.csv"):
        rows = load_annual_seed_csv(SEEDS_DIR / fname)
        n = _upsert_annual_valuations(conn, rows)
        detail[f"seed:{fname}"] = n
        total += n
    fg_archive = load_cnn_fg_archive(SEEDS_DIR / "cnn_fg_archive.csv")
    n = _upsert_sentiment(conn, fg_archive)
    detail["seed:cnn_fg_archive.csv"] = n
    total += n
    return total


def run_sync(
    *,
    job_name: str = "sync",
    market: str = "all",
    trigger_source: str = "cli",
    start_date: date | None = None,
    include_seeds: bool = False,
    db_path: Path | None = None,
    existing_run_id: int | None = None,
) -> dict:
    """Execute backfill or incremental sync under unified fcntl.flock."""
    path = init_db(db_path or DB_PATH)
    effective_start = start_date or (
        date(2016, 1, 1) if job_name == "backfill" else date.today() - timedelta(days=14)
    )

    with acquire_sync_lock(market):
        conn = get_connection(path)
        run_id = existing_run_id or _start_run(conn, job_name, market, trigger_source)
        detail: dict = {"start_date": effective_start.isoformat()}
        errors: list[str] = []
        total_rows = 0
        try:
            append_run_log(conn, run_id, "INFO", "lock", f"sync_writer.lock 획득 완료 (scope={market}, trigger={trigger_source})")
            if include_seeds:
                n_seed = _load_seeds(conn, detail)
                total_rows += n_seed
                append_run_log(conn, run_id, "OK", "seeds", f"시드 CSV 적재 완료 (+{n_seed}행)")
            if market in ("all", "us"):
                err_before = len(errors)
                n_us = _sync_us(conn, effective_start, detail, errors)
                total_rows += n_us
                us_errs = errors[err_before:]
                append_run_log(
                    conn,
                    run_id,
                    "WARN" if us_errs else "OK",
                    "us_market",
                    f"US 4개 지수·ETF·선행 PER·CNN F&G 적재 (+{n_us}행)" + (f" · 경고 {len(us_errs)}건: {us_errs[0]}" if us_errs else ""),
                )
            if market in ("all", "kr"):
                err_before = len(errors)
                n_kr = _sync_kr(conn, effective_start, detail, errors)
                total_rows += n_kr
                kr_errs = errors[err_before:]
                append_run_log(
                    conn,
                    run_id,
                    "WARN" if kr_errs else "OK",
                    "kr_market",
                    f"KOSPI·KOSDAQ·네이버 컨센서스·VKOSPI 적재 (+{n_kr}행)" + (f" · 경고 {len(kr_errs)}건: {kr_errs[0]}" if kr_errs else ""),
                )
            if market in ("all", "us", "macro"):
                err_before = len(errors)
                n_mac = _sync_macro(conn, effective_start, detail, errors)
                total_rows += n_mac
                mac_errs = errors[err_before:]
                append_run_log(
                    conn,
                    run_id,
                    "WARN" if mac_errs else "OK",
                    "fred_macro",
                    f"매크로 7종(유가·환율·금리·HY·DXY·장단기·기준금리) 적재 (+{n_mac}행)" + (f" · 경고 {len(mac_errs)}건: {mac_errs[0]}" if mac_errs else ""),
                )
            if market in ("all", "us", "sectors"):
                err_before = len(errors)
                n_sec = _sync_sectors(conn, detail, errors)
                total_rows += n_sec
                sec_errs = errors[err_before:]
                append_run_log(
                    conn,
                    run_id,
                    "WARN" if sec_errs else "OK",
                    "sp500_sectors",
                    f"S&P 500 11개 섹터 · 8개 메이저 테마 ETF 스냅샷 적재 (+{n_sec}행)" + (f" · 경고 {len(sec_errs)}건: {sec_errs[0]}" if sec_errs else ""),
                )

            _backfill_annual_close_prices(conn)
            # Refresh KR fallback once close prices are attached during initial backfill
            if include_seeds and market in ("all", "kr"):
                for sym in ("KOSPI", "KOSDAQ"):
                    _ensure_kr_live_valuation_fallback(conn, sym)

            promoted = finalize_completed_years(conn)
            detail["finalized_years_promoted"] = promoted
            append_run_log(conn, run_id, "OK", "finalize", f"연말 확정 승격 점검 완료 (신규 승격 {promoted}건)")

            if not errors:
                status = "success"
            elif total_rows > 0:
                status = "partial_success"
            else:
                status = "failed"

            err_text = "; ".join(errors) if errors else None
            _finish_run(conn, run_id, status, total_rows, detail, err_text)

            # Record pending GCS timestamp before snapshot so a Cloud Run restore includes accurate backup metadata
            prev_gcs_row = conn.execute(
                "SELECT value, updated_at FROM app_settings WHERE key = 'last_gcs_backup_at'"
            ).fetchone()
            gcs_bucket_cfg = os.environ.get("VALUETEMP_GCS_BUCKET", "").strip()
            backup_ts = utc_now_iso()
            if gcs_bucket_cfg:
                with write_transaction(conn):
                    conn.execute(
                        "INSERT INTO app_settings (key, value, updated_at) VALUES ('last_gcs_backup_at', ?, ?) "
                        "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                        (backup_ts, backup_ts),
                    )
                append_run_log(conn, run_id, "OK", "gcs_backup", f"GCS 스냅샷 업로드 준비 ({backup_ts})")

            gcs_res = backup_db_to_gcs(path)
            if gcs_res.get("uploaded"):
                mb = gcs_res.get("bytes", 0) / (1024 * 1024)
                if not gcs_bucket_cfg:
                    with write_transaction(conn):
                        conn.execute(
                            "INSERT INTO app_settings (key, value, updated_at) VALUES ('last_gcs_backup_at', ?, ?) "
                            "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                            (backup_ts, backup_ts),
                        )
                append_run_log(conn, run_id, "OK", "gcs_backup", f"GCS 스냅샷 업로드 완료 ({mb:.1f} MB → gs://{gcs_res['bucket']}/{gcs_res['object']})")
            else:
                if gcs_bucket_cfg:
                    with write_transaction(conn):
                        if prev_gcs_row:
                            conn.execute(
                                "UPDATE app_settings SET value = ?, updated_at = ? WHERE key = 'last_gcs_backup_at'",
                                (prev_gcs_row["value"], prev_gcs_row["updated_at"]),
                            )
                        else:
                            conn.execute("DELETE FROM app_settings WHERE key = 'last_gcs_backup_at'")
                if gcs_res.get("reason") not in ("gcs_not_configured", "no_gcp_metadata_token"):
                    append_run_log(conn, run_id, "WARN", "gcs_backup", f"GCS 스냅샷 업로드 건너뜀: {gcs_res.get('reason')}")
                else:
                    append_run_log(conn, run_id, "INFO", "sqlite_wal", f"로컬 SQLite WAL 커밋 완료 · 총 +{total_rows}행 반영")

            _prune_old_run_logs(conn, keep_runs=200)
            return {
                "run_id": run_id,
                "job_name": job_name,
                "market": market,
                "status": status,
                "rows_upserted": total_rows,
                "detail": detail,
                "errors": errors,
                "gcs_backup": gcs_res,
            }
        except Exception as exc:
            append_run_log(conn, run_id, "ERR", "pipeline", f"치명적 오류: {exc}")
            _finish_run(conn, run_id, "failed", total_rows, detail, str(exc))
            raise
        finally:
            conn.close()


def create_pending_run(market: str, trigger_source: str = "ui", db_path: Path | None = None) -> int:
    path = init_db(db_path or DB_PATH)
    conn = get_connection(path)
    try:
        return _start_run(conn, "sync", market, trigger_source)
    finally:
        conn.close()
